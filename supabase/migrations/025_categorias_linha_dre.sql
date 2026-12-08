-- 025 — Categorias: linha do DRE escolhida pelo usuário + juntar categorias
-- dre_linha null = automático pelo nome (regras em js/dre-linhas.js)
alter table public.expense_categories add column if not exists dre_linha text;
alter table public.expense_categories drop constraint if exists expense_categories_dre_linha_chk;
alter table public.expense_categories add constraint expense_categories_dre_linha_chk
  check (dre_linha is null or dre_linha in ('dae','folha','maq','prolabore','contador','aluguel','internet','outras','tarifas','juros','antecip'));

-- Junta p_de dentro de p_para (move lançamentos e despesas fixas, remove p_de). SECURITY INVOKER: RLS do usuário vale.
create or replace function public.dmp_mesclar_categoria(p_de uuid, p_para uuid)
returns jsonb language plpgsql security invoker set search_path = public as $$
declare c_de uuid; c_para uuid; n_pag int; n_fix int;
begin
  if p_de = p_para then raise exception 'Escolha uma categoria diferente'; end if;
  select company_id into c_de from expense_categories where id = p_de;
  select company_id into c_para from expense_categories where id = p_para;
  if c_de is null or c_para is null then raise exception 'Categoria não encontrada'; end if;
  if c_de <> c_para then raise exception 'Categorias de empresas diferentes'; end if;
  update payables set category_id = p_para where category_id = p_de;
  get diagnostics n_pag = row_count;
  update fixed_expenses set category_id = p_para where category_id = p_de;
  get diagnostics n_fix = row_count;
  delete from expense_categories where id = p_de;
  if not found then raise exception 'Sem permissão para remover a categoria'; end if;
  return jsonb_build_object('lancamentos', n_pag, 'fixas', n_fix);
end $$;
revoke all on function public.dmp_mesclar_categoria(uuid, uuid) from public, anon;
grant execute on function public.dmp_mesclar_categoria(uuid, uuid) to authenticated;
