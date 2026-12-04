-- Synthetic release-candidate controls. Run on an isolated PostgreSQL database.
begin;
insert into auth.users(id) values ('32300000-0000-4000-8000-000000000001');
insert into public.crisdal_os_users(id,auth_user_id,email,display_name,role_code)
values ('32300000-0000-4000-8000-000000000002','32300000-0000-4000-8000-000000000001',
  'release-candidate@qa.example.test','Finance RC QA','owner');

set local role service_role;
do $$
declare
  actor constant uuid := '32300000-0000-4000-8000-000000000002';
  audit_hash constant text := repeat('a',64);
  move_data jsonb := '{"kind":"expense","currency":"PEN","date":"2023-02-12","method":"transfer",
    "description":"Edición sintética","amountMinor":3500,"expenseClass":"other"}';
  first_pay uuid;
  second_pay uuid;
  third_pay uuid;
  other_currency uuid;
  contract uuid;
  client uuid;
  receipt uuid;
  association_uuid uuid := gen_random_uuid();
  shared_uuid uuid := gen_random_uuid();
  data jsonb;
  report jsonb;
begin
  assert not has_table_privilege('authenticated','public.crisdal_finance_purchase_projection','select');
  assert not has_column_privilege('service_role','public.crisdal_finance_runtime','write_enabled','update');
  assert not has_function_privilege('authenticated','public.crisdal_finance_associate_client(uuid,uuid,jsonb,text)','execute');
  first_pay:=public.crisdal_finance_write(actor,gen_random_uuid(),'movement',move_data,audit_hash);
  second_pay:=public.crisdal_finance_write(actor,gen_random_uuid(),'movement',move_data||'{"amountMinor":6500}',audit_hash);
  third_pay:=public.crisdal_finance_write(actor,gen_random_uuid(),'movement',move_data||'{"date":"2023-03-12"}',audit_hash);
  other_currency:=public.crisdal_finance_write(actor,gen_random_uuid(),'movement',move_data||'{"currency":"USD"}',audit_hash);
  data:=jsonb_build_object('expenseId',first_pay,'documentType','honorarium','taxId','10000000001','series','E001','number','00079',
    'supplier','Proveedor de ensayo','date','2023-02-11','amountMinor',10000,'reviewStatus','reviewed','privateReference','private-fixture');
  begin
    perform public.crisdal_finance_save_purchase(actor,gen_random_uuid(),data-'date',audit_hash);
    raise exception 'missing date went through';
  exception when raise_exception then assert sqlerrm='FINANCE_PURCHASE_FIELDS',sqlerrm; end;
  begin
    perform public.crisdal_finance_save_purchase(actor,gen_random_uuid(),data-'taxId',audit_hash);
    raise exception 'missing fiscal identity went through';
  exception when raise_exception then assert sqlerrm='FINANCE_PURCHASE_FIELDS',sqlerrm; end;
  begin
    perform public.crisdal_finance_save_purchase(actor,gen_random_uuid(),data||'{"documentType":"pending","reviewStatus":"pending"}',audit_hash);
    raise exception 'pending used as an issued document';
  exception when raise_exception then assert sqlerrm='FINANCE_PURCHASE_FIELDS',sqlerrm; end;
  perform public.crisdal_finance_save_purchase(actor,gen_random_uuid(),data,audit_hash);
  data:=data||jsonb_build_object('expenseId',second_pay,'taxId','100-000000-01','series','e-001','number','79');
  assert (public.crisdal_finance_purchase_candidates(actor,second_pay,'10000000001','honorarium','e001','79')->0->>'expense_id')::uuid=first_pay;
  begin
    perform public.crisdal_finance_save_purchase(actor,gen_random_uuid(),data,audit_hash);
    raise exception 'same fiscal document stored twice';
  exception when raise_exception then assert sqlerrm='FINANCE_PURCHASE_DUPLICATE',sqlerrm; end;
  data:=data||jsonb_build_object('sharedExpenseId',first_pay);
  begin
    perform public.crisdal_finance_save_purchase(actor,gen_random_uuid(),data,audit_hash);
    raise exception 'link lacks consent';
  exception when raise_exception then assert sqlerrm='FINANCE_PURCHASE_LINK',sqlerrm; end;
  data:=data||'{"confirmShared":true}';
  assert public.crisdal_finance_save_purchase(actor,shared_uuid,data,audit_hash)=second_pay;
  assert public.crisdal_finance_save_purchase(actor,shared_uuid,data,audit_hash)=second_pay;
  begin
    perform public.crisdal_finance_save_purchase(actor,gen_random_uuid(),data||jsonb_build_object('expenseId',other_currency),audit_hash);
    raise exception 'mixed currencies';
  exception when raise_exception then assert sqlerrm='FINANCE_PURCHASE_LINK',sqlerrm; end;
  begin
    perform public.crisdal_finance_save_purchase(actor,gen_random_uuid(),(data-'sharedExpenseId')||jsonb_build_object('expenseId',first_pay,'number','80'),audit_hash);
    raise exception 'identity of a shared document changed';
  exception when raise_exception then assert sqlerrm='FINANCE_PURCHASE_SHARED',sqlerrm; end;
  assert (select count(*)=3 and sum(amount_minor)=13500 from public.crisdal_finance_movements
    where id in (first_pay,second_pay,third_pay));
  report:=public.crisdal_finance_monthly_export(actor,'PEN','2023-02-01','purchases');
  assert jsonb_array_length(report->'rows')=2;
  assert (select sum((r->>'documented_minor')::int)=10000 from jsonb_array_elements(report->'rows') r);
  assert not jsonb_path_exists(report,'$.rows[*].private_reference');
  begin
    perform public.crisdal_finance_save_purchase(actor,gen_random_uuid(),(data-'sharedExpenseId')||
      jsonb_build_object('expenseId',third_pay,'date','2023-03-14'),audit_hash);
    raise exception 'same identity passed in a later month';
  exception when raise_exception then assert sqlerrm='FINANCE_PURCHASE_DUPLICATE',sqlerrm; end;
  perform public.crisdal_finance_save_purchase(actor,gen_random_uuid(),(data-'sharedExpenseId')||
    jsonb_build_object('expenseId',first_pay,'supplier','Proveedor corregido de ensayo'),audit_hash);
  assert (select supplier_name='Proveedor corregido de ensayo' and documented_minor is null
    from public.crisdal_finance_purchase_projection where expense_id=second_pay);
  perform public.crisdal_finance_write(actor,gen_random_uuid(),'void_movement',
    jsonb_build_object('id',first_pay,'reason','Anulación sintética'),audit_hash);
  assert (select status='voided' from public.crisdal_finance_movements where id=first_pay);
  assert (select sum(amount_minor)=6500 from public.crisdal_finance_movements
    where id in (first_pay,second_pay) and status='posted');
  report:=public.crisdal_finance_monthly_export(actor,'PEN','2023-02-01','purchases');
  assert (select sum((r->>'documented_minor')::int)=10000 from jsonb_array_elements(report->'rows') r);
  assert (select count(*)=1 from jsonb_array_elements(report->'rows') r
    where r->>'movement_status'='voided' and (r->>'documented_minor')::int=10000);
  -- Simulate two pre-existing ambiguous anchors; no historical field is overwritten or totaled.
  insert into public.crisdal_finance_purchase_documents(expense_id,type,tax_id,series,number,issued_on,documented_minor,review_status,updated_by)
    values(third_pay,'honorarium','10000000001','E001','079','2023-02-11',9000,'reviewed',actor);
  assert (select count(*)=3 and count(documented_minor)=0 from public.crisdal_finance_purchase_projection where possible_duplicate);
  assert (select documented_minor=9000 from public.crisdal_finance_purchase_documents where expense_id=third_pay);

  client:=public.crisdal_ops_write(actor,gen_random_uuid(),'client','{"name":"Cliente CRM de ensayo","phone":"000000003"}',audit_hash);
  contract:=public.crisdal_finance_write(actor,gen_random_uuid(),'account',
    '{"title":"Contrato histórico de ensayo","customer":"Nombre original de ensayo","currency":"PEN","date":"2023-02-10","amountMinor":10000}',audit_hash);
  receipt:=public.crisdal_finance_write(actor,gen_random_uuid(),'movement',jsonb_build_object(
    'accountId',contract,'kind','receipt','currency','PEN','amountMinor',5000,'date','2023-02-11','method','plin','description','Cobro de ensayo'),audit_hash);
  data:=jsonb_build_object('accountId',contract,'clientId',client,'previousClientId',null);
  begin
    perform public.crisdal_finance_associate_client(actor,association_uuid,data,audit_hash);
    raise exception 'confirmation absent';
  exception when raise_exception then assert sqlerrm='FINANCE_CLIENT_CONFIRMATION',sqlerrm; end;
  data:=data||'{"confirmed":true}';
  assert public.crisdal_finance_associate_client(actor,association_uuid,data,audit_hash)=contract;
  assert public.crisdal_finance_associate_client(actor,association_uuid,data,audit_hash)=contract;
  assert (select count(*)=1 from public.crisdal_os_audit_events where request_id=association_uuid and action='finance.associate_client');
  assert (select account_id=contract and amount_minor=5000 from public.crisdal_finance_movements where id=receipt);
  assert (select historical_client_id=client and customer='Nombre original de ensayo' from public.crisdal_finance_accounts where id=contract);
  begin
    perform public.crisdal_finance_associate_client(actor,gen_random_uuid(),data,audit_hash);
    raise exception 'stale client went through';
  exception when raise_exception then assert sqlerrm='FINANCE_CLIENT_STALE',sqlerrm; end;
