begin;

-- An older app recognizes only the legacy roles. Managed profiles fail closed in a rollback.
insert into public.crisdal_os_roles(code,label) values ('managed','Acceso individual');

-- Existing accounts keep their role-based permissions and identity.
alter table public.crisdal_os_users
  alter column auth_user_id drop not null,
  add column position text not null default '' check (length(position) <= 120),
  add column phone text not null default '' check (length(phone) <= 32),
  add column collaborator_type text not null default 'internal' check (collaborator_type in ('internal','external')),
  add column access_mode text not null default 'legacy' check (access_mode in ('legacy','delegate','profile','custom','assigned')),
  add column access_profile text,
  add column access_role text references public.crisdal_os_roles(code) on delete restrict,
  add column access_caps text[],
  add column invitation_state text not null default 'none' check (invitation_state in ('none','pending','accepted','cancelled')),
  add column email_state text not null default 'none' check (email_state in ('none','sending','sent','failed')),
  add column email_attempt_at timestamptz,
  add column email_attempt_id uuid,
  add column access_revision integer not null default 1,
  add column access_created_by uuid references public.crisdal_os_users(id) on delete restrict,
  add constraint crisdal_os_active_identity check (not active or (auth_user_id is not null and invitation_state in ('none','accepted'))),
  add constraint crisdal_os_access_mode_caps check ((access_mode = 'legacy') = (access_caps is null)),
  add constraint crisdal_os_access_legacy_boundary check (
    (access_mode='legacy' and access_role is null and role_code<>'managed') or
    (access_mode<>'legacy' and role_code='managed' and access_role is not null and
      access_role in ('administration','production','finance','commercial'))
  ),
  add constraint crisdal_os_owner_access check (role_code <> 'owner' or access_mode = 'legacy');

insert into public.crisdal_os_capabilities(code,description) values
  ('projects.assigned','Consultar proyectos propios'),
  ('clients.contacts','Consultar contactos e historial de clientes'),
  ('projects.tasks.assigned','Actualizar tareas propias'),
  ('calendar.assigned','Consultar eventos propios'),
  ('finance.export','Exportar reportes financieros'),
  ('finance.expense.record','Registrar únicamente gastos generales sin acceso al libro'),
  ('audit.read','Consultar auditoría de accesos'),
  ('quotes.read','Consultar cotizaciones'),
  ('quotes.accept','Aceptar cotizaciones con autorización financiera'),
  ('portfolio.drafts','Editar exclusivamente textos de borradores propios')
on conflict do nothing;
insert into public.crisdal_os_role_capabilities (role_code,capability_code) values
  ('finance','finance.export'),('finance','quotes.accept'),
  ('finance','clients.contacts'),('administration','clients.contacts'),('commercial','clients.contacts'),
  ('finance','quotes.read'),('administration','quotes.read'),('commercial','quotes.read')
on conflict do nothing;
insert into public.crisdal_os_role_capabilities(role_code,capability_code)
select 'owner', code from public.crisdal_os_capabilities on conflict do nothing;

create schema if not exists crisdal_access_private;
revoke all on schema crisdal_access_private from public, anon, authenticated;
grant usage on schema crisdal_access_private to service_role;

create function crisdal_access_private.capabilities(u public.crisdal_os_users) returns text[]
language sql stable security invoker set search_path='' as $$
  select coalesce(u.access_caps, array(
    select r.capability_code from public.crisdal_os_role_capabilities r
    where r.role_code=u.role_code order by r.capability_code
  ));
$$;

create or replace function public.crisdal_ops_can(p_actor uuid,p_cap text) returns boolean
language sql stable security invoker set search_path='' as $$
  select exists(select 1 from public.crisdal_os_users u
    where u.id=p_actor and u.active and u.auth_user_id is not null
      and p_cap=any(crisdal_access_private.capabilities(u)));
$$;

create function crisdal_access_private.general_expense(p_actor uuid,p_action text,p_payload jsonb) returns boolean
language sql stable security invoker set search_path='' as $$
  select public.crisdal_ops_can(p_actor,'finance.expense.record')
    and p_action='movement' and p_payload->>'kind'='expense' and nullif(p_payload->>'accountId','') is null
    and coalesce(case p_payload->>'expenseClass'
      when 'fixed' then p_payload->>'expenseCategory' in ('software','services','rental','maintenance','other')
      when 'other' then p_payload->>'expenseCategory' in ('advertising','fees','services','other')
      else false end,false);
$$;

-- Replace only the legacy authorization clauses of functions still using roles directly.
-- Abort on unexpected definitions so a concurrent change cannot remove the financial guard.
do $$
declare
  f record;
  definition text;
  before_guard text;
  after_guard text;
