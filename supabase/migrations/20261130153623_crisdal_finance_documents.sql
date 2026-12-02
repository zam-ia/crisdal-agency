begin;

alter table public.crisdal_finance_accounts
  add column historical_client_id uuid references public.crisdal_clients(id) on delete restrict,
  add constraint finance_historical_client_no_quote check(historical_client_id is null or quote_id is null);
create index crisdal_finance_historical_client on public.crisdal_finance_accounts(historical_client_id)
  where historical_client_id is not null;

create function public.crisdal_finance_link_historical(p_actor uuid,p_request uuid,p_payload jsonb,p_ip_hash text)
returns uuid language plpgsql security invoker set search_path=pg_catalog as $$
declare
  customer_id uuid := (p_payload->>'clientId')::uuid;
  client_name text;
  contract_id uuid;
begin
  if not public.crisdal_ops_can(p_actor,'finance.write') then raise exception 'FINANCE_FORBIDDEN'; end if;
  if customer_id is null then raise exception 'FINANCE_ACCOUNT_REQUIRED'; end if;
  select name into strict client_name from public.crisdal_clients where id=customer_id;
  contract_id:=public.crisdal_finance_write(p_actor,p_request,'account',p_payload,p_ip_hash);
  update public.crisdal_finance_accounts set historical_client_id=customer_id,customer=left(client_name,160)
    where id=contract_id and quote_id is null and historical_client_id is null;
  return contract_id;
end $$;

create function public.crisdal_finance_find_clients(p_actor uuid,p_query text,p_offset int)
returns jsonb language plpgsql stable security invoker set search_path=pg_catalog as $$
declare result jsonb;
begin
  if not public.crisdal_ops_can(p_actor,'finance.write') then raise exception 'FINANCE_FORBIDDEN'; end if;
  if p_offset is null or p_offset<0 or p_offset>10000 or length(coalesce(p_query,''))>100
    then raise exception 'FINANCE_FILTER'; end if;
  with found as materialized (
    select id,name from public.crisdal_clients where length(btrim(p_query))>=2
      and strpos(lower(name),lower(btrim(p_query)))>0
  )
  select jsonb_build_object('total',(select count(*) from found),'clients',
    coalesce(jsonb_agg(to_jsonb(cl) order by cl.name,cl.id),'[]')) into result
  from (select * from found order by name,id limit 20 offset p_offset) cl;
  return result;
end $$;

create or replace function public.crisdal_finance_find_accounts(
  p_actor uuid,p_currency text,p_query text,p_account uuid,p_client uuid,p_project uuid,p_offset int
) returns jsonb language plpgsql stable security invoker set search_path=pg_catalog as $$
declare
  result jsonb;
  q text := lower(btrim(coalesce(p_query,'')));
