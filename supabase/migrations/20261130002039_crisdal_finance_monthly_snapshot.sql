begin;

alter table public.crisdal_finance_movements
  add column expense_category text check(expense_category is null or
    (kind='expense' and expense_category in
      ('mobility','meals','crew','editing','equipment','rental','software','advertising','services','fees','maintenance','other')));

-- The existing ledger owns the retry key, row lock and audit. Metadata commits with it.
create function public.crisdal_finance_write_expense(p_actor uuid, p_request uuid, p_payload jsonb, p_ip_hash text)
returns uuid language plpgsql security invoker set search_path=pg_catalog as $$
declare
  movement uuid;
  category text := p_payload->>'expenseCategory';
begin
  if not public.crisdal_ops_can(p_actor,'finance.write') then raise exception 'FINANCE_FORBIDDEN'; end if;
  if p_payload->>'kind' is distinct from 'expense' or category is null or not (case p_payload->>'expenseClass'
    when 'direct' then category in ('mobility','meals','crew','editing','equipment','rental','other')
    when 'fixed' then category in ('software','services','rental','maintenance','other')
    when 'other' then category in ('advertising','fees','services','other')
    else false end) then raise exception 'FINANCE_EXPENSE_CATEGORY'; end if;
  movement := public.crisdal_finance_write(p_actor,p_request,'movement',p_payload,p_ip_hash);
  update public.crisdal_finance_movements set expense_category=category
    where id=movement and kind='expense' and expense_category is null;
  return movement;
end $$;

revoke all on function public.crisdal_finance_write_expense(uuid,uuid,jsonb,text) from public,anon,authenticated;
grant execute on function public.crisdal_finance_write_expense(uuid,uuid,jsonb,text) to service_role;

create function public.crisdal_finance_monthly_export(p_actor uuid, p_currency text, p_month date, p_kind text)
returns jsonb language plpgsql stable security invoker set search_path=pg_catalog as $$
declare
  result jsonb;
  end_exclusive date;
begin
  if not public.crisdal_ops_can(p_actor,'finance.read') then raise exception 'FINANCE_FORBIDDEN'; end if;
  if p_currency is null or p_currency not in ('PEN','USD') or p_month is null or extract(day from p_month)<>1
     or p_month < date '2000-01-01' or p_month > date '2099-12-01'
     or p_kind is null or p_kind not in ('movements','vouchers') then raise exception 'FINANCE_FILTER'; end if;
  end_exclusive := (p_month + interval '1 month')::date;
  if p_kind='vouchers' then
    select jsonb_build_object('overflow',count(*)>5000,'rows',
        case when count(*)>5000 then null else coalesce(jsonb_agg(to_jsonb(v) order by v.issued_on desc,v.id),'[]') end)
      into result
    from (
      select id,account_id,receipt_id,issuer_ruc,series,number,issued_on,currency,total_minor,customer,
        document_type,document_number,description,status,correction_reason,source_kind,items,igv_minor,discount_minor
      from public.crisdal_finance_vouchers
      where currency=p_currency and issued_on>=p_month and issued_on<end_exclusive
      order by issued_on desc,id limit 5001
    ) v;
  else
    select jsonb_build_object('overflow',count(*)>5000,'rows',
        case when count(*)>5000 then null else coalesce(jsonb_agg(to_jsonb(m) order by m.occurred_on desc,m.id),'[]') end)
      into result
    from (
      select id,account_id,kind,currency,amount_minor,occurred_on,method,expense_class,expense_category,description,reference,status,void_reason
      from public.crisdal_finance_movements
      where currency=p_currency and occurred_on>=p_month and occurred_on<end_exclusive
      order by occurred_on desc,id limit 5001
    ) m;
  end if;
  return result;
end $$;

revoke all on function public.crisdal_finance_monthly_export(uuid,text,date,text) from public,anon,authenticated;
grant execute on function public.crisdal_finance_monthly_export(uuid,text,date,text) to service_role;

commit;
