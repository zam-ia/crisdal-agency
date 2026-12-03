-- Run against an isolated database with the Finance 2.1 integrity migration. Fixtures roll back.
begin;
insert into auth.users(id) values ('32100000-0000-4000-8000-000000000001');
insert into public.crisdal_os_users(id,auth_user_id,email,display_name,role_code)
values ('32100000-0000-4000-8000-000000000002','32100000-0000-4000-8000-000000000001','integrity@qa.example.test','Finance QA','owner');
set local role service_role;

do $$
declare
  actor constant uuid := '32100000-0000-4000-8000-000000000002';
  audit_hash constant text := repeat('b',64);
  adjustment uuid := gen_random_uuid();
  cancelled uuid := gen_random_uuid();
  combined uuid := gen_random_uuid();
  payment uuid := gen_random_uuid();
  account uuid;
  ledger_id uuid;
  payload jsonb;
  receipt jsonb;
begin
  assert not has_function_privilege('authenticated','public.crisdal_finance_cancel_request(uuid,uuid,boolean,text)','execute');
  account := public.crisdal_finance_write(actor,gen_random_uuid(),'account',
    '{"title":"Contrato QA","customer":"Cliente sintetico","currency":"PEN","date":"2025-04-01","amountMinor":100000}',audit_hash);
  perform public.crisdal_finance_save_plan(actor,gen_random_uuid(),account,'requested',
    '[{"label":"Adelanto","amountMinor":50000,"dueOn":"2025-04-01"},{"label":"Saldo","amountMinor":50000,"dueOn":"2025-04-30"}]',audit_hash);
  payload:=jsonb_build_object('accountId',account,'amountMinor',120000,'reason','Contrato rectificado de ensayo');
  begin
    perform public.crisdal_finance_adjust_historical(actor,adjustment,payload,audit_hash);
    raise exception 'expected safeguard';
  exception when raise_exception then assert sqlerrm='FINANCE_PLAN_CONFIRMATION',sqlerrm; end;
  begin
    perform public.crisdal_finance_write(actor,gen_random_uuid(),'adjust_account',payload,audit_hash);
    raise exception 'legacy RPC bypass';
  exception when raise_exception then assert sqlerrm='FINANCE_PLAN_CONFIRMATION',sqlerrm; end;
  assert (select jsonb_array_length(installments)=2 from public.crisdal_finance_plans where account_id=account);
  payload:=payload || '{"invalidatePlan":true}';
  assert public.crisdal_finance_adjust_historical(actor,adjustment,payload,audit_hash)=account;
  assert public.crisdal_finance_adjust_historical(actor,adjustment,payload,audit_hash)=account;
  assert (select installments='[]' and document_preference='requested' from public.crisdal_finance_plans where account_id=account);
  assert (select total_minor=120000 from public.crisdal_finance_accounts where id=account);
  assert (select count(*)=1 from public.crisdal_os_audit_events where request_id=adjustment and action='finance.payment_plan_invalidated'
    and jsonb_array_length(metadata->'previous_installments')=2);

  receipt:=jsonb_build_object('kind','receipt','accountId',account,'currency','PEN','amountMinor',10000,
    'date','2025-04-16','method','plin','description','Cobro sintetico','reference','PLIN-QA-11');
  ledger_id:=public.crisdal_finance_write(actor,payment,'movement',receipt,audit_hash);
  assert public.crisdal_finance_write(actor,payment,'movement',receipt,audit_hash)=ledger_id;
  begin
    perform public.crisdal_finance_write(actor,gen_random_uuid(),'movement',receipt||'{"reference":" plin-qa-11 "}',audit_hash);
    raise exception 'expected duplicate';
  exception when raise_exception then assert sqlerrm='FINANCE_DUPLICATE_BANK_RECEIPT',sqlerrm; end;
  perform public.crisdal_finance_write(actor,gen_random_uuid(),'movement',receipt||'{"reference":"PLIN-QA-12"}',audit_hash);
  perform public.crisdal_finance_write(actor,gen_random_uuid(),'movement',receipt||'{"reference":null}',audit_hash);
  perform public.crisdal_finance_write(actor,gen_random_uuid(),'movement',receipt||'{"reference":null}',audit_hash);
  assert (select count(*)=4 from public.crisdal_finance_movements where account_id=account);

  assert public.crisdal_finance_cancel_request(actor,payment,false,audit_hash)='recorded';
  assert public.crisdal_finance_cancel_request(actor,cancelled,false,audit_hash)='cancelled';
  assert public.crisdal_finance_cancel_request(actor,cancelled,false,audit_hash)='cancelled';
  begin
    perform public.crisdal_finance_write(actor,cancelled,'movement',receipt||'{"reference":"LATE-REQUEST"}',audit_hash);
    raise exception 'late write accepted';
  exception when raise_exception then assert sqlerrm='FINANCE_IDEMPOTENCY',sqlerrm; end;
  assert public.crisdal_finance_cancel_request(actor,combined,true,audit_hash)='cancelled';
  begin
    perform public.crisdal_finance_receipt_with_voucher(actor,combined,receipt||'{"reference":"LATE-COMBINED"}',
      '{"issuerRuc":"10000000001","series":"EB01","number":"91","date":"2025-04-16","amountMinor":10000,"description":"Documento QA"}',audit_hash);
    raise exception 'late compound write accepted';
  exception when raise_exception then assert sqlerrm='FINANCE_IDEMPOTENCY',sqlerrm; end;
  assert (select count(*)=4 from public.crisdal_finance_movements where account_id=account);
  assert not exists (select 1 from public.crisdal_finance_vouchers where account_id=account);
end $$;
rollback;