begin
  if not public.crisdal_ops_can(p_actor,'finance.read') then raise exception 'FINANCE_FORBIDDEN'; end if;
  if (p_currency is not null and p_currency not in ('PEN','USD')) or length(q)>100 or p_offset is null or p_offset<0 or p_offset>10000
    then raise exception 'FINANCE_FILTER'; end if;
  with matches as materialized (
    select a.id,a.title,coalesce(cl.name,a.customer) as customer,a.event_date,a.contracted_on,a.currency,
      a.total_minor,a.reference,a.quote_id,coalesce(a.historical_client_id,qt.client_id) as client_id
    from public.crisdal_finance_accounts a
    left join public.crisdal_quotes qt on qt.id=a.quote_id
    left join public.crisdal_clients cl on cl.id=coalesce(a.historical_client_id,qt.client_id)
    left join public.crisdal_production_projects pr on pr.quote_id=a.quote_id
    where (p_currency is null or a.currency=p_currency)
      and (p_account is null or a.id=p_account)
      and (p_client is null or cl.id=p_client)
      and (p_project is null or pr.id=p_project)
      and (q='' or strpos(lower(concat_ws(' ',cl.name,a.customer,a.title,a.contracted_on::text,a.event_date::text,pr.title)),q)>0)
  ), page as (
    select * from matches order by contracted_on desc,id limit 20 offset p_offset
  ), summary as (
    select a.*, ledger.received_minor,ledger.refunded_minor,ledger.direct_cost_minor,
      a.total_minor-ledger.received_minor+ledger.refunded_minor as pending_minor,
      coalesce(p.document_preference,'unspecified') as document_preference,
      coalesce(p.installments,'[]') as installments, due.due_on as next_due_on,
      case when docs.has_exception then 'needs_review'
        when docs.has_partial or (docs.has_registered and docs.has_pending) then 'partially_linked'
        when docs.has_registered then 'registered'
        when docs.has_pending then 'pending_review'
        else 'no_movement' end as document_status
    from page a
    left join public.crisdal_finance_plans p on p.account_id=a.id
    cross join lateral (
      select coalesce(sum(m.amount_minor) filter(where m.kind='receipt'),0) as received_minor,
        coalesce(sum(m.amount_minor) filter(where m.kind='refund'),0) as refunded_minor,
        coalesce(sum(m.amount_minor) filter(where m.kind='expense' and m.expense_class='direct'),0) as direct_cost_minor
      from public.crisdal_finance_movements m where m.account_id=a.id and m.status='posted' and m.currency=a.currency
    ) ledger
    cross join lateral (
      select bool_or(d.state='needs_review') as has_exception,bool_or(d.state='partially_linked') as has_partial,
        bool_or(d.state='registered') as has_registered,bool_or(d.state='pending_review') as has_pending
      from public.crisdal_finance_document_positions d where d.account_id=a.id and d.currency=a.currency
    ) docs
    left join lateral (
      select min(i.due_on) as due_on from (
        select x.value->>'dueOn' as due_on,
          sum((x.value->>'amountMinor')::bigint) over(order by x.ordinality) as cumulative
        from jsonb_array_elements(p.installments) with ordinality x
      ) i where i.cumulative>ledger.received_minor-ledger.refunded_minor
    ) due on true
  )
  select jsonb_build_object('total',(select count(*) from matches),
    'accounts',coalesce(jsonb_agg(to_jsonb(s) order by s.contracted_on desc,s.id),'[]')) into result from summary s;
  return result;
end $$;

create or replace function public.crisdal_finance_work_overview(p_actor uuid,p_currency text)
returns jsonb language plpgsql stable security invoker set search_path=pg_catalog as $$
declare result jsonb;
begin
  if not public.crisdal_ops_can(p_actor,'finance.read') then raise exception 'FINANCE_FORBIDDEN'; end if;
  if p_currency is null or p_currency not in ('PEN','USD') then raise exception 'FINANCE_FILTER'; end if;
  with reviews as materialized (
    select * from public.crisdal_finance_document_positions where currency=p_currency and state<>'registered'
  ), planned as (
    select a.id,a.title,i.value->>'label' as label,i.value->>'dueOn' as due_on,
      (i.value->>'amountMinor')::bigint as amount_minor,
      sum((i.value->>'amountMinor')::bigint) over(partition by a.id order by i.ordinality) as cumulative,
      coalesce(m.paid,0) as paid
    from public.crisdal_finance_plans p join public.crisdal_finance_accounts a on a.id=p.account_id
    cross join lateral jsonb_array_elements(p.installments) with ordinality i
    left join lateral (
      select sum(case kind when 'receipt' then amount_minor when 'refund' then -amount_minor else 0 end) as paid
      from public.crisdal_finance_movements where account_id=a.id and status='posted'
    ) m on true where a.currency=p_currency
  ), upcoming as (
    select id,title,label,due_on,least(amount_minor,cumulative-paid) pending_minor
    from planned where due_on is not null and cumulative>paid order by due_on,id limit 8
  )
  select jsonb_build_object(
    'reviewCount',(select count(*) from reviews),
    'reviews',(select coalesce(jsonb_agg(to_jsonb(r) order by r.occurred_on desc,r.id),'[]')
      from (select * from reviews order by occurred_on desc,id limit 12) r),
    'upcoming',(select coalesce(jsonb_agg(to_jsonb(u) order by u.due_on,u.id),'[]') from upcoming u)
  ) into result;
  return result;
