begin;

-- Optional collection expectations. The existing ledger remains the source of cash and balances.
create table public.crisdal_finance_plans (
  account_id uuid primary key references public.crisdal_finance_accounts(id) on delete restrict,
  document_preference text not null check (document_preference in ('requested','not_requested','unspecified')),
  installments jsonb not null check (jsonb_typeof(installments) = 'array' and jsonb_array_length(installments) <= 12),
  updated_by uuid not null references public.crisdal_os_users(id),
  updated_at timestamptz not null default now()
);
alter table public.crisdal_finance_plans enable row level security;
revoke all on public.crisdal_finance_plans from public, anon, authenticated;
grant select, insert, update on public.crisdal_finance_plans to service_role;

create function public.crisdal_finance_save_plan(p_actor uuid, p_request uuid, p_account uuid, p_preference text, p_installments jsonb, p_ip_hash text)
returns uuid language plpgsql security invoker set search_path = pg_catalog as $$
declare
  contract_total bigint;
  planned_total numeric := 0;
  item jsonb;
  on_date text;
  request_hash text;
  prior public.crisdal_finance_requests%rowtype;
begin
  if not public.crisdal_ops_can(p_actor,'finance.write') then raise exception 'FINANCE_FORBIDDEN'; end if;
  if p_ip_hash is null or p_ip_hash !~ '^[a-f0-9]{64}$' then raise exception 'FINANCE_AUDIT'; end if;
  if p_preference is null or p_preference not in ('requested','not_requested','unspecified')
     or jsonb_typeof(p_installments) is distinct from 'array' or jsonb_array_length(p_installments) > 12 then
    raise exception 'FINANCE_PLAN';
  end if;
  request_hash := encode(sha256(convert_to(jsonb_build_array(p_account,p_preference,p_installments)::text,'UTF8')),'hex');
  insert into public.crisdal_finance_requests(request_id,actor_id,action,payload_hash)
  values(p_request,p_actor,'payment_plan',request_hash) on conflict do nothing;
  select * into strict prior from public.crisdal_finance_requests where request_id=p_request for update;
  if prior.actor_id<>p_actor or prior.action<>'payment_plan' or prior.payload_hash<>request_hash then
    raise exception 'FINANCE_IDEMPOTENCY';
  end if;
  if prior.result_id is not null then return prior.result_id; end if;
  select total_minor into strict contract_total from public.crisdal_finance_accounts where id=p_account for update;

  for item in select value from jsonb_array_elements(p_installments) loop
    on_date := item->>'dueOn';
    if jsonb_typeof(item) <> 'object' or nullif(btrim(item->>'label'),'') is null or length(item->>'label')>60
       or jsonb_typeof(item->'amountMinor') is distinct from 'number'
       or coalesce(item->>'amountMinor','') !~ '^[1-9][0-9]{0,12}$'
       or (on_date is not null and (on_date !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or to_char(on_date::date,'YYYY-MM-DD') <> on_date)) then
      raise exception 'FINANCE_PLAN';
    end if;
    planned_total := planned_total + (item->>'amountMinor')::numeric;
  end loop;
  if jsonb_array_length(p_installments)>0 and planned_total<>contract_total then raise exception 'FINANCE_PLAN'; end if;
  insert into public.crisdal_finance_plans(account_id,document_preference,installments,updated_by)
  values(p_account,p_preference,p_installments,p_actor)
  on conflict(account_id) do update
    set document_preference=excluded.document_preference, installments=excluded.installments,
        updated_by=p_actor, updated_at=now();
  insert into public.crisdal_os_audit_events(actor_user_id,action,entity_type,entity_id,request_id,ip_hash)
  values(p_actor,'finance.payment_plan','finance',p_account::text,p_request,p_ip_hash);
  update public.crisdal_finance_requests set result_id=p_account where request_id=p_request;
  return p_account;
end $$;

