// Garantia: se o supabase.js em cache for antigo, define a busca paginada aqui.
if (!window.sbFetchAll) window.sbFetchAll = async function(build){ const out=[]; for (let de=0; de<200000; de+=1000){ const {data,error}=await build().range(de,de+999); if(error) return {data:out,error}; out.push(...(data||[])); if(!data||data.length<1000) break; } return {data:out,error:null}; };
// DM Pay — Fluxo de caixa com dados reais (payables + receivables)
(function() {
  const HOJE = new Date(); HOJE.setHours(0,0,0,0);
  let DIAS_FUTURO = 30;  // projeção pra frente
  let DIAS_PASSADO = 15; // histórico pra trás
  let SALDO_INICIAL = 0;   // saldo informado no banco (Configurações › Bancos)
  let SALDO_REF = null;    // data (YYYY-MM-DD) em que o saldo foi informado
  let SALDO_DEF = false;   // já foi informado?
  let DIA0_OFF = -15;      // primeiro dia calculado (pode ser antes da janela, se o saldo for antigo)
  const MAX_VOLTA = 120;   // até quantos dias atrás o saldo informado é aproveitado
  let PAGS = [];
  let RECS = [];
  let SALES = [];        // daily_sales histórico (entrada real)
  let SANG = [];         // cash_withdrawals (saída real)
  let CHART = null;

  function fmtBRL(v){ const s = Number(v||0).toLocaleString('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2}); return (v < 0 ? '-' : '') + 'R$ ' + s.replace('-',''); }
  function fmtBRLshort(v){ return 'R$ ' + Math.round(Number(v||0)).toLocaleString('pt-BR'); }
  function brDate(iso){ if(!iso) return '—'; const [y,m,d]=iso.split('T')[0].split('-'); return `${d}/${m}/${y}`; }
  function isoDay(d){ const y=d.getFullYear(), m=String(d.getMonth()+1).padStart(2,'0'), dd=String(d.getDate()).padStart(2,'0'); return `${y}-${m}-${dd}`; }
  function addDays(base, n){ const d = new Date(base); d.setDate(d.getDate() + n); return d; }
  function sameDay(a, b){ return isoDay(a) === isoDay(b); }
  function proxDiaUtil(d){ const x = new Date(d); while (x.getDay() === 0 || x.getDay() === 6) x.setDate(x.getDate() + 1); return x; }

  // Dia em que o dinheiro da venda entra de fato.
  // Fiado (a_prazo) não é dinheiro: entra só quando o cliente paga (contas a receber).
  // "recebimento" é o fiado quitado no caixa: já vem pelas contas a receber.
  // Débito cai no próximo dia útil; crédito em 30 dias (próximo dia útil). Demais formas: no dia.
  function diaEntradaVenda(s){
    const m = s.payment_method;
    if (m === 'a_prazo' || m === 'recebimento') return null;
    const [y, mo, d] = s.sale_date.split('-').map(Number);
    const base = new Date(y, mo - 1, d);
    if (m === 'debito') return isoDay(proxDiaUtil(addDays(base, 1)));
    if (m === 'credito') return isoDay(proxDiaUtil(addDays(base, 30)));
    return s.sale_date;
  }

  async function load() {
    const COMPANY_ID = window.DMPAY_COMPANY.id;
    const fim = isoDay(addDays(HOJE, DIAS_FUTURO));

    // Saldo informado (banco de dados, vale para todos os aparelhos)
    SALDO_INICIAL = 0; SALDO_REF = null; SALDO_DEF = false;
    try {
      if (window.DMPAY_SALDO) {
        const si = await DMPAY_SALDO.get();
        SALDO_INICIAL = si.valor; SALDO_REF = si.dataRef; SALDO_DEF = si.definido;
      }
    } catch (e) { console.error('saldo', e); }
    // Se o saldo foi informado antes da janela, calcula desde a data dele (até MAX_VOLTA dias)
    DIA0_OFF = -DIAS_PASSADO;
    if (SALDO_DEF && SALDO_REF) {
      const [y, m, d] = SALDO_REF.split('-').map(Number);
      const off = Math.round((new Date(y, m - 1, d) - HOJE) / 86400000);
      if (off < DIA0_OFF) DIA0_OFF = Math.max(off, -MAX_VOLTA);
    }
    const inicio = isoDay(addDays(HOJE, DIA0_OFF));

    // Vendas: busca 35 dias antes do início para projetar o crédito que ainda vai cair (D+30).
    const inicioVendas = isoDay(addDays(HOJE, DIA0_OFF - 35));
    const sel = (t, cols) => () => sb.from(t).select(cols).eq('company_id', COMPANY_ID);
    const todos = (build) => sbFetchAll(() => build().order('id'));
    let [pags, pagsPagos, recs, recsRecebidos, sales, sang] = await Promise.all([
      todos(() => sel('payables', 'id, amount, due_date, paid_at, status')().gte('due_date', isoDay(HOJE)).lte('due_date', fim)),
      todos(() => sel('payables', 'id, amount, due_date, paid_at, status')().eq('status', 'paid').gte('paid_at', inicio).lt('paid_at', isoDay(HOJE))),
      todos(() => sel('receivables', 'id, amount, due_date, received_at, status')().gte('due_date', isoDay(HOJE)).lte('due_date', fim)),
      todos(() => sel('receivables', 'id, amount, due_date, received_at, status')().eq('status', 'received').gte('received_at', inicio).lt('received_at', isoDay(HOJE))),
      todos(() => sel('daily_sales', 'sale_date, payment_method, amount')().gte('sale_date', inicioVendas).lt('sale_date', isoDay(HOJE))),
      todos(() => sel('cash_withdrawals', 'withdrawal_date, amount')().gte('withdrawal_date', inicio).lt('withdrawal_date', isoDay(HOJE)))
    ]);
    const uniq = (...lists) => { const m = new Map(); lists.flat().forEach(r => m.set(r.id, r)); return [...m.values()]; };
    pags = { data: uniq(pags.data || [], pagsPagos.data || []) };
    recs = { data: uniq(recs.data || [], recsRecebidos.data || []) };
    PAGS = pags.data || [];
    RECS = recs.data || [];
    SALES = sales.data || [];
    SANG = sang.data || [];
  }

  function buildSeries() {
    // Série: DIAS_PASSADO atrás até DIAS_FUTURO à frente
    // Passado (< HOJE): realizado (vendas pelo dia em que o dinheiro entra + fiado recebido − sangrias − contas pagas)
    // Futuro (>= HOJE): projeção (cartão a cair + receivables por due_date − payables por due_date)
    const labels = [];
    const series = [];
    // O saldo informado vale para o INÍCIO do dia em que foi informado.
    // Calcula o acumulado desde DIA0 e ajusta para bater com o saldo nesse dia.
    const refIso = SALDO_DEF && SALDO_REF ? (SALDO_REF < isoDay(addDays(HOJE, DIA0_OFF)) ? isoDay(addDays(HOJE, DIA0_OFF)) : SALDO_REF) : null;
    let saldo = 0, offset = SALDO_DEF ? null : 0;
    const todasLinhas = [];
    for (let i = DIA0_OFF; i <= DIAS_FUTURO; i++) {
      const dia = addDays(HOJE, i);
      const diaIso = isoDay(dia);
      const isPassado = i < 0;

      let entrada = 0, saida = 0;
      // Vendas por dia de entrada real do dinheiro (passado e futuro: o crédito de vendas passadas cai depois).
      entrada += SALES.filter(s => diaEntradaVenda(s) === diaIso).reduce((a,s) => a + Number(s.amount), 0);
      if (isPassado) {
        // Realizado
        entrada += RECS.filter(r => r.status === 'received' && (r.received_at||'').slice(0,10) === diaIso).reduce((a,r) => a + Number(r.amount), 0);
        saida += SANG.filter(w => w.withdrawal_date === diaIso).reduce((a,w) => a + Number(w.amount), 0);
        saida += PAGS.filter(p => p.status === 'paid' && (p.paid_at||'').slice(0,10) === diaIso).reduce((a,p) => a + Number(p.amount), 0);
      } else {
        // Projeção
        entrada += RECS.filter(r => r.due_date === diaIso && r.status !== 'cancelled' && r.status !== 'received').reduce((a,r) => a + Number(r.amount), 0);
        saida += PAGS.filter(p => p.due_date === diaIso && p.status !== 'cancelled' && p.status !== 'paid').reduce((a,p) => a + Number(p.amount), 0);
      }

      if (offset === null && diaIso === refIso) offset = SALDO_INICIAL - saldo; // saldo acumulado até o dia anterior
      saldo = saldo + entrada - saida;
      todasLinhas.push({ dia, diaIso, entrada, saida, acum: saldo, isPassado, mostrar: i >= -DIAS_PASSADO });
    }
    if (offset === null) offset = SALDO_INICIAL;
    todasLinhas.filter(l => l.mostrar).forEach(l => {
      const s = l.acum + offset;
      labels.push(l.dia.toLocaleDateString('pt-BR', { day:'2-digit', month:'2-digit' }));
      series.push({ dia: l.dia, diaIso: l.diaIso, entrada: l.entrada, saida: l.saida, saldo: s, criticoNeg: s < 0, isPassado: l.isPassado });
    });
    return { labels, series };
  }

  function render() {
    const { labels, series } = buildSeries();
    drawChart(labels, series);
    drawTable(series);
    drawKPIs(series);
    drawCriticos(series);
  }

  function drawChart(labels, series) {
    const ctx = document.getElementById('fluxoChart');
    if (!ctx) return;
    if (CHART) CHART.destroy();
    // Também destrói chart criado pelo script inline do HTML
    const existing = Chart.getChart(ctx);
    if (existing) existing.destroy();
    const css = getComputedStyle(document.documentElement);
    const text = css.getPropertyValue('--text-muted').trim();
    const grid = css.getPropertyValue('--border').trim();
    const accent = css.getPropertyValue('--accent').trim();
    const danger = css.getPropertyValue('--danger').trim();
    const saldoData = series.map(s => s.saldo);
    const pointColors = series.map(s => s.criticoNeg ? danger : accent);

    CHART = new Chart(ctx, {
      type: 'line',
      data: {
        labels,
        datasets: [{
          label: 'Saldo projetado',
          data: saldoData,
          borderColor: accent,
          backgroundColor: 'transparent',
          tension: 0.25,
          pointBackgroundColor: pointColors,
          pointRadius: 4,
          pointHoverRadius: 6,
          fill: false
        }]
      },
      options: {
        responsive: true, maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: { callbacks: { label: c => fmtBRL(c.parsed.y) } }
        },
        scales: {
          x: { grid: { display: false }, ticks: { color: text, font: { size: 10.5 }, autoSkip: true, maxRotation: 0 } },
          y: { grid: { color: grid }, border: { display: false }, ticks: { color: text, font: { size: 10.5 }, callback: v => 'R$ ' + Math.round(v/1000) + 'k' } }
        }
      }
    });
  }

  function drawTable(series) {
    const tb = document.getElementById('flowBody');
    if (!tb) return;
    tb.innerHTML = series.map(s => {
      const isHoje = sameDay(s.dia, HOJE);
      const isWk = s.dia.getDay() === 0 || s.dia.getDay() === 6;
      const trCls = (isHoje ? 'today ' : '') + (isWk ? 'weekend ' : '') + (s.criticoNeg ? 'critical ' : '');
      const tag = isHoje ? '<span class="tag-hoje">HOJE</span>' : (s.criticoNeg ? '<span class="tag-critico">CRÍTICO</span>' : '');
      return `
        <tr class="${trCls.trim()}">
          <td>${s.dia.toLocaleDateString('pt-BR', { weekday:'short', day:'2-digit', month:'short' })} ${tag}</td>
          <td class="num pos">${s.entrada > 0 ? fmtBRL(s.entrada) : '—'}</td>
          <td class="num neg">${s.saida > 0 ? fmtBRL(-s.saida) : '—'}</td>
          <td class="num saldo ${s.criticoNeg ? 'neg' : ''}">${fmtBRL(s.saldo)}</td>
        </tr>`;
    }).join('');
  }

  function drawKPIs(series) {
    const ks = document.querySelectorAll('.kpi-value');
    // HOJE está em series[DIAS_PASSADO] (se i=-15...30, HOJE está em índice 15)
    const idxHoje = series.findIndex(s => sameDay(s.dia, HOJE));
    const saldoHoje = idxHoje >= 0 ? series[idxHoje].saldo : SALDO_INICIAL;
    const saldoFinal = series[series.length-1]?.saldo ?? saldoHoje;
    const futuro = series.filter(s => !s.isPassado);
    const piorDia = futuro.reduce((min, s) => s.saldo < min.saldo ? s : min, futuro[0] || { saldo: 0, dia: HOJE });
    const diasComMargemBaixa = futuro.filter(s => s.saldo < 5000).length;

    if (ks[0]) ks[0].textContent = fmtBRLshort(saldoHoje);
    if (ks[1]) ks[1].textContent = fmtBRLshort(saldoFinal);
    if (ks[2]) ks[2].textContent = (piorDia.saldo < 0 ? '−' : '') + fmtBRLshort(Math.abs(piorDia.saldo));
    if (ks[3]) ks[3].textContent = diasComMargemBaixa;

    const subs = document.querySelectorAll('.kpi-sub');
    if (subs[0]) subs[0].innerHTML = SALDO_DEF
      ? `Banco: <b>${fmtBRLshort(SALDO_INICIAL)}</b> em ${SALDO_REF ? SALDO_REF.split('-').reverse().slice(0,2).join('/') : '—'} · <a href="#" onclick="DMPAY_FX.editSaldo();return false" style="color:var(--accent);font-size:11px">atualizar</a>`
      : `<a href="#" onclick="DMPAY_FX.editSaldo();return false" style="color:var(--accent);font-size:11px">Informe o saldo do banco</a> para o fluxo ficar real`;
    if (subs[1]) subs[1].innerHTML = `em ${DIAS_FUTURO} dias`;
    if (subs[2]) subs[2].innerHTML = piorDia.saldo < 0 ? `<b style="color:var(--danger)">${piorDia.dia.toLocaleDateString('pt-BR',{day:'2-digit',month:'2-digit'})}</b>` : 'sem dias negativos';
    if (subs[3]) subs[3].innerHTML = `saldo abaixo de R$ 5k`;
  }

  function drawCriticos(series) {
    const lista = document.getElementById('criticosList');
    if (!lista) return;
    const criticos = series.filter(s => s.criticoNeg && !s.isPassado).slice(0, 5);
    if (criticos.length === 0) {
      lista.innerHTML = `<div style="padding:18px;color:var(--text-muted);font-size:12.5px;text-align:center">Nenhum dia crítico nos próximos ${DIAS_FUTURO} dias</div>`;
      return;
    }
    lista.innerHTML = criticos.map(s => `
      <div style="padding:10px 14px;border-bottom:1px solid var(--border);display:flex;justify-content:space-between;align-items:center">
        <div>
          <div style="font-weight:600;font-size:13px">${s.dia.toLocaleDateString('pt-BR',{weekday:'short',day:'2-digit',month:'long'})}</div>
          <div style="font-size:11.5px;color:var(--text-muted)">saída ${fmtBRL(s.saida)} · entrada ${fmtBRL(s.entrada)}</div>
        </div>
        <div style="font-family:'Geist Mono',monospace;font-weight:700;color:var(--danger)">${fmtBRL(s.saldo)}</div>
      </div>`).join('');
  }

  async function editSaldo() {
    if (!window.DMPAY_SALDO) return;
    if (await DMPAY_SALDO.editar()) { await load(); render(); }
  }

  async function init() {
    if (!window.sb || !window.DMPAY_COMPANY) { setTimeout(init, 100); return; }
    await load(); render();
  }

  window.DMPAY_FX = { editSaldo: editSaldo, refresh: () => load().then(render) };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