end $$;

create function public.crisdal_finance_reconciliation_details(p_actor uuid,p_voucher uuid)
returns jsonb language plpgsql stable security invoker set search_path=pg_catalog as $$
declare result jsonb;
begin
  if not public.crisdal_ops_can(p_actor,'finance.read') then raise exception 'FINANCE_FORBIDDEN'; end if;
  select jsonb_build_object('revision',v.reconciliation_revision,'legacyReceipt',v.receipt_id,
    'account',v.account_id,'state',pos.state,'status',v.status,'totalMinor',v.total_minor,'currency',v.currency,
    'allocations',coalesce((
      select jsonb_agg(jsonb_build_object('receiptId',a.receipt_id,'amountMinor',a.amount_minor,
        'label',concat_ws(' · ',m.occurred_on::text,m.reference,m.description),'status',m.status)
        order by m.occurred_on,a.receipt_id)
      from public.crisdal_finance_allocations a join public.crisdal_finance_movements m on m.id=a.receipt_id
      where a.voucher_id=v.id and a.active
    ),'[]')) into result
  from public.crisdal_finance_vouchers v
  left join public.crisdal_finance_document_positions pos on pos.id=v.id and pos.kind='voucher'
  where v.id=p_voucher;
  return result;
end $$;

revoke all on function public.crisdal_finance_link_historical(uuid,uuid,jsonb,text),
  public.crisdal_finance_find_clients(uuid,text,int), public.crisdal_finance_reconciliation_details(uuid,uuid)
  from public,anon,authenticated;
grant execute on function public.crisdal_finance_link_historical(uuid,uuid,jsonb,text),
  public.crisdal_finance_find_clients(uuid,text,int), public.crisdal_finance_reconciliation_details(uuid,uuid)
  to service_role;

alter table public.crisdal_finance_vouchers
  add column taxed_minor bigint check(taxed_minor between 0 and 1000000000000),
  add column exempt_minor bigint check(exempt_minor between 0 and 1000000000000),
  add column unaffected_minor bigint check(unaffected_minor between 0 and 1000000000000);

create function public.crisdal_finance_validate_receiver()
returns trigger language plpgsql security invoker set search_path=pg_catalog as $$
begin
  if tg_op='UPDATE' and (new.document_type,new.document_number)
      is not distinct from (old.document_type,old.document_number) then return new; end if;
  if (new.document_type is null)<>(new.document_number is null)
    or (new.document_type='DNI' and new.document_number !~ '^[0-9]{8}$')
    or (new.document_type='RUC' and new.document_number !~ '^[0-9]{11}$')
    then raise exception 'FINANCE_RECEIVER_DOCUMENT'; end if;
  return new;
end $$;
create trigger crisdal_finance_validate_receiver
before insert or update of document_type,document_number on public.crisdal_finance_vouchers
for each row execute function public.crisdal_finance_validate_receiver();

create function public.crisdal_finance_voucher_write(p_actor uuid,p_request uuid,p_action text,p_payload jsonb,p_ip_hash text)
returns uuid language plpgsql security invoker set search_path=pg_catalog as $$
declare
  prior public.crisdal_finance_requests%rowtype;
  bases jsonb := p_payload->'taxBases';
  digest text := encode(sha256(convert_to(p_payload::text,'UTF8')),'hex');
  document_id uuid;
