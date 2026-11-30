-- CANDIDATE ONLY. Not a migration. Generate via Supabase CLI after local PostgreSQL QA.
-- One-way association of an unlinked historical contract. No cash or fiscal mutations.
begin;
create function public.crisdal_finance_attach_existing_client(
  p_actor uuid,p_request uuid,p_payload jsonb,p_ip_hash text
) returns uuid language plpgsql security invoker set search_path=pg_catalog as $$
declare
  target uuid := (p_payload->>'accountId')::uuid;
  customer_id uuid := (p_payload->>'clientId')::uuid;
  reason text := btrim(p_payload->>'reason');
  digest text := encode(sha256(convert_to(p_payload::text,'UTF8')),'hex');
  prior public.crisdal_finance_requests%rowtype;
  contract public.crisdal_finance_accounts%rowtype;
  client_name text;
begin
  if not public.crisdal_ops_can(p_actor,'finance.write') then raise exception 'FINANCE_FORBIDDEN'; end if;
  if p_ip_hash is null or p_ip_hash !~ '^[a-f0-9]{64}$' then raise exception 'FINANCE_AUDIT'; end if;
  if (p_payload->'confirmed') is distinct from 'true'::jsonb or p_request is null or target is null or customer_id is null or reason is null
     or length(reason) not between 3 and 240 then raise exception 'FINANCE_HISTORICAL_LINK_DATA'; end if;
  insert into public.crisdal_finance_requests(request_id,actor_id,action,payload_hash)
    values(p_request,p_actor,'attach_existing_client',digest) on conflict do nothing;
  select * into strict prior from public.crisdal_finance_requests where request_id=p_request for update;
  if prior.actor_id<>p_actor or prior.action<>'attach_existing_client' or prior.payload_hash<>digest
    then raise exception 'FINANCE_IDEMPOTENCY'; end if;
  if prior.result_id is not null then return prior.result_id; end if;
  select * into strict contract from public.crisdal_finance_accounts where id=target for update;
  if contract.quote_id is not null then raise exception 'FINANCE_QUOTE_LOCKED'; end if;
  if contract.historical_client_id is not null then raise exception 'FINANCE_HISTORICAL_ALREADY_LINKED'; end if;
  select name into strict client_name from public.crisdal_clients where id=customer_id for key share;
  update public.crisdal_finance_accounts set historical_client_id=customer_id where id=target;
  -- Preserve legacy customer snapshot rather than rewriting original contract text.
  insert into public.crisdal_os_audit_events(actor_user_id,action,entity_type,entity_id,request_id,ip_hash,metadata)
    values(p_actor,'finance.attach_existing_client','finance',target::text,p_request,p_ip_hash,
      jsonb_build_object('client_id',customer_id,'reason',reason));
  update public.crisdal_finance_requests set result_id=target where request_id=p_request;
  return target;
end $$;
revoke all on function public.crisdal_finance_attach_existing_client(uuid,uuid,jsonb,text) from public,anon,authenticated;
grant execute on function public.crisdal_finance_attach_existing_client(uuid,uuid,jsonb,text) to service_role;
commit;
