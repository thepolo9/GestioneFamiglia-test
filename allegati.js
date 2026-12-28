 /* ============================================================================
   GestioneFamiglia — modulo ALLEGATI (v6)
   Nessuna scrittura automatica sui dati: solo ripristino di cio che una
   sincronizzazione ha perso, cercato nell'archivio del modulo e nei backup.
   Il template delle componenti si salva a ogni salvataggio del dettaglio e
   viene riproposto nei mesi nuovi. Importi con segno, storni, Metodo dal file.
   ========================================================================== */
(function () {
  'use strict';
  var G = window.GF;
  if (!G) { if (window.console) console.error('[allegati] nucleo GF assente'); return; }

  var LS_BKP = 'gf_allegati_bkp_v1';
  var LS_ANAG = 'gf_classifica_v1';
  var MODI = [['manuale', 'Manuale'], ['dettaglio', 'Manuale con dettaglio'], ['auto', 'Automatico da estratto']];
  var AL = {
    ready: false, busy: false, src: '', ym: '', draft: null, imp: null,
    soloCont: false, catAnno: new Date().getFullYear(), z: 120, bkp: {}, lastRec: []
  };

  /* ---------- contenitore pannelli ---------- */
  function host() {
    var h = document.getElementById('alHost');
    if (!h) { h = document.createElement('div'); h.id = 'alHost'; document.body.appendChild(h); }
    return h;
  }
  function show(id, builder) {
    var h = host(), slot = document.getElementById('alslot_' + id);
    if (!slot) { slot = document.createElement('div'); slot.id = 'alslot_' + id; h.appendChild(slot); }
    var html = '';
    try { html = builder(); }
    catch (e) {
      if (window.console) console.error('[allegati] pannello ' + id, e);
      html = '<div class="modal" id="' + id + '"><div class="mcard"><h2>Errore pannello <button class="icon x" data-close>x</button></h2>' +
        '<p class="note warn">' + G.esc(e && e.message ? e.message : String(e)) + '</p></div></div>';
    }
    slot.innerHTML = html;
    if (id === 'mAlCont') AL.missCache = null;
    var m = slot.querySelector('.modal');
    if (!m) return false;
    m.classList.add('open');
    m.style.zIndex = String(++AL.z);
    m.addEventListener('click', function (e) { if (e.target === m) m.classList.remove('open'); });
    var f = m.querySelector('input:not([type=file]),select,button');
    if (f) setTimeout(function () { try { f.focus(); } catch (e) {} }, 50);
    return true;
  }
  function hide(id) {
    var s = document.getElementById('alslot_' + id);
    if (s) { var m = s.querySelector('.modal'); if (m) m.classList.remove('open'); }
  }

  /* ---------- lettura dati ---------- */
  function rec(src) {
    return G.S.spese.find(function (x) { return x.id === src; }) ||
           G.S.movimenti.find(function (x) { return x.id === src; }) || null;
  }
  function tutte() { return G.S.spese.concat(G.S.movimenti); }
  function modOf(r) { return r && r.extra && r.extra.mod ? r.extra.mod : 'manuale'; }
  function isCont(r) { return modOf(r) !== 'manuale'; }
  function detMap(r) { return r && r.extra && r.extra.det && typeof r.extra.det === 'object' ? r.extra.det : {}; }
  function bucket(r, ym) { return detMap(r)[ym] || null; }
  function rowsOf(r, ym) { var b = bucket(r, ym); return b && Array.isArray(b.rows) ? b.rows : []; }
  function sumRows(rows) { return (rows || []).reduce(function (a, x) { return a + (Number(x.imp) || 0); }, 0); }
  function storni(rows) { return (rows || []).filter(function (x) { return (Number(x.imp) || 0) < 0; }); }
  function quad(r, ym) {
    var rows = rowsOf(r, ym), sum = sumRows(rows), tot = Math.abs(G.effImporto(r, ym));
    return { rows: rows.length, sum: sum, tot: tot, delta: tot - sum, ok: Math.abs(tot - sum) < 0.005, storni: storni(rows).length };
  }
  function mesiSpesa(r) {
    if (!r || !r.frequenza) return [];
    try { return G.expand(r, G.fromIso(r.dataInizio), G.fromIso(r.dataFine)).map(function (o) { return o.ym; }); }
    catch (e) { return []; }
  }
  function contenitori() { return tutte().filter(isCont); }
  function copertura(r) {
    var ms = mesiSpesa(r), map = detMap(r);
    var c = ms.filter(function (m) { return map[m] && map[m].rows && map[m].rows.length; });
    return { tot: ms.length, coperti: c.length, vuoti: ms.length - c.length };
  }
  function completo(r, ym) { var b = bucket(r, ym); return !!(b && b.completo); }
  function tplOf(r) { return r && r.extra && Array.isArray(r.extra.tpl) ? r.extra.tpl : []; }
  function ymCorrente(r) { return r && r.data ? String(r.data).slice(0, 7) : G.iso(new Date()).slice(0, 7); }
  function segnoVoce(r) { return r && r.tipo === 'entrata' ? 1 : -1; }
  function hash(s) { var h = 5381, i = s.length; while (i) h = (h * 33) ^ s.charCodeAt(--i); return (h >>> 0).toString(36); }

  /* ---------- archivio di sicurezza ---------- */
  function bkpLoad() {
    try { var d = JSON.parse(localStorage.getItem(LS_BKP)); AL.bkp = d && typeof d === 'object' ? d : {}; }
    catch (e) { AL.bkp = {}; }
  }
  function bkpStore() {
    try { localStorage.setItem(LS_BKP, JSON.stringify(AL.bkp)); } catch (e) {}
  }
  function bkpSave(r) {
    if (!r || !isCont(r)) return;
    var pack = { mod: modOf(r), det: detMap(r), tpl: tplOf(r), baseOrig: r.extra.baseOrig, ts: Date.now() };
    var old = AL.bkp[r.id];
    var sig = JSON.stringify([pack.mod, pack.det, pack.tpl]);
    if (old && JSON.stringify([old.mod, old.det, old.tpl]) === sig) return;
    AL.bkp[r.id] = pack;
    bkpStore();
  }
  function cercaDettagli(id) {
    var b = AL.bkp[id];
    if (b && ((b.det && Object.keys(b.det).length) || (b.tpl && b.tpl.length))) {
      return { pack: b, fonte: 'archivio del modulo', ts: b.ts };
    }
    var bks = G.backups || [];
    for (var i = 0; i < bks.length; i++) {
      var arr = (bks[i].spese || []).concat(bks[i].movimenti || []);
      var hit = arr.find(function (x) {
        return x.id === id && x.extra && ((x.extra.det && Object.keys(x.extra.det).length) || (x.extra.tpl && x.extra.tpl.length));
      });
      if (hit) {
        return {
          pack: { mod: hit.extra.mod || 'dettaglio', det: hit.extra.det || {}, tpl: hit.extra.tpl || [], baseOrig: hit.extra.baseOrig, ts: new Date(bks[i].at).getTime() },
          fonte: 'backup del ' + G.dmy(new Date(bks[i].at)), ts: new Date(bks[i].at).getTime()
        };
      }
    }
    return null;
  }
  function recuperabili() {
    var out = [];
    tutte().forEach(function (r) {
      var haDet = Object.keys(detMap(r)).length > 0;
      var haTpl = tplOf(r).length > 0;
      if (haDet || haTpl) return;
      var f = cercaDettagli(r.id);
      if (f) out.push({ id: r.id, nome: r.nome, pack: f.pack, fonte: f.fonte, ts: f.ts });
    });
    return out;
  }
  function proteggi(notify) {
    if (AL.busy) return 0;
    contenitori().forEach(bkpSave);
    var miss = recuperabili();
    if (!miss.length) return 0;
    AL.busy = true;
    AL.lastRec = miss.slice();
    G.mutate(function () {
      miss.forEach(function (m) {
        var r = rec(m.id); if (!r) return;
        r.extra = r.extra || {};
        r.extra.mod = m.pack.mod || 'dettaglio';
        if (m.pack.det && Object.keys(m.pack.det).length) r.extra.det = JSON.parse(JSON.stringify(m.pack.det));
        if (m.pack.tpl && m.pack.tpl.length) r.extra.tpl = JSON.parse(JSON.stringify(m.pack.tpl));
        if (m.pack.baseOrig != null) r.extra.baseOrig = m.pack.baseOrig;
        if (modOf(r) === 'auto') syncAuto(r);
        G.cloudSet(G.recordCol(r), r);
        AL.bkp[r.id] = m.pack;
      });
      bkpStore();
    }, 'Ripristinati dettagli e componenti di ' + miss.length + ' voci');
    AL.busy = false;
    if (notify) G.toast('Recuperati ' + miss.length + ' dettagli persi');
    return miss.length;
  }

  /* ---------- anagrafica ---------- */
  function anagrafica() {
    try { var d = JSON.parse(localStorage.getItem(LS_ANAG)); return d && Array.isArray(d.fornitori) ? d.fornitori : []; }
    catch (e) { return []; }
  }
  function norm(s) {
    var t = String(s == null ? '' : s).toUpperCase();
    t = t.replace(/[ÀÁÂÄ]/g, 'A').replace(/[ÈÉÊË]/g, 'E').replace(/[ÌÍÎÏ]/g, 'I').replace(/[ÒÓÔÖ]/g, 'O').replace(/[ÙÚÛÜ]/g, 'U');
    t = t.replace(/[^A-Z0-9 ]/g, ' ').replace(/\b(SRL|SPA|SNC|SAS|SCARL|SRLS|SSD|ETS|APS)\b/g, ' ');
    t = t.replace(/\b(VIA|VLE|VIALE|PIAZZA|PZA|CORSO|STRADA|LOC|LOCALITA|FRAZ|FRAZIONE)\b[\s\S]*$/, ' ');
    t = t.replace(/\b(IT|ITA|ITALIA|EU|EUR)\b/g, ' ').replace(/\bN\s?\d+\b/g, ' ').replace(/\bPV\s?\d+\b/g, ' ').replace(/\d{2,}/g, ' ');
    return t.replace(/\s+/g, ' ').trim();
  }
  function riconosci(desc) {
    var n = norm(desc); if (!n) return null;
    var c = [];
    anagrafica().forEach(function (f) {
      [norm(f.nome)].concat((f.alias || []).map(norm)).filter(Boolean).forEach(function (a) { c.push({ f: f, a: a }); });
    });
    c.sort(function (x, y) { return y.a.length - x.a.length; });
    var i;
    for (i = 0; i < c.length; i++) if (c[i].a === n) return c[i].f;
    for (i = 0; i < c.length; i++) if (n.indexOf(c[i].a) >= 0) return c[i].f;
    for (i = 0; i < c.length; i++) if (c[i].a.indexOf(n) >= 0 && n.length >= 4) return c[i].f;
    return null;
  }

  /* ---------- importi con segno ---------- */
  function impSegno(raw) {
    var t = String(raw == null ? '' : raw).trim().replace(/[€\s"]/g, '');
    if (!t) return NaN;
    var neg = false;
    if (/^\(.*\)$/.test(t)) { neg = true; t = t.slice(1, -1); }
    if (/-$/.test(t)) { neg = true; t = t.slice(0, -1); }
    if (/^\+/.test(t)) t = t.slice(1);
    if (/^-/.test(t)) { neg = true; t = t.slice(1); }
    var v = G.parseImporto(t);
    if (isNaN(v)) return NaN;
    v = Math.abs(v);
    return neg ? -v : v;
  }

  /* ---------- modalita ---------- */
  function ensureCat() {
    var f = G.fieldById('cat');
    if (f && f.options && f.options.indexOf('Contenitore') < 0) { f.options.push('Contenitore'); G.savePrefs(); }
  }
  function syncAuto(r) {
    if (modOf(r) !== 'auto' || !r.frequenza) return;
    if (r.extra.baseOrig == null) r.extra.baseOrig = r.importo;
    r.importo = 0;
    var map = detMap(r), nuovi = {}, s = segnoVoce(r);
    mesiSpesa(r).forEach(function (ym) {
      var b = map[ym];
      if (b && b.rows && b.rows.length && b.completo) nuovi[ym] = s * Math.abs(sumRows(b.rows));
    });
    r.importiMensili = nuovi;
  }
  function setMod(r, mod) {
    r.extra = r.extra || {};
    var old = modOf(r);
    if (mod === old) return;
    if (old === 'auto' && mod !== 'auto' && r.extra.baseOrig != null) { r.importo = r.extra.baseOrig; delete r.extra.baseOrig; }
    r.extra.mod = mod;
    if (mod === 'manuale') {
      delete r.extra.det; delete r.extra.tpl;
      if (r.extra.cat === 'Contenitore') delete r.extra.cat;
    } else {
      ensureCat();
      if (!r.extra.cat || r.extra.cat === 'Contenitore') r.extra.cat = 'Contenitore';
      if (!r.extra.met) r.extra.met = r.tipo === 'trasferimento' ? 'Bonifico' : 'Carta di credito';
    }
    if (mod === 'auto') syncAuto(r);
  }

  /* ---------- apertura e salvataggio ---------- */
  function apriMese(src, ym) {
    var r = rec(src);
    if (!r) { G.toast('Voce non trovata', 'err'); return; }
    AL.src = src;
    AL.ym = ym || mesiSpesa(r)[0] || ymCorrente(r);
    var b = bucket(r, AL.ym);
    var rows = JSON.parse(JSON.stringify(rowsOf(r, AL.ym)));
    var daTpl = false;
    if (!rows.length) {
      var tpl = tplOf(r);
      if (tpl.length) {
        rows = tpl.map(function (t) {
          return { id: G.uid(), data: AL.ym + '-15', desc: t.desc, imp: 0, nota: '', cat: t.cat, met: t.met, int: t.int || '', detr: t.detr || '', doc: '', forn: '' };
        });
        daTpl = true;
      }
    }
    AL.draft = { rows: rows, completo: completo(r, AL.ym), file: (b && b.file) || '', hash: (b && b.hash) || '', daTpl: daTpl };
    show('mAlMese', panelMese);
  }
  function riapri() { show('mAlMese', panelMese); }
  function commitDraft(msg) {
    var r = rec(AL.src);
    if (!r || !AL.draft) return false;
    var d = AL.draft, ym = AL.ym;
    var tpl = d.rows.filter(function (x) { return String(x.desc || '').trim(); })
      .map(function (x) { return { desc: x.desc, cat: x.cat, met: x.met, detr: x.detr, int: x.int || '' }; });
    G.mutate(function () {
      r.extra = r.extra || {};
      r.extra.det = r.extra.det || {};
      var haImporti = d.rows.some(function (x) { return (Number(x.imp) || 0) !== 0; });
      if (!d.rows.length || !haImporti) delete r.extra.det[ym];
      else r.extra.det[ym] = { rows: d.rows, completo: d.completo, file: d.file, hash: d.hash, ts: Date.now() };
      if (tpl.length) r.extra.tpl = tpl;
      if (modOf(r) === 'auto') syncAuto(r);
      G.cloudSet(G.recordCol(r), r);
      bkpSave(r);
    }, msg || 'Dettaglio salvato');
    var b2 = bucket(r, ym);
    AL.draft = { rows: JSON.parse(JSON.stringify(rowsOf(r, ym))), completo: completo(r, ym), file: (b2 && b2.file) || '', hash: (b2 && b2.hash) || '', daTpl: false };
    if (!AL.draft.rows.length && tpl.length) {
      AL.draft.rows = tpl.map(function (t) {
        return { id: G.uid(), data: ym + '-15', desc: t.desc, imp: 0, nota: '', cat: t.cat, met: t.met, int: t.int || '', detr: t.detr || '', doc: '', forn: '' };
      });
      AL.draft.daTpl = true;
    }
    return true;
  }
  function raccogli() {
    if (!AL.draft) return;
    document.querySelectorAll('#mAlMese .al-row[data-i]').forEach(function (row) {
      var x = AL.draft.rows[+row.dataset.i]; if (!x) return;
      x.data = row.querySelector('.al-rd').value || x.data;
      x.desc = row.querySelector('.al-rx').value;
      var v = impSegno(row.querySelector('.al-ri').value);
      x.imp = isNaN(v) ? 0 : v;
      x.nota = row.querySelector('.al-rn').value;
      x.cat = row.querySelector('.al-rc').value;
      x.met = row.querySelector('.al-rm').value;
      x.detr = row.querySelector('.al-rk').value;
    });
    var ck = document.getElementById('alCompleto');
    if (ck) AL.draft.completo = ck.checked;
  }
  function aggiornaQuad() {
    if (!AL.draft) return;
    var r = rec(AL.src); if (!r) return;
    var sum = sumRows(AL.draft.rows), tot = Math.abs(G.effImporto(r, AL.ym)), delta = tot - sum;
    G.setText('alQSum', G.money(sum));
    G.setText('alQN', G.fmtInt(AL.draft.rows.length));
    var d = document.getElementById('alQDelta');
    if (d) { d.textContent = G.money(delta); d.className = Math.abs(delta) < 0.005 ? 'pos' : 'tra'; }
    var s = document.getElementById('alQStorni');
    if (s) s.textContent = G.fmtInt(storni(AL.draft.rows).length);
  }

  /* ---------- stili ---------- */
  function injectStyle() {
    if (document.getElementById('al-style')) return;
    var s = document.createElement('style');
    s.id = 'al-style';
    s.textContent = [
      'body.locked #alHost{visibility:hidden!important;pointer-events:none!important}',
      '#alHost .modal{position:fixed;inset:0;display:none;place-items:center;background:var(--scrim);-webkit-backdrop-filter:blur(6px);backdrop-filter:blur(6px);padding:16px}',
      '#alHost .modal.open{display:grid}',
      '@media (max-width:600px){#alHost .modal{padding:0;align-items:flex-end}}',
      '.tag.al-auto{color:var(--cyan);border-style:solid;font-weight:700}',
      '.tag.al-det{color:var(--cyan);border-style:dashed}',
      '.tag.al-delta{color:var(--warn);border-style:solid}',
      '.tag.al-part{color:var(--warn);border-style:dashed}',
      '.tag.al-tpl{color:var(--lime);border-style:solid}',
      '.al-line{font-size:9.5px;display:block;color:var(--faint)}',
      '.al-quad{display:grid;grid-template-columns:repeat(5,1fr);gap:8px;margin:10px 0}',
      '.al-quad.four{grid-template-columns:repeat(4,1fr)}',
      '.al-quad .t{background:var(--surface2);border:1px solid var(--line2);border-radius:10px;padding:8px 10px}',
      '.al-quad .t small{display:block;font-size:9.5px;text-transform:uppercase;letter-spacing:.6px;color:var(--faint);font-weight:600}',
      '.al-quad .t b{font-family:var(--disp);font-size:15px;font-variant-numeric:tabular-nums}',
      '.al-row{display:grid;grid-template-columns:96px 1fr 96px 1fr 128px 122px 84px 34px;gap:6px;align-items:center;border:1px solid var(--line);border-radius:9px;padding:6px 8px;margin-bottom:5px;background:var(--surface2);font-size:11.5px}',
      '.al-row input,.al-row select{padding:4px 6px;font-size:11.5px;border-radius:7px;min-width:0}',
      '.al-row.head{background:none;border:0;font-size:9.5px;text-transform:uppercase;letter-spacing:.5px;color:var(--faint);font-weight:600;padding:2px 8px}',
      '.al-row.miss{border-color:rgba(139,92,246,.6);background:rgba(139,92,246,.08)}',
      '.al-row.storno{border-color:rgba(61,220,132,.5);background:rgba(61,220,132,.07)}',
      '.al-cont{border:1px solid var(--line);border-radius:12px;padding:10px 12px;margin-bottom:8px;background:var(--surface2)}',
      '.al-cont.rec{border-color:rgba(255,176,32,.55);background:rgba(255,176,32,.08)}',
      '.al-cont .hd{display:flex;gap:8px;align-items:center;flex-wrap:wrap}',
      '.al-cont .hd b{font-family:var(--disp);font-size:14px}',
      '.al-cont .meta{font-size:11px;color:var(--muted);margin-top:4px}',
      '.al-bar{height:8px;border-radius:5px;background:var(--bg2);border:1px solid var(--line);overflow:hidden;margin-top:6px}',
      '.al-bar i{display:block;height:100%;background:linear-gradient(90deg,var(--cyan),var(--lime))}',
      '.al-warn{border:1px solid rgba(255,176,32,.4);background:rgba(255,176,32,.08);border-radius:10px;padding:8px 10px;font-size:11.5px;color:var(--warn);margin-bottom:8px}',
      '.al-ok{border:1px solid rgba(61,220,132,.4);background:rgba(61,220,132,.08);border-radius:10px;padding:8px 10px;font-size:11.5px;color:var(--ok);margin-bottom:8px}',
      '.al-empty{padding:22px 12px;text-align:center;color:var(--faint);font-size:12px}',
      '.al-months{display:flex;flex-wrap:wrap;gap:5px;margin:8px 0}',
      '.al-months button{font-size:10.5px;font-family:var(--mono);padding:3px 8px;border-radius:999px}',
      '.al-months button.has{border-color:var(--cyan);color:var(--cyan)}',
      '.al-months button.cur{background:rgba(62,195,255,.2);border-color:var(--cyan);font-weight:700}',
      '.al-sw{display:flex;align-items:center;justify-content:space-between;gap:10px;width:100%}',
      '.al-tpl{display:flex;flex-wrap:wrap;gap:5px;margin:6px 0}',
      '.al-tpl span{font-size:10.5px;padding:2px 8px;border-radius:999px;background:rgba(163,230,53,.12);border:1px solid rgba(163,230,53,.4);color:var(--lime)}',
      '@media (max-width:900px){.al-row{grid-template-columns:88px 1fr 90px}.al-row .al-c3{grid-column:1/-1}.al-row.head{display:none}.al-quad,.al-quad.four{grid-template-columns:1fr 1fr}}'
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
  function catOpts(sel) { var f = G.fieldById('cat'); return opts((f && f.options) || G.TAX_CAT, sel, '— categoria —'); }
  function metOpts(sel) { var f = G.fieldById('met'); return opts((f && f.options) || G.TAX_MET, sel, '— metodo —'); }

  /* ---------- hook ---------- */
  G.on('row.tags', function (o) {
    var r = rec(o.src); if (!r) return [];
    var out = [];
    if (isCont(r)) {
      var mod = modOf(r);
      out.push(mod === 'auto'
        ? '<span class="tag al-auto" title="Totale calcolato dal dettaglio allegato">Σ auto</span>'
        : '<span class="tag al-det" title="Totale manuale con dettaglio">det</span>');
      if (o.ym) {
        var q = quad(r, o.ym);
        if (q.rows && !completo(r, o.ym)) out.push('<span class="tag al-part" title="Dettaglio non marcato completo">parz</span>');
        if (q.rows && !q.ok && mod === 'dettaglio') out.push('<span class="tag al-delta" title="Il dettaglio non quadra">Δ ' + G.money(q.delta) + '</span>');
      }
      if (tplOf(r).length) out.push('<span class="tag al-tpl" title="Componenti memorizzate: si ripropongono nei mesi nuovi">tpl</span>');
    }
    return out;
  });
  G.on('row.extra', function (o) {
    var r = rec(o.src); if (!r || !isCont(r) || !o.ym) return [];
    var q = quad(r, o.ym);
    if (!q.rows) return ['<small class="al-line">dettaglio non caricato' + (tplOf(r).length ? ' · componenti pronte' : '') + '</small>'];
    return ['<small class="al-line">' + G.fmtInt(q.rows) + ' righe · ' + G.money(q.sum) +
      (q.ok ? ' · quadra' : ' · Δ ' + G.money(q.delta)) +
      (completo(r, o.ym) ? ' · completo' : ' · parziale') +
      (q.storni ? ' · ' + q.storni + ' storni' : '') + '</small>'];
  });
  G.on('chips.items', function () { return AL.soloCont ? [{ k: 'al-cont', label: 'solo contenitori' }] : []; });
  G.on('chips.clear', function (k) { if (k === 'al-cont') AL.soloCont = false; });
  G.on('chips.reset', function () { AL.soloCont = false; });
  G.on('row.filter', function (list) {
    if (!AL.soloCont) return null;
    return list.filter(function (o) { return isCont(rec(o.src)); });
  });
  G.on('analysis.groups', function () { return [['al-mod', 'Modalita importo']]; });
  G.on('analysis.key', function (o, g) {
    if (g !== 'al-mod') return null;
    var m = modOf(rec(o.src));
    return (MODI.find(function (x) { return x[0] === m; }) || ['', m])[1];
  });
  G.on('fisco.rows', function (anno) {
    var out = [];
    contenitori().forEach(function (r) {
      var map = detMap(r);
      Object.keys(map).forEach(function (ym) {
        if (ym.slice(0, 4) !== String(anno)) return;
        (map[ym].rows || []).forEach(function (x) {
          if (!/^s/i.test(String(x.detr || ''))) return;
          var v = Number(x.imp) || 0;
          out.push({
            fonte: 'allegato', key: r.id + '@' + ym + '@' + x.id, data: x.data || (ym + '-15'),
            descrizione: (v < 0 ? 'Storno · ' : '') + x.desc, importo: v, tipo: guessTipo(x.cat),
            metodo: x.met || 'Carta di credito', intestatario: x.int || '', dichiarante: x.dic || '',
            quota: 100, split: false, basePct: 100, documento: x.doc || '', piano: null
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
  G.on('csv.columns', function () { return ['ModalitaImporto', 'RigheDettaglio', 'Componenti']; });
  G.on('csv.values', function (r) {
    var n = 0, map = detMap(r);
    Object.keys(map).forEach(function (k) { n += (map[k].rows || []).length; });
    return [modOf(r), String(n), String(tplOf(r).length)];
  });
    G.on('toolbar.buttons', function () {
    return '<button class="' + (AL.soloCont ? 'on' : '') + '" id="alBtn" title="Voci con dettaglio allegato">Dettaglio <b>' +
      G.fmtInt(contenitori().length) + '</b></button>';
  });
  G.on('drawer.sections', function (o, src) {
    if (!src) return '';
    var mod = modOf(src), ym = o.ym || ymCorrente(src), q = quad(src, ym), tpl = tplOf(src);
    var b = AL.bkp[src.id];
    var h = '<div class="hr"></div><div class="field"><label>Dettaglio allegato · ' + G.ymLabel(ym) + '</label>';
    if (!Object.keys(detMap(src)).length && b && b.det && Object.keys(b.det).length) {
      h += '<p class="al-warn">Nell archivio c e un dettaglio di ' + Object.keys(b.det).length + ' mesi. Non e sulla voce.</p>' +
        '<button class="mini warn al-heal" data-src="' + G.esc(src.id) + '">Ripristina dettaglio</button> ';
    }
    h += '<div class="fgrid">' +
      '<div class="field"><label>Modalita importo</label><select id="alDwMod">' + opts(MODI, mod, '') + '</select></div>' +
      '<div class="field"><label>&nbsp;</label><button class="mini primary" id="alDwOpen" data-src="' + G.esc(src.id) +
      '" data-ym="' + G.esc(ym) + '" style="width:100%">Apri dettaglio (' + G.fmtInt(q.rows) + ')</button></div></div>';
    if (tpl.length) h += '<div class="al-tpl">' + tpl.map(function (t) { return '<span>' + G.esc(t.desc) + '</span>'; }).join('') + '</div>';
    if (isCont(src)) {
      h += '<p class="note ' + (q.ok || mod === 'auto' ? 'ok' : 'warn') + '" style="margin-top:8px">Totale ' + G.money(q.tot) +
        ' · dettaglio ' + G.money(q.sum) + ' · differenza ' + G.money(q.delta) + (q.storni ? ' · ' + q.storni + ' storni' : '') + '</p>';
    } else {
      h += '<p class="note" style="margin-top:8px">Scegli la modalita, poi premi Apri dettaglio.</p>';
    }
    if (isCont(src) && src.extra && src.extra.fisco) {
      h += '<p class="al-warn" style="margin-top:8px">Questa voce ha il flag 730 acceso e anche un dettaglio: le detrazioni rischiano di essere contate due volte. Apri il 730 e togli il flag dalla voce.</p>';
    }
    return h + '</div>';
  });
  G.on('lifecycle.afterMutate', function () { if (!AL.busy) contenitori().forEach(bkpSave); });
  G.on('lifecycle.cloudData', function () { setTimeout(function () { proteggi(false); }, 250); });
  G.on('lifecycle.unlock', function () { setTimeout(function () { proteggi(false); }, 1800); });

  /* ---------- pannelli ---------- */
  function panelCont() {
    var list = contenitori();
    var rows = list.map(function (r) {
      var cov = copertura(r), mod = modOf(r), pct = cov.tot ? Math.round(cov.coperti / cov.tot * 100) : 0;
      var map = detMap(r), n = 0, st = 0;
      Object.keys(map).forEach(function (k) { n += (map[k].rows || []).length; st += storni(map[k].rows).length; });
      return '<div class="al-cont" data-src="' + G.esc(r.id) + '"><div class="hd"><b>' + G.esc(r.nome) + '</b>' +
        '<span class="tag ' + (mod === 'auto' ? 'al-auto' : 'al-det') + '">' + G.esc((MODI.find(function (x) { return x[0] === mod; }) || ['', mod])[1]) + '</span>' +
        (tplOf(r).length ? '<span class="tag al-tpl">tpl ' + tplOf(r).length + '</span>' : '') +
        '<span style="font-size:11px;color:var(--muted)">' + G.esc(r.banca + '-' + r.conto) + ' · ' + G.esc(r.tipo) + '</span>' +
        '<span style="flex:1"></span><button class="mini primary al-open">Apri dettaglio</button></div>' +
        '<div class="meta">' + (cov.tot ? (G.fmtInt(cov.coperti) + '/' + G.fmtInt(cov.tot) + ' mesi coperti · ') : '') +
        G.fmtInt(n) + ' righe' + (st ? ' · ' + G.fmtInt(st) + ' storni' : '') +
        (cov.vuoti ? ' · <b style="color:var(--warn)">' + G.fmtInt(cov.vuoti) + ' mesi da compilare</b>' : '') + '</div>' +
        '<div class="al-bar"><i style="width:' + pct + '%"></i></div></div>';
    }).join('');
    var miss = AL.missCache || (AL.missCache = recuperabili());
    var recBox = miss.length
      ? '<div class="al-warn"><b>' + miss.length + ' voci hanno dettagli nell archivio ma non sulla voce.</b><br>' +
        miss.map(function (m) { return G.esc(m.nome) + ' · ' + Object.keys(m.pack.det || {}).length + ' mesi · ' + G.esc(m.fonte); }).join('<br>') +
        '<div class="mfoot" style="justify-content:flex-start;margin-top:8px"><button class="primary" id="alHealAll">Ripristina tutti</button></div></div>'
      : '';
    var cand = tutte().filter(function (r) { return !isCont(r); });
    return '<div class="modal" id="mAlCont"><div class="mcard wide"><h2>Voci con dettaglio <button class="icon x" data-close>x</button></h2>' +
      '<p class="note">Una sola riga nel registro. Con Manuale con dettaglio il totale lo inserisci tu e alleghi le componenti. Con Automatico il totale si calcola dal dettaglio marcato completo e resta 0 e giallo finche non lo carichi. Le componenti si salvano a ogni salvataggio e si ripropongono nei mesi nuovi. Gli importi negativi sono storni.</p>' +
      recBox +
      '<div style="display:flex;gap:8px;margin-bottom:10px;flex-wrap:wrap">' +
      '<button class="mini ' + (AL.soloCont ? 'on' : '') + '" id="alFilter">Solo contenitori</button>' +
      '<button class="mini" id="alCatTot">Totali per categoria reale</button>' +
      '<button class="mini" id="alHeal">Verifica archivio</button></div>' +
      '<div style="max-height:36vh;overflow-y:auto">' + (rows || '<div class="al-empty">Nessun contenitore: converti una voce qui sotto.</div>') + '</div>' +
      '<div class="an-sub">Converti una voce esistente</div><div class="fgrid">' +
      '<div class="field"><label>Voce</label><select id="alConvSrc">' +
      opts(cand.map(function (r) { return [r.id, r.nome + ' · ' + r.banca + '-' + r.conto + ' · ' + r.tipo]; }), '', '— scegli —') + '</select></div>' +
      '<div class="field"><label>Modalita</label><select id="alConvMod">' + opts(MODI.slice(1), 'dettaglio', '') + '</select></div></div>' +
      '<div class="mfoot" style="justify-content:flex-start"><button class="primary" id="alConv">Converti e apri</button></div>' +
      '<div class="mfoot"><button class="primary" data-close>Chiudi</button></div></div></div>';
  }

  function panelMese() {
    var r = rec(AL.src);
    if (!r || !AL.draft) {
      return '<div class="modal" id="mAlMese"><div class="mcard wide"><h2>Dettaglio <button class="icon x" data-close>x</button></h2>' +
        '<div class="al-empty">Nessuna voce selezionata.</div>' +
        '<div class="mfoot"><button id="alBack">Elenco</button><button class="primary" data-close>Chiudi</button></div></div></div>';
    }
    var ym = AL.ym, mod = modOf(r), rows = AL.draft.rows, sum = sumRows(rows), tot = Math.abs(G.effImporto(r, ym));
    var st = storni(rows).length, miss = rows.filter(function (x) { return !x.cat; }).length;
    var mesi = mesiSpesa(r), map = detMap(r), tpl = tplOf(r);
    var strip = mesi.length
      ? mesi.map(function (m) {
          var has = map[m] && map[m].rows && map[m].rows.length;
          return '<button class="al-mese' + (has ? ' has' : '') + (m === ym ? ' cur' : '') + '" data-ym="' + m + '">' + m + '</button>';
        }).join('')
      : '<span class="note" style="padding:5px 9px">Movimento una tantum: dettaglio unico.</span>';
    var rws = rows.map(function (x, i) {
      var neg = (Number(x.imp) || 0) < 0;
      return '<div class="al-row' + (x.cat ? '' : ' miss') + (neg ? ' storno' : '') + '" data-i="' + i + '">' +
        '<input type="date" class="al-rd" value="' + G.esc(x.data) + '">' +
        '<input type="text" class="al-rx" value="' + G.esc(x.desc) + '" placeholder="Descrizione">' +
        '<input type="text" class="al-ri" value="' + x.imp + '" inputmode="decimal" title="Negativo = storno">' +
        '<input type="text" class="al-rn al-c3" value="' + G.esc(x.nota || '') + '" placeholder="Note">' +
        '<select class="al-rc al-c3">' + catOpts(x.cat) + '</select>' +
        '<select class="al-rm al-c3">' + metOpts(x.met || 'Carta di credito') + '</select>' +
        '<select class="al-rk al-c3">' + opts([['', 'No'], ['Si', 'Detraibile']], x.detr || '', '') + '</select>' +
        '<button class="icon danger al-rdel">x</button></div>';
    }).join('');
    var delta = tot - sum;
    return '<div class="modal" id="mAlMese"><div class="mcard wide"><h2>' + G.esc(r.nome) + ' · ' + G.ymLabel(ym) +
      ' <button class="icon x" data-close>x</button></h2>' +
      '<div class="al-months">' + strip + '</div>' +
      '<div class="al-quad"><div class="t"><small>Totale nel registro</small><b>' + G.money(tot) + '</b></div>' +
      '<div class="t"><small>Somma dettaglio</small><b id="alQSum">' + G.money(sum) + '</b></div>' +
      '<div class="t"><small>Differenza</small><b id="alQDelta" class="' + (Math.abs(delta) < 0.005 ? 'pos' : 'tra') + '">' + G.money(delta) + '</b></div>' +
      '<div class="t"><small>Righe</small><b id="alQN">' + G.fmtInt(rows.length) + '</b></div>' +
      '<div class="t"><small>Storni</small><b id="alQStorni" class="' + (st ? 'pos' : '') + '">' + G.fmtInt(st) + '</b></div></div>' +
      (AL.draft.daTpl ? '<p class="al-ok">Componenti riprese da quelle memorizzate: descrizioni, categorie e metodi sono gia a posto. Compila solo gli importi e salva.</p>' : '') +
      (mod === 'auto'
        ? '<p class="al-ok">Automatico: il totale e la somma algebrica del dettaglio marcato completo. Senza dettaglio completo resta 0 e giallo.</p>'
        : (Math.abs(delta) < 0.005 ? '<p class="al-ok">Il dettaglio quadra con il totale.</p>'
          : '<div class="al-warn">Differenza di ' + G.money(delta) + ' rispetto al totale inserito a mano.</div>')) +
      (miss ? '<div class="al-warn">' + G.fmtInt(miss) + ' righe senza categoria: escluse dai totali e dal 730 finche non le assegni.</div>' : '') +
      (tpl.length ? '<div class="an-sub">Componenti memorizzate</div><div class="al-tpl">' +
        tpl.map(function (t) { return '<span>' + G.esc(t.desc) + ' · ' + G.esc(t.cat || '—') + '</span>'; }).join('') + '</div>' : '') +
      '<p class="note">Importi negativi = storni, accettati come -12,96 oppure (12,96) oppure 12,96-. Le date delle righe restano reali; il totale e imputato al mese di addebito (' + G.ymLabel(ym) + '). Salvando, le componenti vengono memorizzate per i mesi successivi.</p>' +
      '<label class="switch al-sw" style="margin:8px 0"><span class="sl">Dettaglio completo di questo mese</span><input type="checkbox" id="alCompleto"' +
      (AL.draft.completo ? ' checked' : '') + '><span class="track"></span></label>' +
      '<div class="mfoot" style="justify-content:flex-start">' +
      '<button id="alAddRow">Aggiungi riga</button>' +
      (tpl.length ? '<button id="alTplUse">Riprendi componenti</button>' : '') +
      '<button id="alImp">Carica CSV</button>' +
      '<button id="alAutoCat">Riconosci fornitori</button>' +
      '<button id="alBulkCat">Categoria alle vuote</button>' +
      (rows.length ? '<button class="danger" id="alDelMese">Svuota</button>' : '') +
      (mod !== 'auto' && rows.length ? '<button id="alSetTot">Usa somma come totale</button>' : '') +
      '<button class="primary" id="alSave">Salva dettaglio</button></div>' +
      '<input type="file" id="alFile" accept=".csv,.txt" class="hide">' +
      '<div class="al-row head" style="margin-top:10px"><span>Data</span><span>Descrizione</span><span>Importo</span><span>Note</span><span>Categoria</span><span>Metodo</span><span>730</span><span></span></div>' +
      '<div style="max-height:34vh;overflow-y:auto">' +
      (rws || '<div class="al-empty">Nessuna riga: aggiungi una riga o carica il CSV.</div>') + '</div>' +
      '<div class="an-sub">Impostazioni voce</div><div class="fgrid">' +
      '<div class="field"><label>Modalita importo</label><select id="alMod">' + opts(MODI, mod, '') + '</select></div>' +
      '<div class="field"><label>&nbsp;</label><button class="mini" id="alBack" style="width:100%">Elenco contenitori</button></div></div>' +
      '<div class="mfoot"><button data-close>Chiudi senza salvare</button></div></div></div>';
  }

  function panelImp() {
    var im = AL.imp;
    if (!im) {
      return '<div class="modal" id="mAlImp"><div class="mcard"><h2>Import <button class="icon x" data-close>x</button></h2>' +
        '<div class="al-empty">Nessun file in attesa.</div></div></div>';
    }
    var r = rec(im.src), miss = im.rows.filter(function (x) { return !x.cat; }).length;
    var tot = sumRows(im.rows), st = storni(im.rows);
    var rws = im.rows.slice(0, 200).map(function (x, i) {
      var neg = (Number(x.imp) || 0) < 0;
      return '<div class="al-row' + (x.cat ? '' : ' miss') + (neg ? ' storno' : '') + '" data-i="' + i + '">' +
        '<span style="font-family:var(--mono);font-size:10.5px">' + G.dmy(G.fromIso(x.data)) + '</span>' +
        '<span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + G.esc(x.desc) +
        (neg ? ' <span class="tag al-tpl">storno</span>' : '') +
        (x.forn ? '<br><small style="color:var(--faint);font-size:9.5px">' + G.esc(x.forn) + '</small>' : '') + '</span>' +
        '<span style="text-align:right;font-family:var(--disp);font-weight:700" class="' + (neg ? 'pos' : '') + '">' + G.money(x.imp) + '</span>' +
        '<input type="text" class="al-in al-c3" value="' + G.esc(x.nota || '') + '" placeholder="Note">' +
        '<select class="al-ic al-c3">' + catOpts(x.cat) + '</select>' +
        '<select class="al-im al-c3">' + metOpts(x.met) + '</select>' +
        '<select class="al-ik al-c3">' + opts([['', 'No'], ['Si', 'Detraibile']], x.detr || '', '') + '</select>' +
        '<button class="icon danger al-idel">x</button></div>';
    }).join('');
    return '<div class="modal" id="mAlImp"><div class="mcard wide"><h2>Anteprima · ' + G.esc(r ? r.nome : '') +
      ' <button class="icon x" data-close>x</button></h2>' +
      '<p class="note">File <b>' + G.esc(im.file) + '</b> · ' + G.fmtInt(im.rows.length) + ' righe · <b>' + G.fmtInt(st.length) +
      ' storni</b> (' + G.money(st.reduce(function (a, x) { return a + x.imp; }, 0)) + ') · totale netto ' + G.money(tot) +
      '. Mese di addebito: <b>' + G.ymLabel(im.ym) + '</b>. Metodo ' + (im.metLetto ? 'letto dal file' : 'non presente: Carta di credito') + '.</p>' +
      (im.dup ? '<div class="al-warn">File gia caricato per ' + G.esc(im.dup) + ': confermando, il dettaglio di quel mese viene sostituito.</div>' : '') +
      (miss ? '<div class="al-warn" id="alImpWarn">' + G.fmtInt(miss) + ' righe senza categoria: puoi importare comunque, restano da dettagliare.</div>'
            : '<p class="al-ok" id="alImpWarn">Tutte le righe hanno una categoria.</p>') +
      '<div class="mfoot" style="justify-content:flex-start"><button id="alImpRec">Riconosci</button>' +
      '<button id="alImpStorno">Categoria agli storni</button>' +
      '<select id="alImpBulk">' + catOpts('') + '</select><button id="alImpBulkGo">Alle vuote</button>' +
      '<label class="switch"><input type="checkbox" id="alImpFlip"' + (im.flip ? ' checked' : '') +
      '><span class="track"></span><span class="sl">Inverti tutti i segni</span></label></div>' +
      '<div class="al-row head" style="margin-top:10px"><span>Data</span><span>Descrizione</span><span>Importo</span><span>Note</span><span>Categoria</span><span>Metodo</span><span>730</span><span></span></div>' +
      '<div style="max-height:38vh;overflow-y:auto">' + rws + '</div>' +
      '<div class="mfoot"><button data-close>Annulla</button><button class="primary" id="alImpOk">Conferma import</button></div></div></div>';
  }

  function panelCat() {
    var anno = AL.catAnno, ini = new Date(anno, 0, 1, 12), fin = new Date(anno, 11, 31, 12);
    var cats = {}, tot = 0, n = 0;
    G.CONTI.forEach(function (c) {
      G.occurrences(c.id, ini, fin, { ignoreFilters: true }).forEach(function (o) {
        if (G.isDestRow(o)) return;
        var r = rec(o.src); if (!r || isCont(r)) return;
        var k = (r.extra && r.extra.cat) || '(senza categoria)';
        cats[k] = (cats[k] || 0) + o.val; tot += o.val; n++;
      });
    });
    contenitori().forEach(function (r) {
      var map = detMap(r), s = segnoVoce(r);
      Object.keys(map).forEach(function (ym) {
        if (ym.slice(0, 4) !== String(anno)) return;
        (map[ym].rows || []).forEach(function (x) {
          var k = x.cat || '(senza categoria)', v = s * (Number(x.imp) || 0);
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
    var anni = [];
    for (var y = 2022; y <= 2032; y++) anni.push([String(y), String(y)]);
    return '<div class="modal" id="mAlCat"><div class="mcard wide"><h2>Totali per categoria reale <button class="icon x" data-close>x</button></h2>' +
      '<p class="note">I contenitori sono sostituiti dal loro dettaglio, storni inclusi: la carta appare con le categorie vere delle singole spese.</p>' +
      '<div class="an-controls"><span class="lbl">Anno</span><select id="alCatAnno">' + opts(anni, String(anno), '') + '</select>' +
      '<button class="mini" id="alCatExp">Esporta</button></div>' +
      '<div class="al-quad four"><div class="t"><small>Righe</small><b>' + G.fmtInt(n) + '</b></div>' +
      '<div class="t"><small>Categorie</small><b>' + G.fmtInt(keys.length) + '</b></div>' +
      '<div class="t"><small>Totale</small><b class="' + (tot < 0 ? 'neg' : 'pos') + '">' + G.money(tot) + '</b></div>' +
      '<div class="t"><small>Anno</small><b>' + anno + '</b></div></div>' +
      '<div class="an-bars">' + (bars || '<div class="al-empty">Nessun dato.</div>') + '</div>' +
      '<div class="mfoot"><button class="primary" data-close>Chiudi</button></div></div></div>';
  }

  /* ---------- parser ---------- */
  function pick(head, names) {
    var i, k;
    for (i = 0; i < names.length; i++) {
      k = head.findIndex(function (h) { return h.toLowerCase() === names[i].toLowerCase(); });
      if (k >= 0) return k;
    }
    for (i = 0; i < names.length; i++) {
      k = head.findIndex(function (h) { return h.toLowerCase().indexOf(names[i].toLowerCase()) >= 0; });
      if (k >= 0) return k;
    }
    return -1;
  }
  function parseEstratto(txt, flip) {
    if (txt.charCodeAt(0) === 0xFEFF) txt = txt.slice(1);
    var righe = txt.split(/\r?\n/).map(function (r) { return r.trim().replace(/^"|"$/g, ''); }).filter(Boolean);
    var hi = righe.findIndex(function (r) {
      var l = r.toLowerCase();
      return l.indexOf('data') >= 0 && (l.indexOf('descr') >= 0 || l.indexOf('operaz') >= 0 || l.indexOf('causal') >= 0) &&
        (l.indexOf('import') >= 0 || l.indexOf('entrat') >= 0);
    });
    if (hi < 0) return { err: 'Intestazione non trovata: servono Data, Descrizione e Importo.' };
    var sep = righe[hi].indexOf(';') >= 0 ? ';' : (righe[hi].indexOf('\t') >= 0 ? '\t' : ',');
    var head = righe[hi].split(sep).map(function (h) { return h.replace(/"/g, '').trim(); });
    var iD = pick(head, ['Data', 'Data operazione', 'Data contabile', 'Data valuta']);
    var iX = pick(head, ['Descrizione', 'Descrizione operazione', 'Dettagli', 'Causale']);
    var iI = pick(head, ['Importo', 'Importo EUR', 'Ammontare']);
    var iE = pick(head, ['Entrate']), iU = pick(head, ['Uscite']);
    var iS = pick(head, ['Segno', 'Dare/Avere', 'Tipo']);
    var iC = pick(head, ['Categoria']), iM = pick(head, ['Metodo', 'Pagamento']);
    var iN = pick(head, ['Intestatario']), iK = pick(head, ['Detraibile', '730']);
    var iDoc = pick(head, ['Documento', 'Riferimento']), iNo = pick(head, ['Nota', 'Note']);
    if (iD < 0 || (iI < 0 && iE < 0 && iU < 0)) return { err: 'Colonne Data o Importo mancanti.' };
    function get(c, i) { return i >= 0 && i < c.length ? c[i].replace(/"/g, '').trim() : ''; }
    var out = [], scartate = 0, metLetto = false;
    for (var r = hi + 1; r < righe.length; r++) {
      var line = righe[r];
      if (line.charAt(0) === '#') continue;
      var c = line.split(sep), d = G.parseData(get(c, iD));
      if (!d) { scartate++; continue; }
      var imp;
      if (iI >= 0) imp = impSegno(get(c, iI));
      else {
        var e = impSegno(get(c, iE)), u = impSegno(get(c, iU));
        imp = (isNaN(e) ? 0 : Math.abs(e)) - (isNaN(u) ? 0 : Math.abs(u));
      }
      if (isNaN(imp)) { scartate++; continue; }
      var sg = get(c, iS).toLowerCase();
      if (sg && (sg.indexOf('dare') >= 0 || sg === '-' || sg.indexOf('uscit') >= 0 || sg === 'd')) imp = -Math.abs(imp);
      if (sg && (sg.indexOf('avere') >= 0 || sg === '+' || sg.indexOf('entrat') >= 0 || sg === 'a')) imp = Math.abs(imp);
      if (flip) imp = -imp;
      var desc = get(c, iX) || '(senza descrizione)', f = riconosci(desc);
      var met = get(c, iM);
      if (met) metLetto = true;
      out.push({
        id: G.uid(), data: G.iso(d), desc: desc, imp: Math.round(imp * 100) / 100,
        cat: get(c, iC) || (f && !f.multi && f.cat ? f.cat : ''),
        met: met || (f && f.met) || 'Carta di credito',
        int: get(c, iN) || '',
        detr: /^s/i.test(get(c, iK)) ? 'Si' : (f && f.detraibile && imp >= 0 ? 'Si' : ''),
        doc: get(c, iDoc), nota: get(c, iNo), forn: f ? f.nome : ''
      });
    }
    if (!out.length) return { err: 'Nessuna riga leggibile.' };
    return { rows: out, scartate: scartate, metLetto: metLetto };
  }
  function riconosciRows(rows) {
    var n = 0;
    rows.forEach(function (x) {
      var f = riconosci(x.desc);
      if (!f) return;
      x.forn = f.nome;
      if (!x.cat && !f.multi && f.cat) { x.cat = f.cat; n++; }
      if (!x.met && f.met) x.met = f.met;
      if (f.detraibile && !x.detr && x.imp >= 0) x.detr = 'Si';
    });
    return n;
  }
  function readFile(input) {
    var file = input.files[0];
    if (!file || !AL.draft) return;
    var rd = new FileReader();
    rd.onload = function () {
      var txt = String(rd.result), res = parseEstratto(txt, false);
      if (res.err) { G.toast(res.err, 'err'); input.value = ''; return; }
      var h = hash(txt), r = rec(AL.src), map = detMap(r), dup = [];
      Object.keys(map).forEach(function (k) { if (map[k].hash === h) dup.push(G.ymLabel(k)); });
      AL.imp = { src: AL.src, ym: AL.ym, file: file.name, hash: h, rows: res.rows, flip: false, dup: dup.join(', '), metLetto: res.metLetto };
      riconosciRows(AL.imp.rows);
      if (res.scartate) G.toast(res.scartate + ' righe scartate', 'warn');
      show('mAlImp', panelImp);
      input.value = '';
    };
    rd.readAsText(file);
  }
  function confirmImport() {
    var im = AL.imp, r = rec(im.src);
    if (!r) return;
    var tpl = im.rows.filter(function (x) { return x.imp >= 0 && String(x.desc || '').trim(); }).slice(0, 14)
      .map(function (x) { return { desc: x.desc, cat: x.cat, met: x.met, detr: x.detr, int: x.int || '' }; });
    G.mutate(function () {
      r.extra = r.extra || {};
      r.extra.det = r.extra.det || {};
      r.extra.det[im.ym] = { rows: im.rows, completo: true, file: im.file, hash: im.hash, ts: Date.now() };
      if (tpl.length) r.extra.tpl = tpl;
      if (modOf(r) === 'auto') syncAuto(r);
      G.cloudSet(G.recordCol(r), r);
      bkpSave(r);
    }, 'Importate ' + im.rows.length + ' righe (' + storni(im.rows).length + ' storni) in ' + G.ymLabel(im.ym));
    AL.imp = null;
    hide('mAlImp');
    apriMese(im.src, im.ym);
  }
  function exportCat() {
    var anno = AL.catAnno, cats = {}, ini = new Date(anno, 0, 1, 12), fin = new Date(anno, 11, 31, 12);
    G.CONTI.forEach(function (c) {
      G.occurrences(c.id, ini, fin, { ignoreFilters: true }).forEach(function (o) {
        if (G.isDestRow(o)) return;
        var r = rec(o.src); if (!r || isCont(r)) return;
        var k = (r.extra && r.extra.cat) || '(senza categoria)';
        cats[k] = (cats[k] || 0) + o.val;
      });
    });
    contenitori().forEach(function (r) {
      var map = detMap(r), s = segnoVoce(r);
      Object.keys(map).forEach(function (ym) {
        if (ym.slice(0, 4) !== String(anno)) return;
        (map[ym].rows || []).forEach(function (x) {
          var k = x.cat || '(senza categoria)';
          cats[k] = (cats[k] || 0) + s * (Number(x.imp) || 0);
        });
      });
    });
    var csv = '\n#Totali per categoria reale ' + anno + '\n#Storni inclusi con segno\n\nCategoria;Totale\n';
    Object.keys(cats).sort().forEach(function (k) { csv += k.replace(/;/g, '|') + ';' + G.csvNum(cats[k]) + '\n'; });
    G.download('Categorie_reali_' + anno + '.csv', csv);
    G.toast('Totali esportati');
  }

  /* ---------- eventi ---------- */
  function bindOnce() {
    document.addEventListener('click', function (ev) {
      var t = ev.target;
      if (t.closest('#alHost [data-close]')) {
        var m = t.closest('.modal');
        if (m) { m.classList.remove('open'); if (m.id === 'mAlMese') AL.draft = null; }
        return;
      }
      if (t.closest('#alBtn')) { show('mAlCont', panelCont); return; }
      if (t.closest('#alFilter')) { AL.soloCont = !AL.soloCont; G.S.sel.clear(); G.refresh(); show('mAlCont', panelCont); return; }
      if (t.closest('#alCatTot')) { show('mAlCat', panelCat); return; }
      if (t.closest('#alCatExp')) { exportCat(); return; }
      if (t.closest('#alHeal')) { var n = proteggi(true); show('mAlCont', panelCont); if (!n) G.toast('Archivio verificato: nessun dettaglio mancante', 'warn'); return; }
      if (t.closest('#alHealAll')) { proteggi(true); show('mAlCont', panelCont); return; }
      var ah = t.closest('.al-heal');
      if (ah) {
        var sid = ah.dataset.src, f = cercaDettagli(sid), r0 = rec(sid);
        if (f && r0) {
          G.mutate(function () {
            r0.extra = r0.extra || {};
            r0.extra.mod = f.pack.mod || 'dettaglio';
            if (f.pack.det) r0.extra.det = JSON.parse(JSON.stringify(f.pack.det));
            if (f.pack.tpl) r0.extra.tpl = JSON.parse(JSON.stringify(f.pack.tpl));
            if (modOf(r0) === 'auto') syncAuto(r0);
            G.cloudSet(G.recordCol(r0), r0);
            AL.bkp[r0.id] = f.pack; bkpStore();
          }, 'Dettaglio ripristinato da ' + f.fonte);
          G.closeDrawer();
          apriMese(sid, Object.keys(detMap(r0))[0] || ymCorrente(r0));
        }
        return;
      }
      if (t.closest('#alBack')) { AL.draft = null; hide('mAlMese'); show('mAlCont', panelCont); return; }
      if (t.closest('#alConv')) {
        var src = G.getVal('alConvSrc'), mod = G.getVal('alConvMod');
        if (!src) { G.toast('Scegli una voce', 'warn'); return; }
        var r = rec(src); if (!r) return;
        G.mutate(function () { setMod(r, mod); G.cloudSet(G.recordCol(r), r); bkpSave(r); }, 'Voce convertita: ' + mod);
        hide('mAlCont');
        apriMese(src, mesiSpesa(r)[0] || ymCorrente(r));
        return;
      }
      var op = t.closest('.al-open');
      if (op) {
        var id = op.closest('.al-cont').dataset.src, rr = rec(id);
        if (rr) { hide('mAlCont'); apriMese(id, mesiSpesa(rr)[0] || ymCorrente(rr)); }
        return;
      }
      var dw = t.closest('#alDwOpen');
      if (dw) { G.closeDrawer(); apriMese(dw.dataset.src, dw.dataset.ym); return; }
      var mb = t.closest('.al-mese');
      if (mb && AL.draft) { raccogli(); commitDraft('Dettaglio salvato'); apriMese(AL.src, mb.dataset.ym); return; }
      if (t.closest('#alAddRow') && AL.draft) {
        raccogli();
        var r1 = rec(AL.src);
        AL.draft.rows.push({
          id: G.uid(), data: AL.ym + '-15', desc: '', imp: 0, nota: '', cat: '',
          met: (r1 && r1.extra && r1.extra.met) || 'Carta di credito', int: '', detr: '', doc: '', forn: ''
        });
        AL.draft.daTpl = false;
        riapri();
        setTimeout(function () {
          var rs = document.querySelectorAll('#mAlMese .al-row[data-i]'), last = rs[rs.length - 1];
          if (last) { var q = last.querySelector('.al-rx'); if (q) q.focus(); }
        }, 80);
        return;
      }
      if (t.closest('#alTplUse') && AL.draft) {
        var r2 = rec(AL.src), tpl2 = tplOf(r2);
        if (!tpl2.length) { G.toast('Nessuna componente memorizzata', 'warn'); return; }
        AL.draft.rows = tpl2.map(function (x) {
          return { id: G.uid(), data: AL.ym + '-15', desc: x.desc, imp: 0, nota: '', cat: x.cat, met: x.met, int: x.int || '', detr: x.detr || '', doc: '', forn: '' };
        });
        AL.draft.daTpl = true;
        riapri();
        return;
      }
      if (t.closest('#alAutoCat') && AL.draft) { raccogli(); var n2 = riconosciRows(AL.draft.rows); AL.draft.daTpl = false; riapri(); G.toast(n2 + ' categorie riconosciute'); return; }
      if (t.closest('#alBulkCat') && AL.draft) {
        var cat = window.prompt('Categoria per tutte le righe che non ce l hanno:');
        if (!cat) return;
        raccogli();
        AL.draft.rows.forEach(function (x) { if (!x.cat) x.cat = cat.trim(); });
        AL.draft.daTpl = false;
        riapri();
        return;
      }
      if (t.closest('#alDelMese') && AL.draft) {
        if (!window.confirm('Svuotare il dettaglio del mese? Le componenti memorizzate restano.')) return;
        AL.draft.rows = []; AL.draft.completo = false; AL.draft.daTpl = false;
        riapri();
        return;
      }
      if (t.closest('#alSetTot') && AL.draft) {
        raccogli();
        var r3 = rec(AL.src), s3 = sumRows(AL.draft.rows), sg = segnoVoce(r3), ym3 = AL.ym;
        commitDraft('Dettaglio salvato');
        G.mutate(function () {
          r3.importiMensili = Object.assign({}, r3.importiMensili);
          r3.importiMensili[ym3] = sg * Math.abs(s3);
          G.cloudSet(G.recordCol(r3), r3);
          bkpSave(r3);
        }, 'Totale allineato al dettaglio');
        riapri();
        return;
      }
      if (t.closest('#alSave') && AL.draft) { raccogli(); commitDraft('Dettaglio salvato'); riapri(); return; }
      var rd = t.closest('.al-rdel');
      if (rd && AL.draft) { raccogli(); AL.draft.rows.splice(+rd.closest('.al-row').dataset.i, 1); AL.draft.daTpl = false; riapri(); return; }
      if (t.closest('#alImp')) { raccogli(); var fi = document.getElementById('alFile'); if (fi) fi.click(); return; }
      if (t.closest('#alImpRec') && AL.imp) { var n3 = riconosciRows(AL.imp.rows); show('mAlImp', panelImp); G.toast(n3 + ' categorie riconosciute'); return; }
      if (t.closest('#alImpStorno') && AL.imp) {
        var st = AL.imp.rows.filter(function (x) { return x.imp < 0; });
        if (!st.length) { G.toast('Nessuno storno nel file', 'warn'); return; }
        var cs = window.prompt('Categoria per i ' + st.length + ' storni:', 'Altro');
        if (!cs) return;
        st.forEach(function (x) { if (!x.cat) x.cat = cs.trim(); });
        show('mAlImp', panelImp);
        return;
      }
      if (t.closest('#alImpBulkGo') && AL.imp) {
        var c2 = G.getVal('alImpBulk');
        if (!c2) { G.toast('Scegli una categoria', 'warn'); return; }
        AL.imp.rows.forEach(function (x) { if (!x.cat) x.cat = c2; });
        show('mAlImp', panelImp);
        return;
      }
      var idel = t.closest('.al-idel');
      if (idel && AL.imp) { AL.imp.rows.splice(+idel.closest('.al-row').dataset.i, 1); show('mAlImp', panelImp); return; }
      if (t.closest('#alImpOk') && AL.imp) { confirmImport(); return; }
    });

    document.addEventListener('change', function (ev) {
      var t = ev.target;
      if (t.id === 'alFile') { readFile(t); return; }
      if (t.id === 'alCatAnno') { AL.catAnno = parseInt(t.value, 10); show('mAlCat', panelCat); return; }
      if (t.id === 'alDwMod') {
        var btn = document.getElementById('alDwOpen'); if (!btn) return;
        var src = btn.dataset.src, v = t.value, r = rec(src); if (!r) return;
        G.mutate(function () { setMod(r, v); G.cloudSet(G.recordCol(r), r); bkpSave(r); }, 'Modalita: ' + v);
        G.closeDrawer();
        apriMese(src, btn.dataset.ym);
        return;
      }
      if (t.id === 'alMod' && AL.draft) {
        raccogli();
        var r3 = rec(AL.src), v3 = t.value, ym3 = AL.ym;
        commitDraft('Dettaglio salvato');
        G.mutate(function () { setMod(r3, v3); G.cloudSet(G.recordCol(r3), r3); bkpSave(r3); }, 'Modalita: ' + v3);
        apriMese(AL.src, ym3);
        return;
      }
      if (t.id === 'alCompleto' && AL.draft) { AL.draft.completo = t.checked; aggiornaQuad(); return; }
      if (t.id === 'alImpFlip' && AL.imp) { AL.imp.flip = t.checked; AL.imp.rows.forEach(function (x) { x.imp = -x.imp; }); show('mAlImp', panelImp); return; }
      var row = t.closest('#mAlMese .al-row[data-i]');
      if (row && AL.draft) {
        var x = AL.draft.rows[+row.dataset.i];
        if (x) {
          x.data = row.querySelector('.al-rd').value || x.data;
          x.desc = row.querySelector('.al-rx').value;
          var pv = impSegno(row.querySelector('.al-ri').value);
          x.imp = isNaN(pv) ? 0 : pv;
          x.nota = row.querySelector('.al-rn').value;
          x.cat = row.querySelector('.al-rc').value;
          x.met = row.querySelector('.al-rm').value;
          x.detr = row.querySelector('.al-rk').value;
          row.classList.toggle('miss', !x.cat);
          row.classList.toggle('storno', x.imp < 0);
          aggiornaQuad();
        }
        return;
      }
      var irow = t.closest('#mAlImp .al-row[data-i]');
      if (irow && AL.imp) {
        var ix = +irow.dataset.i, xx = AL.imp.rows[ix];
        if (!xx) return;
        if (t.classList.contains('al-ic')) { xx.cat = t.value; irow.classList.toggle('miss', !xx.cat); }
        if (t.classList.contains('al-im')) xx.met = t.value;
        if (t.classList.contains('al-ik')) xx.detr = t.value;
        if (t.classList.contains('al-in')) xx.nota = t.value;
        var miss = AL.imp.rows.filter(function (z) { return !z.cat; }).length;
        var w = document.getElementById('alImpWarn');
        if (w) {
          if (miss) { w.className = 'al-warn'; w.textContent = G.fmtInt(miss) + ' righe senza categoria: puoi importare comunque, restano da dettagliare.'; }
          else { w.className = 'al-ok'; w.textContent = 'Tutte le righe hanno una categoria.'; }
        }
        return;
      }
    });
  }

  /* ---------- avvio ---------- */
  function start() {
    if (AL.ready) return;
    AL.ready = true;
    injectStyle(); ensureCat(); bkpLoad(); host(); bindOnce();
    G.refresh();
    setTimeout(function () { contenitori().forEach(bkpSave); proteggi(false); }, 900);
  }
  G.on('lifecycle.init', function () { start(); G.toast('Dettaglio pronto · ' + contenitori().length + ' contenitori · archivio attivo'); });
  if (G.S && G.S.spese && G.S.spese.length && !AL.ready) start();
   G.on('lifecycle.afterRender', function () {
    var open = document.querySelector('#alHost .modal.open');
    if (!open || open.contains(document.activeElement)) return;
    var map = { mAlCont: panelCont, mAlMese: panelMese, mAlImp: panelImp, mAlCat: panelCat };
    var b = map[open.id];
    if (b) show(open.id, b);
  });
})();