begin
  if not public.crisdal_ops_can(p_actor,'finance.write') then raise exception 'FINANCE_FORBIDDEN'; end if;
  if p_ip_hash is null or p_ip_hash !~ '^[a-f0-9]{64}$' then raise exception 'FINANCE_AUDIT'; end if;
  if p_action is null or p_action not in ('voucher','correct_voucher') then raise exception 'FINANCE_ACTION'; end if;
  if not (p_payload ? 'taxBases') then
    return public.crisdal_finance_write(p_actor,p_request,p_action,p_payload,p_ip_hash);
  end if;
  if jsonb_typeof(bases) is distinct from 'object' then raise exception 'FINANCE_VOUCHER_DETAIL'; end if;
  if exists(select 1 from jsonb_each(bases)
    where key not in ('taxed','exempt','unaffected') or (value<>'null' and
      (jsonb_typeof(value)<>'number' or value::text !~ '^[0-9]{1,13}$' or (value::text)::numeric>1000000000000)))
    then raise exception 'FINANCE_VOUCHER_DETAIL'; end if;
  insert into public.crisdal_finance_requests(request_id,actor_id,action,payload_hash)
    values(p_request,p_actor,p_action,digest) on conflict do nothing;
  select * into strict prior from public.crisdal_finance_requests where request_id=p_request for update;
  if prior.actor_id<>p_actor or prior.action<>p_action or prior.payload_hash<>digest then raise exception 'FINANCE_IDEMPOTENCY'; end if;
  if prior.result_id is not null then return prior.result_id; end if;
  document_id:=public.crisdal_finance_write(p_actor,p_request,p_action,p_payload,p_ip_hash);
  insert into public.crisdal_os_audit_events(actor_user_id,action,entity_type,entity_id,request_id,ip_hash,metadata)
    select p_actor,'finance.voucher_tax_bases','finance',document_id::text,p_request,p_ip_hash,
      jsonb_build_object('before',jsonb_build_object('taxed',taxed_minor,'exempt',exempt_minor,'unaffected',unaffected_minor),'after',bases)
    from public.crisdal_finance_vouchers where id=document_id;
  update public.crisdal_finance_vouchers set taxed_minor=(bases->>'taxed')::bigint,
    exempt_minor=(bases->>'exempt')::bigint,unaffected_minor=(bases->>'unaffected')::bigint where id=document_id;
  return document_id;
end $$;

create table public.crisdal_finance_purchase_documents (
  expense_id uuid primary key references public.crisdal_finance_movements(id) on delete restrict,
  supplier_name text check(length(supplier_name) between 1 and 160),
  type text not null check(type in ('pending','invoice','receipt','honorarium','other')),
  series text check(length(series) between 1 and 20),
  number text check(length(number) between 1 and 30),
  issued_on date,
  tax_id text check(tax_id ~ '^[a-zA-Z0-9-]{3,30}$'),
  documented_minor bigint check(documented_minor between 0 and 1000000000000),
  review_status text not null check(review_status in ('pending','reviewed','needs_review')),
  private_reference text check(length(private_reference) between 1 and 260),
  updated_by uuid not null references public.crisdal_os_users(id),
  updated_at timestamptz not null default now(),
  check(type<>'pending' or review_status<>'reviewed')
);
alter table public.crisdal_finance_purchase_documents enable row level security;
revoke all on public.crisdal_finance_purchase_documents from public,anon,authenticated;
grant select,insert,update on public.crisdal_finance_purchase_documents to service_role;

create function public.crisdal_finance_save_purchase(p_actor uuid,p_request uuid,p_payload jsonb,p_ip_hash text)
returns uuid language plpgsql security invoker set search_path=pg_catalog as $$
declare
  target uuid := (p_payload->>'expenseId')::uuid;
  issue_date date := (p_payload->>'date')::date;
  digest text := encode(sha256(convert_to(p_payload::text,'UTF8')),'hex');
  prior public.crisdal_finance_requests%rowtype;
  previous jsonb;