begin
  for f in select fn, cap from (values
    ('public.crisdal_finance_write(uuid,uuid,text,jsonb,text)'::regprocedure,'finance.write'),
    ('public.crisdal_finance_snapshot(uuid,text,date,integer,integer,integer)'::regprocedure,'finance.read')
  ) s(fn,cap) loop
    definition := pg_get_functiondef(f.fn);
    before_guard := format('not exists(select 1 from public.crisdal_os_users u join public.crisdal_os_role_capabilities rc on rc.role_code=u.role_code where u.id=p_actor and u.active and rc.capability_code=%L)', f.cap);
    after_guard := format('not public.crisdal_ops_can(p_actor,%L)', f.cap);
    if f.cap='finance.write' then
      after_guard := after_guard||' and not coalesce(crisdal_access_private.general_expense(p_actor,p_action,p_payload),false)';
    end if;
    if strpos(definition,before_guard)=0 then
      raise exception 'Unexpected financial authorization definition: %',f.fn;
    end if;
    execute replace(definition,before_guard,after_guard);
  end loop;
end $$;

do $$
declare
  original text := 'not public.crisdal_ops_can(p_actor,''finance.write'')';
  expense text := pg_get_functiondef('public.crisdal_finance_write_expense(uuid,uuid,jsonb,text)'::regprocedure);
  cancel text := pg_get_functiondef('public.crisdal_finance_cancel_request(uuid,uuid,boolean,text)'::regprocedure);
begin
  if strpos(expense,original)=0 or strpos(cancel,original)=0 then raise exception 'Unexpected expense authorization'; end if;
  execute replace(expense,original,original||
    ' and not coalesce(crisdal_access_private.general_expense(p_actor,''movement'',p_payload),false)');
  execute replace(cancel,original,original||
    ' and not (p_combined is false and public.crisdal_ops_can(p_actor,''finance.expense.record''))');
end $$;

