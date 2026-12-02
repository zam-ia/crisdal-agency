begin;

alter table public.crisdal_finance_vouchers
  add column reconciliation_revision integer not null default 0 check(reconciliation_revision>=0);

create table public.crisdal_finance_allocations (
  voucher_id uuid not null references public.crisdal_finance_vouchers(id) on delete restrict,
  receipt_id uuid not null references public.crisdal_finance_movements(id) on delete restrict,
  amount_minor bigint not null check(amount_minor between 1 and 1000000000000),
  active boolean not null default true,
  updated_by uuid not null references public.crisdal_os_users(id),
  updated_at timestamptz not null default now(),
  primary key(voucher_id,receipt_id)
);
create index crisdal_finance_allocations_receipt on public.crisdal_finance_allocations(receipt_id) where active;
alter table public.crisdal_finance_allocations enable row level security;
revoke all on public.crisdal_finance_allocations from public,anon,authenticated;
grant select,insert,update on public.crisdal_finance_allocations to service_role;

-- A legacy link is retained as evidence, with no asserted split. Only an exact, exclusive
-- link counts as reconciled. Explicit assignments replace a document's legacy link.
create view public.crisdal_finance_document_links with(security_invoker=true) as
  select a.voucher_id,a.receipt_id,a.amount_minor,false as legacy
    from public.crisdal_finance_allocations a where a.active
  union all
  select v.id,v.receipt_id,v.total_minor,true from public.crisdal_finance_vouchers v
    where v.reconciliation_revision=0 and v.receipt_id is not null;

create view public.crisdal_finance_document_positions with(security_invoker=true) as
  select m.id,m.account_id,m.currency,m.occurred_on,m.amount_minor,m.description,m.status,'receipt'::text as kind,
    case when m.status='voided' or coverage.exceptions or (coverage.legacy and coverage.n>1)
           or coverage.amount>m.amount_minor then 'needs_review'
         when coverage.amount=0 then 'pending_review'
         when coverage.amount<m.amount_minor then 'partially_linked'
         else 'registered' end as state
    from public.crisdal_finance_movements m
    cross join lateral (
      select count(*) as n,coalesce(sum(l.amount_minor) filter(where v.status<>'external_void'),0) as amount,
        bool_or(l.legacy) as legacy,
        bool_or(v.status='external_void' or v.account_id is distinct from m.account_id
          or v.currency<>m.currency or (l.legacy and l.amount_minor<>m.amount_minor)) as exceptions
      from public.crisdal_finance_document_links l join public.crisdal_finance_vouchers v on v.id=l.voucher_id
      where l.receipt_id=m.id
    ) coverage
    where m.kind='receipt' and (m.status='posted' or coverage.n>0)
  union all
  select v.id,v.account_id,v.currency,v.issued_on,v.total_minor,v.description,v.status,'voucher',
    case when v.status='external_void' or coverage.exceptions or coverage.amount=0 or coverage.amount>v.total_minor
           then 'needs_review'
         when coverage.amount<v.total_minor then 'partially_linked'
         else 'registered' end
    from public.crisdal_finance_vouchers v
    cross join lateral (
      select count(*) as n,coalesce(sum(l.amount_minor) filter(where m.status='posted'),0) as amount,
        bool_or(m.status<>'posted' or m.account_id is distinct from v.account_id or m.currency<>v.currency
          or (l.legacy and (l.amount_minor<>m.amount_minor or exists(
            select 1 from public.crisdal_finance_document_links competing
            where competing.receipt_id=m.id and competing.voucher_id<>v.id
          )))) as exceptions
      from public.crisdal_finance_document_links l join public.crisdal_finance_movements m on m.id=l.receipt_id
      where l.voucher_id=v.id
    ) coverage
    where v.status<>'external_void' or coverage.n>0
  union all
  select m.id,m.account_id,m.currency,m.occurred_on,m.amount_minor,m.description,m.status,'refund','needs_review'
    from public.crisdal_finance_movements m where m.kind='refund' and m.status='posted'
      and exists(select 1 from public.crisdal_finance_vouchers v where v.account_id=m.account_id);

revoke all on public.crisdal_finance_document_links,public.crisdal_finance_document_positions from public,anon,authenticated;
grant select on public.crisdal_finance_document_links,public.crisdal_finance_document_positions to service_role;

create function public.crisdal_finance_guard_voucher_allocation()
returns trigger language plpgsql security invoker set search_path=pg_catalog as $$
declare assigned numeric;
begin
  if tg_op='UPDATE' and old.reconciliation_revision>0 then
    select coalesce(sum(amount_minor),0) into assigned
      from public.crisdal_finance_allocations where voucher_id=old.id and active;
    if (assigned>0 and (new.account_id is distinct from old.account_id or new.currency<>old.currency or new.total_minor<assigned))
       or new.receipt_id is not null then raise exception 'FINANCE_RECONCILIATION_CONFLICT'; end if;
  end if;
  if new.receipt_id is not null and (tg_op='INSERT' or new.receipt_id is distinct from old.receipt_id) and exists(
    select 1 from public.crisdal_finance_allocations a
    join public.crisdal_finance_vouchers v on v.id=a.voucher_id
    where a.receipt_id=new.receipt_id and a.active and v.status<>'external_void'
  ) then raise exception 'FINANCE_RECONCILIATION_CONFLICT'; end if;
  return new;
end $$;

create trigger crisdal_finance_guard_voucher_allocation
before insert or update of account_id,receipt_id,currency,total_minor on public.crisdal_finance_vouchers
for each row execute function public.crisdal_finance_guard_voucher_allocation();

