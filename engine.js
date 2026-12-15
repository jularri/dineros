/* engine.js — lee y edita Dineros.xlsx celda a celda sin tocar el resto del libro
   (tablas, gráficos, estilos y fórmulas se conservan). Requiere JSZip. */
(function (root) {
  'use strict';
  const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio',
    'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
  const SHEETS = { dineros: 'Dineros', nomina: 'Nomina' };
  const FORMULA_HEADERS = { dineros: ['COMUNES', 'TOTAL'], nomina: ['TOTAL', 'SUELDO + COMIDA'] };

  // ---------- utilidades de referencias ----------
  function colToNum(s) { let n = 0; for (const ch of s) n = n * 26 + ch.charCodeAt(0) - 64; return n; }
  function numToCol(n) { let s = ''; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; }
  const ref = (row, col) => numToCol(col) + row;
  const isYear = v => { const n = Number(v); return v !== null && v !== '' && Number.isInteger(n) && n >= 2000 && n <= 2100; };

  // Desplaza referencias relativas de una fórmula (A1 → A2 …). No toca referencias estructuradas.
  function shiftFormula(text, dr, dc) {
    return text.replace(/(^|[^A-Za-z0-9_.\[])(\$?)([A-Z]{1,3})(\$?)(\d+)(?![\d(A-Za-z])/g,
      (m, pre, d1, col, d2, row) => {
        const c = d1 ? col : numToCol(colToNum(col) + dc);
        const r = d2 ? row : String(Number(row) + dr);
        return pre + d1 + c + d2 + r;
      });
  }

  // ---------- libro ----------
  class Book {
    static async open(buffer) {
      const zip = await JSZip.loadAsync(buffer);
      const b = new Book(zip);
      await b._init();
      return b;
    }
    constructor(zip) { this.zip = zip; this.sheets = {}; this.shared = []; }

    async _init() {
      const parse = async p => new DOMParser().parseFromString(await this.zip.file(p).async('string'), 'application/xml');
      this.wbDoc = await parse('xl/workbook.xml');
      const rels = await parse('xl/_rels/workbook.xml.rels');
      const target = {};
      for (const r of rels.getElementsByTagName('Relationship')) target[r.getAttribute('Id')] = r.getAttribute('Target');
      const ss = this.zip.file('xl/sharedStrings.xml');
      if (ss) {
        const d = new DOMParser().parseFromString(await ss.async('string'), 'application/xml');
        for (const si of d.getElementsByTagNameNS(NS, 'si')) {
          let t = ''; for (const x of si.getElementsByTagNameNS(NS, 't')) t += x.textContent;
          this.shared.push(t);
        }
      }
      for (const s of this.wbDoc.getElementsByTagNameNS(NS, 'sheet')) {
        const rid = s.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
        const path = 'xl/' + target[rid].replace(/^\/?(xl\/)?/, '');
        this.sheets[s.getAttribute('name')] = { path, name: s.getAttribute('name'), doc: null };
      }
    }

    async sheet(name) {
      const sh = this.sheets[name];
      if (!sh) throw new Error('No existe la pestaña "' + name + '"');
      if (!sh.doc) {
        sh.doc = new DOMParser().parseFromString(await this.zip.file(sh.path).async('string'), 'application/xml');
        sh.dirty = false;
        indexSheet(sh);
      }
      return new Sheet(this, sh);
    }

    async toBuffer() {
      const xs = new XMLSerializer();
      const decl = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
      // Algunos navegadores ya incluyen la declaración XML al serializar: se quita para no duplicarla
      const ser = { serializeToString: d => xs.serializeToString(d).replace(/^<\?xml[^>]*\?>\s*/, '') };
      for (const sh of Object.values(this.sheets)) {
        if (sh.doc && sh.dirty) this.zip.file(sh.path, decl + ser.serializeToString(sh.doc), { createFolders: false });
      }
      // Pedir a Excel que recalcule todo al abrir y que reconstruya la cadena de cálculo
      const calc = this.wbDoc.getElementsByTagNameNS(NS, 'calcPr')[0];
      if (calc) calc.setAttribute('fullCalcOnLoad', '1');
      this.zip.file('xl/workbook.xml', decl + ser.serializeToString(this.wbDoc), { createFolders: false });
      if (this.zip.file('xl/calcChain.xml')) {
        this.zip.remove('xl/calcChain.xml');
        const rp = 'xl/_rels/workbook.xml.rels';
        const rd = new DOMParser().parseFromString(await this.zip.file(rp).async('string'), 'application/xml');
        for (const r of Array.from(rd.getElementsByTagName('Relationship'))) {
          if (/calcChain/.test(r.getAttribute('Type'))) r.parentNode.removeChild(r);
        }
        this.zip.file(rp, decl + ser.serializeToString(rd), { createFolders: false });
        const ct = '[Content_Types].xml';
        const cd = new DOMParser().parseFromString(await this.zip.file(ct).async('string'), 'application/xml');
        for (const o of Array.from(cd.getElementsByTagName('Override'))) {
          if (/calcChain/.test(o.getAttribute('PartName'))) o.parentNode.removeChild(o);
        }
        this.zip.file(ct, decl + ser.serializeToString(cd), { createFolders: false });
      }
      return this.zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE', compressionOptions: { level: 6 } });
    }
  }

  function indexSheet(sh) {
    sh.cells = new Map(); sh.maxRow = 0; sh.maxCol = 0; sh.shared = {};
    for (const row of sh.doc.getElementsByTagNameNS(NS, 'row')) {
      for (const c of row.getElementsByTagNameNS(NS, 'c')) {
        const m = /^([A-Z]+)(\d+)$/.exec(c.getAttribute('r'));
        const col = colToNum(m[1]), r = Number(m[2]);
        sh.cells.set(r + ',' + col, c);
        sh.maxRow = Math.max(sh.maxRow, r); sh.maxCol = Math.max(sh.maxCol, col);
        const f = c.getElementsByTagNameNS(NS, 'f')[0];
        if (f && f.getAttribute('t') === 'shared' && f.textContent) {
          sh.shared[f.getAttribute('si')] = { text: f.textContent, row: r, col };
        }
      }
    }
  }

  class Sheet {
    constructor(book, sh) { this.book = book; this.sh = sh; }
    get maxRow() { return this.sh.maxRow; }
    get maxCol() { return this.sh.maxCol; }
    el(r, c) { return this.sh.cells.get(r + ',' + c) || null; }

    /** Valor en caché: número, texto o null */
    val(r, c) {
      const el = this.el(r, c); if (!el) return null;
      const v = el.getElementsByTagNameNS(NS, 'v')[0];
      const t = el.getAttribute('t');
      if (t === 'inlineStr') return el.textContent.trim();
      if (!v || v.textContent === '') return null;
      if (t === 's') return this.book.shared[Number(v.textContent)] ?? null;
      if (t === 'str') return v.textContent;
      if (t === 'b') return v.textContent === '1';
      if (t === 'e') return null;
      const n = parseFloat(v.textContent);
      return Number.isNaN(n) ? null : n;
    }
    num(r, c) { const v = this.val(r, c); return typeof v === 'number' ? v : null; }
    str(r, c) { const v = this.val(r, c); return v === null ? '' : String(v).trim(); }

    /** Texto de la fórmula de una celda (resolviendo fórmulas compartidas), o null */
    formula(r, c) {
      const el = this.el(r, c); if (!el) return null;
      const f = el.getElementsByTagNameNS(NS, 'f')[0]; if (!f) return null;
      if (f.getAttribute('t') === 'shared' && !f.textContent) {
        const m = this.sh.shared[f.getAttribute('si')]; if (!m) return null;
        return shiftFormula(m.text, r - m.row, c - m.col);
      }
      return f.textContent;
    }

    _rowEl(r) {
      const sd = this.sh.doc.getElementsByTagNameNS(NS, 'sheetData')[0];
      let prev = null;
      for (const row of sd.getElementsByTagNameNS(NS, 'row')) {
        const n = Number(row.getAttribute('r'));
        if (n === r) return row;
        if (n > r) { const e = this.sh.doc.createElementNS(NS, 'row'); e.setAttribute('r', r); sd.insertBefore(e, row); return e; }
        prev = row;
      }
      const e = this.sh.doc.createElementNS(NS, 'row'); e.setAttribute('r', r); sd.appendChild(e); return e;
    }

    _cellEl(r, c) {
      let el = this.el(r, c); if (el) return el;
      const row = this._rowEl(r);
      el = this.sh.doc.createElementNS(NS, 'c');
      el.setAttribute('r', ref(r, c));
      const above = this.el(r - 1, c);                 // copiar estilo de la celda de encima
      if (above && above.getAttribute('s')) el.setAttribute('s', above.getAttribute('s'));
      let before = null;
      for (const x of row.getElementsByTagNameNS(NS, 'c')) {
        const cc = colToNum(/^[A-Z]+/.exec(x.getAttribute('r'))[0]);
        if (cc > c) { before = x; break; }
      }
      row.insertBefore(el, before);
      row.removeAttribute('spans');
      this.sh.cells.set(r + ',' + c, el);
      this.sh.maxRow = Math.max(this.sh.maxRow, r); this.sh.maxCol = Math.max(this.sh.maxCol, c);
      return el;
    }

    _clear(el, keepFormula) {
      for (const ch of Array.from(el.childNodes)) {
        if (keepFormula && ch.localName === 'f') continue;
        el.removeChild(ch);
      }
      el.removeAttribute('t');
    }

    /** Escribe un número (o vacía la celda con null) eliminando cualquier fórmula previa */
    setNumber(r, c, value) {
      const el = this._cellEl(r, c);
      this._clear(el, false);
      if (value !== null && value !== undefined) {
        const v = this.sh.doc.createElementNS(NS, 'v'); v.textContent = String(value); el.appendChild(v);
      }
      this.sh.dirty = true;
    }

    /** Actualiza solo el valor en caché de una celda con fórmula */
    setCached(r, c, value) {
      const el = this._cellEl(r, c);
      this._clear(el, true);
      if (value !== null && value !== undefined && Number.isFinite(value)) {
        const v = this.sh.doc.createElementNS(NS, 'v'); v.textContent = String(value); el.appendChild(v);
      }
      this.sh.dirty = true;
    }

    setFormula(r, c, text, cached) {
      const el = this._cellEl(r, c);
      this._clear(el, false);
      const f = this.sh.doc.createElementNS(NS, 'f'); f.textContent = text; el.appendChild(f);
      this.sh.dirty = true;
      this.setCached(r, c, cached);
    }
  }

  // ---------- estructura de bloques ----------
  function buildBlock(sh, kind, year, hr, mesCol, allowGap) {
    const cols = {}; let blanks = 0;
    for (let c = mesCol; c <= sh.maxCol; c++) {
      const name = sh.str(hr, c);
      if (!name) { blanks++; if (!allowGap || blanks >= 2) break; continue; }
      if (c !== mesCol && isYear(name)) break;
      blanks = 0; cols[name] = c;
    }
    const fh = FORMULA_HEADERS[kind];
    const isF = h => fh.includes(h.toUpperCase());
    const b = { kind, year: Number(year), headerRow: hr, mesCol, cols, row: m => hr + 1 + m };
    b.formulaCols = Object.fromEntries(Object.entries(cols).filter(([h]) => isF(h)));
    b.inputCols = Object.fromEntries(Object.entries(cols).filter(([h]) => h !== 'Mes' && !isF(h)));
    return b;
  }

  function findBlocks(sh, kind) {
    const out = [];
    if (kind === 'dineros') {
      for (let r = 1; r < sh.maxRow; r++) {
        if (isYear(sh.val(r, 1)) && sh.str(r + 1, 1) === 'Mes') out.push(buildBlock(sh, kind, sh.val(r, 1), r + 1, 1, true));
      }
    } else {
      for (let r = 1; r <= sh.maxRow; r++) for (let c = 2; c <= sh.maxCol; c++) {
        if (sh.str(r, c) === 'Mes' && isYear(sh.val(r, c - 1))) out.push(buildBlock(sh, kind, sh.val(r, c - 1), r, c, false));
      }
    }
    return out.sort((a, b) => a.year - b.year);
  }

  /** Lee una tabla: filas {year, month(1-12), v:{cabecera:número|null}, filled} */
  async function readTable(book, kind) {
    const sh = await book.sheet(SHEETS[kind]);
    const blocks = findBlocks(sh, kind);
    const rows = [];
    for (const b of blocks) for (let m = 0; m < 12; m++) {
      const r = b.row(m), v = {};
      for (const [h, c] of Object.entries(b.cols)) if (h !== 'Mes') v[h] = sh.num(r, c);
      rows.push({ year: b.year, month: m + 1, key: b.year * 12 + m, v, filled: Object.keys(b.inputCols).some(h => v[h] !== null) });
    }
    return { rows, blocks };
  }

  function nextSlot(rows, blocks) {
    const filled = rows.filter(r => r.filled);
    if (!filled.length) return blocks.length ? { block: blocks[0], m: 0 } : null;
    const last = filled.reduce((a, b) => (b.key > a.key ? b : a));
    let y = last.year, m = last.month;
    if (m === 12) { y++; m = 0; }
    const block = blocks.find(b => b.year === y);
    return block ? { block, m } : null;
  }
  function previousValues(rows, year, m, names) {
    const target = year * 12 + m;
    const prev = rows.filter(r => r.filled && r.key < target).sort((a, b) => b.key - a.key)[0];
    return Object.fromEntries(names.map(n => [n, prev ? (prev.v[n] ?? null) : null]));
  }
  function currentValues(rows, year, m, names) {
    const row = rows.find(r => r.year === year && r.month === m + 1);
    return Object.fromEntries(names.map(n => [n, row ? (row.v[n] ?? null) : null]));
  }

  // ---------- evaluador mínimo de las fórmulas de las filas ----------
  function evalFormula(sheet, block, r, text) {
    if (text == null) return null;
    let t = text;
    let bad = false;
    t = t.replace(/[A-Za-z_][\w.]*\[\[#This Row\],\[([^\]]+)\]\]/g, (m, h) => {
      const c = block.cols[h]; if (!c) { bad = true; return '0'; }
      return '(' + (sheet.num(r, c) ?? 0) + ')';
    });
    t = t.replace(/\$?([A-Z]{1,3})\$?(\d+)/g, (m, col, row) => {
      const v = sheet.val(Number(row), colToNum(col));
      return '(' + (typeof v === 'number' ? v : 0) + ')';
    });
    t = t.replace(/\bSUM\(/gi, '(');
    if (bad || !/^[\d\s+\-*/().eE]*$/.test(t) || !t.trim()) return null;
    try { const x = Function('"use strict";return (' + t + ')')(); return Number.isFinite(x) ? x : null; } catch (e) { return null; }
  }

  /**
   * Guarda los valores de entrada de un mes y recalcula las fórmulas de esa fila.
   * values: {cabecera: número|null}. Devuelve {cached: {cabecera: valor}}.
   */
  async function saveMonth(book, kind, block, m, values) {
    const sh = await book.sheet(SHEETS[kind]);
    const r = block.row(m);

    // 1. Fórmulas de la fila: copiarlas de la fila anterior si faltan
    for (const [h, c] of Object.entries(block.formulaCols)) {
      if (sh.formula(r, c)) continue;
      for (let rr = r - 1; rr > block.headerRow; rr--) {
        const f = sh.formula(rr, c);
        if (f) { sh.setFormula(r, c, shiftFormula(f, r - rr, 0), null); break; }
      }
    }
    // 2. Valores de entrada (se respeta una fórmula existente si el valor no cambia)
    for (const [h, c] of Object.entries(block.inputCols)) {
      if (!(h in values)) continue;
      const nv = values[h];
      const cur = sh.num(r, c);
      const hasF = !!sh.formula(r, c);
      if ((nv ?? null) === cur && (cur !== null || !hasF)) continue;
      sh.setNumber(r, c, nv);
    }
    // 3. Recalcular las fórmulas de la fila (de izquierda a derecha, dos pasadas)
    const cached = {};
    const ordered = Object.entries(block.formulaCols).sort((a, b) => a[1] - b[1]);
    for (let pass = 0; pass < 2; pass++) for (const [h, c] of ordered) {
      const val = evalFormula(sh, block, r, sh.formula(r, c));
      sh.setCached(r, c, val); cached[h] = val;
    }
    return { cached };
  }

  root.Engine = { MESES, SHEETS, Book, readTable, nextSlot, previousValues, currentValues, saveMonth, shiftFormula, findBlocks };
})(typeof window !== 'undefined' ? window : globalThis);