create function public.crisdal_access_session(p_provider_session uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
  select jsonb_build_object(
    'id',s.id,'provider_session_id',s.provider_session_id,'expires_at',s.expires_at,'revoked_at',s.revoked_at,
    'user',jsonb_build_object('id',u.id,'auth_user_id',u.auth_user_id,'email',u.email,'display_name',u.display_name,
      'role_code',coalesce(u.access_role,u.role_code),'active',u.active),'capabilities',crisdal_access_private.capabilities(u)
  ) from public.crisdal_os_sessions s join public.crisdal_os_users u on u.id=s.user_id
  where s.provider_session_id=p_provider_session and s.revoked_at is null and s.expires_at>now() and u.active;
$$;

create function public.crisdal_access_start_session(
  p_user uuid,p_provider_session uuid,p_expires_at timestamptz,p_ip text,p_agent text
) returns boolean language plpgsql security invoker set search_path='' as $$
begin
  perform 1 from public.crisdal_os_users where id=p_user and active for update;
  if not found or p_expires_at<=now() then return false; end if;
  insert into public.crisdal_os_sessions(user_id,provider_session_id,expires_at,ip_hash,user_agent)
  values(p_user,p_provider_session,p_expires_at,p_ip,left(p_agent,500)) on conflict(provider_session_id) do nothing;
  return exists(select 1 from public.crisdal_os_sessions
    where provider_session_id=p_provider_session and user_id=p_user and revoked_at is null and expires_at>now());
end;
$$;

create function crisdal_access_private.actor_valid(p_actor uuid,p_session uuid,p_cap text) returns boolean
language sql stable security invoker set search_path='' as $$
  select public.crisdal_ops_can(p_actor,p_cap) and exists(
    select 1 from public.crisdal_os_sessions s where s.id=p_session and s.user_id=p_actor
      and s.revoked_at is null and s.expires_at>now()
  );
$$;

create function crisdal_access_private.can_manage(a public.crisdal_os_users,u public.crisdal_os_users) returns boolean
language sql stable security invoker set search_path='' as $$
  select a.id<>u.id and u.role_code<>'owner' and (
    a.role_code='owner' or (
      u.access_created_by=a.id
      and not (crisdal_access_private.capabilities(u) && array['users.manage','audit.read'])
      and crisdal_access_private.capabilities(u) <@ crisdal_access_private.capabilities(a)
    )
  );
$$;

create function crisdal_access_private.audit(p_actor uuid,p_action text,p_type text,p_target uuid,p_request uuid,p_ip text,p_metadata jsonb)
returns void language sql security invoker set search_path='' as $$
  insert into public.crisdal_os_audit_events(actor_user_id,action,entity_type,entity_id,request_id,ip_hash,metadata)
  values(p_actor,p_action,p_type,p_target::text,p_request,p_ip,p_metadata);
$$;

create index crisdal_os_access_audit_target on public.crisdal_os_audit_events(entity_id,occurred_at desc) where entity_type='user_access';
create unique index crisdal_os_user_normalized_email on public.crisdal_os_users(lower(btrim(email)));

create function public.crisdal_access_directory(p_actor uuid,p_session uuid,p_query text,p_role text,p_status text,p_offset integer)
returns jsonb language sql stable security invoker set search_path='' as $$
  with allowed as (
    select u.*, case when u.active then 'active' when u.invitation_state='pending' then 'pending'
      when u.invitation_state='cancelled' then 'cancelled' else 'disabled' end as state,
      crisdal_access_private.can_manage(a,u) as manageable, crisdal_access_private.capabilities(u) as resolved_caps
    from public.crisdal_os_users u cross join public.crisdal_os_users a
    where a.id=p_actor and crisdal_access_private.actor_valid(p_actor,p_session,'users.manage')
      and (a.role_code='owner' or a.id=u.id or crisdal_access_private.can_manage(a,u))
  ), selected as (
    select u.*, (select max(s.created_at) from public.crisdal_os_sessions s where s.user_id=u.id) as last_login,
      (select count(*) from public.crisdal_os_sessions s where s.user_id=u.id and s.revoked_at is null and s.expires_at>now()) as session_count
    from allowed u
    where (p_query='' or strpos(lower(u.display_name||' '||u.email||' '||u.position),lower(p_query))>0)
      and (p_role='' or coalesce(u.access_role,u.role_code)=p_role) and (p_status='' or u.state=p_status)
    order by lower(u.display_name),u.id limit 30 offset greatest(p_offset,0)
  )
  select case when crisdal_access_private.actor_valid(p_actor,p_session,'users.manage') then jsonb_build_object(
    'users',coalesce((select jsonb_agg(jsonb_build_object(
      'id',u.id,'email',u.email,'name',u.display_name,'position',u.position,'phone',u.phone,
      'role',coalesce(u.access_role,u.role_code),'collaboratorType',u.collaborator_type,'mode',u.access_mode,'profile',u.access_profile,
      'state',u.state,'mailState',u.email_state,'revision',u.access_revision,'manageable',u.manageable,
      'lastLogin',u.last_login,'sessions',u.session_count,'capabilities',u.resolved_caps
    ) order by lower(u.display_name),u.id) from selected u),'[]'::jsonb),
    'total',(select count(*) from allowed),
    'active',(select count(*) from allowed where state='active'),
    'pending',(select count(*) from allowed where state='pending'),
    'disabled',(select count(*) from allowed where state in ('disabled','cancelled')),
    'filtered',(select count(*) from allowed u
      where (p_query='' or strpos(lower(u.display_name||' '||u.email||' '||u.position),lower(p_query))>0)
      and (p_role='' or coalesce(u.access_role,u.role_code)=p_role) and (p_status='' or u.state=p_status))
  ) end;
$$;

create function public.crisdal_access_history(p_actor uuid,p_session uuid,p_target uuid,p_before bigint default null)
returns jsonb language sql stable security invoker set search_path='' as $$
  select case when crisdal_access_private.actor_valid(p_actor,p_session,'audit.read') and exists(
    select 1 from public.crisdal_os_users a cross join public.crisdal_os_users t
    where a.id=p_actor and t.id=p_target and (a.role_code='owner' or crisdal_access_private.can_manage(a,t))
  ) then coalesce((
    select jsonb_agg(jsonb_build_object('id',e.id::text,'action',e.action,'at',e.occurred_at,
      'by',a.display_name,'metadata',e.metadata) order by e.id desc)
    from (select * from public.crisdal_os_audit_events where entity_type='user_access' and entity_id=p_target::text
      and (p_before is null or id<p_before) order by id desc limit 25) e
    left join public.crisdal_os_users a on a.id=e.actor_user_id
  ),'[]'::jsonb) end;
$$;

-- Auth can set app metadata with an UPDATE inside the administrative creation transaction.
-- Link on the first provider app-metadata change so the reservation and identity agree at commit.
create function crisdal_access_private.bind_auth_identity() returns trigger
language plpgsql security definer set search_path='' as $$
declare identity jsonb := to_jsonb(new); reservation text;
begin
  reservation := identity->'raw_app_meta_data'->>'crisdal_access_id';
  if reservation is null then return new; end if;
  if tg_op='UPDATE' and (to_jsonb(old)->'raw_app_meta_data'->>'crisdal_access_id') is not distinct from reservation then
    return new;
  end if;
  update public.crisdal_os_users set auth_user_id=new.id
    where id=reservation::uuid and invitation_state='pending' and not active and auth_user_id is null
      and email=lower(btrim(identity->>'email'));
  if not found then raise exception 'CRISDAL_ACCESS_IDENTITY'; end if;
  return new;
end;
$$;
create trigger crisdal_access_link_auth after insert or update on auth.users
for each row execute function crisdal_access_private.bind_auth_identity();

create function public.crisdal_access_user_write(
  p_actor uuid,p_session uuid,p_target uuid,p_request uuid,p_revision integer,p_action text,p_values jsonb,p_ip text
) returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  a public.crisdal_os_users%rowtype;
  u public.crisdal_os_users%rowtype;
  caps text[];
  previous text[];
  next_role text;
  next_mode text;
  next_profile text;
  target_email text;
  next_state text;
  event_data jsonb := '{}'::jsonb;
begin
  if not crisdal_access_private.actor_valid(p_actor,p_session,'users.manage') then return jsonb_build_object('error','forbidden'); end if;
  -- Serializes concurrent access changes, with a fresh session/authority check under the lock.
  perform pg_advisory_xact_lock(44055,1);
  if not crisdal_access_private.actor_valid(p_actor,p_session,'users.manage') then return jsonb_build_object('error','forbidden'); end if;
  select * into strict a from public.crisdal_os_users where id=p_actor;
  select * into u from public.crisdal_os_users where id=p_target for update;
  if p_action='create' and u.id is not null and u.access_created_by=p_actor and u.email=lower(btrim(p_values->>'email'))
     and u.id=p_request and crisdal_access_private.can_manage(a,u) then
    return jsonb_build_object('id',u.id,'revision',u.access_revision,'existing',true);
  end if;
  if (p_action='create' and (u.id is not null or p_target<>p_request)) or
     (p_action<>'create' and (u.id is null or not crisdal_access_private.can_manage(a,u))) then
    perform crisdal_access_private.audit(p_actor,'access.denied','user_access',p_target,p_request,p_ip,'{}');
    return jsonb_build_object('error','forbidden');
  end if;
  if p_action<>'create' and p_revision is distinct from u.access_revision then
    return jsonb_build_object('error','stale');
  end if;

  if p_action in ('create','edit') then
    next_role := p_values->>'role';
    next_mode := p_values->>'mode';
    next_profile := nullif(p_values->>'profile','');
    target_email := lower(btrim(p_values->>'email'));
    if next_role is null or next_role not in ('administration','production','finance','commercial')
      or next_mode is null or next_mode not in ('delegate','profile','custom','assigned')
      or jsonb_typeof(p_values->'capabilities') is distinct from 'array'
      or (next_mode='delegate' and a.role_code<>'owner') then
      perform crisdal_access_private.audit(p_actor,'access.denied','user_access',p_target,p_request,p_ip,'{}');
      return jsonb_build_object('error','forbidden');
    end if;
    select array(select distinct x from jsonb_array_elements_text(p_values->'capabilities') x order by x) into caps;
    if exists(select 1 from unnest(caps) c where not exists(select 1 from public.crisdal_os_capabilities k where k.code=c))
      or not (caps <@ crisdal_access_private.capabilities(a))
      or (a.role_code<>'owner' and caps && array['users.manage','audit.read']) then
      perform crisdal_access_private.audit(p_actor,'access.denied','user_access',p_target,p_request,p_ip,'{}');
      return jsonb_build_object('error','forbidden');
    end if;
    if (next_mode='assigned' and (not ('projects.assigned'=any(caps)) or
      not (caps <@ array['projects.assigned','projects.tasks.assigned','calendar.assigned']))) or
      (next_mode<>'assigned' and caps && array['projects.assigned','projects.tasks.assigned','calendar.assigned']) or
      ('clients.write'=any(caps) and not ('clients.contacts'=any(caps))) or
      ('clients.contacts'=any(caps) and not ('clients.read'=any(caps))) or
      ('calendar.write'=any(caps) and not ('calendar.read'=any(caps))) or
      ('projects.write'=any(caps) and not ('projects.read'=any(caps))) or
      ('packages.write'=any(caps) and not ('packages.read'=any(caps))) or
      ('quotes.manage'=any(caps) and not ('quotes.read'=any(caps))) or
      ('quotes.accept'=any(caps) and not (array['quotes.manage','finance.write'] <@ caps)) or
      ('audit.read'=any(caps) and not ('users.manage'=any(caps))) or
      (caps && array['finance.write','finance.export'] and not ('finance.read'=any(caps))) then
      return jsonb_build_object('error','capabilities');
    end if;
    previous := case when p_action='create' then array[]::text[] else crisdal_access_private.capabilities(u) end;
    event_data := jsonb_build_object('role',next_role,'previousRole',coalesce(u.access_role,u.role_code),'mode',next_mode,
      'granted',array(select unnest(caps) except select unnest(previous)),
      'revoked',array(select unnest(previous) except select unnest(caps)));
    if p_action='create' then
      if target_email is null or length(target_email)>254 or target_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then
        return jsonb_build_object('error','invalid');
      end if;
      if exists(select 1 from public.crisdal_os_users where lower(btrim(email))=target_email) then return jsonb_build_object('error','duplicate'); end if;
      insert into public.crisdal_os_users(id,email,display_name,role_code,active,position,phone,collaborator_type,
        access_mode,access_role,access_profile,access_caps,invitation_state,access_created_by)
      values (p_target,target_email,p_values->>'name','managed',false,p_values->>'position',p_values->>'phone',
        p_values->>'collaboratorType',next_mode,next_role,next_profile,caps,'pending',p_actor) returning * into u;
    else
      update public.crisdal_os_users set display_name=p_values->>'name',position=p_values->>'position',phone=p_values->>'phone',
        collaborator_type=p_values->>'collaboratorType',role_code='managed',access_role=next_role,access_mode=next_mode,
        access_profile=next_profile,access_caps=caps,access_revision=access_revision+1 where id=p_target returning * into u;
    end if;
  elsif p_action in ('deactivate','reactivate','cancel','revoke') then
    next_state := u.invitation_state;
    if (p_action='deactivate' and not u.active) or (p_action='cancel' and u.invitation_state<>'pending')
      or (p_action='reactivate' and (u.active or u.invitation_state not in ('none','accepted') or u.auth_user_id is null)) then
      return jsonb_build_object('error','state');
    end if;
    update public.crisdal_os_users set
      active=case p_action when 'deactivate' then false when 'reactivate' then true else active end,
      invitation_state=case when p_action='cancel' then 'cancelled' else next_state end,
      access_revision=access_revision+1 where id=p_target returning * into u;
  elsif p_action in ('send','recovery') then
    if (p_action='send' and u.invitation_state<>'pending') or (p_action='recovery' and not u.active) then
      return jsonb_build_object('error','state');
    end if;
    if u.email_attempt_at>now()-interval '1 minute' then return jsonb_build_object('error','wait'); end if;
    update public.crisdal_os_users set email_state='sending',email_attempt_at=now(),email_attempt_id=p_request
      where id=p_target returning * into u;
  elsif p_action='email_result' then
    if u.email_attempt_id is distinct from p_request or u.email_state<>'sending'
      or (not u.active and u.invitation_state<>'pending') then return jsonb_build_object('error','stale'); end if;
    update public.crisdal_os_users set email_state=case when p_values->>'ok'='true' then 'sent' else 'failed' end
      where id=p_target returning * into u;
    event_data := jsonb_build_object('result',u.email_state);
  else
    return jsonb_build_object('error','invalid');
  end if;

  if p_action in ('edit','deactivate','cancel','revoke') then
    update public.crisdal_os_sessions set revoked_at=now() where user_id=p_target and revoked_at is null;
  end if;
  perform crisdal_access_private.audit(p_actor,'access.'||p_action,'user_access',p_target,p_request,p_ip,event_data);
  return jsonb_build_object('id',u.id,'revision',u.access_revision,'email',u.email,'auth_id',u.auth_user_id,'mailState',u.email_state);
end;
$$;

create function public.crisdal_access_complete_password(p_auth uuid,p_email text,p_request uuid,p_ip text) returns boolean
language plpgsql security invoker set search_path='' as $$
declare u public.crisdal_os_users%rowtype;
begin
  select * into u from public.crisdal_os_users
    where auth_user_id=p_auth and lower(email)=lower(p_email) and (active or invitation_state='pending') for update;
  if not found then return false; end if;
  if u.invitation_state='pending' then
    update public.crisdal_os_users set active=true,invitation_state='accepted',access_revision=access_revision+1 where id=u.id;
  end if;
  update public.crisdal_os_sessions set revoked_at=now() where user_id=u.id and revoked_at is null;
  perform crisdal_access_private.audit(u.id,case when u.invitation_state='pending' then 'access.activated'
    else 'access.password_reset' end,'user_access',u.id,p_request,p_ip,'{}');
  return true;
end;
$$;

revoke all on all functions in schema crisdal_access_private from public,anon,authenticated;
grant execute on all functions in schema crisdal_access_private to service_role;
revoke all on function public.crisdal_access_session(uuid),public.crisdal_access_start_session(uuid,uuid,timestamptz,text,text),
  public.crisdal_access_directory(uuid,uuid,text,text,text,integer),public.crisdal_access_history(uuid,uuid,uuid,bigint),
  public.crisdal_access_user_write(uuid,uuid,uuid,uuid,integer,text,jsonb,text),public.crisdal_access_complete_password(uuid,text,uuid,text)
from public,anon,authenticated;
grant execute on function public.crisdal_access_session(uuid),public.crisdal_access_start_session(uuid,uuid,timestamptz,text,text),
  public.crisdal_access_directory(uuid,uuid,text,text,text,integer),public.crisdal_access_history(uuid,uuid,uuid,bigint),
  public.crisdal_access_user_write(uuid,uuid,uuid,uuid,integer,text,jsonb,text),public.crisdal_access_complete_password(uuid,text,uuid,text)
to service_role;

create table public.crisdal_production_assignments (
  project_id uuid not null references public.crisdal_production_projects(id) on delete restrict,
  user_id uuid not null references public.crisdal_os_users(id) on delete restrict,
  assignment_role text not null check(assignment_role in ('lead_photo','second_photo','film','assistant','photo_edit','video_edit','coordinator','other')),
  activity_id uuid references public.calendar_activities(id) on delete set null,
  location text not null default '' check(length(location)<=240),
  instructions text not null default '' check(length(instructions)<=1600),
  revision integer not null default 1,
  primary key (project_id,user_id)
);
create index crisdal_production_assigned_person on public.crisdal_production_assignments(user_id,project_id);
alter table public.crisdal_production_assignments enable row level security;
revoke all on public.crisdal_production_assignments from public,anon,authenticated;
grant select,insert,update,delete on public.crisdal_production_assignments to service_role;

create function public.crisdal_access_project_staff(p_actor uuid,p_session uuid,p_project uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
  select case when crisdal_access_private.actor_valid(p_actor,p_session,'projects.write') and exists(
    select 1 from public.crisdal_production_projects where id=p_project
  ) then jsonb_build_object(
    'assignments',coalesce((select jsonb_agg(jsonb_build_object(
      'userId',s.user_id,'name',u.display_name,'role',s.assignment_role,'activityId',s.activity_id,
      'location',s.location,'instructions',s.instructions,'revision',s.revision,'active',u.active
    ) order by u.display_name) from public.crisdal_production_assignments s
      join public.crisdal_os_users u on u.id=s.user_id where s.project_id=p_project),'[]'::jsonb),
    'people',coalesce((select jsonb_agg(jsonb_build_object('id',v.id,'name',v.display_name))
      from (select u.id,u.display_name from public.crisdal_os_users u
        where u.access_mode='assigned' and public.crisdal_ops_can(u.id,'projects.assigned') order by u.display_name limit 200) v),'[]'::jsonb),
    'activities',coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'title',a.title,'startsAt',a.starts_at))
      from (select c.id,c.title,c.starts_at from public.calendar_activities c
        join public.crisdal_production_projects p on p.id=p_project
        where c.status='confirmed' and p.event_on is not null
          and (c.starts_at at time zone 'America/Lima')::date=p.event_on
          and public.crisdal_ops_can(p_actor,'calendar.read') order by c.starts_at limit 50) a),'[]'::jsonb)
  ) end;