create function public.crisdal_finance_save_allocations(p_actor uuid,p_request uuid,p_payload jsonb,p_ip_hash text)
returns uuid language plpgsql security invoker set search_path=pg_catalog as $$
declare
  target uuid := (p_payload->>'voucherId')::uuid;
  requested jsonb := p_payload->'allocations';
  expected integer := (p_payload->>'revision')::integer;
  reason text := btrim(p_payload->>'reason');
  digest text := encode(sha256(convert_to(p_payload::text,'UTF8')),'hex');
  prior public.crisdal_finance_requests%rowtype;
  document public.crisdal_finance_vouchers%rowtype;
  original_account uuid;
  available numeric;
  allocated numeric := 0;
  stale_links jsonb;
  entry record;
begin
  if not public.crisdal_ops_can(p_actor,'finance.write') then raise exception 'FINANCE_FORBIDDEN'; end if;
  if p_ip_hash is null or p_ip_hash !~ '^[a-f0-9]{64}$' then raise exception 'FINANCE_AUDIT'; end if;
  if expected is null or expected<0 or reason is null or length(reason) not between 3 and 240
      or jsonb_typeof(requested) is distinct from 'array' or jsonb_array_length(requested)>30 then
    raise exception 'FINANCE_RECONCILIATION_DATA';
  end if;
  if exists(select 1 from jsonb_array_elements(requested) x
      where jsonb_typeof(x->'amountMinor') is distinct from 'number'
      or coalesce(x->>'amountMinor','') !~ '^[1-9][0-9]{0,12}$'
      or (x->>'amountMinor')::numeric>1000000000000 or nullif(x->>'receiptId','') is null)
    then raise exception 'FINANCE_RECONCILIATION_DATA'; end if;
  if (select count(distinct (x->>'receiptId')::uuid) from jsonb_array_elements(requested) x)<>jsonb_array_length(requested)
    then raise exception 'FINANCE_RECONCILIATION_DATA'; end if;

  insert into public.crisdal_finance_requests(request_id,actor_id,action,payload_hash)
  values(p_request,p_actor,'save_allocations',digest) on conflict do nothing;
  select * into strict prior from public.crisdal_finance_requests where request_id=p_request for update;
  if prior.actor_id<>p_actor or prior.action<>'save_allocations' or prior.payload_hash<>digest
    then raise exception 'FINANCE_IDEMPOTENCY'; end if;
  if prior.result_id is not null then return prior.result_id; end if;

  select account_id into strict original_account from public.crisdal_finance_vouchers where id=target;
  if original_account is null then raise exception 'FINANCE_ACCOUNT_REQUIRED'; end if;
  -- Share the account lock with receipts, refunds, corrections and other conciliations.
  perform 1 from public.crisdal_finance_accounts where id=original_account for update;
  select * into strict document from public.crisdal_finance_vouchers where id=target for update;
  if document.account_id is distinct from original_account or document.status='external_void'
     or document.reconciliation_revision<>expected then raise exception 'FINANCE_RECONCILIATION_STALE'; end if;
  for entry in
    select (x->>'receiptId')::uuid as id,(x->>'amountMinor')::bigint as amount
    from jsonb_array_elements(requested) x order by 1
  loop
    select m.amount_minor into available from public.crisdal_finance_movements m
    where m.id=entry.id and m.kind='receipt' and m.status='posted'
      and m.account_id=original_account and m.currency=document.currency for update;
    if not found then raise exception 'FINANCE_VOUCHER_LINK'; end if;
    if exists(select 1 from public.crisdal_finance_vouchers v
      where v.receipt_id=entry.id and v.id<>target and v.status<>'external_void' and v.reconciliation_revision=0)
      then raise exception 'FINANCE_RECONCILIATION_LEGACY'; end if;
    available:=available-coalesce((
      select sum(a.amount_minor) from public.crisdal_finance_allocations a
      join public.crisdal_finance_vouchers v on v.id=a.voucher_id
      where a.receipt_id=entry.id and a.active and v.id<>target and v.status<>'external_void'
    ),0);
    allocated:=allocated+entry.amount;
    if entry.amount>available or allocated>document.total_minor then raise exception 'FINANCE_RECONCILIATION_LIMIT'; end if;
  end loop;

  select coalesce(jsonb_agg(jsonb_build_object('receiptId',receipt_id,'amountMinor',amount_minor)),'[]')
    into stale_links from public.crisdal_finance_allocations where voucher_id=target and active;
  update public.crisdal_finance_allocations set active=false,updated_by=p_actor,updated_at=now()
    where voucher_id=target and active;
  insert into public.crisdal_finance_allocations(voucher_id,receipt_id,amount_minor,updated_by)
    select target,(x->>'receiptId')::uuid,(x->>'amountMinor')::bigint,p_actor from jsonb_array_elements(requested) x
  on conflict(voucher_id,receipt_id) do update
    set active=true,amount_minor=excluded.amount_minor,updated_by=p_actor,updated_at=now();
  update public.crisdal_finance_vouchers set receipt_id=null,reconciliation_revision=expected+1 where id=target;
  insert into public.crisdal_os_audit_events(actor_user_id,action,entity_type,entity_id,request_id,ip_hash,metadata)
  values(p_actor,'finance.save_allocations','finance',target::text,p_request,p_ip_hash,
    jsonb_build_object('before',stale_links,'after',requested,'legacy_receipt_id',document.receipt_id,'reason',reason));
  update public.crisdal_finance_requests set result_id=target where request_id=p_request;
  return target;
end $$;

revoke all on function public.crisdal_finance_guard_voucher_allocation(),
  public.crisdal_finance_save_allocations(uuid,uuid,jsonb,text) from public,anon,authenticated;
grant execute on function public.crisdal_finance_save_allocations(uuid,uuid,jsonb,text) to service_role;

commit;
