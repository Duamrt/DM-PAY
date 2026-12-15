-- DM Pay 026. A origem faz parte da chave de daily_sales. Um upsert do
-- DmSync sozinho não substitui as linhas manuais, inclusive de outras formas.
begin;

-- Somente a restrição original da 001 precisa ser ampliada. Não substituir
-- uma lista específica de outra instalação nem alterar origens históricas.
do $$
declare
  regra text;
begin
  select pg_get_expr(conbin, conrelid) into regra from pg_constraint
    where conrelid = 'public.daily_sales'::regclass and conname = 'daily_sales_source_check';
  if regra = $legacy$(source = ANY (ARRAY['pdf_icommerce'::text, 'manual'::text, 'sql_direct'::text]))$legacy$ then
    alter table public.daily_sales drop constraint daily_sales_source_check;
    alter table public.daily_sales add constraint daily_sales_source_check
      check (source in ('pdf_icommerce','manual','sql_direct','icommerce'));
  elsif regra is not null and position('''icommerce''' in regra) = 0 then
    raise exception 'Conferir origens de daily_sales antes de habilitar vendas manuais';
  end if;
end $$;

-- Não corrigir o histórico automaticamente. Exigir conferência se já houver
-- sobreposição. A restrição também impede que uma aba antiga grave por fora
-- do fluxo seguro ou se apresente como o importador.
lock table public.daily_sales in share row exclusive mode;
do $$
begin
  if exists (select 1 from public.daily_sales where source in ('manual','icommerce')
             group by company_id, sale_date having count(distinct source) > 1) then
    raise exception 'Há vendas manuais e importadas no mesmo dia. Conferir antes de ativar.';
  end if;
end $$;
revoke insert, update, delete on public.daily_sales from public, anon, authenticated;

-- A digitação e a importação disputam a mesma trava por loja e dia. Ela é
-- liberada no fim da transação. Não depende do fuso nem do formato da data.
create or replace function public.dmp_lock_sales_day(p_company_id uuid, p_day date)
returns void language sql volatile set search_path = '' as $$
  select pg_advisory_xact_lock(hashtext(p_company_id::text), p_day - date '2000-01-01');
$$;
revoke all on function public.dmp_lock_sales_day(uuid,date) from public, anon, authenticated;

-- A data máxima vem do mesmo relógio para a tela e para a gravação.
-- O dia em curso ainda pode receber vendas do iCommerce.
create or replace function public.dmp_manual_sales_until()
returns date language sql stable set search_path = '' as $$
  select (now() at time zone 'America/Sao_Paulo')::date - 1;
$$;
revoke all on function public.dmp_manual_sales_until() from public, anon, authenticated;

create or replace function public.dmp_guard_sales_day()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  closed_sale uuid;
begin
  perform public.dmp_lock_sales_day(new.company_id, new.sale_date);
  if new.source = 'manual' then
    if new.sale_date > public.dmp_manual_sales_until() then
      raise exception 'Data inválida';
    end if;
    if exists (select 1 from public.daily_sales where company_id = new.company_id
               and sale_date = new.sale_date and source = 'icommerce') then
      raise exception 'Dia já importado' using errcode = '23505';
    end if;
    return new;
  end if;

  -- Um lote do agente pode atravessar a virada do mês. Preservar o dia
  -- manual já fechado sem barrar os demais dias nem registrar uma troca.
  select s.id into closed_sale from public.daily_sales s
    join public.closings c on c.company_id = s.company_id
      and c.year = extract(year from s.sale_date) and c.month = extract(month from s.sale_date)
    where s.company_id = new.company_id and s.sale_date = new.sale_date and s.source = 'manual'
    order by s.id limit 1;
  if closed_sale is not null then
    if not exists (select 1 from public.audit_log where company_id = new.company_id
                   and entity = 'daily_sale_closed' and entity_id = closed_sale and user_id is null) then
      insert into public.audit_log(company_id, entity, entity_id, action, after)
        values (new.company_id, 'daily_sale_closed', closed_sale, 'import',
          jsonb_build_object('sale_date', new.sale_date, 'source', new.source, 'status', 'ignored_closed'));
    end if;
    return null;
  end if;
  return new;
end $$;
revoke all on function public.dmp_guard_sales_day() from public, anon, authenticated;
create trigger dmp_guard_sales_day
before insert or update on public.daily_sales for each row
when (new.source in ('manual','icommerce')) execute function public.dmp_guard_sales_day();

create or replace function public.dmp_replace_manual_sales()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  previous_rows jsonb;
begin
  -- AFTER INSERT/UPDATE inclui ON CONFLICT DO UPDATE, mas não DO NOTHING.
  -- O primeiro método importado guarda o dia manual inteiro. Os demais e os
  -- reenvios não geram outro aviso. Qualquer erro desfaz a operação inteira.
  with removed as (
    delete from public.daily_sales where company_id = new.company_id
      and sale_date = new.sale_date and source = 'manual' returning *
  )
  select jsonb_agg(to_jsonb(r) order by payment_method) into previous_rows from removed r;
  if previous_rows is null then return null; end if;
  insert into public.audit_log(company_id, entity, entity_id, action, before, after)
    values (new.company_id, 'daily_sale_replacement', new.id, 'import', previous_rows,
            jsonb_build_object('sale_date', new.sale_date, 'source', new.source));
  return null;
end $$;
revoke all on function public.dmp_replace_manual_sales() from public, anon, authenticated;

create trigger dmp_replace_manual_sales
after insert or update on public.daily_sales for each row
when (new.source = 'icommerce') execute function public.dmp_replace_manual_sales();

