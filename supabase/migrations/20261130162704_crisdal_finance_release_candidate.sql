begin;

create table public.crisdal_finance_runtime (
  singleton boolean primary key default true check(singleton),
  write_enabled boolean not null default true
);
insert into public.crisdal_finance_runtime(singleton) values(true);
alter table public.crisdal_finance_runtime enable row level security;
revoke all on public.crisdal_finance_runtime from public,anon,authenticated,service_role;
grant select on public.crisdal_finance_runtime to service_role;
-- A locking SELECT requires UPDATE privilege on at least one column. This column can only
-- remain true. The service role cannot change write_enabled or remove the switch.
grant update(singleton) on public.crisdal_finance_runtime to service_role;

create function public.crisdal_finance_assert_writable()
returns trigger language plpgsql security invoker set search_path=pg_catalog as $$
declare allowed boolean;
begin
  if tg_table_name='crisdal_finance_requests' then
    if tg_op<>'INSERT' and old.action like 'ops.%' and old.action<>'ops.quote_accept'
      and (tg_op='DELETE' or (new.action like 'ops.%' and new.action<>'ops.quote_accept')) then
      return case when tg_op='DELETE' then old else new end;
    end if;
    if tg_op='INSERT' and new.action like 'ops.%' and new.action<>'ops.quote_accept' then return new; end if;
  end if;
  select write_enabled into allowed from public.crisdal_finance_runtime where singleton for share;
  if allowed is distinct from true then raise exception 'FINANCE_READ_ONLY'; end if;
  return case when tg_op='DELETE' then old else new end;
end $$;

