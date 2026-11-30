-- Minimal Supabase-compatible roles and tables for isolated PostgreSQL tests only.
\set ON_ERROR_STOP on
do $$
begin
  if not exists(select 1 from pg_roles where rolname='anon') then create role anon nologin; end if;
  if not exists(select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
  if not exists(select 1 from pg_roles where rolname='service_role') then create role service_role nologin bypassrls; end if;
end $$;
-- Exercise hosted default grants rather than rely on their absence in plain PostgreSQL.
alter default privileges in schema public grant all on tables to service_role;

create schema auth;
create table auth.users(id uuid primary key);
create schema storage;
create table storage.buckets (
  id text primary key,
  name text not null,
  public boolean not null default false,
  file_size_limit bigint,
  allowed_mime_types text[]
);