$$;

create function public.crisdal_access_assign_project(
  p_actor uuid,p_session uuid,p_project uuid,p_user uuid,p_request uuid,p_revision integer,p_values jsonb,p_ip text
) returns text language plpgsql security invoker set search_path='' as $$
declare
  project_date date;
  assignment public.crisdal_production_assignments%rowtype;
  activity uuid := nullif(p_values->>'activityId','')::uuid;
  deleting boolean := coalesce(p_values->>'remove'='true',false);
begin
  if not crisdal_access_private.actor_valid(p_actor,p_session,'projects.write') or p_actor=p_user then return 'forbidden'; end if;
  select event_on into project_date from public.crisdal_production_projects where id=p_project for update;
  if not found then return 'not_found'; end if;
  if not crisdal_access_private.actor_valid(p_actor,p_session,'projects.write') then return 'forbidden'; end if;
  select * into assignment from public.crisdal_production_assignments where project_id=p_project and user_id=p_user for update;
  if p_revision is distinct from coalesce(assignment.revision,0) then return 'stale'; end if;
  if deleting then
    if assignment.user_id is null then return 'not_found'; end if;
    delete from public.crisdal_production_assignments where project_id=p_project and user_id=p_user;
  else
    if not public.crisdal_ops_can(p_user,'projects.assigned') then return 'forbidden'; end if;
    if activity is not null and (not public.crisdal_ops_can(p_actor,'calendar.read') or not exists(
      select 1 from public.calendar_activities c where c.id=activity and c.status='confirmed'
        and (c.starts_at at time zone 'America/Lima')::date=project_date
    )) then return 'not_found'; end if;
    insert into public.crisdal_production_assignments as s(project_id,user_id,assignment_role,activity_id,location,instructions)
    values(p_project,p_user,p_values->>'role',activity,coalesce(p_values->>'location',''),coalesce(p_values->>'instructions',''))
    on conflict(project_id,user_id) do update set assignment_role=excluded.assignment_role,activity_id=excluded.activity_id,
      location=excluded.location,instructions=excluded.instructions,revision=s.revision+1;
  end if;
  perform crisdal_access_private.audit(p_actor,case when deleting then 'access.unassigned' else 'access.assigned' end,
    'user_access',p_user,p_request,p_ip,jsonb_build_object('project',p_project,'assignmentRole',coalesce(p_values->>'role',assignment.assignment_role)));
  return 'ok';
