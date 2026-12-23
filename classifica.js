/* ============================================================================
   GestioneFamiglia — modulo CLASSIFICA
   Blocco A: categorizzazione retroattiva, anagrafica fornitori, contesti/eventi.
   Si aggancia al nucleo tramite window.GF. Non modifica index.html.
   ========================================================================== */
(function () {
  'use strict';

  var G = window.GF;
  if (!G) {
    if (window.console) console.error('[classifica] nucleo GF non disponibile: carica prima index.html');
    return;
  }

  /* ══════════ STATO DEL MODULO ══════════ */
  var LS_CL = 'gf_classifica_v1';
  var CL = {
    fornitori: [],
    eventi: [],
    cambi: [],
    diCasa: {},
    filtroCat: false,
    filtroContesto: 'tutti',
    lente: '',
    initialized: false
  };

  var TIPI_EVENTO = ['Vacanza', 'Trasferta', 'Festività', 'Lavori di casa', 'Altro'];
  var ORDINARIO = 'Ordinario';

  /* ══════════ PERSISTENZA ══════════ */
  function load() {
    try {
      var raw = localStorage.getItem(LS_CL);
      if (raw) {
        var d = JSON.parse(raw);
        CL.fornitori = Array.isArray(d.fornitori) ? d.fornitori : [];
        CL.eventi = Array.isArray(d.eventi) ? d.eventi : [];
        CL.cambi = Array.isArray(d.cambi) ? d.cambi : [];
        CL.diCasa = d.diCasa && typeof d.diCasa === 'object' ? d.diCasa : {};
      }
    } catch (e) { if (window.console) console.error('[classifica] load', e); }
  }
  function save() {
    try {
      localStorage.setItem(LS_CL, JSON.stringify({
        fornitori: CL.fornitori, eventi: CL.eventi,
        cambi: CL.cambi.slice(0, 200), diCasa: CL.diCasa
      }));
    } catch (e) { if (window.console) console.error('[classifica] save', e); }
    pushCloud();
  }
  function pushCloud() {
    if (!G.cloud || !G.cloud.on || !G.cloud.db || G.isLocked()) return;
    try {
      G.cloud.db.collection('Classifica').doc('stato').set({
        fornitori: CL.fornitori, eventi: CL.eventi,
        cambi: CL.cambi.slice(0, 200), diCasa: CL.diCasa,
        ts: new Date().toISOString()
      }).catch(function () {});
    } catch (e) {}
  }
  function attachCloud() {
    if (!G.cloud || !G.cloud.on || !G.cloud.db || G.isLocked()) return;
    try {
      G.cloud.db.collection('Classifica').doc('stato').onSnapshot(function (doc) {
        if (G.isLocked()) return;
        var d = doc.data();
        if (!d) { pushCloud(); return; }
        CL.fornitori = Array.isArray(d.fornitori) ? d.fornitori : CL.fornitori;
        CL.eventi = Array.isArray(d.eventi) ? d.eventi : CL.eventi;
        CL.cambi = Array.isArray(d.cambi) ? d.cambi : CL.cambi;
        CL.diCasa = d.diCasa && typeof d.diCasa === 'object' ? d.diCasa : CL.diCasa;
        try { localStorage.setItem(LS_CL, JSON.stringify({ fornitori: CL.fornitori, eventi: CL.eventi, cambi: CL.cambi, diCasa: CL.diCasa })); } catch (e) {}
        G.refresh();
      }, function () {});
    } catch (e) {}
  }

  /* ══════════ NORMALIZZAZIONE E RICONOSCIMENTO ══════════ */
  function norm(s) {
    var t = String(s == null ? '' : s).toUpperCase();
    t = t.replace(/[ÀÁÂÄ]/g, 'A').replace(/[ÈÉÊË]/g, 'E').replace(/[ÌÍÎÏ]/g, 'I')
         .replace(/[ÒÓÔÖ]/g, 'O').replace(/[ÙÚÛÜ]/g, 'U');
    t = t.replace(/[^A-Z0-9 ]/g, ' ');
    t = t.replace(/\b(SRL|SPA|SNC|SAS|SCARL|SRLS|SSD|ETS|APS)\b/g, ' ');
    t = t.replace(/\b(VIA|VLE|VIALE|PIAZZA|PZA|CORSO|STRADA|LOC|LOCALITA|FRAZ|FRAZIONE)\b[\s\S]*$/, ' ');
    t = t.replace(/\b(IT|ITA|ITALIA|EU|EUR)\b/g, ' ');
    t = t.replace(/\bN\s?\d+\b/g, ' ');
    t = t.replace(/\bPV\s?\d+\b/g, ' ');
    t = t.replace(/\d{2,}/g, ' ');
    t = t.replace(/\s+/g, ' ').trim();
    return t;
  }
  function lev(a, b) {
    if (a === b) return 0;
    if (!a.length) return b.length;
    if (!b.length) return a.length;
    var prev = [], cur = [], i, j;
    for (j = 0; j <= b.length; j++) prev[j] = j;
    for (i = 1; i <= a.length; i++) {
      cur[0] = i;
      for (j = 1; j <= b.length; j++) {
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      }
      for (j = 0; j <= b.length; j++) prev[j] = cur[j];
    }
    return prev[b.length];
  }
  function sim(a, b) {
    var m = Math.max(a.length, b.length);
    return m ? 1 - lev(a, b) / m : 0;
  }
  function aliasList(f) {
    var out = [norm(f.nome)];
    (f.alias || []).forEach(function (a) { var n = norm(a); if (n) out.push(n); });
    return out.filter(function (v, i, arr) { return v && arr.indexOf(v) === i; });
  }
  /* cascata: alias esatto → contenimento → somiglianza. Alias più lunghi prima. */
  function riconosci(desc) {
    var n = norm(desc);
    if (!n) return null;
    var cands = [];
    CL.fornitori.forEach(function (f) {
      aliasList(f).forEach(function (a) { cands.push({ f: f, a: a }); });
    });
    cands.sort(function (x, y) { return y.a.length - x.a.length; });
    var i, c;
    for (i = 0; i < cands.length; i++) { c = cands[i]; if (c.a === n) return { f: c.f, how: 'esatto', score: 1 }; }
    for (i = 0; i < cands.length; i++) { c = cands[i]; if (n.indexOf(c.a) >= 0) return { f: c.f, how: 'contenimento', score: 0.95 }; }
    for (i = 0; i < cands.length; i++) { c = cands[i]; if (c.a.indexOf(n) >= 0 && n.length >= 4) return { f: c.f, how: 'prefisso', score: 0.9 }; }
    var best = null;
    for (i = 0; i < cands.length; i++) {
      c = cands[i];
      var s = sim(n, c.a);
      if (s >= 0.84 && (!best || s > best.score)) best = { f: c.f, how: 'somiglianza', score: s };
    }
    return best;
  }
  function fornitoreById(id) { return CL.fornitori.find(function (f) { return f.id === id; }) || null; }
  function fornitoreByNome(nome) {
    var n = norm(nome);
    return CL.fornitori.find(function (f) { return norm(f.nome) === n; }) || null;
  }

  /* ══════════ LETTURA DATI DELLE VOCI ══════════ */
  function recOf(o) { return G.recordOfMeta({ kind: o.kind, src: o.src }); }
  function catOf(rec) { return rec && rec.extra ? (rec.extra.cat || '') : ''; }
  function metOf(rec) { return rec && rec.extra ? (rec.extra.met || '') : ''; }
  function contestoOf(rec) { return rec && rec.extra && rec.extra.contesto ? rec.extra.contesto : ORDINARIO; }
  function isProvvisoria(rec) { return !!(rec && rec.extra && rec.extra.catRev); }

  function statoCategoria(rec) {
    if (!rec) return 'ok';
    var c = catOf(rec);
    if (!c) return 'mancante';
    if (isProvvisoria(rec)) return 'rivedere';
    var f = fornitoreByNome(rec.nome);
    if (f && f.cat && c !== f.cat && !f.multi) return 'incoerente';
    return 'ok';
  }
  function tutteLeVoci() {
    return G.S.spese.concat(G.S.movimenti);
  }
  function daCategorizzare() {
    return tutteLeVoci().filter(function (r) { return statoCategoria(r) !== 'ok'; });
  }
  function progresso() {
    var tot = tutteLeVoci().length;
    var bad = daCategorizzare().length;
    return { tot: tot, ok: tot - bad, bad: bad };
  }

  /* ══════════ APPRENDIMENTO SILENZIOSO ══════════ */
  function impara(rec, vecchiaCat) {
    if (!rec || !rec.nome) return;
    var cat = catOf(rec), met = metOf(rec);
    if (!cat) return;
    var f = fornitoreByNome(rec.nome);
    if (!f) {
      f = {
        id: G.uid(), nome: String(rec.nome).trim(), alias: [],
        cat: cat, met: met || '', detraibile: false, multi: false, luogo: '', n: 0
      };
      CL.fornitori.push(f);
    } else {
      if (!f.multi) { f.cat = cat; if (met) f.met = met; }
    }
    f.n = (f.n || 0) + 1;
    if (rec.extra && rec.extra.catRev && cat !== 'Altro') delete rec.extra.catRev;
    if (vecchiaCat && vecchiaCat !== cat) {
      CL.cambi.unshift({ at: new Date().toISOString(), nome: rec.nome, da: vecchiaCat, a: cat });
      CL.cambi = CL.cambi.slice(0, 200);
    }
    save();
  }

  /* ══════════ STILI DEL MODULO ══════════ */
  function injectStyle() {
    if (document.getElementById('cl-style')) return;
    var s = document.createElement('style');
    s.id = 'cl-style';
    s.textContent = [
      '.tag.cl-miss{color:var(--violet);border-style:solid;font-weight:700}',
      '.tag.cl-rev{color:var(--violet);border-style:dashed}',
      '.tag.cl-ctx{color:var(--lime);border-style:solid}',
      '.cl-line{font-size:9.5px;display:block;color:var(--faint)}',
      '.cl-line b{color:var(--muted);font-weight:600}',
      '.cl-grid{display:grid;grid-template-columns:1fr 130px 130px 92px 34px;gap:8px;align-items:center;margin-bottom:8px}',
      '.cl-grid.head{font-size:10px;text-transform:uppercase;letter-spacing:.6px;color:var(--faint);font-weight:600;margin-bottom:4px}',
      '.cl-alias{grid-column:1/-1;display:flex;gap:6px;flex-wrap:wrap;margin:-4px 0 8px 0}',
      '.cl-alias span{font-size:10.5px;font-family:var(--mono);background:var(--surface2);border:1px solid var(--line2);border-radius:999px;padding:2px 8px;display:inline-flex;gap:6px;align-items:center}',
      '.cl-alias button{border:0;background:none;padding:0 2px;font-size:10px;color:var(--bad)}',
      '.cl-row{display:grid;grid-template-columns:20px 1fr 128px 128px 96px;gap:8px;align-items:center;border:1px solid var(--line);border-radius:10px;padding:7px 9px;margin-bottom:6px;background:var(--surface2);font-size:12px}',
      '.cl-row .nm{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600}',
      '.cl-row small{display:block;color:var(--faint);font-size:10px;font-weight:400}',
      '.cl-ev{border:1px solid var(--line);border-radius:12px;padding:10px 12px;margin-bottom:8px;background:var(--surface2)}',
      '.cl-ev .top{display:flex;gap:8px;align-items:center;flex-wrap:wrap}',
      '.cl-ev .top b{font-family:var(--disp);font-size:14px}',
      '.cl-ev .meta{font-size:11px;color:var(--muted);margin-top:4px}',
      '.cl-ev .acts{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px}',
      '.cl-stat{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin:10px 0}',
      '.cl-stat .t{background:var(--surface2);border:1px solid var(--line2);border-radius:10px;padding:8px 10px}',
      '.cl-stat .t small{display:block;font-size:9.5px;text-transform:uppercase;letter-spacing:.6px;color:var(--faint);font-weight:600}',
      '.cl-stat .t b{font-family:var(--disp);font-size:16px;font-variant-numeric:tabular-nums}',
      '.cl-bar{height:10px;border-radius:6px;background:var(--bg2);border:1px solid var(--line);overflow:hidden;margin:6px 0 12px}',
      '.cl-bar i{display:block;height:100%;background:linear-gradient(90deg,var(--violet),var(--lime));transition:width .4s}',
      '.cl-log{max-height:180px;overflow-y:auto;border:1px solid var(--line);border-radius:10px;padding:6px}',
      '.cl-log .li{display:grid;grid-template-columns:88px 1fr;gap:8px;font-size:11px;padding:4px 5px;border-bottom:1px solid var(--line)}',
      '.cl-log .li:last-child{border-bottom:0}',
      '.cl-log .ts{font-family:var(--mono);color:var(--faint)}',
      '.cl-empty{padding:22px 12px;text-align:center;color:var(--faint);font-size:12px}',
      '.cl-selbar{display:flex;gap:8px;align-items:center;flex-wrap:wrap;background:rgba(139,92,246,.12);border:1px solid rgba(139,92,246,.4);border-radius:12px;padding:7px 10px;margin-bottom:10px}',
      '@media (max-width:700px){.cl-grid{grid-template-columns:1fr 96px 34px}.cl-grid .cl-m,.cl-grid .cl-l{grid-column:1/-1}.cl-grid.head{display:none}.cl-row{grid-template-columns:20px 1fr 96px}.cl-row .cl-rm,.cl-row .cl-rs{grid-column:2/-1}.cl-stat{grid-template-columns:1fr 1fr}}'
    ].join('\n');
    document.head.appendChild(s);
  }

  /* ══════════ HELPERS UI ══════════ */
  function opts(list, sel, empty) {
    var h = empty ? '<option value="">' + G.esc(empty) + '</option>' : '';
    return h + list.map(function (v) {
      return '<option value="' + G.esc(v) + '"' + (v === sel ? ' selected' : '') + '>' + G.esc(v) + '</option>';
    }).join('');
  }
  function catOpts(sel) {
    var f = G.fieldById('cat');
    var list = f && f.options ? f.options : G.TAX_CAT;
    return opts(list, sel, '— scegli —');
  }
  function metOpts(sel) {
    var f = G.fieldById('met');
    var list = f && f.options ? f.options : G.TAX_MET;
    return opts(list, sel, '— scegli —');
  }
  function ctxOpts(sel) {
    var list = [ORDINARIO].concat(CL.eventi.map(function (e) { return e.nome; }));
    return opts(list, sel || ORDINARIO, '');
  }
  function eventoByNome(n) { return CL.eventi.find(function (e) { return e.nome === n; }) || null; }
  function inEvento(data, ev) {
    var d = G.iso(data);
    return d >= ev.da && d <= ev.a;
  }

  /* ══════════ HOOK: RIGHE ══════════ */
  G.on('row.tags', function (o) {
    var rec = recOf(o); if (!rec) return [];
    var out = [], st = statoCategoria(rec);
    if (st === 'mancante') out.push('<span class="tag cl-miss" title="Categoria o metodo mancanti">cat!</span>');
    else if (st === 'rivedere') out.push('<span class="tag cl-rev" title="Categoria di ripiego: da rivedere">cat?</span>');
    else if (st === 'incoerente') out.push('<span class="tag cl-rev" title="Categoria diversa da quella del fornitore noto">cat≠</span>');
    var cx = contestoOf(rec);
    if (cx !== ORDINARIO) out.push('<span class="tag cl-ctx" title="Contesto: ' + G.esc(cx) + '">' + G.esc(cx) + '</span>');
    return out;
  });

  G.on('row.extra', function (o) {
    var rec = recOf(o); if (!rec) return [];
    var out = [];
    var f = fornitoreById(rec.extra && rec.extra.fornitore) || fornitoreByNome(rec.nome);
    var luogo = rec.extra && rec.extra.luogo ? rec.extra.luogo : (f && f.luogo ? f.luogo : '');
    if (f || luogo) {
      out.push('<small class="cl-line">' + (f ? '🏪 <b>' + G.esc(f.nome) + '</b>' : '') +
        (luogo ? (f ? ' · ' : '') + '📍 ' + G.esc(luogo) : '') + '</small>');
    }
    return out;
  });

  G.on('row.filter', function (list) {
    if (!CL.filtroCat && CL.filtroContesto === 'tutti' && !CL.lente) return null;
    var ev = CL.lente ? eventoById(CL.lente) : null;
    return list.filter(function (o) {
      var rec = recOf(o); if (!rec) return false;
      if (CL.filtroCat && statoCategoria(rec) === 'ok') return false;
      if (CL.filtroContesto !== 'tutti' && contestoOf(rec) !== CL.filtroContesto) return false;
      if (ev && !inEvento(o.data, ev)) return false;
      return true;
    });
  });

  function eventoById(id) { return CL.eventi.find(function (e) { return e.id === id; }) || null; }

  /* ══════════ HOOK: CHIP ══════════ */
  G.on('chips.items', function () {
    var out = [];
    if (CL.filtroCat) out.push({ k: 'cl-cat', label: 'da categorizzare' });
    if (CL.filtroContesto !== 'tutti') out.push({ k: 'cl-ctx', label: 'contesto: ' + CL.filtroContesto });
    if (CL.lente) { var e = eventoById(CL.lente); if (e) out.push({ k: 'cl-lente', label: 'evento: ' + e.nome }); }
    return out;
  });
  G.on('chips.clear', function (k) {
    if (k === 'cl-cat') CL.filtroCat = false;
    if (k === 'cl-ctx') CL.filtroContesto = 'tutti';
    if (k === 'cl-lente') CL.lente = '';
  });
  G.on('chips.reset', function () {
    CL.filtroCat = false; CL.filtroContesto = 'tutti'; CL.lente = '';
  });
  G.on('banner.extra', function () {
    var out = [];
    if (CL.filtroCat) out.push('da categorizzare');
    if (CL.filtroContesto !== 'tutti') out.push('contesto ' + CL.filtroContesto);
    if (CL.lente) { var e = eventoById(CL.lente); if (e) out.push('evento ' + e.nome); }
    return out;
  });

  /* ══════════ HOOK: ANALISI ══════════ */
  G.on('analysis.groups', function () {
    return [['cl-forn', 'Fornitore'], ['cl-ctx', 'Contesto'], ['cl-luogo', 'Luogo']];
  });
  G.on('analysis.key', function (o, g) {
    var rec = recOf(o); if (!rec) return null;
    if (g === 'cl-forn') {
      var f = fornitoreById(rec.extra && rec.extra.fornitore) || fornitoreByNome(rec.nome);
      return f ? f.nome : '(sconosciuto)';
    }
    if (g === 'cl-ctx') return contestoOf(rec);
    if (g === 'cl-luogo') {
      var ff = fornitoreByNome(rec.nome);
      return (rec.extra && rec.extra.luogo) || (ff && ff.luogo) || '(non indicato)';
    }
    return null;
  });
  G.on('analysis.click', function (g, k) {
    if (g === 'cl-ctx') { CL.filtroContesto = k; return true; }
    if (g === 'cl-forn') { G.S.q = k; G.S.allOcc = false; return true; }
    return false;
  });
  G.on('analysis.tiles', function (canon) {
    var p = progresso();
    var pct = p.tot ? Math.round(p.ok / p.tot * 100) : 100;
    return '<div class="an-tile"><small>Categorizzate</small><b class="' + (pct === 100 ? 'pos' : 'tra') + '">' + pct + '%</b></div>';
  });

  /* ══════════ HOOK: CSV ══════════ */
  G.on('csv.columns', function () { return ['Fornitore', 'Contesto', 'Luogo', 'CategoriaDaRivedere']; });
  G.on('csv.values', function (rec) {
    var f = fornitoreById(rec.extra && rec.extra.fornitore) || fornitoreByNome(rec.nome);
    return [
      f ? f.nome : '',
      contestoOf(rec),
      (rec.extra && rec.extra.luogo) || '',
      isProvvisoria(rec) ? 'Sì' : ''
    ];
  });
  G.on('csv.parseRow', function (head, cols, rec) {
    function get(name) {
      var i = head.findIndex(function (h) { return h.toLowerCase() === name.toLowerCase(); });
      return i >= 0 && i < cols.length ? String(cols[i]).trim() : '';
    }
    var fo = get('Fornitore'), cx = get('Contesto'), lu = get('Luogo'), rv = get('CategoriaDaRivedere');
    rec.extra = rec.extra || {};
    if (fo) {
      var f = fornitoreByNome(fo);
      if (!f) { f = { id: G.uid(), nome: fo, alias: [], cat: rec.extra.cat || '', met: rec.extra.met || '', detraibile: false, multi: false, luogo: lu, n: 0 }; CL.fornitori.push(f); }
      rec.extra.fornitore = f.id;
    }
    if (cx) rec.extra.contesto = cx;
    if (lu) rec.extra.luogo = lu;
    if (/^(sì|si|true)$/i.test(rv)) rec.extra.catRev = true;
    save();
  });

  /* ══════════ HOOK: FORM ══════════ */
  G.on('form.extra', function (src) {
    var cx = src ? contestoOf(src) : ORDINARIO;
    var lu = src && src.extra ? (src.extra.luogo || '') : '';
    return '<div class="hr"></div><div class="fgrid">' +
      '<div class="field"><label>Contesto</label><select id="clFormCtx">' + ctxOpts(cx) + '</select></div>' +
      '<div class="field"><label>Luogo / punto vendita</label><input type="text" id="clFormLuogo" value="' + G.esc(lu) + '" placeholder="Es. Rimini, Sesto S.G."></div>' +
      '</div>' +
      (src && src.frequenza ? '<label class="switch" style="margin-top:8px"><input type="checkbox" id="clFormCasa"' + (CL.diCasa[src.id] ? ' checked' : '') + '><span class="track"></span><span class="sl">Spesa «di casa»: resta Ordinario anche durante un evento</span></label>' : '');
  });
  G.on('form.beforeSave', function (obj, kind, ctx) {
    obj.extra = obj.extra || {};
    var cx = G.getVal('clFormCtx') || ORDINARIO;
    var lu = G.getVal('clFormLuogo').trim();
    obj.extra.contesto = cx;
    if (lu) obj.extra.luogo = lu; else delete obj.extra.luogo;
    if (!obj.extra.cat) {
      obj.extra.cat = 'Altro';
      obj.extra.catRev = true;
      G.toast('Categoria mancante: segnata «Altro» e messa in coda da rivedere', 'warn');
    } else if (obj.extra.cat !== 'Altro') {
      delete obj.extra.catRev;
    }
    var f = fornitoreByNome(obj.nome);
    if (f) obj.extra.fornitore = f.id;
    if (kind === 'ric' && ctx && ctx.src) {
      if (G.getChk('clFormCasa')) CL.diCasa[ctx.src] = true; else delete CL.diCasa[ctx.src];
    }
    save();
  });

  /* ══════════ HOOK: DETTAGLIO ══════════ */
  G.on('drawer.sections', function (o, src) {
    if (!src) return '';
    var f = fornitoreById(src.extra && src.extra.fornitore) || fornitoreByNome(src.nome);
    var st = statoCategoria(src);
    var cx = contestoOf(src);
    var lu = (src.extra && src.extra.luogo) || (f && f.luogo) || '';
    var msg = st === 'mancante' ? 'Categoria o metodo mancanti.'
      : st === 'rivedere' ? 'Categoria di ripiego: da confermare.'
      : st === 'incoerente' ? 'La categoria differisce da quella del fornitore noto (' + G.esc(f.cat) + ').'
      : 'Categoria coerente con l\'anagrafica.';
    return '<div class="hr"></div><div class="field"><label>Classificazione</label>' +
      '<p class="note ' + (st === 'ok' ? 'ok' : 'warn') + '" style="margin-bottom:8px">' + msg + '</p>' +
      '<div class="fgrid">' +
      '<div class="field"><label>Fornitore</label><input type="text" id="clDwForn" value="' + G.esc(f ? f.nome : '') + '" placeholder="Nome canonico"></div>' +
      '<div class="field"><label>Luogo</label><input type="text" id="clDwLuogo" value="' + G.esc(lu) + '" placeholder="Es. Rimini"></div>' +
      '<div class="field"><label>Contesto</label><select id="clDwCtx">' + ctxOpts(cx) + '</select></div>' +
      '<div class="field"><label>&nbsp;</label><button class="mini primary" id="clDwSave" style="width:100%">💾 Salva classificazione</button></div>' +
      '</div>' +
      (src.frequenza ? '<label class="switch" style="margin-top:8px"><input type="checkbox" id="clDwCasa"' + (CL.diCasa[src.id] ? ' checked' : '') + '><span class="track"></span><span class="sl">Spesa «di casa»</span></label>' : '') +
      '</div>';
  });

  /* ══════════ HOOK: TOOLBAR ══════════ */
  G.on('toolbar.buttons', function () {
    var p = progresso();
    return '<button class="' + (CL.filtroCat ? 'warn' : '') + '" id="clBtnCat" title="Mostra le voci con categoria mancante o da rivedere">🏷 <span class="t">Da categorizzare</span> <b>' + G.fmtInt(p.bad) + '</b></button>' +
      '<button id="clBtnForn" title="Anagrafica fornitori e alias">🏪 <span class="t">Fornitori</span></button>' +
      '<button id="clBtnCtx" title="Contesti ed eventi">🧭 <span class="t">Contesti</span></button>';
  });

  /* ══════════ PANNELLI ══════════ */
  function panelCat() {
    var bad = daCategorizzare(), p = progresso();
    var pct = p.tot ? Math.round(p.ok / p.tot * 100) : 100;
    var rows = bad.map(function (r) {
      var st = statoCategoria(r);
      var lbl = st === 'mancante' ? 'mancante' : st === 'rivedere' ? 'da confermare' : 'incoerente';
      var f = fornitoreByNome(r.nome);
      return '<div class="cl-row" data-id="' + G.esc(r.id) + '">' +
        '<input type="checkbox" class="cl-ck" data-id="' + G.esc(r.id) + '" style="accent-color:var(--violet)">' +
        '<span class="nm">' + G.esc(r.nome) + '<small>' + lbl + (f && f.cat ? ' · anagrafica: ' + G.esc(f.cat) : '') + '</small></span>' +
        '<select class="cl-sc" data-id="' + G.esc(r.id) + '">' + catOpts(catOf(r)) + '</select>' +
        '<select class="cl-sm cl-rm" data-id="' + G.esc(r.id) + '">' + metOpts(metOf(r)) + '</select>' +
        '<select class="cl-sx cl-rs" data-id="' + G.esc(r.id) + '">' + ctxOpts(contestoOf(r)) + '</select>' +
        '</div>';
    }).join('');
    return '<div class="modal" id="mClCat"><div class="mcard wide">' +
      '<h2>Da categorizzare <button class="icon x" data-close title="Chiudi">✕</button></h2>' +
      '<div class="cl-stat">' +
      '<div class="t"><small>Voci totali</small><b>' + G.fmtInt(p.tot) + '</b></div>' +
      '<div class="t"><small>Categorizzate</small><b class="pos">' + G.fmtInt(p.ok) + '</b></div>' +
      '<div class="t"><small>Da sistemare</small><b class="' + (p.bad ? 'tra' : 'pos') + '">' + G.fmtInt(p.bad) + '</b></div>' +
      '<div class="t"><small>Completamento</small><b>' + pct + '%</b></div>' +
      '</div><div class="cl-bar"><i style="width:' + pct + '%"></i></div>' +
      '<div class="cl-selbar"><b id="clSelN">0</b> selezionate' +
      '<select id="clBulkCat">' + catOpts('') + '</select>' +
      '<select id="clBulkMet">' + metOpts('') + '</select>' +
      '<select id="clBulkCtx">' + ctxOpts('') + '</select>' +
      '<button class="mini primary" id="clBulkGo">⚙ Applica</button>' +
      '<button class="mini" id="clSelAll">Seleziona tutte</button>' +
      '<button class="mini ghost" id="clSelNone">✕</button></div>' +
      '<p class="note">Categoria e metodo vuoti vengono marcati «Altro / da rivedere» e restano in questa coda. Compilandoli, l\'anagrafica impara da sola.</p>' +
      '<div style="max-height:46vh;overflow-y:auto;margin-top:10px">' +
      (rows || '<div class="cl-empty">🎉 Nessuna voce da categorizzare: archivio pulito.</div>') + '</div>' +
      '<div class="mfoot"><button id="clCatFilter">☰ Mostra nel registro</button><button class="primary" data-close>Chiudi</button></div>' +
      '</div></div>';
  }

  function panelForn() {
    var rows = CL.fornitori.slice().sort(function (a, b) { return (b.n || 0) - (a.n || 0); }).map(function (f) {
      return '<div class="cl-grid" data-fid="' + G.esc(f.id) + '">' +
        '<input type="text" class="cl-fn" value="' + G.esc(f.nome) + '" placeholder="Nome canonico">' +
        '<select class="cl-fc cl-m">' + catOpts(f.cat) + '</select>' +
        '<select class="cl-fm cl-m">' + metOpts(f.met) + '</select>' +
        '<input type="text" class="cl-fl cl-l" value="' + G.esc(f.luogo || '') + '" placeholder="Luogo">' +
        '<button class="icon danger cl-fdel" title="Elimina">✕</button>' +
        '</div>' +
        '<div class="cl-alias" data-fid="' + G.esc(f.id) + '">' +
        (f.alias || []).map(function (a, i) {
          return '<span>' + G.esc(a) + '<button class="cl-adel" data-i="' + i + '">✕</button></span>';
        }).join('') +
        '<button class="mini cl-aadd">＋ alias</button>' +
        '<label class="switch" style="margin-left:6px"><input type="checkbox" class="cl-fmulti"' + (f.multi ? ' checked' : '') + '><span class="track"></span><span class="sl">multi-categoria</span></label>' +
        '<label class="switch"><input type="checkbox" class="cl-fdetr"' + (f.detraibile ? ' checked' : '') + '><span class="track"></span><span class="sl">detraibile</span></label>' +
        '<span style="font-size:10.5px;color:var(--faint);align-self:center">' + G.fmtInt(f.n || 0) + ' usi</span>' +
        '<button class="mini cl-fapply">↺ Applica alle voci</button>' +
        '</div>';
    }).join('');
    var log = CL.cambi.slice(0, 40).map(function (c) {
      return '<div class="li"><span class="ts">' + G.hhmm(c.at) + '</span><span><b>' + G.esc(c.nome) + '</b>: ' +
        G.esc(c.da) + ' → ' + G.esc(c.a) + '</span></div>';
    }).join('');
    return '<div class="modal" id="mClForn"><div class="mcard wide">' +
      '<h2>Anagrafica fornitori <button class="icon x" data-close title="Chiudi">✕</button></h2>' +
      '<p class="note">Il riconoscimento pulisce la descrizione (numeri, SRL, indirizzi, città) e cerca per alias esatto, contenimento e somiglianza. Quando categorizzi una voce a mano, l\'anagrafica <b>impara da sola</b>. «Multi-categoria» riconosce il fornitore ma lascia la categoria da scegliere (es. Amazon).</p>' +
      '<div class="mfoot" style="justify-content:flex-start">' +
      '<button class="primary" id="clFAdd">＋ Aggiungi</button>' +
      '<button id="clFSeed">✦ Genera dallo storico</button>' +
      '<button id="clFImport">⬇ Importa CSV</button>' +
      '<button id="clFExport">⬆ Esporta CSV</button>' +
      '<button id="clFSave">💾 Salva modifiche</button>' +
      '</div>' +
      '<input type="file" id="clFFile" accept=".csv,.txt" class="hide">' +
      '<div class="cl-grid head" style="margin-top:12px"><span>Nome</span><span>Categoria</span><span>Metodo</span><span>Luogo</span><span></span></div>' +
      '<div style="max-height:38vh;overflow-y:auto">' + (rows || '<div class="cl-empty">Nessun fornitore: premi «Genera dallo storico» per partire.</div>') + '</div>' +
      '<div class="an-sub">Registro cambi categoria</div>' +
      '<div class="cl-log">' + (log || '<div class="cl-empty" style="padding:12px">Nessun cambio registrato.</div>') + '</div>' +
      '<p class="note" id="clHooks" style="margin-top:10px"></p>' +
      '<div class="mfoot"><button class="primary" data-close>Chiudi</button></div>' +
      '</div></div>';
  }

  function panelCtx() {
    var evs = CL.eventi.slice().sort(function (a, b) { return a.da < b.da ? 1 : -1; }).map(function (e) {
      var stats = eventoStats(e);
      return '<div class="cl-ev" data-eid="' + G.esc(e.id) + '">' +
        '<div class="top"><b>' + G.esc(e.nome) + '</b>' +
        '<span class="tag cl-ctx">' + G.esc(e.tipo) + '</span>' +
        '<span style="flex:1"></span>' +
        '<button class="mini cl-elente" title="Filtra il registro su questo periodo">🔍 Lente</button>' +
        '<button class="mini cl-eassign" title="Assegna il contesto alle voci del periodo">⚙ Assegna</button>' +
        '<button class="mini cl-eedit">✎</button>' +
        '<button class="mini danger cl-edel">✕</button></div>' +
        '<div class="meta">' + G.dmy(G.fromIso(e.da)) + ' → ' + G.dmy(G.fromIso(e.a)) +
        ' · ' + G.fmtInt(stats.n) + ' movimenti · totale <b class="' + (stats.sum < 0 ? 'neg' : 'pos') + '">' + G.money(stats.sum) + '</b></div>' +
        (stats.cats.length ? '<div class="meta">' + stats.cats.map(function (c) { return G.esc(c.k) + ' ' + G.money(c.v); }).join(' · ') + '</div>' : '') +
        '</div>';
    }).join('');
    var casa = G.S.spese.filter(function (s) { return s.frequenza; }).map(function (s) {
      return '<label class="switch" style="margin-right:12px"><input type="checkbox" class="cl-casa" data-id="' + G.esc(s.id) + '"' + (CL.diCasa[s.id] ? ' checked' : '') + '><span class="track"></span><span class="sl">' + G.esc(s.nome) + '</span></label>';
    }).join('');
    return '<div class="modal" id="mClCtx"><div class="mcard wide">' +
      '<h2>Contesti ed eventi <button class="icon x" data-close title="Chiudi">✕</button></h2>' +
      '<p class="note">Il contesto è una dimensione <b>indipendente dalla categoria</b>: la spesa al supermercato in vacanza resta «Spesa alimentare», ma non inquina la media di quando sei a casa. Definisci l\'evento, poi assegna in blocco alle voci del periodo e togli il tag alle spese «di casa».</p>' +
      '<div class="fgrid" style="margin-top:10px">' +
      '<div class="field"><label>Nome evento</label><input type="text" id="clEvNome" placeholder="Vacanza estate 2026"></div>' +
      '<div class="field"><label>Tipo</label><select id="clEvTipo">' + opts(TIPI_EVENTO, 'Vacanza', '') + '</select></div>' +
      '<div class="field"><label>Dal</label><input type="date" id="clEvDa"></div>' +
      '<div class="field"><label>Al</label><input type="date" id="clEvA"></div>' +
      '</div>' +
      '<div class="mfoot" style="justify-content:flex-start"><button class="primary" id="clEvAdd">＋ Crea evento</button>' +
      '<button id="clEvClear">✕ Pulisci campi</button></div>' +
      '<div class="an-sub">Filtro contesto nella vista</div>' +
      '<div class="an-controls"><select id="clCtxFilter">' + opts(['tutti', ORDINARIO].concat(CL.eventi.map(function (e) { return e.nome; })), CL.filtroContesto, '') + '</select>' +
      '<span class="note" style="padding:5px 9px">Le medie e i confronti usano solo «Ordinario» quando filtri su di esso.</span></div>' +
      '<div class="an-sub">Eventi</div>' +
      '<div style="max-height:32vh;overflow-y:auto">' + (evs || '<div class="cl-empty">Nessun evento: creane uno per iniziare.</div>') + '</div>' +
      '<div class="an-sub">Spese «di casa» (restano Ordinario anche durante un evento)</div>' +
      '<div style="display:flex;flex-wrap:wrap;gap:8px">' + (casa || '<span class="note">Nessuna ricorrente.</span>') + '</div>' +
      '<div class="mfoot"><button class="primary" data-close>Chiudi</button></div>' +
      '</div></div>';
  }

  function eventoStats(e) {
    var ini = G.fromIso(e.da), fin = G.fromIso(e.a), sum = 0, n = 0, cats = {};
    G.CONTI.forEach(function (c) {
      G.occurrences(c.id, ini, fin, { ignoreFilters: true }).forEach(function (o) {
        if (G.isDestRow(o)) return;
        var rec = recOf(o); if (!rec) return;
        if (contestoOf(rec) !== e.nome) return;
        sum += o.val; n++;
        var k = catOf(rec) || '(vuoto)';
        cats[k] = (cats[k] || 0) + o.val;
      });
    });
    var arr = Object.keys(cats).map(function (k) { return { k: k, v: cats[k] }; })
      .sort(function (a, b) { return Math.abs(b.v) - Math.abs(a.v); }).slice(0, 4);
    return { sum: sum, n: n, cats: arr };
  }

  G.on('panels.html', function () { return panelCat() + panelForn() + panelCtx(); });

  /* ══════════ AZIONI ══════════ */
  function refreshPanels() {
    G.refresh();
    setTimeout(updateHookInfo, 30);
  }
  function updateHookInfo() {
    var n = G.hooks().reduce(function (a, h) { return a + h.n; }, 0);
    G.setText('clHooks', 'Predisposizione attiva: ' + n + ' agganci registrati su ' + G.hooks().length + ' punti. Modulo classificazione operativo.');
  }
  function openPanel(id) {
    G.openM(id);
    if (id === '#mClForn') setTimeout(updateHookInfo, 30);
    if (id === '#mClCat') setTimeout(updateSelCount, 30);
  }
  function updateSelCount() {
    var n = document.querySelectorAll('#mClCat .cl-ck:checked').length;
    G.setText('clSelN', String(n));
  }
  function findRec(id) {
    return G.S.spese.find(function (x) { return x.id === id; }) ||
           G.S.movimenti.find(function (x) { return x.id === id; }) || null;
  }
  function applyToRec(rec, cat, met, ctx) {
    if (!rec) return;
    var old = catOf(rec);
    rec.extra = rec.extra || {};
    if (cat) { rec.extra.cat = cat; if (cat !== 'Altro') delete rec.extra.catRev; else rec.extra.catRev = true; }
    if (met) rec.extra.met = met;
    if (ctx) rec.extra.contesto = ctx;
    impara(rec, old);
    G.cloudSet(G.recordCol(rec), rec);
  }

  /* delegazione unica: nessun listener duplicato ai render successivi */
  function bindOnce() {
    document.addEventListener('click', function (ev) {
      var t = ev.target;
      var close = t.closest('#mClCat [data-close],#mClForn [data-close],#mClCtx [data-close]');
      if (close) { var m = close.closest('.modal'); if (m) m.classList.remove('open'); return; }

      if (t.closest('#clBtnCat')) { CL.filtroCat = !CL.filtroCat; G.S.sel.clear(); G.refresh(); G.toast(CL.filtroCat ? 'Mostro solo le voci da categorizzare' : 'Mostro tutte le voci'); return; }
      if (t.closest('#clBtnForn')) { openPanel('#mClForn'); return; }
      if (t.closest('#clBtnCtx')) { openPanel('#mClCtx'); return; }

      if (t.closest('#clCatFilter')) { CL.filtroCat = true; G.closeM('#mClCat'); G.S.sel.clear(); G.refresh(); return; }
      if (t.closest('#clSelAll')) { document.querySelectorAll('#mClCat .cl-ck').forEach(function (c) { c.checked = true; }); updateSelCount(); return; }
      if (t.closest('#clSelNone')) { document.querySelectorAll('#mClCat .cl-ck').forEach(function (c) { c.checked = false; }); updateSelCount(); return; }
      if (t.closest('#clBulkGo')) {
        var ids = Array.prototype.slice.call(document.querySelectorAll('#mClCat .cl-ck:checked')).map(function (c) { return c.dataset.id; });
        if (!ids.length) { G.toast('Seleziona almeno una voce', 'warn'); return; }
        var cat = G.getVal('clBulkCat'), met = G.getVal('clBulkMet'), ctx = G.getVal('clBulkCtx');
        if (!cat && !met && !ctx) { G.toast('Scegli almeno un valore', 'warn'); return; }
        G.mutate(function () { ids.forEach(function (id) { applyToRec(findRec(id), cat, met, ctx); }); },
          'Classificazione applicata a ' + ids.length + ' voci');
        refreshPanels(); setTimeout(function () { openPanel('#mClCat'); }, 60);
        return;
      }

      if (t.closest('#clFAdd')) {
        CL.fornitori.push({ id: G.uid(), nome: 'Nuovo fornitore', alias: [], cat: '', met: '', detraibile: false, multi: false, luogo: '', n: 0 });
        save(); refreshPanels(); setTimeout(function () { openPanel('#mClForn'); }, 60); return;
      }
      if (t.closest('#clFSeed')) { seedFromHistory(); return; }
      if (t.closest('#clFExport')) { exportFornitori(); return; }
      if (t.closest('#clFImport')) { var f = document.getElementById('clFFile'); if (f) f.click(); return; }
      if (t.closest('#clFSave')) { saveFornitoriFromUI(); return; }

      var adel = t.closest('.cl-adel');
      if (adel) {
        var box = adel.closest('.cl-alias'), ff = fornitoreById(box.dataset.fid);
        if (ff) { ff.alias.splice(+adel.dataset.i, 1); save(); refreshPanels(); setTimeout(function () { openPanel('#mClForn'); }, 60); }
        return;
      }
      var aadd = t.closest('.cl-aadd');
      if (aadd) {
        var bx = aadd.closest('.cl-alias'), fa = fornitoreById(bx.dataset.fid);
        if (fa) {
          var v = window.prompt('Nuovo alias per «' + fa.nome + '»\n(come compare nell\'estratto, es. ESSELUNGA SESTO)');
          if (v && v.trim()) { fa.alias = fa.alias || []; fa.alias.push(v.trim()); save(); refreshPanels(); setTimeout(function () { openPanel('#mClForn'); }, 60); }
        }
        return;
      }
      var fdel = t.closest('.cl-fdel');
      if (fdel) {
        var gr = fdel.closest('.cl-grid'), idf = gr.dataset.fid;
        CL.fornitori = CL.fornitori.filter(function (x) { return x.id !== idf; });
        save(); refreshPanels(); setTimeout(function () { openPanel('#mClForn'); }, 60); return;
      }
      var fapply = t.closest('.cl-fapply');
      if (fapply) {
        var bb = fapply.closest('.cl-alias'), fo = fornitoreById(bb.dataset.fid);
        if (fo) applyFornitoreRetro(fo);
        return;
      }

      if (t.closest('#clEvAdd')) { addEvento(); return; }
      if (t.closest('#clEvClear')) { G.setVal('clEvNome', ''); G.setVal('clEvDa', ''); G.setVal('clEvA', ''); return; }
      var elente = t.closest('.cl-elente');
      if (elente) {
        var eid = elente.closest('.cl-ev').dataset.eid;
        CL.lente = CL.lente === eid ? '' : eid;
        G.closeM('#mClCtx'); G.S.sel.clear(); G.refresh();
        G.toast(CL.lente ? 'Lente attiva sull\'evento' : 'Lente disattivata');
        return;
      }
      var eas = t.closest('.cl-eassign');
      if (eas) { assegnaEvento(eas.closest('.cl-ev').dataset.eid); return; }
      var eed = t.closest('.cl-eedit');
      if (eed) {
        var e2 = eventoById(eed.closest('.cl-ev').dataset.eid);
        if (e2) { G.setVal('clEvNome', e2.nome); G.setVal('clEvTipo', e2.tipo); G.setVal('clEvDa', e2.da); G.setVal('clEvA', e2.a); CL.editing = e2.id; G.toast('Modifica i campi e premi «Crea evento» per salvare'); }
        return;
      }
      var edl = t.closest('.cl-edel');
      if (edl) {
        var e3 = eventoById(edl.closest('.cl-ev').dataset.eid);
        if (e3 && window.confirm('Eliminare l\'evento «' + e3.nome + '»? Le voci tornano a Ordinario.')) {
          G.mutate(function () {
            tutteLeVoci().forEach(function (r) {
              if (contestoOf(r) === e3.nome) { r.extra.contesto = ORDINARIO; G.cloudSet(G.recordCol(r), r); }
            });
            CL.eventi = CL.eventi.filter(function (x) { return x.id !== e3.id; });
            if (CL.lente === e3.id) CL.lente = '';
            if (CL.filtroContesto === e3.nome) CL.filtroContesto = 'tutti';
            save();
          }, 'Evento eliminato');
          refreshPanels(); setTimeout(function () { openPanel('#mClCtx'); }, 60);
        }
        return;
      }

      if (t.closest('#clDwSave')) { saveDrawerClass(); return; }
    });

    document.addEventListener('change', function (ev) {
      var t = ev.target;
      if (t.classList.contains('cl-ck')) { updateSelCount(); return; }
      if (t.id === 'clCtxFilter') { CL.filtroContesto = t.value; G.S.sel.clear(); G.refresh(); setTimeout(function () { openPanel('#mClCtx'); }, 60); return; }
      if (t.classList.contains('cl-casa')) {
        if (t.checked) CL.diCasa[t.dataset.id] = true; else delete CL.diCasa[t.dataset.id];
        save(); G.toast('Spese «di casa» aggiornate'); return;
      }
      if (t.classList.contains('cl-sc') || t.classList.contains('cl-sm') || t.classList.contains('cl-sx')) {
        var row = t.closest('.cl-row'), rec = findRec(row.dataset.id);
        if (!rec) return;
        var cat = row.querySelector('.cl-sc').value, met = row.querySelector('.cl-sm').value, ctx = row.querySelector('.cl-sx').value;
        G.mutate(function () { applyToRec(rec, cat, met, ctx); }, 'Classificazione aggiornata: ' + rec.nome);
        refreshPanels(); setTimeout(function () { openPanel('#mClCat'); }, 60);
        return;
      }
      if (t.id === 'clFFile') { importFornitori(t); return; }
    });
  }

  function saveDrawerClass() {
    var meta = G.S.sel.size === 1 ? Array.from(G.S.sel.values())[0] : null;
    var rec = null;
    var nome = document.getElementById('dwTitle') ? document.getElementById('dwTitle').textContent : '';
    rec = tutteLeVoci().find(function (r) { return r.nome === nome; }) || (meta ? findRec(meta.src) : null);
    if (!rec) { G.toast('Voce non individuata', 'err'); return; }
    var fn = G.getVal('clDwForn').trim(), lu = G.getVal('clDwLuogo').trim(), cx = G.getVal('clDwCtx');
    G.mutate(function () {
      rec.extra = rec.extra || {};
      if (fn) {
        var f = fornitoreByNome(fn);
        if (!f) { f = { id: G.uid(), nome: fn, alias: [], cat: catOf(rec), met: metOf(rec), detraibile: false, multi: false, luogo: lu, n: 0 }; CL.fornitori.push(f); }
        rec.extra.fornitore = f.id;
      } else delete rec.extra.fornitore;
      if (lu) rec.extra.luogo = lu; else delete rec.extra.luogo;
      rec.extra.contesto = cx || ORDINARIO;
      if (rec.frequenza) {
        var ck = document.getElementById('clDwCasa');
        if (ck && ck.checked) CL.diCasa[rec.id] = true; else delete CL.diCasa[rec.id];
      }
      impara(rec, catOf(rec));
      G.cloudSet(G.recordCol(rec), rec);
      save();
    }, 'Classificazione salvata');
    G.closeDrawer();
  }

  function seedFromHistory() {
    var creati = 0, aggiornati = 0;
    tutteLeVoci().forEach(function (r) {
      var c = catOf(r); if (!c || c === 'Altro') return;
      var f = fornitoreByNome(r.nome);
      if (!f) {
        CL.fornitori.push({ id: G.uid(), nome: String(r.nome).trim(), alias: [], cat: c, met: metOf(r), detraibile: false, multi: false, luogo: (r.extra && r.extra.luogo) || '', n: 1 });
        creati++;
      } else { if (!f.cat) { f.cat = c; aggiornati++; } f.n = (f.n || 0) + 1; }
      r.extra = r.extra || {};
      if (!r.extra.fornitore) r.extra.fornitore = (f || fornitoreByNome(r.nome)).id;
    });
    save(); refreshPanels(); setTimeout(function () { openPanel('#mClForn'); }, 60);
    G.toast('Anagrafica: ' + creati + ' fornitori creati, ' + aggiornati + ' aggiornati');
  }

  function saveFornitoriFromUI() {
    document.querySelectorAll('#mClForn .cl-grid[data-fid]').forEach(function (gr) {
      var f = fornitoreById(gr.dataset.fid); if (!f) return;
      f.nome = gr.querySelector('.cl-fn').value.trim() || f.nome;
      f.cat = gr.querySelector('.cl-fc').value;
      f.met = gr.querySelector('.cl-fm').value;
      f.luogo = gr.querySelector('.cl-fl').value.trim();
    });
    document.querySelectorAll('#mClForn .cl-alias[data-fid]').forEach(function (bx) {
      var f = fornitoreById(bx.dataset.fid); if (!f) return;
      f.multi = bx.querySelector('.cl-fmulti').checked;
      f.detraibile = bx.querySelector('.cl-fdetr').checked;
    });
    save(); refreshPanels(); setTimeout(function () { openPanel('#mClForn'); }, 60);
    G.toast('Anagrafica salvata');
  }

  function applyFornitoreRetro(f) {
    var hits = tutteLeVoci().filter(function (r) {
      var n = norm(r.nome);
      return n === norm(f.nome) || aliasList(f).some(function (a) { return n.indexOf(a) >= 0; });
    });
    if (!hits.length) { G.toast('Nessuna voce corrispondente', 'warn'); return; }
    if (!window.confirm('Applicare «' + f.cat + ' / ' + (f.met || '—') + '» a ' + hits.length + ' voci già presenti?')) return;
    G.mutate(function () {
      hits.forEach(function (r) {
        var old = catOf(r);
        r.extra = r.extra || {};
        if (f.cat && !f.multi) { r.extra.cat = f.cat; delete r.extra.catRev; }
        if (f.met) r.extra.met = f.met;
        if (f.luogo && !r.extra.luogo) r.extra.luogo = f.luogo;
        r.extra.fornitore = f.id;
        if (old && f.cat && old !== f.cat) CL.cambi.unshift({ at: new Date().toISOString(), nome: r.nome, da: old, a: f.cat });
        G.cloudSet(G.recordCol(r), r);
      });
      save();
    }, 'Anagrafica applicata a ' + hits.length + ' voci');
    refreshPanels(); setTimeout(function () { openPanel('#mClForn'); }, 60);
  }

  function exportFornitori() {
    var csv = 'NomeCanonico;Alias;Categoria;Metodo;Detraibile;MultiCategoria;Luogo\n';
    CL.fornitori.forEach(function (f) {
      csv += [f.nome, (f.alias || []).join('|'), f.cat || '', f.met || '', f.detraibile ? 'Sì' : 'No', f.multi ? 'Sì' : 'No', f.luogo || ''].join(';') + '\n';
    });
    G.download('Anagrafica_fornitori_' + G.iso(new Date()) + '.csv', csv);
    G.toast('Anagrafica esportata');
  }

  function importFornitori(input) {
    var file = input.files[0]; if (!file) return;
    var rd = new FileReader();
    rd.onload = function () {
      var txt = String(rd.result);
      if (txt.charCodeAt(0) === 0xFEFF) txt = txt.slice(1);
      var righe = txt.split(/\r?\n/).map(function (r) { return r.trim().replace(/"/g, ''); }).filter(Boolean);
      var hi = righe.findIndex(function (r) { return r.toLowerCase().indexOf('nomecanonico') >= 0; });
      if (hi < 0) { G.toast('Intestazione non trovata: serve NomeCanonico;Alias;…', 'err'); input.value = ''; return; }
      var sep = righe[hi].indexOf(';') >= 0 ? ';' : ',';
      var head = righe[hi].split(sep).map(function (h) { return h.trim().toLowerCase(); });
      function ix(n) { return head.indexOf(n.toLowerCase()); }
      var iN = ix('NomeCanonico'), iA = ix('Alias'), iC = ix('Categoria'), iM = ix('Metodo'),
          iD = ix('Detraibile'), iX = ix('MultiCategoria'), iL = ix('Luogo');
      var nuovi = 0, agg = 0;
      for (var r = hi + 1; r < righe.length; r++) {
        var c = righe[r].split(sep);
        function g(i) { return i >= 0 && i < c.length ? c[i].trim() : ''; }
        var nome = g(iN); if (!nome) continue;
        var f = fornitoreByNome(nome);
        var alias = g(iA) ? g(iA).split('|').map(function (s) { return s.trim(); }).filter(Boolean) : [];
        if (!f) {
          f = { id: G.uid(), nome: nome, alias: alias, cat: g(iC), met: g(iM), detraibile: /^(sì|si|true)$/i.test(g(iD)), multi: /^(sì|si|true)$/i.test(g(iX)), luogo: g(iL), n: 0 };
          CL.fornitori.push(f); nuovi++;
        } else {
          f.alias = Array.from(new Set((f.alias || []).concat(alias)));
          if (g(iC)) f.cat = g(iC);
          if (g(iM)) f.met = g(iM);
          if (g(iL)) f.luogo = g(iL);
          f.multi = /^(sì|si|true)$/i.test(g(iX));
          f.detraibile = /^(sì|si|true)$/i.test(g(iD));
          agg++;
        }
      }
      save(); refreshPanels(); setTimeout(function () { openPanel('#mClForn'); }, 60);
      G.toast('Import: ' + nuovi + ' nuovi, ' + agg + ' aggiornati');
      input.value = '';
    };
    rd.readAsText(file);
  }

  function addEvento() {
    var nome = G.getVal('clEvNome').trim(), tipo = G.getVal('clEvTipo'), da = G.getVal('clEvDa'), a = G.getVal('clEvA');
    if (!nome || !da || !a) { G.toast('Nome e date obbligatori', 'err'); return; }
    if (a < da) { G.toast('La data finale precede quella iniziale', 'err'); return; }
    if (CL.editing) {
      var e = eventoById(CL.editing);
      if (e) {
        var vecchio = e.nome;
        e.nome = nome; e.tipo = tipo; e.da = da; e.a = a;
        if (vecchio !== nome) {
          tutteLeVoci().forEach(function (r) {
            if (contestoOf(r) === vecchio) { r.extra.contesto = nome; G.cloudSet(G.recordCol(r), r); }
          });
        }
      }
      CL.editing = null;
    } else {
      if (eventoByNome(nome)) { G.toast('Esiste già un evento con questo nome', 'err'); return; }
      CL.eventi.push({ id: G.uid(), nome: nome, tipo: tipo, da: da, a: a });
    }
    save(); refreshPanels(); setTimeout(function () { openPanel('#mClCtx'); }, 60);
    G.toast('Evento salvato: ' + nome);
  }

  function assegnaEvento(eid) {
    var e = eventoById(eid); if (!e) return;
    var ini = G.fromIso(e.da), fin = G.fromIso(e.a);
    var colpite = [], escluse = 0;
    G.CONTI.forEach(function (c) {
      G.occurrences(c.id, ini, fin, { ignoreFilters: true }).forEach(function (o) {
        var rec = recOf(o); if (!rec) return;
        if (colpite.indexOf(rec) >= 0) return;
        if (rec.frequenza && CL.diCasa[rec.id]) { escluse++; return; }
        colpite.push(rec);
      });
    });
    if (!colpite.length) { G.toast('Nessuna voce nel periodo (o tutte «di casa»)', 'warn'); return; }
    if (!window.confirm('Assegnare il contesto «' + e.nome + '» a ' + colpite.length + ' voci?' + (escluse ? '\n' + escluse + ' spese «di casa» restano Ordinario.' : ''))) return;
    G.mutate(function () {
      colpite.forEach(function (r) {
        r.extra = r.extra || {};
        r.extra.contesto = e.nome;
        G.cloudSet(G.recordCol(r), r);
      });
    }, 'Contesto «' + e.nome + '» assegnato a ' + colpite.length + ' voci');
    refreshPanels(); setTimeout(function () { openPanel('#mClCtx'); }, 60);
  }

  /* ══════════ AVVIO DEL MODULO ══════════ */
  G.on('lifecycle.init', function () {
    if (CL.initialized) return;
    CL.initialized = true;
    injectStyle();
    load();
    bindOnce();
    G.refresh();
    var n = G.hooks().reduce(function (a, h) { return a + h.n; }, 0);
    G.toast('Modulo classificazione attivo · ' + n + ' agganci su ' + G.hooks().length + ' punti');
  });
  G.on('lifecycle.unlock', function () { setTimeout(attachCloud, 900); });
  G.on('lifecycle.cloudReady', function () { setTimeout(attachCloud, 300); });
  G.on('lifecycle.afterMutate', function () { save(); });

  /* se il nucleo è già partito prima del modulo */
  if (G.S && G.S.spese && !CL.initialized) {
    CL.initialized = true;
    injectStyle(); load(); bindOnce(); G.refresh();
  }
})();
