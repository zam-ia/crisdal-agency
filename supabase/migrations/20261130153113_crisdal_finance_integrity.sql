begin;

create function public.crisdal_finance_guard_plan_total()
returns trigger language plpgsql security invoker set search_path=pg_catalog as $$
begin
  if new.total_minor is distinct from old.total_minor and exists (
    select 1 from public.crisdal_finance_plans p
    where p.account_id=old.id and jsonb_array_length(p.installments)>0
  ) then raise exception 'FINANCE_PLAN_CONFIRMATION'; end if;
  return new;
end $$;

create trigger crisdal_finance_guard_plan_total
before update of total_minor on public.crisdal_finance_accounts
for each row execute function public.crisdal_finance_guard_plan_total();

create function public.crisdal_finance_adjust_historical(
  p_actor uuid, p_request uuid, p_payload jsonb, p_ip_hash text
) returns uuid language plpgsql security invoker set search_path=pg_catalog as $$
declare
  prior public.crisdal_finance_requests%rowtype;
  contract public.crisdal_finance_accounts%rowtype;
  old_installments jsonb;
  digest text := encode(sha256(convert_to(p_payload::text,'UTF8')),'hex');
begin
  if not public.crisdal_ops_can(p_actor,'finance.write') then raise exception 'FINANCE_FORBIDDEN'; end if;
  if p_ip_hash is null or p_ip_hash !~ '^[a-f0-9]{64}$' then raise exception 'FINANCE_AUDIT'; end if;
  -- Match the ledger's lock order and exact request hash, including the explicit confirmation.
  insert into public.crisdal_finance_requests(request_id,actor_id,action,payload_hash)
  values(p_request,p_actor,'adjust_account',digest) on conflict do nothing;
  select * into strict prior from public.crisdal_finance_requests where request_id=p_request for update;
  if prior.actor_id<>p_actor or prior.action<>'adjust_account' or prior.payload_hash<>digest then
    raise exception 'FINANCE_IDEMPOTENCY';
  end if;
  if prior.result_id is not null then return prior.result_id; end if;
  select * into strict contract from public.crisdal_finance_accounts
    where id=(p_payload->>'accountId')::uuid for update;
  if contract.quote_id is not null and contract.total_minor is distinct from (p_payload->>'amountMinor')::bigint then
    raise exception 'FINANCE_QUOTE_LOCKED';
  end if;
  if contract.total_minor is distinct from (p_payload->>'amountMinor')::bigint then
    select installments into old_installments from public.crisdal_finance_plans where account_id=contract.id;
    if jsonb_array_length(old_installments)>0 then
      if (p_payload->'invalidatePlan') is distinct from 'true'::jsonb then raise exception 'FINANCE_PLAN_CONFIRMATION'; end if;
      update public.crisdal_finance_plans set installments='[]',updated_by=p_actor,updated_at=now()
        where account_id=contract.id;
      insert into public.crisdal_os_audit_events(actor_user_id,action,entity_type,entity_id,request_id,ip_hash,metadata)
      values(p_actor,'finance.payment_plan_invalidated','finance',contract.id::text,p_request,p_ip_hash,
        jsonb_build_object('previous_installments',old_installments,'previous_total_minor',contract.total_minor));
    end if;
  end if;
  return public.crisdal_finance_write(p_actor,p_request,'adjust_account',p_payload,p_ip_hash);
end $$;

-- Treat blank references and cash as distinct real payments. Historical rows are left intact.
create index crisdal_finance_bank_duplicate_lookup on public.crisdal_finance_movements
  (account_id,currency,method,occurred_on,amount_minor,lower(btrim(reference)))
  where status='posted' and kind='receipt' and method in ('yape','plin','transfer','card')
    and nullif(btrim(reference),'') is not null;

create function public.crisdal_finance_guard_bank_receipt()
returns trigger language plpgsql security invoker set search_path=pg_catalog as $$
begin
  if new.kind='receipt' and new.status='posted' and new.method in ('yape','plin','transfer','card')
     and nullif(btrim(new.reference),'') is not null then
    -- The ledger already holds this lock. Taking it here also protects other writers.
    perform 1 from public.crisdal_finance_accounts where id=new.account_id for update;
    if exists (
      select 1 from public.crisdal_finance_movements m
      where m.account_id=new.account_id and m.currency=new.currency and m.kind='receipt' and m.status='posted'
        and m.method=new.method and m.method in ('yape','plin','transfer','card')
        and m.occurred_on=new.occurred_on and m.amount_minor=new.amount_minor
        and nullif(btrim(m.reference),'') is not null and lower(btrim(m.reference))=lower(btrim(new.reference))
    ) then raise exception 'FINANCE_DUPLICATE_BANK_RECEIPT'; end if;
  end if;
  return new;
end $$;

create trigger crisdal_finance_guard_bank_receipt
before insert on public.crisdal_finance_movements
for each row execute function public.crisdal_finance_guard_bank_receipt();

-- This competes for the very same unique key as the writer. An uncommitted write cannot be
-- mistaken for a cancellation. If cancellation wins, a delayed write cannot commit.
create function public.crisdal_finance_cancel_request(
  p_actor uuid, p_request uuid, p_combined boolean, p_ip_hash text
) returns text language plpgsql security invoker set search_path=pg_catalog set lock_timeout='1500ms' as $$
declare
  target uuid := case when p_combined then md5('crisdal:receipt+voucher:receipt:'||p_request::text)::uuid else p_request end;
  prior public.crisdal_finance_requests%rowtype;
  inserted int;
begin
  if not public.crisdal_ops_can(p_actor,'finance.write') then raise exception 'FINANCE_FORBIDDEN'; end if;
  if p_ip_hash is null or p_ip_hash !~ '^[a-f0-9]{64}$' then raise exception 'FINANCE_AUDIT'; end if;
  insert into public.crisdal_finance_requests(request_id,actor_id,action,payload_hash)
    values(target,p_actor,'cancelled',repeat('0',64)) on conflict do nothing;
  get diagnostics inserted = row_count;
  select * into strict prior from public.crisdal_finance_requests where request_id=target for update;
  if prior.actor_id<>p_actor then raise exception 'FINANCE_FORBIDDEN'; end if;
  if prior.result_id is not null then return 'recorded'; end if;
  if prior.action<>'cancelled' then return 'pending'; end if;
  if inserted=1 then
    insert into public.crisdal_os_audit_events(actor_user_id,action,entity_type,entity_id,request_id,ip_hash)
    values(p_actor,'finance.request_cancelled','finance',target::text,target,p_ip_hash);
  end if;
  return 'cancelled';
exception when lock_not_available then
  return 'pending';
end $$;

revoke all on function public.crisdal_finance_guard_plan_total(), public.crisdal_finance_guard_bank_receipt(),
  public.crisdal_finance_adjust_historical(uuid,uuid,jsonb,text), public.crisdal_finance_cancel_request(uuid,uuid,boolean,text)
  from public,anon,authenticated;
grant execute on function public.crisdal_finance_adjust_historical(uuid,uuid,jsonb,text),
  public.crisdal_finance_cancel_request(uuid,uuid,boolean,text) to service_role;

commit;