end;
$$;

create function public.crisdal_access_my_projects(p_actor uuid,p_session uuid,p_project uuid,p_offset integer) returns jsonb
language sql stable security invoker set search_path='' as $$
  select case when crisdal_access_private.actor_valid(p_actor,p_session,'projects.assigned') then coalesce((
    select jsonb_agg(jsonb_build_object('id',x.id,'title',x.title,'dueOn',x.due_on,'stage',x.stage,
      'role',x.assignment_role,'instructions',x.instructions,
      'eventOn',case when x.can_calendar then x.event_on end,
      'startsAt',case when x.can_calendar then x.starts_at end,'endsAt',case when x.can_calendar then x.ends_at end,
      'location',case when x.can_calendar then x.location end,
      'tasks',coalesce((select jsonb_agg(jsonb_build_object('id',t.id,'title',t.title,'dueOn',t.due_on,'done',t.done)
         order by t.created_at,t.id) from public.crisdal_production_tasks t where t.project_id=x.id and t.assigned_to=p_actor),'[]'::jsonb)
    ) order by x.event_on desc nulls last,x.id)
    from (select p.id,p.title,p.event_on,p.due_on,p.stage,s.assignment_role,s.location,s.instructions,
      a.starts_at,a.ends_at,public.crisdal_ops_can(p_actor,'calendar.assigned') as can_calendar
      from public.crisdal_production_assignments s join public.crisdal_production_projects p on p.id=s.project_id
      left join public.calendar_activities a on a.id=s.activity_id and a.status='confirmed'
        and (a.starts_at at time zone 'America/Lima')::date=p.event_on
      where s.user_id=p_actor and (p_project is null or p.id=p_project)
      order by p.event_on desc nulls last,p.id limit 30 offset greatest(p_offset,0)) x
  ),'[]'::jsonb) end;
