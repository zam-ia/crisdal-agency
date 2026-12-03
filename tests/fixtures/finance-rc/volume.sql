-- PostgreSQL-only load rehearsal. Synthetic data and measurements roll back.
\set ON_ERROR_STOP on
begin;
insert into auth.users(id) values ('32400000-0000-4000-8000-000000000001');
insert into public.crisdal_os_users(id,auth_user_id,email,display_name,role_code)
values ('32400000-0000-4000-8000-000000000002','32400000-0000-4000-8000-000000000001',
  'volume@qa.example.test','Representación sintética','owner');
create temp table volume_accounts(id uuid primary key,currency text,n integer);
insert into volume_accounts
select gen_random_uuid(),case when n%5=0 then 'USD' else 'PEN' end,n from generate_series(1,1800) n;
insert into public.crisdal_finance_accounts(id,title,customer,currency,contracted_on,total_minor,created_by)
select id,'Cobertura QA '||n,'Cliente de volumen QA',currency,'2024-07-01',
  (array[10000,49900,69000,119000,169000])[(n-1)%5+1],'32400000-0000-4000-8000-000000000002' from volume_accounts;
insert into public.crisdal_finance_movements(account_id,kind,currency,amount_minor,occurred_on,method,expense_class,description,reference,created_by)
select a.id,m.kind,a.currency,amount,'2024-07-08',m.method,case when m.kind='expense' then 'direct' end,
  'Movimiento sintético de volumen',m.method||'-VOLUME-'||a.n,'32400000-0000-4000-8000-000000000002'
from volume_accounts a
cross join (values('receipt',2500,'yape'),('receipt',3000,'plin'),('expense',1300,'transfer')) m(kind,amount,method);
insert into public.crisdal_finance_vouchers(account_id,receipt_id,issuer_ruc,series,number,issued_on,currency,total_minor,description,created_by)
select a.id,m.id,'10000000001','EB83',a.n::text,'2024-07-08',a.currency,m.amount_minor,'Boleta sintética de volumen',
  '32400000-0000-4000-8000-000000000002'
from volume_accounts a join public.crisdal_finance_movements m on m.account_id=a.id and m.kind='receipt' and m.method='yape';
insert into public.crisdal_finance_purchase_documents(expense_id,supplier_name,type,tax_id,series,number,issued_on,documented_minor,review_status,updated_by)
select m.id,'Proveedor sintético','invoice','10000000001','F023',a.n::text,'2024-07-08',m.amount_minor,'reviewed',
  '32400000-0000-4000-8000-000000000002'
from volume_accounts a join public.crisdal_finance_movements m on m.account_id=a.id and m.kind='expense' and a.n%3=0;
create temp table volume_timings(operation text,ms numeric);
analyze public.crisdal_finance_accounts;
analyze public.crisdal_finance_movements;
analyze public.crisdal_finance_vouchers;
analyze public.crisdal_finance_purchase_documents;

do $$
declare
  actor constant uuid := '32400000-0000-4000-8000-000000000002';
  audit_hash constant text := repeat('c',64);
  measurement timestamptz;
  sample int;
  test_account uuid;
  data jsonb;
begin
  test_account:=public.crisdal_finance_write(actor,gen_random_uuid(),'account',
    '{"title":"Operación de medición","customer":"Sintético","currency":"PEN","date":"2024-07-01","amountMinor":100000}',audit_hash);
  for sample in 1..20 loop
    measurement:=clock_timestamp();
    data:=public.crisdal_finance_find_accounts(actor,'PEN','cobertura qa',null,null,null,0);
    insert into volume_timings values('consulta_20_contratos',extract(epoch from clock_timestamp()-measurement)*1000);
    assert jsonb_array_length(data->'accounts')=20;
    measurement:=clock_timestamp();
    perform public.crisdal_finance_write(actor,gen_random_uuid(),'movement',jsonb_build_object('accountId',test_account,
      'kind','receipt','currency','PEN','amountMinor',50,'date','2024-06-15','method','yape','reference','BENCH-'||sample,
      'description','Cobro de medición'),audit_hash);
    insert into volume_timings values('guardar_cobro_rpc',extract(epoch from clock_timestamp()-measurement)*1000);
    measurement:=clock_timestamp();
    data:=public.crisdal_finance_monthly_book(actor,'PEN','2024-07-01');
    insert into volume_timings values('snapshot_xlsx_pen',extract(epoch from clock_timestamp()-measurement)*1000);
    assert data->>'overflow'='false' and jsonb_array_length(data->'movements')=4320 and jsonb_array_length(data->'vouchers')=1440;
  end loop;
  data:=public.crisdal_finance_monthly_book(actor,'USD','2024-07-01');
  assert data->>'overflow'='false' and jsonb_array_length(data->'movements')=1080;
end $$;

select operation,count(*) as trials,round(percentile_cont(.5) within group(order by ms)::numeric,2) as p50_ms,
  round(percentile_cont(.95) within group(order by ms)::numeric,2) as p95_ms
from volume_timings group by operation order by operation;
select count(*) as contracts,(select count(*) from public.crisdal_finance_movements m join volume_accounts a on a.id=m.account_id) as movements,
  (select count(*) from public.crisdal_finance_vouchers v join volume_accounts a on a.id=v.account_id) as sales
from volume_accounts;
rollback;
