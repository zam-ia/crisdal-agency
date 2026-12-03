-- Isolated PostgreSQL only. All fixture rows roll back.
begin;

insert into auth.users(id) values
 ('32000000-0000-4000-8000-000000000001'),('32000000-0000-4000-8000-000000000002');
insert into public.crisdal_os_users(id,auth_user_id,email,display_name,role_code) values
 ('32000000-0000-4000-8000-000000000003','32000000-0000-4000-8000-000000000001','workspace-owner@qa.example.test','Owner QA','owner'),
 ('32000000-0000-4000-8000-000000000004','32000000-0000-4000-8000-000000000002','workspace-production@qa.example.test','Production QA','production');

do $$
begin
  assert not has_table_privilege('authenticated','public.crisdal_finance_plans','select');
  assert not has_function_privilege('anon','public.crisdal_finance_monthly_export(uuid,text,date,text)','execute');
  assert not has_function_privilege('authenticated','public.crisdal_finance_find_receipts(uuid,uuid,text,int)','execute');
end $$;

set local role service_role;
do $$
declare
  actor constant uuid := '32000000-0000-4000-8000-000000000003';
  denied constant uuid := '32000000-0000-4000-8000-000000000004';
  fingerprint constant text := repeat('e',64);
  accept_request uuid := gen_random_uuid();
  plan_request uuid := gen_random_uuid();
  failed_request uuid := gen_random_uuid();
  client uuid;
  quote uuid;
  project uuid;
  account uuid;
  receipt uuid;
  test_plan jsonb := '[{"label":"Adelanto","amountMinor":50000,"dueOn":"2029-01-01"},{"label":"Saldo","amountMinor":50000,"dueOn":null}]';
  payload jsonb;
  rows jsonb;
  id_usd uuid;
  expense_id uuid;
  expense_request uuid := gen_random_uuid();