create function public.crisdal_finance_find_accounts(
  p_actor uuid, p_currency text, p_query text, p_account uuid, p_client uuid, p_project uuid, p_offset int
) returns jsonb language plpgsql stable security invoker set search_path = pg_catalog as $$
declare
  result jsonb;
  q text := lower(btrim(coalesce(p_query,'')));
begin
  if not public.crisdal_ops_can(p_actor,'finance.read') then raise exception 'FINANCE_FORBIDDEN'; end if;
  if (p_currency is not null and p_currency not in ('PEN','USD')) or length(q)>100 or p_offset is null or p_offset<0 or p_offset>10000 then
    raise exception 'FINANCE_FILTER';
  end if;
  with matches as materialized (
    select a.id,a.title,a.customer,a.event_date,a.contracted_on,a.currency,a.total_minor,a.reference,a.quote_id
    from public.crisdal_finance_accounts a
    left join public.crisdal_quotes qt on qt.id=a.quote_id
    left join public.crisdal_production_projects pr on pr.quote_id=a.quote_id
    where (p_currency is null or a.currency=p_currency)
      and (p_account is null or a.id=p_account)
      and (p_client is null or qt.client_id=p_client)
      and (p_project is null or pr.id=p_project)
      and (q='' or strpos(lower(concat_ws(' ',a.customer,a.title,a.contracted_on::text,a.event_date::text,pr.title)),q)>0)
  ), page as (
    select * from matches order by contracted_on desc,id limit 20 offset p_offset
  ), summary as (
    select a.*, r.received_minor, r.refunded_minor, r.direct_cost_minor,
      a.total_minor-r.received_minor+r.refunded_minor as pending_minor,
      coalesce(p.document_preference,'unspecified') as document_preference,
      coalesce(p.installments,'[]'::jsonb) as installments,
      case
        when r.has_void_link or r.has_review or (r.refunded_minor>0 and d.has_voucher) or d.has_unlinked then 'needs_review'
        when r.has_partial or (r.has_registered and r.has_pending) then 'partially_linked'
        when r.has_registered then 'registered'
        when r.has_pending then 'pending_review'
        else 'no_movement'
      end as document_status
    from page a
    left join public.crisdal_finance_plans p on p.account_id=a.id
    cross join lateral (
      select
        coalesce(sum(m.amount_minor) filter(where m.kind='receipt' and m.status='posted'),0) as received_minor,
        coalesce(sum(m.amount_minor) filter(where m.kind='refund' and m.status='posted'),0) as refunded_minor,
        coalesce(sum(m.amount_minor) filter(where m.kind='expense' and m.expense_class='direct' and m.status='posted'),0) as direct_cost_minor,
        coalesce(bool_or(m.status='voided' and v.n>0),false) as has_void_link,
        coalesce(bool_or(m.kind='receipt' and m.status='posted' and (v.n>1 or v.amount_minor>m.amount_minor)),false) as has_review,
        coalesce(bool_or(m.kind='receipt' and m.status='posted' and v.n=1 and v.amount_minor<m.amount_minor),false) as has_partial,
        coalesce(bool_or(m.kind='receipt' and m.status='posted' and v.n=1 and v.amount_minor=m.amount_minor),false) as has_registered,
        coalesce(bool_or(m.kind='receipt' and m.status='posted' and v.n=0),false) as has_pending
      from public.crisdal_finance_movements m
      cross join lateral (
        select count(*) as n, coalesce(sum(total_minor),0) as amount_minor
        from public.crisdal_finance_vouchers v where v.receipt_id=m.id and v.status<>'external_void'
      ) v
      where m.account_id=a.id and m.currency=a.currency
    ) r
    cross join lateral (
      select count(*)>0 as has_voucher, coalesce(bool_or(v.receipt_id is null),false) as has_unlinked
      from public.crisdal_finance_vouchers v where v.account_id=a.id and v.status<>'external_void'
    ) d
  )
  select jsonb_build_object('total',(select count(*) from matches),'accounts',
    coalesce(jsonb_agg(to_jsonb(s) order by s.contracted_on desc,s.id),'[]'::jsonb))
    into result from summary s;
  return result;
