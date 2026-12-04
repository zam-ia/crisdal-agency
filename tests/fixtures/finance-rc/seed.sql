-- Local staging only. Set crisdal.fixture_actor to a synthetic owner in a separate database.
do $$
declare
  actor uuid := current_setting('crisdal.fixture_actor')::uuid;
  hash text := repeat('c',64);
  today date := coalesce(nullif(current_setting('crisdal.fixture_date', true), '')::date, (now() at time zone 'America/Lima')::date);
  client uuid;
  quote uuid;
  contract uuid;
  pen_contract uuid;
  receipt_one uuid;
  receipt_two uuid;
  voucher uuid;
  editor_one uuid;
  editor_two uuid;
  photographer uuid;
  item record;
  movement jsonb;
  fiscal jsonb;
begin
  if exists(select 1 from public.crisdal_clients where phone='00000000100') then return; end if;
  client:=public.crisdal_ops_write(actor,gen_random_uuid(),'client',
    '{"name":"Cliente de ensayo · RC","phone":"00000000100","email":"owner@qa.example.test"}',hash);
  for item in select * from (values
    ('Fotografía de ensayo · S/100',10000::bigint,'PEN'),
    ('Video de ensayo · S/499',49900,'PEN'),
    ('Cobertura de ensayo · S/690',69000,'PEN'),
    ('Cobertura de ensayo · S/1,190',119000,'PEN'),
    ('Cobertura de ensayo · S/1,690',169000,'PEN'),
    ('Cobertura de ensayo · USD',25000,'USD')
  ) x(title,amount,currency)
  loop
    quote:=public.crisdal_ops_write(actor,gen_random_uuid(),'quote',jsonb_build_object('clientId',client,'title',item.title,
      'currency',item.currency,'lines',jsonb_build_array(jsonb_build_object('id',gen_random_uuid(),'description','Servicio sintético',
        'quantity',1,'unitPriceMinor',item.amount,'discountBps',0,'taxBps',0)),
      'pricing',jsonb_build_object('currency',item.currency,'totalMinor',item.amount,'globalDiscountMinor',0),
      'totalMinor',item.amount,'terms','Únicamente para ensayar','expiresOn',(today+30)::text),hash);
    perform public.crisdal_ops_write(actor,gen_random_uuid(),'quote_send',jsonb_build_object('id',quote,'revision',1),hash);
    perform public.crisdal_ops_write(actor,gen_random_uuid(),'quote_accept',jsonb_build_object('id',quote,'reference','Aceptación sintética de staging'),hash);
    select id into strict contract from public.crisdal_finance_accounts where quote_id=quote;
    perform public.crisdal_finance_save_plan(actor,gen_random_uuid(),contract,
      case when item.amount=119000 then 'not_requested' else 'requested' end,
      jsonb_build_array(jsonb_build_object('label','Adelanto','amountMinor',item.amount/2,'dueOn',today),
        jsonb_build_object('label','Saldo','amountMinor',item.amount/2,'dueOn',today+7)),hash);
    movement:=jsonb_build_object('kind','receipt','accountId',contract,'currency',item.currency,'date',today,
      'description','Pago de ensayo','amountMinor',item.amount/2,'method','yape','reference','QA-YAPE-'||item.amount);
    if item.amount=10000 then
      perform public.crisdal_finance_write(actor,gen_random_uuid(),'movement',movement||'{"amountMinor":10000,"method":"plin","reference":"QA-PLIN-TOTAL"}',hash);
    elsif item.amount=49900 then
      perform public.crisdal_finance_write(actor,gen_random_uuid(),'movement',movement,hash);
      perform public.crisdal_finance_write(actor,gen_random_uuid(),'movement',movement||'{"amountMinor":10000,"method":"transfer","reference":"QA-ABONO-EXTRA"}',hash);
      perform public.crisdal_finance_write(actor,gen_random_uuid(),'movement',movement||'{"amountMinor":14950,"method":"cash","reference":"EF-QA-SALDO"}',hash);
    elsif item.amount=69000 then
      pen_contract:=contract;
      receipt_one:=public.crisdal_finance_write(actor,gen_random_uuid(),'movement',movement,hash);
      receipt_two:=public.crisdal_finance_write(actor,gen_random_uuid(),'movement',movement||'{"method":"transfer","reference":"QA-SEGUNDO-690"}',hash);
      voucher:=public.crisdal_finance_voucher_write(actor,gen_random_uuid(),'voucher',jsonb_build_object(
        'accountId',contract,'currency','PEN','issuerRuc','10000000001','series','EB01','number','69','date',today,
        'amountMinor',69000,'igvMinor',0,'taxBases','{"taxed":69000,"exempt":null,"unaffected":0}'::jsonb,
        'description','Boleta sintética para dos cobros'),hash);
      perform public.crisdal_finance_save_allocations(actor,gen_random_uuid(),jsonb_build_object(
        'voucherId',voucher,'revision',0,'reason','Dos pagos de ensayo','allocations',jsonb_build_array(
          jsonb_build_object('receiptId',receipt_one,'amountMinor',34500),jsonb_build_object('receiptId',receipt_two,'amountMinor',34500))),hash);
      perform public.crisdal_finance_write(actor,gen_random_uuid(),'movement',movement||'{"kind":"refund","amountMinor":5000,"reference":"QA-REFUND","description":"Devolución de ensayo"}',hash);
    elsif item.amount=169000 then
      receipt_one:=public.crisdal_finance_write(actor,gen_random_uuid(),'movement',movement,hash);
      perform public.crisdal_finance_write(actor,gen_random_uuid(),'void_movement',
        jsonb_build_object('id',receipt_one,'reason','Corrección de un cobro de ensayo'),hash);
    else
      perform public.crisdal_finance_write(actor,gen_random_uuid(),'movement',movement,hash);
    end if;
  end loop;
  -- A sent quote remains available for the owner to accept and collect from scratch.
  quote:=public.crisdal_ops_write(actor,gen_random_uuid(),'quote',jsonb_build_object('clientId',client,
    'title','Por probar · aceptar cotización S/690','currency','PEN','lines',jsonb_build_array(
      jsonb_build_object('id',gen_random_uuid(),'description','Servicio de ensayo','quantity',1,'unitPriceMinor',69000,'discountBps',0,'taxBps',0)),
    'pricing','{"currency":"PEN","totalMinor":69000,"globalDiscountMinor":0}'::jsonb,'totalMinor',69000,
    'terms','Cotización sintética','expiresOn',(today+30)::text),hash);
  perform public.crisdal_ops_write(actor,gen_random_uuid(),'quote_send',jsonb_build_object('id',quote,'revision',1),hash);

  editor_one:=public.crisdal_finance_write_expense(actor,gen_random_uuid(),jsonb_build_object('kind','expense','currency','PEN',
    'date',today,'method','transfer','description','Editor externo · primer pago','expenseClass','direct','expenseCategory','editing',
    'accountId',pen_contract,'amountMinor',3500),hash);
  editor_two:=public.crisdal_finance_write_expense(actor,gen_random_uuid(),jsonb_build_object('kind','expense','currency','PEN',
    'date',today,'method','transfer','description','Editor externo · segundo pago','expenseClass','direct','expenseCategory','editing',
    'accountId',pen_contract,'amountMinor',6500),hash);
  fiscal:=jsonb_build_object('expenseId',editor_one,'supplier','Editor de ensayo','documentType','honorarium','taxId','10000000001',
    'series','E001','number','000101','date',today,'amountMinor',10000,'reviewStatus','reviewed');
  perform public.crisdal_finance_save_purchase(actor,gen_random_uuid(),fiscal,hash);
  perform public.crisdal_finance_save_purchase(actor,gen_random_uuid(),fiscal||jsonb_build_object(
    'expenseId',editor_two,'sharedExpenseId',editor_one,'confirmShared',true),hash);

  photographer:=public.crisdal_finance_write_expense(actor,gen_random_uuid(),jsonb_build_object('kind','expense','currency','PEN',
    'date',today,'method','plin','description','Fotógrafo externo de ensayo','expenseClass','direct','expenseCategory','crew',
    'accountId',pen_contract,'amountMinor',8000),hash);
  perform public.crisdal_finance_save_purchase(actor,gen_random_uuid(),jsonb_build_object('expenseId',photographer,
    'supplier','Fotógrafo de ensayo','documentType','invoice','taxId','10000000001','series','F001','number','000007',
    'date',today,'amountMinor',8000,'reviewStatus','reviewed'),hash);
  perform public.crisdal_finance_write_expense(actor,gen_random_uuid(),jsonb_build_object('kind','expense','currency','PEN',
    'date',today,'method','cash','description','Gasto general de ensayo','expenseClass','other','expenseCategory','other','amountMinor',2500),hash);
  perform public.crisdal_finance_write(actor,gen_random_uuid(),'account',jsonb_build_object('title','Por probar · vincular contrato histórico',
    'customer','Nombre histórico de ensayo','date',today,'amountMinor',10000,'currency','PEN'),hash);
end $$;