$$;

create function public.crisdal_access_task(p_actor uuid,p_session uuid,p_task uuid,p_done boolean,p_request uuid,p_ip text)
returns boolean language plpgsql security invoker set search_path='' as $$
declare project uuid;
begin
  if not crisdal_access_private.actor_valid(p_actor,p_session,'projects.tasks.assigned') then return false; end if;
  select p.id into project from public.crisdal_production_projects p
    join public.crisdal_production_tasks t on t.project_id=p.id
    join public.crisdal_production_assignments s on s.project_id=p.id and s.user_id=p_actor
    where t.id=p_task and t.assigned_to=p_actor and p.stage<>'delivered' for update of p;
  if not found or not crisdal_access_private.actor_valid(p_actor,p_session,'projects.tasks.assigned') or not exists(
    select 1 from public.crisdal_production_assignments where project_id=project and user_id=p_actor
  ) then return false; end if;
  update public.crisdal_production_tasks set done=p_done where id=p_task and assigned_to=p_actor and done is distinct from p_done;
  if found then
    perform crisdal_access_private.audit(p_actor,'access.task_updated','production_task',p_task,p_request,p_ip,jsonb_build_object('done',p_done));
  end if;
  return true;
end;
$$;

-- Keep the established task write RPC and permit scoped assignees only on an explicit project assignment.
do $$
declare
  definition text := replace(pg_get_functiondef('public.crisdal_ops_write(uuid,uuid,text,jsonb,text)'::regprocedure),E'\r\n',E'\n');
  acceptance text := 'p_action=''quote_accept'' and not public.crisdal_ops_can(p_actor,''finance.write'')';
  target text := $guard$v_user:=nullif(p_payload->>'assignedTo','')::uuid;
  if v_user is not null and not public.crisdal_ops_can(v_user,'projects.read') then raise exception 'OPS_ASSIGNEE'; end if;$guard$;
  changed text := $guard$v_user:=nullif(p_payload->>'assignedTo','')::uuid;
  if v_user is not null and not public.crisdal_ops_can(v_user,'projects.read') and not (
    public.crisdal_ops_can(v_user,'projects.tasks.assigned') and exists(
      select 1 from public.crisdal_production_assignments where project_id=v_project.id and user_id=v_user
    )
  ) then raise exception 'OPS_ASSIGNEE'; end if;$guard$;