end $$;

create function public.crisdal_finance_find_receipts(p_actor uuid, p_account uuid, p_query text, p_offset int)
returns jsonb language plpgsql stable security invoker set search_path = pg_catalog as $$
declare result jsonb;
begin
  if not public.crisdal_ops_can(p_actor,'finance.read') then raise exception 'FINANCE_FORBIDDEN'; end if;
  if p_account is null or p_offset is null or p_offset<0 or p_offset>10000 or length(coalesce(p_query,''))>100 then
    raise exception 'FINANCE_FILTER';
  end if;
  with matches as materialized (
    select id,account_id,kind,currency,amount_minor,occurred_on,method,expense_class,description,reference,status,void_reason
    from public.crisdal_finance_movements m
    where m.account_id=p_account and m.kind='receipt' and m.status='posted'
      and (nullif(btrim(p_query),'') is null or strpos(lower(concat_ws(' ',m.occurred_on::text,m.reference,m.description)),lower(btrim(p_query)))>0)
  )
  select jsonb_build_object('total',(select count(*) from matches),'receipts',
    coalesce(jsonb_agg(to_jsonb(r) order by r.occurred_on desc,r.id),'[]'::jsonb))
    into result from (select * from matches order by occurred_on desc,id limit 20 offset p_offset) r;
  return result;
end $$;

create index crisdal_finance_vouchers_receipt_idx on public.crisdal_finance_vouchers(receipt_id) where receipt_id is not null;
create index crisdal_finance_vouchers_account_idx on public.crisdal_finance_vouchers(account_id) where account_id is not null;

create function public.crisdal_finance_work_overview(p_actor uuid,p_currency text)
returns jsonb language plpgsql stable security invoker set search_path=pg_catalog as $$
declare result jsonb;
begin
  if not public.crisdal_ops_can(p_actor,'finance.read') then raise exception 'FINANCE_FORBIDDEN'; end if;
  if p_currency is null or p_currency not in ('PEN','USD') then raise exception 'FINANCE_FILTER'; end if;
  with reviews as materialized (
    select m.id,m.account_id,m.occurred_on,m.amount_minor,m.description,
      case when m.status='voided' or v.n>1 or v.total>m.amount_minor then 'needs_review'
           when v.n=0 then 'pending_review' else 'partially_linked' end as state,
      m.status
    from public.crisdal_finance_movements m
    cross join lateral (
      select count(*) as n, coalesce(sum(v.total_minor),0) as total
      from public.crisdal_finance_vouchers v where v.receipt_id=m.id and v.status<>'external_void'
    ) v
    where m.kind='receipt' and m.currency=p_currency
      and ((m.status='posted' and (v.n<>1 or v.total<>m.amount_minor))
           or (m.status='voided' and v.n>0))
  ), planned as (
    select a.id,a.title,i.value->>'label' as label,i.value->>'dueOn' as due_on,
      (i.value->>'amountMinor')::bigint as amount_minor,
      sum((i.value->>'amountMinor')::bigint) over(partition by a.id order by i.ordinality) as cumulative,
      coalesce(m.paid,0) as paid
    from public.crisdal_finance_plans p
    join public.crisdal_finance_accounts a on a.id=p.account_id
    cross join lateral jsonb_array_elements(p.installments) with ordinality i
    left join lateral (
      select sum(case kind when 'receipt' then amount_minor when 'refund' then -amount_minor else 0 end) as paid
      from public.crisdal_finance_movements m where m.account_id=a.id and m.status='posted'
    ) m on true
    where a.currency=p_currency
  ), upcoming as (
    select id,title,label,due_on,least(amount_minor,cumulative-paid) pending_minor
    from planned where due_on is not null and cumulative>paid order by due_on,id limit 8
  )
  select jsonb_build_object(
    'reviewCount',(select count(*) from reviews),
    'reviews',(select coalesce(jsonb_agg(to_jsonb(r) order by r.occurred_on desc,r.id),'[]'::jsonb)
      from (select * from reviews order by occurred_on desc,id limit 12) r),
    'upcoming',(select coalesce(jsonb_agg(to_jsonb(u) order by u.due_on,u.id),'[]'::jsonb) from upcoming u)
  ) into result;
  return result;