begin
  client := public.crisdal_ops_write(actor,gen_random_uuid(),'client','{"name":"Cliente sintético de QA","phone":"000000000","email":"client@qa.example.test"}',fingerprint);
  quote := public.crisdal_ops_write(actor,gen_random_uuid(),'quote',
    jsonb_build_object('clientId',client,'title','Cobertura sintética','currency','PEN','lines','[{"description":"Ensayo"}]'::jsonb,
    'pricing','{"totalMinor":100000,"currency":"PEN"}'::jsonb,'totalMinor',100000,'terms','QA','expiresOn','2099-12-01'),fingerprint);
  perform public.crisdal_ops_write(actor,gen_random_uuid(),'quote_send',jsonb_build_object('id',quote,'revision',1),fingerprint);
  assert not exists(select 1 from public.crisdal_finance_accounts where quote_id=quote);
  payload := jsonb_build_object('id',quote,'reference','Confirmación sintética');
  assert public.crisdal_ops_write(actor,accept_request,'quote_accept',payload,fingerprint)=quote;
  assert public.crisdal_ops_write(actor,accept_request,'quote_accept',payload,fingerprint)=quote;
  select id into strict account from public.crisdal_finance_accounts where quote_id=quote;
  select id into strict project from public.crisdal_production_projects where quote_id=quote;
  assert (select count(*) from public.crisdal_finance_movements where account_id=account)=0;
  rows := public.crisdal_finance_find_accounts(actor,'PEN','sintética',null,client,project,0)->'accounts';
  assert jsonb_array_length(rows)=1;
  assert (rows->0->>'pending_minor')::int=100000;
  assert rows->0->>'document_status'='no_movement';
  assert public.crisdal_finance_save_plan(actor,plan_request,account,'not_requested',test_plan,fingerprint)=account;
  assert public.crisdal_finance_save_plan(actor,plan_request,account,'not_requested',test_plan,fingerprint)=account;
  assert (select count(*) from public.crisdal_os_audit_events where request_id=plan_request)=1;
  begin
    perform public.crisdal_finance_save_plan(actor,plan_request,account,'requested',test_plan,fingerprint);
    raise exception 'expected changed payload denial';
  exception when raise_exception then assert sqlerrm='FINANCE_IDEMPOTENCY', sqlerrm; end;
  begin
    perform public.crisdal_finance_save_plan(actor,failed_request,account,'requested',test_plan-0,fingerprint);
    raise exception 'expected invalid total denial';
  exception when raise_exception then assert sqlerrm='FINANCE_PLAN', sqlerrm; end;
  assert not exists(select 1 from public.crisdal_finance_requests where request_id=failed_request);
  begin
    perform public.crisdal_finance_monthly_export(denied,'PEN','2025-11-01','vouchers');
    raise exception 'expected finance capability denial';
  exception when raise_exception then assert sqlerrm='FINANCE_FORBIDDEN', sqlerrm; end;
  receipt := public.crisdal_finance_write(actor,gen_random_uuid(),'movement',
    jsonb_build_object('kind','receipt','accountId',account,'currency','PEN','amountMinor',50000,'date','2025-11-26',
      'method','plin','description','Adelanto sintético','reference','PLIN-QA-951'),fingerprint);
  rows := public.crisdal_finance_find_accounts(actor,'PEN','',account,null,null,0)->'accounts';
  assert rows->0->>'document_status'='pending_review';
  assert rows->0->>'document_preference'='not_requested';
  assert (rows->0->>'received_minor')::int=50000;
  assert (rows->0->>'pending_minor')::int=50000;
  rows := public.crisdal_finance_find_receipts(actor,account,'PLIN-QA-951',0)->'receipts';
  assert rows->0->>'id'=receipt::text;
  id_usd := public.crisdal_finance_write(actor,gen_random_uuid(),'account',
    '{"title":"USD sintético","customer":"QA","currency":"USD","date":"2025-11-01","amountMinor":10000}',fingerprint);
  perform public.crisdal_finance_write(actor,gen_random_uuid(),'movement',
    jsonb_build_object('kind','receipt','accountId',id_usd,'currency','USD','amountMinor',10000,
      'date','2025-11-26','method','transfer','description','Pago USD QA'),fingerprint);
  assert jsonb_array_length(public.crisdal_finance_monthly_export(actor,'USD','2025-11-01','movements')->'rows')=1;
  assert jsonb_array_length(public.crisdal_finance_monthly_export(actor,'PEN','2025-11-01','movements')->'rows')=1;
  assert jsonb_array_length(public.crisdal_finance_monthly_export(actor,'PEN','2025-12-01','movements')->'rows')=0;
  payload := jsonb_build_object('kind','expense','accountId',account,'currency','PEN','amountMinor',8000,
    'date','2025-11-26','method','cash','expenseClass','direct','expenseCategory','mobility','description','Movilidad QA');
  expense_id:=public.crisdal_finance_write_expense(actor,expense_request,payload,fingerprint);
  assert public.crisdal_finance_write_expense(actor,expense_request,payload,fingerprint)=expense_id;
  assert (select expense_category from public.crisdal_finance_movements where id=expense_id)='mobility';
  begin
    perform public.crisdal_finance_write_expense(actor,expense_request,payload||'{"expenseCategory":"meals"}',fingerprint);
    raise exception 'expected changed payload denial';
  exception when raise_exception then assert sqlerrm='FINANCE_IDEMPOTENCY',sqlerrm; end;
  perform public.crisdal_finance_write_expense(actor,gen_random_uuid(),
   '{"kind":"expense","currency":"PEN","amountMinor":2500,"date":"2025-11-26","method":"cash","expenseClass":"other","expenseCategory":"advertising","description":"General QA"}',fingerprint);
  rows := public.crisdal_finance_find_accounts(actor,'PEN','',account,null,null,0)->'accounts';
  assert (rows->0->>'direct_cost_minor')::int=8000;
  assert (public.crisdal_finance_snapshot(actor,'PEN','2025-11-01')->'totals'->>'expenses_minor')::int=10500;
  assert jsonb_path_exists(public.crisdal_finance_monthly_export(actor,'PEN','2025-11-01','movements'),
    '$.rows[*] ? (@.expense_category == "mobility")');
end $$;

-- Bounded response never returns a partial file when the complete period exceeds the limit.
insert into public.crisdal_finance_movements(kind,currency,amount_minor,occurred_on,method,expense_class,description,created_by)
select 'expense','PEN',100,'2024-12-26','cash','other','Gasto sintético de QA','32000000-0000-4000-8000-000000000003'
from generate_series(1,5001);
do $$
declare result jsonb := public.crisdal_finance_monthly_export('32000000-0000-4000-8000-000000000003','PEN','2024-12-01','movements');
begin
 assert result->>'overflow'='true';
 assert result->'rows'='null'::jsonb;
end $$;

rollback;