begin
  if not public.crisdal_ops_can(p_actor,'finance.write') then raise exception 'FINANCE_FORBIDDEN'; end if;
  if p_ip_hash is null or p_ip_hash !~ '^[a-f0-9]{64}$' then raise exception 'FINANCE_AUDIT'; end if;
  if issue_date>(now() at time zone 'America/Lima')::date then raise exception 'FINANCE_FUTURE'; end if;
  insert into public.crisdal_finance_requests(request_id,actor_id,action,payload_hash)
    values(p_request,p_actor,'save_purchase',digest) on conflict do nothing;
  select * into strict prior from public.crisdal_finance_requests where request_id=p_request for update;
  if prior.actor_id<>p_actor or prior.action<>'save_purchase' or prior.payload_hash<>digest then raise exception 'FINANCE_IDEMPOTENCY'; end if;
  if prior.result_id is not null then return prior.result_id; end if;
  perform 1 from public.crisdal_finance_movements where id=target and kind='expense' and status='posted' for update;
  if not found then raise exception 'FINANCE_PURCHASE_EXPENSE'; end if;
  select jsonb_build_object('type',d.type,'review_status',d.review_status,'documented_minor',d.documented_minor)
    into previous from public.crisdal_finance_purchase_documents d where d.expense_id=target;
  insert into public.crisdal_finance_purchase_documents(expense_id,supplier_name,type,series,number,issued_on,
    tax_id,documented_minor,review_status,private_reference,updated_by)
    values(target,nullif(btrim(p_payload->>'supplier'),''),p_payload->>'documentType',nullif(btrim(p_payload->>'series'),''),
      nullif(btrim(p_payload->>'number'),''),issue_date,nullif(btrim(p_payload->>'taxId'),''),
      (p_payload->>'amountMinor')::bigint,p_payload->>'reviewStatus',nullif(btrim(p_payload->>'privateReference'),''),p_actor)
  on conflict(expense_id) do update set supplier_name=excluded.supplier_name,type=excluded.type,series=excluded.series,
    number=excluded.number,issued_on=excluded.issued_on,tax_id=excluded.tax_id,documented_minor=excluded.documented_minor,
    review_status=excluded.review_status,private_reference=excluded.private_reference,updated_by=p_actor,updated_at=now();
  insert into public.crisdal_os_audit_events(actor_user_id,action,entity_type,entity_id,request_id,ip_hash,metadata)
    values(p_actor,'finance.save_purchase','finance',target::text,p_request,p_ip_hash,
      jsonb_build_object('before',previous,'type',p_payload->>'documentType','review_status',p_payload->>'reviewStatus'));
  update public.crisdal_finance_requests set result_id=target where request_id=p_request;
  return target;
end $$;

revoke all on function public.crisdal_finance_validate_receiver(),public.crisdal_finance_voucher_write(uuid,uuid,text,jsonb,text),
  public.crisdal_finance_save_purchase(uuid,uuid,jsonb,text) from public,anon,authenticated;
grant execute on function public.crisdal_finance_voucher_write(uuid,uuid,text,jsonb,text),
  public.crisdal_finance_save_purchase(uuid,uuid,jsonb,text) to service_role;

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
 perform public.crisdal_finance_voucher_write(
   p_actor,md5('crisdal:receipt+voucher:voucher:'||p_request::text)::uuid,'voucher',
   p_voucher || jsonb_build_object(
     'receiptId',receipt_id,'accountId',p_receipt->>'accountId',
     'currency',p_receipt->>'currency','sourceKind',case when p_voucher->>'sourceKind' in ('sunat_pdf','sunat_xml') then p_voucher->>'sourceKind' else 'sunat_original' end
   ),p_ip_hash
 );
 return receipt_id;
end; $$;

