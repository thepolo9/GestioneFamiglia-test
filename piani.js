 /* ============================================================================
   GestioneFamiglia — modulo PIANI (v7)
   Nessuna scrittura automatica sui dati: solo ripristino di piani persi,
   cercati nell'archivio del modulo e nei backup automatici del nucleo.
   Piani reali, manuali e ipotetici liberi. Estinzione totale e parziale con
   confronto dei due modi. Somma per periodo. Scadenziario unificato.
   ========================================================================== */
(function () {
  'use strict';
  var G = window.GF;
  if (!G) { if (window.console) console.error('[piani] nucleo GF assente'); return; }

  var LS = 'gf_piani_v2', LS_OLD = 'gf_piani_v1', LS_BKP = 'gf_piani_bkp_v2';
  var TIPI = [['mutuo', 'Mutuo prima casa'], ['mutuo2', 'Mutuo seconda casa'], ['prestito', 'Prestito / finanziamento'],
              ['leasing', 'Leasing'], ['manuale', 'Piano manuale (PayPal, rateizzazioni)']];
  var PN = {
    ready: false, busy: false, sims: [], lib: [], bkp: {}, src: '', libId: '', est: null,
    nuovoTipo: 'mutuo', z: 140, perDa: '', perA: '', scadGiorni: 30, q: '', lastRec: []
  };

  /* ---------- contenitore ---------- */
  function host() {
    var h = document.getElementById('pnHost');
    if (!h) { h = document.createElement('div'); h.id = 'pnHost'; document.body.appendChild(h); }
    return h;
  }
  function show(id, builder) {
    var h = host(), slot = document.getElementById('pnslot_' + id);
    if (!slot) { slot = document.createElement('div'); slot.id = 'pnslot_' + id; h.appendChild(slot); }
    var html = '';
    try { html = builder(); }
    catch (e) {
      if (window.console) console.error('[piani] pannello ' + id, e);
      html = '<div class="modal" id="' + id + '"><div class="mcard"><h2>Errore pannello <button class="icon x" data-close>x</button></h2>' +
        '<p class="note warn">' + G.esc(e && e.message ? e.message : String(e)) + '</p></div></div>';
    }
    slot.innerHTML = html;
    if (id === 'mPnList') PN.missCache = null;
    var m = slot.querySelector('.modal');
    if (!m) return false;
    m.classList.add('open');
    m.style.zIndex = String(++PN.z);
    m.addEventListener('click', function (e) { if (e.target === m) m.classList.remove('open'); });
    var f = m.querySelector('input:not([type=file]),select,button');
    if (f) setTimeout(function () { try { f.focus(); } catch (e) {} }, 50);
    return true;
  }
  function hide(id) {
    var s = document.getElementById('pnslot_' + id);
    if (s) { var m = s.querySelector('.modal'); if (m) m.classList.remove('open'); }
  }

  /* ---------- dati ---------- */
  function rec(src) {
    return G.S.spese.find(function (x) { return x.id === src; }) ||
           G.S.movimenti.find(function (x) { return x.id === src; }) || null;
  }
  function tutte() { return G.S.spese.concat(G.S.movimenti); }
  function pianoOf(r) { return r && r.extra && r.extra.piano && Array.isArray(r.extra.piano.righe) ? r.extra.piano : null; }
  function libById(id) { return PN.lib.find(function (x) { return x.id === id; }) || null; }
  function corrente() {
    if (PN.libId) { var l = libById(PN.libId); return l ? { p: l, r: null, lib: true, nome: l.nome } : null; }
    var r = rec(PN.src); if (!r) return null;
    return { p: pianoOf(r), r: r, lib: false, nome: r.nome };
  }
  function conPiano() { return tutte().filter(function (r) { return !!pianoOf(r); }); }
  function isManuale(p) { return p && p.tipo === 'manuale'; }
  function isFin(p) { return p && !isManuale(p); }
  function round(v) { return Math.round((Number(v) || 0) * 100) / 100; }
  function contoLabel(r) { return r ? (r.banca === 'F' ? 'Fineco' : 'Intesa') + ' · ' + (G.CONTO_LBL[r.conto] || r.conto) : 'piano ipotetico'; }

  function load() {
    try {
      var raw = localStorage.getItem(LS) || localStorage.getItem(LS_OLD);
      var d = raw ? JSON.parse(raw) : null;
      PN.sims = d && Array.isArray(d.sims) ? d.sims : [];
      PN.lib = d && Array.isArray(d.lib) ? d.lib : [];
    } catch (e) { PN.sims = []; PN.lib = []; }
    try { var b = JSON.parse(localStorage.getItem(LS_BKP)); PN.bkp = b && typeof b === 'object' ? b : {}; }
    catch (e) { PN.bkp = {}; }
  }
  function save() {
    try { localStorage.setItem(LS, JSON.stringify({ sims: PN.sims.slice(0, 60), lib: PN.lib })); } catch (e) {}
    try { localStorage.setItem(LS_BKP, JSON.stringify(PN.bkp)); } catch (e) {}
    if (G.cloud && G.cloud.on && G.cloud.db && !G.isLocked()) {
      try {
        G.cloud.db.collection('Piani').doc('stato').set({ sims: PN.sims.slice(0, 60), lib: PN.lib, ts: new Date().toISOString() }).catch(function () {});
        G.cloud.db.collection('Piani').doc('archivio').set({ bkp: PN.bkp, ts: new Date().toISOString() }).catch(function () {});
      } catch (e) {}
    }
  }
  function bkpSave(id, p) {
    if (!id || !p || !Array.isArray(p.righe) || !p.righe.length) return;
    var old = PN.bkp[id];
    if (old && JSON.stringify(old.p) === JSON.stringify(p)) return;
    PN.bkp[id] = { p: JSON.parse(JSON.stringify(p)), ts: Date.now() };
    try { localStorage.setItem(LS_BKP, JSON.stringify(PN.bkp)); } catch (e) {}
  }
  function cercaPiano(id) {
    var b = PN.bkp[id];
    if (b && b.p && Array.isArray(b.p.righe) && b.p.righe.length) {
      return { p: b.p, fonte: 'archivio del modulo', ts: b.ts };
    }
    var bks = G.backups || [];
    for (var i = 0; i < bks.length; i++) {
      var arr = (bks[i].spese || []).concat(bks[i].movimenti || []);
      var hit = arr.find(function (x) {
        return x.id === id && x.extra && x.extra.piano && Array.isArray(x.extra.piano.righe) && x.extra.piano.righe.length;
      });
      if (hit) return { p: hit.extra.piano, fonte: 'backup del ' + G.dmy(new Date(bks[i].at)), ts: new Date(bks[i].at).getTime() };
    }
    return null;
  }
  function recuperabili() {
    var out = [];
    tutte().forEach(function (r) {
      if (pianoOf(r)) return;
      var f = cercaPiano(r.id);
      if (f) out.push({ id: r.id, nome: r.nome, p: f.p, fonte: f.fonte, ts: f.ts });
    });
    return out;
  }
  function proteggi(notify) {
    if (PN.busy) return 0;
    conPiano().forEach(function (r) { bkpSave(r.id, pianoOf(r)); });
    var miss = recuperabili();
    if (!miss.length) return 0;
    PN.busy = true;
    PN.lastRec = miss.slice();
    G.mutate(function () {
      miss.forEach(function (m) {
        var r = rec(m.id); if (!r) return;
        r.extra = r.extra || {};
        r.extra.piano = JSON.parse(JSON.stringify(m.p));
        G.cloudSet(G.recordCol(r), r);
        PN.bkp[r.id] = { p: JSON.parse(JSON.stringify(m.p)), ts: m.ts || Date.now() };
      });
      try { localStorage.setItem(LS_BKP, JSON.stringify(PN.bkp)); } catch (e) {}
    }, 'Ripristinati ' + miss.length + ' piani persi');
    PN.busy = false;
    if (notify) G.toast('Recuperati ' + miss.length + ' piani');
    return miss.length;
  }
  function attachCloud() {
    if (!G.cloud || !G.cloud.on || !G.cloud.db || G.isLocked()) return;
    try {
      G.cloud.db.collection('Piani').doc('archivio').onSnapshot(function (doc) {
        if (G.isLocked()) return;
        var d = doc.data();
        if (!d || !d.bkp) { save(); return; }
        var nuovo = false;
        Object.keys(d.bkp).forEach(function (k) {
          if (!PN.bkp[k] || (d.bkp[k].ts || 0) > (PN.bkp[k].ts || 0)) { PN.bkp[k] = d.bkp[k]; nuovo = true; }
        });
        if (nuovo) {
          try { localStorage.setItem(LS_BKP, JSON.stringify(PN.bkp)); } catch (e) {}
          setTimeout(function () { proteggi(false); }, 500);
        }
      }, function () {});
    } catch (e) {}
  }

  /* ---------- calcoli ---------- */
  function genera(capitale, tasso, durata, primaData, metodo) {
    var C = Number(capitale) || 0, n = Math.max(1, parseInt(durata, 10) || 1), i = (Number(tasso) || 0) / 100 / 12;
    var d = G.fromIso(primaData), res = C, out = [];
    var rataFissa = i > 0 ? C * i / (1 - Math.pow(1 + i, -n)) : C / n, capFisso = C / n;
    for (var k = 0; k < n; k++) {
      var data = new Date(d.getFullYear(), d.getMonth() + k, d.getDate(), 12), inte = res * i;
      var cap = metodo === 'italiano' ? capFisso : rataFissa - inte;
      if (k === n - 1) cap = res;
      var rata = cap + inte;
      res = Math.max(0, res - cap);
      out.push({ n: k + 1, data: G.iso(data), rata: round(rata), cap: round(cap), int: round(inte), res: round(res), ass: 0, alt: 0, nota: '', pagata: false });
    }
    return out;
  }
  function stimaTasso(p) {
    var r0 = p.righe[0]; if (!r0) return 0;
    var res0 = (Number(r0.res) || 0) + (Number(r0.cap) || 0);
    if (!res0) return 0;
    return (Number(r0.int) || 0) / res0 * 12 * 100;
  }
  function interessiAnno(p, a) {
    return p.righe.filter(function (x) { return String(x.data).slice(0, 4) === String(a); })
      .reduce(function (s, x) { return s + (Number(x.int) || 0); }, 0);
  }
  function sommePeriodo(p, da, a) {
    var rs = p.righe.filter(function (x) { return (!da || x.data >= da) && (!a || x.data <= a); });
    return {
      n: rs.length,
      rata: round(rs.reduce(function (s, x) { return s + (Number(x.rata) || 0); }, 0)),
      cap: round(rs.reduce(function (s, x) { return s + (Number(x.cap) || 0); }, 0)),
      int: round(rs.reduce(function (s, x) { return s + (Number(x.int) || 0); }, 0))
    };
  }
  function simulInt(res, i, n, rata) {
    var r = res, t = 0;
    for (var k = 0; k < n; k++) { var it = r * i, c = Math.min(r, rata - it); t += it; r = Math.max(0, r - c); }
    return round(t);
  }
  function analizza(p, dataStr, tipoFin, parz, impParz, modo) {
    var D = G.fromIso(dataStr);
    var pass = p.righe.filter(function (x) { return G.fromIso(x.data) <= D; });
    var fut = p.righe.filter(function (x) { return G.fromIso(x.data) > D; });
    var residuo = pass.length ? pass[pass.length - 1].res
      : ((p.meta && p.meta.capitale) ? p.meta.capitale : (p.righe[0] ? p.righe[0].res + p.righe[0].cap : 0));
    var intFut = fut.reduce(function (s, x) { return s + (Number(x.int) || 0); }, 0);
    var rataAtt = fut.length ? fut[0].rata : (pass.length ? pass[pass.length - 1].rata : 0);
    var nRes = fut.length, tasso = (p.meta && p.meta.tasso) || stimaTasso(p);
    var penPct = (tipoFin === 'prestito' || tipoFin === 'leasing') ? (nRes > 12 ? 1 : 0.5) : 0;
    var base = residuo, nRes2 = residuo, nInt = 0, nRata = rataAtt, nN = nRes;
    var imp = Math.max(0, Math.min(residuo, Number(impParz) || 0));
    if (parz) {
      nRes2 = residuo - imp;
      var i = tasso / 100 / 12;
      if (modo === 'durata') {
        nRata = rataAtt;
        nN = i > 0 ? Math.ceil(-Math.log(1 - nRes2 * i / nRata) / Math.log(1 + i)) : Math.ceil(nRes2 / nRata);
        if (!isFinite(nN) || nN < 1) nN = 1;
        nInt = simulInt(nRes2, i, nN, nRata);
      } else {
        nN = nRes;
        nRata = i > 0 ? nRes2 * i / (1 - Math.pow(1 + i, -nN)) : nRes2 / nN;
        nInt = simulInt(nRes2, i, nN, nRata);
      }
      base = imp;
    }
    var penale = round(base * penPct / 100), esborso = round(base + penale);
    var risp = round(parz ? intFut - nInt : intFut), detr = round(risp * 0.19), netto = round(risp - penale - detr);
    return {
      data: dataStr, residuo: round(residuo), nRes: nRes, rataAtt: round(rataAtt), intFuturi: round(intFut),
      penPct: penPct, penale: penale, esborso: esborso, detrPersa: detr, netto: netto, intRisparmiati: risp,
      parziale: parz, importo: round(imp), modo: modo, nuovaRes: round(nRes2), nuovaRata: round(nRata),
      nuovoN: nN, nuoviInt: round(nInt), tasso: round(tasso * 100) / 100
    };
  }

  /* ---------- stili ---------- */
  function injectStyle() {
    if (document.getElementById('pn-style')) return;
    var s = document.createElement('style');
    s.id = 'pn-style';
    s.textContent = [
      'body.locked #pnHost{visibility:hidden!important;pointer-events:none!important}',
      '#pnHost .modal{position:fixed;inset:0;display:none;place-items:center;background:var(--scrim);-webkit-backdrop-filter:blur(6px);backdrop-filter:blur(6px);padding:16px}',
      '#pnHost .modal.open{display:grid}',
      '@media (max-width:600px){#pnHost .modal{padding:0;align-items:flex-end}}',
      '.tag.pn-p{color:var(--violet);border-style:solid;font-weight:700}',
      '.tag.pn-m{color:var(--amber);border-style:solid;font-weight:700}',
      '.tag.pn-h{color:var(--cyan);border-style:dashed;font-weight:700}',
      '.tag.pn-d{color:var(--warn);border-style:dashed}',
      '.pn-line{font-size:9.5px;display:block;color:var(--faint)}',
      '.pn-stat{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin:10px 0}',
      '.pn-stat .t{background:var(--surface2);border:1px solid var(--line2);border-radius:10px;padding:8px 10px}',
      '.pn-stat .t small{display:block;font-size:9.5px;text-transform:uppercase;letter-spacing:.6px;color:var(--faint);font-weight:600}',
      '.pn-stat .t b{font-family:var(--disp);font-size:15px;font-variant-numeric:tabular-nums}',
      '.pn-card{border:1px solid var(--line);border-radius:12px;padding:10px 12px;margin-bottom:8px;background:var(--surface2)}',
      '.pn-card.hyp{border-color:rgba(62,195,255,.45);background:rgba(62,195,255,.06)}',
      '.pn-card .hd{display:flex;gap:8px;align-items:center;flex-wrap:wrap}',
      '.pn-card .hd b{font-family:var(--disp);font-size:14px}',
      '.pn-card .meta{font-size:11px;color:var(--muted);margin-top:4px}',
      '.pn-tb{width:100%;border-collapse:collapse;font-size:11px}',
      '.pn-tb th{position:sticky;top:0;background:var(--surface2);text-align:right;padding:5px 7px;font-size:9.5px;text-transform:uppercase;letter-spacing:.5px;color:var(--faint);border-bottom:1px solid var(--line2)}',
      '.pn-tb th:first-child,.pn-tb td:first-child{text-align:left}',
      '.pn-tb td{padding:4px 7px;border-bottom:1px solid var(--line);text-align:right;font-variant-numeric:tabular-nums}',
      '.pn-tb tr.past td{color:var(--faint)}',
      '.pn-tb tr.cur td{background:rgba(139,92,246,.14);font-weight:700}',
      '.pn-sim{border:1px solid var(--line2);border-radius:12px;padding:10px 12px;margin-bottom:8px;background:linear-gradient(160deg,var(--surface),var(--surface2))}',
      '.pn-sim .hd{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:6px}',
      '.pn-sim .hd b{font-family:var(--disp);font-size:14px}',
      '.pn-sim .net{margin-left:auto;font-family:var(--disp);font-size:17px;font-weight:700}',
      '.pn-two{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin:8px 0}',
      '.pn-two .col{border:1px solid var(--line2);border-radius:12px;padding:10px;background:var(--surface2)}',
      '.pn-two .col.best{border-color:var(--ok);background:rgba(61,220,132,.08)}',
      '.pn-two .col h4{font-family:var(--disp);font-size:12px;text-transform:uppercase;letter-spacing:.5px;margin-bottom:6px}',
      '.pn-kv{display:grid;grid-template-columns:1fr auto;gap:3px 10px;font-size:11.5px}',
      '.pn-kv span:nth-child(even){text-align:right;font-variant-numeric:tabular-nums;font-weight:600}',
      '.pn-warn{border:1px solid rgba(255,176,32,.4);background:rgba(255,176,32,.08);border-radius:10px;padding:8px 10px;font-size:11.5px;color:var(--warn);margin-bottom:8px}',
      '.pn-ok{border:1px solid rgba(61,220,132,.4);background:rgba(61,220,132,.08);border-radius:10px;padding:8px 10px;font-size:11.5px;color:var(--ok);margin-bottom:8px}',
      '.pn-empty{padding:22px 12px;text-align:center;color:var(--faint);font-size:12px}',
      '.pn-mrow{display:grid;grid-template-columns:44px 140px 1fr 110px 90px 34px;gap:6px;align-items:center;margin-bottom:6px}',
      '.pn-mrow input{padding:4px 6px;font-size:11.5px;border-radius:7px;min-width:0}',
      '.pn-bar{height:8px;border-radius:5px;background:var(--bg2);border:1px solid var(--line);overflow:hidden;margin-top:6px}',
      '.pn-bar i{display:block;height:100%;background:linear-gradient(90deg,var(--violet),var(--lime))}',
      '.pn-sw{display:flex;align-items:center;justify-content:space-between;gap:10px;width:100%}',
      '.pn-sc{display:grid;grid-template-columns:92px 1fr 104px 110px;gap:8px;align-items:center;border:1px solid var(--line);border-radius:10px;padding:7px 9px;margin-bottom:5px;background:var(--surface2);font-size:11.5px}',
      '.pn-sc .d{font-family:var(--mono);font-size:10.5px;color:var(--muted)}',
      '.pn-sc .v{text-align:right;font-family:var(--disp);font-weight:700}',
      '.pn-sc.soon{border-color:rgba(255,93,93,.5)}',
      '.pn-sc.week{border-color:rgba(255,176,32,.5)}',
      '@media (max-width:760px){.pn-stat{grid-template-columns:1fr 1fr}.pn-mrow{grid-template-columns:36px 1fr 90px}.pn-mrow .pn-m3{grid-column:1/-1}.pn-two{grid-template-columns:1fr}.pn-sc{grid-template-columns:84px 1fr 92px}.pn-sc .pn-s3{grid-column:2/-1}}'
    ].join('\n');
    document.head.appendChild(s);
  }
  function opts(list, sel, empty) {
    var h = empty != null ? '<option value="">' + G.esc(empty) + '</option>' : '';
    return h + list.map(function (o) {
      var v = Array.isArray(o) ? o[0] : o, l = Array.isArray(o) ? o[1] : o;
      return '<option value="' + G.esc(v) + '"' + (String(v) === String(sel) ? ' selected' : '') + '>' + G.esc(l) + '</option>';
    }).join('');
  }
  function fiscoData() {
    try { return JSON.parse(localStorage.getItem('gf_fisco_v2')) || JSON.parse(localStorage.getItem('gf_fisco_v1')); }
    catch (e) { return null; }
  }
  function personeOpts(sel) {
    var d = fiscoData(), l = [];
    if (d && d.persone) l = d.persone.map(function (p) { return [p.id, p.nome]; });
    if (!l.length) l = [['matteo', 'Matteo'], ['marta', 'Marta'], ['camilla', 'Camilla'], ['carlotta', 'Carlotta']];
    return opts(l, sel, '— scegli —');
  }
  function dicOpts(sel) {
    var d = fiscoData(), l = [];
    if (d && d.persone) l = d.persone.filter(function (p) { return p.ruolo === 'dichiarante'; }).map(function (p) { return [p.id, p.nome]; });
    if (!l.length) l = [['matteo', 'Matteo'], ['marta', 'Marta']];
    return opts(l, sel, '— scegli —');
  }

  /* ---------- hook ---------- */
  G.on('row.tags', function (o) {
    var r = rec(o.src), p = r ? pianoOf(r) : null;
    if (!p) return [];
    if (isManuale(p)) return ['<span class="tag pn-m" title="Piano manuale allegato">piano man</span>'];
    var out = ['<span class="tag pn-p" title="Piano di ammortamento: gli interessi vanno nel 730">piano</span>'];
    if (o.ym) {
      var x = p.righe.find(function (z) { return String(z.data).slice(0, 7) === o.ym; });
      if (x) {
        var d = Math.abs(Math.abs(G.effImporto(r, o.ym)) - (Number(x.rata) || 0));
        if (d > 0.02) out.push('<span class="tag pn-d" title="La rata inserita differisce dal piano">Δ ' + G.money(d) + '</span>');
      }
    }
    return out;
  });
  G.on('row.extra', function (o) {
    var r = rec(o.src), p = r ? pianoOf(r) : null;
    if (!p || !o.ym) return [];
    var x = p.righe.find(function (z) { return String(z.data).slice(0, 7) === o.ym; });
    if (!x) return [];
    if (isManuale(p)) return ['<small class="pn-line">' + G.esc(p.fornitore || 'piano manuale') + ' · rata ' + G.money(x.rata) + (x.pagata ? ' · pagata' : '') + '</small>'];
    return ['<small class="pn-line">capitale ' + G.money(x.cap) + ' · interessi ' + G.money(x.int) + ' · residuo ' + G.money(x.res) + '</small>'];
  });
  G.on('fisco.rows', function (a) {
    var out = [];
    conPiano().forEach(function (r) {
      var p = pianoOf(r);
      if (!isFin(p)) return;
      var tot = interessiAnno(p, a);
      if (!tot) return;
      var c = p.fisco || {};
      out.push({
        fonte: 'allegato', key: 'piano@' + r.id + '@' + a, data: a + '-12-31',
        descrizione: 'Interessi ' + r.nome + ' ' + a, importo: tot, tipo: 'mutuo', metodo: 'Addebito SDD',
        intestatario: c.intestatario || '', dichiarante: c.dichiarante || '',
        quota: c.quota == null ? 100 : c.quota, split: c.split !== false, basePct: 100,
        documento: 'Piano di ammortamento', piano: null
      });
    });
    return out;
  });
    G.on('toolbar.buttons', function () {
    return '<button id="pnBtn" title="Piani reali, manuali e ipotetici">Piani <b>' +
      G.fmtInt(conPiano().length + PN.lib.length) + '</b></button>' +
      '<button id="pnScad" title="Scadenziario unificato">Scadenze</button>';
  });
  G.on('drawer.sections', function (o, src) {
    if (!src) return '';
    var p = pianoOf(src);
    if (!p) {
      var f = cercaPiano(src.id);
      var h = '<div class="hr"></div><div class="field"><label>Piano</label>';
      if (f) {
        h += '<p class="pn-warn">Trovato un piano di ' + G.fmtInt(f.p.righe.length) + ' rate in ' + G.esc(f.fonte) + '. Non e sulla voce.</p>' +
          '<button class="mini warn pn-heal" data-src="' + G.esc(src.id) + '">Ripristina il piano</button> ';
      }
      h += '<button class="mini primary" id="pnAttach" data-src="' + G.esc(src.id) + '">Allega piano</button>' +
        '<p class="note" style="margin-top:6px">Finanziamento (calcolo, estinzione, interessi al 730) oppure manuale (PayPal, rateizzazioni).</p></div>';
      return h;
    }
    var x2 = p.righe.find(function (z) { return String(z.data).slice(0, 7) === o.ym; });
    if (isManuale(p)) {
      return '<div class="hr"></div><div class="field"><label>Piano manuale · ' + G.esc(p.fornitore || '') + ' · ' + G.esc(contoLabel(src)) + '</label>' +
        (x2 ? '<div class="pn-kv"><span>Rata</span><span>' + G.money(x2.rata) + '</span><span>Stato</span><span>' + (x2.pagata ? 'pagata' : 'da pagare') + '</span></div>'
            : '<p class="note">Nessuna rata in questo mese.</p>') +
        '<div class="mfoot" style="justify-content:flex-start;margin-top:8px"><button class="mini primary pn-open" data-src="' + G.esc(src.id) + '">Apri piano</button></div></div>';
    }
    var q = x2 ? Math.abs(Math.abs(G.effImporto(src, o.ym)) - x2.rata) : 0;
    var hh = '<div class="hr"></div><div class="field"><label>Piano di ammortamento · ' + G.esc(contoLabel(src)) + ' · ' + G.fmtInt(p.righe.length) + ' rate</label>';
    if (x2) {
      hh += '<div class="pn-kv"><span>Rata da piano</span><span>' + G.money(x2.rata) + '</span>' +
        '<span>Quota capitale</span><span>' + G.money(x2.cap) + '</span>' +
        '<span>Quota interessi</span><span class="pos">' + G.money(x2.int) + '</span>' +
        '<span>Debito residuo</span><span>' + G.money(x2.res) + '</span></div>';
    } else {
      hh += '<p class="note">Nessuna rata del piano in questo mese.</p>';
    }
    if (q > 0.02) hh += '<div class="pn-warn" style="margin-top:8px">La rata inserita differisce dal piano di ' + G.money(q) + '. Il piano non sovrascrive nulla.</div>';
    var iy = interessiAnno(p, o.data.getFullYear());
    hh += '<p class="note ok" style="margin-top:6px">Interessi ' + o.data.getFullYear() + ': <b>' + G.money(iy) + '</b> · entrano nel 730 come detrazione.</p>';
    if (src.extra && src.extra.fisco) {
      hh += '<p class="pn-warn" style="margin-top:6px">La voce ha anche il flag 730 acceso: la rata verrebbe contata insieme agli interessi. Apri il 730 sul dettaglio e togli il flag.</p>';
    }
    hh += '<div class="mfoot" style="justify-content:flex-start;margin-top:8px">' +
      '<button class="mini primary pn-open" data-src="' + G.esc(src.id) + '">Apri piano</button>' +
      '<button class="mini pn-est" data-src="' + G.esc(src.id) + '">Simula estinzione</button></div></div>';
    return hh;
  });
  G.on('lifecycle.afterMutate', function () {
    if (PN.busy) return;
    conPiano().forEach(function (r) { bkpSave(r.id, pianoOf(r)); });
  });
  G.on('lifecycle.cloudData', function () { setTimeout(function () { proteggi(false); }, 350); });
  G.on('lifecycle.unlock', function () {
    setTimeout(attachCloud, 1700);
    setTimeout(function () { proteggi(false); }, 2100);
  });
  G.on('lifecycle.cloudReady', function () { setTimeout(attachCloud, 900); });

  /* ---------- pannello elenco ---------- */
  function panelList() {
    var oggi = G.iso(new Date()), q = PN.q.toLowerCase();
    function ok(n) { return !q || String(n).toLowerCase().indexOf(q) >= 0; }
    var reali = conPiano().filter(function (r) { return ok(r.nome); }).map(function (r) {
      var p = pianoOf(r);
      if (isManuale(p)) {
        var dp = p.righe.filter(function (x) { return !x.pagata; }).length;
        return '<div class="pn-card" data-src="' + G.esc(r.id) + '"><div class="hd"><b>' + G.esc(r.nome) + '</b><span class="tag pn-m">manuale</span>' +
          '<span style="font-size:11px;color:var(--muted)">' + G.esc(p.fornitore || '') + ' · ' + G.esc(contoLabel(r)) + '</span>' +
          '<span style="flex:1"></span><button class="mini primary pn-open">Apri</button></div>' +
          '<div class="meta">' + G.fmtInt(p.righe.length) + ' rate · ' + G.fmtInt(dp) + ' da pagare · totale ' +
          G.money(p.righe.reduce(function (a, x) { return a + x.rata; }, 0)) + '</div></div>';
      }
      var pass = p.righe.filter(function (x) { return x.data <= oggi; });
      var res = pass.length ? pass[pass.length - 1].res : ((p.meta && p.meta.capitale) || 0);
      var tot = p.righe.reduce(function (a, x) { return a + x.rata; }, 0);
      var pag = tot ? (tot - p.righe.filter(function (x) { return x.data > oggi; }).reduce(function (a, x) { return a + x.rata; }, 0)) / tot * 100 : 0;
      var px = p.righe.find(function (x) { return x.data > oggi; });
      return '<div class="pn-card" data-src="' + G.esc(r.id) + '"><div class="hd"><b>' + G.esc(r.nome) + '</b>' +
        '<span class="tag pn-p">' + G.esc((TIPI.find(function (t) { return t[0] === p.tipo; }) || ['', p.tipo])[1]) + '</span>' +
        '<span style="font-size:11px;color:var(--muted)">' + G.esc(contoLabel(r)) + ' · ' + G.fmtInt(p.righe.length) + ' rate · ' +
        (p.meta && p.meta.tasso != null ? p.meta.tasso : round(stimaTasso(p))) + '%</span>' +
        '<span style="flex:1"></span><button class="mini primary pn-open">Apri</button><button class="mini pn-est">Estinzione</button></div>' +
        '<div class="meta">Residuo oggi <b>' + G.money(res) + '</b> · pagato ' + Math.round(pag) + '% · prossima ' +
        (px ? G.dmy(G.fromIso(px.data)) : 'concluso') + ' · interessi ' + new Date().getFullYear() + ' ' + G.money(interessiAnno(p, new Date().getFullYear())) + '</div>' +
        '<div class="pn-bar"><i style="width:' + pag.toFixed(1) + '%"></i></div></div>';
    }).join('');
    var ipot = PN.lib.filter(function (l) { return ok(l.nome); }).map(function (l) {
      var tot = l.righe.reduce(function (a, x) { return a + x.rata; }, 0), it = l.righe.reduce(function (a, x) { return a + x.int; }, 0);
      return '<div class="pn-card hyp" data-lib="' + G.esc(l.id) + '"><div class="hd"><b>' + G.esc(l.nome) + '</b><span class="tag pn-h">ipotetico</span>' +
        '<span style="font-size:11px;color:var(--muted)">' + G.money(l.meta.capitale) + ' · ' + l.meta.tasso + '% · ' + l.meta.durata + ' mesi</span>' +
        '<span style="flex:1"></span><button class="mini primary pn-lopen">Apri</button><button class="mini pn-lest">Estinzione</button>' +
        '<button class="mini danger pn-ldel">x</button></div>' +
        '<div class="meta">Rata ' + G.money(l.righe[0] ? l.righe[0].rata : 0) + ' · totale ' + G.money(tot) + ' · interessi ' + G.money(it) + ' · non entra nel 730</div></div>';
    }).join('');
    var miss = PN.missCache || (PN.missCache = recuperabili());
    var recBox = miss.length
      ? '<div class="pn-warn"><b>' + miss.length + ' piani trovati ma non sulla voce.</b><br>' +
        miss.map(function (m) { return G.esc(m.nome) + ' · ' + G.fmtInt(m.p.righe.length) + ' rate · ' + G.esc(m.fonte); }).join('<br>') +
        '<div class="mfoot" style="justify-content:flex-start;margin-top:8px"><button class="primary" id="pnHealAll">Ripristina tutti</button></div></div>'
      : '';
    var senza = tutte().filter(function (r) { return !pianoOf(r) && ok(r.nome); });
    return '<div class="modal" id="mPnList"><div class="mcard wide"><h2>Piani <button class="icon x" data-close>x</button></h2>' +
      '<p class="note">Ogni piano viene copiato in un archivio di sicurezza. Se una sincronizzazione lo perde, il modulo lo cerca anche nei backup automatici e lo ripristina. Il finanziamento reale alimenta interessi ed estinzione; il manuale e uno scadenziario; l ipotetico confronta offerte e non tocca registro ne fisco.</p>' +
      recBox +
      '<div class="an-controls"><div class="search" style="max-width:240px"><span class="mag">⌕</span><input type="text" id="pnQ" value="' + G.esc(PN.q) + '" placeholder="Cerca piano o voce…"></div>' +
      '<button class="mini" id="pnScad2">Scadenziario</button>' +
      (PN.lib.length > 1 ? '<button class="mini" id="pnCmp">Confronta ipotetici</button>' : '') +
      '<button class="mini" id="pnHeal">Verifica archivio</button></div>' +
      '<div class="an-sub">Piani sulle voci del registro</div>' +
      '<div style="max-height:30vh;overflow-y:auto">' + (reali || '<div class="pn-empty">Nessun piano allegato a una voce.</div>') + '</div>' +
      '<div class="an-sub">Piani ipotetici liberi</div>' +
      '<div style="max-height:22vh;overflow-y:auto">' + (ipot || '<div class="pn-empty">Nessun piano ipotetico.</div>') + '</div>' +
      '<div class="an-sub">Allega a una voce</div><div class="fgrid">' +
      '<div class="field"><label>Voce</label><select id="pnSrcSel">' +
      opts(senza.map(function (r) { return [r.id, r.nome + ' · ' + contoLabel(r)]; }), '', '— scegli —') + '</select></div>' +
      '<div class="field"><label>Tipo</label><select id="pnTipo">' + opts(TIPI, 'mutuo', '') + '</select></div></div>' +
      '<div class="mfoot" style="justify-content:flex-start"><button class="primary" id="pnNew">Allega e apri</button></div>' +
      '<div class="an-sub">Crea un piano ipotetico</div><div class="fgrid">' +
      '<div class="field"><label>Nome scenario</label><input type="text" id="pnLibNome" placeholder="Offerta Intesa 2,8%"></div>' +
      '<div class="field"><label>Tipo</label><select id="pnLibTipo">' + opts(TIPI.filter(function (t) { return t[0] !== 'manuale'; }), 'mutuo', '') + '</select></div>' +
      '<div class="field"><label>Capitale (€)</label><input type="number" id="pnLibCap" step="0.01" value="120000"></div>' +
      '<div class="field"><label>Tasso annuo (%)</label><input type="number" id="pnLibTasso" step="0.01" value="3.0"></div>' +
      '<div class="field"><label>Durata (mesi)</label><input type="number" id="pnLibDur" step="1" min="1" value="240"></div>' +
      '<div class="field"><label>Data prima rata</label><input type="date" id="pnLibPrima" value="' + oggi + '"></div>' +
      '<div class="field"><label>Metodo</label><select id="pnLibMet">' +
      opts([['francese', 'Francese · rata costante'], ['italiano', 'Italiano · capitale costante']], 'francese', '') + '</select></div>' +
      '<div class="field"><label>&nbsp;</label><button class="primary" id="pnLibAdd" style="width:100%">Crea ipotetico</button></div></div>' +
      '<div class="mfoot"><button class="primary" data-close>Chiudi</button></div></div></div>';
  }

  /* ---------- pannello piano ---------- */
  function panelEdit() {
    var c = corrente();
    if (!c) {
      return '<div class="modal" id="mPnEdit"><div class="mcard wide"><h2>Piano <button class="icon x" data-close>x</button></h2>' +
        '<div class="pn-empty">Nessun piano selezionato.</div>' +
        '<div class="mfoot"><button id="pnBack">Elenco</button><button class="primary" data-close>Chiudi</button></div></div></div>';
    }
    var p = c.p, r = c.r;
    if (!p) {
      var f = cercaPiano(c.r ? c.r.id : '');
      var h0 = '<div class="modal" id="mPnEdit"><div class="mcard wide"><h2>' + G.esc(c.nome) + ' · ' + G.esc(contoLabel(r)) +
        ' <button class="icon x" data-close>x</button></h2>';
      if (f) {
        h0 += '<div class="pn-warn">Trovato un piano di ' + G.fmtInt(f.p.righe.length) + ' rate in ' + G.esc(f.fonte) + '.</div>' +
          '<div class="mfoot" style="justify-content:flex-start"><button class="primary pn-heal" data-src="' + G.esc(c.r.id) + '">Ripristina quel piano</button></div>';
      }
      h0 += '<p class="note">Nessun piano attivo su questa voce. Scegli come crearlo.</p>' +
        '<div class="mfoot" style="justify-content:flex-start"><button class="primary" id="pnStartFin">Finanziamento</button>' +
        '<button id="pnStartMan">Piano manuale</button><button id="pnBack">Elenco</button></div></div></div>';
      return h0;
    }
    var man = isManuale(p);
    var m = p.meta || { capitale: 120000, tasso: 3.2, durata: 240, metodo: 'francese', dataPrima: G.iso(new Date()) };
    var oggi = G.iso(new Date()), body = '';
    if (man) {
      body = '<div class="fgrid"><div class="field"><label>Fornitore reale</label><input type="text" id="pnForn" value="' +
        G.esc(p.fornitore || '') + '" placeholder="Es. PayPal, Amazon, negozio"></div>' +
        '<div class="field"><label>Nota</label><input type="text" id="pnNotaM" value="' + G.esc(p.nota || '') + '"></div></div>' +
        '<div class="mfoot" style="justify-content:flex-start"><button class="primary" id="pnMAdd">Aggiungi rata</button>' +
        '<button id="pnMSave">Salva</button><button class="danger" id="pnDel">Rimuovi piano</button></div>' +
        '<div class="pn-mrow" style="font-size:9.5px;text-transform:uppercase;color:var(--faint);font-weight:600">' +
        '<span>N.</span><span>Data</span><span>Descrizione</span><span>Importo</span><span>Pagata</span><span></span></div>' +
        '<div style="max-height:34vh;overflow-y:auto">' +
        (p.righe.map(function (x, i) {
          return '<div class="pn-mrow" data-i="' + i + '"><span>' + (i + 1) + '</span>' +
            '<input type="date" class="pn-md" value="' + G.esc(x.data) + '">' +
            '<input type="text" class="pn-mx pn-m3" value="' + G.esc(x.nota || '') + '">' +
            '<input type="number" class="pn-mi" step="0.01" value="' + x.rata + '">' +
            '<label class="switch"><input type="checkbox" class="pn-mp"' + (x.pagata ? ' checked' : '') + '><span class="track"></span></label>' +
            '<button class="icon danger pn-mdel">x</button></div>';
        }).join('') || '<div class="pn-empty">Nessuna rata: premi Aggiungi rata.</div>') + '</div>' +
        '<p class="note">Nessun calcolo ne legame col fisco: le rate compaiono nello scadenziario.</p>';
    } else {
      var mx = Math.max.apply(null, [1].concat(p.righe.map(function (z) { return Number(z.rata) || 0; })));
      var rows = p.righe.map(function (x) {
        var cls = x.data < oggi ? 'past' : (String(x.data).slice(0, 7) === oggi.slice(0, 7) ? 'cur' : '');
        return '<tr class="' + cls + '"><td>' + x.n + ' · ' + G.dmy(G.fromIso(x.data)) + '</td>' +
          '<td>' + G.money(x.rata) + '</td><td>' + G.money(x.cap) + '</td><td class="pos">' + G.money(x.int) + '</td><td>' + G.money(x.res) + '</td>' +
          '<td style="text-align:left"><i style="display:inline-block;height:8px;border-radius:3px;width:' +
          ((Number(x.cap) || 0) / mx * 60).toFixed(1) + 'px;background:var(--blue)"></i>' +
          '<i style="display:inline-block;height:8px;border-radius:3px;width:' +
          ((Number(x.int) || 0) / mx * 60).toFixed(1) + 'px;background:var(--magenta)"></i></td></tr>';
      }).join('');
      var err = p.errori || [];
      var da = PN.perDa || (p.righe[0] ? p.righe[0].data : oggi);
      var a = PN.perA || (p.righe.length ? p.righe[p.righe.length - 1].data : oggi);
      var sp = sommePeriodo(p, da, a);
      var anni = {};
      p.righe.forEach(function (x) {
        var y = String(x.data).slice(0, 4);
        anni[y] = (anni[y] || 0) + (Number(x.int) || 0);
      });
      var anniRows = Object.keys(anni).sort().map(function (y) {
        return '<tr><td>' + y + ' → ' + (parseInt(y, 10) + 1) + '</td><td class="n">' + G.money(anni[y]) + '</td>' +
          '<td class="n">' + G.money(Math.min(anni[y], 4000) * 0.19) + '</td></tr>';
      }).join('');
      body = '<div class="mfoot" style="justify-content:flex-start">' +
        (c.lib ? '' : '<button class="primary" id="pnImp">Carica CSV banca</button>') +
        '<button id="pnCalc">Ricalcola dai parametri</button><button id="pnExp">Esporta</button>' +
        '<button class="danger" id="pnDel">' + (c.lib ? 'Elimina ipotetico' : 'Rimuovi') + '</button></div>' +
        '<input type="file" id="pnFile" accept=".csv,.txt" class="hide">' +
        (c.lib ? '<div class="field" style="margin-bottom:8px"><label>Nome scenario</label><input type="text" id="pnLibNomeE" value="' + G.esc(c.nome) + '"></div>' : '') +
        '<div class="an-sub">Parametri</div><div class="fgrid">' +
        '<div class="field"><label>Capitale iniziale (€)</label><input type="number" id="pnCap" step="0.01" value="' + (m.capitale || 0) + '"></div>' +
        '<div class="field"><label>Tasso annuo (%)</label><input type="number" id="pnTasso" step="0.01" value="' + (m.tasso || 0) + '"></div>' +
        '<div class="field"><label>Durata (mesi)</label><input type="number" id="pnDur" step="1" min="1" value="' + (m.durata || 1) + '"></div>' +
        '<div class="field"><label>Data prima rata</label><input type="date" id="pnPrima" value="' + G.esc(m.dataPrima || oggi) + '"></div>' +
        '<div class="field"><label>Metodo</label><select id="pnMetodo">' +
        opts([['francese', 'Francese · rata costante'], ['italiano', 'Italiano · capitale costante']], m.metodo || 'francese', '') + '</select></div>' +
        '<div class="field"><label>Tipo</label><select id="pnTipoE">' +
        opts(TIPI.filter(function (t) { return t[0] !== 'manuale'; }), p.tipo || 'mutuo', '') + '</select></div></div>' +
        '<div class="an-sub">Interessi detraibili per anno</div>' +
        '<div style="max-height:20vh;overflow:auto"><table class="pn-tb">' +
        '<tr><th>Anno spese → dichiarazione</th><th class="n">Interessi</th><th class="n">Detrazione 19% (tetto 4.000)</th></tr>' +
        anniRows + '</table></div>' +
        (c.lib ? '<p class="note">Piano ipotetico: non entra nel 730 e non genera movimenti.</p>'
          : '<div class="an-sub">Intestazione 730</div><div class="fgrid">' +
            '<div class="field"><label>Intestatario</label><select id="pnInt">' + personeOpts((p.fisco && p.fisco.intestatario) || '') + '</select></div>' +
            '<div class="field"><label>Chi scarica</label><select id="pnDic">' + dicOpts((p.fisco && p.fisco.dichiarante) || '') + '</select></div>' +
            '<div class="field"><label>Quota (%)</label><input type="number" id="pnQuota" min="1" max="100" value="' + ((p.fisco && p.fisco.quota) || 100) + '"></div>' +
            '<div class="field"><label>&nbsp;</label><button class="mini" id="pnFiscoSave" style="width:100%">Salva intestazione</button></div></div>') +
        '<div class="an-sub">Somma per periodo</div><div class="fgrid">' +
        '<div class="field"><label>Dal</label><input type="date" id="pnPerDa" value="' + G.esc(da) + '"></div>' +
        '<div class="field"><label>Al</label><input type="date" id="pnPerA" value="' + G.esc(a) + '"></div></div>' +
        '<div class="pn-stat"><div class="t"><small>Rate</small><b id="pnPerN">' + G.fmtInt(sp.n) + '</b></div>' +
        '<div class="t"><small>Totale rate</small><b id="pnPerR">' + G.money(sp.rata) + '</b></div>' +
        '<div class="t"><small>Capitale</small><b id="pnPerC">' + G.money(sp.cap) + '</b></div>' +
        '<div class="t"><small>Interessi</small><b class="tra" id="pnPerI">' + G.money(sp.int) + '</b></div></div>' +
        (err.length ? '<div class="pn-warn">' + err.length + ' anomalie: ' + G.esc(err.slice(0, 4).join(' · ')) + '</div>'
          : '<p class="pn-ok">Controlli superati. Copia di sicurezza aggiornata.</p>') +
        '<div class="an-sub">Rate (' + p.righe.length + ')</div>' +
        '<div style="max-height:28vh;overflow:auto">' +
        (p.righe.length ? '<table class="pn-tb"><tr><th>Rata</th><th>Totale</th><th>Capitale</th><th>Interessi</th><th>Residuo</th><th>Composizione</th></tr>' + rows + '</table>'
          : '<div class="pn-empty">Nessuna rata.</div>') + '</div>';
    }
    return '<div class="modal" id="mPnEdit"><div class="mcard wide"><h2>' + G.esc(c.nome) + ' · ' + G.esc(contoLabel(r)) +
      (c.lib ? ' <span class="tag pn-h">ipotetico</span>' : '') + ' <button class="icon x" data-close>x</button></h2>' +
      '<div class="mfoot" style="justify-content:flex-start"><button id="pnBack">Elenco</button>' +
      (isFin(p) ? '<button class="primary" id="pnEst2">Simula estinzione</button>' : '') +
      (c.lib ? '' : '<button class="mini" id="pnToggleTipo">' + (man ? 'Passa a finanziamento' : 'Passa a manuale') + '</button>') + '</div>' +
      body + '<div class="mfoot"><button class="primary" data-close>Chiudi</button></div></div></div>';
  }

  /* ---------- estinzione ---------- */
  function kvEst(a) {
    return '<span>Esborso' + (a.parziale ? ' (quota parziale)' : '') + '</span><span>' + G.money(a.esborso) + '</span>' +
      '<span>Penale (' + a.penPct + '%)</span><span>' + G.money(a.penale) + '</span>' +
      '<span>Interessi risparmiati</span><span class="pos">' + G.money(a.intRisparmiati) + '</span>' +
      '<span>Detrazione 19% che perdi</span><span class="neg">-' + G.money(a.detrPersa) + '</span>' +
      '<span><b>Risparmio netto reale</b></span><span class="' + (a.netto > 0 ? 'pos' : 'neg') + '"><b>' + G.money(a.netto) + '</b></span>' +
      (a.parziale ? '<span>Nuovo residuo</span><span>' + G.money(a.nuovaRes) + '</span>' +
        '<span>Nuova rata</span><span>' + G.money(a.nuovaRata) + '</span>' +
        '<span>Rate residue</span><span>' + G.fmtInt(a.nuovoN) + '</span>' : '');
  }
  function confronto(s) {
    var rows = s.map(function (x) {
      return '<tr><td>' + G.esc(x.nome) + '</td><td>' + G.dmy(G.fromIso(x.res.data)) + '</td><td>' + G.money(x.res.esborso) + '</td>' +
        '<td>' + G.money(x.res.intRisparmiati) + '</td><td>' + G.money(x.res.penale) + '</td><td>' + G.money(x.res.detrPersa) + '</td>' +
        '<td class="' + (x.res.netto > 0 ? 'pos' : 'neg') + '"><b>' + G.money(x.res.netto) + '</b></td></tr>';
    }).join('');
    var b = s.slice().sort(function (x, y) { return y.res.netto - x.res.netto; })[0];
    return '<div style="overflow-x:auto;margin-bottom:10px"><table class="pn-tb">' +
      '<tr><th>Scenario</th><th>Data</th><th>Esborso</th><th>Int. risp.</th><th>Penale</th><th>Detr. persa</th><th>Netto</th></tr>' +
      rows + '</table><p class="pn-ok" style="margin-top:8px">Piu conveniente: <b>' + G.esc(b.nome) + '</b> con ' + G.money(b.res.netto) + ' di risparmio netto.</p></div>';
  }
  function panelEst() {
    var c = corrente(), p = c ? c.p : null;
    if (!p || !isFin(p)) {
      return '<div class="modal" id="mPnEst"><div class="mcard wide"><h2>Estinzione <button class="icon x" data-close>x</button></h2>' +
        '<div class="pn-empty">Disponibile solo per i finanziamenti.</div>' +
        '<div class="mfoot"><button id="pnEBack">Piano</button><button class="primary" data-close>Chiudi</button></div></div></div>';
    }
    var e = PN.est || {};
    var data = e.data || G.iso(new Date()), tipo = e.tipo || p.tipo || 'mutuo';
    var parz = !!e.parziale, imp = e.importo || 0, modo = e.modo || 'durata';
    var a = analizza(p, data, tipo, parz, imp, modo);
    var aD = parz ? analizza(p, data, tipo, true, imp, 'durata') : null;
    var aR = parz ? analizza(p, data, tipo, true, imp, 'rata') : null;
    var key = PN.libId ? ('lib:' + PN.libId) : PN.src;
    var sims = PN.sims.filter(function (s) { return s.src === key; });
    var sr = sims.map(function (s) {
      return '<div class="pn-sim" data-sid="' + G.esc(s.id) + '"><div class="hd"><b>' + G.esc(s.nome) + '</b>' +
        '<span class="tag pn-p">' + (s.res.parziale ? 'parziale · ' + (s.res.modo === 'durata' ? 'durata' : 'rata') : 'totale') + '</span>' +
        '<span style="font-size:11px;color:var(--muted)">' + G.dmy(G.fromIso(s.res.data)) + '</span>' +
        '<span class="net ' + (s.res.netto > 0 ? 'pos' : 'neg') + '">' + G.money(s.res.netto) + '</span>' +
        '<button class="mini danger pn-sdel">x</button></div>' +
        '<div class="pn-kv"><span>Esborso</span><span>' + G.money(s.res.esborso) + '</span>' +
        '<span>Interessi risparmiati</span><span>' + G.money(s.res.intRisparmiati) + '</span>' +
        '<span>Penale</span><span>' + G.money(s.res.penale) + '</span>' +
        '<span>Detrazione persa</span><span>' + G.money(s.res.detrPersa) + '</span></div></div>';
    }).join('');
    var two = '';
    if (parz && aD && aR) {
      var bd = aD.netto >= aR.netto;
      two = '<div class="an-sub">Confronto dei due modi a parita di ' + G.money(imp) + '</div><div class="pn-two">' +
        '<div class="col' + (bd ? ' best' : '') + '"><h4>Accorcia la durata' + (bd ? ' · conviene' : '') + '</h4><div class="pn-kv">' +
        '<span>Rate residue</span><span>' + G.fmtInt(aD.nuovoN) + '</span><span>Rata</span><span>' + G.money(aD.nuovaRata) + '</span>' +
        '<span>Interessi risparmiati</span><span class="pos">' + G.money(aD.intRisparmiati) + '</span>' +
        '<span>Netto</span><span class="' + (aD.netto > 0 ? 'pos' : 'neg') + '"><b>' + G.money(aD.netto) + '</b></span></div></div>' +
        '<div class="col' + (!bd ? ' best' : '') + '"><h4>Riduci la rata' + (!bd ? ' · conviene' : '') + '</h4><div class="pn-kv">' +
        '<span>Rate residue</span><span>' + G.fmtInt(aR.nuovoN) + '</span><span>Nuova rata</span><span>' + G.money(aR.nuovaRata) + '</span>' +
        '<span>Interessi risparmiati</span><span class="pos">' + G.money(aR.intRisparmiati) + '</span>' +
        '<span>Netto</span><span class="' + (aR.netto > 0 ? 'pos' : 'neg') + '"><b>' + G.money(aR.netto) + '</b></span></div></div></div>';
    }
    return '<div class="modal" id="mPnEst"><div class="mcard wide"><h2>Estinzione · ' + G.esc(c.nome) +
      (c.lib ? ' <span class="tag pn-h">ipotetico</span>' : '') + ' <button class="icon x" data-close>x</button></h2>' +
      '<div class="fgrid"><div class="field"><label>Data di estinzione</label><input type="date" id="pnEData" value="' + G.esc(data) + '"></div>' +
      '<div class="field"><label>Tipo finanziamento</label><select id="pnETipo">' +
      opts(TIPI.filter(function (t) { return t[0] !== 'manuale'; }), tipo, '') + '</select></div>' +
      '<div class="field"><label>Importo estinzione parziale (€)</label><input type="number" id="pnEImp" step="0.01" min="0" value="' + imp + '"' + (parz ? '' : ' disabled') + '></div>' +
      '<div class="field"><label>Modo</label><select id="pnEModo"' + (parz ? '' : ' disabled') + '>' +
      opts([['durata', 'Accorcia la durata'], ['rata', 'Riduci la rata']], modo, '') + '</select></div></div>' +
      '<label class="switch pn-sw" style="margin:8px 0"><span class="sl"><b>Estinzione parziale</b> invece che totale</span>' +
      '<input type="checkbox" id="pnEParz"' + (parz ? ' checked' : '') + '><span class="track"></span></label>' +
      '<div class="pn-stat"><div class="t"><small>Debito residuo</small><b id="pnERes">' + G.money(a.residuo) + '</b></div>' +
      '<div class="t"><small>Rate residue</small><b id="pnEN">' + G.fmtInt(a.nRes) + '</b></div>' +
      '<div class="t"><small>Rata attuale</small><b id="pnERata">' + G.money(a.rataAtt) + '</b></div>' +
      '<div class="t"><small>Interessi futuri</small><b class="tra" id="pnEInt">' + G.money(a.intFuturi) + '</b></div></div>' +
      '<div class="pn-sim"><div class="hd"><b>Esito alla data scelta</b>' +
      '<span class="net ' + (a.netto > 0 ? 'pos' : 'neg') + '" id="pnENetto">' + G.money(a.netto) + '</span></div>' +
      '<div class="pn-kv" id="pnEKv">' + kvEst(a) + '</div></div>' + two +
      (tipo === 'mutuo' || tipo === 'mutuo2'
        ? '<p class="pn-ok">Mutuo residenziale: nessuna penale (Bersani). Il netto tiene conto della detrazione persa.</p>'
        : '<div class="pn-warn">Prestito: penale fino all 1% se la vita residua supera un anno, 0,5% sotto.</div>') +
      '<div class="mfoot" style="justify-content:flex-start">' +
      '<input type="text" id="pnENome" placeholder="Nome scenario" style="flex:1;min-width:200px">' +
      '<button class="primary" id="pnESave">Salva scenario</button><button id="pnEBack">Piano</button></div>' +
      '<div class="an-sub">Scenari salvati</div>' + (sims.length > 1 ? confronto(sims) : '') +
      '<div style="max-height:24vh;overflow-y:auto">' + (sr || '<div class="pn-empty">Nessuno scenario salvato.</div>') + '</div>' +
      '<div class="mfoot"><button class="primary" data-close>Chiudi</button></div></div></div>';
  }

  /* ---------- scadenziario e confronto ---------- */
  function scadenze(g) {
    var t = new Date(); t.setHours(12, 0, 0, 0);
    var end = new Date(t.getTime() + g * 86400000), out = [];
    G.CONTI.forEach(function (c) {
      G.occurrences(c.id, t, end, { ignoreFilters: true }).forEach(function (o) {
        if (G.isDestRow(o)) return;
        out.push({ data: G.iso(o.data), nome: o.nome, imp: o.val, fonte: 'ricorrente', col: o.col, zero: o.pending });
      });
    });
    conPiano().forEach(function (r) {
      var p = pianoOf(r);
      p.righe.forEach(function (x) {
        if (x.pagata) return;
        var d = G.fromIso(x.data);
        if (d < t || d > end) return;
        out.push({
          data: x.data, nome: (isManuale(p) ? (p.fornitore || r.nome) : r.nome) + ' · rata ' + x.n,
          imp: -Math.abs(x.rata), fonte: isManuale(p) ? 'piano manuale' : 'mutuo', col: r.banca + '-' + r.conto
        });
      });
    });
    return out.sort(function (a, b) { return a.data < b.data ? -1 : 1; });
  }
  function panelScad() {
    var g = PN.scadGiorni, l = scadenze(g), tot = l.reduce(function (a, x) { return a + x.imp; }, 0);
    var rows = l.map(function (x) {
      var d = G.dueInfo(G.fromIso(x.data));
      return '<div class="pn-sc ' + (d.cls === 'soon' ? 'soon' : (d.cls === 'week' ? 'week' : '')) + '">' +
        '<span class="d">' + G.dmy(G.fromIso(x.data)) + '</span>' +
        '<span><b>' + G.esc(x.nome) + '</b><br><small style="color:var(--faint);font-size:9.5px">' +
        G.esc(x.fonte) + ' · ' + G.esc(x.col || '') + (x.zero ? ' · da aggiornare' : '') + '</small></span>' +
        '<span class="v ' + (x.imp < 0 ? 'neg' : 'pos') + '">' + G.money(x.imp) + '</span>' +
        '<span class="pn-s3" style="text-align:right"><span class="due ' + d.cls + '">' + d.label + '</span></span></div>';
    }).join('');
    return '<div class="modal" id="mPnScad"><div class="mcard wide"><h2>Scadenziario unificato <button class="icon x" data-close>x</button></h2>' +
      '<p class="note">Ricorrenti del registro + rate dei finanziamenti + rate dei piani manuali. Ipotetici esclusi, rate pagate escluse.</p>' +
      '<div class="an-controls"><span class="lbl">Orizzonte</span><select id="pnScadG">' +
      opts([['7', '7 giorni'], ['15', '15 giorni'], ['30', '30 giorni'], ['60', '60 giorni'], ['90', '90 giorni']], String(g), '') + '</select>' +
      '<button class="mini" id="pnScadExp">Esporta</button><button class="mini" id="pnScadBack">Piani</button></div>' +
      '<div class="pn-stat"><div class="t"><small>Scadenze</small><b>' + G.fmtInt(l.length) + '</b></div>' +
      '<div class="t"><small>Totale netto</small><b class="' + (tot < 0 ? 'neg' : 'pos') + '">' + G.money(tot) + '</b></div>' +
      '<div class="t"><small>Uscite</small><b class="neg">' + G.money(l.filter(function (x) { return x.imp < 0; }).reduce(function (a, x) { return a + x.imp; }, 0)) + '</b></div>' +
      '<div class="t"><small>Entrate</small><b class="pos">' + G.money(l.filter(function (x) { return x.imp > 0; }).reduce(function (a, x) { return a + x.imp; }, 0)) + '</b></div></div>' +
      '<div style="max-height:46vh;overflow-y:auto">' + (rows || '<div class="pn-empty">Nessuna scadenza nei prossimi ' + g + ' giorni.</div>') + '</div>' +
      '<div class="mfoot"><button class="primary" data-close>Chiudi</button></div></div></div>';
  }
  function panelCmp() {
    var rows = PN.lib.map(function (l) {
      var tot = l.righe.reduce(function (a, x) { return a + x.rata; }, 0), it = l.righe.reduce(function (a, x) { return a + x.int; }, 0);
      return '<tr><td>' + G.esc(l.nome) + '</td><td>' + G.money(l.meta.capitale) + '</td><td>' + l.meta.tasso + '%</td><td>' + l.meta.durata + '</td>' +
        '<td>' + G.money(l.righe[0] ? l.righe[0].rata : 0) + '</td><td>' + G.money(it) + '</td><td><b>' + G.money(tot) + '</b></td></tr>';
    }).join('');
    var b = PN.lib.slice().sort(function (x, y) {
      return x.righe.reduce(function (s, z) { return s + z.rata; }, 0) - y.righe.reduce(function (s, z) { return s + z.rata; }, 0);
    })[0];
    return '<div class="modal" id="mPnCmp"><div class="mcard wide"><h2>Confronto piani ipotetici <button class="icon x" data-close>x</button></h2>' +
      '<div style="overflow-x:auto"><table class="pn-tb">' +
      '<tr><th>Scenario</th><th>Capitale</th><th>Tasso</th><th>Mesi</th><th>Rata</th><th>Interessi</th><th>Costo totale</th></tr>' + rows + '</table></div>' +
      (b ? '<p class="pn-ok" style="margin-top:8px">Costo complessivo piu basso: <b>' + G.esc(b.nome) + '</b>.</p>' : '') +
      '<div class="mfoot"><button id="pnCmpBack">Piani</button><button class="primary" data-close>Chiudi</button></div></div></div>';
  }

  /* ---------- csv ---------- */
  function parsePiano(txt) {
    if (txt.charCodeAt(0) === 0xFEFF) txt = txt.slice(1);
    var righe = txt.split(/\r?\n/).map(function (r) { return r.trim().replace(/"/g, ''); }).filter(Boolean);
    var hi = righe.findIndex(function (r) {
      var l = r.toLowerCase();
      return l.indexOf('datarata') >= 0 || (l.indexOf('numero') >= 0 && l.indexOf('rata') >= 0);
    });
    if (hi < 0) return { err: 'Intestazione non trovata: NumeroRata;DataRata;Rata;QuotaCapitale;QuotaInteressi;DebitoResiduo' };
    var sep = righe[hi].indexOf(';') >= 0 ? ';' : ',';
    var head = righe[hi].split(sep).map(function (h) { return h.trim().toLowerCase(); });
    function ix(n) { for (var i = 0; i < n.length; i++) { var k = head.indexOf(n[i].toLowerCase()); if (k >= 0) return k; } return -1; }
    var iN = ix(['NumeroRata', 'Numero']), iD = ix(['DataRata', 'Data', 'Scadenza']), iR = ix(['Rata', 'RataTotale', 'ImportoRata']);
    var iC = ix(['QuotaCapitale', 'Capitale', 'Principal']), iI = ix(['QuotaInteressi', 'Interessi', 'Interest']);
    var iRes = ix(['DebitoResiduo', 'Residuo', 'CapitaleResiduo']), iA = ix(['Assicurazione']), iAl = ix(['AltreSpese']), iNo = ix(['Nota']);
    if (iD < 0 || iR < 0) return { err: 'Colonne DataRata o Rata mancanti.' };
    function get(c, i) { return i >= 0 && i < c.length ? c[i].trim() : ''; }
    var out = [], err = [], prev = null;
    for (var r = hi + 1; r < righe.length; r++) {
      if (righe[r].charAt(0) === '#') continue;
      var c = righe[r].split(sep), d = G.parseData(get(c, iD)), rata = G.parseImporto(get(c, iR));
      if (!d || isNaN(rata)) { err.push('riga ' + (r + 1) + ' illeggibile'); continue; }
      var cap = G.parseImporto(get(c, iC)), it = G.parseImporto(get(c, iI)), res = G.parseImporto(get(c, iRes));
      var ass = G.parseImporto(get(c, iA)) || 0, alt = G.parseImporto(get(c, iAl)) || 0;
      if (isNaN(cap)) cap = rata - (isNaN(it) ? 0 : it) - ass - alt;
      if (isNaN(it)) it = rata - cap - ass - alt;
      if (isNaN(res)) res = prev == null ? 0 : Math.max(0, prev - cap);
      var n = parseInt(get(c, iN), 10) || (out.length + 1);
      if (Math.abs(cap + it + ass + alt - rata) > 0.02) err.push('rata ' + n + ': componenti diverse dalla rata');
      if (prev != null && Math.abs(prev - cap - res) > 0.05) err.push('rata ' + n + ': residuo non coerente');
      if (out.length && G.fromIso(out[out.length - 1].data) >= d) err.push('rata ' + n + ': data non successiva');
      out.push({ n: n, data: G.iso(d), rata: round(rata), cap: round(cap), int: round(it), res: round(res), ass: round(ass), alt: round(alt), nota: get(c, iNo), pagata: false });
      prev = res;
    }
    if (!out.length) return { err: 'Nessuna rata leggibile.' };
    return { righe: out, errori: err };
  }
  function exportPiano() {
    var c = corrente();
    if (!c || !c.p) return;
    var csv = 'NumeroRata;DataRata;Rata;QuotaCapitale;QuotaInteressi;DebitoResiduo;Assicurazione;AltreSpese;Nota\n';
    c.p.righe.forEach(function (x) {
      csv += [x.n, G.dmy(G.fromIso(x.data)), G.csvNum(x.rata), G.csvNum(x.cap || 0), G.csvNum(x.int || 0),
        G.csvNum(x.res || 0), G.csvNum(x.ass || 0), G.csvNum(x.alt || 0), String(x.nota || '').replace(/;/g, '|')].join(';') + '\n';
    });
    G.download('Piano_' + c.nome.replace(/\s+/g, '_') + '.csv', csv);
    G.toast('Piano esportato');
  }
  function writeCurrent(righe, meta, tipo, errori, fornitore) {
    var c = corrente();
    if (!c) return;
    if (c.lib) {
      var l = libById(PN.libId); if (!l) return;
      l.righe = righe; l.meta = meta || l.meta; l.tipo = tipo || l.tipo; l.errori = errori || [];
      var nm = document.getElementById('pnLibNomeE');
      if (nm && nm.value.trim()) l.nome = nm.value.trim();
      save(); G.refresh();
      G.toast('Piano ipotetico aggiornato: ' + righe.length + ' rate');
    } else {
      var r = c.r;
      var np = {
        tipo: tipo, meta: meta || {}, righe: righe, errori: errori || [],
        fisco: (c.p && c.p.fisco) || {}, fornitore: fornitore || (c.p && c.p.fornitore) || '', nota: (c.p && c.p.nota) || ''
      };
      bkpSave(r.id, np);
      G.mutate(function () {
        r.extra = r.extra || {};
        r.extra.piano = np;
        G.cloudSet(G.recordCol(r), r);
      }, 'Piano salvato: ' + righe.length + ' rate');
    }
  }
  function aggiornaEst() {
    var c = corrente(), p = c ? c.p : null;
    if (!p || !isFin(p)) return;
    var e = PN.est || {};
    var a = analizza(p, e.data || G.iso(new Date()), e.tipo || p.tipo, !!e.parziale, e.importo || 0, e.modo || 'durata');
    G.setText('pnERes', G.money(a.residuo));
    G.setText('pnEN', G.fmtInt(a.nRes));
    G.setText('pnERata', G.money(a.rataAtt));
    G.setText('pnEInt', G.money(a.intFuturi));
    var n = document.getElementById('pnENetto');
    if (n) { n.textContent = G.money(a.netto); n.className = 'net ' + (a.netto > 0 ? 'pos' : 'neg'); }
    G.setHTML('pnEKv', kvEst(a));
  }
  function aggiornaPeriodo() {
    var c = corrente();
    if (!c || !c.p) return;
    var s = sommePeriodo(c.p, G.getVal('pnPerDa'), G.getVal('pnPerA'));
    G.setText('pnPerN', G.fmtInt(s.n));
    G.setText('pnPerR', G.money(s.rata));
    G.setText('pnPerC', G.money(s.cap));
    G.setText('pnPerI', G.money(s.int));
  }
  function leggiManuali() {
    var c = corrente();
    if (!c || !c.p) return null;
    var p = c.p, fn = document.getElementById('pnForn'), nt = document.getElementById('pnNotaM');
    if (fn) p.fornitore = fn.value.trim();
    if (nt) p.nota = nt.value.trim();
    document.querySelectorAll('#mPnEdit .pn-mrow[data-i]').forEach(function (row) {
      var x = p.righe[+row.dataset.i]; if (!x) return;
      x.data = row.querySelector('.pn-md').value || x.data;
      x.nota = row.querySelector('.pn-mx').value;
      x.rata = parseFloat(row.querySelector('.pn-mi').value) || 0;
      x.pagata = row.querySelector('.pn-mp').checked;
    });
    return p;
  }
  function riapri() { show('mPnEdit', panelEdit); }

  /* ---------- eventi ---------- */
  function bindOnce() {
    document.addEventListener('click', function (ev) {
      var t = ev.target;
      if (t.closest('#pnHost [data-close]')) { var m = t.closest('.modal'); if (m) m.classList.remove('open'); return; }
      if (t.closest('#pnBtn')) { show('mPnList', panelList); return; }
      if (t.closest('#pnScad') || t.closest('#pnScad2')) { show('mPnScad', panelScad); return; }
      if (t.closest('#pnScadBack')) { hide('mPnScad'); show('mPnList', panelList); return; }
      if (t.closest('#pnScadExp')) {
        var l = scadenze(PN.scadGiorni);
        var csv = '\n#Scadenziario · prossimi ' + PN.scadGiorni + ' giorni\n\nData;Descrizione;Fonte;Conto;Importo\n';
        l.forEach(function (x) {
          csv += [G.dmy(G.fromIso(x.data)), String(x.nome).replace(/;/g, '|'), x.fonte, x.col || '', G.csvNum(x.imp)].join(';') + '\n';
        });
        G.download('Scadenziario_' + G.iso(new Date()) + '.csv', csv);
        G.toast('Esportato');
        return;
      }
      if (t.closest('#pnCmp')) { show('mPnCmp', panelCmp); return; }
      if (t.closest('#pnCmpBack')) { hide('mPnCmp'); show('mPnList', panelList); return; }
      if (t.closest('#pnBack')) { hide('mPnEdit'); show('mPnList', panelList); return; }
      if (t.closest('#pnEBack')) { hide('mPnEst'); riapri(); return; }
      if (t.closest('#pnHeal')) {
        var n = proteggi(true);
        show('mPnList', panelList);
        if (!n) G.toast('Archivio verificato: nessun piano mancante', 'warn');
        return;
      }
      if (t.closest('#pnHealAll')) { proteggi(true); show('mPnList', panelList); return; }
      var hl = t.closest('.pn-heal');
      if (hl) {
        var sid = hl.dataset.src, f = cercaPiano(sid), r0 = rec(sid);
        if (f && r0) {
          G.mutate(function () {
            r0.extra = r0.extra || {};
            r0.extra.piano = JSON.parse(JSON.stringify(f.p));
            G.cloudSet(G.recordCol(r0), r0);
            PN.bkp[r0.id] = { p: JSON.parse(JSON.stringify(f.p)), ts: f.ts || Date.now() };
            try { localStorage.setItem(LS_BKP, JSON.stringify(PN.bkp)); } catch (e) {}
          }, 'Piano ripristinato da ' + f.fonte);
          PN.libId = ''; PN.src = sid;
          G.closeDrawer();
          riapri();
        }
        return;
      }
      var at = t.closest('#pnAttach');
      if (at) { G.closeDrawer(); PN.libId = ''; PN.src = at.dataset.src; riapri(); return; }
      var co = t.closest('.pn-open');
      if (co) {
        var isDrawer = co.classList.contains('primary') && !!document.querySelector('#drawer.open');
        if (isDrawer) G.closeDrawer();
        PN.libId = ''; PN.src = co.closest('[data-src]').dataset.src;
        hide('mPnList'); riapri();
        return;
      }
      var ce = t.closest('.pn-est');
      if (ce) {
        if (document.querySelector('#drawer.open')) G.closeDrawer();
        PN.libId = ''; PN.src = ce.closest('[data-src]').dataset.src; PN.est = null;
        hide('mPnList'); show('mPnEst', panelEst);
        return;
      }
      var lo = t.closest('.pn-lopen');
      if (lo) { PN.libId = lo.closest('.pn-card').dataset.lib; PN.src = ''; hide('mPnList'); riapri(); return; }
      var le = t.closest('.pn-lest');
      if (le) { PN.libId = le.closest('.pn-card').dataset.lib; PN.src = ''; PN.est = null; hide('mPnList'); show('mPnEst', panelEst); return; }
      var ld = t.closest('.pn-ldel');
      if (ld) {
        var lid = ld.closest('.pn-card').dataset.lib, ll = libById(lid);
        if (ll && window.confirm('Eliminare il piano ipotetico ' + ll.nome + '?')) {
          PN.lib = PN.lib.filter(function (x) { return x.id !== lid; });
          PN.sims = PN.sims.filter(function (s) { return s.src !== 'lib:' + lid; });
          save(); show('mPnList', panelList);
        }
        return;
      }
      if (t.closest('#pnNew')) {
        var s = G.getVal('pnSrcSel');
        if (!s) { G.toast('Scegli una voce', 'warn'); return; }
        var tp = G.getVal('pnTipo') || 'mutuo', r = rec(s);
        if (!r) return;
        PN.libId = ''; PN.src = s; PN.nuovoTipo = tp;
        if (tp === 'manuale') {
          var np = { tipo: 'manuale', meta: {}, righe: [], errori: [], fisco: {}, fornitore: '', nota: '' };
          G.mutate(function () { r.extra = r.extra || {}; r.extra.piano = np; G.cloudSet(G.recordCol(r), r); }, 'Piano manuale creato');
        }
        hide('mPnList'); riapri();
        return;
      }
      if (t.closest('#pnLibAdd')) {
        var nome = G.getVal('pnLibNome').trim() || ('Ipotesi ' + (PN.lib.length + 1));
        var meta = {
          capitale: parseFloat(G.getVal('pnLibCap')) || 0, tasso: parseFloat(G.getVal('pnLibTasso')) || 0,
          durata: parseInt(G.getVal('pnLibDur'), 10) || 1, dataPrima: G.getVal('pnLibPrima') || G.iso(new Date()),
          metodo: G.getVal('pnLibMet') || 'francese'
        };
        if (meta.capitale <= 0 || meta.durata <= 0) { G.toast('Capitale e durata obbligatori', 'err'); return; }
        PN.lib.push({
          id: G.uid(), nome: nome, tipo: G.getVal('pnLibTipo') || 'mutuo', meta: meta,
          righe: genera(meta.capitale, meta.tasso, meta.durata, meta.dataPrima, meta.metodo), errori: [], fisco: {}
        });
        save(); G.refresh(); show('mPnList', panelList);
        G.toast('Ipotetico creato: ' + nome);
        return;
      }
      if (t.closest('#pnStartMan')) {
        var c0 = corrente();
        if (!c0 || c0.lib) return;
        var np0 = { tipo: 'manuale', meta: {}, righe: [], errori: [], fisco: {}, fornitore: '', nota: '' };
        G.mutate(function () { c0.r.extra = c0.r.extra || {}; c0.r.extra.piano = np0; G.cloudSet(G.recordCol(c0.r), c0.r); }, 'Piano manuale creato');
        riapri();
        return;
      }
      if (t.closest('#pnStartFin')) {
        var c1 = corrente(); if (!c1) return;
        var m0 = { capitale: 120000, tasso: 3.2, durata: 240, dataPrima: G.iso(new Date()), metodo: 'francese' };
        writeCurrent(genera(m0.capitale, m0.tasso, m0.durata, m0.dataPrima, m0.metodo), m0,
          PN.nuovoTipo === 'manuale' ? 'mutuo' : PN.nuovoTipo, []);
        riapri();
        return;
      }
      if (t.closest('#pnToggleTipo')) {
        var c2 = corrente();
        if (!c2 || c2.lib || !c2.p) return;
        var nv = isManuale(c2.p) ? 'mutuo' : 'manuale';
        G.mutate(function () {
          c2.p.tipo = nv; c2.r.extra.piano = c2.p;
          G.cloudSet(G.recordCol(c2.r), c2.r);
          bkpSave(c2.r.id, c2.p);
        }, 'Tipo piano: ' + nv);
        riapri();
        return;
      }
      if (t.closest('#pnMAdd')) {
        var p3 = leggiManuali(); if (!p3) return;
        var c3 = corrente();
        p3.righe.push({ n: p3.righe.length + 1, data: G.iso(new Date()), rata: 0, cap: 0, int: 0, res: 0, nota: '', pagata: false });
        if (c3.lib) save();
        else G.mutate(function () { c3.r.extra.piano = p3; G.cloudSet(G.recordCol(c3.r), c3.r); bkpSave(c3.r.id, p3); }, 'Rata aggiunta');
        riapri();
        setTimeout(function () {
          var rs = document.querySelectorAll('#mPnEdit .pn-mrow[data-i]'), last = rs[rs.length - 1];
          if (last) { var q = last.querySelector('.pn-md'); if (q) q.focus(); }
        }, 80);
        return;
      }
      if (t.closest('#pnMSave')) {
        var p4 = leggiManuali(); if (!p4) return;
        var c4 = corrente();
        p4.righe.sort(function (a, b) { return a.data < b.data ? -1 : 1; });
        p4.righe.forEach(function (x, i) { x.n = i + 1; });
        if (c4.lib) { save(); G.refresh(); G.toast('Piano manuale salvato'); }
        else G.mutate(function () { c4.r.extra.piano = p4; G.cloudSet(G.recordCol(c4.r), c4.r); bkpSave(c4.r.id, p4); }, 'Piano manuale salvato');
        riapri();
        return;
      }
      var md = t.closest('.pn-mdel');
      if (md) {
        var p5 = leggiManuali(); if (!p5) return;
        var c5 = corrente();
        p5.righe.splice(+md.closest('.pn-mrow').dataset.i, 1);
        p5.righe.forEach(function (x, i) { x.n = i + 1; });
        if (c5.lib) { save(); G.refresh(); }
        else G.mutate(function () { c5.r.extra.piano = p5; G.cloudSet(G.recordCol(c5.r), c5.r); bkpSave(c5.r.id, p5); }, 'Rata rimossa');
        riapri();
        return;
      }
      if (t.closest('#pnImp')) { var fi = document.getElementById('pnFile'); if (fi) fi.click(); return; }
      if (t.closest('#pnCalc')) {
        var c6 = corrente(); if (!c6) return;
        var meta6 = {
          capitale: parseFloat(G.getVal('pnCap')) || 0, tasso: parseFloat(G.getVal('pnTasso')) || 0,
          durata: parseInt(G.getVal('pnDur'), 10) || 1, dataPrima: G.getVal('pnPrima') || G.iso(new Date()),
          metodo: G.getVal('pnMetodo')
        };
        if (meta6.capitale <= 0 || meta6.durata <= 0) { G.toast('Capitale e durata obbligatori', 'err'); return; }
        writeCurrent(genera(meta6.capitale, meta6.tasso, meta6.durata, meta6.dataPrima, meta6.metodo), meta6, G.getVal('pnTipoE') || 'mutuo', []);
        riapri();
        return;
      }
      if (t.closest('#pnExp')) { exportPiano(); return; }
      if (t.closest('#pnDel')) {
        var c7 = corrente(); if (!c7) return;
        if (!window.confirm(c7.lib ? 'Eliminare il piano ipotetico?' : 'Rimuovere il piano dalla voce? Resta nell archivio e puoi ripristinarlo.')) return;
        if (c7.lib) {
          PN.lib = PN.lib.filter(function (x) { return x.id !== PN.libId; });
          PN.sims = PN.sims.filter(function (s) { return s.src !== 'lib:' + PN.libId; });
          PN.libId = ''; save(); G.refresh();
        } else {
          G.mutate(function () { delete c7.r.extra.piano; G.cloudSet(G.recordCol(c7.r), c7.r); }, 'Piano rimosso (archivio conservato)');
        }
        hide('mPnEdit'); show('mPnList', panelList);
        return;
      }
      if (t.closest('#pnFiscoSave')) {
        var c8 = corrente();
        if (!c8 || c8.lib || !c8.p) return;
        G.mutate(function () {
          c8.p.fisco = {
            intestatario: G.getVal('pnInt'), dichiarante: G.getVal('pnDic'),
            quota: parseFloat(G.getVal('pnQuota')) || 100, split: true
          };
          c8.r.extra.piano = c8.p;
          G.cloudSet(G.recordCol(c8.r), c8.r);
          bkpSave(c8.r.id, c8.p);
        }, 'Intestazione 730 salvata');
        riapri();
        return;
      }
      if (t.closest('#pnEst2')) { hide('mPnEdit'); PN.est = null; show('mPnEst', panelEst); return; }
      if (t.closest('#pnESave')) {
        var c9 = corrente();
        if (!c9 || !c9.p) return;
        var nm9 = G.getVal('pnENome').trim() || ('Scenario ' + (PN.sims.length + 1)), e9 = PN.est || {};
        var res9 = analizza(c9.p, e9.data || G.iso(new Date()), e9.tipo || c9.p.tipo, !!e9.parziale, e9.importo || 0, e9.modo || 'durata');
        PN.sims.unshift({ id: G.uid(), src: (PN.libId ? ('lib:' + PN.libId) : PN.src), nome: nm9, res: res9, at: new Date().toISOString() });
        save(); show('mPnEst', panelEst);
        G.toast('Scenario salvato: ' + nm9);
        return;
      }
      var sd = t.closest('.pn-sdel');
      if (sd) {
        PN.sims = PN.sims.filter(function (x) { return x.id !== sd.closest('.pn-sim').dataset.sid; });
        save(); show('mPnEst', panelEst);
        return;
      }
    });

    document.addEventListener('change', function (ev) {
      var t = ev.target;
      if (t.id === 'pnFile') {
        var file = t.files[0]; if (!file) return;
        var rd = new FileReader();
        rd.onload = function () {
          var res = parsePiano(String(rd.result));
          if (res.err) { G.toast(res.err, 'err'); t.value = ''; return; }
          var c = corrente(); if (!c) return;
          var old = c.p;
          var meta = {
            capitale: (old && old.meta && old.meta.capitale) || (res.righe[0].res + res.righe[0].cap),
            tasso: (old && old.meta && old.meta.tasso) || round(stimaTasso({ righe: res.righe })),
            durata: res.righe.length, dataPrima: res.righe[0].data,
            metodo: (old && old.meta && old.meta.metodo) || 'francese'
          };
          writeCurrent(res.righe, meta, (old && old.tipo && old.tipo !== 'manuale' ? old.tipo : 'mutuo'), res.errori);
          if (res.errori.length) G.toast(res.errori.length + ' anomalie: vedi il riquadro', 'warn');
          riapri();
          t.value = '';
        };
        rd.readAsText(file);
        return;
      }
      if (t.id === 'pnScadG') { PN.scadGiorni = parseInt(t.value, 10) || 30; show('mPnScad', panelScad); return; }
      if (t.id === 'pnPerDa' || t.id === 'pnPerA') { PN.perDa = G.getVal('pnPerDa'); PN.perA = G.getVal('pnPerA'); aggiornaPeriodo(); return; }
      if (t.id === 'pnETipo') { PN.est = PN.est || {}; PN.est.tipo = t.value; show('mPnEst', panelEst); return; }
      if (t.id === 'pnEParz') {
        PN.est = {
          data: G.getVal('pnEData') || G.iso(new Date()), tipo: G.getVal('pnETipo'), parziale: t.checked,
          importo: parseFloat(G.getVal('pnEImp')) || 0, modo: G.getVal('pnEModo') || 'durata'
        };
        show('mPnEst', panelEst);
        return;
      }
      if (t.id === 'pnEModo') { PN.est = PN.est || {}; PN.est.modo = t.value; show('mPnEst', panelEst); return; }
      if (t.id === 'pnEData') { PN.est = PN.est || {}; PN.est.data = t.value || G.iso(new Date()); aggiornaEst(); return; }
    });

    document.addEventListener('input', function (ev) {
      var t = ev.target;
      if (t.id === 'pnQ') {
        PN.q = t.value;
        var pos = t.selectionStart;
        show('mPnList', panelList);
        setTimeout(function () {
          var q = document.getElementById('pnQ');
          if (q) { q.focus(); try { q.setSelectionRange(pos, pos); } catch (e) {} }
        }, 20);
        return;
      }
      if (t.id === 'pnEImp') { PN.est = PN.est || {}; PN.est.importo = parseFloat(t.value) || 0; aggiornaEst(); return; }
      if (t.id === 'pnEData') { PN.est = PN.est || {}; PN.est.data = t.value || G.iso(new Date()); aggiornaEst(); return; }
      if (t.id === 'pnPerDa' || t.id === 'pnPerA') { PN.perDa = G.getVal('pnPerDa'); PN.perA = G.getVal('pnPerA'); aggiornaPeriodo(); return; }
    });
  }

  /* ---------- avvio ---------- */
  function start() {
    if (PN.ready) return;
    PN.ready = true;
    injectStyle(); load(); host(); bindOnce();
    G.refresh();
    setTimeout(function () {
      conPiano().forEach(function (r) { bkpSave(r.id, pianoOf(r)); });
      proteggi(false);
    }, 700);
  }
  G.on('lifecycle.init', function () {
    start();
    G.toast('Piani pronti · ' + conPiano().length + ' sulle voci · ' + PN.lib.length + ' ipotetici · archivio attivo');
  });
  if (G.S && G.S.spese && G.S.spese.length && !PN.ready) start();
   G.on('lifecycle.afterRender', function () {
    var open = document.querySelector('#pnHost .modal.open');
    if (!open || open.contains(document.activeElement)) return;
    var map = { mPnList: panelList, mPnEdit: panelEdit, mPnEst: panelEst, mPnScad: panelScad, mPnCmp: panelCmp };
    var b = map[open.id];
    if (b) show(open.id, b);
  });
})();
