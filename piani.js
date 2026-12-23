/* ============================================================================
   GestioneFamiglia — modulo PIANI
   Blocco C2: piano di ammortamento allegato alla ricorrente (non scrive nel
   registro), import CSV o calcolo, simulazioni di estinzione con data scelta,
   quota interessi che alimenta il 730.
   ========================================================================== */
(function () {
  'use strict';

  var G = window.GF;
  if (!G) { if (window.console) console.error('[piani] nucleo GF assente'); return; }

  var LS_PN = 'gf_piani_v1';
  var PN = { sims: [], initialized: false, src: '', est: null };
  var TIPI = [['mutuo', 'Mutuo prima casa'], ['mutuo2', 'Mutuo seconda casa'], ['prestito', 'Prestito / finanziamento'], ['leasing', 'Leasing']];

  /* ══════════ DATI ══════════ */
  function rec(src) { return G.S.spese.find(function (x) { return x.id === src; }) || null; }
  function pianoOf(r) { return r && r.extra && r.extra.piano && Array.isArray(r.extra.piano.righe) ? r.extra.piano : null; }
  function conPiano() { return G.S.spese.filter(function (r) { return !!pianoOf(r); }); }
  function load() { try { var d = JSON.parse(localStorage.getItem(LS_PN)); PN.sims = d && Array.isArray(d.sims) ? d.sims : []; } catch (e) { PN.sims = []; } }
  function save() {
    try { localStorage.setItem(LS_PN, JSON.stringify({ sims: PN.sims.slice(0, 40) })); } catch (e) {}
    if (G.cloud && G.cloud.on && G.cloud.db && !G.isLocked()) {
      try { G.cloud.db.collection('Piani').doc('simulazioni').set({ sims: PN.sims.slice(0, 40), ts: new Date().toISOString() }).catch(function () {}); } catch (e) {}
    }
  }

  /* ══════════ CALCOLO PIANO ══════════ */
  function genera(capitale, tasso, durata, primaData, metodo) {
    var C = Number(capitale) || 0, n = Math.max(1, parseInt(durata, 10) || 1);
    var i = (Number(tasso) || 0) / 100 / 12;
    var d = G.fromIso(primaData), res = C, out = [];
    var rataFissa = i > 0 ? C * i / (1 - Math.pow(1 + i, -n)) : C / n;
    var capFisso = C / n;
    for (var k = 0; k < n; k++) {
      var data = new Date(d.getFullYear(), d.getMonth() + k, d.getDate(), 12);
      var inte = res * i;
      var cap = metodo === 'italiano' ? capFisso : rataFissa - inte;
      if (k === n - 1) cap = res;
      var rata = cap + inte;
      res = Math.max(0, res - cap);
      out.push({ n: k + 1, data: G.iso(data), rata: round(rata), cap: round(cap), int: round(inte), res: round(res), ass: 0, alt: 0, nota: '' });
    }
    return out;
  }
  function round(v) { return Math.round((Number(v) || 0) * 100) / 100; }

  /* ══════════ ANALISI ESTINZIONE ══════════ */
  function analizza(p, dataStr, tipoFin, parziale, importoParz, modo) {
    var righe = p.righe;
    var D = G.fromIso(dataStr);
    var passate = righe.filter(function (x) { return G.fromIso(x.data) <= D; });
    var future = righe.filter(function (x) { return G.fromIso(x.data) > D; });
    var residuo = passate.length ? passate[passate.length - 1].res : (p.meta && p.meta.capitale ? p.meta.capitale : (righe[0] ? righe[0].res + righe[0].cap : 0));
    var intFuturi = future.reduce(function (a, x) { return a + (Number(x.int) || 0); }, 0);
    var rataAtt = future.length ? future[0].rata : (passate.length ? passate[passate.length - 1].rata : 0);
    var nRes = future.length;
    var tasso = (p.meta && p.meta.tasso) || stimaTasso(p);
    var penPct = 0;
    if (tipoFin === 'prestito' || tipoFin === 'leasing') penPct = nRes > 12 ? 1 : 0.5;
    var base = residuo;
    var nuovaRes = residuo, nuoviInt = 0, nuovaRata = rataAtt, nuovoN = nRes;
    var importo = Math.max(0, Math.min(residuo, Number(importoParz) || 0));
    if (parziale) {
      nuovaRes = residuo - importo;
      var i = tasso / 100 / 12;
      if (modo === 'durata') {
        nuovaRata = rataAtt;
        nuovoN = i > 0 ? Math.ceil(-Math.log(1 - nuovaRes * i / nuovaRata) / Math.log(1 + i)) : Math.ceil(nuovaRes / nuovaRata);
        if (!isFinite(nuovoN) || nuovoN < 1) nuovoN = 1;
        nuoviInt = simulInt(nuovaRes, i, nuovoN, nuovaRata);
      } else {
        nuovoN = nRes;
        nuovaRata = i > 0 ? nuovaRes * i / (1 - Math.pow(1 + i, -nuovoN)) : nuovaRes / nuovoN;
        nuoviInt = simulInt(nuovaRes, i, nuovoN, nuovaRata);
      }
      base = importo;
    }
    var penale = round(base * penPct / 100);
    var esborso = round(base + penale);
    var intRisparmiati = round(parziale ? intFuturi - nuoviInt : intFuturi);
    var detrPersa = round(intRisparmiati * 0.19);
    var netto = round(intRisparmiati - penale - detrPersa);
    return {
      data: dataStr, residuo: round(residuo), nRes: nRes, rataAtt: round(rataAtt),
      intFuturi: round(intFuturi), penPct: penPct, penale: penale, esborso: esborso,
      detrPersa: detrPersa, netto: netto, intRisparmiati: intRisparmiati,
      parziale: parziale, importo: round(importo), modo: modo,
      nuovaRes: round(nuovaRes), nuovaRata: round(nuovaRata), nuovoN: nuovoN, nuoviInt: round(nuoviInt),
      tasso: round(tasso * 100) / 100
    };
  }
  function simulInt(res, i, n, rata) {
    var r = res, tot = 0;
    for (var k = 0; k < n; k++) { var inte = r * i; var cap = Math.min(r, rata - inte); tot += inte; r = Math.max(0, r - cap); }
    return round(tot);
  }
  function stimaTasso(p) {
    var r0 = p.righe[0];
    if (!r0) return 0;
    var res0 = (Number(r0.res) || 0) + (Number(r0.cap) || 0);
    if (!res0) return 0;
    return (Number(r0.int) || 0) / res0 * 12 * 100;
  }
  function interessiAnno(p, anno) {
    return p.righe.filter(function (x) { return String(x.data).slice(0, 4) === String(anno); })
      .reduce(function (a, x) { return a + (Number(x.int) || 0); }, 0);
  }

  /* ══════════ STILI ══════════ */
  function injectStyle() {
    if (document.getElementById('pn-style')) return;
    var s = document.createElement('style');
    s.id = 'pn-style';
    s.textContent = [
      '.tag.pn-p{color:var(--violet);border-style:solid;font-weight:700}',
      '.tag.pn-d{color:var(--warn);border-style:dashed}',
      '.pn-line{font-size:9.5px;display:block;color:var(--faint)}',
      '.pn-stat{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin:10px 0}',
      '.pn-stat .t{background:var(--surface2);border:1px solid var(--line2);border-radius:10px;padding:8px 10px}',
      '.pn-stat .t small{display:block;font-size:9.5px;text-transform:uppercase;letter-spacing:.6px;color:var(--faint);font-weight:600}',
      '.pn-stat .t b{font-family:var(--disp);font-size:15px;font-variant-numeric:tabular-nums}',
      '.pn-card{border:1px solid var(--line);border-radius:12px;padding:10px 12px;margin-bottom:8px;background:var(--surface2)}',
      '.pn-card .hd{display:flex;gap:8px;align-items:center;flex-wrap:wrap}',
      '.pn-card .hd b{font-family:var(--disp);font-size:14px}',
      '.pn-card .meta{font-size:11px;color:var(--muted);margin-top:4px}',
      '.pn-card .acts{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px}',
      '.pn-tb{width:100%;border-collapse:collapse;font-size:11px}',
      '.pn-tb th{position:sticky;top:0;background:var(--surface2);text-align:right;padding:5px 7px;font-size:9.5px;text-transform:uppercase;letter-spacing:.5px;color:var(--faint);border-bottom:1px solid var(--line2)}',
      '.pn-tb th:first-child,.pn-tb td:first-child{text-align:left}',
      '.pn-tb td{padding:4px 7px;border-bottom:1px solid var(--line);text-align:right;font-variant-numeric:tabular-nums}',
      '.pn-tb tr.past td{color:var(--faint)}',
      '.pn-tb tr.cur td{background:rgba(139,92,246,.14);font-weight:700}',
      '.pn-tb .bar{display:inline-block;height:8px;border-radius:3px;vertical-align:middle}',
      '.pn-sim{border:1px solid var(--line2);border-radius:12px;padding:10px 12px;margin-bottom:8px;background:linear-gradient(160deg,var(--surface),var(--surface2))}',
      '.pn-sim .hd{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:6px}',
      '.pn-sim .hd b{font-family:var(--disp);font-size:14px}',
      '.pn-sim .net{margin-left:auto;font-family:var(--disp);font-size:17px;font-weight:700}',
      '.pn-kv{display:grid;grid-template-columns:1fr auto;gap:3px 10px;font-size:11.5px}',
      '.pn-kv span:nth-child(even){text-align:right;font-variant-numeric:tabular-nums;font-weight:600}',
      '.pn-warn{border:1px solid rgba(255,176,32,.4);background:rgba(255,176,32,.08);border-radius:10px;padding:8px 10px;font-size:11.5px;color:var(--warn);margin-bottom:8px}',
      '.pn-ok{border:1px solid rgba(61,220,132,.4);background:rgba(61,220,132,.08);border-radius:10px;padding:8px 10px;font-size:11.5px;color:var(--ok);margin-bottom:8px}',
      '.pn-empty{padding:22px 12px;text-align:center;color:var(--faint);font-size:12px}',
      '@media (max-width:760px){.pn-stat{grid-template-columns:1fr 1fr}}'
    ].join('\n');
    document.head.appendChild(s);
  }
  function opts(list, sel, empty) {
    var h = empty != null ? '<option value="">' + G.esc(empty) + '</option>' : '';
    return h + list.map(function (o) {
      var v = Array.isArray(o) ? o[0] : o, l = Array.isArray(o) ? o[1] : o;
      return '<option value="' + G.esc(v) + '"' + (v === sel ? ' selected' : '') + '>' + G.esc(l) + '</option>';
    }).join('');
  }

  /* ══════════ HOOK ══════════ */
  G.on('row.tags', function (o) {
    var r = rec(o.src), p = r ? pianoOf(r) : null;
    if (!p || !o.ym) return [];
    var out = ['<span class="tag pn-p" title="Piano di ammortamento allegato">📐</span>'];
    var riga = p.righe.find(function (x) { return String(x.data).slice(0, 7) === o.ym; });
    if (riga) {
      var delta = Math.abs(Math.abs(G.effImporto(r, o.ym)) - (Number(riga.rata) || 0));
      if (delta > 0.02) out.push('<span class="tag pn-d" title="La rata inserita differisce dal piano">Δ piano ' + G.money(delta) + '</span>');
    }
    return out;
  });
  G.on('row.extra', function (o) {
    var r = rec(o.src), p = r ? pianoOf(r) : null;
    if (!p || !o.ym) return [];
    var riga = p.righe.find(function (x) { return String(x.data).slice(0, 7) === o.ym; });
    if (!riga) return [];
    return ['<small class="pn-line">📐 capitale ' + G.money(riga.cap) + ' · interessi ' + G.money(riga.int) + ' · residuo ' + G.money(riga.res) + '</small>'];
  });
  G.on('fisco.rows', function (anno) {
    var out = [];
    conPiano().forEach(function (r) {
      var p = pianoOf(r);
      var tot = interessiAnno(p, anno);
      if (!tot) return;
      var cfg = p.fisco || {};
      out.push({
        fonte: 'allegato', key: 'piano@' + r.id + '@' + anno,
        data: anno + '-12-31', descrizione: 'Interessi ' + r.nome + ' ' + anno,
        importo: tot, tipo: 'mutuo', metodo: 'Addebito SDD',
        intestatario: cfg.intestatario || '', dichiarante: cfg.dichiarante || '',
        quota: cfg.quota == null ? 100 : cfg.quota, split: cfg.split !== false,
        basePct: 100, documento: 'Piano di ammortamento', piano: null
      });
    });
    return out;
  });
  G.on('toolbar.buttons', function () {
    return '<button id="pnBtn" title="Piani di ammortamento e simulazioni di estinzione">📐 <span class="t">Piani</span> <b>' + G.fmtInt(conPiano().length) + '</b></button>';
  });
  G.on('drawer.sections', function (o, src) {
    if (!src || !src.frequenza) return '';
    var p = pianoOf(src);
    if (!p) return '<div class="hr"></div><div class="field"><label>Piano di ammortamento</label>' +
      '<button class="mini" id="pnAttach" data-src="' + G.esc(src.id) + '">📐 Allega piano</button>' +
      '<p class="note" style="margin-top:6px">Il piano non modifica i tuoi importi: serve per gli interessi detraibili e per simulare l\'estinzione.</p></div>';
    var riga = p.righe.find(function (x) { return String(x.data).slice(0, 7) === o.ym; });
    var q = riga ? Math.abs(Math.abs(G.effImporto(src, o.ym)) - riga.rata) : 0;
    return '<div class="hr"></div><div class="field"><label>Piano di ammortamento</label>' +
      (riga ? '<div class="pn-kv"><span>Rata da piano</span><span>' + G.money(riga.rata) + '</span>' +
        '<span>Quota capitale</span><span>' + G.money(riga.cap) + '</span>' +
        '<span>Quota interessi</span><span class="pos">' + G.money(riga.int) + '</span>' +
        '<span>Debito residuo</span><span>' + G.money(riga.res) + '</span></div>' : '<p class="note">Nessuna rata del piano in questo mese.</p>') +
      (q > 0.02 ? '<div class="pn-warn" style="margin-top:8px">La rata che hai inserito differisce dal piano di ' + G.money(q) + '. Il piano non sovrascrive nulla: verifica con la banca.</div>' : '') +
      '<div class="mfoot" style="justify-content:flex-start;margin-top:8px">' +
      '<button class="mini" id="pnOpen" data-src="' + G.esc(src.id) + '">📐 Apri piano</button>' +
      '<button class="mini primary" id="pnEst" data-src="' + G.esc(src.id) + '">⚡ Simula estinzione</button></div></div>';
  });

  /* ══════════ PANNELLI ══════════ */
  function panelList() {
    var rows = conPiano().map(function (r) {
      var p = pianoOf(r), oggi = G.iso(new Date());
      var pass = p.righe.filter(function (x) { return x.data <= oggi; });
      var res = pass.length ? pass[pass.length - 1].res : (p.meta && p.meta.capitale) || 0;
      var tot = p.righe.reduce(function (a, x) { return a + x.rata; }, 0);
      var pag = tot ? (tot - p.righe.filter(function (x) { return x.data > oggi; }).reduce(function (a, x) { return a + x.rata; }, 0)) / tot * 100 : 0;
      return '<div class="pn-card" data-src="' + G.esc(r.id) + '">' +
        '<div class="hd"><b>' + G.esc(r.nome) + '</b><span class="tag pn-p">' + G.esc((TIPI.find(function (t) { return t[0] === p.tipo; }) || ['', p.tipo])[1]) + '</span>' +
        '<span style="font-size:11px;color:var(--muted)">' + G.fmtInt(p.righe.length) + ' rate · tasso ' + (p.meta && p.meta.tasso != null ? p.meta.tasso + '%' : G.round2(stimaTasso(p)) + '% stimato') + '</span>' +
        '<span style="flex:1"></span><button class="mini pn-open">📐 Piano</button><button class="mini primary pn-est">⚡ Estinzione</button></div>' +
        '<div class="meta">Debito residuo oggi <b>' + G.money(res) + '</b> · pagato ' + Math.round(pag) + '% · prossima rata ' +
        (p.righe.find(function (x) { return x.data > oggi; }) ? G.dmy(G.fromIso(p.righe.find(function (x) { return x.data > oggi; }).data)) : 'concluso') + '</div>' +
        '<div class="al-bar" style="height:8px;border-radius:5px;background:var(--bg2);border:1px solid var(--line);overflow:hidden;margin-top:6px"><i style="display:block;height:100%;width:' + pag.toFixed(1) + '%;background:linear-gradient(90deg,var(--violet),var(--lime))"></i></div>' +
        '</div>';
    }).join('');
    var cand = G.S.spese.filter(function (r) { return r.frequenza && !pianoOf(r); });
    return '<div class="modal" id="mPnList"><div class="mcard wide">' +
      '<h2>Piani di ammortamento <button class="icon x" data-close title="Chiudi">✕</button></h2>' +
      '<p class="note">Il piano è un <b>documento allegato</b>: non genera movimenti e non modifica la rata che inserisci tu. Alimenta la quota interessi detraibile nel 730 e le simulazioni di estinzione.</p>' +
      '<div style="max-height:38vh;overflow-y:auto">' + (rows || '<div class="pn-empty">Nessun piano allegato.</div>') + '</div>' +
      '<div class="an-sub">Allega un piano a una voce</div>' +
      '<div class="fgrid"><div class="field"><label>Voce ricorrente</label><select id="pnSrc">' +
      opts(cand.map(function (r) { return [r.id, r.nome]; }), '', '— scegli —') + '</select></div>' +
      '<div class="field"><label>Tipo finanziamento</label><select id="pnTipo">' + opts(TIPI, 'mutuo', '') + '</select></div></div>' +
      '<div class="mfoot" style="justify-content:flex-start"><button class="primary" id="pnNew">📐 Allega</button></div>' +
      '<div class="mfoot"><button class="primary" data-close>Chiudi</button></div>' +
      '</div></div>';
  }

  function panelEdit() {
    var r = rec(PN.src), p = r ? pianoOf(r) : null;
    if (!r) return '<div class="modal" id="mPnEdit"><div class="mcard wide"><h2>Piano <button class="icon x" data-close>✕</button></h2><div class="pn-empty">Nessuna voce.</div></div></div>';
    var m = (p && p.meta) || { capitale: 120000, tasso: 3.2, durata: 240, metodo: 'francese', dataPrima: G.iso(new Date()) };
    var oggi = G.iso(new Date());
    var rows = p ? p.righe.map(function (x) {
      var cls = x.data < oggi ? 'past' : (x.data.slice(0, 7) === oggi.slice(0, 7) ? 'cur' : '');
      var mx = Math.max.apply(null, [1].concat(p.righe.map(function (z) { return z.rata; })));
      var wc = x.cap / mx * 60, wi = x.int / mx * 60;
      return '<tr class="' + cls + '"><td>' + x.n + ' · ' + G.dmy(G.fromIso(x.data)) + '</td>' +
        '<td>' + G.money(x.rata) + '</td><td>' + G.money(x.cap) + '</td><td class="pos">' + G.money(x.int) + '</td>' +
        '<td>' + G.money(x.res) + '</td>' +
        '<td style="text-align:left"><i class="bar" style="width:' + wc.toFixed(1) + 'px;background:var(--blue)"></i><i class="bar" style="width:' + wi.toFixed(1) + 'px;background:var(--magenta)"></i></td></tr>';
    }).join('') : '';
    var err = p && p.errori ? p.errori : [];
    return '<div class="modal" id="mPnEdit"><div class="mcard wide">' +
      '<h2>Piano · ' + G.esc(r.nome) + ' <button class="icon x" data-close title="Chiudi">✕</button></h2>' +
      '<div class="mfoot" style="justify-content:flex-start">' +
      '<button class="primary" id="pnImp">⬇ Carica CSV della banca</button>' +
      '<button id="pnCalc">✦ Calcola dai parametri</button>' +
      '<button id="pnExp">⬆ Esporta CSV</button>' +
      (p ? '<button class="danger" id="pnDel">🗑 Rimuovi piano</button>' : '') +
      '<button id="pnBack">← Elenco</button></div>' +
      '<input type="file" id="pnFile" accept=".csv,.txt" class="hide">' +
      '<div class="an-sub">Parametri (per il calcolo o per l\'estinzione)</div>' +
      '<div class="fgrid">' +
      '<div class="field"><label>Capitale iniziale (€)</label><input type="number" id="pnCap" step="0.01" value="' + m.capitale + '"></div>' +
      '<div class="field"><label>Tasso annuo (%)</label><input type="number" id="pnTasso" step="0.01" value="' + m.tasso + '"></div>' +
      '<div class="field"><label>Durata (mesi)</label><input type="number" id="pnDur" step="1" min="1" value="' + m.durata + '"></div>' +
      '<div class="field"><label>Data prima rata</label><input type="date" id="pnPrima" value="' + m.dataPrima + '"></div>' +
      '<div class="field"><label>Metodo</label><select id="pnMetodo">' + opts([['francese', 'Francese · rata costante'], ['italiano', 'Italiano · capitale costante']], m.metodo, '') + '</select></div>' +
      '<div class="field"><label>Tipo</label><select id="pnTipoE">' + opts(TIPI, (p && p.tipo) || 'mutuo', '') + '</select></div>' +
      '</div>' +
      '<div class="an-sub">Intestazione per il 730 (quota interessi)</div>' +
      '<div class="fgrid">' +
      '<div class="field"><label>Intestatario</label><select id="pnInt">' + personeOpts((p && p.fisco && p.fisco.intestatario) || '') + '</select></div>' +
      '<div class="field"><label>Chi scarica</label><select id="pnDic">' + dicOpts((p && p.fisco && p.fisco.dichiarante) || '') + '</select></div>' +
      '<div class="field"><label>Quota (%)</label><input type="number" id="pnQuota" min="1" max="100" value="' + ((p && p.fisco && p.fisco.quota) || 100) + '"></div>' +
      '<div class="field"><label>&nbsp;</label><button class="mini" id="pnFiscoSave" style="width:100%">💾 Salva intestazione</button></div>' +
      '</div>' +
      (err.length ? '<div class="pn-warn">' + err.length + ' anomalie rilevate: ' + G.esc(err.slice(0, 4).join(' · ')) + '</div>' : (p ? '<p class="pn-ok">Controlli superati: rate, capitale, interessi e debito residuo coerenti.</p>' : '')) +
      '<div class="an-sub">Rate ' + (p ? '(' + p.righe.length + ')' : '') + '</div>' +
      '<div style="max-height:34vh;overflow:auto">' + (p ? '<table class="pn-tb"><tr><th>Rata</th><th>Totale</th><th>Capitale</th><th>Interessi</th><th>Residuo</th><th>Composizione</th></tr>' + rows + '</table>' : '<div class="pn-empty">Nessun piano: carica il CSV o calcolalo.</div>') + '</div>' +
      '<div class="mfoot"><button class="primary" id="pnEst2">⚡ Simula estinzione</button><button data-close>Chiudi</button></div>' +
      '</div></div>';
  }
  function personeOpts(sel) {
    var list = [];
    try { var d = JSON.parse(localStorage.getItem('gf_fisco_v1')); if (d && d.persone) list = d.persone.map(function (p) { return [p.id, p.nome]; }); } catch (e) {}
    if (!list.length) list = [['matteo', 'Matteo'], ['marta', 'Marta'], ['camilla', 'Camilla'], ['carlotta', 'Carlotta']];
    return opts(list, sel, '— scegli —');
  }
  function dicOpts(sel) {
    var list = [];
    try { var d = JSON.parse(localStorage.getItem('gf_fisco_v1')); if (d && d.persone) list = d.persone.filter(function (p) { return p.ruolo === 'dichiarante'; }).map(function (p) { return [p.id, p.nome]; }); } catch (e) {}
    if (!list.length) list = [['matteo', 'Matteo'], ['marta', 'Marta']];
    return opts(list, sel, '— scegli —');
  }

  function panelEst() {
    var r = rec(PN.src), p = r ? pianoOf(r) : null;
    if (!p) return '<div class="modal" id="mPnEst"><div class="mcard wide"><h2>Estinzione <button class="icon x" data-close>✕</button></h2><div class="pn-empty">Nessun piano.</div></div></div>';
    var e = PN.est || {};
    var data = e.data || G.iso(new Date());
    var tipo = e.tipo || p.tipo || 'mutuo';
    var parz = !!e.parziale, imp = e.importo || 0, modo = e.modo || 'durata';
    var a = analizza(p, data, tipo, parz, imp, modo);
    var sims = PN.sims.filter(function (s) { return s.src === PN.src; });
    var simRows = sims.map(function (s) {
      return '<div class="pn-sim" data-sid="' + G.esc(s.id) + '">' +
        '<div class="hd"><b>' + G.esc(s.nome) + '</b>' +
        '<span class="tag pn-p">' + (s.res.parziale ? 'parziale · ' + (s.res.modo === 'durata' ? 'accorcia durata' : 'riduci rata') : 'totale') + '</span>' +
        '<span style="font-size:11px;color:var(--muted)">' + G.dmy(G.fromIso(s.res.data)) + '</span>' +
        '<span class="net ' + (s.res.netto > 0 ? 'pos' : 'neg') + '">' + G.money(s.res.netto) + '</span>' +
        '<button class="mini danger pn-sdel">✕</button></div>' +
        '<div class="pn-kv"><span>Esborso</span><span>' + G.money(s.res.esborso) + '</span>' +
        '<span>Interessi risparmiati</span><span>' + G.money(s.res.intRisparmiati) + '</span>' +
        '<span>Penale</span><span>' + G.money(s.res.penale) + '</span>' +
        '<span>Detrazione persa</span><span>' + G.money(s.res.detrPersa) + '</span></div></div>';
    }).join('');
    return '<div class="modal" id="mPnEst"><div class="mcard wide">' +
      '<h2>Estinzione anticipata · ' + G.esc(r.nome) + ' <button class="icon x" data-close title="Chiudi">✕</button></h2>' +
      '<div class="fgrid">' +
      '<div class="field"><label>Data di estinzione</label><input type="date" id="pnEData" value="' + data + '"></div>' +
      '<div class="field"><label>Tipo finanziamento</label><select id="pnETipo">' + opts(TIPI, tipo, '') + '</select></div>' +
      '<div class="field"><label>Importo estinzione parziale (€)</label><input type="number" id="pnEImp" step="0.01" min="0" value="' + imp + '"' + (parz ? '' : ' disabled') + '></div>' +
      '<div class="field"><label>Modalità</label><select id="pnEModo"' + (parz ? '' : ' disabled') + '>' + opts([['durata', 'Accorcia la durata'], ['rata', 'Riduci la rata']], modo, '') + '</select></div>' +
      '</div>' +
      '<label class="switch" style="margin:8px 0"><input type="checkbox" id="pnEParz"' + (parz ? ' checked' : '') + '><span class="track"></span><span class="sl">Estinzione parziale invece che totale</span></label>' +
      '<div class="pn-stat">' +
      '<div class="t"><small>Debito residuo</small><b>' + G.money(a.residuo) + '</b></div>' +
      '<div class="t"><small>Rate residue</small><b>' + G.fmtInt(a.nRes) + '</b></div>' +
      '<div class="t"><small>Rata attuale</small><b>' + G.money(a.rataAtt) + '</b></div>' +
      '<div class="t"><small>Interessi futuri</small><b class="tra">' + G.money(a.intFuturi) + '</b></div>' +
      '</div>' +
      '<div class="pn-sim"><div class="hd"><b>Esito alla data scelta</b><span class="net ' + (a.netto > 0 ? 'pos' : 'neg') + '">' + G.money(a.netto) + '</span></div>' +
      '<div class="pn-kv">' +
      '<span>Esborso per estinguere' + (parz ? ' (quota parziale)' : '') + '</span><span>' + G.money(a.esborso) + '</span>' +
      '<span>Penale / indennizzo (' + a.penPct + '%)</span><span>' + G.money(a.penale) + '</span>' +
      '<span>Interessi risparmiati</span><span class="pos">' + G.money(a.intRisparmiati) + '</span>' +
      '<span>Detrazione 19% che perdi</span><span class="neg">−' + G.money(a.detrPersa) + '</span>' +
      '<span><b>Risparmio netto reale</b></span><span class="' + (a.netto > 0 ? 'pos' : 'neg') + '"><b>' + G.money(a.netto) + '</b></span>' +
      (parz ? '<span>Nuovo debito residuo</span><span>' + G.money(a.nuovaRes) + '</span>' +
        '<span>Nuova rata</span><span>' + G.money(a.nuovaRata) + '</span>' +
        '<span>Rate residue dopo</span><span>' + G.fmtInt(a.nuovoN) + '</span>' : '') +
      '</div></div>' +
      (tipo === 'mutuo' || tipo === 'mutuo2'
        ? '<p class="pn-ok">Mutuo su immobile residenziale: nessuna penale di estinzione (Bersani). Il risparmio netto tiene già conto della detrazione persa.</p>'
        : '<div class="pn-warn">Prestito personale: penale fino all\'1% se la vita residua supera un anno, 0,5% sotto l\'anno. Verifica il contratto.</div>') +
      '<div class="mfoot" style="justify-content:flex-start">' +
      '<input type="text" id="pnENome" placeholder="Nome scenario, es. Giugno dopo premio" style="flex:1;min-width:200px">' +
      '<button class="primary" id="pnESave">💾 Salva scenario</button>' +
      '<button id="pnEBack">← Piano</button></div>' +
      '<div class="an-sub">Scenari salvati e confronto</div>' +
      (sims.length > 1 ? confronto(sims) : '') +
      '<div style="max-height:26vh;overflow-y:auto">' + (simRows || '<div class="pn-empty">Nessuno scenario salvato.</div>') + '</div>' +
      '<div class="mfoot"><button class="primary" data-close>Chiudi</button></div>' +
      '</div></div>';
  }
  function confronto(sims) {
    var rows = sims.map(function (s) {
      return '<tr><td>' + G.esc(s.nome) + '</td><td>' + G.dmy(G.fromIso(s.res.data)) + '</td>' +
        '<td>' + G.money(s.res.esborso) + '</td><td>' + G.money(s.res.intRisparmiati) + '</td>' +
        '<td>' + G.money(s.res.penale) + '</td><td>' + G.money(s.res.detrPersa) + '</td>' +
        '<td class="' + (s.res.netto > 0 ? 'pos' : 'neg') + '"><b>' + G.money(s.res.netto) + '</b></td></tr>';
    }).join('');
    var best = sims.slice().sort(function (a, b) { return b.res.netto - a.res.netto; })[0];
    return '<div style="overflow-x:auto;margin-bottom:10px"><table class="pn-tb">' +
      '<tr><th>Scenario</th><th>Data</th><th>Esborso</th><th>Int. risparmiati</th><th>Penale</th><th>Detr. persa</th><th>Netto</th></tr>' +
      rows + '</table><p class="note ok" style="margin-top:8px">Scenario più conveniente: <b>' + G.esc(best.nome) + '</b> con ' + G.money(best.res.netto) + ' di risparmio netto.</p></div>';
  }

  G.on('panels.html', function () { return panelList() + panelEdit() + panelEst(); });
  G.round2 = function (v) { return Math.round((Number(v) || 0) * 100) / 100; };

  /* ══════════ CSV ══════════ */
  function parsePiano(txt) {
    if (txt.charCodeAt(0) === 0xFEFF) txt = txt.slice(1);
    var righe = txt.split(/\r?\n/).map(function (r) { return r.trim().replace(/"/g, ''); }).filter(Boolean);
    var hi = righe.findIndex(function (r) { var l = r.toLowerCase(); return l.indexOf('datarata') >= 0 || (l.indexOf('numero') >= 0 && l.indexOf('rata') >= 0); });
    if (hi < 0) return { err: 'Intestazione non trovata: servono NumeroRata;DataRata;Rata;QuotaCapitale;QuotaInteressi;DebitoResiduo' };
    var sep = righe[hi].indexOf(';') >= 0 ? ';' : ',';
    var head = righe[hi].split(sep).map(function (h) { return h.trim().toLowerCase(); });
    function ix(names) {
      for (var i = 0; i < names.length; i++) { var k = head.indexOf(names[i].toLowerCase()); if (k >= 0) return k; }
      return -1;
    }
    var iN = ix(['NumeroRata', 'Numero', 'Rata n']), iD = ix(['DataRata', 'Data', 'Scadenza']),
        iR = ix(['Rata', 'RataTotale', 'ImportoRata']), iC = ix(['QuotaCapitale', 'Capitale', 'Principal']),
        iI = ix(['QuotaInteressi', 'Interessi', 'Interest']), iRes = ix(['DebitoResiduo', 'Residuo', 'CapitaleResiduo']),
        iA = ix(['Assicurazione']), iAl = ix(['AltreSpese']), iNo = ix(['Nota']);
    if (iD < 0 || iR < 0) return { err: 'Colonne DataRata o Rata mancanti.' };
    function get(c, i) { return i >= 0 && i < c.length ? c[i].trim() : ''; }
    var out = [], err = [], prevRes = null;
    for (var r = hi + 1; r < righe.length; r++) {
      if (righe[r].charAt(0) === '#') continue;
      var c = righe[r].split(sep);
      var d = G.parseData(get(c, iD));
      var rata = G.parseImporto(get(c, iR));
      if (!d || isNaN(rata)) { err.push('riga ' + (r + 1) + ' illeggibile'); continue; }
      var cap = G.parseImporto(get(c, iC)), inte = G.parseImporto(get(c, iI));
      var res = G.parseImporto(get(c, iRes));
      var ass = G.parseImporto(get(c, iA)) || 0, alt = G.parseImporto(get(c, iAl)) || 0;
      if (isNaN(cap)) cap = rata - (isNaN(inte) ? 0 : inte) - ass - alt;
      if (isNaN(inte)) inte = rata - cap - ass - alt;
      if (isNaN(res)) res = prevRes == null ? 0 : Math.max(0, prevRes - cap);
      var n = parseInt(get(c, iN), 10) || (out.length + 1);
      var somma = cap + inte + ass + alt;
      if (Math.abs(somma - rata) > 0.02) err.push('rata ' + n + ': componenti ' + G.money(somma) + ' ≠ rata ' + G.money(rata));
      if (prevRes != null && Math.abs(prevRes - cap - res) > 0.05) err.push('rata ' + n + ': debito residuo non coerente');
      if (out.length && G.fromIso(out[out.length - 1].data) >= d) err.push('rata ' + n + ': data non successiva alla precedente');
      out.push({ n: n, data: G.iso(d), rata: round(rata), cap: round(cap), int: round(inte), res: round(res), ass: round(ass), alt: round(alt), nota: get(c, iNo) });
      prevRes = res;
    }
    if (!out.length) return { err: 'Nessuna rata leggibile.' };
    return { righe: out, errori: err };
  }
  function exportPiano() {
    var r = rec(PN.src), p = r ? pianoOf(r) : null; if (!p) return;
    var csv = 'NumeroRata;DataRata;Rata;QuotaCapitale;QuotaInteressi;DebitoResiduo;Assicurazione;AltreSpese;Nota\n';
    p.righe.forEach(function (x) {
      csv += [x.n, G.dmy(G.fromIso(x.data)), G.csvNum(x.rata), G.csvNum(x.cap), G.csvNum(x.int),
        G.csvNum(x.res), G.csvNum(x.ass || 0), G.csvNum(x.alt || 0), String(x.nota || '').replace(/;/g, '|')].join(';') + '\n';
    });
    G.download('Piano_' + r.nome.replace(/\s+/g, '_') + '.csv', csv);
    G.toast('Piano esportato');
  }

  /* ══════════ AZIONI ══════════ */
  function reopen(sel) { G.refresh(); setTimeout(function () { G.openM(sel); }, 50); }
  function writePiano(r, righe, meta, tipo, errori) {
    G.mutate(function () {
      r.extra = r.extra || {};
      var old = pianoOf(r);
      r.extra.piano = { tipo: tipo, meta: meta, righe: righe, errori: errori || [], fisco: (old && old.fisco) || {} };
      if (r.extra.fisco) { delete r.extra.fisco; G.toast('Flag 730 rimosso dalla rata: gli interessi arrivano dal piano', 'warn'); }
      G.cloudSet('SpeseRicorrenti', r);
    }, 'Piano allegato: ' + righe.length + ' rate');
  }
  function bindOnce() {
    document.addEventListener('click', function (ev) {
      var t = ev.target;
      var cl = t.closest('#mPnList [data-close],#mPnEdit [data-close],#mPnEst [data-close]');
      if (cl) { var m = cl.closest('.modal'); if (m) m.classList.remove('open'); return; }
      if (t.closest('#pnBtn')) { reopen('#mPnList'); return; }
      if (t.closest('#pnBack')) { reopen('#mPnList'); return; }
      if (t.closest('#pnEBack')) { reopen('#mPnEdit'); return; }
      var at = t.closest('#pnAttach'); if (at) { PN.src = at.dataset.src; reopen('#mPnEdit'); return; }
      var po = t.closest('#pnOpen'); if (po) { PN.src = po.dataset.src; reopen('#mPnEdit'); return; }
      var pe = t.closest('#pnEst'); if (pe) { PN.src = pe.dataset.src; PN.est = null; reopen('#mPnEst'); return; }
      var co = t.closest('.pn-open'); if (co) { PN.src = co.closest('.pn-card').dataset.src; reopen('#mPnEdit'); return; }
      var ce = t.closest('.pn-est'); if (ce) { PN.src = ce.closest('.pn-card').dataset.src; PN.est = null; reopen('#mPnEst'); return; }
      if (t.closest('#pnNew')) {
        var s = G.getVal('pnSrc'); if (!s) { G.toast('Scegli una voce', 'warn'); return; }
        PN.src = s; PN.nuovoTipo = G.getVal('pnTipo'); reopen('#mPnEdit'); return;
      }
      if (t.closest('#pnImp')) { var f = document.getElementById('pnFile'); if (f) f.click(); return; }
      if (t.closest('#pnCalc')) {
        var r = rec(PN.src); if (!r) return;
        var meta = {
          capitale: parseFloat(G.getVal('pnCap')) || 0, tasso: parseFloat(G.getVal('pnTasso')) || 0,
          durata: parseInt(G.getVal('pnDur'), 10) || 1, dataPrima: G.getVal('pnPrima') || G.iso(new Date()),
          metodo: G.getVal('pnMetodo')
        };
        if (meta.capitale <= 0 || meta.durata <= 0) { G.toast('Capitale e durata obbligatori', 'err'); return; }
        writePiano(r, genera(meta.capitale, meta.tasso, meta.durata, meta.dataPrima, meta.metodo), meta, G.getVal('pnTipoE'), []);
        reopen('#mPnEdit'); return;
      }
      if (t.closest('#pnExp')) { exportPiano(); return; }
      if (t.closest('#pnDel')) {
        var r2 = rec(PN.src);
        if (r2 && window.confirm('Rimuovere il piano allegato? La rata nel registro non cambia.')) {
          G.mutate(function () { delete r2.extra.piano; G.cloudSet('SpeseRicorrenti', r2); }, 'Piano rimosso');
          reopen('#mPnList');
        }
        return;
      }
      if (t.closest('#pnFiscoSave')) {
        var r3 = rec(PN.src), p3 = r3 ? pianoOf(r3) : null; if (!p3) return;
        G.mutate(function () {
          p3.fisco = { intestatario: G.getVal('pnInt'), dichiarante: G.getVal('pnDic'), quota: parseFloat(G.getVal('pnQuota')) || 100, split: true };
          r3.extra.piano = p3; G.cloudSet('SpeseRicorrenti', r3);
        }, 'Intestazione 730 del piano salvata');
        reopen('#mPnEdit'); return;
      }
      if (t.closest('#pnEst2')) { PN.est = null; reopen('#mPnEst'); return; }
      if (t.closest('#pnESave')) {
        var r4 = rec(PN.src), p4 = r4 ? pianoOf(r4) : null; if (!p4) return;
        var nome = G.getVal('pnENome').trim() || ('Scenario ' + (PN.sims.length + 1));
        var e = PN.est || {};
        var res = analizza(p4, e.data || G.iso(new Date()), e.tipo || p4.tipo, !!e.parziale, e.importo || 0, e.modo || 'durata');
        PN.sims.unshift({ id: G.uid(), src: PN.src, nome: nome, res: res, at: new Date().toISOString() });
        save(); G.setVal('pnENome', ''); reopen('#mPnEst');
        G.toast('Scenario salvato: ' + nome); return;
      }
      var sd = t.closest('.pn-sdel');
      if (sd) { PN.sims = PN.sims.filter(function (x) { return x.id !== sd.closest('.pn-sim').dataset.sid; }); save(); reopen('#mPnEst'); return; }
    });
    document.addEventListener('change', function (ev) {
      var t = ev.target;
      if (t.id === 'pnFile') {
        var file = t.files[0]; if (!file) return;
        var rd = new FileReader();
        rd.onload = function () {
          var res = parsePiano(String(rd.result));
          if (res.err) { G.toast(res.err, 'err'); t.value = ''; return; }
          var r = rec(PN.src); if (!r) return;
          var meta = {
            capitale: parseFloat(G.getVal('pnCap')) || (res.righe[0].res + res.righe[0].cap),
            tasso: parseFloat(G.getVal('pnTasso')) || G.round2(stimaTasso({ righe: res.righe })),
            durata: res.righe.length, dataPrima: res.righe[0].data, metodo: 'francese'
          };
          writePiano(r, res.righe, meta, G.getVal('pnTipoE') || PN.nuovoTipo || 'mutuo', res.errori);
          if (res.errori.length) G.toast(res.errori.length + ' anomalie: vedi il riquadro giallo', 'warn');
          reopen('#mPnEdit'); t.value = '';
        };
        rd.readAsText(file); return;
      }
      if (['pnEData', 'pnETipo', 'pnEImp', 'pnEModo', 'pnEParz'].indexOf(t.id) >= 0) {
        PN.est = {
          data: G.getVal('pnEData') || G.iso(new Date()),
          tipo: G.getVal('pnETipo'), parziale: G.getChk('pnEParz'),
          importo: parseFloat(G.getVal('pnEImp')) || 0, modo: G.getVal('pnEModo') || 'durata'
        };
        reopen('#mPnEst'); return;
      }
    });
  }

  /* ══════════ AVVIO ══════════ */
  G.on('lifecycle.init', function () {
    if (PN.initialized) return;
    PN.initialized = true;
    injectStyle(); load(); bindOnce(); G.refresh();
    G.toast('Modulo piani attivo · ' + conPiano().length + ' piani allegati');
  });
  if (G.S && G.S.spese && !PN.initialized) {
    PN.initialized = true; injectStyle(); load(); bindOnce(); G.refresh();
  }
})();
