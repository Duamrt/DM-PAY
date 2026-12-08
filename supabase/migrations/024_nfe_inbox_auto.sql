-- 024 — Entrada automática de NF-e de compra
-- O agente da loja envia o XML completo (guardado pelo iCommerce) para nfe_inbox.
-- dmp_processar_nfe_inbox() lê cada XML e cria fornecedor + nota + contas a pagar,
-- com as mesmas regras da importação manual (js/importar-xml.js):
--   * nota já existente (mesma chave) → ignora
--   * natureza de bonificação/remessa/brinde/doação → só a nota, sem conta a pagar
--   * XML sem <dup> (à vista / boleto separado) → 1 conta com o total, vencendo na data da nota (decisão Duam 08/12/2026)
--   * com <dup> → uma conta a pagar por parcela, status open
-- Cada nota é processada isoladamente: um XML ruim não trava os outros.

create table if not exists public.nfe_inbox (
  company_id   uuid not null references public.companies(id) on delete cascade,
  nfe_key      text not null,
  xml          text not null,
  source       text not null default 'agent',
  received_at  timestamptz not null default now(),
  processed_at timestamptz,
  result       text,
  primary key (company_id, nfe_key)
);
alter table public.nfe_inbox enable row level security;
-- Sem policies: só o servidor (service_role) lê/escreve. Usuário do app não acessa.
revoke all on public.nfe_inbox from anon, authenticated;