create or replace function public.dmp_sales_protected()
returns boolean language sql stable set search_path = '' as $$
  select count(*) = 2 and not has_table_privilege('authenticated','public.daily_sales','INSERT, UPDATE')
  from pg_trigger
  where tgrelid = 'public.daily_sales'::regclass and tgenabled in ('O','A')
    and ((tgname = 'dmp_guard_sales_day' and tgtype = 23 -- BEFORE ROW, INSERT + UPDATE
          and tgfoid = 'public.dmp_guard_sales_day()'::regprocedure)
      or (tgname = 'dmp_replace_manual_sales' and tgtype = 21 -- AFTER ROW, INSERT + UPDATE
          and tgfoid = 'public.dmp_replace_manual_sales()'::regprocedure));
$$;
revoke all on function public.dmp_sales_protected() from public, anon, authenticated;

create or replace function public.dmp_save_manual_sales(p_company_id uuid, p_day date, p_cents jsonb)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
begin
  if actor is null or p_company_id is null or p_company_id is distinct from public.get_my_company_id()
     or public.dmp_my_can_write() is not true
     or not exists (select 1 from public.profiles where id = actor and company_id = p_company_id
                    and role in ('dono','admin','financeiro')) then
    raise exception 'Acesso não permitido' using errcode = '42501';
  end if;
  if p_day is null or not isfinite(p_day) or p_day < date '0001-01-01'
     or p_day > public.dmp_manual_sales_until() then
    raise exception 'Data inválida';
  end if;

  -- A conferência da tela é só orientação. Revalidar a proteção e os
  -- impedimentos sob a trava, sem confiar na origem nem no total do navegador.
  lock table public.daily_sales in row exclusive mode;
  if not public.dmp_sales_protected() then raise exception 'Proteção indisponível'; end if;
  perform public.dmp_lock_sales_day(p_company_id, p_day);
  if public.dmp_is_closed(extract(year from p_day)::int, extract(month from p_day)::int) is not false then
    raise exception 'Mês fechado';
  end if;
  if exists (select 1 from public.daily_sales where company_id = p_company_id and sale_date = p_day)
     or exists (select 1 from public.register_sessions where company_id = p_company_id and session_date = p_day) then
    raise exception 'Dia preenchido' using errcode = '23505';
  end if;

  if jsonb_typeof(p_cents) is distinct from 'object' or exists (
    select 1 from jsonb_each(p_cents)
    where key not in ('dinheiro','troco','pix','credito','debito','a_prazo')
       or jsonb_typeof(value) <> 'number' or value::text !~ '^-?[0-9]{1,14}$'
       or (case when key = 'troco' then value::numeric > 0 else value::numeric < 0 end)
  ) or coalesce((p_cents->>'dinheiro')::numeric,0) + coalesce((p_cents->>'troco')::numeric,0) < 0
    or coalesce((select sum(value::numeric) from jsonb_each(p_cents)),0) <= 0 then
    raise exception 'Valores inválidos';
  end if;

  with added as (
    insert into public.daily_sales(company_id, sale_date, payment_method, amount, source)
      select p_company_id, p_day, key, value::numeric / 100, 'manual'
      from jsonb_each(p_cents) where value::numeric <> 0 returning *
  )
  insert into public.audit_log(company_id, user_id, entity, entity_id, action, after)
    select p_company_id, actor, 'daily_sale', a.id, 'create', to_jsonb(a) from added a;
  return true;
end $$;
revoke all on function public.dmp_save_manual_sales(uuid,date,jsonb) from public, anon;
grant execute on function public.dmp_save_manual_sales(uuid,date,jsonb) to authenticated;

-- Para o aviso, enviar apenas datas, sem valores ou dados de quem digitou.
create or replace function public.dmp_sales_guard(p_company_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  profile_role text;
  protected boolean;
  allowed boolean;
  days jsonb;
  closed_days jsonb;
begin
  if p_company_id is null or p_company_id is distinct from public.get_my_company_id()
     or public.dmp_my_access_ok() is not true then
    raise exception 'Acesso não permitido' using errcode = '42501';
  end if;
  select role into profile_role from public.profiles where id = auth.uid() and company_id = p_company_id;
  if profile_role = 'dono' then
    select jsonb_agg(distinct (a.after->>'sale_date') order by (a.after->>'sale_date') desc)
      into days from public.audit_log a
      where company_id = p_company_id and entity = 'daily_sale_replacement'
        and action = 'import' and user_id is null and a.after->>'source' = 'icommerce'
        and created_at >= now() - interval '30 days';
    -- Enquanto o dia continuar manual, manter a pendência visível ao dono.
    select jsonb_agg(distinct s.sale_date order by s.sale_date desc) into closed_days
      from public.audit_log a join public.daily_sales s on s.id = a.entity_id and s.company_id = a.company_id
      where a.company_id = p_company_id and a.entity = 'daily_sale_closed' and a.user_id is null
        and a.after->>'status' = 'ignored_closed' and s.source = 'manual';
  end if;
  protected := public.dmp_sales_protected();
  allowed := public.dmp_my_can_write() and profile_role in ('dono','admin','financeiro');
  return jsonb_build_object(
    'company_id', p_company_id, 'active', protected, 'can_write', allowed,
    'manual_until', case when protected and allowed then public.dmp_manual_sales_until() end,
    'days', coalesce(days,'[]'::jsonb), 'closed_days', coalesce(closed_days,'[]'::jsonb));
end $$;
revoke all on function public.dmp_sales_guard(uuid) from public, anon;
grant execute on function public.dmp_sales_guard(uuid) to authenticated;

commit;