begin
  if strpos(definition,replace(target,E'\r\n',E'\n'))=0 or strpos(definition,acceptance)=0 then
    raise exception 'Unexpected operations permission definitions';
  end if;
  definition := replace(definition,acceptance,
    'p_action=''quote_accept'' and (not public.crisdal_ops_can(p_actor,''finance.write'') or not public.crisdal_ops_can(p_actor,''quotes.accept''))');
  execute replace(definition,replace(target,E'\r\n',E'\n'),changed);
end $$;

-- Require explicit authorization for both kinds of report without changing financial arithmetic.
do $$
declare definition text := pg_get_functiondef('public.crisdal_finance_monthly_export(uuid,text,date,text)'::regprocedure);
  original text := 'not public.crisdal_ops_can(p_actor,''finance.read'')';
  replacement text := '(not public.crisdal_ops_can(p_actor,''finance.read'') or not public.crisdal_ops_can(p_actor,''finance.export''))';
begin
  if strpos(definition,original)=0 then raise exception 'Unexpected report authorization'; end if;
  execute replace(definition,original,replacement);
end $$;

revoke all on function public.crisdal_access_project_staff(uuid,uuid,uuid),
 public.crisdal_access_assign_project(uuid,uuid,uuid,uuid,uuid,integer,jsonb,text),
 public.crisdal_access_my_projects(uuid,uuid,uuid,integer),public.crisdal_access_task(uuid,uuid,uuid,boolean,uuid,text)
