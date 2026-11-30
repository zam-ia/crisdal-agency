-- Run only on an isolated database. All fixture writes roll back.
begin;
insert into auth.users(id) values ('32200000-0000-4000-8000-000000000001');
insert into public.crisdal_os_users(id,auth_user_id,email,display_name,role_code)
values ('32200000-0000-4000-8000-000000000002','32200000-0000-4000-8000-000000000001','reconciliation@qa.example.test','Reconciliation QA','owner');
set local role service_role;

do $$
declare
  actor constant uuid := '32200000-0000-4000-8000-000000000002';
  fingerprint constant text := repeat('b',64);
  test_client uuid;
  first_account uuid;
  second_account uuid;
  plin_account uuid;
  r200 uuid;
  r300 uuid;
  r500 uuid;
  v500 uuid;
  v200 uuid;
  v300 uuid;
  standalone uuid;
  refunded uuid;
  expense uuid;
  request_id uuid := gen_random_uuid();
  linked_request uuid := gen_random_uuid();
  account_data jsonb := '{"title":"Cobertura QA","customer":"El nombre debe venir del CRM","currency":"PEN","date":"2025-04-01","amountMinor":50000}';
  receipt jsonb := '{"kind":"receipt","currency":"PEN","date":"2025-04-16","method":"plin","description":"Cobro sintético"}';
  sale jsonb := '{"issuerRuc":"10000000001","series":"EB09","date":"2025-04-12","currency":"PEN","amountMinor":50000,
    "description":"Comprobante sintético","igvMinor":0,"taxBases":{"taxed":50000,"exempt":0,"unaffected":null}}';
  payload jsonb;
  snapshot jsonb;
