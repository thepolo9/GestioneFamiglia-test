/* ============================================================================
   GestioneFamiglia — modulo ALLEGATI
   Blocco C1: motore contenitore + dettaglio. Una riga nel registro, il
   dettaglio vive nell'allegato. Carta a totale automatico da CSV, componenti
   di stipendio e bollette, quadratura, anti-duplicato, feed al 730.
   ========================================================================== */
(function () {
  'use strict';

  var G = window.GF;
  if (!G) { if (window.console) console.error('[allegati] nucleo GF assente'); return; }

  var LS_ANAG = 'gf_classifica_v1';
  var AL = { initialized: false, pending: null, soloCont: false, catAnno: new Date().getFullYear() };
  var MODI = [['manuale', 'Manuale'], ['dettaglio', 'Manuale con dettaglio'], ['auto', 'Automatico da estratto']];
  var MESI = G.MESI;

  /* ══════════ LETTURA DATI ══════════ */
  function rec(src) {
    return G.S.spese.find(function (x) { return x.id === src; }) ||
           G.S.movimenti.find(function (x) { return x.id === src; }) || null;
  }
  function modOf(r) { return r && r.extra && r.extra.mod ? r.extra.mod : 'manuale'; }
  function isCont(r) { return modOf(r) !== 'manuale'; }
  function detMap(r) { return r && r.extra && r.extra.det && typeof r.extra.det === 'object' ? r.extra.det : {}; }
  function bucket(r, ym) { var m = detMap(r); return m[ym] || null; }
  function rowsOf(r, ym) { var b = bucket(r, ym); return b && Array.isArray(b.rows) ? b.rows : []; }
  function sumRows(rows) { return (rows || []).reduce(function (a, x) { return a + (Number(x.imp) || 0); }, 0); }
  function totOf(r, ym) { return G.effImporto(r, ym); }
  function quad(r, ym) {
    var rows = rowsOf(r, ym), sum = sumRows(rows), tot = Math.abs(totOf(r, ym));
    return { rows: rows.length, sum: sum, tot: tot, delta: tot - sum, ok: Math.abs(tot - sum) < 0.005 };
  }
  function mesiSpesa(r) {
    if (!r.frequenza) return [];
    return G.expand(r, G.fromIso(r.dataInizio), G.fromIso(r.dataFine)).map(function (o) { return o.ym; });
  }
  function contenitori() { return G.S.spese.filter(isCont).concat(G.S.movimenti.filter(isCont)); }
  function copertura(r) {
    var mesi = mesiSpesa(r), map = detMap(r);
    var coperti = mesi.filter(function (m) { return map[m] && map[m].rows && map[m].rows.length; });
    return { tot: mesi.length, coperti: coperti.length, vuoti: mesi.length - coperti.length };
  }
  function hash(s) {
    var h = 5381, i = s.length;
    while (i) h = (h * 33) ^ s.charCodeAt(--i);
    return (h >>> 0).toString(36);
  }

  /* ══════════ ANAGRAFICA (sola lettura) ══════════ */
  function anagrafica() {
    try { var d = JSON.parse(localStorage.getItem(LS_ANAG)); return d && Array.isArray(d.fornitori) ? d.fornitori : []; }
    catch (e) { return []; }
  }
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
  function riconosci(desc) {
    var n = norm(desc); if (!n) return null;
    var cands = [];
    anagrafica().forEach(function (f) {
      var al = [norm(f.nome)].concat((f.alias || []).map(norm)).filter(Boolean);
      al.forEach(function (a) { cands.push({ f: f, a: a }); });
    });
    cands.sort(function (x, y) { return y.a.length - x.a.length; });
    for (var i = 0; i < cands.length; i++) if (cands[i].a === n) return cands[i].f;
    for (i = 0; i < cands.length; i++) if (n.indexOf(cands[i].a) >= 0) return cands[i].f;
    for (i = 0; i < cands.length; i++) if (cands[i].a.indexOf(n) >= 0 && n.length >= 4) return cands[i].f;
    return null;
  }

  /* ══════════ TOTALI AUTOMATICI ══════════ */
  function syncAuto(r) {
    if (modOf(r) !== 'auto' || !r.frequenza) return;
    if (r.extra.baseOrig == null) r.extra.baseOrig = r.importo;
    r.importo = 0;
    var map = detMap(r);
    var nuovi = {};
    mesiSpesa(r).forEach(function (ym) {
      if (map[ym] && map[ym].rows && map[ym].rows.length) nuovi[ym] = -Math.abs(sumRows(map[ym].rows));
    });
    r.importiMensili = nuovi;
    if (r.extra.fisco) delete r.extra.fisco;
  }
  function setMod(r, mod) {
    r.extra = r.extra || {};
    var old = modOf(r);
    if (mod === old) return;
    if (old === 'auto' && mod !== 'auto') {
      if (r.extra.baseOrig != null) { r.importo = r.extra.baseOrig; delete r.extra.baseOrig; }
    }
    r.extra.mod = mod;
    if (mod === 'manuale') { delete r.extra.det; }
    if (mod !== 'manuale') {
      if (r.extra.fisco) { delete r.extra.fisco; G.toast('Flag 730 rimosso dal contenitore: le detrazioni si leggono dal dettaglio', 'warn'); }
      if (!r.extra.cat || r.extra.cat === 'Contenitore') r.extra.cat = 'Contenitore';
      ensureCatOption();
      if (!r.extra.met) r.extra.met = 'Carta di credito';
    } else {
      if (r.extra.cat === 'Contenitore') delete r.extra.cat;
    }
    if (mod === 'auto') syncAuto(r);
  }
  function ensureCatOption() {
    var f = G.fieldById('cat');
    if (f && f.options && f.options.indexOf('Contenitore') < 0) { f.options.push('Contenitore'); G.savePrefs(); }
  }

  /* ══════════ STILI ══════════ */
  function injectStyle() {
    if (document.getElementById('al-style')) return;
    var s = document.createElement('style');
    s.id = 'al-style';
    s.textContent = [
      '.tag.al-auto{color:var(--cyan);border-style:solid;font-weight:700}',
      '.tag.al-det{color:var(--cyan);border-style:dashed}',
      '.tag.al-delta{color:var(--warn);border-style:solid}',
      '.al-line{font-size:9.5px;display:block;color:var(--faint)}',
      '.al-quad{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin:10px 0}',
      '.al-quad .t{background:var(--surface2);border:1px solid var(--line2);border-radius:10px;padding:8px 10px}',
      '.al-quad .t small{display:block;font-size:9.5px;text-transform:uppercase;letter-spacing:.6px;color:var(--faint);font-weight:600}',
      '.al-quad .t b{font-family:var(--disp);font-size:15px;font-variant-numeric:tabular-nums}',
      '.al-row{display:grid;grid-template-columns:88px 1fr 100px 128px 116px 92px 34px;gap:6px;align-items:center;border:1px solid var(--line);border-radius:9px;padding:6px 8px;margin-bottom:5px;background:var(--surface2);font-size:11.5px}',
      '.al-row input,.al-row select{padding:4px 6px;font-size:11.5px;border-radius:7px}',
      '.al-row.head{background:none;border:0;font-size:9.5px;text-transform:uppercase;letter-spacing:.5px;color:var(--faint);font-weight:600;padding:2px 8px}',
      '.al-row.miss{border-color:rgba(139,92,246,.6);background:rgba(139,92,246,.08)}',
      '.al-cont{border:1px solid var(--line);border-radius:12px;padding:10px 12px;margin-bottom:8px;background:var(--surface2)}',
      '.al-cont .hd{display:flex;gap:8px;align-items:center;flex-wrap:wrap}',
      '.al-cont .hd b{font-family:var(--disp);font-size:14px}',
      '.al-cont .meta{font-size:11px;color:var(--muted);margin-top:4px}',
      '.al-cont .acts{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px}',
      '.al-bar{height:8px;border-radius:5px;background:var(--bg2);border:1px solid var(--line);overflow:hidden;margin-top:6px}',
      '.al-bar i{display:block;height:100%;background:linear-gradient(90deg,var(--cyan),var(--lime))}',
      '.al-warn{border:1px solid rgba(255,176,32,.4);background:rgba(255,176,32,.08);border-radius:10px;padding:8px 10px;font-size:11.5px;color:var(--warn);margin-bottom:8px}',
      '.al-ok{border:1px solid rgba(61,220,132,.4);background:rgba(61,220,132,.08);border-radius:10px;padding:8px 10px;font-size:11.5px;color:var(--ok);margin-bottom:8px}',
      '.al-empty{padding:22px 12px;text-align:center;color:var(--faint);font-size:12px}',
      '.al-months{display:flex;flex-wrap:wrap;gap:5px;margin:8px 0}',
      '.al-months button{font-size:10.5px;font-family:var(--mono);padding:3px 8px;border-radius:999px}',
      '.al-months button.has{border-color:var(--cyan);color:var(--cyan)}',
      '.al-months button.cur{background:rgba(62,195,255,.2);border-color:var(--cyan);font-weight:700}',
      '@media (max-width:820px){.al-row{grid-template-columns:80px 1fr 90px}.al-row .al-c3{grid-column:1/-1}.al-row.head{display:none}.al-quad{grid-template-columns:1fr 1fr}}'
    ].join('\n');
    document.head.appendChild(s);
  }

  /* ══════════ HELPERS UI ══════════ */
  function opts(list, sel, empty) {
    var h = empty != null ? '<option value="">' + G.esc(empty) + '</option>' : '';
    return h + list.map(function (o) {
      var v = Array.isArray(o) ? o[0] : o, l = Array.isArray(o) ? o[1] : o;
      return '<option value="' + G.esc(v) + '"' + (v === sel ? ' selected' : '') + '>' + G.esc(l) + '</option>';
    }).join('');
  }
  function catOpts(sel) { var f = G.fieldById('cat'); return opts((f && f.options) || G.TAX_CAT, sel, '— categoria —'); }
  function metOpts(sel) { var f = G.fieldById('met'); return opts((f && f.options) || G.TAX_MET, sel, '— metodo —'); }
  function personeOpts(sel) {
    var list = [];
    try { var d = JSON.parse(localStorage.getItem('gf_fisco_v1')); if (d && d.persone) list = d.persone.map(function (p) { return [p.id, p.nome]; }); } catch (e) {}
    if (!list.length) list = [['matteo', 'Matteo'], ['marta', 'Marta'], ['camilla', 'Camilla'], ['carlotta', 'Carlotta']];
    return opts(list, sel, '—');
  }
  function ymLabel(ym) { return G.ymLabel(ym); }

  /* ══════════ HOOK RIGHE ══════════ */
  G.on('row.tags', function (o) {
    var r = rec(o.src); if (!r || !isCont(r)) return [];
    var out = [], mod = modOf(r);
    if (mod === 'auto') out.push('<span class="tag al-auto" title="Totale calcolato dall\'estratto allegato">Σ auto</span>');
    else out.push('<span class="tag al-det" title="Totale manuale con dettaglio allegato">📎 det</span>');
    if (o.ym) {
      var q = quad(r, o.ym);
      if (q.rows && !q.ok && mod === 'dettaglio') out.push('<span class="tag al-delta" title="Il dettaglio non quadra con il totale">Δ ' + G.money(q.delta) + '</span>');
    }
    return out;
  });
  G.on('row.extra', function (o) {
    var r = rec(o.src); if (!r || !isCont(r) || !o.ym) return [];
    var q = quad(r, o.ym);
    if (!q.rows) return ['<small class="al-line">📎 dettaglio non ancora caricato</small>'];
    return ['<small class="al-line">📎 ' + G.fmtInt(q.rows) + ' righe · ' + G.money(q.sum) +
      (q.ok ? ' · quadra' : ' · Δ ' + G.money(q.delta)) + '</small>'];
  });
  G.on('chips.items', function () { return AL.soloCont ? [{ k: 'al-cont', label: 'solo contenitori' }] : []; });
  G.on('chips.clear', function (k) { if (k === 'al-cont') AL.soloCont = false; });
  G.on('chips.reset', function () { AL.soloCont = false; });
  G.on('row.filter', function (list) {
    if (!AL.soloCont) return null;
    return list.filter(function (o) { return isCont(rec(o.src)); });
  });
  G.on('analysis.groups', function () { return [['al-mod', 'Modalità importo']]; });
  G.on('analysis.key', function (o, g) {
    if (g !== 'al-mod') return null;
    var m = modOf(rec(o.src));
    return (MODI.find(function (x) { return x[0] === m; }) || ['', m])[1];
  });

  /* ══════════ FEED AL 730 ══════════ */
  G.on('fisco.rows', function (anno) {
    var out = [];
    contenitori().forEach(function (r) {
      var map = detMap(r);
      Object.keys(map).forEach(function (ym) {
        if (ym.slice(0, 4) !== String(anno)) return;
        (map[ym].rows || []).forEach(function (x) {
          if (!/^s/i.test(String(x.detr || ''))) return;
          out.push({
            fonte: 'allegato', key: r.id + '@' + ym + '@' + x.id, data: x.data || (ym + '-15'),
            descrizione: x.desc, importo: Math.abs(Number(x.imp) || 0),
            tipo: guessTipo(x.cat), metodo: x.met || 'Carta di credito',
            intestatario: x.int || '', dichiarante: x.dic || '',
            quota: 100, split: false, basePct: 100,
            documento: x.doc || '', piano: null
          });
        });
      });
    });
    return out;
  });
  function guessTipo(cat) {
    var c = String(cat || '').toLowerCase();
    if (c.indexOf('farmac') >= 0) return 'farmaci';
    if (c.indexOf('salut') >= 0 || c.indexOf('medic') >= 0 || c.indexOf('visit') >= 0) return 'sanitarie';
    if (c.indexOf('veter') >= 0 || c.indexOf('animal') >= 0) return 'veterinarie';
    if (c.indexOf('istruz') >= 0 || c.indexOf('scuol') >= 0 || c.indexOf('libr') >= 0) return 'istruzione';
    if (c.indexOf('sport') >= 0) return 'sport';
    if (c.indexOf('trasport') >= 0) return 'trasporto';
    return 'altro';
  }

  /* ══════════ CSV DEL MODULO ══════════ */
  G.on('csv.columns', function () { return ['ModalitaImporto', 'RigheDettaglio']; });
  G.on('csv.values', function (r) {
    var n = 0, map = detMap(r);
    Object.keys(map).forEach(function (k) { n += (map[k].rows || []).length; });
    return [modOf(r), String(n)];
  });

  /* ══════════ TOOLBAR ══════════ */
  G.on('toolbar.buttons', function () {
    var n = contenitori().length;
    return '<button class="' + (AL.soloCont ? 'on' : '') + '" id="alBtn" title="Voci con dettaglio allegato">📎 <span class="t">Dettaglio</span> <b>' + G.fmtInt(n) + '</b></button>';
  });

  /* ══════════ PANNELLO: ELENCO CONTENITORI ══════════ */
  function panelCont() {
    var list = contenitori();
    var rows = list.map(function (r) {
      var cov = copertura(r), mod = modOf(r);
      var pct = cov.tot ? Math.round(cov.coperti / cov.tot * 100) : 0;
      var map = detMap(r), nrighe = 0;
      Object.keys(map).forEach(function (k) { nrighe += (map[k].rows || []).length; });
      return '<div class="al-cont" data-src="' + G.esc(r.id) + '">' +
        '<div class="hd"><b>' + G.esc(r.nome) + '</b>' +
        '<span class="tag ' + (mod === 'auto' ? 'al-auto' : 'al-det') + '">' + G.esc((MODI.find(function (x) { return x[0] === mod; }) || ['', mod])[1]) + '</span>' +
        '<span style="font-size:11px;color:var(--muted)">' + G.esc(r.banca + '-' + r.conto) + '</span>' +
        '<span style="flex:1"></span>' +
        '<button class="mini al-open">⚙ Gestisci</button></div>' +
        '<div class="meta">' + G.fmtInt(cov.coperti) + '/' + G.fmtInt(cov.tot) + ' mesi coperti · ' +
        G.fmtInt(nrighe) + ' righe di dettaglio' + (cov.vuoti ? ' · <b style="color:var(--warn)">' + G.fmtInt(cov.vuoti) + ' mesi da caricare</b>' : '') + '</div>' +
        '<div class="al-bar"><i style="width:' + pct + '%"></i></div></div>';
    }).join('');
    var candid = G.S.spese.filter(function (r) { return !isCont(r) && r.frequenza; });
    return '<div class="modal" id="mAlCont"><div class="mcard wide">' +
      '<h2>Voci con dettaglio <button class="icon x" data-close title="Chiudi">✕</button></h2>' +
      '<p class="note">Il registro tiene <b>una sola riga</b> per voce. Il dettaglio vive nell\'allegato: con «Automatico» il totale si calcola da solo e resta <b>0 e giallo</b> finché non carichi l\'estratto; con «Manuale con dettaglio» il totale lo inserisci tu e l\'allegato mostra la quadratura.</p>' +
      '<div class="al-bar" style="display:flex;gap:8px;background:none;border:0;height:auto;margin-bottom:10px">' +
      '<button class="mini ' + (AL.soloCont ? 'on' : '') + '" id="alFilter">☰ Mostra solo contenitori</button>' +
      '<button class="mini" id="alCatTot">📊 Totali per categoria reale</button></div>' +
      '<div style="max-height:40vh;overflow-y:auto">' + (rows || '<div class="al-empty">Nessun contenitore: converti una voce qui sotto.</div>') + '</div>' +
      '<div class="an-sub">Converti una voce esistente</div>' +
      '<div class="fgrid"><div class="field"><label>Voce ricorrente</label><select id="alConvSrc">' +
      opts(candid.map(function (r) { return [r.id, r.nome + ' · ' + r.banca + '-' + r.conto]; }), '', '— scegli —') + '</select></div>' +
      '<div class="field"><label>Modalità</label><select id="alConvMod">' + opts(MODI.slice(1), 'auto', '') + '</select></div></div>' +
      '<div class="mfoot" style="justify-content:flex-start"><button class="primary" id="alConv">⚙ Converti</button></div>' +
      '<div class="mfoot"><button class="primary" data-close>Chiudi</button></div>' +
      '</div></div>';
  }

  /* ══════════ PANNELLO: GESTIONE MESE ══════════ */
  function panelMese() {
    var p = AL.pending;
    if (!p) return '<div class="modal" id="mAlMese"><div class="mcard wide"><h2>Dettaglio <button class="icon x" data-close>✕</button></h2><div class="al-empty">Nessuna voce selezionata.</div></div></div>';
    var r = rec(p.src); if (!r) return '';
    var ym = p.ym, mod = modOf(r), b = bucket(r, ym), rows = rowsOf(r, ym);
    var q = quad(r, ym);
    var miss = rows.filter(function (x) { return !x.cat; }).length;
    var mesi = mesiSpesa(r), map = detMap(r);
    var mstrip = mesi.map(function (m) {
      var has = map[m] && map[m].rows && map[m].rows.length;
      return '<button class="al-mese' + (has ? ' has' : '') + (m === ym ? ' cur' : '') + '" data-ym="' + m + '">' + m + '</button>';
    }).join('');
    var rws = rows.map(function (x) {
      return '<div class="al-row' + (x.cat ? '' : ' miss') + '" data-rid="' + G.esc(x.id) + '">' +
        '<input type="date" class="al-rd" value="' + G.esc(x.data) + '">' +
        '<input type="text" class="al-rx" value="' + G.esc(x.desc) + '" placeholder="Descrizione">' +
        '<input type="number" class="al-ri" step="0.01" value="' + x.imp + '">' +
        '<select class="al-rc al-c3">' + catOpts(x.cat) + '</select>' +
        '<select class="al-rm al-c3">' + metOpts(x.met || 'Carta di credito') + '</select>' +
        '<select class="al-rk al-c3">' + opts([['', 'No'], ['Sì', 'Detraibile']], x.detr || '', '') + '</select>' +
        '<button class="icon danger al-rdel">✕</button>' +
        '</div>';
    }).join('');
    return '<div class="modal" id="mAlMese"><div class="mcard wide">' +
      '<h2>' + G.esc(r.nome) + ' · ' + ymLabel(ym) + ' <button class="icon x" data-close title="Chiudi">✕</button></h2>' +
      '<div class="al-months">' + mstrip + '</div>' +
      '<div class="al-quad">' +
      '<div class="t"><small>Totale nel registro</small><b>' + G.money(q.tot) + '</b></div>' +
      '<div class="t"><small>Somma dettaglio</small><b>' + G.money(q.sum) + '</b></div>' +
      '<div class="t"><small>Differenza</small><b class="' + (q.ok ? 'pos' : 'tra') + '">' + G.money(q.delta) + '</b></div>' +
      '<div class="t"><small>Righe</small><b>' + G.fmtInt(q.rows) + '</b></div>' +
      '</div>' +
      (mod === 'auto'
        ? '<p class="al-ok">Modalità automatica: il totale del registro è la somma del dettaglio. Senza dettaglio resta 0 e giallo «da aggiornare». Il metodo «Carta di credito» è ereditato dal contenitore.</p>'
        : (q.ok ? '<p class="al-ok">Il dettaglio quadra con il totale inserito a mano.</p>'
                : '<div class="al-warn">Il dettaglio non quadra: mancano ' + G.money(q.delta) + ' rispetto al totale. Puoi aggiungere le righe mancanti o correggere il totale.</div>')) +
      (miss ? '<div class="al-warn">' + G.fmtInt(miss) + ' righe senza categoria: sono escluse dai totali per categoria e dal 730 finché non le assegni.</div>' : '') +
      (b && b.file ? '<p class="note">File: <b>' + G.esc(b.file) + '</b> · caricato ' + G.dmy(new Date(b.ts)) + ' · impronta ' + G.esc(b.hash || '') + '</p>' : '') +
      '<div class="mfoot" style="justify-content:flex-start">' +
      '<button class="primary" id="alImp">⬇ Carica CSV estratto</button>' +
      '<button id="alAddRow">＋ Riga manuale</button>' +
      '<button id="alAutoCat">✦ Riconosci fornitori</button>' +
      '<button id="alBulkCat">⚙ Categoria a tutte le vuote</button>' +
      (rows.length ? '<button class="danger" id="alDelMese">🗑 Svuota il mese</button>' : '') +
      (mod !== 'auto' && q.rows ? '<button id="alSetTot">Σ Usa somma come totale</button>' : '') +
      '</div><input type="file" id="alFile" accept=".csv,.txt" class="hide">' +
      '<div class="al-row head" style="margin-top:10px"><span>Data</span><span>Descrizione</span><span>Importo</span><span>Categoria</span><span>Metodo</span><span>730</span><span></span></div>' +
      '<div style="max-height:34vh;overflow-y:auto">' + (rws || '<div class="al-empty">Nessuna riga: carica l\'estratto o aggiungine una.</div>') + '</div>' +
      '<div class="an-sub">Impostazioni voce</div>' +
      '<div class="fgrid"><div class="field"><label>Modalità importo</label><select id="alMod">' + opts(MODI, mod, '') + '</select></div>' +
      '<div class="field"><label>&nbsp;</label><button class="mini" id="alBack" style="width:100%">← Elenco contenitori</button></div></div>' +
      '<div class="mfoot"><button class="primary" data-close>Chiudi</button></div>' +
      '</div></div>';
  }

  /* ══════════ PANNELLO: ANTEPRIMA IMPORT ══════════ */
  function panelImp() {
    var im = AL.import;
    if (!im) return '<div class="modal" id="mAlImp"><div class="mcard"><h2>Import <button class="icon x" data-close>✕</button></h2><div class="al-empty">Nessun file in attesa.</div></div></div>';
    var r = rec(im.src);
    var miss = im.rows.filter(function (x) { return !x.cat; }).length;
    var tot = sumRows(im.rows);
    var perMese = {};
    im.rows.forEach(function (x) { var k = String(x.data).slice(0, 7); perMese[k] = (perMese[k] || 0) + 1; });
    var mesi = Object.keys(perMese).sort();
    var dup = im.dup;
    var rws = im.rows.slice(0, 200).map(function (x, i) {
      return '<div class="al-row' + (x.cat ? '' : ' miss') + '" data-i="' + i + '">' +
        '<span style="font-family:var(--mono);font-size:10.5px">' + G.esc(G.dmy(G.fromIso(x.data))) + '</span>' +
        '<span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + G.esc(x.desc) +
        (x.forn ? '<br><small style="color:var(--faint);font-size:9.5px">🏪 ' + G.esc(x.forn) + '</small>' : '') + '</span>' +
        '<span style="text-align:right;font-family:var(--disp);font-weight:700">' + G.money(x.imp) + '</span>' +
        '<select class="al-ic al-c3">' + catOpts(x.cat) + '</select>' +
        '<select class="al-im al-c3">' + metOpts(x.met) + '</select>' +
        '<select class="al-ik al-c3">' + opts([['', 'No'], ['Sì', 'Detraibile']], x.detr || '', '') + '</select>' +
        '<button class="icon danger al-idel">✕</button></div>';
    }).join('');
    return '<div class="modal" id="mAlImp"><div class="mcard wide">' +
      '<h2>Anteprima estratto · ' + G.esc(r ? r.nome : '') + ' <button class="icon x" data-close title="Chiudi">✕</button></h2>' +
      '<p class="note">File <b>' + G.esc(im.file) + '</b> · ' + G.fmtInt(im.rows.length) + ' righe · totale ' + G.money(tot) +
      ' · mesi rilevati: ' + mesi.join(', ') + '</p>' +
      (dup ? '<div class="al-warn">Questo file risulta <b>già caricato</b> per ' + dup + '. Confermando, il dettaglio precedente di quei mesi viene <b>sostituito</b>, non sommato.</div>' : '') +
      (miss ? '<div class="al-warn">' + G.fmtInt(miss) + ' righe senza categoria: la conferma è bloccata finché non le assegni (usa «Riconosci» o la categoria di massa).</div>'
            : '<p class="al-ok">Tutte le righe hanno una categoria: puoi confermare.</p>') +
      '<div class="mfoot" style="justify-content:flex-start">' +
      '<button id="alImpRec">✦ Riconosci fornitori</button>' +
      '<select id="alImpBulk">' + catOpts('') + '</select>' +
      '<button id="alImpBulkGo">⚙ Assegna alle vuote</button>' +
      '<label class="switch"><input type="checkbox" id="alImpFlip"' + (im.flip ? ' checked' : '') + '><span class="track"></span><span class="sl">Inverti segno importi</span></label>' +
      '</div>' +
      '<div class="al-row head" style="margin-top:10px"><span>Data</span><span>Descrizione</span><span>Importo</span><span>Categoria</span><span>Metodo</span><span>730</span><span></span></div>' +
      '<div style="max-height:38vh;overflow-y:auto">' + rws + '</div>' +
      (im.rows.length > 200 ? '<p class="note">Mostrate le prime 200 righe su ' + im.rows.length + ': le altre vengono importate comunque.</p>' : '') +
      '<div class="mfoot"><button data-close>Annulla</button>' +
      '<button class="primary" id="alImpOk"' + (miss ? ' disabled' : '') + '>✓ Conferma import</button></div>' +
      '</div></div>';
  }

  /* ══════════ PANNELLO: TOTALI CATEGORIA REALE ══════════ */
  function panelCat() {
    var anno = AL.catAnno;
    var ini = new Date(anno, 0, 1, 12), fin = new Date(anno, 11, 31, 12);
    var cats = {}, tot = 0, n = 0;
    G.CONTI.forEach(function (c) {
      G.occurrences(c.id, ini, fin, { ignoreFilters: true }).forEach(function (o) {
        if (G.isDestRow(o)) return;
        var r = rec(o.src); if (!r) return;
        if (isCont(r)) return;
        var k = (r.extra && r.extra.cat) || '(senza categoria)';
        cats[k] = (cats[k] || 0) + o.val; tot += o.val; n++;
      });
    });
    contenitori().forEach(function (r) {
      var map = detMap(r);
      Object.keys(map).forEach(function (ym) {
        if (ym.slice(0, 4) !== String(anno)) return;
        (map[ym].rows || []).forEach(function (x) {
          var k = x.cat || '(senza categoria)';
          var v = -Math.abs(Number(x.imp) || 0);
          cats[k] = (cats[k] || 0) + v; tot += v; n++;
        });
      });
    });
    var keys = Object.keys(cats).sort(function (a, b) { return Math.abs(cats[b]) - Math.abs(cats[a]); });
    var max = Math.max.apply(null, [1].concat(keys.map(function (k) { return Math.abs(cats[k]); })));
    var bars = keys.map(function (k, i) {
      var v = cats[k], w = Math.abs(v) / max * 100;
      return '<div class="bar-row"><span class="bl">' + G.esc(k) + '</span>' +
        '<span class="bar-track"><span class="bar-fill" style="width:' + w.toFixed(1) + '%;background:' + G.BAR_HUES[i % G.BAR_HUES.length] + '"></span></span>' +
        '<span class="bv ' + (v < 0 ? 'neg' : 'pos') + '">' + G.money(v) + '</span></div>';
    }).join('');
    var anni = []; for (var y = 2022; y <= 2032; y++) anni.push([String(y), String(y)]);
    return '<div class="modal" id="mAlCat"><div class="mcard wide">' +
      '<h2>Totali per categoria reale <button class="icon x" data-close title="Chiudi">✕</button></h2>' +
      '<p class="note">Qui i contenitori sono <b>sostituiti dal loro dettaglio</b>: la carta non appare come «Spesa alimentare», ma con le categorie vere delle singole spese. Le voci normali restano come sono.</p>' +
      '<div class="an-controls"><span class="lbl">Anno</span><select id="alCatAnno">' + opts(anni, String(anno), '') + '</select>' +
      '<button class="mini" id="alCatExp">⬆ Esporta CSV</button></div>' +
      '<div class="al-quad"><div class="t"><small>Righe conteggiate</small><b>' + G.fmtInt(n) + '</b></div>' +
      '<div class="t"><small>Categorie</small><b>' + G.fmtInt(keys.length) + '</b></div>' +
      '<div class="t"><small>Totale</small><b class="' + (tot < 0 ? 'neg' : 'pos') + '">' + G.money(tot) + '</b></div>' +
      '<div class="t"><small>Anno</small><b>' + anno + '</b></div></div>' +
      '<div class="an-bars">' + (bars || '<div class="al-empty">Nessun dato per l\'anno scelto.</div>') + '</div>' +
      '<div class="mfoot"><button class="primary" data-close>Chiudi</button></div>' +
      '</div></div>';
  }

  G.on('panels.html', function () { return panelCont() + panelMese() + panelImp() + panelCat(); });

  /* ══════════ SEZIONE NEL DETTAGLIO ══════════ */
  G.on('drawer.sections', function (o, src) {
    if (!src || !src.frequenza) return '';
    var mod = modOf(src);
    var ym = o.ym || (G.iso(new Date()).slice(0, 7));
    var q = quad(src, ym);
    return '<div class="hr"></div><div class="field"><label>Dettaglio allegato · ' + ymLabel(ym) + '</label>' +
      '<div class="fgrid"><div class="field"><label>Modalità importo</label><select id="alDwMod">' + opts(MODI, mod, '') + '</select></div>' +
      '<div class="field"><label>&nbsp;</label><button class="mini primary" id="alDwOpen" style="width:100%">📎 Apri dettaglio (' + G.fmtInt(q.rows) + ' righe)</button></div></div>' +
      (isCont(src) ? '<p class="note ' + (q.ok || mod === 'auto' ? 'ok' : 'warn') + '" style="margin-top:8px">Totale ' + G.money(q.tot) + ' · dettaglio ' + G.money(q.sum) + ' · Δ ' + G.money(q.delta) + '</p>' : '<p class="note" style="margin-top:8px">Attiva «con dettaglio» o «automatico» per allegare l\'estratto e vedere le componenti.</p>') +
      '</div>';
  });
  G.on('drawer.mounted', function (o, src) {
    var sel = document.getElementById('alDwMod');
    if (sel && src) {
      sel.addEventListener('change', function () {
        var v = sel.value, s = src;
        G.mutate(function () { setMod(s, v); G.cloudSet(G.recordCol(s), s); }, 'Modalità importo: ' + v);
        G.closeDrawer();
      });
    }
    var b = document.getElementById('alDwOpen');
    if (b && src) {
      b.addEventListener('click', function () {
        AL.pending = { src: src.id, ym: o.ym || G.iso(new Date()).slice(0, 7) };
        G.closeDrawer(); reopen('#mAlMese');
      });
    }
  });

  /* ══════════ PARSER ESTRAETTO ══════════ */
  function pick(head, names) {
    for (var i = 0; i < names.length; i++) {
      var k = head.findIndex(function (h) { return h.toLowerCase() === names[i].toLowerCase(); });
      if (k >= 0) return k;
    }
    for (i = 0; i < names.length; i++) {
      var j = head.findIndex(function (h) { return h.toLowerCase().indexOf(names[i].toLowerCase()) >= 0; });
      if (j >= 0) return j;
    }
    return -1;
  }
  function parseEstratto(txt, flip) {
    if (txt.charCodeAt(0) === 0xFEFF) txt = txt.slice(1);
    var righe = txt.split(/\r?\n/).map(function (r) { return r.trim().replace(/^"|"$/g, ''); }).filter(Boolean);
    var hi = righe.findIndex(function (r) {
      var l = r.toLowerCase();
      return l.indexOf('data') >= 0 && (l.indexOf('descr') >= 0 || l.indexOf('operaz') >= 0 || l.indexOf('causal') >= 0) && l.indexOf('import') >= 0;
    });
    if (hi < 0) return { err: 'Intestazione non trovata: servono colonne Data, Descrizione e Importo.' };
    var sep = righe[hi].indexOf(';') >= 0 ? ';' : (righe[hi].indexOf('\t') >= 0 ? '\t' : ',');
    var head = righe[hi].split(sep).map(function (h) { return h.replace(/"/g, '').trim(); });
    var iD = pick(head, ['Data', 'Data operazione', 'Data contabile', 'Data valuta']);
    var iX = pick(head, ['Descrizione', 'Descrizione operazione', 'Dettagli', 'Causale', 'Descrizione estesa']);
    var iI = pick(head, ['Importo', 'Importo EUR', 'Importo (EUR)', 'Ammontare', 'Importo operazione']);
    var iS = pick(head, ['Segno', 'Dare/Avere', 'Tipo']);
    var iC = pick(head, ['Categoria']);
    var iN = pick(head, ['Intestatario']);
    var iK = pick(head, ['Detraibile', '730']);
    var iDoc = pick(head, ['Documento', 'Riferimento']);
    var iNo = pick(head, ['Nota', 'Note']);
    if (iD < 0 || iI < 0) return { err: 'Colonne Data o Importo mancanti nel file.' };
    function get(c, i) { return i >= 0 && i < c.length ? c[i].replace(/"/g, '').trim() : ''; }
    var out = [], scartate = 0;
    for (var r = hi + 1; r < righe.length; r++) {
      var line = righe[r]; if (line.charAt(0) === '#') continue;
      var c = line.split(sep);
      var d = G.parseData(get(c, iD));
      var imp = G.parseImporto(get(c, iI));
      if (!d || isNaN(imp)) { scartate++; continue; }
      var segno = get(c, iS).toLowerCase();
      if (segno && (segno.indexOf('dare') >= 0 || segno === '-' || segno.indexOf('uscit') >= 0)) imp = -Math.abs(imp);
      if (flip) imp = -imp;
      var desc = get(c, iX) || '(senza descrizione)';
      var f = riconosci(desc);
      var cat = get(c, iC) || (f && !f.multi && f.cat ? f.cat : '');
      out.push({
        id: G.uid(), data: G.iso(d), desc: desc, imp: Math.abs(imp) * (imp < 0 ? 1 : 1),
        cat: cat, met: (f && f.met) || 'Carta di credito',
        int: get(c, iN) || '', detr: /^s/i.test(get(c, iK)) ? 'Sì' : (f && f.detraibile ? 'Sì' : ''),
        doc: get(c, iDoc), nota: get(c, iNo), forn: f ? f.nome : ''
      });
    }
    if (!out.length) return { err: 'Nessuna riga leggibile nel file.' };
    return { rows: out, scartate: scartate };
  }

  /* ══════════ AZIONI ══════════ */
  function reopen(sel) { G.refresh(); setTimeout(function () { G.openM(sel); }, 50); }
  function saveRec(r, msg) {
    G.mutate(function () { if (modOf(r) === 'auto') syncAuto(r); G.cloudSet(G.recordCol(r), r); }, msg);
  }
  function setBucket(r, ym, rows, file, h) {
    r.extra = r.extra || {}; r.extra.det = r.extra.det || {};
    if (!rows.length) delete r.extra.det[ym];
    else r.extra.det[ym] = { rows: rows, file: file || '', hash: h || '', ts: Date.now() };
  }
  function riconosciRows(rows) {
    var n = 0;
    rows.forEach(function (x) {
      var f = riconosci(x.desc);
      if (f) { x.forn = f.nome; if (!x.cat && !f.multi && f.cat) { x.cat = f.cat; n++; } if (!x.met && f.met) x.met = f.met; if (f.detraibile && !x.detr) x.detr = 'Sì'; }
    });
    return n;
  }
  function exportCat() {
    var anno = AL.catAnno, cats = {};
    var ini = new Date(anno, 0, 1, 12), fin = new Date(anno, 11, 31, 12);
    G.CONTI.forEach(function (c) {
      G.occurrences(c.id, ini, fin, { ignoreFilters: true }).forEach(function (o) {
        if (G.isDestRow(o)) return;
        var r = rec(o.src); if (!r || isCont(r)) return;
        var k = (r.extra && r.extra.cat) || '(senza categoria)';
        cats[k] = (cats[k] || 0) + o.val;
      });
    });
    contenitori().forEach(function (r) {
      var map = detMap(r);
      Object.keys(map).forEach(function (ym) {
        if (ym.slice(0, 4) !== String(anno)) return;
        (map[ym].rows || []).forEach(function (x) {
          var k = x.cat || '(senza categoria)';
          cats[k] = (cats[k] || 0) - Math.abs(Number(x.imp) || 0);
        });
      });
    });
    var csv = '\n#Totali per categoria reale ' + anno + '\n#I contenitori sono sostituiti dal dettaglio\n\nCategoria;Totale\n';
    Object.keys(cats).sort().forEach(function (k) { csv += k.replace(/;/g, '|') + ';' + G.csvNum(cats[k]) + '\n'; });
    G.download('Categorie_reali_' + anno + '.csv', csv);
    G.toast('Totali esportati');
  }

  /* ══════════ EVENTI ══════════ */
  function bindOnce() {
    document.addEventListener('click', function (ev) {
      var t = ev.target;
      var cl = t.closest('#mAlCont [data-close],#mAlMese [data-close],#mAlImp [data-close],#mAlCat [data-close]');
      if (cl) { var m = cl.closest('.modal'); if (m) m.classList.remove('open'); return; }

      if (t.closest('#alBtn')) { reopen('#mAlCont'); return; }
      if (t.closest('#alFilter')) { AL.soloCont = !AL.soloCont; G.S.sel.clear(); reopen('#mAlCont'); return; }
      if (t.closest('#alCatTot')) { reopen('#mAlCat'); return; }
      if (t.closest('#alCatExp')) { exportCat(); return; }
      if (t.closest('#alBack')) { reopen('#mAlCont'); return; }

      if (t.closest('#alConv')) {
        var src = G.getVal('alConvSrc'), mod = G.getVal('alConvMod');
        if (!src) { G.toast('Scegli una voce', 'warn'); return; }
        var r = rec(src); if (!r) return;
        saveRec2(r, function () { setMod(r, mod); }, 'Voce convertita: ' + mod);
        AL.pending = { src: src, ym: mesiSpesa(r)[0] || G.iso(new Date()).slice(0, 7) };
        reopen('#mAlMese'); return;
      }
      var op = t.closest('.al-open');
      if (op) {
        var id = op.closest('.al-cont').dataset.src, rr = rec(id);
        if (rr) { var ms = mesiSpesa(rr); AL.pending = { src: id, ym: ms[0] || G.iso(new Date()).slice(0, 7) }; reopen('#mAlMese'); }
        return;
      }
      var mb = t.closest('.al-mese');
      if (mb && AL.pending) { AL.pending.ym = mb.dataset.ym; reopen('#mAlMese'); return; }

      if (t.closest('#alImp')) { var f = document.getElementById('alFile'); if (f) f.click(); return; }
      if (t.closest('#alAddRow') && AL.pending) {
        var r2 = rec(AL.pending.src), ym = AL.pending.ym;
        var rows = rowsOf(r2, ym).slice();
        rows.push({ id: G.uid(), data: ym + '-15', desc: '', imp: 0, cat: '', met: 'Carta di credito', int: '', detr: '', doc: '', nota: '', forn: '' });
        setBucket(r2, ym, rows);
        saveRec(r2, 'Riga aggiunta'); reopen('#mAlMese'); return;
      }
      if (t.closest('#alAutoCat') && AL.pending) {
        var r3 = rec(AL.pending.src), ym3 = AL.pending.ym, rows3 = rowsOf(r3, ym3).slice();
        var n = riconosciRows(rows3);
        setBucket(r3, ym3, rows3);
        saveRec(r3, n + ' categorie riconosciute'); reopen('#mAlMese'); return;
      }
      if (t.closest('#alBulkCat') && AL.pending) {
        var cat = window.prompt('Categoria da assegnare a tutte le righe che non l\'hanno:');
        if (!cat) return;
        var r4 = rec(AL.pending.src), ym4 = AL.pending.ym, rows4 = rowsOf(r4, ym4).slice();
        rows4.forEach(function (x) { if (!x.cat) x.cat = cat.trim(); });
        setBucket(r4, ym4, rows4);
        saveRec(r4, 'Categoria assegnata'); reopen('#mAlMese'); return;
      }
      if (t.closest('#alDelMese') && AL.pending) {
        var r5 = rec(AL.pending.src), ym5 = AL.pending.ym;
        if (!window.confirm('Svuotare il dettaglio di ' + ymLabel(ym5) + '?' + (modOf(r5) === 'auto' ? '\nIl totale tornerà 0 e giallo «da aggiornare».' : ''))) return;
        setBucket(r5, ym5, []);
        saveRec(r5, 'Dettaglio del mese svuotato'); reopen('#mAlMese'); return;
      }
      if (t.closest('#alSetTot') && AL.pending) {
        var r6 = rec(AL.pending.src), ym6 = AL.pending.ym, s = sumRows(rowsOf(r6, ym6));
        G.mutate(function () {
          r6.importiMensili = Object.assign({}, r6.importiMensili);
          r6.importiMensili[ym6] = -Math.abs(s);
          G.cloudSet(G.recordCol(r6), r6);
        }, 'Totale allineato al dettaglio');
        reopen('#mAlMese'); return;
      }
      var rd = t.closest('.al-rdel');
      if (rd && AL.pending) {
        var rid = rd.closest('.al-row').dataset.rid;
        var r7 = rec(AL.pending.src), ym7 = AL.pending.ym;
        setBucket(r7, ym7, rowsOf(r7, ym7).filter(function (x) { return x.id !== rid; }));
        saveRec(r7, 'Riga eliminata'); reopen('#mAlMese'); return;
      }

      if (t.closest('#alImpRec') && AL.import) {
        var n2 = riconosciRows(AL.import.rows);
        reopen('#mAlImp'); G.toast(n2 + ' categorie riconosciute dall\'anagrafica'); return;
      }
      if (t.closest('#alImpBulkGo') && AL.import) {
        var c2 = G.getVal('alImpBulk');
        if (!c2) { G.toast('Scegli una categoria', 'warn'); return; }
        AL.import.rows.forEach(function (x) { if (!x.cat) x.cat = c2; });
        reopen('#mAlImp'); return;
      }
      var idel = t.closest('.al-idel');
      if (idel && AL.import) {
        AL.import.rows.splice(+idel.closest('.al-row').dataset.i, 1);
        reopen('#mAlImp'); return;
      }
      if (t.closest('#alImpOk') && AL.import) { confirmImport(); return; }
    });

    document.addEventListener('change', function (ev) {
      var t = ev.target;
      if (t.id === 'alFile') { readFile(t); return; }
      if (t.id === 'alCatAnno') { AL.catAnno = parseInt(t.value, 10); reopen('#mAlCat'); return; }
      if (t.id === 'alMod' && AL.pending) {
        var r = rec(AL.pending.src), v = t.value;
        saveRec2(r, function () { setMod(r, v); }, 'Modalità: ' + v);
        reopen('#mAlMese'); return;
      }
      if (t.id === 'alImpFlip' && AL.import) {
        AL.import.flip = t.checked;
        AL.import.rows.forEach(function (x) { x.imp = -x.imp; });
        reopen('#mAlImp'); return;
      }
      var row = t.closest('#mAlMese .al-row[data-rid]');
      if (row && AL.pending) {
        var r2 = rec(AL.pending.src), ym = AL.pending.ym;
        var rows = rowsOf(r2, ym).slice();
        var x = rows.find(function (z) { return z.id === row.dataset.rid; });
        if (x) {
          x.data = row.querySelector('.al-rd').value || x.data;
          x.desc = row.querySelector('.al-rx').value;
          x.imp = parseFloat(row.querySelector('.al-ri').value) || 0;
          x.cat = row.querySelector('.al-rc').value;
          x.met = row.querySelector('.al-rm').value;
          x.detr = row.querySelector('.al-rk').value;
          setBucket(r2, ym, rows);
          saveRec(r2, 'Dettaglio aggiornato'); reopen('#mAlMese');
        }
        return;
      }
      var irow = t.closest('#mAlImp .al-row[data-i]');
      if (irow && AL.import) {
        var ix = +irow.dataset.i, xx = AL.import.rows[ix];
        if (xx) {
          if (t.classList.contains('al-ic')) xx.cat = t.value;
          if (t.classList.contains('al-im')) xx.met = t.value;
          if (t.classList.contains('al-ik')) xx.detr = t.value;
          reopen('#mAlImp');
        }
        return;
      }
    });
  }
  function saveRec2(r, fn, msg) {
    G.mutate(function () { fn(); if (modOf(r) === 'auto') syncAuto(r); G.cloudSet(G.recordCol(r), r); }, msg);
  }
  function readFile(input) {
    var file = input.files[0]; if (!file || !AL.pending) return;
    var rd = new FileReader();
    rd.onload = function () {
      var txt = String(rd.result);
      var res = parseEstratto(txt, false);
      if (res.err) { G.toast(res.err, 'err'); input.value = ''; return; }
      var h = hash(txt);
      var r = rec(AL.pending.src), map = detMap(r), dup = [];
      Object.keys(map).forEach(function (k) { if (map[k].hash === h) dup.push(ymLabel(k)); });
      AL.import = { src: AL.pending.src, file: file.name, hash: h, rows: res.rows, flip: false, dup: dup.join(', ') };
      riconosciRows(AL.import.rows);
      if (res.scartate) G.toast(res.scartate + ' righe scartate perché illeggibili', 'warn');
      reopen('#mAlImp');
      input.value = '';
    };
    rd.readAsText(file);
  }
  function confirmImport() {
    var im = AL.import, r = rec(im.src);
    if (!r) return;
    if (im.rows.some(function (x) { return !x.cat; })) { G.toast('Assegna la categoria a tutte le righe', 'err'); return; }
    var perMese = {};
    im.rows.forEach(function (x) {
      var k = String(x.data).slice(0, 7);
      (perMese[k] = perMese[k] || []).push(x);
    });
    var mesi = Object.keys(perMese).sort();
    G.mutate(function () {
      mesi.forEach(function (k) { setBucket(r, k, perMese[k], im.file, im.hash); });
      if (modOf(r) === 'auto') syncAuto(r);
      G.cloudSet(G.recordCol(r), r);
    }, 'Estratto importato: ' + im.rows.length + ' righe su ' + mesi.length + ' mesi');
    AL.pending = { src: im.src, ym: mesi[0] };
    AL.import = null;
    G.closeM('#mAlImp');
    reopen('#mAlMese');
  }

  /* ══════════ AVVIO ══════════ */
  G.on('lifecycle.init', function () {
    if (AL.initialized) return;
    AL.initialized = true;
    injectStyle(); ensureCatOption(); bindOnce(); G.refresh();
    G.toast('Modulo dettaglio attivo · ' + contenitori().length + ' contenitori');
  });
  if (G.S && G.S.spese && !AL.initialized) {
    AL.initialized = true; injectStyle(); ensureCatOption(); bindOnce(); G.refresh();
  }
})();
