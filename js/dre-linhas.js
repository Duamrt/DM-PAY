// DM Pay — Linhas do DRE para despesas (fonte única: usada pelo DRE e pela tela de Categorias)
// Categoria com dre_linha definida vai direto pra essa linha; sem, cai pela regra do nome.
(function () {
  const LINHAS = [
    ['folha',     'Folha operacional',                    'Despesas com vendas'],
    ['maq',       'Maquininhas (mensalidade/aluguel)',    'Despesas com vendas'],
    ['prolabore', 'Pró-labore sócios',                    'Despesas administrativas'],
    ['contador',  'Contador + software',                  'Despesas administrativas'],
    ['aluguel',   'Aluguel + Energia + Água',             'Despesas gerais'],
    ['internet',  'Internet + Segurança + Limpeza',       'Despesas gerais'],
    ['outras',    'Outras despesas operacionais',         'Outras despesas'],
    ['tarifas',   'Tarifas bancárias',                    'Despesas financeiras'],
    ['juros',     'Juros de mora em boletos atrasados',   'Despesas financeiras'],
    ['antecip',   'Antecipação de recebíveis',            'Despesas financeiras'],
    ['dae',       'Impostos estaduais pagos (DAE)',       'Deduções da receita'],
  ];
  // Ordem importa: a primeira regra que bater vence.
  const REGRAS = [
    ['dae',       ['impostos estaduais','dae ']],
    ['prolabore', ['pro-labore','pró-labore','prolabore','retirada de sócio','retirada de socio']],
    ['folha',     ['folha','salário','salario','funcionário','funcionario','trabalhista','holerite','inss','fgts','encargo','unimed','plano de saúde','plano de saude']],
    ['maq',       ['maquininha','cielo','stone','getnet','mensalidade maquina','aluguel maquina']],
    ['contador',  ['contador','contabilidade','software','sistema','administrativa','c-tribut']],
    ['aluguel',   ['aluguel','energia','celpe','água','agua','condomínio','condominio']],
    ['internet',  ['internet','telefone','segurança','seguranca','vigilância','vigilancia','limpeza','manutenção','manutencao','embalage']],
    ['tarifas',   ['tarifa']],
    ['antecip',   ['antecip']],
    ['juros',     ['juros','multa','iof']],
  ];
  const ROTULO = Object.fromEntries(LINHAS.map(l => [l[0], l[1]]));
  function porTexto(txt) {
    const alvo = String(txt || '').toLowerCase() + ' ';
    for (const [b, kws] of REGRAS) if (kws.some(k => alvo.includes(k))) return b;
    return 'outras';
  }
  // Linha de uma categoria (sem olhar a descrição do lançamento)
  function daCategoria(cat) {
    if (!cat) return null;
    return cat.dre_linha || porTexto(cat.name);
  }
  window.DMPAY_DRE_LINHAS = { LINHAS, REGRAS, ROTULO, porTexto, daCategoria };
})();
