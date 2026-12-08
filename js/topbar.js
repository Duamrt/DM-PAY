// DM Pay — barra do topo padrão (tema claro/escuro, ajuda, usuário) em todas as telas
// - ícone do tema troca sozinho (sol no escuro, lua no claro)
// - botão de ajuda mostra o que a tela faz
(function () {
  if (!document.getElementById('dmp-topbar-css')) {
    const s = document.createElement('style');
    s.id = 'dmp-topbar-css';
    s.textContent = `
      .theme-icon-dark{display:none}
      [data-theme="dark"] .theme-icon-dark{display:inline-block}
      [data-theme="dark"] .theme-icon-light{display:none}
      .topbar-actions .icon-btn{min-width:32px;min-height:32px}
    `;
    document.head.appendChild(s);
  }

  const AJUDA = {
    'dashboard':        ['Dashboard', 'Resumo do dia: saldo, quanto vendeu ontem, o que vence nos próximos 7 dias e o saldo projetado. Os cartões abaixo avisam boletos atrasados e quanto os clientes devem. Clique em qualquer cartão para ver o detalhe.'],
    'alertas':          ['Cobrança', 'Clientes com contas vencidas e não pagas. Clique em "Clientes inadimplentes" para ordenar por quem cobrar primeiro (atraso mais recente no topo). Clique num cliente para ver os boletos e anotar a cobrança.'],
    'contas-a-pagar':   ['Contas a pagar', 'Tudo que a empresa precisa pagar: boletos de fornecedor (das notas de compra) e despesas. Marque como pago quando pagar. Atrasados aparecem em vermelho.'],
    'contas-a-receber': ['Contas a receber', 'O que os clientes devem (fiado e boletos). Filtre por vencidas, de hoje ou em aberto e marque como recebido quando o cliente pagar.'],
    'calendario':       ['Calendário', 'Os vencimentos do mês num calendário: o que entra e o que sai em cada dia.'],
    'fluxo-caixa':      ['Fluxo de caixa', 'Mostra dia a dia o dinheiro que entra (vendas e recebimentos) e o que sai (contas pagas e a pagar), partindo do saldo do banco.'],
    'dre':              ['DRE', 'O resultado do mês: quanto vendeu, impostos, custo das mercadorias, despesas e o lucro. Clique numa linha para ver os lançamentos que a compõem.'],
    'evolucao-anual':   ['Evolução anual', 'Compara mês a mês vendas, despesas e lucro do ano.'],
    'importar-xml':     ['NF-e', 'Envie o XML de uma nota de compra: o sistema cria o fornecedor, a nota e as contas a pagar. As notas lançadas no sistema da loja já entram sozinhas.'],
    'historico-nfe':    ['Histórico NF-e', 'Todas as notas de compra que entraram, com fornecedor, valor e parcelas.'],
    'vendas':           ['Vendas diárias', 'As vendas de cada dia por forma de pagamento, vindas do sistema da loja, com sangrias e fiado.'],
    'despesas':         ['Despesas', 'Despesas fixas do mês (aluguel, folha, contador...). O sistema gera as contas a pagar delas.'],
    'fornecedores':     ['Fornecedores', 'Fornecedores cadastrados e quanto se comprou de cada um.'],
    'categorias':       ['Categorias', 'Organizam as despesas e definem em que linha do DRE cada uma aparece. À direita, classifique as despesas sem categoria — parecidas são classificadas de uma vez.'],
    'equipe':           ['Equipe', 'Quem tem acesso ao DM Pay e o que cada pessoa pode fazer.'],
    'configuracoes':    ['Configurações', 'Dados da empresa, bancos, integrações e preferências.'],
    'insights':         ['Diagnóstico', 'Saúde do negócio: inadimplência, faixas de atraso, maiores devedores e alertas.'],
    'meu-plano':        ['Meu plano', 'Seu plano DM Pay, situação e pagamento.'],
    'admin':            ['Torre de Comando', 'Painel da equipe DM Pay com todas as empresas clientes.'],
  };

  function pagina() {
    const p = location.pathname.split('/').pop().replace(/\.html$/, '') || 'dashboard';
    return AJUDA[p] ? p : null;
  }

  async function mostrarAjuda() {
    const p = pagina();
    const [titulo, texto] = p ? AJUDA[p] : ['Ajuda', 'Use o menu à esquerda para navegar entre as telas.'];
    const desc = texto + ' Dúvidas? Fale com a equipe DM Pay.';
    if (window.DMPAY_UI && DMPAY_UI.alert) await DMPAY_UI.alert({ title: 'Ajuda · ' + titulo, desc, okLabel: 'Entendi' });
    else alert(titulo + '\n\n' + desc);
  }

  function ligar() {
    document.querySelectorAll('.dmp-help-btn').forEach(b => { b.addEventListener('click', mostrarAjuda); });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ligar); else ligar();
})();
