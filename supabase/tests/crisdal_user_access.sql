-- PostgreSQL-only fixture. The Auth stub sets app metadata after INSERT, as the provider does.
begin;
alter table auth.users add column if not exists email text;
alter table auth.users add column if not exists raw_app_meta_data jsonb default '{}'::jsonb;

do $$
declare
  ip text := repeat('e',64);
  owner_auth uuid := gen_random_uuid();
  owner_id uuid := gen_random_uuid();
  owner_session uuid := gen_random_uuid();
  delegate_id uuid := gen_random_uuid();
  delegate_auth uuid := gen_random_uuid();
  delegate_session uuid := gen_random_uuid();
  accountant uuid := gen_random_uuid();
  finance_auth uuid := gen_random_uuid();
  expense_id uuid := gen_random_uuid();
  expense_auth uuid := gen_random_uuid();
  sales_id uuid := gen_random_uuid();
  sales_auth uuid := gen_random_uuid();
  artist uuid := gen_random_uuid();
  artist_auth uuid := gen_random_uuid();
  artist_session uuid := gen_random_uuid();
  artist_provider uuid := gen_random_uuid();
  pending uuid := gen_random_uuid();
  new_auth uuid := gen_random_uuid();
  client uuid;
  quote_a uuid;
  quote_b uuid;
  project_a uuid;
  project_b uuid;
  task_a uuid;
  task_b uuid;
  reservation jsonb;
  details jsonb;
  changed jsonb;
  receipt jsonb := '{"kind":"receipt"}';
  expense jsonb := jsonb_build_object('kind','expense','currency','PEN','amountMinor',100,'date',
    (now() at time zone 'America/Lima')::date,'method','cash','expenseClass','other','expenseCategory','other','description','Gasto sintético');
  req uuid := gen_random_uuid();
  a record;
