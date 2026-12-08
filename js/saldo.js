// DM Pay — Saldo bancário (fonte única: tabela bank_accounts, a mesma de Configurações › Bancos)
// Antes ficava só no navegador (localStorage) e sumia em outro computador/celular.
// Saldo = soma das contas ativas; data de referência = última atualização de alguma conta.
(function () {
  const chaveAntiga = () => 'dmpay-saldo-' + window.DMPAY_COMPANY.id;

  function isoLocal(d) {
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }

  // Converte "1.234,56", "1234,56" ou "1234.56" em número
  function parseValorBR(raw) {
    let s = String(raw ?? '').trim().replace(/[^\d.,-]/g, '');
    if (!s) return NaN;
    if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
    return Number(s);
  }

  async function contas() {
    const { data, error } = await sb.from('bank_accounts')
      .select('id, bank_name, balance, is_primary, updated_at, created_at')
      .eq('company_id', window.DMPAY_COMPANY.id).eq('active', true)
      .order('is_primary', { ascending: false });
    if (error) throw error;
    return data || [];
  }

  // { valor, dataRef ('YYYY-MM-DD' ou null), contas, definido }
  async function get() {
    const cs = await contas();
    if (!cs.length) return { valor: 0, dataRef: null, contas: cs, definido: false };
    const valor = cs.reduce((s, c) => s + Number(c.balance || 0), 0);
    const ult = cs.map(c => c.updated_at || c.created_at).filter(Boolean).sort().pop();
    return { valor, dataRef: ult ? isoLocal(new Date(ult)) : null, contas: cs, definido: true };
  }

  // Abre o modal. Com 0 ou 1 conta edita direto; com várias, manda para Configurações › Bancos.
  async function editar() {
    const cs = await contas();
    if (cs.length > 1) {
      const ok = await DMPAY_UI.confirm({
        title: 'Saldo em várias contas',
        desc: 'Você tem mais de uma conta cadastrada. Atualize o saldo de cada uma em Configurações › Bancos.',
        okLabel: 'Abrir Bancos', cancelLabel: 'Fechar'
      });
      if (ok) location.href = 'configuracoes.html';
      return false;
    }
    const atual = cs[0] ? Number(cs[0].balance || 0) : 0;
    const r = await DMPAY_UI.open({
      title: 'Saldo no banco hoje',
      desc: 'Quanto tem na conta agora. Fica salvo para todos os usuários e aparelhos.',
      fields: [{ key: 'v', label: 'Saldo (R$)', type: 'text', value: atual ? atual.toLocaleString('pt-BR', { minimumFractionDigits: 2 }) : '', placeholder: '0,00' }],
      submitLabel: 'Salvar', cancelLabel: 'Cancelar'
    });
    if (!r) return false;
    const n = parseValorBR(r.v);
    if (!Number.isFinite(n)) { await DMPAY_UI.alert({ title: 'Valor inválido', desc: 'Digite só o número, por exemplo 12.500,00.' }); return false; }
    let error;
    if (cs[0]) {
      ({ error } = await sb.from('bank_accounts').update({ balance: n, updated_at: new Date().toISOString() }).eq('id', cs[0].id));
    } else {
      ({ error } = await sb.from('bank_accounts').insert({
        company_id: window.DMPAY_COMPANY.id, bank_name: 'Conta principal', account_type: 'corrente',
        balance: n, is_primary: true, active: true
      }));
    }
    if (error) { await DMPAY_UI.alert({ title: 'Não foi possível salvar', desc: error.message }); return false; }
    try { localStorage.removeItem(chaveAntiga()); } catch (_) {}
    return true;
  }

  window.DMPAY_SALDO = { get, editar, parseValorBR };
})();