from public,anon,authenticated;
grant execute on function public.crisdal_access_project_staff(uuid,uuid,uuid),
 public.crisdal_access_assign_project(uuid,uuid,uuid,uuid,uuid,integer,jsonb,text),
 public.crisdal_access_my_projects(uuid,uuid,uuid,integer),public.crisdal_access_task(uuid,uuid,uuid,boolean,uuid,text)
to service_role;

create function public.crisdal_access_portfolio_drafts(p_actor uuid,p_session uuid,p_offset integer) returns jsonb
language sql stable security invoker set search_path='' as $$
  select case when crisdal_access_private.actor_valid(p_actor,p_session,'portfolio.drafts') then jsonb_build_object(
    'rows',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'title',p.title,'slug',p.slug,'categoryId',p.category_id,
      'description',p.description,'serviceType',p.service_type,'updatedAt',p.updated_at) order by p.updated_at desc,p.id)
      from (select * from public.portfolio_projects p where p.created_by=p_actor and p.status='draft'
        order by p.updated_at desc,p.id limit 30 offset greatest(p_offset,0)) p),'[]'::jsonb),
    'categories',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'name',c.name) order by c.sort_order,c.name)
      from public.portfolio_categories c where c.visible),'[]'::jsonb)
  ) end;
$$;

create function public.crisdal_access_save_portfolio_draft(
  p_actor uuid,p_session uuid,p_id uuid,p_expected timestamptz,p_request uuid,p_values jsonb,p_ip text
) returns text language plpgsql security invoker set search_path='' as $$
begin
  if not crisdal_access_private.actor_valid(p_actor,p_session,'portfolio.drafts') then return 'forbidden'; end if;
  if not exists(select 1 from public.portfolio_categories where id=(p_values->>'categoryId')::uuid and visible)
    or length(p_values->>'slug')>120 or length(p_values->>'serviceType') not between 2 and 180 then return 'invalid'; end if;
  if p_expected is null then
    if p_id is distinct from p_request then return 'invalid'; end if;
    insert into public.portfolio_projects(id,slug,title,category_id,description,service_type,created_by,updated_by)
    values(p_id,p_values->>'slug',p_values->>'title',(p_values->>'categoryId')::uuid,p_values->>'description',
      p_values->>'serviceType',p_actor,p_actor) on conflict(id) do nothing;
    if not found then
      return case when exists(select 1 from public.portfolio_projects where id=p_id and created_by=p_actor and status='draft')
        then 'ok' else 'not_found' end;
    end if;
  else
    update public.portfolio_projects set title=p_values->>'title',slug=p_values->>'slug',category_id=(p_values->>'categoryId')::uuid,
      description=p_values->>'description',service_type=p_values->>'serviceType',updated_by=p_actor,updated_at=now()
    where id=p_id and created_by=p_actor and status='draft' and updated_at=p_expected;
    if not found then return 'not_found'; end if;
  end if;
  perform crisdal_access_private.audit(p_actor,'portfolio.scoped_draft_saved','portfolio_project',p_id,p_request,p_ip,'{}');
  return 'ok';
end;
$$;
revoke all on function public.crisdal_access_portfolio_drafts(uuid,uuid,integer),
  public.crisdal_access_save_portfolio_draft(uuid,uuid,uuid,timestamptz,uuid,jsonb,text) from public,anon,authenticated;
grant execute on function public.crisdal_access_portfolio_drafts(uuid,uuid,integer),
  public.crisdal_access_save_portfolio_draft(uuid,uuid,uuid,timestamptz,uuid,jsonb,text) to service_role;

commit;