end $$;

revoke all on function public.crisdal_finance_save_plan(uuid,uuid,uuid,text,jsonb,text),
  public.crisdal_finance_find_accounts(uuid,text,text,uuid,uuid,uuid,int),
  public.crisdal_finance_find_receipts(uuid,uuid,text,int),
  public.crisdal_finance_work_overview(uuid,text) from public, anon, authenticated;
grant execute on function public.crisdal_finance_save_plan(uuid,uuid,uuid,text,jsonb,text),
  public.crisdal_finance_find_accounts(uuid,text,text,uuid,uuid,uuid,int),
  public.crisdal_finance_find_receipts(uuid,uuid,text,int),
  public.crisdal_finance_work_overview(uuid,text) to service_role;
alter table public.crisdal_finance_vouchers drop constraint crisdal_finance_vouchers_source_kind_check;
alter table public.crisdal_finance_vouchers add constraint crisdal_finance_vouchers_source_kind_check
  check (source_kind in ('sunat_original','commercial_summary','manual_reference','sunat_pdf','sunat_xml'));

-- Preserve the atomic wrapper and its retry keys. Only extend the recorded provenance.
create or replace function public.crisdal_finance_receipt_with_voucher(
 p_actor uuid, p_request uuid, p_receipt jsonb, p_voucher jsonb, p_ip_hash text
)
returns uuid language plpgsql security invoker set search_path=pg_catalog as $$
declare
 receipt_id uuid;
 movement_payload jsonb := p_receipt;
begin
 if p_request is null or jsonb_typeof(p_receipt) is distinct from 'object'
    or jsonb_typeof(p_voucher) is distinct from 'object'
    or p_receipt->>'kind' is distinct from 'receipt' then
   raise exception 'FINANCE_VOUCHER_PAYLOAD';
 end if;
 if nullif(p_receipt->>'accountId','') is null then
   raise exception 'FINANCE_ACCOUNT_REQUIRED';
 end if;
 if p_receipt->>'method' = 'cash' and nullif(btrim(p_receipt->>'reference'),'') is null then
   movement_payload := p_receipt || jsonb_build_object(
     'reference','EF-' || upper(replace(p_request::text,'-',''))
   );
 end if;
 -- Stable child IDs keep the existing write RPC's audit and retry guarantees.
 receipt_id := public.crisdal_finance_write(
   p_actor,md5('crisdal:receipt+voucher:receipt:'||p_request::text)::uuid,
   'movement',movement_payload,p_ip_hash
 );
 perform public.crisdal_finance_write(
   p_actor,md5('crisdal:receipt+voucher:voucher:'||p_request::text)::uuid,'voucher',
   p_voucher || jsonb_build_object(
     'receiptId',receipt_id,'accountId',p_receipt->>'accountId',
     'currency',p_receipt->>'currency','sourceKind',case when p_voucher->>'sourceKind' in ('sunat_pdf','sunat_xml') then p_voucher->>'sourceKind' else 'sunat_original' end
   ),p_ip_hash
 );
 return receipt_id;
end; $$;
revoke all on function public.crisdal_finance_receipt_with_voucher(uuid,uuid,jsonb,jsonb,text) from public,anon,authenticated;
grant execute on function public.crisdal_finance_receipt_with_voucher(uuid,uuid,jsonb,jsonb,text) to service_role;

commit;
