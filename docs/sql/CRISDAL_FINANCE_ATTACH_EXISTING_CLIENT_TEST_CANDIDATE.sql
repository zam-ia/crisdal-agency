-- Run only on disposable QA after the candidate function. Every fixture rolls back.
begin;
insert into auth.users(id) values ('32300000-0000-4000-8000-000000000001');
insert into public.crisdal_os_users(id,auth_user_id,email,display_name,role_code)
values ('32300000-0000-4000-8000-000000000002','32300000-0000-4000-8000-000000000001','attach@qa.example.test','QA attach','owner');
set local role service_role;
do $$
declare
 actor constant uuid := '32300000-0000-4000-8000-000000000002';
 h constant text := repeat('c',64);
 target uuid; client uuid; other_client uuid; receipt uuid; voucher uuid; req uuid := gen_random_uuid();
 payload jsonb;
begin
 assert not has_function_privilege('authenticated','public.crisdal_finance_attach_existing_client(uuid,uuid,jsonb,text)','execute');
 assert not has_function_privilege('anon','public.crisdal_finance_attach_existing_client(uuid,uuid,jsonb,text)','execute');
 client:=public.crisdal_ops_write(actor,gen_random_uuid(),'client','{"name":"Cliente QA attach","phone":"000000003"}',h);
 other_client:=public.crisdal_ops_write(actor,gen_random_uuid(),'client','{"name":"Otro QA attach","phone":"000000004"}',h);
 target:=public.crisdal_finance_write(actor,gen_random_uuid(),'account','{"title":"Contrato QA attach","customer":"Nombre histórico","currency":"PEN","date":"2025-04-01","amountMinor":100000}',h);
 receipt:=public.crisdal_finance_write(actor,gen_random_uuid(),'movement',jsonb_build_object('accountId',target,'kind','receipt','currency','PEN','date','2025-04-02','amountMinor',50000,'method','cash','description','Adelanto QA'),h);
 voucher:=public.crisdal_finance_write(actor,gen_random_uuid(),'voucher',jsonb_build_object('accountId',target,'receiptId',receipt,'currency','PEN','date','2025-04-02','amountMinor',50000,'issuerRuc','10000000001','series','EB98','number','1','description','Boleta QA'),h);
 payload:=jsonb_build_object('accountId',target,'clientId',client,'reason','Vinculación comprobada de ensayo','confirmed',true);
 begin
  perform public.crisdal_finance_attach_existing_client(actor,gen_random_uuid(),payload-'confirmed',h);
  raise exception 'expected confirmation safeguard';
 exception when raise_exception then assert sqlerrm='FINANCE_HISTORICAL_LINK_DATA',sqlerrm; end;
 assert public.crisdal_finance_attach_existing_client(actor,req,payload,h)=target;
 assert public.crisdal_finance_attach_existing_client(actor,req,payload,h)=target;
 assert (select total_minor=100000 and historical_client_id=client and customer='Nombre histórico' from public.crisdal_finance_accounts where id=target);
 assert (select amount_minor=50000 and account_id=target from public.crisdal_finance_movements where id=receipt);
 assert (select receipt_id=receipt and account_id=target from public.crisdal_finance_vouchers where id=voucher);
 assert (select count(*)=1 from public.crisdal_os_audit_events where request_id=req and action='finance.attach_existing_client');
 begin
  perform public.crisdal_finance_attach_existing_client(actor,gen_random_uuid(),payload||jsonb_build_object('clientId',other_client),h);
  raise exception 'expected linked safeguard';
 exception when raise_exception then assert sqlerrm='FINANCE_HISTORICAL_ALREADY_LINKED',sqlerrm; end;
end $$;
rollback;
