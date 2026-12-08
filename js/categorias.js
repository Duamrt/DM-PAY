// Garantia: se o supabase.js em cache for antigo, define a busca paginada aqui.
if (!window.sbFetchAll) window.sbFetchAll = async function(build){ const out=[]; for (let de=0; de<200000; de+=1000){ const {data,error}=await build().range(de,de+999); if(error) return {data:out,error}; out.push(...(data||[])); if(!data||data.length<1000) break; } return {data:out,error:null}; };
// DM Pay — Categorias de despesa (dados reais: expense_categories + payables + fixed_expenses)
// - lista categorias com uso e gasto do mês e a linha do DRE onde caem
// - cria / edita (nome, cor, ícone, linha do DRE) / exclui sem uso / junta com outra
// - classifica despesas sem categoria em grupo (lançamentos parecidos de uma vez)
(function () {
  const L = () => window.DMPAY_DRE_LINHAS;
  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const brl = v => 'R$ ' + Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const brl0 = v => 'R$ ' + Math.round(Number(v || 0)).toLocaleString('pt-BR');
  const brData = iso => { if (!iso) return '—'; const [y, m, d] = String(iso).slice(0, 10).split('-'); return `${d}/${m}/${y.slice(2)}`; };
  const hoje = new Date();
  const YM = hoje.getFullYear() + '-' + String(hoje.getMonth() + 1).padStart(2, '0');

  let CID = null;
  let CATS = [];      // {id,name,color,icon,dre_linha, usos, fixas, mes}
  let PAGS = [];      // despesas e lançamentos com categoria
  let GRUPOS = [];    // despesas sem categoria agrupadas
  let EDIT = null;    // categoria em edição (null = nova)
  let APLICAR_EM = null; // ids de lançamentos a classificar após criar categoria
  let cor = '#2563EB', icone = 'tag';

  // "NF 92026 UNIMED" e "NF 102026 UNIMED" → "UNIMED"; remove sufixo de parcela
  function chaveGrupo(desc) {
    let s = String(desc || '').toUpperCase().trim();
    s = s.replace(/^NF\s+\S+\s+/, '').replace(/\s*·\s*PARC.*$/, '').replace(/\s*·\s*SEM VENCIMENTO.*$/, '').trim();
    return s || '(sem descrição)';
  }

  async function carregar() {
    const [rc, rp, rf] = await Promise.all([
      sb.from('expense_categories').select('id,name,color,icon,dre_linha').eq('company_id', CID).order('name'),
      sbFetchAll(() => sb.from('payables').select('id,description,amount,due_date,category_id,tipo_lancamento,status')
        .eq('company_id', CID).or('tipo_lancamento.eq.despesa,category_id.not.is.null').order('id')),
      sb.from('fixed_expenses').select('id,category_id').eq('company_id', CID)
    ]);
    const erro = rc.error || rp.error || rf.error;
    if (erro) throw erro;
    PAGS = rp.data || [];
    const fixas = rf.data || [];
    CATS = (rc.data || []).map(c => {
      const meus = PAGS.filter(p => p.category_id === c.id);
      return {
        ...c,
        usos: meus.length,
        fixas: fixas.filter(f => f.category_id === c.id).length,
        mes: meus.filter(p => String(p.due_date || '').slice(0, 7) === YM).reduce((s, p) => s + Number(p.amount || 0), 0)
      };
    });
    const g = {};
    PAGS.filter(p => !p.category_id && p.tipo_lancamento === 'despesa').forEach(p => {
      const k = chaveGrupo(p.description);
      (g[k] = g[k] || { nome: k, ids: [], total: 0, de: null, ate: null });
      g[k].ids.push(p.id); g[k].total += Number(p.amount || 0);
      const d = String(p.due_date || '').slice(0, 10);
      if (d && (!g[k].de || d < g[k].de)) g[k].de = d;
      if (d && (!g[k].ate || d > g[k].ate)) g[k].ate = d;
    });
    GRUPOS = Object.values(g).sort((a, b) => b.total - a.total);
  }

  function linhaDe(c) { return L().daCategoria(c); }

  function renderKpis() {
    const emUso = CATS.filter(c => c.usos + c.fixas > 0).length;
    $('k-cats').textContent = CATS.length;
    $('k-cats-sub').textContent = `${emUso} em uso · ${CATS.length - emUso} sem uso`;

    const desp = PAGS.filter(p => p.tipo_lancamento === 'despesa');
    const comCat = desp.filter(p => p.category_id).length;
    const pct = desp.length ? Math.floor(comCat / desp.length * 100) : 100;
    $('k-class').textContent = pct + '%';
    $('k-class-sub').textContent = `${comCat} de ${desp.length} despesas`;
    $('k-class-box').classList.toggle('success', desp.length > 0 && comCat === desp.length);

    const sem = desp.filter(p => !p.category_id);
    $('k-sem').textContent = sem.length;
    $('k-sem-sub').textContent = sem.length ? `${brl0(sem.reduce((s, p) => s + Number(p.amount || 0), 0))} a classificar` : 'tudo classificado';

    const mesTot = CATS.reduce((s, c) => s + c.mes, 0);
    const top = CATS.slice().sort((a, b) => b.mes - a.mes)[0];
    $('k-mes').textContent = brl0(mesTot);
    $('k-mes-sub').textContent = top && top.mes > 0 ? `maior: ${top.name} (${brl0(top.mes)})` : 'nenhuma despesa classificada no mês';
  }

  function renderCats() {
    const lista = CATS.slice().sort((a, b) => (b.mes - a.mes) || (b.usos - a.usos) || a.name.localeCompare(b.name, 'pt-BR'));
    $('cats-count').textContent = `${CATS.length} categoria${CATS.length === 1 ? '' : 's'}`;
    if (!lista.length) {
      $('cats-list').innerHTML = '<div class="empty-ok">Nenhuma categoria ainda. Crie a primeira.</div>';
      return;
    }
    $('cats-list').innerHTML = lista.map(c => {
      const ln = linhaDe(c);
      const usoTxt = c.usos ? `<b>${c.usos}</b> lanç.` : (c.fixas ? `<b>${c.fixas}</b> fixa${c.fixas > 1 ? 's' : ''}` : 'sem uso');
      return `<div class="cat-row" data-id="${c.id}" role="button" tabindex="0">
        <div class="swatch" style="background:${esc(c.color || '#6B7280')}"><i data-lucide="${esc(c.icon || 'tag')}"></i></div>
        <div>
          <div class="info-name">${esc(c.name)}</div>
          <div class="info-dre"><i data-lucide="bar-chart-3"></i> ${esc(L().ROTULO[ln] || ln)}${c.dre_linha ? '' : '<span class="auto-tag">automático</span>'}</div>
        </div>
        <div class="usage">${usoTxt}${c.mes ? `<small>${brl0(c.mes)} no mês</small>` : ''}</div>
        <div class="row-actions"><button type="button" data-edit="${c.id}" aria-label="Editar ${esc(c.name)}"><i data-lucide="pencil"></i></button></div>
      </div>`;
    }).join('');
  }

  function opcoesCategorias() {
    return CATS.slice().sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
      .map(c => `<option value="${c.id}">${esc(c.name)}</option>`).join('');
  }

  function renderSem() {
    const n = GRUPOS.reduce((s, g) => s + g.ids.length, 0);
    $('sem-count').textContent = n ? `${n} lançamento${n === 1 ? '' : 's'} · ${GRUPOS.length} grupo${GRUPOS.length === 1 ? '' : 's'}` : '';
    if (!GRUPOS.length) {
      $('sem-list').innerHTML = '<div class="empty-ok"><i data-lucide="check-circle-2"></i>Todas as despesas têm categoria.</div>';
      return;
    }
    const opts = opcoesCategorias();
    $('sem-list').innerHTML = GRUPOS.map((g, i) => `<div class="grp-row" data-g="${i}">
        <div>
          <div class="g-name">${esc(g.nome)}</div>
          <div class="g-meta">${g.ids.length} lanç. · ${brl(g.total)} · ${g.de === g.ate ? brData(g.de) : brData(g.de) + ' a ' + brData(g.ate)}</div>
        </div>
        <select data-g="${i}" aria-label="Categoria para ${esc(g.nome)}">
          <option value="">Classificar como…</option>
          ${opts}
          <option value="__nova">+ Nova categoria…</option>
        </select>
      </div>`).join('');
  }

  function render() {
    renderKpis(); renderCats(); renderSem();
    if (window.lucide) lucide.createIcons();
  }

  async function recarregar() {
    try { await carregar(); render(); }
    catch (e) {
      $('cats-list').innerHTML = `<div class="skel-line">Não foi possível carregar: ${esc(e.message || e)}</div>`;
      $('sem-list').innerHTML = '';
    }
  }

  async function classificar(ids, catId) {
    for (let i = 0; i < ids.length; i += 100) {
      const { error } = await sb.from('payables').update({ category_id: catId }).in('id', ids.slice(i, i + 100)).eq('company_id', CID);
      if (error) throw error;
    }
  }

  // ===== Editor =====
  function preencherSelectDre(cat) {
    const auto = L().porTexto((cat && cat.name) || $('cat-name').value);
    const grupos = {};
    L().LINHAS.forEach(([k, rot, grp]) => { (grupos[grp] = grupos[grp] || []).push(`<option value="${k}">${esc(rot)}</option>`); });
    $('cat-dre').innerHTML = `<option value="">Automático pelo nome (hoje: ${esc(L().ROTULO[auto])})</option>` +
      Object.entries(grupos).map(([g, os]) => `<optgroup label="${esc(g)}">${os.join('')}</optgroup>`).join('');
  }

  function atualizarAuto() {
    const op = $('cat-dre').querySelector('option[value=""]');
    if (op) op.textContent = `Automático pelo nome (hoje: ${L().ROTULO[L().porTexto($('cat-name').value)]})`;
  }

  function preview() {
    const nome = $('cat-name').value.trim() || 'Nova categoria';
    $('preview-name').textContent = nome;
    $('preview-swatch').style.background = cor;
    $('preview-swatch').innerHTML = `<i data-lucide="${esc(icone)}"></i>`;
    const ln = $('cat-dre').value || L().porTexto($('cat-name').value);
    const tag = $('preview-tag');
    tag.textContent = L().ROTULO[ln];
    tag.style.background = cor + '22'; tag.style.color = cor;
    document.querySelectorAll('#color-grid .color-swatch').forEach(s => s.classList.toggle('selected', s.dataset.color.toLowerCase() === cor.toLowerCase()));
    document.querySelectorAll('#icon-grid .icon-opt').forEach(s => s.classList.toggle('selected', s.dataset.icon === icone));
    if (window.lucide) lucide.createIcons();
  }

  function abrirEditor(id, aplicarEm) {
    EDIT = id ? CATS.find(c => c.id === id) : null;
    APLICAR_EM = aplicarEm || null;
    $('dr-title').textContent = EDIT ? 'Editar categoria' : 'Nova categoria';
    $('cat-name').value = EDIT ? EDIT.name : '';
    preencherSelectDre(EDIT);
    $('cat-dre').value = EDIT && EDIT.dre_linha ? EDIT.dre_linha : '';
    cor = (EDIT && EDIT.color) || '#2563EB';
    icone = (EDIT && EDIT.icon) || 'tag';
    const usoTotal = EDIT ? EDIT.usos + EDIT.fixas : 0;
    const info = $('usage-info');
    if (EDIT) {
      info.style.display = 'block';
      info.innerHTML = usoTotal
        ? `<b style="color:var(--text)">${EDIT.usos} lançamento${EDIT.usos === 1 ? '' : 's'}${EDIT.fixas ? ` e ${EDIT.fixas} despesa${EDIT.fixas > 1 ? 's' : ''} fixa${EDIT.fixas > 1 ? 's' : ''}` : ''}</b> usam esta categoria. Para tirá-la, junte com outra: tudo passa para a categoria escolhida.`
        : 'Nenhum lançamento usa esta categoria. Pode excluir sem perder nada.';
      $('btn-remover').style.display = 'inline-flex';
      $('btn-remover-txt').textContent = usoTotal ? 'Juntar com outra' : 'Excluir';
    } else {
      info.style.display = APLICAR_EM ? 'block' : 'none';
      info.innerHTML = APLICAR_EM ? `Ao salvar, <b style="color:var(--text)">${APLICAR_EM.length} lançamento${APLICAR_EM.length === 1 ? '' : 's'}</b> ficam nesta categoria.` : '';
      $('btn-remover').style.display = 'none';
    }
    preview();
    $('dr-backdrop').classList.add('open');
    $('drawer').classList.add('open');
    setTimeout(() => $('cat-name').focus(), 250);
  }

  function fecharEditor() {
    $('dr-backdrop').classList.remove('open');
    $('drawer').classList.remove('open');
    EDIT = null; APLICAR_EM = null;
  }

  async function salvar() {
    const nome = $('cat-name').value.trim().replace(/\s+/g, ' ');
    if (!nome) { await DMPAY_UI.alert({ title: 'Falta o nome', desc: 'Dê um nome para a categoria.' }); return; }
    const dup = CATS.find(c => c.name.toLowerCase() === nome.toLowerCase() && (!EDIT || c.id !== EDIT.id));
    if (dup) { await DMPAY_UI.alert({ title: 'Nome repetido', desc: `Já existe a categoria "${dup.name}".` }); return; }
    const dados = { name: nome, color: cor, icon: icone, dre_linha: $('cat-dre').value || null };
    const btn = $('btn-salvar'); btn.disabled = true;
    try {
      let id = EDIT && EDIT.id;
      if (EDIT) {
        const { error } = await sb.from('expense_categories').update(dados).eq('id', EDIT.id).eq('company_id', CID);
        if (error) throw error;
      } else {
        const { data, error } = await sb.from('expense_categories').insert({ ...dados, company_id: CID, is_default: false }).select('id').single();
        if (error) throw error;
        id = data.id;
      }
      if (APLICAR_EM && id) await classificar(APLICAR_EM, id);
      fecharEditor();
      await recarregar();
    } catch (e) {
      await DMPAY_UI.alert({ title: 'Não foi possível salvar', desc: e.message || String(e) });
    } finally { btn.disabled = false; }
  }

  async function remover() {
    if (!EDIT) return;
    const c = EDIT;
    if (c.usos + c.fixas === 0) {
      const ok = await DMPAY_UI.confirm({ title: `Excluir "${c.name}"?`, desc: 'Nenhum lançamento usa esta categoria.', okLabel: 'Excluir', cancelLabel: 'Cancelar', danger: true });
      if (!ok) return;
      const { error } = await sb.from('expense_categories').delete().eq('id', c.id).eq('company_id', CID);
      if (error) { await DMPAY_UI.alert({ title: 'Não foi possível excluir', desc: error.message }); return; }
      fecharEditor(); await recarregar(); return;
    }
    const outras = CATS.filter(x => x.id !== c.id).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
    if (!outras.length) { await DMPAY_UI.alert({ title: 'Sem outra categoria', desc: 'Crie outra categoria antes de juntar.' }); return; }
    const r = await DMPAY_UI.open({
      title: `Juntar "${c.name}" com…`,
      desc: `Os ${c.usos + c.fixas} lançamentos passam para a categoria escolhida e "${c.name}" deixa de existir.`,
      fields: [{ key: 'para', label: 'Categoria de destino', options: outras.map(x => ({ value: x.id, label: x.name })), value: outras[0].id }],
      submitLabel: 'Juntar', cancelLabel: 'Cancelar', danger: true
    });
    if (!r || !r.para) return;
    const { error } = await sb.rpc('dmp_mesclar_categoria', { p_de: c.id, p_para: r.para });
    if (error) { await DMPAY_UI.alert({ title: 'Não foi possível juntar', desc: error.message }); return; }
    fecharEditor(); await recarregar();
  }

  function ligar() {
    $('btn-nova').addEventListener('click', () => abrirEditor(null));
    $('add-cat').addEventListener('click', () => abrirEditor(null));
    $('dr-close').addEventListener('click', fecharEditor);
    $('btn-cancelar').addEventListener('click', fecharEditor);
    $('dr-backdrop').addEventListener('click', fecharEditor);
    $('btn-salvar').addEventListener('click', salvar);
    $('btn-remover').addEventListener('click', remover);
    $('cat-name').addEventListener('input', () => { atualizarAuto(); preview(); });
    $('cat-name').addEventListener('keydown', e => { if (e.key === 'Enter') salvar(); });
    $('cat-dre').addEventListener('change', preview);
    $('color-grid').addEventListener('click', e => { const b = e.target.closest('.color-swatch'); if (b) { cor = b.dataset.color; preview(); } });
    $('icon-grid').addEventListener('click', e => { const b = e.target.closest('.icon-opt'); if (b) { icone = b.dataset.icon; preview(); } });
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && $('drawer').classList.contains('open')) fecharEditor(); });
    $('cats-list').addEventListener('click', e => { const r = e.target.closest('[data-id]'); if (r) abrirEditor(r.dataset.id); });
    $('cats-list').addEventListener('keydown', e => { if (e.key === 'Enter') { const r = e.target.closest('[data-id]'); if (r) abrirEditor(r.dataset.id); } });
    $('sem-list').addEventListener('change', async e => {
      const sel = e.target.closest('select[data-g]'); if (!sel) return;
      const g = GRUPOS[Number(sel.dataset.g)]; const v = sel.value;
      if (!g || !v) return;
      if (v === '__nova') { sel.value = ''; abrirEditor(null, g.ids); $('cat-name').value = g.nome.charAt(0) + g.nome.slice(1).toLowerCase(); atualizarAuto(); preview(); return; }
      const row = sel.closest('.grp-row'); row.classList.add('saving');
      try { await classificar(g.ids, v); await recarregar(); }
      catch (err) { row.classList.remove('saving'); sel.value = ''; await DMPAY_UI.alert({ title: 'Não foi possível classificar', desc: err.message || String(err) }); }
    });
  }

  let tentativas = 0;
  function init() {
    if (!window.DMPAY_COMPANY || !window.sb) { if (++tentativas < 80) return setTimeout(init, 100); return; }
    CID = window.DMPAY_COMPANY.id;
    ligar();
    recarregar();
  }
  window.__dmpCategorias = { chaveGrupo }; // usado no teste
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
