/* app.js — interfaz de Dineros (móvil). Datos: Dropbox → engine.js → pantallas. */
(function () {
  'use strict';
  const { MESES, Book, readTable, nextSlot, previousValues, currentValues, saveMonth } = Engine;
  const MC = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  const eur = new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' });
  const eur0 = new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
  const PALETTE = ['#0f766e', '#d97706', '#4f46e5', '#db2777', '#65a30d', '#0891b2', '#9333ea'];
  const ACCOUNTS = ['COMUNES', 'SABADELL', 'TRADE REPUBLIC', 'CAIXA', 'Edenred', 'Coinbase', 'myInvestor'];
  const $ = id => document.getElementById(id);
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  Chart.defaults.animation = false;      // sin animaciones: más ligero en el móvil
  const state = { book: null, rev: null, d: null, n: null, range: 'all', nomMetric: 'sc', charts: {}, form: {}, view: 'graf', busy: false, loadedAt: 0, authUrl: null };

  // ---------- utilidades de UI ----------
  function setStatus(msg, isErr) {
    const s = $('status'); s.hidden = !msg; s.className = 'status' + (isErr ? ' err' : '');
    s.innerHTML = msg ? (isErr ? '' : '<span class="spin"></span>') + esc(msg) : '';
  }
  let toastT;
  function toast(msg) { const t = $('toast'); t.textContent = msg; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, 3200); }
  function show(view) {
    state.view = view;
    for (const v of ['graf', 'mes', 'nom', 'set']) $('view-' + v).hidden = v !== view;
    document.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('on', b.dataset.view === view));
    if (view === 'graf') renderCharts();
    if (view === 'set') renderSettings();
    window.scrollTo(0, 0);
  }
  function fmtInput(n) { return n === null || n === undefined ? '' : String(n).replace('.', ','); }
  function parseNum(raw) {
    let s = String(raw).replace(/[\s€]/g, '');
    if (s === '') return null;
    if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
    return /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : undefined;
  }

  // ---------- carga de datos ----------
  async function load() {
    if (!Dbx.isConnected()) { show('set'); return; }
    setStatus('Descargando desde Dropbox…');
    try {
      const { buffer, rev, modified } = await Dbx.download();
      state.book = await Book.open(buffer); state.rev = rev; state.modified = modified;
      state.form = {}; state.loadedAt = Date.now();
      await refreshTables();
      setStatus('');
    } catch (e) { handleError(e); }
  }
  async function refreshTables() {
    state.d = await readTable(state.book, 'dineros');
    state.n = await readTable(state.book, 'nomina');
    renderForm('dineros'); renderForm('nomina');
    if (state.view === 'graf') renderCharts();
  }
  function handleError(e) {
    console.error(e);
    if (e.code === 'noauth') { setStatus(''); show('set'); toast(e.message); return; }
    setStatus(e.message || String(e), true);
  }

  // ---------- datos derivados ----------
  const dinHist = () => state.d.rows.filter(r => r.filled && r.v.TOTAL != null).map(r => ({ year: r.year, month: r.month, key: r.key, total: r.v.TOTAL, v: r.v }));
  const nomHist = () => state.n.rows.filter(r => r.filled).map(r => {
    const sueldo = r.v['Sueldo NTT'], comida = r.v.Comida;
    const sc = r.v['Sueldo + Comida'] ?? ((sueldo || 0) + (comida || 0));
    const total = r.v.TOTAL ?? (sc + (r.v.Guardias || 0) + (r.v['Paga extra'] || 0));
    return { year: r.year, month: r.month, key: r.key, sueldo, sc, total };
  });
  const lbl = r => MC[r.month - 1] + ' ' + String(r.year).slice(2);

  // ---------- gráficos ----------
  const theme = () => { const cs = getComputedStyle(document.documentElement); return { text: cs.getPropertyValue('--muted').trim(), grid: cs.getPropertyValue('--grid').trim(), accent: cs.getPropertyValue('--accent').trim() }; };
  function baseOpts(extra) {
    const t = theme();
    const o = {
      responsive: true, maintainAspectRatio: false, interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { labels: { color: t.text, boxWidth: 12, boxHeight: 12 } },
        tooltip: { callbacks: { label: c => ' ' + (c.dataset.label ? c.dataset.label + ': ' : '') + eur.format(c.parsed.y) } },
      },
      scales: {
        x: { ticks: { color: t.text, maxRotation: 0, autoSkip: true, maxTicksLimit: 8 }, grid: { display: false } },
        y: { ticks: { color: t.text, callback: v => eur0.format(v) }, grid: { color: t.grid } },
      },
    };
    return Object.assign(o, extra || {});
  }
  function mk(id, cfg) { if (state.charts[id]) state.charts[id].destroy(); state.charts[id] = new Chart($(id).getContext('2d'), cfg); }
  function chips(id, items, current, onPick) {
    $(id).innerHTML = items.map(([k, l]) => `<button class="chip${k === current ? ' on' : ''}" data-k="${k}">${l}</button>`).join('');
    $(id).querySelectorAll('button').forEach(b => b.onclick = () => onPick(b.dataset.k));
  }
  function byYearDatasets(rows, field) {
    const years = [...new Set(rows.map(r => r.year))].sort();
    return years.map((y, i) => {
      const data = Array(12).fill(null);
      rows.filter(r => r.year === y && r[field] != null).forEach(r => { data[r.month - 1] = r[field]; });
      const last = i === years.length - 1;
      return { label: String(y), data, borderColor: PALETTE[i % PALETTE.length], backgroundColor: PALETTE[i % PALETTE.length], tension: .25, pointRadius: 2.5, borderWidth: last ? 3 : 1.8, spanGaps: false };
    }).filter(d => d.data.some(v => v != null));
  }

  function renderCharts() {
    if (!state.d || !state.n) return;
    const t = theme();
    const hist = dinHist().sort((a, b) => a.key - b.key);

    // KPIs
    if (hist.length) {
      const last = hist[hist.length - 1], prev = hist[hist.length - 2], ago = hist.find(r => r.key === last.key - 12);
      const kpi = (l, v, ref) => {
        let d = '';
        if (ref != null) { const diff = v - ref, pct = ref ? diff / Math.abs(ref) * 100 : 0; d = `<div class="d ${diff >= 0 ? 'up' : 'down'}">${diff >= 0 ? '▲' : '▼'} ${eur0.format(Math.abs(diff))} (${pct >= 0 ? '+' : ''}${pct.toFixed(1).replace('.', ',')}%)</div>`; }
        return `<div class="kpi"><div class="l">${l}</div><div class="v">${eur0.format(v)}</div>${d}</div>`;
      };
      $('kpis').innerHTML = kpi(`Total ${MC[last.month - 1]} ${last.year}`, last.total, null)
        + `<div class="kpi"><div class="l">vs. mes anterior</div><div class="v">${prev ? eur0.format(last.total - prev.total) : '—'}</div>${prev ? `<div class="d ${last.total >= prev.total ? 'up' : 'down'}">${(((last.total / prev.total) - 1) * 100).toFixed(1).replace('.', ',')}%</div>` : ''}</div>`
        + `<div class="kpi"><div class="l">vs. hace 12 meses</div><div class="v">${ago ? eur0.format(last.total - ago.total) : '—'}</div>${ago ? `<div class="d ${last.total >= ago.total ? 'up' : 'down'}">${(((last.total / ago.total) - 1) * 100).toFixed(1).replace('.', ',')}%</div>` : ''}</div>`;
    }

    // Evolución del total
    chips('chips-range', [['6', '6m'], ['12', '1a'], ['36', '3a'], ['all', 'Todo']], state.range, k => { state.range = k; renderCharts(); });
    const sl = state.range === 'all' ? hist : hist.slice(-Number(state.range));
    mk('c-total', {
      type: 'line',
      data: { labels: sl.map(lbl), datasets: [{ label: 'Total', data: sl.map(r => r.total), borderColor: t.accent, backgroundColor: t.accent + '22', fill: true, tension: .25, pointRadius: sl.length > 24 ? 0 : 3, borderWidth: 2.5 }] },
      options: baseOpts({ plugins: { legend: { display: false }, tooltip: { callbacks: { label: c => ' ' + eur.format(c.parsed.y) } } } }),
    });
    mk('c-total-year', { type: 'line', data: { labels: MC, datasets: byYearDatasets(hist, 'total') }, options: baseOpts() });

    // Desglose por cuenta, últimos 12 meses
    const win = hist.slice(-12);
    const accs = ACCOUNTS.filter(a => win.some(r => r.v[a] != null));
    const o = baseOpts(); o.scales.x.stacked = true; o.scales.y.stacked = true; o.interaction = { mode: 'index', intersect: false };
    mk('c-accounts', {
      type: 'bar',
      data: { labels: win.map(lbl), datasets: accs.map((a, i) => ({ label: a, data: win.map(r => r.v[a] ?? 0), backgroundColor: PALETTE[i % PALETTE.length] })) },
      options: o,
    });

    // Nómina
    const nom = nomHist().sort((a, b) => a.key - b.key);
    chips('chips-nom', [['sc', 'Sueldo+comida'], ['sueldo', 'Sueldo'], ['total', 'Total']], state.nomMetric, k => { state.nomMetric = k; renderCharts(); });
    mk('c-nom', { type: 'line', data: { labels: MC, datasets: byYearDatasets(nom, state.nomMetric) }, options: baseOpts() });
    const years = [...new Set(nom.map(r => r.year))].sort();
    const ob = baseOpts({ plugins: { legend: { display: false }, tooltip: { callbacks: { label: c => ' ' + eur.format(c.parsed.y) } } } });
    ob.scales.x.ticks.maxTicksLimit = 12;
    mk('c-nom-year', {
      type: 'bar',
      data: { labels: years.map(String), datasets: [{ data: years.map(y => nom.filter(r => r.year === y).reduce((s, r) => s + (r.total || 0), 0)), backgroundColor: t.accent, borderRadius: 6 }] },
      options: ob,
    });
  }

  // ---------- formularios ----------
  const FORMS = {
    dineros: { title: 'Cierre de mes', prefill: null },
    nomina: { title: 'Nómina del mes', prefill: ['Sueldo NTT', 'Comida'] },
  };
  function renderForm(kind) {
    const T = kind === 'dineros' ? state.d : state.n, host = $('form-' + kind);
    if (!T) { host.innerHTML = '<p class="hint">Cargando datos…</p>'; return; }
    const slot = nextSlot(T.rows, T.blocks);
    const lastBlock = T.blocks[T.blocks.length - 1];
    const fs = state.form[kind] || (state.form[kind] = { year: slot ? slot.block.year : lastBlock.year, m: slot ? slot.m : 11 });
    const block = T.blocks.find(b => b.year === fs.year) || lastBlock;
    const names = Object.keys(block.inputCols);
    const existing = currentValues(T.rows, block.year, fs.m, names);
    const already = names.some(n => existing[n] !== null);
    const prev = previousValues(T.rows, block.year, fs.m, names);
    const pre = FORMS[kind].prefill;
    const start = already ? existing : Object.fromEntries(names.map(n => [n, (!pre || pre.includes(n)) ? prev[n] : null]));

    host.innerHTML = `
      <h2>${FORMS[kind].title}</h2>
      <div class="row2">
        <div><label for="${kind}-y">Año</label><select id="${kind}-y">${T.blocks.map(b => `<option${b.year === block.year ? ' selected' : ''}>${b.year}</option>`).join('')}</select></div>
        <div><label for="${kind}-m">Mes</label><select id="${kind}-m">${MESES.map((m, i) => `<option value="${i}"${i === fs.m ? ' selected' : ''}>${m}</option>`).join('')}</select></div>
      </div>
      ${!slot && !already ? '<div class="note warn">Todos los meses del último año están rellenos. Para empezar un año nuevo, copia en Excel el bloque del año anterior (título, cabecera y 12 meses) debajo del último y vuelve a cargar.</div>' : ''}
      ${already ? `<div class="note warn">${MESES[fs.m]} ${block.year} ya tiene datos. Si guardas, se sobrescribirán.</div>` : '<p class="hint">Los campos vienen con los valores del mes anterior: cambia solo lo que haya variado.</p>'}
      <div class="fields">${names.map(n => `<div class="field"><label>${esc(n)}</label><input type="text" inputmode="decimal" autocomplete="off" data-h="${esc(n)}" value="${fmtInput(start[n])}"></div>`).join('')}</div>
      ${already ? `<label class="check"><input type="checkbox" id="${kind}-ow"> Confirmo que quiero sobrescribir este mes</label>` : ''}
      <button class="btn" id="${kind}-save">Guardar en Dropbox</button>
      <div id="${kind}-msg"></div>`;

    $(kind + '-y').onchange = e => { state.form[kind] = { year: Number(e.target.value), m: fs.m }; renderForm(kind); };
    $(kind + '-m').onchange = e => { state.form[kind] = { year: block.year, m: Number(e.target.value) }; renderForm(kind); };
    host.querySelectorAll('input[data-h]').forEach(inp => inp.addEventListener('input', () => {
      inp.parentNode.classList.toggle('changed', parseNum(inp.value) !== (prev[inp.dataset.h] ?? null));
    }));
    $(kind + '-save').onclick = () => onSave(kind, T, block, fs.m, names, prev, already, pre);
  }

  function msg(kind, cls, html) { $(kind + '-msg').innerHTML = html ? `<div class="note ${cls}">${html}</div>` : ''; }

  async function onSave(kind, T, block, m, names, prev, already, pre) {
    if (state.busy) return;
    const host = $('form-' + kind), vals = {};
    for (const h of names) {
      const p = parseNum(host.querySelector(`[data-h="${CSS.escape(h)}"]`).value);
      if (p === undefined) { msg(kind, 'err', `El valor de <b>${esc(h)}</b> no es un número válido.`); return; }
      vals[h] = p;
    }
    if (names.every(h => vals[h] === null)) { msg(kind, 'err', 'Introduce al menos un importe.'); return; }
    if (already && !$(kind + '-ow').checked) { msg(kind, 'err', 'Marca la casilla para confirmar que quieres sobrescribir.'); return; }
    const unchanged = already ? [] : names.filter(h => vals[h] !== null && vals[h] === prev[h] && (!pre || pre.includes(h)));

    state.busy = true; const btn = $(kind + '-save'); btn.disabled = true;
    msg(kind, 'ok', '<span class="spin"></span>Guardando en Dropbox…');
    let result = null, failure = null;
    try {
      result = await saveMonth(state.book, kind, block, m, vals);
      const bytes = await state.book.toBuffer();
      await Dbx.backup();
      const meta = await Dbx.upload(bytes, state.rev);
      state.rev = meta.rev;
    } catch (e) { failure = e; }

    if (failure) {
      state.busy = false;
      await load();                                   // descartar los cambios en memoria y releer
      renderForm(kind);
      msg(kind, 'err', esc(failure.message || String(failure)));
      return;
    }
    state.form = {};
    await refreshTables();
    state.busy = false;
    const total = result.cached.TOTAL;
    let html = `Guardado <b>${MESES[m]} ${block.year}</b>` + (total != null ? ` · TOTAL <b>${eur.format(total)}</b>` : '') + '.';
    msg(kind, 'ok', html);
    if (unchanged.length) $(kind + '-msg').insertAdjacentHTML('beforeend', `<div class="note warn">Sin cambios respecto al mes anterior: ${unchanged.map(esc).join(', ')}.</div>`);
    toast('Guardado en Dropbox ✓');
  }

  // ---------- ajustes / conexión ----------
  function renderSettings() {
    const cfg = Dbx.config(), host = $('settings');
    if (Dbx.isConnected()) {
      host.innerHTML = `
        <h2>Conectado a Dropbox</h2>
        <p class="hint">Archivo: <code>${esc(cfg.path)}</code>${state.modified ? '<br>Última modificación: ' + new Date(state.modified).toLocaleString('es-ES') : ''}</p>
        <label for="set-path">Ruta del Excel dentro de Dropbox</label>
        <input id="set-path" type="text" value="${esc(cfg.path)}" autocapitalize="off" autocorrect="off">
        <p class="hint">Se guardan copias de seguridad en la carpeta <code>Dineros_backups</code>, junto al archivo (últimas 30).</p>
        <button class="btn" id="set-save">Guardar ruta y recargar</button>
        <h3>&nbsp;</h3>
        <button class="btn sec" id="set-out">Desconectar este dispositivo</button>`;
      $('set-save').onclick = () => { Dbx.saveConfig(cfg.key, $('set-path').value); toast('Ruta guardada'); show('graf'); load(); };
      $('set-out').onclick = () => { Dbx.disconnect(); state.book = null; state.d = state.n = null; renderSettings(); };
      return;
    }
    host.innerHTML = `
      <h2>Conectar con Dropbox</h2>
      <p class="hint">Solo hay que hacerlo una vez en este dispositivo. Nada pasa por ningún servidor: la app habla directamente con tu Dropbox.</p>
      <h3>1. Crea una app en Dropbox (gratis)</h3>
      <ol class="steps">
        <li>Abre <a href="https://www.dropbox.com/developers/apps" target="_blank" rel="noopener">dropbox.com/developers/apps</a> → <b>Create app</b>.</li>
        <li><b>Scoped access</b> → <b>Full Dropbox</b> → ponle un nombre (p. ej. <i>dineros-julio</i>).</li>
        <li>Pestaña <b>Permissions</b>: marca <code>files.metadata.read</code>, <code>files.content.read</code> y <code>files.content.write</code> y pulsa <b>Submit</b>.</li>
        <li>Pestaña <b>Settings</b>: copia la <b>App key</b> y pégala aquí.</li>
      </ol>
      <label for="set-key">App key</label>
      <input id="set-key" type="text" value="${esc(cfg.key)}" autocapitalize="off" autocorrect="off" spellcheck="false">
      <div style="height:10px"></div>
      <label for="set-path">Ruta del Excel dentro de Dropbox</label>
      <input id="set-path" type="text" value="${esc(cfg.path)}" autocapitalize="off" autocorrect="off">
      <p class="hint">Si el archivo está en <code>C:\\Users\\Julio\\Dropbox\\Dineros.xlsx</code>, la ruta es <code>/Dineros.xlsx</code>.</p>
      <button class="btn" id="set-go">Continuar</button>
      <div id="set-step2"></div>`;
    $('set-go').onclick = async () => {
      const key = $('set-key').value.trim();
      if (!key) { toast('Falta la App key'); return; }
      Dbx.saveConfig(key, $('set-path').value);
      try { state.authUrl = await Dbx.startAuth(); } catch (e) { toast(e.message); return; }
      $('set-step2').innerHTML = `
        <h3>2. Autoriza el acceso</h3>
        <p class="hint">Pulsa el enlace, acepta en Dropbox y copia el código que te muestra. Después vuelve aquí.</p>
        <a class="btn" style="text-align:center;text-decoration:none" href="${esc(state.authUrl)}" target="_blank" rel="noopener">Abrir Dropbox y autorizar</a>
        <h3>3. Pega el código</h3>
        <input id="set-code" type="text" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="Código de autorización">
        <div style="height:10px"></div>
        <button class="btn" id="set-fin">Terminar conexión</button>
        <div id="set-msg"></div>`;
      $('set-fin').onclick = async () => {
        const code = $('set-code').value.trim(); if (!code) { toast('Pega el código'); return; }
        $('set-fin').disabled = true;
        try { await Dbx.finishAuth(code); toast('Conectado ✓'); show('graf'); load(); }
        catch (e) { $('set-fin').disabled = false; $('set-msg').innerHTML = `<div class="note err">${esc(e.message)}</div>`; }
      };
    };
  }

  // ---------- arranque ----------
  document.querySelectorAll('.tabs button').forEach(b => b.onclick = () => show(b.dataset.view));
  $('btn-reload').onclick = () => { if (!state.busy) load(); };
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && !state.busy && Dbx.isConnected() && Date.now() - state.loadedAt > 5 * 60 * 1000) load();
  });
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('sw.js').catch(() => { });
  }
  renderForm('dineros'); renderForm('nomina');
  if (!Dbx.config().key || !Dbx.isConnected()) show('set'); else load();
})();
