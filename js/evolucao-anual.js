// js/evolucao-anual.js — Evolução Anual YoY
(function () {
  const MESES_CURTO = ['Jan','Fev','Mar','Abr','Mai','Jun','Jul','Ago','Set','Out','Nov','Dez'];
  const MESES_LONGO = ['Janeiro','Fevereiro','Março','Abril','Maio','Junho','Julho','Agosto','Setembro','Outubro','Novembro','Dezembro'];

  // Paleta de cores por ano — mais recente = azul (accent), anteriores mais suaves
  const PALETA = [
    '#94A3B8', // 2021 — cinza azulado
    '#64748B', // 2022 — cinza
    '#F59E0B', // 2023 — âmbar
    '#10B981', // 2024 — verde
    '#2563EB', // 2025 — azul (accent)
    '#7C3AED', // 2026 — roxo (ano atual)
  ];
  const COR_PROJ = '#2563EB'; // 2027 projeção — azul tracejado

  let chart = null;

  function fmt(v) {
    return 'R$ ' + Math.round(Number(v || 0)).toLocaleString('pt-BR');
  }
  function fmtK(v) {
    const n = Number(v || 0);
    if (n >= 1000000) return 'R$ ' + (n / 1000000).toFixed(1).replace('.', ',') + 'M';
    if (n >= 1000) return 'R$ ' + Math.round(n / 1000) + 'k';
    return fmt(n);
  }
  function pctStr(v) {
    const s = (v >= 0 ? '+' : '') + v.toFixed(1).replace('.', ',') + '%';
    return s;
  }

  async function init() {
    await DMPAY.ready();
    // Usa a empresa resolvida pelo auth-guard (respeita o "Entrar como" da Torre de Comando).
    // Antes usava a empresa do usuário logado: no modo suporte isso buscava a empresa master,
    // que não tem vendas, e a tela ficava zerada.
    let tries = 0;
    while (!window.DMPAY_COMPANY && tries++ < 50) await new Promise(r => setTimeout(r, 100));
    const companyId = window.DMPAY_COMPANY && window.DMPAY_COMPANY.id;
    if (!companyId) return;

    // RPC agrega no banco — retorna no máx. 72 linhas (6 anos × 12 meses)
    const { data, error } = await window.sb
      .rpc('get_yoy_sales', { p_company_id: companyId });

    if (error) {
      console.error('[YoY] erro ao buscar daily_sales:', error);
      document.getElementById('kpi-grid').innerHTML =
        '<div class="kpi-card" style="grid-column:1/-1;text-align:center;padding:40px;color:var(--danger)">Erro ao carregar dados.</div>';
      return;
    }

    // Constrói mapa a partir dos dados pré-agregados
    const mapa = {}; // { '2024-3': 123456.78 }
    for (const row of data) {
      const key = `${row.ano}-${row.mes}`;
      mapa[key] = parseFloat(row.total || 0);
    }

    // Descobre anos presentes
    const anosSet = new Set();
    for (const key of Object.keys(mapa)) {
      anosSet.add(parseInt(key.split('-')[0]));
    }
    const anos = Array.from(anosSet).sort();
    const anoAtual = new Date().getFullYear();
    const mesAtual = new Date().getMonth() + 1; // 1-based

    // Monta matriz [ano][mes] → valor
    const matriz = {}; // { 2024: [0, v1, v2, ..., v12] } index 1-based
    for (const ano of anos) {
      matriz[ano] = new Array(13).fill(null); // index 0 ignorado
    }
    for (const [key, val] of Object.entries(mapa)) {
      const [y, m] = key.split('-');
      const ano = parseInt(y), mes = parseInt(m);
      if (matriz[ano]) matriz[ano][mes] = val;
    }

    // Mês em andamento é parcial: aparece na tabela, mas fica fora de
    // melhor/pior mês, crescimento e projeção (senão vira "mês mais fraco").
    const matrizCalc = {};
    for (const ano of anos) matrizCalc[ano] = matriz[ano].slice();
    if (matrizCalc[anoAtual]) matrizCalc[anoAtual][mesAtual] = null;

    // Calcula crescimento YoY por mês (comparando com ano anterior)
    // Para cada ano, calcula % vs ano anterior nos meses onde ambos têm dado
    function calcGrowth(ano, mes) {
      const vAtual = matrizCalc[ano]?.[mes];
      const vAnterior = matrizCalc[ano - 1]?.[mes];
      if (!vAtual || !vAnterior || vAnterior === 0) return null;
      return ((vAtual - vAnterior) / vAnterior) * 100;
    }

    // Projeção 2027: para cada mês, média do crescimento % dos últimos 3 anos
    function projetar2027(mes) {
      const crescimentos = [];
      for (let ano = 2024; ano <= 2026; ano++) {
        const g = calcGrowth(ano, mes);
        if (g !== null) crescimentos.push(g);
      }
      if (!crescimentos.length) return null;
      const mediaG = crescimentos.reduce((a, b) => a + b, 0) / crescimentos.length;
      // Usa 2026 como base; se ainda não há dado (meses futuros), usa 2025 como fallback
      const base2026 = matrizCalc[2026]?.[mes];
      const base2025 = matrizCalc[2025]?.[mes];
      const base = base2026 || base2025;
      if (!base) return null;
      return base * (1 + mediaG / 100);
    }

    const proj2027 = new Array(13).fill(null);
    for (let m = 1; m <= 12; m++) {
      proj2027[m] = projetar2027(m);
    }

    // ── KPIs ─────────────────────────────────────────────────────────────
    // Melhor mês histórico, pior mês, crescimento médio YoY, projeção 2027 total
    let melhorMes = { val: 0, label: '—' };
    let piorMes = { val: Infinity, label: '—' };
    let totalYoY = []; // crescimentos anuais completos (todos os meses)

    for (let m = 1; m <= 12; m++) {
      const v2026 = matrizCalc[anoAtual]?.[m] || matrizCalc[2026]?.[m] || 0;
      if (v2026 > melhorMes.val) melhorMes = { val: v2026, label: MESES_LONGO[m - 1] };
      if (v2026 > 0 && v2026 < piorMes.val) piorMes = { val: v2026, label: MESES_LONGO[m - 1] };
    }
    if (piorMes.val === Infinity) piorMes = { val: 0, label: '—' };

    // Crescimento médio 2025→2026 (meses com dados nos dois anos)
    const crescAno = [];
    for (let m = 1; m <= 12; m++) {
      const g = calcGrowth(2026, m);
      if (g !== null) crescAno.push(g);
    }
    const mediaCrescimento = crescAno.length
      ? crescAno.reduce((a, b) => a + b, 0) / crescAno.length
      : null;

    // Total projetado 2027
    const total2027 = proj2027.slice(1).reduce((a, b) => a + (b || 0), 0);
    const total2026 = Object.values(matriz[2026] || []).reduce((a, b) => a + (b || 0), 0);
    // Comparação justa: só os meses fechados de 2026 contra os mesmos meses projetados de 2027
    let fech2026 = 0, proj2027Comp = 0, nFech = 0, ultFech = 0;
    for (let m = 1; m <= 12; m++) {
      const v = matrizCalc[2026]?.[m];
      if (v && proj2027[m]) { fech2026 += v; proj2027Comp += proj2027[m]; nFech++; ultFech = m; }
    }
    const temParcial = anoAtual === 2026 && (matriz[2026]?.[mesAtual] || 0) > 0;

    renderKPIs(melhorMes, piorMes, mediaCrescimento, total2027, total2026, temParcial ? mesAtual : null);

    // ── Banner projeção ───────────────────────────────────────────────────
    if (total2027 > 0 && fech2026 > 0) {
      const delta = ((proj2027Comp - fech2026) / fech2026) * 100;
      const periodo = nFech === 12 ? '2026' : `jan–${MESES_CURTO[ultFech - 1].toLowerCase()} de 2026`;
      const banner = document.getElementById('projecao-banner');
      const texto = document.getElementById('projecao-texto');
      texto.innerHTML = `<b>Projeção 2027: ${fmtK(total2027)}</b> — crescimento estimado de ${pctStr(delta)} sobre os mesmos meses de ${periodo} (${fmtK(fech2026)}). Baseado na média de crescimento dos últimos 3 anos por mês.` +
        (temParcial ? ` ${MESES_LONGO[mesAtual - 1]} de ${anoAtual} está em andamento e não entra no cálculo.` : '');
      banner.style.display = 'flex';
    }

    // ── Gráfico YoY ──────────────────────────────────────────────────────
    renderChart(anos, matriz, proj2027, anoAtual, mesAtual);

    // ── Tabela ───────────────────────────────────────────────────────────
    renderTabela(anos, matriz, proj2027);

    lucide.createIcons();
  }

  init();

  function renderKPIs(melhorMes, piorMes, mediaCrescimento, total2027, total2026, mesParcial) {
    const notaParcial = mesParcial ? ` · ${MESES_LONGO[mesParcial - 1].toLowerCase()} em andamento` : '';
    const grid = document.getElementById('kpi-grid');
    const deltaClass = mediaCrescimento !== null
      ? (mediaCrescimento >= 0 ? 'up' : 'down') : '';
    const deltaStr = mediaCrescimento !== null ? pctStr(mediaCrescimento) : '—';

    grid.innerHTML = `
      <div class="kpi-card">
        <div class="kpi-label"><i data-lucide="trophy"></i> Melhor mês (2026)</div>
        <div class="kpi-value">${fmtK(melhorMes.val)}</div>
        <div class="kpi-sub">${melhorMes.label}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><i data-lucide="arrow-down"></i> Mês mais fraco (2026)</div>
        <div class="kpi-value">${fmtK(piorMes.val)}</div>
        <div class="kpi-sub">${piorMes.label}${notaParcial ? ' · só meses fechados' : ''}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><i data-lucide="percent"></i> Crescimento médio YoY</div>
        <div class="kpi-value">${deltaStr}</div>
        <div class="kpi-sub">2025 → 2026 por mês${notaParcial ? ' fechado' : ''}</div>
        ${mediaCrescimento !== null ? `<div class="kpi-delta ${deltaClass}"><i data-lucide="${mediaCrescimento >= 0 ? 'trending-up' : 'trending-down'}"></i>${deltaStr}</div>` : ''}
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><i data-lucide="telescope"></i> Projeção 2027</div>
        <div class="kpi-value" style="color:var(--accent)">${total2027 > 0 ? fmtK(total2027) : '—'}</div>
        <div class="kpi-sub">${total2026 > 0 ? 'vendido em 2026 até agora: ' + fmtK(total2026) : 'dados insuficientes'}</div>
      </div>
    `;
  }

  function renderChart(anos, matriz, proj2027, anoAtual, mesAtual) {
    const labels = MESES_CURTO;
    const datasets = [];

    anos.forEach((ano, idx) => {
      const cor = PALETA[idx] || '#94A3B8';
      const isAtual = ano === anoAtual;
      const dados = [];
      for (let m = 1; m <= 12; m++) {
        // Para o ano atual, não mostrar meses futuros
        if (ano === anoAtual && m >= mesAtual) {
          dados.push(null);
        } else {
          dados.push(matriz[ano][m] || null);
        }
      }
      datasets.push({
        label: String(ano),
        data: dados,
        borderColor: cor,
        backgroundColor: cor + '18',
        borderWidth: isAtual ? 3 : 2,
        pointRadius: isAtual ? 4 : 3,
        pointHoverRadius: 6,
        tension: 0.35,
        spanGaps: false,
      });
    });

    // Linha de projeção 2027 (tracejada)
    const dadosProj = [];
    for (let m = 1; m <= 12; m++) {
      dadosProj.push(proj2027[m] || null);
    }
    if (dadosProj.some(v => v !== null)) {
      datasets.push({
        label: '2027 (proj.)',
        data: dadosProj,
        borderColor: COR_PROJ,
        backgroundColor: 'transparent',
        borderWidth: 2,
        borderDash: [6, 4],
        pointRadius: 3,
        pointHoverRadius: 5,
        tension: 0.35,
        spanGaps: false,
      });
    }

    // Legenda
    const legendEl = document.getElementById('chart-legend');
    legendEl.innerHTML = datasets.map(ds => {
      const isProj = ds.label.includes('proj');
      const dot = isProj
        ? `<span class="legend-dash" style="border-color:${ds.borderColor}"></span>`
        : `<span class="legend-dot" style="background:${ds.borderColor}"></span>`;
      return `<span>${dot}${esc(ds.label)}</span>`;
    }).join('');

    const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
    const gridColor = isDark ? 'rgba(255,255,255,.06)' : 'rgba(0,0,0,.06)';
    const textColor = isDark ? '#9CA3AF' : '#6B7280';

    const ctx = document.getElementById('yoyChart').getContext('2d');
    if (chart) chart.destroy();
    chart = new Chart(ctx, {
      type: 'line',
      data: { labels, datasets },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              label: ctx => ` ${ctx.dataset.label}: ${ctx.parsed.y !== null ? fmtK(ctx.parsed.y) : '—'}`,
            },
          },
        },
        scales: {
          x: {
            grid: { color: gridColor },
            ticks: { color: textColor, font: { size: 12 } },
          },
          y: {
            grid: { color: gridColor },
            ticks: {
              color: textColor,
              font: { size: 12 },
              callback: v => fmtK(v),
            },
          },
        },
      },
    });
  }

  function renderTabela(anos, matriz, proj2027) {
    const head = document.getElementById('table-head');
    const body = document.getElementById('table-body');

    // Cabeçalho: Mês | 2021 | 2022 | ... | 2026 | 2027 proj.
    const colsAno = [...anos, '2027 proj.'];
    head.innerHTML = `<div class="col-mes">Mês</div>` +
      colsAno.map(a => `<div class="col-ano">${esc(String(a))}</div>`).join('');

    // Calcula os 2 meses com maior média histórica (anos completos = sem o ano corrente)
    const anoAtual = new Date().getFullYear();
    const mesAtualT = new Date().getMonth() + 1;
    const anosCompletos = anos.filter(a => Number(a) < anoAtual);
    const mediasMes = {};
    for (let m = 1; m <= 12; m++) {
      const vals = anosCompletos.map(a => matriz[a]?.[m] || 0).filter(v => v > 0);
      mediasMes[m] = vals.length ? vals.reduce((s, v) => s + v, 0) / vals.length : 0;
    }
    const top2 = Object.entries(mediasMes)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 2)
      .map(([m]) => Number(m));

    let html = '';
    for (let m = 1; m <= 12; m++) {
      const isDestaque = top2.includes(m);
      html += `<div class="table-row" style="${isDestaque ? 'background:var(--warn-soft)' : ''}">`;
      html += `<div class="col-mes">${MESES_LONGO[m - 1]}${isDestaque ? ' <i data-lucide="flame" style="width:13px;height:13px;color:var(--warn);vertical-align:-2px" aria-label="mês forte"></i>' : ''}</div>`;

      for (const ano of anos) {
        const v = matriz[ano]?.[m];
        if (ano === anoAtual && m === mesAtualT && v) {
          html += `<div class="col-ano">${fmtK(v)}<span class="delta-pill" style="background:var(--warn-soft);color:var(--warn)">parcial</span></div>`;
          continue;
        }
        const g = calcGrowthTable(ano, m, matriz);
        const gStr = g !== null
          ? `<span class="delta-pill ${g >= 0 ? 'up' : 'down'}">${pctStr(g)}</span>`
          : '';
        html += `<div class="col-ano">${v ? fmtK(v) + gStr : '—'}</div>`;
      }

      // Coluna 2027
      const vProj = proj2027[m];
      html += `<div class="col-ano proj">${vProj ? '~' + fmtK(vProj) : '—'}</div>`;
      html += `</div>`;
    }

    // Linha de totais
    html += `<div class="table-row table-total">`;
    html += `<div class="col-mes">TOTAL</div>`;
    for (const ano of anos) {
      const tot = Object.values(matriz[ano] || []).reduce((a, b) => a + (b || 0), 0);
      // Ano em andamento: % compara só os meses fechados com os mesmos meses do ano anterior
      const ate = ano === anoAtual ? mesAtualT - 1 : 12;
      const somaAte = arr => (arr || []).slice(1, ate + 1).reduce((a, b) => a + (b || 0), 0);
      const totAnt = ano === anoAtual ? somaAte(matriz[ano - 1]) : Object.values(matriz[ano - 1] || []).reduce((a, b) => a + (b || 0), 0);
      const totComp = ano === anoAtual ? somaAte(matriz[ano]) : tot;
      const g = totComp > 0 && totAnt > 0 ? ((totComp - totAnt) / totAnt) * 100 : null;
      const gStr = g !== null
        ? `<span class="delta-pill ${g >= 0 ? 'up' : 'down'}" ${ano === anoAtual ? `title="jan–${MESES_CURTO[ate - 1].toLowerCase()} vs mesmo período de ${ano - 1}"` : ''}>${pctStr(g)}</span>`
        : '';
      html += `<div class="col-ano">${tot > 0 ? fmtK(tot) + gStr : '—'}</div>`;
    }
    const totProj = proj2027.slice(1).reduce((a, b) => a + (b || 0), 0);
    html += `<div class="col-ano proj">${totProj > 0 ? '~' + fmtK(totProj) : '—'}</div>`;
    html += `</div>`;

    body.innerHTML = html;
  }

  function calcGrowthTable(ano, mes, matriz) {
    const vAtual = matriz[ano]?.[mes];
    const vAnterior = matriz[ano - 1]?.[mes];
    if (!vAtual || !vAnterior || vAnterior === 0) return null;
    return ((vAtual - vAnterior) / vAnterior) * 100;
  }

  function esc(str) {
    return window.esc ? window.esc(str) : String(str || '');
  }
})();
