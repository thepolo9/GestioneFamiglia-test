/* ============================================================================
   GestioneFamiglia — modulo BANCA
   Blocco D: import estratto conto, profili colonna per banca, anti-duplicato,
   abbinamento con le previsioni, categorizzazione assistita, conferma che
   congela le occorrenze, riconciliazione a tre vie con il saldo ancora.
   ========================================================================== */
(function () {
  'use strict';

  var G = window.GF;
  if (!G) { if (window.console) console.error('[banca] nucleo GF assente'); return; }

  var LS_BK = 'gf_banca_v1';
  var LS_ANAG = 'gf_classifica_v1';

  var PROFILI_DEFAULT = [
    { id: 'fineco', nome: 'Fineco · entrate/uscite separate', sep: ';', flip: false,
      map: { data: 'Data', desc: 'Descrizione', entrate: 'Entrate', uscite: 'Uscite', imp: '', segno: '', saldo: 'Saldo', valuta: '', causale: 'Causale' } },
    { id: 'intesa', nome: 'Intesa · importo con segno', sep: ';', flip: false,
      map: { data: 'Data operazione', desc: 'Descrizione', entrate: '', uscite: '', imp: 'Importo', segno: '', saldo: 'Saldo', valuta: 'Data valuta', causale: 'Causale' } },
    { id: 'generico', nome: 'Generico · Data / Descrizione / Importo', sep: ';', flip: false,
      map: { data: 'Data', desc: 'Descrizione', entrate: '', uscite: '', imp: 'Importo', segno: 'Segno', saldo: 'Saldo', valuta: '', causale: '' } }
  ];

  var BK = {
    profili: [], righe: [], imports: [],
    initialized: false, pending: null, wizard: null,
    filtroStato: 'tutti', filtroConto: 'tutti', q: '',
    toll: 0.5, giorni: 5, ricConto: 'F-COI'
  };

  /* ══════════ PERSISTENZA ══════════ */
  function load() {
    try {
      var d = JSON.parse(localStorage.getItem(LS_BK));
      if (d) {
        BK.profili = Array.isArray(d.profili) && d.profili.length ? d.profili : PROFILI_DEFAULT.slice();
        BK.righe = Array.isArray(d.righe) ? d.righe : [];
        BK.imports = Array.isArray(d.imports) ? d.imports : [];
        BK.toll = d.toll == null ? 0.5 : d.toll;
        BK.giorni = d.giorni == null ? 5 : d.giorni;
      } else BK.profili = PROFILI_DEFAULT.slice();
    } catch (e) { BK.profili = PROFILI_DEFAULT.slice(); }
  }
  function save() {
    try {
      localStorage.setItem(LS_BK, JSON.stringify({
        profili: BK.profili, righe: BK.righe.slice(-4000),
        imports: BK.imports.slice(-60), toll: BK.toll, giorni: BK.giorni
      }));
    } catch (e) {}
    pushCloud();
  }
  function pushCloud() {
    if (!G.cloud || !G.cloud.on || !G.cloud.db || G.isLocked()) return;
    try {
      G.cloud.db.collection('Banca').doc('stato').set({
        profili: BK.profili, imports: BK.imports.slice(-60),
        toll: BK.toll, giorni: BK.giorni, ts: new Date().toISOString()
      }).catch(function () {});
      var chunk = BK.righe.slice(-1200);
      G.cloud.db.collection('Banca').doc('righe').set({ righe: chunk, ts: new Date().toISOString() }).catch(function () {});
    } catch (e) {}
  }
  function attachCloud() {
    if (!G.cloud || !G.cloud.on || !G.cloud.db || G.isLocked()) return;
    try {
      G.cloud.db.collection('Banca').doc('stato').onSnapshot(function (doc) {
        if (G.isLocked()) return;
        var d = doc.data(); if (!d) { pushCloud(); return; }
        if (Array.isArray(d.profili) && d.profili.length) BK.profili = d.profili;
        if (Array.isArray(d.imports)) BK.imports = d.imports;
        if (d.toll != null) BK.toll = d.toll;
        if (d.giorni != null) BK.giorni = d.giorni;
        persistLocal(); G.refresh();
      }, function () {});
      G.cloud.db.collection('Banca').doc('righe').onSnapshot(function (doc) {
        if (G.isLocked()) return;
        var d = doc.data(); if (!d || !Array.isArray(d.righe)) return;
        var byId = {};
        BK.righe.forEach(function (r) { byId[r.id] = r; });
        d.righe.forEach(function (r) { if (!byId[r.id] || byId[r.id].stato !== 'confermato') byId[r.id] = r; });
        BK.righe = Object.keys(byId).map(function (k) { return byId[k]; });
        persistLocal(); G.refresh();
      }, function () {});
    } catch (e) {}
  }
  function persistLocal() {
    try {
      localStorage.setItem(LS_BK, JSON.stringify({
        profili: BK.profili, righe: BK.righe.slice(-4000),
        imports: BK.imports.slice(-60), toll: BK.toll, giorni: BK.giorni
      }));
    } catch (e) {}
  }

  /* ══════════ UTILITÀ ══════════ */
  function hash(s) { var h = 5381, i = s.length; while (i) h = (h * 33) ^ s.charCodeAt(--i); return (h >>> 0).toString(36); }
  function rigaHash(conto, data, imp, desc) { return hash(conto + '|' + data + '|' + (Math.round(imp * 100)) + '|' + norm(desc)); }
  function norm(s) {
    var t = String(s == null ? '' : s).toUpperCase();
    t = t.replace(/[ÀÁÂÄ]/g, 'A').replace(/[ÈÉÊË]/g, 'E').replace(/[ÌÍÎÏ]/g, 'I').replace(/[ÒÓÔÖ]/g, 'O').replace(/[ÙÚÛÜ]/g, 'U');
    t = t.replace(/[^A-Z0-9 ]/g, ' ');
    t = t.replace(/\b(SRL|SPA|SNC|SAS|SCARL|SRLS|SSD|ETS|APS)\b/g, ' ');
    t = t.replace(/\b(VIA|VLE|VIALE|PIAZZA|PZA|CORSO|STRADA|LOC|LOCALITA|FRAZ|FRAZIONE)\b[\s\S]*$/, ' ');
    t = t.replace(/\b(IT|ITA|ITALIA|EU|EUR)\b/g, ' ');
    t = t.replace(/\bN\s?\d+\b/g, ' ').replace(/\bPV\s?\d+\b/g, ' ').replace(/\d{2,}/g, ' ');
    return t.replace(/\s+/g, ' ').trim();
  }
  function anagrafica() {
    try { var d = JSON.parse(localStorage.getItem(LS_ANAG)); return d && Array.isArray(d.fornitori) ? d.fornitori : []; }
    catch (e) { return []; }
  }
  function riconosci(desc) {
    var n = norm(desc); if (!n) return null;
    var c = [];
    anagrafica().forEach(function (f) {
      [norm(f.nome)].concat((f.alias || []).map(norm)).filter(Boolean).forEach(function (a) { c.push({ f: f, a: a }); });
    });
    c.sort(function (x, y) { return y.a.length - x.a.length; });
    for (var i = 0; i < c.length; i++) if (c[i].a === n) return c[i].f;
    for (i = 0; i < c.length; i++) if (n.indexOf(c[i].a) >= 0) return c[i].f;
    for (i = 0; i < c.length; i++) if (c[i].a.indexOf(n) >= 0 && n.length >= 4) return c[i].f;
    return null;
  }
  function opts(list, sel, empty) {
    var h = empty != null ? '<option value="">' + G.esc(empty) + '</option>' : '';
    return h + list.map(function (o) {
      var v = Array.isArray(o) ? o[0] : o, l = Array.isArray(o) ? o[1] : o;
      return '<option value="' + G.esc(v) + '"' + (v === sel ? ' selected' : '') + '>' + G.esc(l) + '</option>';
    }).join('');
  }
  function catOpts(sel) { var f = G.fieldById('cat'); return opts((f && f.options) || G.TAX_CAT, sel, '— categoria —'); }
  function metOpts(sel) { var f = G.fieldById('met'); return opts((f && f.options) || G.TAX_MET, sel, '— metodo —'); }
  function contoOpts(sel) { return opts(G.CONTI.map(function (c) { return [c.id, c.id]; }), sel, ''); }
  function profiloById(id) { return BK.profili.find(function (p) { return p.id === id; }) || null; }
  function recOf(src) {
    return G.S.spese.find(function (x) { return x.id === src; }) ||
           G.S.movimenti.find(function (x) { return x.id === src; }) || null;
  }
  function statoLabel(s) { return ({ nuovo: 'Nuovo', abbinato: 'Abbinato', ignorato: 'Ignorato', confermato: 'Confermato' })[s] || s; }
  function periodoRighe(list) {
    if (!list.length) return null;
    var ds = list.map(function (r) { return r.data; }).sort();
    return { da: ds[0], a: ds[ds.length - 1] };
  }

  /* ══════════ OCCORRENZE DEL REGISTRO NEL PERIODO ══════════ */
  function previsioni(conto, da, a) {
    var ini = G.fromIso(da), fin = G.fromIso(a);
    var pad = new Date(ini.getTime() - BK.giorni * 86400000);
    var pad2 = new Date(fin.getTime() + BK.giorni * 86400000);
    return G.occurrences(conto, pad, pad2, { ignoreFilters: true });
  }
  function candidati(r, used) {
    var prev = previsioni(r.conto, r.data, r.data);
    var out = [];
    prev.forEach(function (o) {
      if (used && used[o.key]) return;
      var dd = Math.abs(G.fromIso(r.data) - o.data) / 86400000;
      var di = Math.abs(Math.abs(r.imp) - Math.abs(o.val));
      if (dd <= BK.giorni && di <= BK.toll) out.push({ o: o, dd: Math.round(dd), di: di });
    });
    out.sort(function (x, y) { return (x.dd + x.di) - (y.dd + y.di); });
    return out;
  }
  function abbina() {
    var used = {};
    BK.righe.forEach(function (r) { if (r.stato === 'confermato' && r.match) used[r.match.key] = true; });
    var proposals = 0, multi = 0;
    BK.righe.filter(function (r) { return r.stato === 'nuovo' || r.stato === 'abbinato'; })
      .sort(function (a, b) { return a.data < b.data ? -1 : 1; })
      .forEach(function (r) {
        var c = candidati(r, used);
        r.cand = c.map(function (x) { return { key: x.o.key, kind: x.o.kind, src: x.o.src, ym: x.o.ym, col: x.o.col, nome: x.o.nome, val: x.o.val, data: G.iso(x.o.data), dd: x.dd, di: x.di }; });
        if (c.length === 1) {
          r.match = { key: c[0].o.key, kind: c[0].o.kind, src: c[0].o.src, ym: c[0].o.ym, col: c[0].o.col };
          r.stato = 'abbinato'; used[c[0].o.key] = true; proposals++;
        } else {
          r.match = null; r.stato = 'nuovo';
          if (c.length > 1) multi++;
        }
      });
    return { proposals: proposals, multi: multi };
  }
  function categorizza() {
    var n = 0;
    BK.righe.forEach(function (r) {
      if (r.stato === 'confermato' || r.stato === 'ignorato') return;
      var f = riconosci(r.desc);
      if (f) {
        r.forn = f.nome;
        if (!r.cat && !f.multi && f.cat) { r.cat = f.cat; n++; }
        if (!r.met && f.met) r.met = f.met;
        if (f.detraibile && !r.detr) r.detr = 'Sì';
      }
      if (!r.cat && r.match) {
        var rec = recOf(r.match.src);
        if (rec && rec.extra && rec.extra.cat && rec.extra.cat !== 'Contenitore') { r.cat = rec.extra.cat; n++; }
        if (rec && rec.extra && rec.extra.met && !r.met) r.met = rec.extra.met;
      }
    });
    return n;
  }

  /* ══════════ STILI ══════════ */
  function injectStyle() {
    if (document.getElementById('bk-style')) return;
    var s = document.createElement('style');
    s.id = 'bk-style';
    s.textContent = [
      '.tag.bk-c{color:var(--green);border-style:solid;font-weight:700}',
      '.bk-line{font-size:9.5px;display:block;color:var(--faint)}',
      '.bk-stat{display:grid;grid-template-columns:repeat(5,1fr);gap:8px;margin:10px 0}',
      '.bk-stat .t{background:var(--surface2);border:1px solid var(--line2);border-radius:10px;padding:8px 10px}',
      '.bk-stat .t small{display:block;font-size:9.5px;text-transform:uppercase;letter-spacing:.6px;color:var(--faint);font-weight:600}',
      '.bk-stat .t b{font-family:var(--disp);font-size:15px;font-variant-numeric:tabular-nums}',
      '.bk-row{display:grid;grid-template-columns:20px 84px 1fr 100px 122px 122px 108px;gap:6px;align-items:center;border:1px solid var(--line);border-radius:9px;padding:6px 8px;margin-bottom:5px;background:var(--surface2);font-size:11.5px}',
      '.bk-row input,.bk-row select{padding:4px 6px;font-size:11.5px;border-radius:7px}',
      '.bk-row .d{font-family:var(--mono);font-size:10.5px;color:var(--muted)}',
      '.bk-row .nm{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600}',
      '.bk-row .nm small{display:block;font-weight:400;color:var(--faint);font-size:9.5px}',
      '.bk-row .v{text-align:right;font-family:var(--disp);font-weight:700;font-variant-numeric:tabular-nums}',
      '.bk-row.head{background:none;border:0;font-size:9.5px;text-transform:uppercase;letter-spacing:.5px;color:var(--faint);font-weight:600;padding:2px 8px}',
      '.bk-row.s-abbinato{border-color:rgba(0,168,120,.5)}',
      '.bk-row.s-confermato{opacity:.62}',
      '.bk-row.s-ignorato{opacity:.45}',
      '.bk-row.miss{border-color:rgba(139,92,246,.6);background:rgba(139,92,246,.07)}',
      '.bk-badge{font-size:9px;padding:1px 6px;border-radius:999px;border:1px solid currentColor;margin-left:5px}',
      '.bk-badge.nuovo{color:var(--info)}.bk-badge.abbinato{color:var(--green)}',
      '.bk-badge.ignorato{color:var(--faint)}.bk-badge.confermato{color:var(--gray)}',
      '.bk-warn{border:1px solid rgba(255,176,32,.4);background:rgba(255,176,32,.08);border-radius:10px;padding:8px 10px;font-size:11.5px;color:var(--warn);margin-bottom:8px}',
      '.bk-ok{border:1px solid rgba(61,220,132,.4);background:rgba(61,220,132,.08);border-radius:10px;padding:8px 10px;font-size:11.5px;color:var(--ok);margin-bottom:8px}',
      '.bk-empty{padding:22px 12px;text-align:center;color:var(--faint);font-size:12px}',
      '.bk-bar{display:flex;gap:8px;align-items:center;flex-wrap:wrap;background:rgba(47,123,255,.10);border:1px solid rgba(47,123,255,.35);border-radius:12px;padding:7px 10px;margin-bottom:10px}',
      '.bk-map{display:grid;grid-template-columns:130px 1fr;gap:6px 10px;align-items:center;font-size:11.5px;margin-bottom:6px}',
      '.bk-prof{border:1px solid var(--line);border-radius:12px;padding:10px 12px;margin-bottom:8px;background:var(--surface2)}',
      '.bk-prof .hd{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:8px}',
      '.bk-prof .hd b{font-family:var(--disp);font-size:14px}',
      '.bk-tb{width:100%;border-collapse:collapse;font-size:11.5px}',
      '.bk-tb th{text-align:left;padding:5px 7px;font-size:9.5px;text-transform:uppercase;letter-spacing:.5px;color:var(--faint);border-bottom:1px solid var(--line2)}',
      '.bk-tb td{padding:5px 7px;border-bottom:1px solid var(--line);font-variant-numeric:tabular-nums}',
      '.bk-tb td.n{text-align:right}',
      '.bk-three{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin:10px 0}',
      '.bk-three .col{border:1px solid var(--line2);border-radius:12px;padding:10px;background:var(--surface2)}',
      '.bk-three .col h4{font-family:var(--disp);font-size:12px;text-transform:uppercase;letter-spacing:.5px;margin-bottom:6px}',
      '.bk-three .col .big{font-family:var(--disp);font-size:18px;font-weight:700}',
      '.bk-mini{font-size:11px;padding:4px 0;border-bottom:1px dashed var(--line);display:flex;gap:8px}',
      '.bk-mini:last-child{border-bottom:0}',
      '.bk-mini span:last-child{margin-left:auto;font-variant-numeric:tabular-nums}',
      '@media (max-width:900px){.bk-row{grid-template-columns:20px 80px 1fr 92px}.bk-row .bk-c3{grid-column:2/-1}.bk-row.head{display:none}.bk-stat{grid-template-columns:1fr 1fr}.bk-three{grid-template-columns:1fr}}'
    ].join('\n');
    document.head.appendChild(s);
  }

  /* ══════════ PARSER ══════════ */
  function rilevaProfilo(head, sep) {
    var l = head.map(function (h) { return h.toLowerCase(); });
    function has(k) { return l.some(function (h) { return h.indexOf(k) >= 0; }); }
    if (has('entrat') && has('uscit')) return JSON.parse(JSON.stringify(BK.profili.find(function (p) { return p.id === 'fineco'; }) || PROFILI_DEFAULT[0]));
    if (has('data operazione') || has('data valuta')) return JSON.parse(JSON.stringify(BK.profili.find(function (p) { return p.id === 'intesa'; }) || PROFILI_DEFAULT[1]));
    var g = JSON.parse(JSON.stringify(PROFILI_DEFAULT[2])); g.sep = sep; return g;
  }
  function idxOf(head, name) {
    if (!name) return -1;
    var n = String(name).toLowerCase();
    var k = head.findIndex(function (h) { return h.toLowerCase() === n; });
    if (k >= 0) return k;
    return head.findIndex(function (h) { return h.toLowerCase().indexOf(n) >= 0; });
  }
  function parse(txt, prof, conto, flip) {
    if (txt.charCodeAt(0) === 0xFEFF) txt = txt.slice(1);
    var righe = txt.split(/\r?\n/).map(function (r) { return r.trim().replace(/^"|"$/g, ''); }).filter(Boolean);
    var hi = righe.findIndex(function (r) {
      var l = r.toLowerCase();
      return l.indexOf('data') >= 0 && (l.indexOf('import') >= 0 || l.indexOf('entrat') >= 0 || l.indexOf('uscit') >= 0);
    });
    if (hi < 0) return { err: 'Intestazione non trovata: servono almeno una colonna Data e una di Importo (o Entrate/Uscite).' };
    var sep = prof && prof.sep ? prof.sep : (righe[hi].indexOf(';') >= 0 ? ';' : (righe[hi].indexOf('\t') >= 0 ? '\t' : ','));
    var head = righe[hi].split(sep).map(function (h) { return h.replace(/"/g, '').trim(); });
    var p = prof || rilevaProfilo(head, sep);
    var m = p.map || {};
    var iD = idxOf(head, m.data), iX = idxOf(head, m.desc), iI = idxOf(head, m.imp),
        iE = idxOf(head, m.entrate), iU = idxOf(head, m.uscite), iS = idxOf(head, m.segno),
        iSal = idxOf(head, m.saldo), iV = idxOf(head, m.valuta), iC = idxOf(head, m.causale);
    if (iD < 0) return { err: 'Colonna Data non individuata: scegli il profilo giusto o mappa le colonne.', head: head, sep: sep };
    if (iI < 0 && iE < 0 && iU < 0) return { err: 'Nessuna colonna Importo / Entrate / Uscite individuata.', head: head, sep: sep };
    function get(c, i) { return i >= 0 && i < c.length ? c[i].replace(/"/g, '').trim() : ''; }
    var out = [], scartate = 0, saldoFinale = null, dataSaldo = null;
    for (var r = hi + 1; r < righe.length; r++) {
      var line = righe[r]; if (line.charAt(0) === '#') continue;
      var c = line.split(sep);
      var d = G.parseData(get(c, iD));
      if (!d) { scartate++; continue; }
      var imp;
      if (iI >= 0) imp = G.parseImporto(get(c, iI));
      else {
        var e = G.parseImporto(get(c, iE)) || 0, u = G.parseImporto(get(c, iU)) || 0;
        imp = Math.abs(e) - Math.abs(u);
      }
      if (isNaN(imp)) { scartate++; continue; }
      var segno = get(c, iS).toLowerCase();
      if (segno && (segno.indexOf('dare') >= 0 || segno === '-' || segno.indexOf('uscit') >= 0 || segno === 'd')) imp = -Math.abs(imp);
      if (segno && (segno.indexOf('avere') >= 0 || segno === '+' || segno.indexOf('entrat') >= 0 || segno === 'a')) imp = Math.abs(imp);
      if (flip) imp = -imp;
      var sal = G.parseImporto(get(c, iSal));
      if (!isNaN(sal)) { saldoFinale = sal; dataSaldo = G.iso(d); }
      var desc = get(c, iX) || get(c, iC) || '(senza descrizione)';
      out.push({
        id: G.uid(), conto: conto, data: G.iso(d),
        valuta: get(c, iV) ? G.iso(G.parseData(get(c, iV)) || d) : '',
        imp: Math.round(imp * 100) / 100, desc: desc, causale: get(c, iC),
        saldo: isNaN(sal) ? null : sal,
        stato: 'nuovo', match: null, cand: [],
        cat: '', met: '', int: '', detr: '', doc: '', forn: '', nota: ''
      });
    }
    if (!out.length) return { err: 'Nessuna riga leggibile nel file.', head: head, sep: sep };
    out.sort(function (a, b) { return a.data < b.data ? -1 : 1; });
    return { rows: out, scartate: scartate, head: head, sep: sep, profilo: p, saldo: saldoFinale, dataSaldo: dataSaldo };
  }

  /* ══════════ HOOK ══════════ */
  G.on('row.tags', function (o) {
    var r = recOf(o.src);
    if (!r || !r.extra || !r.extra.conf) return [];
    var k = o.ym || 'uni';
    if (!r.extra.conf[k]) return [];
    return ['<span class="tag bk-c" title="Importo e data confermati dall\'estratto conto">🏦</span>'];
  });
  G.on('row.extra', function (o) {
    var r = recOf(o.src);
    if (!r || !r.extra || !r.extra.conf) return [];
    var k = o.ym || 'uni';
    if (!r.extra.conf[k]) return [];
    return ['<small class="bk-line">🏦 confermato da estratto conto · bloccato</small>'];
  });
  G.on('toolbar.buttons', function () {
    var n = BK.righe.filter(function (r) { return r.stato === 'nuovo' || r.stato === 'abbinato'; }).length;
    return '<button id="bkBtn" title="Estratto conto bancario: import, abbinamento, riconciliazione">🏦 <span class="t">Estratto</span> <b>' + G.fmtInt(n) + '</b></button>';
  });
  G.on('lifecycle.unlock', function () { setTimeout(attachCloud, 1500); });
  G.on('lifecycle.cloudReady', function () { setTimeout(attachCloud, 900); });

  /* ══════════ PANNELLO: WIZARD IMPORT ══════════ */
  function panelWiz() {
    var w = BK.wizard || { conto: 'F-COI', prof: '', flip: false, res: null, file: '', saldo: '' };
    var res = w.res;
    var nuovi = 0, dup = 0;
    if (res && res.rows) {
      var seen = {};
      BK.righe.forEach(function (r) { seen[r.hash] = true; });
      res.rows.forEach(function (r) { if (seen[rigaHash(r.conto, r.data, r.imp, r.desc)]) dup++; else nuovi++; });
    }
    var prev = res && res.rows ? res.rows.slice(0, 12).map(function (r) {
      return '<tr><td>' + G.dmy(G.fromIso(r.data)) + '</td><td>' + G.esc(r.desc) + '</td>' +
        '<td class="n ' + (r.imp < 0 ? 'neg' : 'pos') + '">' + G.money(r.imp) + '</td>' +
        '<td class="n">' + (r.saldo == null ? '—' : G.money(r.saldo)) + '</td></tr>';
    }).join('') : '';
    return '<div class="modal" id="mBkWiz"><div class="mcard wide">' +
      '<h2>Importa estratto conto <button class="icon x" data-close title="Chiudi">✕</button></h2>' +
      '<p class="note">L\'estratto è la <b>realtà bancaria</b>: dopo la conferma vince sulle previsioni. Le righe abbinate aggiornano importo e data della voce esistente e la bloccano; quelle senza corrispondenza diventano movimenti una tantum.</p>' +
      '<div class="fgrid">' +
      '<div class="field"><label>Conto</label><select id="bkWConto">' + contoOpts(w.conto) + '</select></div>' +
      '<div class="field"><label>Profilo colonne</label><select id="bkWProf">' +
      opts(BK.profili.map(function (p) { return [p.id, p.nome]; }), w.prof, 'Auto-rileva dal file') + '</select></div>' +
      '<div class="field"><label>File CSV</label><button class="mini primary" id="bkWFile" style="width:100%">⬇ Scegli file</button></div>' +
      '<div class="field"><label>Saldo finale (se non è nel file)</label><input type="number" id="bkWSaldo" step="0.01" value="' + G.esc(w.saldo) + '" placeholder="1250,00"></div>' +
      '</div>' +
      '<label class="switch" style="margin:8px 0"><input type="checkbox" id="bkWFlip"' + (w.flip ? ' checked' : '') + '><span class="track"></span><span class="sl">Inverti il segno degli importi</span></label>' +
      '<input type="file" id="bkWInput" accept=".csv,.txt" class="hide">' +
      (w.file ? '<p class="note">File: <b>' + G.esc(w.file) + '</b>' + (res && res.profilo ? ' · profilo «' + G.esc(res.profilo.nome) + '» · separatore «' + G.esc(res.sep) + '»' : '') + '</p>' : '') +
      (res && res.err ? '<div class="bk-warn">' + G.esc(res.err) + (res.head ? '<br>Colonne lette: ' + G.esc(res.head.join(' | ')) : '') + '</div>' : '') +
      (res && res.rows ? '<div class="bk-stat">' +
        '<div class="t"><small>Righe lette</small><b>' + G.fmtInt(res.rows.length) + '</b></div>' +
        '<div class="t"><small>Nuove</small><b class="pos">' + G.fmtInt(nuovi) + '</b></div>' +
        '<div class="t"><small>Già presenti</small><b class="' + (dup ? 'tra' : '') + '">' + G.fmtInt(dup) + '</b></div>' +
        '<div class="t"><small>Scartate</small><b>' + G.fmtInt(res.scartate || 0) + '</b></div>' +
        '<div class="t"><small>Saldo rilevato</small><b>' + (res.saldo == null ? '—' : G.money(res.saldo)) + '</b></div>' +
        '</div>' : '') +
      (prev ? '<div style="max-height:26vh;overflow:auto;margin-top:8px"><table class="bk-tb"><tr><th>Data</th><th>Descrizione</th><th class="n">Importo</th><th class="n">Saldo</th></tr>' + prev + '</table></div>' : '') +
      (res && res.rows && res.rows.length > 12 ? '<p class="note">Anteprima delle prime 12 righe su ' + res.rows.length + '.</p>' : '') +
      '<div class="mfoot"><button id="bkWProf2">⚙ Profili colonna</button><button data-close>Annulla</button>' +
      '<button class="primary" id="bkWGo"' + (res && res.rows ? '' : ' disabled') + '>✓ Importa e abbinа</button></div>' +
      '</div></div>';
  }

  /* ══════════ PANNELLO: RIGHE ══════════ */
  function righeFiltrate() {
    var list = BK.righe.slice();
    if (BK.filtroStato !== 'tutti') list = list.filter(function (r) { return r.stato === BK.filtroStato; });
    if (BK.filtroConto !== 'tutti') list = list.filter(function (r) { return r.conto === BK.filtroConto; });
    if (BK.q) { var q = BK.q.toLowerCase(); list = list.filter(function (r) { return String(r.desc).toLowerCase().indexOf(q) >= 0; }); }
    return list.sort(function (a, b) { return a.data < b.data ? 1 : -1; });
  }
  function panelRighe() {
    var list = righeFiltrate();
    var counts = { nuovo: 0, abbinato: 0, ignorato: 0, confermato: 0 };
    BK.righe.forEach(function (r) { counts[r.stato] = (counts[r.stato] || 0) + 1; });
    var miss = list.filter(function (r) { return (r.stato === 'nuovo' || r.stato === 'abbinato') && !r.cat; }).length;
    var rows = list.slice(0, 400).map(function (r) {
      var m = r.match ? recOf(r.match.src) : null;
      var candTxt = r.cand && r.cand.length > 1 ? '<small>' + r.cand.length + ' candidati: scegli</small>' : (m ? '<small>↔ ' + G.esc(m.nome) + (r.match.ym ? ' · ' + r.match.ym : '') + '</small>' : '<small>nessuna corrispondenza</small>');
      var optsCand = '<option value="">— nessuna (nuova spesa) —</option>' + (r.cand || []).map(function (c) {
        return '<option value="' + G.esc(c.key) + '"' + (r.match && r.match.key === c.key ? ' selected' : '') + '>' +
          G.esc(c.nome) + ' · ' + G.dmy(G.fromIso(c.data)) + ' · ' + G.money(c.val) + ' (Δ' + c.dd + 'gg / ' + G.money(c.di) + ')</option>';
      }).join('');
      var locked = r.stato === 'confermato' || r.stato === 'ignorato';
      return '<div class="bk-row s-' + r.stato + (r.cat || locked ? '' : ' miss') + '" data-rid="' + G.esc(r.id) + '">' +
        '<input type="checkbox" class="bk-ck" data-id="' + G.esc(r.id) + '"' + (locked ? ' disabled' : '') + ' style="accent-color:var(--blue)">' +
        '<span class="d">' + G.dmy(G.fromIso(r.data)) + '<br><span style="font-size:9px">' + G.esc(r.conto) + '</span></span>' +
        '<span class="nm">' + G.esc(r.desc) + '<span class="bk-badge ' + r.stato + '">' + statoLabel(r.stato) + '</span>' +
        (r.forn ? '<small>🏪 ' + G.esc(r.forn) + '</small>' : candTxt) + '</span>' +
        '<span class="v ' + (r.imp < 0 ? 'neg' : 'pos') + '">' + G.money(r.imp) + '</span>' +
        '<select class="bk-match bk-c3"' + (locked ? ' disabled' : '') + '>' + optsCand + '</select>' +
        '<select class="bk-cat bk-c3"' + (locked ? ' disabled' : '') + '>' + catOpts(r.cat) + '</select>' +
        '<span class="bk-c3" style="display:flex;gap:4px;justify-content:flex-end">' +
        (locked ? '<button class="mini bk-undo" title="Riapri la riga">↺</button>'
                : '<button class="mini bk-ign" title="Ignora">⊘</button>') +
        '</span></div>';
    }).join('');
    return '<div class="modal" id="mBkRighe"><div class="mcard wide">' +
      '<h2>Estratto conto · righe <button class="icon x" data-close title="Chiudi">✕</button></h2>' +
      '<div class="bk-stat">' +
      '<div class="t"><small>Nuove</small><b class="' + (counts.nuovo ? 'tra' : '') + '">' + G.fmtInt(counts.nuovo) + '</b></div>' +
      '<div class="t"><small>Abbinate</small><b class="pos">' + G.fmtInt(counts.abbinato) + '</b></div>' +
      '<div class="t"><small>Ignorate</small><b>' + G.fmtInt(counts.ignorato) + '</b></div>' +
      '<div class="t"><small>Confermate</small><b>' + G.fmtInt(counts.confermato) + '</b></div>' +
      '<div class="t"><small>Senza categoria</small><b class="' + (miss ? 'tra' : 'pos') + '">' + G.fmtInt(miss) + '</b></div>' +
      '</div>' +
      '<div class="bk-bar">' +
      '<button class="primary" id="bkImp">⬇ Importa estratto</button>' +
      '<button id="bkAbb">↔ Riabbinа</button>' +
      '<button id="bkCat">✦ Categorizza</button>' +
      '<button id="bkRic">⚖ Riconciliazione</button>' +
      '<button id="bkProf">⚙ Profili</button>' +
      '<button id="bkStor">🗒 Storico</button>' +
      '<button id="bkExp">⬆ Esporta</button>' +
      '</div>' +
      '<div class="an-controls">' +
      '<div class="search" style="max-width:200px"><span class="mag">⌕</span><input type="text" id="bkQ" value="' + G.esc(BK.q) + '" placeholder="Cerca descrizione…"></div>' +
      '<span class="lbl">Stato</span><select id="bkFS">' + opts([['tutti', 'Tutti'], ['nuovo', 'Nuovo'], ['abbinato', 'Abbinato'], ['ignorato', 'Ignorato'], ['confermato', 'Confermato']], BK.filtroStato, '') + '</select>' +
      '<span class="lbl">Conto</span><select id="bkFC">' + opts([['tutti', 'Tutti']].concat(G.CONTI.map(function (c) { return [c.id, c.id]; })), BK.filtroConto, '') + '</select>' +
      '<span class="lbl">Tolleranza €</span><input type="number" id="bkToll" step="0.01" min="0" value="' + BK.toll + '" style="width:82px">' +
      '<span class="lbl">Giorni</span><input type="number" id="bkGg" step="1" min="0" max="31" value="' + BK.giorni + '" style="width:66px">' +
      '<button class="mini" id="bkReset">✕ Reset filtri</button>' +
      '</div>' +
      '<div class="bk-bar" style="background:rgba(139,92,246,.10);border-color:rgba(139,92,246,.4)">' +
      '<b id="bkSelN">0</b> selezionate' +
      '<select id="bkBulkCat">' + catOpts('') + '</select>' +
      '<select id="bkBulkMet">' + metOpts('') + '</select>' +
      '<button class="mini" id="bkBulkGo">⚙ Applica</button>' +
      '<button class="mini" id="bkSelAll">Seleziona visibili</button>' +
      '<button class="mini" id="bkBulkIgn">⊘ Ignora</button>' +
      '<button class="mini ghost" id="bkSelNone">✕</button>' +
      '</div>' +
      (miss ? '<div class="bk-warn">' + G.fmtInt(miss) + ' righe attive senza categoria: la conferma è bloccata finché non le assegni.</div>' : '') +
      '<div class="bk-row head"><span></span><span>Data</span><span>Descrizione</span><span>Importo</span><span>Abbinamento</span><span>Categoria</span><span></span></div>' +
      '<div style="max-height:40vh;overflow-y:auto">' + (rows || '<div class="bk-empty">Nessuna riga: importa un estratto per iniziare.</div>') + '</div>' +
      (list.length > 400 ? '<p class="note">Mostrate 400 righe su ' + list.length + ': usa i filtri per restringere.</p>' : '') +
      '<div class="mfoot"><button data-close>Chiudi</button>' +
      '<button class="primary" id="bkConfirm"' + (miss ? ' disabled' : '') + '>✓ Conferma abbinamenti e nuove spese</button></div>' +
      '</div></div>';
  }

  /* ══════════ PANNELLO: PROFILI ══════════ */
  function panelProf() {
    var rows = BK.profili.map(function (p) {
      function inp(k, ph) {
        return '<div class="bk-map"><span>' + ph + '</span><input type="text" class="bk-pm" data-k="' + k + '" value="' + G.esc(p.map[k] || '') + '" placeholder="nome colonna"></div>';
      }
      return '<div class="bk-prof" data-pid="' + G.esc(p.id) + '">' +
        '<div class="hd"><input type="text" class="bk-pn" value="' + G.esc(p.nome) + '" style="flex:1;min-width:180px">' +
        '<select class="bk-ps" style="width:70px">' + opts([[';', ';'], [',', ','], ['\t', 'TAB']], p.sep, '') + '</select>' +
        '<label class="switch"><input type="checkbox" class="bk-pf"' + (p.flip ? ' checked' : '') + '><span class="track"></span><span class="sl">inverti segno</span></label>' +
        '<button class="mini danger bk-pdel">✕</button></div>' +
        inp('data', 'Data') + inp('desc', 'Descrizione') + inp('imp', 'Importo') +
        inp('entrate', 'Entrate') + inp('uscite', 'Uscite') + inp('segno', 'Segno') +
        inp('saldo', 'Saldo') + inp('valuta', 'Data valuta') + inp('causale', 'Causale') +
        '</div>';
    }).join('');
    return '<div class="modal" id="mBkProf"><div class="mcard wide">' +
      '<h2>Profili colonna per banca <button class="icon x" data-close title="Chiudi">✕</button></h2>' +
      '<p class="note">Mappi una volta il formato della tua banca, poi importi in due clic. Lascia vuoti i campi che il file non ha. Se il file ha Entrate e Uscite separate, compila quelle e lascia vuoto «Importo».</p>' +
      '<div class="mfoot" style="justify-content:flex-start"><button class="primary" id="bkPAdd">＋ Nuovo profilo</button>' +
      '<button id="bkPSave">💾 Salva profili</button><button id="bkPReset">↺ Ripristina predefiniti</button></div>' +
      '<div style="max-height:46vh;overflow-y:auto">' + rows + '</div>' +
      '<div class="mfoot"><button class="primary" data-close>Chiudi</button></div>' +
      '</div></div>';
  }

  /* ══════════ PANNELLO: RICONCILIAZIONE ══════════ */
  function panelRic() {
    var conto = BK.ricConto;
    var righe = BK.righe.filter(function (r) { return r.conto === conto && r.stato !== 'ignorato'; });
    var per = periodoRighe(righe) || { da: G.iso(new Date(new Date().getFullYear(), new Date().getMonth(), 1)), a: G.iso(new Date()) };
    var prev = G.occurrences(conto, G.fromIso(per.da), G.fromIso(per.a), { ignoreFilters: true });
    var matched = {};
    righe.forEach(function (r) { if (r.match) matched[r.match.key] = r; });
    var nonAddeb = prev.filter(function (o) { return !matched[o.key]; });
    var imprev = righe.filter(function (r) { return !r.match; });
    var saldoBanca = null, dataSaldo = per.a;
    righe.forEach(function (r) { if (r.saldo != null && r.data <= dataSaldo) { saldoBanca = r.saldo; dataSaldo = r.data; } });
    var previsto = G.calcSaldo(conto, G.fromIso(per.da), G.fromIso(dataSaldo));
    var delta = (saldoBanca != null && previsto != null) ? saldoBanca - previsto : null;
    var totPrev = prev.reduce(function (a, o) { return a + o.val; }, 0);
    var totReale = righe.reduce(function (a, r) { return a + r.imp; }, 0);
    function mini(list, fn) {
      return list.slice(0, 12).map(fn).join('') || '<div class="bk-empty" style="padding:10px">Nessuna voce.</div>';
    }
    return '<div class="modal" id="mBkRic"><div class="mcard wide">' +
      '<h2>Riconciliazione a tre vie <button class="icon x" data-close title="Chiudi">✕</button></h2>' +
      '<p class="note">Previsto (registro) ↔ Reale (estratto) ↔ Saldo banca. Quando i tre tornano sei allineato; quando non tornano, qui vedi <b>quale dei tre</b> non torna.</p>' +
      '<div class="an-controls"><span class="lbl">Conto</span><select id="bkRicConto">' + contoOpts(conto) + '</select>' +
      '<span class="lbl">Periodo rilevato</span><span class="note" style="padding:5px 9px">' + G.dmy(G.fromIso(per.da)) + ' → ' + G.dmy(G.fromIso(per.a)) + '</span>' +
      '<button class="mini" id="bkRicBack">← Righe</button></div>' +
      '<div class="bk-three">' +
      '<div class="col"><h4>📒 Previsto</h4><div class="big ' + (totPrev < 0 ? 'neg' : 'pos') + '">' + G.money(totPrev) + '</div>' +
      '<div style="font-size:11px;color:var(--muted);margin-top:4px">' + G.fmtInt(prev.length) + ' movimenti nel registro</div></div>' +
      '<div class="col"><h4>🏦 Reale</h4><div class="big ' + (totReale < 0 ? 'neg' : 'pos') + '">' + G.money(totReale) + '</div>' +
      '<div style="font-size:11px;color:var(--muted);margin-top:4px">' + G.fmtInt(righe.length) + ' righe di estratto</div></div>' +
      '<div class="col"><h4>⚖ Saldo</h4><div class="big ' + (delta == null ? '' : (Math.abs(delta) < 0.02 ? 'pos' : 'neg')) + '">' +
      (delta == null ? '—' : G.money(delta)) + '</div>' +
      '<div style="font-size:11px;color:var(--muted);margin-top:4px">' +
      (saldoBanca == null ? 'saldo banca non disponibile' : 'banca ' + G.money(saldoBanca) + ' · previsto ' + (previsto == null ? '—' : G.money(previsto))) + '</div></div>' +
      '</div>' +
      (delta != null && Math.abs(delta) >= 0.02
        ? '<div class="bk-warn">Il saldo non torna di ' + G.money(delta) + '. Cause tipiche: movimenti non ancora registrati, spese impreviste qui a destra, oppure l\'ancora del conto è più vecchia di questo estratto.</div>'
        : (delta != null ? '<p class="bk-ok">Il saldo banca coincide con il saldo calcolato: conto riconciliato.</p>' : '')) +
      (previsto == null ? '<div class="bk-warn">Nessun saldo iniziale impostato per ' + G.esc(conto) + ': il confronto con la banca non è calcolabile. Impostalo dalla card del conto.</div>' : '') +
      '<div class="bk-three">' +
      '<div class="col"><h4>Previsto non addebitato</h4>' +
      mini(nonAddeb, function (o) { return '<div class="bk-mini"><span>' + G.esc(o.nome) + '<br><small style="color:var(--faint)">' + G.dmy(o.data) + '</small></span><span class="' + (o.val < 0 ? 'neg' : 'pos') + '">' + G.money(o.val) + '</span></div>'; }) +
      (nonAddeb.length ? '<p class="note" style="margin-top:6px">Possibile slittamento della banca, o addebito fuori dal periodo importato.</p>' : '') + '</div>' +
      '<div class="col"><h4>Reale imprevisto</h4>' +
      mini(imprev, function (r) { return '<div class="bk-mini"><span>' + G.esc(r.desc) + '<br><small style="color:var(--faint)">' + G.dmy(G.fromIso(r.data)) + '</small></span><span class="' + (r.imp < 0 ? 'neg' : 'pos') + '">' + G.money(r.imp) + '</span></div>'; }) +
      (imprev.length ? '<p class="note" style="margin-top:6px">Alla conferma diventano movimenti una tantum.</p>' : '') + '</div>' +
      '<div class="col"><h4>Azioni</h4>' +
      (saldoBanca != null ? '<button class="mini primary" id="bkRicAnc" data-saldo="' + saldoBanca + '" data-data="' + dataSaldo + '" style="width:100%;margin-bottom:6px">⚓ Aggiorna ancora a ' + G.money(saldoBanca) + '</button>' : '') +
      '<button class="mini" id="bkRicExp" style="width:100%;margin-bottom:6px">⬆ Esporta riconciliazione</button>' +
      '<p class="note">L\'ancora viene portata al saldo banca del ' + (saldoBanca != null ? G.dmy(G.fromIso(dataSaldo)) : '—') + ': da lì in avanti il calcolo riparte dalla realtà.</p></div>' +
      '</div>' +
      '<div class="mfoot"><button class="primary" data-close>Chiudi</button></div>' +
      '</div></div>';
  }

  /* ══════════ PANNELLO: STORICO ══════════ */
  function panelStor() {
    var rows = BK.imports.slice().reverse().map(function (i) {
      var n = BK.righe.filter(function (r) { return r.importId === i.id; }).length;
      var conf = BK.righe.filter(function (r) { return r.importId === i.id && r.stato === 'confermato'; }).length;
      return '<div class="bk-prof" data-iid="' + G.esc(i.id) + '">' +
        '<div class="hd"><b>' + G.esc(i.file) + '</b><span class="tag bk-c">' + G.esc(i.conto) + '</span>' +
        '<span style="font-size:11px;color:var(--muted)">' + G.dmy(new Date(i.ts)) + ' ' + G.hhmm(i.ts) + '</span>' +
        '<span style="flex:1"></span>' +
        (conf ? '<span class="note" style="padding:3px 8px">' + conf + ' confermate</span>' : '<button class="mini danger bk-idel">🗑 Rimuovi righe</button>') +
        '</div>' +
        '<div style="font-size:11px;color:var(--muted)">' + G.fmtInt(n) + ' righe ancora presenti · ' + G.fmtInt(i.nuovi || 0) + ' nuove all\'import · ' +
        G.fmtInt(i.dup || 0) + ' duplicati scartati' + (i.saldo != null ? ' · saldo ' + G.money(i.saldo) : '') + '</div></div>';
    }).join('');
    return '<div class="modal" id="mBkStor"><div class="mcard">' +
      '<h2>Storico import <button class="icon x" data-close title="Chiudi">✕</button></h2>' +
      '<p class="note">Un import già confermato non si rimuove da qui: le sue righe hanno aggiornato il registro, e lì puoi usare ↩ Annulla.</p>' +
      '<div style="max-height:46vh;overflow-y:auto">' + (rows || '<div class="bk-empty">Nessun import registrato.</div>') + '</div>' +
      '<div class="mfoot"><button id="bkStorBack">← Righe</button><button class="primary" data-close>Chiudi</button></div>' +
      '</div></div>';
  }

  G.on('panels.html', function () { return panelWiz() + panelRighe() + panelProf() + panelRic() + panelStor(); });

  /* ══════════ AZIONI ══════════ */
  function reopen(sel) { G.refresh(); setTimeout(function () { G.openM(sel); if (sel === '#mBkRighe') selCount(); }, 50); }
  function selCount() { G.setText('bkSelN', String(document.querySelectorAll('#mBkRighe .bk-ck:checked').length)); }
  function confirmAll() {
    var attive = BK.righe.filter(function (r) { return r.stato === 'nuovo' || r.stato === 'abbinato'; });
    if (!attive.length) { G.toast('Nessuna riga da confermare', 'warn'); return; }
    if (attive.some(function (r) { return !r.cat; })) { G.toast('Assegna la categoria a tutte le righe attive', 'err'); return; }
    var abb = attive.filter(function (r) { return r.match; });
    var nuove = attive.filter(function (r) { return !r.match; });
    if (!window.confirm('Confermare ' + abb.length + ' abbinamenti (aggiornano importo e data reali e bloccano la voce) e creare ' + nuove.length + ' movimenti una tantum?')) return;
    G.mutate(function () {
      abb.forEach(function (r) {
        var rec = recOf(r.match.src); if (!rec) return;
        rec.extra = rec.extra || {}; rec.extra.conf = rec.extra.conf || {};
        if (rec.frequenza && r.match.ym) {
          var ym = r.match.ym;
          rec.importiMensili = Object.assign({}, rec.importiMensili);
          rec.dateOverrides = Object.assign({}, rec.dateOverrides);
          rec.amountNotes = Object.assign({}, rec.amountNotes);
          rec.dateNotes = Object.assign({}, rec.dateNotes);
          rec.importiMensili[ym] = r.imp;
          rec.dateOverrides[ym] = r.data;
          rec.amountNotes[ym] = 'da estratto conto';
          rec.dateNotes[ym] = 'data reale banca';
          rec.extra.conf[ym] = true;
        } else {
          rec.importo = r.imp; rec.data = r.data;
          rec.nota = (rec.nota ? rec.nota + ' · ' : '') + 'da estratto conto';
          rec.extra.conf.uni = true;
        }
        if (r.cat) rec.extra.cat = r.cat;
        if (r.met) rec.extra.met = r.met;
        G.cloudSet(G.recordCol(rec), rec);
        r.stato = 'confermato';
      });
      nuove.forEach(function (r) {
        var m = G.normalizeMov({
          id: G.uid(), nome: r.desc, importo: r.imp, data: r.data,
          banca: r.conto.split('-')[0], conto: r.conto.split('-')[1],
          tipo: r.imp < 0 ? 'uscita' : 'entrata',
          nota: 'da estratto conto' + (r.causale ? ' · ' + r.causale : ''),
          extra: { cat: r.cat, met: r.met || 'Bonifico', conf: { uni: true } }
        });
        if (r.detr === 'Sì') m.extra.fisco = { on: true, tipo: guessTipo(r.cat), intestatario: r.int || '', dichiarante: '', quota: 100, split: true, basePct: 100, documento: r.doc || '' };
        G.S.movimenti.push(m);
        G.cloudSet('MovimentiUnici', m);
        r.stato = 'confermato'; r.match = { key: m.id, kind: 'uni', src: m.id, ym: null, col: r.conto };
      });
      save();
    }, abb.length + ' abbinamenti confermati · ' + nuove.length + ' nuove spese');
    reopen('#mBkRighe');
    var last = BK.imports[BK.imports.length - 1];
    if (last && last.saldo != null) {
      setTimeout(function () {
        if (window.confirm('Aggiornare il saldo ancora di ' + last.conto + ' a ' + G.money(last.saldo) + ' (riconciliazione con la banca)?')) {
          G.mutate(function () {
            G.balances[last.conto] = { saldo: last.saldo, data: last.dataSaldo || last.a };
            G.saveBalances();
            if (G.cloud.on && G.cloud.db) G.cloud.db.collection('Balances').doc(last.conto).set({ conto: last.conto, saldo: last.saldo, data: last.dataSaldo || last.a }).catch(function () {});
          }, 'Ancora di ' + last.conto + ' aggiornata al saldo banca');
          reopen('#mBkRic');
        }
      }, 400);
    }
  }
  function guessTipo(cat) {
    var c = String(cat || '').toLowerCase();
    if (c.indexOf('farmac') >= 0) return 'farmaci';
    if (c.indexOf('salut') >= 0 || c.indexOf('medic') >= 0) return 'sanitarie';
    if (c.indexOf('veter') >= 0 || c.indexOf('animal') >= 0) return 'veterinarie';
    if (c.indexOf('istruz') >= 0 || c.indexOf('scuol') >= 0) return 'istruzione';
    if (c.indexOf('sport') >= 0) return 'sport';
    if (c.indexOf('trasport') >= 0) return 'trasporto';
    return 'altro';
  }
  function exportRighe() {
    var csv = '\n#Estratto conto · righe\n#Generato il;' + G.dmy(new Date()) + '\n\n' +
      'Conto;Data;Valuta;Descrizione;Causale;Importo;Saldo;Stato;AbbinataA;Categoria;Metodo;Fornitore;Detraibile;Documento\n';
    BK.righe.forEach(function (r) {
      var m = r.match ? recOf(r.match.src) : null;
      csv += [r.conto, G.dmy(G.fromIso(r.data)), r.valuta ? G.dmy(G.fromIso(r.valuta)) : '',
        String(r.desc).replace(/;/g, '|'), String(r.causale || '').replace(/;/g, '|'),
        G.csvNum(r.imp), r.saldo == null ? '' : G.csvNum(r.saldo), statoLabel(r.stato),
        m ? m.nome + (r.match.ym ? ' ' + r.match.ym : '') : '', r.cat || '', r.met || '', r.forn || '', r.detr || '', r.doc || ''].join(';') + '\n';
    });
    G.download('Estratto_righe_' + G.iso(new Date()) + '.csv', csv);
    G.toast('Righe esportate');
  }
  function exportRic() {
    var conto = BK.ricConto;
    var righe = BK.righe.filter(function (r) { return r.conto === conto && r.stato !== 'ignorato'; });
    var per = periodoRighe(righe); if (!per) { G.toast('Nessuna riga per questo conto', 'warn'); return; }
    var prev = G.occurrences(conto, G.fromIso(per.da), G.fromIso(per.a), { ignoreFilters: true });
    var matched = {}; righe.forEach(function (r) { if (r.match) matched[r.match.key] = true; });
    var csv = '\n#Riconciliazione ' + conto + '\n#Periodo;' + G.dmy(G.fromIso(per.da)) + ';' + G.dmy(G.fromIso(per.a)) + '\n\nEsito;Data;Descrizione;Importo\n';
    prev.forEach(function (o) { if (!matched[o.key]) csv += 'Previsto non addebitato;' + G.dmy(o.data) + ';' + String(o.nome).replace(/;/g, '|') + ';' + G.csvNum(o.val) + '\n'; });
    righe.forEach(function (r) { if (!r.match) csv += 'Reale imprevisto;' + G.dmy(G.fromIso(r.data)) + ';' + String(r.desc).replace(/;/g, '|') + ';' + G.csvNum(r.imp) + '\n'; });
    G.download('Riconciliazione_' + conto + '_' + G.iso(new Date()) + '.csv', csv);
    G.toast('Riconciliazione esportata');
  }

  /* ══════════ EVENTI ══════════ */
  function bindOnce() {
    document.addEventListener('click', function (ev) {
      var t = ev.target;
      var cl = t.closest('#mBkWiz [data-close],#mBkRighe [data-close],#mBkProf [data-close],#mBkRic [data-close],#mBkStor [data-close]');
      if (cl) { var m = cl.closest('.modal'); if (m) m.classList.remove('open'); return; }

      if (t.closest('#bkBtn')) { reopen(BK.righe.length ? '#mBkRighe' : '#mBkWiz'); return; }
      if (t.closest('#bkImp')) { BK.wizard = BK.wizard || { conto: 'F-COI', prof: '', flip: false, res: null, file: '', saldo: '' }; reopen('#mBkWiz'); return; }
      if (t.closest('#bkWFile')) { var f = document.getElementById('bkWInput'); if (f) f.click(); return; }
      if (t.closest('#bkWProf2')) { reopen('#mBkProf'); return; }
      if (t.closest('#bkProf')) { reopen('#mBkProf'); return; }
      if (t.closest('#bkRic')) { reopen('#mBkRic'); return; }
      if (t.closest('#bkRicBack')) { reopen('#mBkRighe'); return; }
      if (t.closest('#bkStor')) { reopen('#mBkStor'); return; }
      if (t.closest('#bkStorBack')) { reopen('#mBkRighe'); return; }
      if (t.closest('#bkExp')) { exportRighe(); return; }
      if (t.closest('#bkRicExp')) { exportRic(); return; }
      if (t.closest('#bkReset')) { BK.q = ''; BK.filtroStato = 'tutti'; BK.filtroConto = 'tutti'; reopen('#mBkRighe'); return; }

      if (t.closest('#bkWGo')) { doImport(); return; }
      if (t.closest('#bkAbb')) { var r = abbina(); save(); reopen('#mBkRighe'); G.toast(r.proposals + ' abbinamenti proposti · ' + r.multi + ' righe con più candidati'); return; }
      if (t.closest('#bkCat')) { var n = categorizza(); save(); reopen('#mBkRighe'); G.toast(n + ' categorie assegnate'); return; }
      if (t.closest('#bkConfirm')) { confirmAll(); return; }

      if (t.closest('#bkSelAll')) { document.querySelectorAll('#mBkRighe .bk-ck:not([disabled])').forEach(function (c) { c.checked = true; }); selCount(); return; }
      if (t.closest('#bkSelNone')) { document.querySelectorAll('#mBkRighe .bk-ck').forEach(function (c) { c.checked = false; }); selCount(); return; }
      if (t.closest('#bkBulkGo')) {
        var ids = Array.prototype.slice.call(document.querySelectorAll('#mBkRighe .bk-ck:checked')).map(function (c) { return c.dataset.id; });
        if (!ids.length) { G.toast('Seleziona almeno una riga', 'warn'); return; }
        var cat = G.getVal('bkBulkCat'), met = G.getVal('bkBulkMet');
        if (!cat && !met) { G.toast('Scegli categoria o metodo', 'warn'); return; }
        ids.forEach(function (id) { var r = BK.righe.find(function (x) { return x.id === id; }); if (r) { if (cat) r.cat = cat; if (met) r.met = met; } });
        save(); reopen('#mBkRighe'); G.toast('Classificazione applicata a ' + ids.length + ' righe'); return;
      }
      if (t.closest('#bkBulkIgn')) {
        var ids2 = Array.prototype.slice.call(document.querySelectorAll('#mBkRighe .bk-ck:checked')).map(function (c) { return c.dataset.id; });
        ids2.forEach(function (id) { var r = BK.righe.find(function (x) { return x.id === id; }); if (r && r.stato !== 'confermato') { r.stato = 'ignorato'; r.match = null; } });
        save(); reopen('#mBkRighe'); return;
      }
      var ig = t.closest('.bk-ign');
      if (ig) { var r2 = BK.righe.find(function (x) { return x.id === ig.closest('.bk-row').dataset.rid; }); if (r2) { r2.stato = 'ignorato'; r2.match = null; save(); reopen('#mBkRighe'); } return; }
      var un = t.closest('.bk-undo');
      if (un) {
        var r3 = BK.righe.find(function (x) { return x.id === un.closest('.bk-row').dataset.rid; });
        if (r3) {
          if (r3.stato === 'confermato') { G.toast('Riga già confermata: usa ↩ Annulla nel registro per revertire', 'warn'); return; }
          r3.stato = 'nuovo'; save(); reopen('#mBkRighe');
        }
        return;
      }

      if (t.closest('#bkPAdd')) {
        BK.profili.push({ id: G.uid(), nome: 'Nuovo profilo', sep: ';', flip: false, map: { data: 'Data', desc: 'Descrizione', imp: 'Importo', entrate: '', uscite: '', segno: '', saldo: 'Saldo', valuta: '', causale: '' } });
        save(); reopen('#mBkProf'); return;
      }
      if (t.closest('#bkPSave')) {
        document.querySelectorAll('#mBkProf .bk-prof[data-pid]').forEach(function (box) {
          var p = profiloById(box.dataset.pid); if (!p) return;
          p.nome = box.querySelector('.bk-pn').value.trim() || p.nome;
          p.sep = box.querySelector('.bk-ps').value;
          p.flip = box.querySelector('.bk-pf').checked;
          box.querySelectorAll('.bk-pm').forEach(function (i) { p.map[i.dataset.k] = i.value.trim(); });
        });
        save(); reopen('#mBkProf'); G.toast('Profili salvati'); return;
      }
      if (t.closest('#bkPReset')) {
        if (window.confirm('Ripristinare i profili predefiniti? Quelli personalizzati vanno persi.')) { BK.profili = PROFILI_DEFAULT.slice(); save(); reopen('#mBkProf'); }
        return;
      }
      var pd = t.closest('.bk-pdel');
      if (pd) { BK.profili = BK.profili.filter(function (x) { return x.id !== pd.closest('.bk-prof').dataset.pid; }); save(); reopen('#mBkProf'); return; }

      var idel = t.closest('.bk-idel');
      if (idel) {
        var iid = idel.closest('.bk-prof').dataset.iid;
        var n2 = BK.righe.filter(function (r) { return r.importId === iid && r.stato !== 'confermato'; }).length;
        if (!n2) { G.toast('Nessuna riga rimovibile', 'warn'); return; }
        if (window.confirm('Rimuovere ' + n2 + ' righe non confermate di questo import?')) {
          BK.righe = BK.righe.filter(function (r) { return !(r.importId === iid && r.stato !== 'confermato'); });
          save(); reopen('#mBkStor');
        }
        return;
      }
      var anc = t.closest('#bkRicAnc');
      if (anc) {
        var saldo = parseFloat(anc.dataset.saldo), data = anc.dataset.data, conto = BK.ricConto;
        G.mutate(function () {
          G.balances[conto] = { saldo: saldo, data: data };
          G.saveBalances();
          if (G.cloud.on && G.cloud.db) G.cloud.db.collection('Balances').doc(conto).set({ conto: conto, saldo: saldo, data: data }).catch(function () {});
        }, 'Ancora di ' + conto + ' aggiornata');
        reopen('#mBkRic'); return;
      }
    });

    document.addEventListener('change', function (ev) {
      var t = ev.target;
      if (t.id === 'bkWInput') { readFile(t); return; }
      if (t.id === 'bkWConto') { BK.wizard = BK.wizard || {}; BK.wizard.conto = t.value; if (BK.wizard.raw) parseAgain(); return; }
      if (t.id === 'bkWProf') { BK.wizard = BK.wizard || {}; BK.wizard.prof = t.value; if (BK.wizard.raw) parseAgain(); return; }
      if (t.id === 'bkWFlip') { BK.wizard = BK.wizard || {}; BK.wizard.flip = t.checked; if (BK.wizard.raw) parseAgain(); return; }
      if (t.id === 'bkWSaldo') { BK.wizard = BK.wizard || {}; BK.wizard.saldo = t.value; return; }
      if (t.id === 'bkFS') { BK.filtroStato = t.value; reopen('#mBkRighe'); return; }
      if (t.id === 'bkFC') { BK.filtroConto = t.value; reopen('#mBkRighe'); return; }
      if (t.id === 'bkToll') { BK.toll = Math.max(0, parseFloat(t.value) || 0); save(); return; }
      if (t.id === 'bkGg') { BK.giorni = Math.max(0, parseInt(t.value, 10) || 0); save(); return; }
      if (t.id === 'bkRicConto') { BK.ricConto = t.value; reopen('#mBkRic'); return; }
      if (t.classList.contains('bk-ck')) { selCount(); return; }
      var row = t.closest('#mBkRighe .bk-row[data-rid]');
      if (row) {
        var r = BK.righe.find(function (x) { return x.id === row.dataset.rid; }); if (!r) return;
        if (t.classList.contains('bk-cat')) { r.cat = t.value; save(); reopen('#mBkRighe'); return; }
        if (t.classList.contains('bk-match')) {
          var key = t.value;
          if (!key) { r.match = null; r.stato = 'nuovo'; }
          else {
            var c = (r.cand || []).find(function (x) { return x.key === key; });
            if (c) { r.match = { key: c.key, kind: c.kind, src: c.src, ym: c.ym, col: c.col }; r.stato = 'abbinato'; }
          }
          save(); reopen('#mBkRighe'); return;
        }
      }
    });
    document.addEventListener('input', function (ev) {
      if (ev.target.id === 'bkQ') {
        BK.q = ev.target.value; G.refresh();
        setTimeout(function () { G.openM('#mBkRighe'); var q = document.getElementById('bkQ'); if (q) { q.focus(); q.setSelectionRange(q.value.length, q.value.length); } selCount(); }, 40);
      }
    });
  }
  function parseAgain() {
    var w = BK.wizard;
    var prof = w.prof ? profiloById(w.prof) : null;
    w.res = parse(w.raw, prof, w.conto || 'F-COI', !!w.flip);
    reopen('#mBkWiz');
  }
  function readFile(input) {
    var file = input.files[0]; if (!file) return;
    var rd = new FileReader();
    rd.onload = function () {
      BK.wizard = BK.wizard || { conto: 'F-COI', prof: '', flip: false };
      BK.wizard.raw = String(rd.result);
      BK.wizard.file = file.name;
      parseAgain();
      input.value = '';
    };
    rd.readAsText(file);
  }
  function doImport() {
    var w = BK.wizard, res = w && w.res;
    if (!res || !res.rows) { G.toast('Nessun file valido', 'err'); return; }
    var seen = {}; BK.righe.forEach(function (r) { seen[r.hash] = true; });
    var added = 0, dup = 0, iid = G.uid();
    var saldoMan = parseFloat(w.saldo);
    var saldo = res.saldo != null ? res.saldo : (isNaN(saldoMan) ? null : saldoMan);
    var per = periodoRighe(res.rows);
    res.rows.forEach(function (r) {
      r.hash = rigaHash(r.conto, r.data, r.imp, r.desc);
      if (seen[r.hash]) { dup++; return; }
      seen[r.hash] = true;
      r.importId = iid;
      BK.righe.push(r); added++;
    });
    BK.imports.push({ id: iid, ts: Date.now(), conto: w.conto, file: w.file, hash: hash(w.raw || ''), nuovi: added, dup: dup, saldo: saldo, dataSaldo: res.dataSaldo || (per && per.a), a: per && per.a, da: per && per.da });
    var a = abbina(), c = categorizza();
    save();
    BK.wizard = null;
    G.closeM('#mBkWiz');
    reopen('#mBkRighe');
    G.toast(added + ' righe importate · ' + dup + ' duplicati scartati · ' + a.proposals + ' abbinamenti · ' + c + ' categorie');
  }

  /* ══════════ AVVIO ══════════ */
  G.on('lifecycle.init', function () {
    if (BK.initialized) return;
    BK.initialized = true;
    injectStyle(); load(); bindOnce(); G.refresh();
    var n = BK.righe.filter(function (r) { return r.stato === 'nuovo' || r.stato === 'abbinato'; }).length;
    G.toast('Modulo estratto conto attivo · ' + BK.profili.length + ' profili · ' + n + ' righe da lavorare');
  });
  if (G.S && G.S.spese && !BK.initialized) {
    BK.initialized = true; injectStyle(); load(); bindOnce(); G.refresh();
  }
})();