end $$;

reset role;
update public.crisdal_finance_runtime set write_enabled=false where singleton;
set local role service_role;
do $$
declare
  actor constant uuid := '32300000-0000-4000-8000-000000000002';
  hash constant text := repeat('a',64);
  new_client uuid;
  q uuid;
begin
  assert public.crisdal_finance_snapshot(actor,'PEN','2023-02-01') is not null;
  assert public.crisdal_finance_monthly_book(actor,'PEN','2023-02-01') is not null;
  begin
    perform public.crisdal_finance_write(actor,gen_random_uuid(),'account',
      '{"title":"Blocked","customer":"QA","currency":"PEN","date":"2023-02-01","amountMinor":10000}',hash);
    raise exception 'legacy ledger write bypassed read-only';
  exception when raise_exception then assert sqlerrm='FINANCE_READ_ONLY',sqlerrm; end;
  begin
    perform public.crisdal_finance_cancel_request(actor,gen_random_uuid(),false,hash);
    raise exception 'cancel bypassed read-only';
  exception when raise_exception then assert sqlerrm='FINANCE_READ_ONLY',sqlerrm; end;
  new_client:=public.crisdal_ops_write(actor,gen_random_uuid(),'client','{"name":"CRM activo en ensayo","phone":"000000004"}',hash);
  q:=public.crisdal_ops_write(actor,gen_random_uuid(),'quote',jsonb_build_object('clientId',new_client,'title','Cotización de ensayo',
    'currency','PEN','lines','[{"description":"QA"}]'::jsonb,'pricing','{"currency":"PEN","totalMinor":10000}'::jsonb,
    'totalMinor',10000,'terms','QA','expiresOn','2099-01-01'),hash);
  perform public.crisdal_ops_write(actor,gen_random_uuid(),'quote_send',jsonb_build_object('id',q,'revision',1),hash);
  begin
    perform public.crisdal_ops_write(actor,gen_random_uuid(),'quote_accept',jsonb_build_object('id',q,'reference','Aprobación de ensayo'),hash);
    raise exception 'quote acceptance bypassed read-only';
  exception when raise_exception then assert sqlerrm='FINANCE_READ_ONLY',sqlerrm; end;
  assert (select status='sent' from public.crisdal_quotes where id=q);
end $$;
rollback;
