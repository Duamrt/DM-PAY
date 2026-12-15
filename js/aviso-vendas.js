// Um único aviso para a loja em uso. As datas ficam só nesta página.
(() => {
  let pedido = 0, dias = [], lojaAtual, diaCaixa;
  let bloqueado;

  function limiteConfirmado(data, loja) {
    // Uma resposta antiga sem a loja e o limite da gravação não libera o botão.
    if (data.active !== true || data.can_write !== true || data.company_id !== loja) return null;
    const limite = data.manual_until;
    if (typeof limite !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(limite)) return null;
    const hoje = new Intl.DateTimeFormat('pt-BR', { timeZone:'America/Sao_Paulo' })
      .format(new Date()).split('/').reverse().join('-');
    if (limite >= hoje || new Date(limite).toISOString().slice(0,10) !== limite) return null;
    return limite;
  }

  function mostrarDia(dia) {
    diaCaixa = dia;
    const aviso = document.getElementById('avisoCaixaDia');
    if (!aviso) return;
    aviso.hidden = !dias.includes(dia);
  }

  function mostrarAviso(datas, fechados = []) {
    dias = datas;
    const aviso = document.getElementById('avisoVendas');
    if (aviso) {
      const datasBR = lista => lista.map(d => d.split('-').reverse().join('/')).join(', ');
      const oQue = dias.length === 1 ? 'o lançamento manual' : 'os lançamentos manuais';
      const mensagens = [];
      if (fechados.length) mensagens.push('O mês já estava fechado. O DM Pay manteve os valores manuais de ' +
        datasBR(fechados) + '. Confira o fechamento.');
      if (dias.length) mensagens.push('O iCommerce substituiu ' + oQue + ' de ' +
        datasBR(dias) + '. Só as vendas importadas entram no total.');
      aviso.textContent = mensagens.join(' ');
      aviso.hidden = !mensagens.length;
    }
    mostrarDia(diaCaixa);
  }

  async function conferir() {
    const loja = window.DMPAY_COMPANY?.id;
    const perfil = window.DMPAY_PROFILE?.role;
    const atual = ++pedido;
    const botao = document.getElementById('digitarVendas');
    const motivo = document.getElementById('digitarVendasMotivo');
    if (botao) botao.disabled = true;
    if (motivo) {
      bloqueado ??= motivo.textContent;
      motivo.textContent = bloqueado;
    }
    if (lojaAtual !== loja || perfil !== 'dono' || window.DMPAY_VIEW_AS) mostrarAviso([]);
    lojaAtual = loja;
    if (!loja || window.DMPAY_VIEW_AS || !['dono','admin','financeiro'].includes(perfil)) {
      if (motivo) motivo.textContent = 'Seu acesso não permite lançar vendas.';
      return false;
    }
    if (!botao && perfil !== 'dono') return false;
    try {
      const { data, error } = await sb.rpc('dmp_sales_guard', { p_company_id:loja });
      if (error || atual !== pedido || loja !== window.DMPAY_COMPANY?.id ||
          perfil !== window.DMPAY_PROFILE?.role || window.DMPAY_VIEW_AS || !Array.isArray(data?.days)) return false;
      if (perfil === 'dono') {
        const valida = d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d);
        mostrarAviso(data.days.filter(valida), (data.closed_days || []).filter(valida));
      }
      if (!botao) return false;
      const limite = limiteConfirmado(data, loja);
      if (!limite) return false;
      if (motivo) motivo.textContent = 'Informe os totais de um dia anterior sem vendas registradas.';
      botao.disabled = false;
      return limite;
    } catch {
      // Falha de conexão ou versão anterior da base. Nunca liberar por padrão.
      return false;
    }
  }

  window.DMPAY_VENDAS_MANUAIS = { conferir, mostrarDia };
})();