create or replace function public.dmp_processar_nfe(p_company uuid, p_xml text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  ns   text[] := array[array['n','http://www.portalfiscal.inf.br/nfe']];
  x    xml;
  inf  xml;
  v_key text; v_num text; v_serie text; v_emi date; v_nat text;
  v_vnf numeric; v_vprod numeric; v_vfrete numeric; v_vdesc numeric;
  v_cnpj text; v_cpf text; v_nome text; v_fant text; v_mun text; v_uf text; v_fone text;
  v_sup uuid; v_inv uuid; v_ndup int; v_parcelas jsonb; d xml;
  t text;
begin
  x := xmlparse(document p_xml);
  inf := (xpath('//n:infNFe', x, ns))[1];
  if inf is null then return 'erro: sem infNFe'; end if;

  v_key := regexp_replace(coalesce((xpath('/n:infNFe/@Id', inf, ns))[1]::text, ''), '^NFe', '');
  if length(v_key) <> 44 then return 'erro: chave invalida'; end if;

  if exists (select 1 from invoices where company_id = p_company and nfe_key = v_key) then
    return 'ja_existe';
  end if;

  v_num   := (xpath('/n:infNFe/n:ide/n:nNF/text()', inf, ns))[1]::text;
  v_serie := coalesce((xpath('/n:infNFe/n:ide/n:serie/text()', inf, ns))[1]::text, '1');
  t       := coalesce((xpath('/n:infNFe/n:ide/n:dhEmi/text()', inf, ns))[1]::text,
                      (xpath('/n:infNFe/n:ide/n:dEmi/text()', inf, ns))[1]::text);
  v_emi   := left(t, 10)::date;
  v_nat   := coalesce((xpath('/n:infNFe/n:ide/n:natOp/text()', inf, ns))[1]::text, 'Compra para revenda');
  v_vnf   := coalesce(((xpath('/n:infNFe/n:total/n:ICMSTot/n:vNF/text()', inf, ns))[1]::text)::numeric, 0);
  v_vprod := coalesce(((xpath('/n:infNFe/n:total/n:ICMSTot/n:vProd/text()', inf, ns))[1]::text)::numeric, 0);
  v_vfrete:= coalesce(((xpath('/n:infNFe/n:total/n:ICMSTot/n:vFrete/text()', inf, ns))[1]::text)::numeric, 0);
  v_vdesc := coalesce(((xpath('/n:infNFe/n:total/n:ICMSTot/n:vDesc/text()', inf, ns))[1]::text)::numeric, 0);

  v_cnpj := (xpath('/n:infNFe/n:emit/n:CNPJ/text()', inf, ns))[1]::text;
  v_cpf  := (xpath('/n:infNFe/n:emit/n:CPF/text()', inf, ns))[1]::text;
  v_nome := (xpath('/n:infNFe/n:emit/n:xNome/text()', inf, ns))[1]::text;
  v_fant := (xpath('/n:infNFe/n:emit/n:xFant/text()', inf, ns))[1]::text;
  v_mun  := (xpath('/n:infNFe/n:emit/n:enderEmit/n:xMun/text()', inf, ns))[1]::text;
  v_uf   := (xpath('/n:infNFe/n:emit/n:enderEmit/n:UF/text()', inf, ns))[1]::text;
  v_fone := (xpath('/n:infNFe/n:emit/n:enderEmit/n:fone/text()', inf, ns))[1]::text;
  -- xpath devolve texto com entidades XML (&amp;) — desfaz as comuns
  v_nome := replace(replace(replace(replace(replace(v_nome,'&amp;','&'),'&lt;','<'),'&gt;','>'),'&quot;','"'),'&apos;','''');
  v_fant := replace(replace(replace(replace(replace(v_fant,'&amp;','&'),'&lt;','<'),'&gt;','>'),'&quot;','"'),'&apos;','''');
  v_nat  := replace(replace(v_nat,'&amp;','&'),'&apos;','''');
  if v_cnpj is null and v_cpf is null then return 'erro: emitente sem CNPJ/CPF'; end if;

  -- Fornecedor
  if v_cnpj is not null then
    insert into suppliers (company_id, cnpj, tipo_pessoa, legal_name, trade_name, city, state, phone)
    values (p_company, v_cnpj, 'PJ', v_nome, v_fant, v_mun, v_uf, v_fone)
    on conflict (company_id, cnpj) do update set legal_name = coalesce(suppliers.legal_name, excluded.legal_name)
    returning id into v_sup;
  else
    select id into v_sup from suppliers
     where company_id = p_company and tipo_pessoa = 'PF' and legal_name = v_nome limit 1;
    if v_sup is null then
      insert into suppliers (company_id, cnpj, tipo_pessoa, legal_name, trade_name, city, state, phone, observacao)
      values (p_company, null, 'PF', v_nome, v_fant, v_mun, v_uf, v_fone, 'Importado via NF-e (CPF)')
      returning id into v_sup;
    end if;
  end if;

  -- Parcelas
  select coalesce(jsonb_agg(jsonb_build_object(
           'nDup',  (xpath('/n:dup/n:nDup/text()',  dd, ns))[1]::text,
           'dVenc', (xpath('/n:dup/n:dVenc/text()', dd, ns))[1]::text,
           'vDup',  ((xpath('/n:dup/n:vDup/text()', dd, ns))[1]::text)::numeric)), '[]'::jsonb)
    into v_parcelas
    from unnest(xpath('/n:infNFe/n:cobr/n:dup', inf, ns)) as dd;
  v_ndup := jsonb_array_length(v_parcelas);

  insert into invoices (company_id, supplier_id, nf_number, series, issue_date, nature, total,
                        total_products, total_discount, total_freight, nfe_key, xml_raw, status)
  values (p_company, v_sup, v_num, v_serie, v_emi, v_nat, v_vnf, v_vprod, v_vdesc, v_vfrete, v_key,
          jsonb_build_object('nfeKey', v_key, 'number', v_num, 'series', v_serie, 'issue_date', v_emi,
                             'nature', v_nat, 'total_value', v_vnf, 'parcelas', v_parcelas,
                             'fornecedor', jsonb_build_object('cnpj', v_cnpj, 'cpf', v_cpf, 'legal_name', v_nome),
                             'origem', 'agente'),
          case when v_ndup > 0 then 'linked' else 'awaiting_boleto' end)
  returning id into v_inv;

  if upper(v_nat) ~ '(BONIF|REM|BRINDE|DOACAO|DOAÇÃO)' then
    return 'ok_sem_cp';
  end if;
  if v_ndup = 0 then
    -- Sem parcelas no XML: 1 conta com o total, vencendo na data da nota (decisão Duam 08/12/2026)
    update invoices set status = 'linked' where id = v_inv;
    insert into payables (company_id, invoice_id, supplier_id, description, amount, due_date, tipo_lancamento, status)
    values (p_company, v_inv, v_sup,
            trim('NF ' || coalesce(v_num,'') || ' ' || coalesce(v_nome,'') || ' · sem vencimento na nota'),
            v_vnf, v_emi, 'compra', 'open');
    return 'ok_sem_parcelas_data_nota';
  end if;

  insert into payables (company_id, invoice_id, supplier_id, description, amount, due_date,
                        tipo_lancamento, status)
  select p_company, v_inv, v_sup,
         trim('NF ' || coalesce(v_num,'') || ' ' || coalesce(v_nome,'') ||
              case when v_ndup > 1 then ' · parc ' || coalesce(p->>'nDup','') else '' end),
         (p->>'vDup')::numeric, (p->>'dVenc')::date, 'compra', 'open'
    from jsonb_array_elements(v_parcelas) p;

  return 'ok_' || v_ndup || '_parcelas';
end;
$$;

create or replace function public.dmp_processar_nfe_inbox(p_limit int default 500)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  r record; res text; n int := 0; resumo jsonb := '{}'::jsonb;
begin
  for r in select company_id, nfe_key, xml from nfe_inbox
            where processed_at is null order by received_at limit p_limit loop
    begin
      res := dmp_processar_nfe(r.company_id, r.xml);
    exception when others then
      res := 'erro: ' || left(sqlerrm, 200);
    end;
    update nfe_inbox set processed_at = now(), result = res
     where company_id = r.company_id and nfe_key = r.nfe_key;
    n := n + 1;
    resumo := jsonb_set(resumo, array[split_part(res, ':', 1)],
                        to_jsonb(coalesce((resumo->>split_part(res, ':', 1))::int, 0) + 1));
  end loop;
  return jsonb_build_object('processadas', n, 'resultado', resumo);
end;
$$;

revoke all on function public.dmp_processar_nfe(uuid, text) from public, anon, authenticated;
revoke all on function public.dmp_processar_nfe_inbox(int) from public, anon, authenticated;
grant execute on function public.dmp_processar_nfe_inbox(int) to service_role;
grant execute on function public.dmp_processar_nfe(uuid, text) to service_role;