create or replace function public.crisdal_finance_snapshot(p_actor uuid,p_currency text,p_month date,p_account_offset integer default 0,p_movement_offset integer default 0,p_voucher_offset integer default 0)
returns jsonb language plpgsql stable security invoker set search_path=pg_catalog,public as $$
declare result_value jsonb;
begin
 if not exists(select 1 from public.crisdal_os_users u join public.crisdal_os_role_capabilities rc on rc.role_code=u.role_code where u.id=p_actor and u.active and rc.capability_code='finance.read') then raise exception 'FINANCE_FORBIDDEN'; end if;
 if p_currency not in ('PEN','USD') or extract(day from p_month)<>1 or least(p_account_offset,p_movement_offset,p_voucher_offset)<0 then raise exception 'FINANCE_FILTER'; end if;
 with periods as (
   select generate_series(p_month-interval '5 months',p_month,interval '1 month')::date as month_start
 ), cash as (
   select date_trunc('month',occurred_on::timestamp)::date as month_start,
   coalesce(sum(amount_minor) filter(where kind='receipt'),0) as received_minor,
   coalesce(sum(amount_minor) filter(where kind='refund'),0) as refunded_minor,
   coalesce(sum(amount_minor) filter(where kind='expense'),0) as expenses_minor,
   coalesce(sum(amount_minor) filter(where kind='expense' and expense_class='fixed'),0) as fixed_minor,
   coalesce(sum(amount_minor) filter(where kind='expense' and expense_class='direct'),0) as direct_minor,
   coalesce(sum(amount_minor) filter(where kind='expense' and expense_class='other'),0) as other_minor
   from public.crisdal_finance_movements where status='posted' and currency=p_currency and occurred_on>=p_month-interval '5 months' and occurred_on<p_month+interval '1 month' group by 1
 ), docs as (
   select date_trunc('month',issued_on::timestamp)::date as month_start,sum(total_minor) as documented_minor,count(*) as voucher_count
   from public.crisdal_finance_vouchers where status<>'external_void' and currency=p_currency and issued_on>=p_month-interval '5 months' and issued_on<p_month+interval '1 month' group by 1
 ), trend as (
   select to_char(p.month_start,'YYYY-MM') as month,
   coalesce(c.received_minor,0) received_minor,coalesce(c.refunded_minor,0) refunded_minor,coalesce(c.expenses_minor,0) expenses_minor,
   coalesce(c.fixed_minor,0) fixed_minor,coalesce(c.direct_minor,0) direct_minor,coalesce(c.other_minor,0) other_minor,
   coalesce(d.documented_minor,0) documented_minor,coalesce(d.voucher_count,0) voucher_count
   from periods p left join cash c using(month_start) left join docs d using(month_start)
 ), sums as (
   select account_id,coalesce(sum(amount_minor) filter(where kind='receipt'),0) received_minor,
   coalesce(sum(amount_minor) filter(where kind='refund'),0) refunded_minor,
   coalesce(sum(amount_minor) filter(where kind='expense' and expense_class='direct'),0) direct_cost_minor
   from public.crisdal_finance_movements where currency=p_currency and status='posted' and account_id is not null group by account_id
 ), balances as (
   select a.id,a.title,a.customer,a.event_date,a.contracted_on,a.currency,a.total_minor,a.reference,
   to_jsonb(a)->>'quote_id' as quote_id,
   coalesce(s.received_minor,0) received_minor,coalesce(s.refunded_minor,0) refunded_minor,
   a.total_minor-coalesce(s.received_minor,0)+coalesce(s.refunded_minor,0) pending_minor,coalesce(s.direct_cost_minor,0) direct_cost_minor
   from public.crisdal_finance_accounts a left join sums s on s.account_id=a.id where a.currency=p_currency
 ), month_movements as (
   select id,account_id,kind,currency,amount_minor,occurred_on,method,expense_class,expense_category,description,reference,status,void_reason,(select d.review_status from public.crisdal_finance_purchase_documents d where d.expense_id=m.id) as purchase_review
   from public.crisdal_finance_movements m where currency=p_currency and occurred_on>=p_month and occurred_on<p_month+interval '1 month'
 ), month_vouchers as (
   select id,account_id,receipt_id,issuer_ruc,series,number,issued_on,currency,total_minor,igv_minor,discount_minor,source_kind,items,customer,document_type,document_number,description,status,correction_reason,reconciliation_revision,taxed_minor,exempt_minor,unaffected_minor
   from public.crisdal_finance_vouchers where currency=p_currency and issued_on>=p_month and issued_on<p_month+interval '1 month'
 )
 select jsonb_build_object('currency',p_currency,'month',to_char(p_month,'YYYY-MM'),
   'totals',(select to_jsonb(t) from trend t where t.month=to_char(p_month,'YYYY-MM')),
   'trend',(select jsonb_agg(to_jsonb(t) order by t.month) from trend t),
   'open_balance_minor',(select coalesce(sum(pending_minor),0) from balances),
   'accounts_count',(select count(*) from balances),'movements_count',(select count(*) from month_movements),'vouchers_count',(select count(*) from month_vouchers),
   'accounts',(select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) from (select * from balances order by (pending_minor>0) desc, contracted_on desc,id limit 50 offset p_account_offset)x),
   'movements',(select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) from (select * from month_movements order by occurred_on desc,id limit 50 offset p_movement_offset)x),
   'vouchers',(select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) from (select * from month_vouchers order by issued_on desc,id limit 50 offset p_voucher_offset)x)
 ) into result_value;
 return result_value;