-- Protect existing RPCs and older application revisions as well as the RC.
do $$
declare relation text;
begin
  foreach relation in array array['crisdal_finance_accounts','crisdal_finance_plans','crisdal_finance_movements',
    'crisdal_finance_vouchers','crisdal_finance_allocations','crisdal_finance_purchase_documents','crisdal_finance_requests']
  loop
    execute format('create trigger aa_crisdal_finance_read_only before insert or update or delete on public.%I
      for each row execute function public.crisdal_finance_assert_writable()',relation);
  end loop;
end $$;
revoke all on function public.crisdal_finance_assert_writable() from public,anon,authenticated;

create function public.crisdal_finance_associate_client(p_actor uuid,p_request uuid,p_payload jsonb,p_ip_hash text)
returns uuid language plpgsql security invoker set search_path=pg_catalog as $$
declare
  target uuid := (p_payload->>'accountId')::uuid;
  client uuid := (p_payload->>'clientId')::uuid;
  expected uuid := (p_payload->>'previousClientId')::uuid;
  digest text := encode(sha256(convert_to(p_payload::text,'UTF8')),'hex');
  prior public.crisdal_finance_requests%rowtype;
  contract public.crisdal_finance_accounts%rowtype;
begin
  if not public.crisdal_ops_can(p_actor,'finance.write') then raise exception 'FINANCE_FORBIDDEN'; end if;
  if p_ip_hash is null or p_ip_hash !~ '^[a-f0-9]{64}$' then raise exception 'FINANCE_AUDIT'; end if;
  if client is null or (p_payload->'confirmed') is distinct from 'true'::jsonb then raise exception 'FINANCE_CLIENT_CONFIRMATION'; end if;
  insert into public.crisdal_finance_requests(request_id,actor_id,action,payload_hash)
    values(p_request,p_actor,'associate_client',digest) on conflict do nothing;
  select * into strict prior from public.crisdal_finance_requests where request_id=p_request for update;
  if prior.actor_id<>p_actor or prior.action<>'associate_client' or prior.payload_hash<>digest then raise exception 'FINANCE_IDEMPOTENCY'; end if;
  if prior.result_id is not null then return prior.result_id; end if;
  select * into strict contract from public.crisdal_finance_accounts where id=target for update;
  if contract.quote_id is not null then raise exception 'FINANCE_QUOTE_LOCKED'; end if;
  if contract.historical_client_id is distinct from expected then raise exception 'FINANCE_CLIENT_STALE'; end if;
  perform 1 from public.crisdal_clients where id=client;
  if not found then raise exception 'FINANCE_CLIENT_MISSING'; end if;
  if client is distinct from expected then
    update public.crisdal_finance_accounts set historical_client_id=client where id=target;
    insert into public.crisdal_os_audit_events(actor_user_id,action,entity_type,entity_id,request_id,ip_hash,metadata)
    values(p_actor,'finance.associate_client','finance',target::text,p_request,p_ip_hash,
      jsonb_build_object('previous_client_id',expected,'client_id',client));
  end if;
  update public.crisdal_finance_requests set result_id=target where request_id=p_request;
  return target;
end $$;
revoke all on function public.crisdal_finance_associate_client(uuid,uuid,jsonb,text) from public,anon,authenticated;
grant execute on function public.crisdal_finance_associate_client(uuid,uuid,jsonb,text) to service_role;

alter table public.crisdal_finance_purchase_documents
  add column shared_document_expense_id uuid references public.crisdal_finance_purchase_documents(expense_id) on delete restrict,
  add constraint finance_purchase_shared_shape check(shared_document_expense_id is null or
    (shared_document_expense_id<>expense_id and supplier_name is null and type='pending' and tax_id is null and
     series is null and number is null and issued_on is null and documented_minor is null and review_status='pending'));
create index finance_purchase_shared_source on public.crisdal_finance_purchase_documents(shared_document_expense_id)
  where shared_document_expense_id is not null;

create function public.crisdal_finance_purchase_identity(p_tax text,p_type text,p_series text,p_number text)
returns text language sql immutable security invoker set search_path=pg_catalog as $$
  select case when p_type in ('invoice','receipt','honorarium','other') and tax<>'' and series<>'' and num<>''
    then tax||':'||p_type||':'||series||':'||
      case when num ~ '^[0-9]+$' then coalesce(nullif(ltrim(num,'0'),''),'0') else num end end
  from (select upper(regexp_replace(coalesce(p_tax,''),'[[:space:].-]+','','g')) as tax,
    upper(regexp_replace(coalesce(p_series,''),'[[:space:].-]+','','g')) as series,
    upper(regexp_replace(coalesce(p_number,''),'[[:space:].-]+','','g')) as num) n
$$;
create index finance_purchase_fiscal_identity on public.crisdal_finance_purchase_documents
  (public.crisdal_finance_purchase_identity(tax_id,type,series,number)) where shared_document_expense_id is null;

create function public.crisdal_finance_purchase_candidates(p_actor uuid,p_expense uuid,p_tax text,p_type text,p_series text,p_number text)
returns jsonb language plpgsql stable security invoker set search_path=pg_catalog as $$
declare
  result jsonb;
  fiscal_key text := public.crisdal_finance_purchase_identity(p_tax,p_type,p_series,p_number);
begin
  if not public.crisdal_ops_can(p_actor,'finance.write') then raise exception 'FINANCE_FORBIDDEN'; end if;
  if fiscal_key is null then return '[]'; end if;
  select coalesce(jsonb_agg(to_jsonb(c) order by c.issued_on,c.expense_id),'[]') into result
  from (
    select d.expense_id,d.supplier_name,d.series,d.number,d.issued_on,d.documented_minor,m.currency
    from public.crisdal_finance_purchase_documents d
    join public.crisdal_finance_movements m on m.id=d.expense_id
    where d.expense_id<>p_expense and d.shared_document_expense_id is null
      and public.crisdal_finance_purchase_identity(d.tax_id,d.type,d.series,d.number)=fiscal_key
    order by d.issued_on,d.expense_id limit 15
  ) c;
  return result;
end $$;

create or replace function public.crisdal_finance_save_purchase(p_actor uuid,p_request uuid,p_payload jsonb,p_ip_hash text)
returns uuid language plpgsql security invoker set search_path=pg_catalog as $$
declare
  target uuid := (p_payload->>'expenseId')::uuid;
  source_id uuid := (p_payload->>'sharedExpenseId')::uuid;
  doc_type text := p_payload->>'documentType';
  review text := p_payload->>'reviewStatus';
  tax text := nullif(upper(regexp_replace(coalesce(p_payload->>'taxId',''),'[[:space:].-]+','','g')),'');
  series_value text := nullif(btrim(p_payload->>'series'),'');
  number_value text := nullif(btrim(p_payload->>'number'),'');
  issue_date date := (p_payload->>'date')::date;
  documented bigint := (p_payload->>'amountMinor')::bigint;
  current_key text := public.crisdal_finance_purchase_identity(tax,doc_type,series_value,number_value);
  digest text := encode(sha256(convert_to(p_payload::text,'UTF8')),'hex');
  prior public.crisdal_finance_requests%rowtype;
  previous public.crisdal_finance_purchase_documents%rowtype;
  source_doc public.crisdal_finance_purchase_documents%rowtype;
  target_currency text;
  old_key text;
  guard_key text;
begin
  if not public.crisdal_ops_can(p_actor,'finance.write') then raise exception 'FINANCE_FORBIDDEN'; end if;
  if p_ip_hash is null or p_ip_hash !~ '^[a-f0-9]{64}$' then raise exception 'FINANCE_AUDIT'; end if;
  insert into public.crisdal_finance_requests(request_id,actor_id,action,payload_hash)
    values(p_request,p_actor,'save_purchase',digest) on conflict do nothing;
  select * into strict prior from public.crisdal_finance_requests where request_id=p_request for update;
  if prior.actor_id<>p_actor or prior.action<>'save_purchase' or prior.payload_hash<>digest then raise exception 'FINANCE_IDEMPOTENCY'; end if;
  if prior.result_id is not null then return prior.result_id; end if;
  select currency into target_currency from public.crisdal_finance_movements where id=target and kind='expense' and status='posted' for update;
  if not found then raise exception 'FINANCE_PURCHASE_EXPENSE'; end if;
  select * into previous from public.crisdal_finance_purchase_documents where expense_id=target;
  old_key:=public.crisdal_finance_purchase_identity(previous.tax_id,previous.type,previous.series,previous.number);
  -- Coordinate competing fiscal identities before acquiring either document row.
  for guard_key in select distinct k from unnest(array[old_key,current_key]) k where k is not null order by k
  loop
    perform pg_advisory_xact_lock(hashtextextended('crisdal.purchase:'||guard_key,0));
  end loop;
  if (source_id is not null or current_key is distinct from old_key)
    and exists(select 1 from public.crisdal_finance_purchase_documents where shared_document_expense_id=target)
    then raise exception 'FINANCE_PURCHASE_SHARED'; end if;

  if source_id is not null then
    select * into source_doc from public.crisdal_finance_purchase_documents
      where expense_id=source_id and shared_document_expense_id is null for update;
    if source_id=target or current_key is null or not found
      or current_key is distinct from public.crisdal_finance_purchase_identity(source_doc.tax_id,source_doc.type,source_doc.series,source_doc.number)
      or target_currency is distinct from (select currency from public.crisdal_finance_movements where id=source_id)
      or (source_id is distinct from previous.shared_document_expense_id and (p_payload->'confirmShared') is distinct from 'true'::jsonb)
      then raise exception 'FINANCE_PURCHASE_LINK'; end if;
  else
    if issue_date>(now() at time zone 'America/Lima')::date then raise exception 'FINANCE_FUTURE'; end if;
    if doc_type='pending' and (review='reviewed' or series_value is not null or number_value is not null
      or issue_date is not null or documented is not null) then raise exception 'FINANCE_PURCHASE_FIELDS'; end if;
    if review='reviewed' and (issue_date is null or documented is null
      or (doc_type in ('invoice','receipt','honorarium') and (current_key is null or tax !~ '^[A-Z0-9]{3,30}$')))
      then raise exception 'FINANCE_PURCHASE_FIELDS'; end if;
    if current_key is not null and exists(
      select 1 from public.crisdal_finance_purchase_documents d where d.expense_id<>target and d.shared_document_expense_id is null
      and public.crisdal_finance_purchase_identity(d.tax_id,d.type,d.series,d.number)=current_key
    ) then raise exception 'FINANCE_PURCHASE_DUPLICATE'; end if;
  end if;

  insert into public.crisdal_finance_purchase_documents(expense_id,supplier_name,type,series,number,issued_on,tax_id,
    documented_minor,review_status,private_reference,shared_document_expense_id,updated_by)
  values(target,case when source_id is null then nullif(btrim(p_payload->>'supplier'),'') end,
    case when source_id is null then doc_type else 'pending' end,
    case when source_id is null then series_value end,case when source_id is null then number_value end,
    case when source_id is null then issue_date end,case when source_id is null then tax end,
    case when source_id is null then documented end,case when source_id is null then review else 'pending' end,
    nullif(btrim(p_payload->>'privateReference'),''),source_id,p_actor)
  on conflict(expense_id) do update set supplier_name=excluded.supplier_name,type=excluded.type,series=excluded.series,
    number=excluded.number,issued_on=excluded.issued_on,tax_id=excluded.tax_id,documented_minor=excluded.documented_minor,
    review_status=excluded.review_status,private_reference=excluded.private_reference,
    shared_document_expense_id=excluded.shared_document_expense_id,updated_by=p_actor,updated_at=now();
  insert into public.crisdal_os_audit_events(actor_user_id,action,entity_type,entity_id,request_id,ip_hash,metadata)
  values(p_actor,'finance.save_purchase','finance',target::text,p_request,p_ip_hash,
    jsonb_build_object('before',jsonb_build_object('type',previous.type,'review_status',previous.review_status,
      'documented_minor',previous.documented_minor,'shared_expense_id',previous.shared_document_expense_id),
      'type',doc_type,'review_status',review,'shared_expense_id',source_id));
  update public.crisdal_finance_requests set result_id=target where request_id=p_request;
  return target;
end $$;

create view public.crisdal_finance_purchase_projection with(security_invoker=true) as
  select p.expense_id,p.shared_document_expense_id,a.supplier_name,a.type,a.series,a.number,a.issued_on,a.tax_id,
    a.documented_minor as source_documented_minor,
    case when p.shared_document_expense_id is null and not duplicate.flag then a.documented_minor end as documented_minor,
    case when duplicate.flag then 'needs_review' else a.review_status end as review_status,p.private_reference,
    duplicate.flag as possible_duplicate
  from public.crisdal_finance_purchase_documents p
  join public.crisdal_finance_purchase_documents a on a.expense_id=coalesce(p.shared_document_expense_id,p.expense_id)
  cross join lateral (select exists(
    select 1 from public.crisdal_finance_purchase_documents other
      where other.expense_id<>a.expense_id and other.shared_document_expense_id is null
        and public.crisdal_finance_purchase_identity(other.tax_id,other.type,other.series,other.number)
          =public.crisdal_finance_purchase_identity(a.tax_id,a.type,a.series,a.number)
  ) as flag) duplicate;

revoke all on public.crisdal_finance_purchase_projection from public,anon,authenticated;
grant select on public.crisdal_finance_purchase_projection to service_role;
revoke all on function public.crisdal_finance_purchase_identity(text,text,text,text),
  public.crisdal_finance_purchase_candidates(uuid,uuid,text,text,text,text) from public,anon,authenticated;
grant execute on function public.crisdal_finance_purchase_identity(text,text,text,text),
  public.crisdal_finance_purchase_candidates(uuid,uuid,text,text,text,text) to service_role;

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
   select id,account_id,kind,currency,amount_minor,occurred_on,method,expense_class,expense_category,description,reference,status,void_reason,(select d.review_status from public.crisdal_finance_purchase_projection d where d.expense_id=m.id) as purchase_review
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
        d.review_status,d.shared_document_expense_id,d.possible_duplicate,m.currency,m.occurred_on,coalesce(d.issued_on,m.occurred_on) as period_on,
        m.amount_minor as paid_minor,m.status as movement_status
      from public.crisdal_finance_purchase_projection d join public.crisdal_finance_movements m on m.id=d.expense_id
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