begin
  insert into auth.users(id) values(owner_auth),(delegate_auth),(finance_auth),(expense_auth),(sales_auth),(artist_auth);
  insert into public.crisdal_os_users(id,auth_user_id,email,display_name,role_code) values
    (owner_id,owner_auth,'owner@access.example.test','Propietario de ensayo','owner');
  insert into public.crisdal_os_users(id,auth_user_id,email,display_name,role_code,access_mode,access_role,access_caps) values
    (delegate_id,delegate_auth,'manager@access.example.test','Delegado de ensayo','managed','delegate','administration',array['users.manage','clients.read']),
    (accountant,finance_auth,'accountant@access.example.test','Contadora de ensayo','managed','profile','finance',array['finance.read','finance.export']),
    (expense_id,expense_auth,'expense@access.example.test','Gastos de ensayo','managed','custom','finance',array['finance.expense.record']),
    (sales_id,sales_auth,'sales@access.example.test','Comercial de ensayo','managed','profile','commercial',array['quotes.read','quotes.manage']),
    (artist,artist_auth,'artist@access.example.test','Colaborador de ensayo','managed','assigned','production',
      array['projects.assigned','projects.tasks.assigned','calendar.assigned']);
  insert into public.crisdal_os_sessions(id,provider_session_id,user_id,expires_at,ip_hash) values
    (owner_session,gen_random_uuid(),owner_id,now()+interval '1 hour',ip),
    (delegate_session,gen_random_uuid(),delegate_id,now()+interval '1 hour',ip),
    (artist_session,artist_provider,artist,now()+interval '1 hour',ip);

  assert not has_table_privilege('authenticated','public.crisdal_production_assignments','SELECT');
  assert not has_function_privilege('authenticated','public.crisdal_access_user_write(uuid,uuid,uuid,uuid,integer,text,jsonb,text)','EXECUTE');
  assert not has_function_privilege('anon','public.crisdal_access_my_projects(uuid,uuid,uuid,integer)','EXECUTE');
  assert not has_function_privilege('authenticated','public.crisdal_access_task(uuid,uuid,uuid,boolean,uuid,text)','EXECUTE');
  assert not has_function_privilege('anon','public.crisdal_access_save_portfolio_draft(uuid,uuid,uuid,timestamptz,uuid,jsonb,text)','EXECUTE');
  assert not has_function_privilege('authenticated','public.crisdal_access_complete_password(uuid,text,uuid,text)','EXECUTE');
  assert not has_schema_privilege('authenticated','crisdal_access_private','USAGE');
  assert public.crisdal_access_user_write(delegate_id,delegate_session,owner_id,gen_random_uuid(),1,'deactivate','{}',ip)->>'error'='forbidden';
  assert public.crisdal_access_user_write(owner_id,owner_session,owner_id,gen_random_uuid(),1,'deactivate','{}',ip)->>'error'='forbidden';
  assert public.crisdal_access_user_write(delegate_id,delegate_session,delegate_id,gen_random_uuid(),1,'edit','{}',ip)->>'error'='forbidden';
  assert public.crisdal_access_user_write(delegate_id,owner_session,owner_id,gen_random_uuid(),1,'edit','{}',ip)->>'error'='forbidden';

  details := '{"name":"Personal sintético","email":"new@access.example.test","position":"Asistente","phone":"",
    "collaboratorType":"internal","role":"commercial","mode":"custom","capabilities":["clients.read"]}';
  assert public.crisdal_access_user_write(delegate_id,delegate_session,pending,pending,0,'create',
    details||'{"capabilities":["finance.read"]}',ip)->>'error'='forbidden';
  reservation:=public.crisdal_access_user_write(delegate_id,delegate_session,pending,pending,0,'create',details,ip);
  assert (reservation->>'id')::uuid=pending;
  assert public.crisdal_access_user_write(delegate_id,delegate_session,pending,pending,0,'create',details,ip)->>'existing'='true';
  a:=row(gen_random_uuid());
  assert public.crisdal_access_user_write(owner_id,owner_session,(a.f1)::uuid,(a.f1)::uuid,0,'create',details,ip)->>'error'='duplicate';
  assert not public.crisdal_ops_can(pending,'clients.read');
  insert into auth.users(id,email) values(new_auth,'new@access.example.test');
  update auth.users set raw_app_meta_data=jsonb_build_object('crisdal_access_id',pending) where id=new_auth;
  assert exists(select 1 from public.crisdal_os_users where id=pending and auth_user_id=new_auth and not active);
  assert not public.crisdal_access_start_session(pending,gen_random_uuid(),now()+interval '1 hour',ip,'qa');
  assert public.crisdal_access_complete_password(new_auth,'new@access.example.test',gen_random_uuid(),ip);
  assert public.crisdal_ops_can(pending,'clients.read');
  assert not public.crisdal_ops_can(pending,'quotes.manage');
  assert exists(select 1 from public.crisdal_os_users where id=pending and role_code='managed' and access_role='commercial');
  assert not exists(select 1 from public.crisdal_os_role_capabilities where role_code='managed');
  changed := public.crisdal_access_user_write(delegate_id,delegate_session,pending,gen_random_uuid(),2,'edit',details,ip);
  assert (changed->>'revision')::int=3;
  assert public.crisdal_access_user_write(delegate_id,delegate_session,pending,gen_random_uuid(),2,'edit',details,ip)->>'error'='stale';
  assert public.crisdal_access_directory(delegate_id,delegate_session,'','','',0)->>'total'='2';
  assert public.crisdal_access_history(delegate_id,delegate_session,pending,null) is null;
  assert jsonb_array_length(public.crisdal_access_history(owner_id,owner_session,pending,null)) >= 3;

  client:=public.crisdal_ops_write(owner_id,gen_random_uuid(),'client','{"name":"Cliente QA","phone":"00000002000"}',ip);
  quote_a:=public.crisdal_ops_write(sales_id,gen_random_uuid(),'quote',jsonb_build_object(
    'clientId',client,'title','Cobertura QA A','eventOn','2027-03-15','currency','PEN','lines','[{}]'::jsonb,'pricing',
    '{"currency":"PEN","totalMinor":20000,"globalDiscountMinor":0}'::jsonb,'totalMinor',20000,'terms','Ensayo','expiresOn','2099-12-01'),ip);
  quote_b:=public.crisdal_ops_write(sales_id,gen_random_uuid(),'quote',jsonb_build_object(
    'clientId',client,'title','Cobertura QA B','eventOn','2027-03-16','currency','PEN','lines','[{}]'::jsonb,'pricing',
    '{"currency":"PEN","totalMinor":30000,"globalDiscountMinor":0}'::jsonb,'totalMinor',30000,'terms','Ensayo','expiresOn','2099-12-01'),ip);
  for a in select * from (values(quote_a),(quote_b)) q(id) loop
    perform public.crisdal_ops_write(sales_id,gen_random_uuid(),'quote_send',jsonb_build_object('id',a.id,'revision',1),ip);
    begin
      perform public.crisdal_ops_write(sales_id,gen_random_uuid(),'quote_accept',jsonb_build_object('id',a.id,'reference','Ensayo'),ip);
      raise exception 'Expected commercial rejection';
    exception when raise_exception then
      if sqlerrm<>'OPS_FORBIDDEN' then raise; end if;
    end;
    perform public.crisdal_ops_write(owner_id,gen_random_uuid(),'quote_accept',jsonb_build_object('id',a.id,'reference','Ensayo'),ip);
  end loop;
  select id into strict project_a from public.crisdal_production_projects where quote_id=quote_a;
  select id into strict project_b from public.crisdal_production_projects where quote_id=quote_b;
  update public.crisdal_production_projects set notes='NOTAS ADMINISTRATIVAS PRIVADAS' where id=project_a;
  assert public.crisdal_access_assign_project(owner_id,owner_session,project_a,artist,gen_random_uuid(),0,
    '{"role":"lead_photo","location":"Local de ensayo","instructions":"Llevar dos luces"}',ip)='ok';
  task_a:=public.crisdal_ops_write(owner_id,gen_random_uuid(),'task',jsonb_build_object(
    'projectId',project_a,'title','Confirmar cámara','assignedTo',artist),ip);
  task_b:=public.crisdal_ops_write(owner_id,gen_random_uuid(),'task',jsonb_build_object('projectId',project_b,'title','Trabajo ajeno'),ip);
  details:=public.crisdal_access_my_projects(artist,artist_session,null,0);
  assert jsonb_array_length(details)=1 and details->0->>'location'='Local de ensayo';
  assert details->0->'tasks'->0->>'id'=task_a::text and not (details->0?'notes') and not (details->0?'client_id');
  assert public.crisdal_access_my_projects(artist,artist_session,project_b,0)='[]';
  assert not public.crisdal_access_task(artist,artist_session,task_b,true,gen_random_uuid(),ip);
  assert public.crisdal_access_task(artist,artist_session,task_a,true,gen_random_uuid(),ip);
  assert public.crisdal_access_assign_project(owner_id,owner_session,project_a,artist,gen_random_uuid(),1,'{"remove":true}',ip)='ok';
  assert not public.crisdal_access_task(artist,artist_session,task_a,false,gen_random_uuid(),ip);

  assert public.crisdal_finance_monthly_book(accountant,'PEN',date_trunc('month',now())::date)?'vouchers';
  begin
    perform public.crisdal_finance_write(accountant,gen_random_uuid(),'movement',expense,ip);
    raise exception 'Expected accountant write rejection';
  exception when raise_exception then if sqlerrm<>'FINANCE_FORBIDDEN' then raise; end if; end;
  begin
    perform public.crisdal_finance_snapshot(expense_id,'PEN',date_trunc('month',now())::date);
    raise exception 'Expected expense-only read rejection';
  exception when raise_exception then if sqlerrm<>'FINANCE_FORBIDDEN' then raise; end if; end;
  begin
    perform public.crisdal_finance_write(expense_id,gen_random_uuid(),'movement',receipt,ip);
    raise exception 'Expected expense-only receipt rejection';
  exception when raise_exception then if sqlerrm<>'FINANCE_FORBIDDEN' then raise; end if; end;
  assert public.crisdal_finance_write_expense(expense_id,req,expense,ip)=public.crisdal_finance_write_expense(expense_id,req,expense,ip);
  update public.crisdal_finance_runtime set write_enabled=false;
  begin
    perform public.crisdal_finance_write_expense(expense_id,gen_random_uuid(),expense,ip);
    raise exception 'Expected freeze rejection';
  exception when raise_exception then if sqlerrm<>'FINANCE_READ_ONLY' then raise; end if; end;
  assert public.crisdal_access_user_write(owner_id,owner_session,artist,gen_random_uuid(),1,'deactivate','{}',ip) ? 'id';
  assert public.crisdal_access_session(artist_provider) is null;
  assert not public.crisdal_access_start_session(artist,artist_provider,now()+interval '1 hour',ip,'qa');
  assert public.crisdal_access_user_write(owner_id,owner_session,artist,gen_random_uuid(),2,'reactivate','{}',ip) ? 'id';
  assert not public.crisdal_access_start_session(artist,artist_provider,now()+interval '1 hour',ip,'qa');
end $$;

rollback;