end; $$;

create or replace function public.crisdal_finance_monthly_export(p_actor uuid, p_currency text, p_month date, p_kind text)
returns jsonb language plpgsql stable security invoker set search_path=pg_catalog as $$
declare
  result jsonb;
  end_exclusive date;
begin
  if not public.crisdal_ops_can(p_actor,'finance.read') then raise exception 'FINANCE_FORBIDDEN'; end if;
  if p_currency is null or p_currency not in ('PEN','USD') or p_month is null or extract(day from p_month)<>1
     or p_month < date '2000-01-01' or p_month > date '2099-12-01'
     or p_kind is null or p_kind not in ('movements','vouchers','purchases') then raise exception 'FINANCE_FILTER'; end if;
  end_exclusive := (p_month + interval '1 month')::date;
  if p_kind='vouchers' then
    select jsonb_build_object('overflow',count(*)>5000,'rows',
        case when count(*)>5000 then null else coalesce(jsonb_agg(to_jsonb(v) order by v.issued_on desc,v.id),'[]') end)
      into result
    from (
      select id,account_id,receipt_id,issuer_ruc,series,number,issued_on,currency,total_minor,customer,
        document_type,document_number,description,status,correction_reason,source_kind,items,igv_minor,discount_minor,taxed_minor,exempt_minor,unaffected_minor,
        (select coalesce(jsonb_agg(jsonb_build_object('receipt_id',a.receipt_id,'amount_minor',a.amount_minor) order by a.receipt_id),'[]')
         from public.crisdal_finance_allocations a where a.voucher_id=v0.id and a.active) as allocation_rows
      from public.crisdal_finance_vouchers v0
      where currency=p_currency and issued_on>=p_month and issued_on<end_exclusive
      order by issued_on desc,id limit 5001
    ) v;
  elsif p_kind='purchases' then
    select jsonb_build_object('overflow',count(*)>5000,'rows',
      case when count(*)>5000 then null else coalesce(jsonb_agg(to_jsonb(b) order by b.period_on desc,b.expense_id),'[]') end)
      into result
    from (
      select d.expense_id,d.supplier_name,d.type,d.series,d.number,d.issued_on,d.tax_id,d.documented_minor,
        d.review_status,m.currency,m.occurred_on,coalesce(d.issued_on,m.occurred_on) as period_on,
        m.amount_minor as paid_minor,m.status as movement_status
      from public.crisdal_finance_purchase_documents d join public.crisdal_finance_movements m on m.id=d.expense_id
      where m.currency=p_currency and coalesce(d.issued_on,m.occurred_on)>=p_month and coalesce(d.issued_on,m.occurred_on)<end_exclusive
      order by period_on desc,d.expense_id limit 5001
    ) b;
  else
    select jsonb_build_object('overflow',count(*)>5000,'rows',
        case when count(*)>5000 then null else coalesce(jsonb_agg(to_jsonb(m) order by m.occurred_on desc,m.id),'[]') end)
      into result
    from (
      select id,account_id,kind,currency,amount_minor,occurred_on,method,expense_class,expense_category,description,reference,status,void_reason
      from public.crisdal_finance_movements
      where currency=p_currency and occurred_on>=p_month and occurred_on<end_exclusive
      order by occurred_on desc,id limit 5001
    ) m;
  end if;
  return result;
end $$;


commit;
