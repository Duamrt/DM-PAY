-- DM PAY — Migração 023
-- 1. Empresa com teste vencido (status 'trial' e trial_until no passado) ou
--    bloqueada ('suspensa'/'cancelada') perde acesso aos dados no banco
--    (não só na tela). Tabelas de empresa/perfil/assinatura continuam legíveis
--    para a tela "Meu Plano" funcionar.
-- 2. Perfil 'viewer' (só visualização) não pode inserir, alterar nem apagar.
-- Platform admin e service_role (agente local, Edge Functions) não são afetados.
-- 2026-12-03

create or replace function public.dmp_my_access_ok()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((
    select c.status not in ('suspensa', 'cancelada')
       and c.plan is distinct from 'expirado'
       and not (c.status = 'trial' and c.trial_until is not null and c.trial_until < now())
    from public.profiles p
    join public.companies c on c.id = p.company_id
    where p.id = auth.uid()
  ), false);
$$;

create or replace function public.dmp_my_can_write()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.dmp_my_access_ok() and coalesce((
    select p.role <> 'viewer' from public.profiles p where p.id = auth.uid()
  ), false);
$$;

revoke execute on function public.dmp_my_access_ok() from public, anon;
revoke execute on function public.dmp_my_can_write() from public, anon;
grant execute on function public.dmp_my_access_ok() to authenticated;
grant execute on function public.dmp_my_can_write() to authenticated;

do $$
declare
  t text;
  write_tables text[] := array[
    'bank_accounts','cash_closures','cash_withdrawals','closings','customers',
    'daily_card_fees','daily_sales','dre_cmv_real','dre_taxes','expense_categories',
    'fixed_expenses','invoice_items','invoices','operators','payables','receivables',
    'register_sessions','suppliers','whatsapp_settings'
  ];
  read_only_tables text[] := array['audit_log','sync_runs','sync_state'];
begin
  -- Trava de acesso (teste vencido / bloqueio) em todas as tabelas de dados
  foreach t in array write_tables || read_only_tables loop
    if to_regclass('public.' || t) is null then continue; end if;
    execute format('drop policy if exists dmp_access_gate on public.%I', t);
    execute format($p$create policy dmp_access_gate on public.%I as restrictive for all to authenticated
      using ((select public.is_platform_admin()) or (select public.dmp_my_access_ok()))
      with check ((select public.is_platform_admin()) or (select public.dmp_my_access_ok()))$p$, t);
  end loop;

  -- Trava de escrita para 'viewer'
  foreach t in array write_tables loop
    if to_regclass('public.' || t) is null then continue; end if;
    execute format('drop policy if exists dmp_viewer_no_insert on public.%I', t);
    execute format('drop policy if exists dmp_viewer_no_update on public.%I', t);
    execute format('drop policy if exists dmp_viewer_no_delete on public.%I', t);
    execute format($p$create policy dmp_viewer_no_insert on public.%I as restrictive for insert to authenticated
      with check ((select public.is_platform_admin()) or (select public.dmp_my_can_write()))$p$, t);
    execute format($p$create policy dmp_viewer_no_update on public.%I as restrictive for update to authenticated
      using ((select public.is_platform_admin()) or (select public.dmp_my_can_write()))
      with check ((select public.is_platform_admin()) or (select public.dmp_my_can_write()))$p$, t);
    execute format($p$create policy dmp_viewer_no_delete on public.%I as restrictive for delete to authenticated
      using ((select public.is_platform_admin()) or (select public.dmp_my_can_write()))$p$, t);
  end loop;
end $$;

-- 'viewer' também não altera os dados cadastrais da empresa
drop policy if exists dmp_viewer_no_update on public.companies;
create policy dmp_viewer_no_update on public.companies as restrictive for update to authenticated
  using ((select public.is_platform_admin()) or coalesce((select p.role <> 'viewer' from public.profiles p where p.id = auth.uid()), false));