begin
  assert not has_table_privilege('authenticated','public.crisdal_finance_allocations','select');
  assert not has_table_privilege('anon','public.crisdal_finance_purchase_documents','select');
  assert not has_table_privilege('authenticated','public.crisdal_finance_document_positions','select');
  assert not has_function_privilege('authenticated','public.crisdal_finance_save_allocations(uuid,uuid,jsonb,text)','execute');

  test_client:=public.crisdal_ops_write(actor,gen_random_uuid(),'client','{"name":"Cliente de ensayo","phone":"000000002"}',fingerprint);
  payload:=account_data||jsonb_build_object('clientId',test_client);
  first_account:=public.crisdal_finance_link_historical(actor,linked_request,payload,fingerprint);
  assert public.crisdal_finance_link_historical(actor,linked_request,payload,fingerprint)=first_account;
  second_account:=public.crisdal_finance_link_historical(actor,gen_random_uuid(),payload,fingerprint);
  assert first_account<>second_account; -- Candidates warn without disallowing legitimate contracts.
  assert (public.crisdal_finance_find_clients(actor,'ensayo',0)->>'total')::int=1;
  assert (public.crisdal_finance_find_accounts(actor,null,'',null,test_client,null,0)->>'total')::int=2;
  assert (select customer='Cliente de ensayo' from public.crisdal_finance_accounts where id=first_account);

  v500:=public.crisdal_finance_voucher_write(actor,gen_random_uuid(),'voucher',
    sale||jsonb_build_object('number','1','accountId',first_account),fingerprint);
  assert (select state='needs_review' from public.crisdal_finance_document_positions where id=v500 and kind='voucher');
  assert (select taxed_minor=50000 and exempt_minor=0 and unaffected_minor is null from public.crisdal_finance_vouchers where id=v500);
  assert not exists(select 1 from public.crisdal_finance_movements where account_id=first_account);
  r200:=public.crisdal_finance_write(actor,gen_random_uuid(),'movement',
    receipt||jsonb_build_object('accountId',first_account,'amountMinor',20000,'reference','PLIN-200'),fingerprint);
  r300:=public.crisdal_finance_write(actor,gen_random_uuid(),'movement',
    receipt||jsonb_build_object('accountId',first_account,'amountMinor',30000,'reference','PLIN-300'),fingerprint);
  payload:=jsonb_build_object('voucherId',v500,'revision',0,'reason','Conciliación sintética','allocations',
    jsonb_build_array(jsonb_build_object('receiptId',r200,'amountMinor',20000),jsonb_build_object('receiptId',r300,'amountMinor',30000)));
  assert public.crisdal_finance_save_allocations(actor,request_id,payload,fingerprint)=v500;
  assert public.crisdal_finance_save_allocations(actor,request_id,payload,fingerprint)=v500;
  assert (select count(*)=2 from public.crisdal_finance_allocations where voucher_id=v500 and active);
  assert (select count(*)=3 from public.crisdal_finance_document_positions where account_id=first_account and state='registered');
  assert (public.crisdal_finance_find_accounts(actor,null,'',first_account,null,null,0)->'accounts'->0->>'document_status')='registered';
  assert (public.crisdal_finance_find_accounts(actor,null,'',first_account,null,null,0)->'accounts'->0->>'received_minor')::int=50000;
  begin
    perform public.crisdal_finance_save_allocations(actor,gen_random_uuid(),payload,fingerprint);
    raise exception 'stale revision accepted';
  exception when raise_exception then assert sqlerrm='FINANCE_RECONCILIATION_STALE',sqlerrm; end;

  r500:=public.crisdal_finance_write(actor,gen_random_uuid(),'movement',
    receipt||jsonb_build_object('accountId',second_account,'amountMinor',50000),fingerprint);
  v200:=public.crisdal_finance_voucher_write(actor,gen_random_uuid(),'voucher',
    sale||jsonb_build_object('number','2','accountId',second_account,'amountMinor',20000),fingerprint);
  v300:=public.crisdal_finance_voucher_write(actor,gen_random_uuid(),'voucher',
    sale||jsonb_build_object('number','3','accountId',second_account,'amountMinor',30000),fingerprint);
  payload:=jsonb_build_object('voucherId',v200,'revision',0,'reason','Primer comprobante','allocations',
    jsonb_build_array(jsonb_build_object('receiptId',r500,'amountMinor',20000)));
  perform public.crisdal_finance_save_allocations(actor,gen_random_uuid(),payload,fingerprint);
  assert (select state='partially_linked' from public.crisdal_finance_document_positions where id=r500 and kind='receipt');
  payload:=payload||jsonb_build_object('voucherId',v300,'allocations',jsonb_build_array(jsonb_build_object('receiptId',r500,'amountMinor',31000)));
  begin
    perform public.crisdal_finance_save_allocations(actor,gen_random_uuid(),payload,fingerprint);
    raise exception 'over-allocation accepted';
  exception when raise_exception then assert sqlerrm='FINANCE_RECONCILIATION_LIMIT',sqlerrm; end;
  payload:=jsonb_set(payload,'{allocations,0,amountMinor}','30000');
  perform public.crisdal_finance_save_allocations(actor,gen_random_uuid(),payload,fingerprint);
  assert (select state='registered' from public.crisdal_finance_document_positions where id=r500 and kind='receipt');
  assert (select sum(amount_minor)=50000 from public.crisdal_finance_movements where account_id=second_account);

  refunded:=public.crisdal_finance_write(actor,gen_random_uuid(),'movement',
    receipt||jsonb_build_object('kind','refund','accountId',first_account,'amountMinor',10000),fingerprint);
  perform public.crisdal_finance_write(actor,gen_random_uuid(),'void_movement',jsonb_build_object('id',r200,'reason','Ensayo de anulación'),fingerprint);
  assert (select state='needs_review' from public.crisdal_finance_document_positions where id=refunded and kind='refund');
  assert (select state='needs_review' from public.crisdal_finance_document_positions where id=r200 and kind='receipt');
  assert (select status='recorded' from public.crisdal_finance_vouchers where id=v500);
  assert (public.crisdal_finance_find_accounts(actor,null,'',first_account,null,null,0)->'accounts'->0->>'document_status')='needs_review';
  assert jsonb_path_exists(public.crisdal_finance_work_overview(actor,'PEN'),'$.reviews[*] ? (@.kind == "refund")');

  standalone:=public.crisdal_finance_voucher_write(actor,gen_random_uuid(),'voucher',sale||'{"number":"4"}',fingerprint);
  assert (select account_id is null and state='needs_review' from public.crisdal_finance_document_positions where id=standalone and kind='voucher');
  begin
    perform public.crisdal_finance_voucher_write(actor,gen_random_uuid(),'voucher',sale||'{"number":"5","documentType":"DNI","documentNumber":"123"}',fingerprint);
    raise exception 'invalid receiver accepted';
  exception when raise_exception then assert sqlerrm='FINANCE_RECEIVER_DOCUMENT',sqlerrm; end;

  plin_account:=public.crisdal_finance_write(actor,gen_random_uuid(),'account',account_data||'{"amountMinor":10000}',fingerprint);
  perform public.crisdal_finance_write(actor,gen_random_uuid(),'movement',receipt||jsonb_build_object('accountId',plin_account,'amountMinor',10000),fingerprint);
  snapshot:=public.crisdal_finance_find_accounts(actor,null,'',plin_account,null,null,0)->'accounts'->0;
  assert (snapshot->>'pending_minor')::int=0 and (snapshot->>'received_minor')::int=10000
    and snapshot->>'document_status'='pending_review';

  expense:=public.crisdal_finance_write_expense(actor,gen_random_uuid(),'{"kind":"expense","currency":"PEN","date":"2025-04-16",
    "method":"cash","description":"Compra de ensayo","expenseClass":"other","expenseCategory":"other","amountMinor":2500}',fingerprint);
  perform public.crisdal_finance_save_purchase(actor,gen_random_uuid(),jsonb_build_object('expenseId',expense,'supplier','Proveedor QA',
    'documentType','invoice','date','2025-04-15','amountMinor',0,'series','F001','number','0001','taxId','10000000001','reviewStatus','reviewed',
    'privateReference','LOCAL-REFERENCE-ISOLATED'),fingerprint);
  snapshot:=public.crisdal_finance_snapshot(actor,'PEN','2025-04-01');
  assert (snapshot->'totals'->>'expenses_minor')::int=2500;
  assert jsonb_path_exists(snapshot,'$.movements[*] ? (@.purchase_review == "reviewed")');
  snapshot:=public.crisdal_finance_monthly_export(actor,'PEN','2025-04-01','purchases');
  assert (snapshot->'rows'->0->>'documented_minor')::int=0;
  assert not jsonb_path_exists(snapshot,'$.rows[*].private_reference');
  assert jsonb_array_length(public.crisdal_finance_monthly_export(actor,'USD','2025-04-01','purchases')->'rows')=0;
  assert jsonb_path_exists(public.crisdal_finance_monthly_export(actor,'PEN','2025-04-01','vouchers'),'$.rows[*].allocation_rows[*]');
end $$;
rollback;
