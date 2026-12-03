begin;

-- This STABLE function assembles every sheet from the caller's single statement snapshot.
create function public.crisdal_finance_monthly_book(p_actor uuid,p_currency text,p_month date)
returns jsonb language plpgsql stable security invoker set search_path=pg_catalog as $$
declare
  movements jsonb;
  vouchers jsonb;
  purchases jsonb;
  accounts jsonb;
  reconciliation jsonb;
begin
  movements:=public.crisdal_finance_monthly_export(p_actor,p_currency,p_month,'movements');
  vouchers:=public.crisdal_finance_monthly_export(p_actor,p_currency,p_month,'vouchers');
  purchases:=public.crisdal_finance_monthly_export(p_actor,p_currency,p_month,'purchases');
  if (movements->>'overflow')::boolean or (vouchers->>'overflow')::boolean or (purchases->>'overflow')::boolean then
    return '{"overflow":true}';
  end if;

  with contracts as (
    select a.id,a.title,a.customer,a.currency,a.total_minor,
      collected.net_minor, a.total_minor-collected.net_minor as pending_minor
    from public.crisdal_finance_accounts a
    cross join lateral (
      select coalesce(sum(case kind when 'receipt' then amount_minor when 'refund' then -amount_minor else 0 end),0) as net_minor
      from public.crisdal_finance_movements m where m.account_id=a.id and m.status='posted' and m.currency=a.currency
    ) collected where a.currency=p_currency
    order by a.id limit 5001
  )
  select case when count(*)>5000 then null else coalesce(jsonb_agg(to_jsonb(contracts) order by id),'[]') end
    into accounts from contracts;

  with positions as (
    select id,account_id,kind,currency,occurred_on,amount_minor,description,status,state
    from public.crisdal_finance_document_positions
    where currency=p_currency and occurred_on>=p_month and occurred_on<p_month+interval '1 month'
    order by occurred_on,id,kind limit 5001
  )
  select case when count(*)>5000 then null else coalesce(jsonb_agg(to_jsonb(positions) order by occurred_on,id,kind),'[]') end
    into reconciliation from positions;
  if accounts is null or reconciliation is null then return '{"overflow":true}'; end if;

  return jsonb_build_object('overflow',false,'movements',movements->'rows','vouchers',vouchers->'rows',
    'purchases',purchases->'rows','accounts',accounts,'reconciliation',reconciliation);
end $$;

revoke all on function public.crisdal_finance_monthly_book(uuid,text,date) from public,anon,authenticated;
grant execute on function public.crisdal_finance_monthly_book(uuid,text,date) to service_role;
commit;
