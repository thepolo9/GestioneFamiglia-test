 /* ============================================================================
   GestioneFamiglia — modulo FISCO (v3)
   Un ingresso 730 con schede: spese, fondo pensione, riepilogo, regole.
   Anno doppio (dichiarazione su spese). Scaglioni per anno con storico.
   Riepilogo sempre ricalcolato all'apertura, invalidato a ogni modifica e
   all'arrivo di dati cloud, con orario di calcolo visibile e Ricalcola ora.
   ========================================================================== */
(function () {
  'use strict';
  var G = window.GF;
  if (!G) { if (window.console) console.error('[fisco] nucleo GF assente'); return; }

  var LS = 'gf_fisco_v3', LS_OLD = ['gf_fisco_v2', 'gf_fisco_v1'];
  var PERS = [{ id: 'matteo', nome: 'Matteo', ruolo: 'dichiarante' }, { id: 'marta', nome: 'Marta', ruolo: 'dichiarante' },
              { id: 'camilla', nome: 'Camilla', ruolo: 'carico' }, { id: 'carlotta', nome: 'Carlotta', ruolo: 'carico' }];
  var TIPI = [
    { id: 'sanitarie', nome: 'Spese sanitarie', aliquota: 19, tetto: 0, franchigia: 129.11, scope: 'persona' },
    { id: 'farmaci', nome: 'Farmaci e scontrini parlanti', aliquota: 19, tetto: 0, franchigia: 129.11, scope: 'persona' },
    { id: 'mutuo', nome: 'Interessi mutuo prima casa', aliquota: 19, tetto: 4000, franchigia: 0, scope: 'dichiarazione' },
    { id: 'istruzione', nome: 'Istruzione e universita', aliquota: 19, tetto: 1000, franchigia: 0, scope: 'persona' },
    { id: 'sport', nome: 'Sport ragazzi (5-18 anni)', aliquota: 19, tetto: 210, franchigia: 0, scope: 'persona' },
    { id: 'veterinarie', nome: 'Spese veterinarie', aliquota: 19, tetto: 550, franchigia: 129.11, scope: 'dichiarazione' },
    { id: 'assicurazioni', nome: 'Assicurazioni vita / infortuni', aliquota: 19, tetto: 530, franchigia: 0, scope: 'dichiarazione' },
    { id: 'trasporto', nome: 'Abbonamenti trasporto pubblico', aliquota: 19, tetto: 250, franchigia: 0, scope: 'dichiarazione' },
    { id: 'ristrutturazione', nome: 'Ristrutturazione edilizia', aliquota: 50, tetto: 96000, franchigia: 0, scope: 'persona' },
    { id: 'energetico', nome: 'Risparmio energetico', aliquota: 50, tetto: 60000, franchigia: 0, scope: 'persona' },
    { id: 'affitto', nome: 'Canone di locazione', aliquota: 19, tetto: 300, franchigia: 0, scope: 'dichiarazione' },
    { id: 'altro', nome: 'Altra spesa detraibile', aliquota: 19, tetto: 0, franchigia: 0, scope: 'dichiarazione' }
  ];
  var SCAGLIONI_STD = [{ fino: 28000, al: 23 }, { fino: 50000, al: 33 }, { fino: 999999999, al: 43 }];
  var FONTI = { registro: 'registro', solo: 'solo-730', allegato: 'dettaglio/piano', fondo: 'fondo pensione' };

  var FX = {
    persone: [], tipi: [], spese: [], anno: new Date().getFullYear(),
    fp: { voceId: '', extra: [], anni: {} }, anni: {},
    tab: 'spese', q: '', filtroTipo: 'tutti', filtroPersona: 'tutti', sort: 'data-desc',
    editing: null, ready: false, z: 160, undo: [], cache: null, calcAt: null, fpSim: 0, pendingLink: null
  };

  /* ---------- pannello ---------- */
  function host() {
    var h = document.getElementById('fxHost');
    if (!h) { h = document.createElement('div'); h.id = 'fxHost'; document.body.appendChild(h); }
    return h;
  }
  function isOpen() { return !!document.querySelector('#fxHost .modal.open'); }
  function paint(keepOpen) {
    var h = host(), slot = document.getElementById('fxslot');
    if (!slot) { slot = document.createElement('div'); slot.id = 'fxslot'; h.appendChild(slot); }
    var was = keepOpen !== false && isOpen();
    var html = '';
    try { html = shell(); }
    catch (e) {
      if (window.console) console.error('[fisco]', e);
      html = '<div class="modal" id="mFx"><div class="mcard"><h2>Errore <button class="icon x" data-close>x</button></h2>' +
        '<p class="note warn">' + G.esc(e && e.message ? e.message : String(e)) + '</p></div></div>';
    }
    slot.innerHTML = html;
    var m = slot.querySelector('.modal');
    if (!m) return;
    if (was) { m.classList.add('open'); m.style.zIndex = String(FX.z); }
    m.addEventListener('click', function (e) { if (e.target === m) m.classList.remove('open'); });
  }
  function apri(tab) {
    if (tab) FX.tab = tab;
    FX.cache = null;
    paint(true);
    var m = document.querySelector('#fxHost .modal');
    if (m) { m.classList.add('open'); m.style.zIndex = String(++FX.z); }
    var f = m ? m.querySelector('input:not([type=file]),select,button') : null;
    if (f) setTimeout(function () { try { f.focus(); } catch (e) {} }, 50);
  }
  function ridisegna() { paint(true); }

  /* ---------- persistenza ---------- */
  function load() {
    var d = null;
    try {
      var raw = localStorage.getItem(LS);
      if (!raw) { for (var i = 0; i < LS_OLD.length; i++) { raw = localStorage.getItem(LS_OLD[i]); if (raw) break; } }
      d = raw ? JSON.parse(raw) : null;
    } catch (e) { d = null; }
    FX.persone = d && Array.isArray(d.persone) && d.persone.length ? d.persone : PERS.slice();
    FX.tipi = d && Array.isArray(d.tipi) && d.tipi.length ? d.tipi : JSON.parse(JSON.stringify(TIPI));
    FX.spese = d && Array.isArray(d.spese) ? d.spese : [];
    FX.anno = d && d.anno ? d.anno : FX.anno;
    if (d && d.fp) FX.fp = Object.assign(FX.fp, d.fp);
    if (d && d.anni && typeof d.anni === 'object') FX.anni = d.anni;
    if (!FX.fp.anni) FX.fp.anni = {};
    if (!FX.fp.extra) FX.fp.extra = [];
    if (d && Array.isArray(d.scaglioni) && d.scaglioni.length && !Object.keys(FX.anni).length) {
      FX.anni[FX.anno] = { scaglioni: d.scaglioni };
    }
    autoVoce();
  }
  function save() {
    FX.cache = null; FX.calcAt = null;
    try {
      localStorage.setItem(LS, JSON.stringify({
        persone: FX.persone, tipi: FX.tipi, spese: FX.spese, anno: FX.anno, fp: FX.fp, anni: FX.anni
      }));
    } catch (e) {}
    if (G.cloud && G.cloud.on && G.cloud.db && !G.isLocked()) {
      try {
        G.cloud.db.collection('Fisco').doc('stato').set({
          persone: FX.persone, tipi: FX.tipi, spese: FX.spese, fp: FX.fp, anni: FX.anni, ts: new Date().toISOString()
        }, { merge: true }).catch(function () {});
      } catch (e) {}
    }
  }
  function attachCloud() {
    if (!G.cloud || !G.cloud.on || !G.cloud.db || G.isLocked()) return;
    try {
      G.cloud.db.collection('Fisco').doc('stato').onSnapshot(function (doc) {
        if (G.isLocked()) return;
        var d = doc.data();
        if (!d) { save(); return; }
        if (Array.isArray(d.persone) && d.persone.length) FX.persone = d.persone;
        if (Array.isArray(d.tipi) && d.tipi.length) FX.tipi = d.tipi;
        if (Array.isArray(d.spese)) FX.spese = d.spese;
        if (d.fp) FX.fp = Object.assign(FX.fp, d.fp);
        if (d.anni) FX.anni = d.anni;
        FX.cache = null; FX.calcAt = null;
        autoVoce();
        try {
          localStorage.setItem(LS, JSON.stringify({
            persone: FX.persone, tipi: FX.tipi, spese: FX.spese, anno: FX.anno, fp: FX.fp, anni: FX.anni
          }));
        } catch (e) {}
        if (isOpen()) ridisegna();
        G.refresh();
      }, function () {});
    } catch (e) {}
  }
  function autoVoce() {
    if (FX.fp.voceId && G.S.spese.some(function (s) { return s.id === FX.fp.voceId; })) return;
    var hit = G.S.spese.find(function (s) { return /fondo\s*pensione|previdenza/i.test(String(s.nome)); });
    if (hit) FX.fp.voceId = hit.id;
  }
  function snap(label) {
    FX.undo.push({ label: label, spese: JSON.parse(JSON.stringify(FX.spese)), fp: JSON.parse(JSON.stringify(FX.fp)), anni: JSON.parse(JSON.stringify(FX.anni)) });
    if (FX.undo.length > 20) FX.undo.shift();
  }
  function undo() {
    var s = FX.undo.pop();
    if (!s) { G.toast('Niente da annullare nel 730', 'warn'); return; }
    FX.spese = s.spese; FX.fp = s.fp; FX.anni = s.anni;
    save(); ridisegna(); G.toast('Annullato: ' + s.label);
  }

  /* ---------- utilita ---------- */
  function persona(id) { return FX.persone.find(function (p) { return p.id === id; }) || null; }
  function nomePersona(id) { var p = persona(id); return p ? p.nome : '—'; }
  function tipo(id) { return FX.tipi.find(function (t) { return t.id === id; }) || null; }
  function nomeTipo(id) { var t = tipo(id); return t ? t.nome : '—'; }
  function dichiaranti() { return FX.persone.filter(function (p) { return p.ruolo === 'dichiarante'; }); }
  function altroDic(id) { var d = dichiaranti(); return (d.find(function (p) { return p.id !== id; }) || d[0] || {}).id || ''; }
  function tracciabile(m) { var s = String(m || '').toLowerCase(); return s ? s.indexOf('contant') < 0 : null; }
  function annoDich() { return FX.anno + 1; }
  function opts(list, sel, empty) {
    var h = empty != null ? '<option value="">' + G.esc(empty) + '</option>' : '';
    return h + list.map(function (o) {
      var v = Array.isArray(o) ? o[0] : o, l = Array.isArray(o) ? o[1] : o;
      return '<option value="' + G.esc(v) + '"' + (String(v) === String(sel) ? ' selected' : '') + '>' + G.esc(l) + '</option>';
    }).join('');
  }
  function persOpts(sel) { return opts(FX.persone.map(function (p) { return [p.id, p.nome]; }), sel, '— scegli —'); }
  function dicOpts(sel) { return opts(dichiaranti().map(function (p) { return [p.id, p.nome]; }), sel, '— scegli —'); }
  function tipiOpts(sel) { return opts(FX.tipi.map(function (t) { return [t.id, t.nome + ' · ' + t.aliquota + '%']; }), sel, '— scegli —'); }
  function metOpts(sel) { var f = G.fieldById('met'); var l = (f && f.options) || G.TAX_MET; return opts(l.map(function (v) { return [v, v]; }), sel, '— scegli —'); }
  function anniOpts(sel) { var a = []; for (var y = 2020; y <= 2040; y++) a.push([String(y), String(y)]); return opts(a, String(sel), ''); }
  function fxOf(r) { var f = r && r.extra && r.extra.fisco; return f && typeof f === 'object' ? f : null; }
  function isDetr(r) { var f = fxOf(r); return !!(f && f.on); }
  function metRec(r) { return r && r.extra ? (r.extra.met || '') : ''; }
  function hasAlimentatore(r) {
    if (!r || !r.extra) return false;
    if (r.id === FX.fp.voceId) return true;
    if (r.extra.piano && Array.isArray(r.extra.piano.righe) && r.extra.piano.tipo !== 'manuale') return true;
    if (r.extra.mod && r.extra.mod !== 'manuale') return true;
    return false;
  }

  /* ---------- anno: scaglioni e fondo ---------- */
  function annoCfg(a) {
    if (!FX.anni[a]) FX.anni[a] = { scaglioni: JSON.parse(JSON.stringify(SCAGLIONI_STD)) };
    if (!Array.isArray(FX.anni[a].scaglioni) || !FX.anni[a].scaglioni.length) {
      FX.anni[a].scaglioni = JSON.parse(JSON.stringify(SCAGLIONI_STD));
    }
    return FX.anni[a];
  }
  function scaglioni(a) { return annoCfg(a).scaglioni.slice().sort(function (x, y) { return x.fino - y.fino; }); }
  function fpAnno(a) {
    if (!FX.fp.anni[a]) FX.fp.anni[a] = { mesi: [null, null, null, null, null, null, null, null, null, null, null, null], override: null, tetto: 5300, tfr: 0, datore: 0, int: 'matteo', dic: 'matteo' };
    var x = FX.fp.anni[a];
    if (!Array.isArray(x.mesi) || x.mesi.length !== 12) x.mesi = [null, null, null, null, null, null, null, null, null, null, null, null];
    if (x.tetto == null) x.tetto = 5300;
    return x;
  }
  function fpBase(a) {
    var id = FX.fp.voceId;
    if (!id) return { n: 0, tot: 0, nome: '—' };
    var s = G.S.spese.find(function (x) { return x.id === id; });
    if (!s) return { n: 0, tot: 0, nome: '—' };
    var ocs = G.expand(s, new Date(a, 0, 1, 12), new Date(a, 11, 31, 12));
    var tot = 0;
    ocs.forEach(function (o) { tot += Math.abs(G.effImporto(s, o.ym)); });
    return { n: ocs.length, tot: Math.round(tot * 100) / 100, nome: s.nome };
  }
  function fpExtra(a) { return FX.fp.extra.filter(function (x) { return String(x.data).slice(0, 4) === String(a); }); }
  function redditoAnno(a) {
    var x = fpAnno(a);
    var filled = x.mesi.filter(function (v) { return v != null && v !== ''; });
    var somma = filled.reduce(function (s, v) { return s + (Number(v) || 0); }, 0);
    var val = x.override != null && x.override !== '' ? Number(x.override) : somma;
    return { val: Math.round(val * 100) / 100, mesi: filled.length, consolidato: x.override != null && x.override !== '' };
  }
  function fascia(reddito, a) {
    var sc = scaglioni(a);
    for (var i = 0; i < sc.length; i++) if (reddito <= sc[i].fino) return sc[i];
    return sc[sc.length - 1];
  }
  function recuperoScaglioni(reddito, deduzione, a) {
    var sc = scaglioni(a), r = reddito, d = deduzione, tot = 0;
    for (var i = sc.length - 1; i >= 0 && d > 0.005; i--) {
      var lower = i > 0 ? sc[i - 1].fino : 0, upper = sc[i].fino;
      var inFascia = Math.max(0, Math.min(r, upper) - lower);
      var take = Math.min(d, inFascia);
      if (take > 0) { tot += take * sc[i].al / 100; d -= take; r -= take; }
    }
    return Math.round(tot * 100) / 100;
  }
  function fpCalcolo(a) {
    var x = fpAnno(a), b = fpBase(a), ex = fpExtra(a);
    var extra = ex.reduce(function (s, v) { return s + (Number(v.imp) || 0); }, 0);
    var versato = Math.round((b.tot + extra) * 100) / 100;
    var tfr = Math.max(0, Number(x.tfr) || 0), datore = Math.max(0, Number(x.datore) || 0);
    var lordo = Math.max(0, versato + datore - tfr);
    var tetto = Math.max(0, Number(x.tetto) || 0);
    var deducibile = Math.min(lordo, tetto);
    var rd = redditoAnno(a), f = fascia(rd.val, a);
    return {
      base: b, extra: extra, nExtra: ex.length, versato: versato, tfr: tfr, datore: datore,
      lordo: lordo, tetto: tetto, deducibile: Math.round(deducibile * 100) / 100,
      eccedenza: Math.round(Math.max(0, lordo - tetto) * 100) / 100,
      reddito: rd.val, mesi: rd.mesi, consolidato: rd.consolidato, aliquota: f.al,
      recupero: recuperoScaglioni(rd.val, deducibile, a),
      recuperoSecco: Math.round(deducibile * f.al / 100 * 100) / 100,
      mancaTetto: Math.round(Math.max(0, tetto - lordo) * 100) / 100,
      int: x.int, dic: x.dic
    };
  }
  function fpSimula(a, agg) {
    var c = fpCalcolo(a);
    var nuovaBase = c.lordo + Math.max(0, Number(agg) || 0);
    var nuovaDed = Math.min(nuovaBase, c.tetto);
    var rec = recuperoScaglioni(c.reddito, nuovaDed, a);
    return {
      versato: c.versato + agg, deducibile: Math.round(nuovaDed * 100) / 100, recupero: rec,
      delta: Math.round((rec - c.recupero) * 100) / 100,
      inutile: Math.round(Math.max(0, nuovaBase - Math.max(c.tetto, c.lordo)) * 100) / 100
    };
  }

  /* ---------- righe ---------- */
  function quotaAnno(s, a) {
    var p = s.piano, imp = Number(s.importo) || 0;
    if (!p || !p.on) return { q: imp, ok: true, n: 1, i: 1 };
    var anni = Math.max(1, parseInt(p.anni, 10) || 1), pct = Math.max(0, Math.min(100, Number(p.percentuale) || 0));
    var inizio = parseInt(p.annoInizio, 10) || a, i = a - inizio + 1, ok = i >= 1 && i <= anni;
    return { q: ok ? imp * pct / 100 / anni : 0, ok: ok, n: anni, i: i };
  }
  function righeRegistro(a) {
    var out = [], ini = new Date(a, 0, 1, 12), fin = new Date(a, 11, 31, 12);
    G.CONTI.forEach(function (c) {
      G.occurrences(c.id, ini, fin, { ignoreFilters: true }).forEach(function (o) {
        if (G.isDestRow(o)) return;
        var r = G.recordOfMeta({ kind: o.kind, src: o.src });
        if (!r || !isDetr(r) || hasAlimentatore(r)) return;
        var f = fxOf(r);
        out.push({
          fonte: 'registro', key: o.key, data: G.iso(o.data), descrizione: r.nome, importo: Math.abs(o.val),
          tipo: f.tipo || 'altro', metodo: metRec(r), intestatario: f.intestatario || '', dichiarante: f.dichiarante || '',
          quota: f.quota == null ? 100 : Number(f.quota), split: !!f.split,
          basePct: f.basePct == null ? 100 : Number(f.basePct), documento: f.documento || '', piano: null
        });
      });
    });
    return out;
  }
  function righeSolo(a) {
    return FX.spese.filter(function (s) { return quotaAnno(s, a).ok; }).map(function (s) {
      var q = quotaAnno(s, a);
      return {
        fonte: 'solo', key: s.id, data: s.data, descrizione: s.descrizione, importo: q.q,
        tipo: s.tipo || 'altro', metodo: s.metodo || '', intestatario: s.intestatario || '', dichiarante: s.dichiarante || '',
        quota: s.quota == null ? 100 : Number(s.quota), split: !!s.split, basePct: 100,
        documento: s.documento || '', piano: s.piano || null, idx: q.i, n: q.n, link: s.link || null
      };
    });
  }
  function tutteRighe(a) {
    var l = righeRegistro(a).concat(righeSolo(a));
    var ext = G.collect('fisco.rows', a);
    if (ext.length) l = l.concat(ext);
    var seen = {}, out = [];
    l.forEach(function (r) {
      var k = r.fonte + '|' + r.key;
      if (seen[k]) return;
      seen[k] = 1;
      if (r.link && r.link.id) {
        var dup = l.some(function (z) { return z !== r && z.fonte === 'registro' && String(z.key).indexOf(r.link.id) === 0; });
        if (dup) return;
      }
      out.push(r);
    });
    return out;
  }
  function duplicati(righe) {
    var out = [];
    for (var i = 0; i < righe.length; i++) {
      for (var j = i + 1; j < righe.length; j++) {
        var a = righe[i], b = righe[j];
        if (a.fonte === b.fonte) continue;
        if (Math.abs(Math.abs(a.importo) - Math.abs(b.importo)) > 0.02) continue;
        if (Math.abs(G.fromIso(a.data) - G.fromIso(b.data)) / 86400000 > 5) continue;
        out.push([a, b]);
      }
    }
    return out.slice(0, 20);
  }
  function calcola(a, forza) {
    if (!forza && FX.cache && FX.cache.anno === a) return FX.cache;
    var righe = tutteRighe(a), buckets = {}, prob = { noDoc: [], noTracc: [], noPers: [], doppio: [] };
    righe.forEach(function (r) {
      var t = tipo(r.tipo) || tipo('altro');
      var base = (Number(r.importo) || 0) * (r.basePct == null ? 100 : r.basePct) / 100;
      if (!r.dichiarante || !r.intestatario) prob.noPers.push(r);
      if (!r.documento) prob.noDoc.push(r);
      if (tracciabile(r.metodo) === false) prob.noTracc.push(r);
      var dic = r.dichiarante || '(da assegnare)';
      var parti = [{ dic: dic, pct: r.quota == null ? 100 : r.quota }];
      if (r.split && (r.quota == null ? 100 : r.quota) < 100) parti.push({ dic: altroDic(dic), pct: 100 - (r.quota == null ? 100 : r.quota) });
      parti.forEach(function (p) {
        var val = base * p.pct / 100;
        if (!val) return;
        var k = p.dic + '|' + t.id + '|' + (t.scope === 'persona' ? (r.intestatario || '?') : '_');
        if (!buckets[k]) buckets[k] = { dic: p.dic, tipo: t, pers: t.scope === 'persona' ? (r.intestatario || '') : '', lordo: 0, righe: [] };
        buckets[k].lordo += val;
        buckets[k].righe.push({ r: r, val: val });
      });
    });
    var groups = Object.keys(buckets).map(function (k) {
      var b = buckets[k], fr = Number(b.tipo.franchigia) || 0, tt = Number(b.tipo.tetto) || 0;
      var dopoFr = Math.max(0, b.lordo-fr), base = tt > 0 ? Math.min(dopoFr, tt) : dopoFr;
      return {
        dic: b.dic, tipo: b.tipo, pers: b.pers, lordo: b.lordo, franchigia: fr, dopoFr: dopoFr, tetto: tt, base: base,
        detrazione: base * (Number(b.tipo.aliquota) || 0) / 100, righe: b.righe, tagliato: tt > 0 && dopoFr > tt
      };
    });
    var perDic = {};
    groups.forEach(function (g) {
      if (!perDic[g.dic]) perDic[g.dic] = { lordo: 0, base: 0, detrazione: 0, groups: [] };
      perDic[g.dic].lordo += g.lordo;
      perDic[g.dic].base += g.base;
      perDic[g.dic].detrazione += g.detrazione;
      perDic[g.dic].groups.push(g);
    });
    Object.keys(perDic).forEach(function (d) { perDic[d].groups.sort(function (x, y) { return y.detrazione - x.detrazione; }); });
    G.S.spese.concat(G.S.movimenti).forEach(function (r) { if (hasAlimentatore(r) && isDetr(r)) prob.doppio.push(r); });
    var totDetr = Object.keys(perDic).reduce(function (s, d) { return s + perDic[d].detrazione; }, 0);
    var fp = fpCalcolo(a);
    FX.calcAt = new Date();
    FX.cache = {
      anno: a, righe: righe, groups: groups, perDic: perDic, totDetr: totDetr,
      totLordo: Object.keys(perDic).reduce(function (s, d) { return s + perDic[d].lordo; }, 0),
      fp: fp, beneficio: totDetr + fp.recupero, problemi: prob, dup: duplicati(righe)
    };
    return FX.cache;
  }
  function oraCalc() {
    if (!FX.calcAt) return '—';
    return FX.calcAt.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  }

  /* ---------- stili ---------- */
  function injectStyle() {
    if (document.getElementById('fx-style')) return;
    var s = document.createElement('style');
    s.id = 'fx-style';
    s.textContent = [
      'body.locked #fxHost{visibility:hidden!important;pointer-events:none!important}',
      '#fxHost .modal{position:fixed;inset:0;display:none;place-items:center;background:var(--scrim);-webkit-backdrop-filter:blur(6px);backdrop-filter:blur(6px);padding:16px}',
      '#fxHost .modal.open{display:grid}',
      '@media (max-width:600px){#fxHost .modal{padding:0;align-items:flex-end}}',
      '.tag.fx-d{color:var(--ok);border-style:solid;font-weight:700}',
      '.tag.fx-w{color:var(--warn);border-style:dashed}',
      '.tag.fx-fp{color:var(--violet);border-style:solid;font-weight:700}',
      '.fx-line{font-size:9.5px;display:block;color:var(--faint)}',
      '.fx-tabs{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:12px;border-bottom:1px solid var(--line);padding-bottom:8px}',
      '.fx-tabs button{font-size:12px;padding:6px 12px}',
      '.fx-tabs button.on{background:linear-gradient(135deg,var(--blue),var(--green));border-color:transparent;color:#fff;font-weight:700}',
      '.fx-year{display:flex;align-items:center;gap:10px;flex-wrap:wrap;background:linear-gradient(90deg,rgba(47,123,255,.12),rgba(139,92,246,.1));border:1px solid var(--line2);border-radius:12px;padding:8px 12px;margin-bottom:12px}',
      '.fx-year b{font-family:var(--disp);font-size:16px}',
      '.fx-year .sub{font-size:11px;color:var(--muted)}',
      '.fx-fresh{display:flex;align-items:center;gap:10px;flex-wrap:wrap;font-size:11px;color:var(--muted);background:var(--surface2);border:1px dashed var(--line2);border-radius:10px;padding:6px 10px;margin-bottom:10px}',
      '.fx-fresh b{color:var(--cyan);font-family:var(--mono)}',
      '.fx-stat{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin:10px 0}',
      '.fx-stat.five{grid-template-columns:repeat(5,1fr)}',
      '.fx-stat .t{background:var(--surface2);border:1px solid var(--line2);border-radius:10px;padding:8px 10px}',
      '.fx-stat .t small{display:block;font-size:9.5px;text-transform:uppercase;letter-spacing:.6px;color:var(--faint);font-weight:600}',
      '.fx-stat .t b{font-family:var(--disp);font-size:15px;font-variant-numeric:tabular-nums}',
      '.fx-row{display:grid;grid-template-columns:86px 1fr 104px 118px 124px 66px;gap:8px;align-items:center;border:1px solid var(--line);border-radius:10px;padding:7px 9px;margin-bottom:6px;background:var(--surface2);font-size:11.5px}',
      '.fx-row .d{font-family:var(--mono);font-size:10.5px;color:var(--muted)}',
      '.fx-row .nm{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600}',
      '.fx-row .nm small{display:block;font-weight:400;color:var(--faint);font-size:9.5px}',
      '.fx-row .v{text-align:right;font-family:var(--disp);font-weight:700}',
      '.fx-row .acts{display:flex;gap:4px;justify-content:flex-end}',
      '.fx-row.dup{border-color:rgba(255,176,32,.55);background:rgba(255,176,32,.08)}',
      '.fx-tb{width:100%;border-collapse:collapse;font-size:11.5px}',
      '.fx-tb th{text-align:left;padding:5px 7px;font-size:9.5px;text-transform:uppercase;letter-spacing:.6px;color:var(--faint);border-bottom:1px solid var(--line2)}',
      '.fx-tb td{padding:5px 7px;border-bottom:1px solid var(--line);font-variant-numeric:tabular-nums}',
      '.fx-tb td.n{text-align:right}',
      '.fx-tb tr:last-child td{border-bottom:0}',
      '.fx-tb .cut{color:var(--warn)}',
      '.fx-sec{border:1px solid var(--line2);border-radius:14px;padding:12px;margin-bottom:12px;background:linear-gradient(160deg,var(--surface),var(--surface2))}',
      '.fx-sec .hd{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:8px}',
      '.fx-sec .hd b{font-family:var(--disp);font-size:15px}',
      '.fx-sec .hd .tot{margin-left:auto;font-family:var(--disp);font-size:19px;font-weight:700;color:var(--ok)}',
      '.fx-mesi{display:grid;grid-template-columns:repeat(6,1fr);gap:6px;margin:8px 0}',
      '.fx-mesi .m{display:flex;flex-direction:column;gap:3px}',
      '.fx-mesi .m label{font-size:9px;text-transform:uppercase;color:var(--faint);font-weight:600}',
      '.fx-mesi .m input{padding:4px 6px;font-size:11.5px;border-radius:7px;width:100%}',
      '.fx-warn{border:1px solid rgba(255,176,32,.4);background:rgba(255,176,32,.08);border-radius:10px;padding:8px 10px;font-size:11.5px;color:var(--warn);margin-bottom:8px}',
      '.fx-ok{border:1px solid rgba(61,220,132,.4);background:rgba(61,220,132,.08);border-radius:10px;padding:8px 10px;font-size:11.5px;color:var(--ok);margin-bottom:8px}',
      '.fx-empty{padding:22px 12px;text-align:center;color:var(--faint);font-size:12px}',
      '.fx-bar{display:flex;gap:8px;align-items:center;flex-wrap:wrap;background:rgba(0,168,120,.1);border:1px solid rgba(0,168,120,.35);border-radius:12px;padding:7px 10px;margin-bottom:10px}',
      '.fx-kv{display:grid;grid-template-columns:1fr auto;gap:3px 10px;font-size:11.5px}',
      '.fx-kv span:nth-child(even){text-align:right;font-variant-numeric:tabular-nums;font-weight:600}',
      '.fx-pers{display:grid;grid-template-columns:1fr 150px 34px;gap:8px;align-items:center;margin-bottom:6px}',
      '.fx-tipo{display:grid;grid-template-columns:1fr 74px 92px 92px 128px 34px;gap:8px;align-items:center;margin-bottom:6px}',
      '.fx-scag{display:grid;grid-template-columns:1fr 110px 34px;gap:8px;align-items:center;margin-bottom:6px}',
      '.fx-tipo.head,.fx-pers.head,.fx-scag.head{font-size:9px;text-transform:uppercase;letter-spacing:.6px;color:var(--faint);font-weight:600}',
      '.fx-q{display:flex;flex-wrap:wrap;gap:5px;margin-top:6px}',
      '.fx-q span{font-size:10px;font-family:var(--mono);padding:2px 7px;border-radius:999px;border:1px solid var(--line2);background:var(--surface)}',
      '.fx-q span.pass{color:var(--faint);text-decoration:line-through}',
      '.fx-q span.cur{color:var(--ok);border-color:var(--ok)}',
      '.fx-sw{display:flex;align-items:center;justify-content:space-between;gap:10px;width:100%}',
      '@media (max-width:820px){.fx-row{grid-template-columns:80px 1fr 96px}.fx-row .fx-c1,.fx-row .fx-c2,.fx-row .acts{grid-column:2/-1}.fx-tipo{grid-template-columns:1fr 70px 34px}.fx-tipo .fx-t2{grid-column:1/-1}.fx-tipo.head{display:none}.fx-stat,.fx-stat.five{grid-template-columns:1fr 1fr}.fx-mesi{grid-template-columns:repeat(3,1fr)}}'
    ].join('\n');
    document.head.appendChild(s);
  }

  /* ---------- shell ---------- */
  function shell() {
    var tabs = [['spese', 'Spese solo-730'], ['fondo', 'Fondo pensione'], ['riepilogo', 'Riepilogo'], ['regole', 'Persone e regole']];
    var body = FX.tab === 'spese' ? tabSpese() : FX.tab === 'fondo' ? tabFondo() : FX.tab === 'riepilogo' ? tabRiep() : tabRegole();
    return '<div class="modal" id="mFx"><div class="mcard wide">' +
      '<h2>730 · dichiarazione ' + annoDich() + ' su spese ' + FX.anno + ' <button class="icon x" data-close>x</button></h2>' +
      '<div class="fx-year"><span class="lbl">Anno spese</span><select id="fxAnno">' + anniOpts(FX.anno) + '</select>' +
      '<b>→ ' + annoDich() + '</b><span class="sub">le spese pagate nel ' + FX.anno + ' si dichiarano nel ' + annoDich() + '. Filtri e scaglioni lavorano su questo anno.</span>' +
      '<span style="flex:1"></span><button class="mini" id="fxUndo">Annulla</button></div>' +
      '<div class="fx-tabs">' + tabs.map(function (t) { return '<button class="' + (FX.tab === t[0] ? 'on' : '') + '" data-tab="' + t[0] + '">' + t[1] + '</button>'; }).join('') + '</div>' +
      body + '<div class="mfoot"><button class="primary" data-close>Chiudi</button></div></div></div>';
  }

  /* ---------- spese ---------- */
  function speseFiltrate() {
    var l = FX.spese.slice();
    if (FX.q) {
      var q = FX.q.toLowerCase();
      l = l.filter(function (s) { return String(s.descrizione).toLowerCase().indexOf(q) >= 0 || String(s.documento || '').toLowerCase().indexOf(q) >= 0; });
    }
    if (FX.filtroTipo !== 'tutti') l = l.filter(function (s) { return (s.tipo || 'altro') === FX.filtroTipo; });
    if (FX.filtroPersona !== 'tutti') l = l.filter(function (s) { return s.intestatario === FX.filtroPersona || s.dichiarante === FX.filtroPersona; });
    var cmp = {
      'data-desc': function (a, b) { return a.data < b.data ? 1 : -1; },
      'data-asc': function (a, b) { return a.data > b.data ? 1 : -1; },
      'imp-desc': function (a, b) { return Math.abs(b.importo) - Math.abs(a.importo); },
      'nome': function (a, b) { return String(a.descrizione).localeCompare(String(b.descrizione)); }
    }[FX.sort];
    return l.sort(cmp);
  }
  function dupRegistro(s) {
    var out = [], d = G.fromIso(s.data), imp = Math.abs(Number(s.importo) || 0), nm = String(s.descrizione).toLowerCase().slice(0, 6);
    G.S.movimenti.forEach(function (m) {
      if (Math.abs(G.fromIso(m.data) - d) <= 5 * 86400000 && Math.abs(Math.abs(m.importo) - imp) < 0.02 && String(m.nome).toLowerCase().indexOf(nm) >= 0) {
        out.push({ id: m.id, nome: m.nome, data: m.data });
      }
    });
    return out;
  }
  function tabSpese() {
    if (FX.editing !== null) return formSpesa();
    var l = speseFiltrate();
    var tot = l.reduce(function (a, s) { return a + (Number(s.importo) || 0); }, 0);
    var totAnno = l.reduce(function (a, s) { return a + quotaAnno(s, FX.anno).q; }, 0);
    var rows = l.map(function (s) {
      var q = quotaAnno(s, FX.anno), tr = tracciabile(s.metodo), dup = s.link ? [] : dupRegistro(s), f = '';
      if (!s.documento) f += ' <span class="tag fx-w">doc?</span>';
      if (tr === false) f += ' <span class="tag fx-w">contanti</span>';
      if (!s.intestatario || !s.dichiarante) f += ' <span class="tag fx-w">persone?</span>';
      if (dup.length) f += ' <span class="tag fx-w">doppio?</span>';
      if (s.link) f += ' <span class="tag fx-d">collegata</span>';
      if (s.piano && s.piano.on) f += ' <span class="tag fx-d">' + q.i + '/' + q.n + '</span>';
      return '<div class="fx-row' + (dup.length ? ' dup' : '') + '" data-sid="' + G.esc(s.id) + '">' +
        '<span class="d">' + G.dmy(G.fromIso(s.data)) + '</span>' +
        '<span class="nm">' + G.esc(s.descrizione) + f + '<small>' + G.esc(nomeTipo(s.tipo)) + (s.metodo ? ' · ' + G.esc(s.metodo) : '') + '</small></span>' +
        '<span class="v">' + G.money(s.importo) + (s.piano && s.piano.on ? '<br><small style="font-size:9px;color:var(--info)">' + FX.anno + ': ' + G.money(q.q) + '</small>' : '') + '</span>' +
        '<span class="fx-c1" style="font-size:11px">' + G.esc(nomePersona(s.intestatario)) + '</span>' +
        '<span class="fx-c2" style="font-size:11px">' + G.esc(nomePersona(s.dichiarante)) + (s.quota < 100 ? ' ' + s.quota + '%' : '') + '</span>' +
        '<span class="acts"><button class="mini fx-edit">✎</button><button class="mini fx-dup">⧉</button><button class="mini danger fx-del">🗑</button></span></div>';
    }).join('');
    return '<p class="fx-ok">Sezione con vita propria: non compare nel registro, non muove i saldi, non entra nei totali del mese. Serve solo al calcolo fiscale.</p>' +
      '<div class="fx-stat"><div class="t"><small>Spese registrate</small><b>' + G.fmtInt(FX.spese.length) + '</b></div>' +
      '<div class="t"><small>Filtrate</small><b>' + G.fmtInt(l.length) + '</b></div>' +
      '<div class="t"><small>Importo filtrato</small><b>' + G.money(tot) + '</b></div>' +
      '<div class="t"><small>Quota ' + FX.anno + '</small><b class="pos">' + G.money(totAnno) + '</b></div></div>' +
      '<div class="fx-bar"><button class="primary" id="fxNew">Nuova spesa</button>' +
      '<button id="fxExp">Esporta CSV</button><span style="flex:1"></span>' +
      '<button class="mini" data-tab="riepilogo">Vai al riepilogo</button></div>' +
      '<div class="an-controls"><div class="search" style="max-width:200px"><span class="mag">⌕</span><input type="text" id="fxQ" value="' + G.esc(FX.q) + '" placeholder="Cerca…"></div>' +
      '<span class="lbl">Tipo</span><select id="fxFT">' + opts([['tutti', 'Tutti']].concat(FX.tipi.map(function (t) { return [t.id, t.nome]; })), FX.filtroTipo, '') + '</select>' +
      '<span class="lbl">Persona</span><select id="fxFP">' + opts([['tutti', 'Tutti']].concat(FX.persone.map(function (p) { return [p.id, p.nome]; })), FX.filtroPersona, '') + '</select>' +
      '<span class="lbl">Ordina</span><select id="fxSort">' + opts([['data-desc', 'Data ↓'], ['data-asc', 'Data ↑'], ['imp-desc', 'Importo ↓'], ['nome', 'A–Z']], FX.sort, '') + '</select>' +
      '<button class="mini" id="fxReset">Reset</button></div>' +
      '<div style="max-height:42vh;overflow-y:auto">' + (rows || '<div class="fx-empty">Nessuna spesa solo-730.</div>') + '</div>';
  }
  function formSpesa() {
    var s = FX.editing && FX.editing !== 'new' ? FX.spese.find(function (x) { return x.id === FX.editing; }) : null;
    s = s || { data: G.iso(new Date(FX.anno, 11, 15)), descrizione: '', importo: '', tipo: '', metodo: 'Bonifico', intestatario: '', dichiarante: '', quota: 100, split: true, documento: '', note: '', piano: { on: false, percentuale: 50, anni: 10, annoInizio: FX.anno }, link: null };
    var p = s.piano || { on: false, percentuale: 50, anni: 10, annoInizio: FX.anno }, dup = s.id ? dupRegistro(s) : [];
    return '<h3 style="font-family:var(--disp);font-size:15px;margin-bottom:8px">' + (s.id ? 'Modifica spesa' : 'Nuova spesa') + ' · anno ' + FX.anno + '</h3>' +
      (dup.length ? '<div class="fx-warn">Possibile doppione: nel registro c e ' + G.esc(dup[0].nome) + ' del ' + G.dmy(G.fromIso(dup[0].data)) + ' con importo simile. Collega la riga per contarla una volta sola.</div>' : '') +
      '<div class="fgrid"><div class="field full"><label>Descrizione</label><input type="text" id="fxSDesc" value="' + G.esc(s.descrizione) + '" placeholder="Es. Bonifico dentista"></div>' +
      '<div class="field"><label>Data pagamento</label><input type="date" id="fxSData" value="' + G.esc(s.data) + '"></div>' +
      '<div class="field"><label>Importo totale (€)</label><input type="number" id="fxSImp" step="0.01" value="' + G.esc(s.importo) + '"></div>' +
      '<div class="field"><label>Tipo detrazione</label><select id="fxSTipo">' + tipiOpts(s.tipo) + '</select></div>' +
      '<div class="field"><label>Metodo</label><select id="fxSMet">' + metOpts(s.metodo) + '</select></div>' +
      '<div class="field"><label>Intestatario della spesa</label><select id="fxSInt">' + persOpts(s.intestatario) + '</select></div>' +
      '<div class="field"><label>Chi la scarica</label><select id="fxSDic">' + dicOpts(s.dichiarante) + '</select></div>' +
      '<div class="field"><label>Quota al dichiarante (%)</label><input type="number" id="fxSQuota" min="1" max="100" value="' + (s.quota == null ? 100 : s.quota) + '"></div>' +
      '<div class="field"><label>Documento</label><input type="text" id="fxSDoc" value="' + G.esc(s.documento || '') + '"></div>' +
      '<div class="field full"><label>Note</label><input type="text" id="fxSNote" value="' + G.esc(s.note || '') + '"></div></div>' +
      '<label class="switch fx-sw" style="margin:10px 0"><span class="sl">La quota restante va all altro dichiarante</span><input type="checkbox" id="fxSSplit"' + (s.split === false ? '' : ' checked') + '><span class="track"></span></label>' +
      '<div class="hr"></div><label class="switch fx-sw"><span class="sl"><b>Detrazione ripartita in piu anni</b></span><input type="checkbox" id="fxSPlanOn"' + (p.on ? ' checked' : '') + '><span class="track"></span></label>' +
      '<div class="fgrid" style="margin-top:8px">' +
      '<div class="field"><label>Percentuale detraibile (%)</label><input type="number" id="fxSPlanPct" min="1" max="100" value="' + (p.percentuale == null ? 50 : p.percentuale) + '"></div>' +
      '<div class="field"><label>Quote annuali</label><input type="number" id="fxSPlanAnni" min="1" max="20" value="' + (p.anni == null ? 10 : p.anni) + '"></div>' +
      '<div class="field"><label>Anno prima quota</label><select id="fxSPlanAnno">' + anniOpts(p.annoInizio || FX.anno) + '</select></div>' +
      '<div class="field"><label>Quota annua</label><div id="fxSPlanQ" style="font-family:var(--disp);font-size:17px;font-weight:700;padding:6px 0">—</div></div></div>' +
      '<div id="fxSPlanRows"></div>' +
      '<p class="note" style="margin-top:8px">20.000 € al 50% in 10 anni → 1.000 € l anno. La quota del ' + FX.anno + ' entra nella dichiarazione ' + annoDich() + '.</p>' +
      (s.link ? '<p class="fx-ok" style="margin-top:8px">Collegata a una voce del registro: contata una volta sola.</p>' : '') +
      '<div class="mfoot" style="justify-content:flex-start">' +
      (dup.length && !s.link ? '<button id="fxSLink" data-id="' + G.esc(dup[0].id) + '">Collega al registro</button>' : '') +
      (s.link ? '<button id="fxSUnlink">Scollega</button>' : '') +
      '<button id="fxSCancel">Annulla</button><button class="primary" id="fxSalvaSpesa">Salva</button></div>';
  }

  /* ---------- fondo ---------- */
  function tabFondo() {
    var a = FX.anno, x = fpAnno(a), c = fpCalcolo(a), rd = redditoAnno(a);
    var voceOpts = G.S.spese.map(function (s) { return [s.id, s.nome + ' · ' + s.banca + '-' + s.conto]; });
    var ex = fpExtra(a).map(function (v) {
      return '<div class="fx-row" data-fpid="' + G.esc(v.id) + '"><span class="d">' + G.dmy(G.fromIso(v.data)) + '</span>' +
        '<span class="nm">' + G.esc(v.nota || 'Versamento aggiuntivo') + '</span><span class="v">' + G.money(v.imp) + '</span>' +
        '<span class="fx-c1"></span><span class="fx-c2"></span>' +
        '<span class="acts"><button class="mini danger fp-del">🗑</button></span></div>';
    }).join('');
    var mesi = G.MESI.map(function (m, i) {
      var v = x.mesi[i];
      return '<div class="m"><label>' + m.slice(0, 3) + '</label><input type="number" class="fp-mese" data-i="' + i + '" step="0.01" value="' + (v == null ? '' : v) + '" placeholder="—"></div>';
    }).join('');
    var sim = fpSimula(a, FX.fpSim || 0);
    return '<p class="note">Il fondo pensione e una <b>deduzione</b>: abbatte il reddito imponibile, non l imposta. Il recupero si calcola con gli scaglioni di questo anno e resta separato dalle detrazioni. Il versamento base viene preso dalla voce collegata per ID: se la rinomini, il legame resta.</p>' +
      '<div class="fgrid"><div class="field"><label>Voce base mensile</label><select id="fpVoce">' + opts(voceOpts, FX.fp.voceId, '— nessuna —') + '</select></div>' +
      '<div class="field"><label>Intestatario</label><select id="fpInt">' + persOpts(x.int) + '</select></div>' +
      '<div class="field"><label>Chi scarica</label><select id="fpDic">' + dicOpts(x.dic) + '</select></div>' +
      '<div class="field"><label>Tetto deducibilita ' + a + ' (€)</label><input type="number" id="fpTetto" step="0.01" value="' + x.tetto + '"></div></div>' +
      (c.base.n ? '<p class="fx-ok">Base automatica: <b>' + G.esc(c.base.nome) + '</b> · ' + G.fmtInt(c.base.n) + ' versamenti nel ' + a + ' · ' + G.money(c.base.tot) + '</p>'
        : '<div class="fx-warn">Nessuna voce collegata o nessun versamento nell anno: scegli la voce qui sopra.</div>') +
      '<div class="an-sub">Reddito ' + a + ' · mese per mese</div><div class="fx-mesi">' + mesi + '</div>' +
      '<div class="fgrid"><div class="field"><label>Totale annuo confermato (vuoto = somma dei mesi)</label><input type="number" id="fpOverride" step="0.01" value="' + (x.override == null ? '' : x.override) + '" placeholder="' + rd.val + '"></div>' +
      '<div class="field"><label>Contributo datore lavoro (annuo)</label><input type="number" id="fpDatore" step="0.01" value="' + (x.datore || 0) + '"></div>' +
      '<div class="field"><label>di cui TFR conferito (escluso dal tetto)</label><input type="number" id="fpTfr" step="0.01" value="' + (x.tfr || 0) + '"></div>' +
      '<div class="field"><label>Stato reddito</label><div style="padding:6px 0;font-size:12px">' +
      (rd.consolidato ? '<b class="pos">consolidato</b>' : '<b class="tra">provvisorio · ' + rd.mesi + '/12 mesi</b>') + '</div></div></div>' +
      '<div class="fx-stat five"><div class="t"><small>Versato</small><b>' + G.money(c.versato) + '</b></div>' +
      '<div class="t"><small>Base deducibile</small><b>' + G.money(c.lordo) + '</b></div>' +
      '<div class="t"><small>Deducibile (tetto)</small><b class="' + (c.eccedenza ? 'tra' : 'pos') + '">' + G.money(c.deducibile) + '</b></div>' +
      '<div class="t"><small>Reddito / aliquota</small><b>' + G.money(c.reddito) + ' · ' + c.aliquota + '%</b></div>' +
      '<div class="t"><small>Recupero a scaglioni</small><b class="pos">' + G.money(c.recupero) + '</b></div></div>' +
      (c.eccedenza ? '<div class="fx-warn">' + G.money(c.eccedenza) + ' superano il tetto di ' + G.money(c.tetto) + ': su quella parte non recuperi nulla.</div>' : '') +
      '<div class="fx-sec"><div class="hd"><b>Perche a scaglioni</b><span class="tot">' + G.money(c.recupero) + '</span></div>' +
      '<div class="fx-kv"><span>Con aliquota marginale secca (' + c.aliquota + '%)</span><span>' + G.money(c.recuperoSecco) + '</span>' +
      '<span>Con abbattimento reale degli scaglioni</span><span class="pos">' + G.money(c.recupero) + '</span>' +
      '<span>Differenza</span><span class="' + (c.recuperoSecco > c.recupero ? 'tra' : '') + '">' + G.money(c.recuperoSecco - c.recupero) + '</span></div>' +
      '<p class="note" style="margin-top:8px">La deduzione abbatte il reddito dall alto: se attraversa due scaglioni, una parte esce al 33% e una al 23%. Il calcolo secco sovrastima. Gli scaglioni di questo anno si modificano in Persone e regole.</p></div>' +
      '<div class="an-sub">Simulatore versamento aggiuntivo</div>' +
      '<div class="fgrid"><div class="field"><label>Se verso altri (€)</label><input type="number" id="fpSim" step="0.01" min="0" value="' + (FX.fpSim || 0) + '"></div>' +
      '<div class="field"><label>Manca al tetto</label><div style="padding:6px 0;font-family:var(--disp);font-weight:700">' + G.money(c.mancaTetto) + '</div></div></div>' +
      '<div class="fx-stat"><div class="t"><small>Nuovo versato</small><b>' + G.money(sim.versato) + '</b></div>' +
      '<div class="t"><small>Nuovo deducibile</small><b>' + G.money(sim.deducibile) + '</b></div>' +
      '<div class="t"><small>Recupero in piu</small><b class="' + (sim.delta > 0 ? 'pos' : 'tra') + '">' + G.money(sim.delta) + '</b></div>' +
      '<div class="t"><small>Parte che non recupera</small><b class="' + (sim.inutile ? 'tra' : 'pos') + '">' + G.money(sim.inutile) + '</b></div></div>' +
      (sim.inutile > 0 ? '<div class="fx-warn">Oltre il tetto, versare di piu non produce recupero: ' + G.money(sim.inutile) + ' resterebbero senza beneficio fiscale.</div>' : '') +
      '<div class="an-sub">Versamenti aggiuntivi ' + a + '</div>' +
      '<div class="fgrid"><div class="field"><label>Data</label><input type="date" id="fpExData" value="' + G.iso(new Date(a, 11, 15)) + '"></div>' +
      '<div class="field"><label>Importo (€)</label><input type="number" id="fpExImp" step="0.01" placeholder="500,00"></div>' +
      '<div class="field"><label>Nota</label><input type="text" id="fpExNota" placeholder="Es. premio aziendale"></div>' +
      '<div class="field"><label>&nbsp;</label><button class="primary" id="fpExAdd" style="width:100%">Aggiungi</button></div></div>' +
      '<div style="max-height:22vh;overflow-y:auto">' + (ex || '<div class="fx-empty">Nessun versamento aggiuntivo nel ' + a + '.</div>') + '</div>' +
      '<div class="an-sub">Storico per anno</div>' + storicoFp();
  }
  function storicoFp() {
    var anni = Object.keys(FX.fp.anni).sort();
    if (!anni.length) return '<div class="fx-empty">Nessuno storico: compila l anno corrente.</div>';
    var rows = anni.map(function (a) {
      var c = fpCalcolo(parseInt(a, 10));
      return '<tr><td>' + a + ' → ' + (parseInt(a, 10) + 1) + '</td><td class="n">' + G.money(c.versato) + '</td>' +
        '<td class="n">' + G.money(c.deducibile) + '</td><td class="n">' + G.money(c.reddito) + '</td>' +
        '<td class="n">' + c.aliquota + '%</td><td class="n"><b class="pos">' + G.money(c.recupero) + '</b></td>' +
        '<td class="n">' + (c.consolidato ? 'consolidato' : 'provvisorio') + '</td></tr>';
    }).join('');
    return '<div style="overflow-x:auto"><table class="fx-tb"><tr><th>Anno spese → dich.</th><th class="n">Versato</th><th class="n">Deducibile</th><th class="n">Reddito</th><th class="n">Aliq.</th><th class="n">Recupero</th><th class="n">Stato</th></tr>' + rows + '</table></div>';
  }

  /* ---------- riepilogo ---------- */
  function tabRiep() {
    var c = calcola(FX.anno, true);
    var dics = Object.keys(c.perDic);
    var blocks = dics.map(function (d) {
      var b = c.perDic[d];
      var rows = b.groups.map(function (g) {
        return '<tr><td>' + G.esc(g.tipo.nome) + (g.pers ? '<br><small style="color:var(--faint)">' + G.esc(nomePersona(g.pers)) + '</small>' : '') + '</td>' +
          '<td class="n">' + G.money(g.lordo) + '</td><td class="n">' + (g.franchigia ? G.money(g.franchigia) : '—') + '</td>' +
          '<td class="n' + (g.tagliato ? ' cut' : '') + '">' + (g.tetto ? G.money(g.tetto) : '—') + '</td>' +
          '<td class="n">' + G.money(g.base) + '</td><td class="n">' + g.tipo.aliquota + '%</td>' +
          '<td class="n"><b class="pos">' + G.money(g.detrazione) + '</b></td></tr>';
      }).join('');
      return '<div class="fx-sec"><div class="hd"><b>' + G.esc(nomePersona(d)) + '</b>' +
        '<span class="note" style="padding:3px 8px">' + G.fmtInt(b.groups.length) + ' gruppi</span>' +
        '<span class="tot">' + G.money(b.detrazione) + '</span></div>' +
        '<div style="overflow-x:auto"><table class="fx-tb"><tr><th>Tipo / intestatario</th><th class="n">Speso</th><th class="n">Franchigia</th><th class="n">Tetto</th><th class="n">Base</th><th class="n">Aliq.</th><th class="n">Detrazione</th></tr>' + rows + '</table></div></div>';
    }).join('');
    var fp = c.fp;
    var fpBlock = '<div class="fx-sec"><div class="hd"><b>Deduzioni · fondo pensione</b>' +
      '<span class="note" style="padding:3px 8px">' + G.esc(nomePersona(fp.int)) + ' → ' + G.esc(nomePersona(fp.dic)) + '</span>' +
      '<span class="tot">' + G.money(fp.recupero) + '</span></div>' +
      '<div class="fx-kv"><span>Versato nell anno (base + aggiuntivi)</span><span>' + G.money(fp.versato) + '</span>' +
      (fp.datore ? '<span>Contributo datore</span><span>' + G.money(fp.datore) + '</span>' : '') +
      (fp.tfr ? '<span>TFR escluso dal tetto</span><span>-' + G.money(fp.tfr) + '</span>' : '') +
      '<span>Tetto deducibilita</span><span>' + G.money(fp.tetto) + '</span>' +
      '<span>Deducibile dall imponibile</span><span>' + G.money(fp.deducibile) + '</span>' +
      '<span>Reddito · aliquota marginale</span><span>' + G.money(fp.reddito) + ' · ' + fp.aliquota + '%</span>' +
      '<span><b>Recupero a scaglioni</b></span><span class="pos"><b>' + G.money(fp.recupero) + '</b></span></div>' +
      (fp.eccedenza ? '<p class="fx-warn" style="margin-top:8px">' + G.money(fp.eccedenza) + ' oltre il tetto: nessun recupero su quella parte.</p>' : '') +
      '<p class="note" style="margin-top:8px">Non si somma alle detrazioni: abbatte l imponibile, non l imposta. Il beneficio e gia espresso in euro di minore imposta.</p></div>';
    var pr = c.problemi, warns = '';
    if (pr.doppio.length) warns += '<div class="fx-warn"><b>' + pr.doppio.length + ' voci hanno il flag 730 e anche un alimentatore dedicato</b> (piano, dettaglio o fondo pensione): la rata verrebbe contata insieme al suo contenuto. Apri il dettaglio della voce e togli il flag.<br>' +
      pr.doppio.map(function (r) { return G.esc(r.nome); }).join(' · ') + '</div>';
    if (pr.noPers.length) warns += '<div class="fx-warn">' + G.fmtInt(pr.noPers.length) + ' righe senza intestatario o dichiarante: fuori dal calcolo finche non le assegni.</div>';
    if (pr.noTracc.length) warns += '<div class="fx-warn">' + G.fmtInt(pr.noTracc.length) + ' righe in contanti: escluse dalla detrazione.</div>';
    if (pr.noDoc.length) warns += '<div class="fx-warn">' + G.fmtInt(pr.noDoc.length) + ' righe senza documento: da completare prima dell invio.</div>';
    if (c.dup.length) warns += '<div class="fx-warn"><b>' + c.dup.length + ' possibili duplicati tra fonti diverse:</b><br>' +
      c.dup.slice(0, 6).map(function (p) {
        return G.esc(p[0].descrizione) + ' (' + G.esc(FONTI[p[0].fonte] || p[0].fonte) + ' ' + G.dmy(G.fromIso(p[0].data)) + ') ↔ ' +
          G.esc(p[1].descrizione) + ' (' + G.esc(FONTI[p[1].fonte] || p[1].fonte) + ' ' + G.dmy(G.fromIso(p[1].data)) + ')';
      }).join('<br>') + '</div>';
    var fonti = {};
    c.righe.forEach(function (r) { fonti[r.fonte] = (fonti[r.fonte] || 0) + 1; });
    var ft = Object.keys(fonti).map(function (k) { return (FONTI[k] || k) + ' ' + G.fmtInt(fonti[k]); }).join(' · ');
    var stato = navigator.onLine ? (G.cloud && G.cloud.on ? 'locale + cloud' : 'solo locale') : 'offline · dati locali';
    return '<div class="fx-fresh">Calcolato alle <b>' + oraCalc() + '</b> · ' + G.fmtInt(c.righe.length) + ' righe da ' + Object.keys(fonti).length + ' fonti · ' + stato +
      '<span style="flex:1"></span><button class="mini primary" id="fxRecalc">Ricalcola ora</button></div>' +
      '<div class="fx-stat five"><div class="t"><small>Anno spese</small><b>' + FX.anno + '</b></div>' +
      '<div class="t"><small>Dichiarazione</small><b>' + annoDich() + '</b></div>' +
      '<div class="t"><small>Detrazioni</small><b class="pos">' + G.money(c.totDetr) + '</b></div>' +
      '<div class="t"><small>Deduzioni (recupero)</small><b class="pos">' + G.money(fp.recupero) + '</b></div>' +
      '<div class="t"><small>Beneficio complessivo</small><b class="pos">' + G.money(c.beneficio) + '</b></div></div>' +
      '<p class="note">Fonti unite: ' + ft + '. Le righe collegate al registro sono contate una volta sola. Le voci con piano, dettaglio o fondo pensione non entrano due volte.</p>' +
      warns +
      '<div class="an-sub">Detrazioni · abbattono l imposta</div>' +
      (blocks || '<div class="fx-empty">Nessuna spesa detraibile per il ' + FX.anno + '.</div>') +
      '<div class="an-sub">Deduzioni · abbattono l imponibile</div>' + fpBlock +
      '<div class="fx-bar"><button class="primary" id="fxRExp">Esporta riepilogo</button>' +
      '<button id="fxRDet">Esporta dettaglio righe</button>' +
      '<button class="mini" data-tab="fondo">Apri fondo pensione</button>' +
      '<button class="mini" data-tab="spese">Apri spese</button></div>' +
      '<p class="fx-warn">Quella mostrata e la detrazione potenziale e il recupero da deduzione, non il rimborso che arrivera: dipende dalla capienza IRPEF e dagli altri redditi. Aliquote, tetti e franchigie vanno verificati per l anno.</p>';
  }

  /* ---------- regole ---------- */
  function tabRegole() {
    var pers = FX.persone.map(function (p) {
      return '<div class="fx-pers" data-pid="' + G.esc(p.id) + '"><input type="text" class="fx-pn" value="' + G.esc(p.nome) + '">' +
        '<select class="fx-pr">' + opts([['dichiarante', 'Dichiarante'], ['carico', 'Familiare a carico']], p.ruolo, '') + '</select>' +
        '<button class="icon danger fx-pdel">x</button></div>';
    }).join('');
    var tipi = FX.tipi.map(function (t) {
      return '<div class="fx-tipo" data-tid="' + G.esc(t.id) + '"><input type="text" class="fx-tn" value="' + G.esc(t.nome) + '">' +
        '<input type="number" class="fx-ta" step="1" min="0" max="100" value="' + t.aliquota + '">' +
        '<input type="number" class="fx-tt fx-t2" step="0.01" min="0" value="' + t.tetto + '">' +
        '<input type="number" class="fx-tf fx-t2" step="0.01" min="0" value="' + t.franchigia + '">' +
        '<select class="fx-ts fx-t2">' + opts([['persona', 'Per intestatario'], ['dichiarazione', 'Per dichiarazione']], t.scope, '') + '</select>' +
        '<button class="icon danger fx-tdel">x</button></div>';
    }).join('');
    var sc = scaglioni(FX.anno).map(function (s, i) {
      return '<div class="fx-scag" data-si="' + i + '"><input type="number" class="fx-sf" step="0.01" value="' + s.fino + '" placeholder="fino a €">' +
        '<input type="number" class="fx-sa" step="1" min="0" max="100" value="' + s.al + '" placeholder="aliquota %">' +
        '<button class="icon danger fx-sdel">x</button></div>';
    }).join('');
    return '<p class="note">Intestatario e dichiarante sono due cose diverse: una visita di Camilla puo essere scaricata da Matteo. Aliquote, tetti e franchigie cambiano per norma. Gli <b>scaglioni sono per anno</b>: quelli qui sotto valgono per il ' + FX.anno + ', gli altri anni conservano i propri.</p>' +
      '<div class="an-sub">Persone</div><div class="fx-pers head"><span>Nome</span><span>Ruolo</span><span></span></div>' + pers +
      '<div class="mfoot" style="justify-content:flex-start"><button class="primary" id="fxPAdd">Persona</button><button id="fxPSave">Salva persone</button></div>' +
      '<div class="an-sub">Tipi di detrazione</div>' +
      '<div class="fx-tipo head"><span>Tipo</span><span>Aliq. %</span><span>Tetto €</span><span>Franch. €</span><span>Ambito</span><span></span></div>' +
      '<div style="max-height:28vh;overflow-y:auto">' + tipi + '</div>' +
      '<div class="mfoot" style="justify-content:flex-start"><button id="fxTAdd">Tipo</button><button id="fxTSave">Salva tipi</button><button id="fxTReset">Standard</button></div>' +
      '<div class="an-sub">Scaglioni IRPEF per il ' + FX.anno + ' (deduzione fondo pensione)</div>' +
      '<div class="fx-scag head"><span>Fino a €</span><span>Aliquota %</span><span></span></div>' + sc +
      '<div class="mfoot" style="justify-content:flex-start"><button id="fxScAdd">Aggiungi scaglione</button>' +
      '<button class="primary" id="fxScSave">Salva scaglioni ' + FX.anno + '</button>' +
      '<button id="fxScStd">Standard per questo anno</button>' +
      '<button id="fxScCopy">Copia dall anno precedente</button></div>';
  }

  /* ---------- hook ---------- */
  G.on('row.tags', function (o) {
    var r = G.recordOfMeta({ kind: o.kind, src: o.src });
    if (!r) return [];
    if (r.id === FX.fp.voceId) return ['<span class="tag fx-fp" title="Alimenta il fondo pensione: deduzione, non detrazione">FP</span>'];
    if (!isDetr(r)) return [];
    var f = fxOf(r), t = tipo(f.tipo);
    var ok = f.intestatario && f.dichiarante && tracciabile(metRec(r)) !== false && !hasAlimentatore(r);
    return ['<span class="tag ' + (ok ? 'fx-d' : 'fx-w') + '" title="' + G.esc(t ? t.nome : 'Detraibile') + ' · ' + (t ? t.aliquota : 19) + '%' + (ok ? '' : ' — dati incompleti o doppio conteggio') + '">730</span>'];
  });
  G.on('row.extra', function (o) {
    var r = G.recordOfMeta({ kind: o.kind, src: o.src });
    if (!r) return [];
    if (r.id === FX.fp.voceId) return ['<small class="fx-line">fondo pensione · deduzione a scaglioni nel 730</small>'];
    if (!isDetr(r)) return [];
    var f = fxOf(r), b = [];
    if (f.intestatario) b.push(G.esc(nomePersona(f.intestatario)));
    if (f.dichiarante) b.push(G.esc(nomePersona(f.dichiarante)) + (f.quota != null && f.quota < 100 ? ' ' + f.quota + '%' : ''));
    b.push(f.documento ? G.esc(f.documento) : '<span style="color:var(--warn)">documento mancante</span>');
    if (hasAlimentatore(r)) b.push('<span style="color:var(--warn)">doppio conteggio: togli il flag</span>');
    return ['<small class="fx-line">' + b.join(' · ') + '</small>'];
  });
  G.on('analysis.groups', function () { return [['fx-int', 'Intestatario 730'], ['fx-dic', 'Dichiarante 730'], ['fx-tipo', 'Tipo detrazione']]; });
  G.on('analysis.key', function (o, g) {
    if (['fx-int', 'fx-dic', 'fx-tipo'].indexOf(g) < 0) return null;
    var r = G.recordOfMeta({ kind: o.kind, src: o.src });
    if (r && r.id === FX.fp.voceId) return g === 'fx-tipo' ? 'Fondo pensione (deduzione)' : '(fondo pensione)';
    if (!r || !isDetr(r)) return '(non detraibile)';
    var f = fxOf(r);
    if (g === 'fx-int') return f.intestatario ? nomePersona(f.intestatario) : '(da assegnare)';
    if (g === 'fx-dic') return f.dichiarante ? nomePersona(f.dichiarante) : '(da assegnare)';
    return nomeTipo(f.tipo || 'altro');
  });
  G.on('analysis.tiles', function () {
    var c = calcola(FX.anno, false);
    return '<div class="an-tile"><small>Beneficio ' + FX.anno + '</small><b class="pos">' + G.money(c.beneficio) + '</b></div>';
  });
  G.on('csv.columns', function () { return ['Detraibile730', 'TipoDetrazione', 'Intestatario730', 'Dichiarante730', 'Quota730', 'Documento730']; });
  G.on('csv.values', function (r) {
    var f = fxOf(r);
    if (!f || !f.on) return ['', '', '', '', '', ''];
    return ['Si', nomeTipo(f.tipo || 'altro'), f.intestatario ? nomePersona(f.intestatario) : '',
      f.dichiarante ? nomePersona(f.dichiarante) : '', f.quota == null ? '100' : String(f.quota), f.documento || ''];
  });
  G.on('csv.parseRow', function (head, cols, rec) {
    function get(n) { var i = head.findIndex(function (h) { return h.toLowerCase() === n.toLowerCase(); }); return i >= 0 && i < cols.length ? String(cols[i]).trim() : ''; }
    if (!/^(si|sì|true)$/i.test(get('Detraibile730'))) return;
    var t = FX.tipi.find(function (x) { return x.nome.toLowerCase() === get('TipoDetrazione').toLowerCase(); });
    var pi = FX.persone.find(function (p) { return p.nome.toLowerCase() === get('Intestatario730').toLowerCase(); });
    var pd = FX.persone.find(function (p) { return p.nome.toLowerCase() === get('Dichiarante730').toLowerCase(); });
    rec.extra = rec.extra || {};
    rec.extra.fisco = {
      on: true, tipo: t ? t.id : 'altro', intestatario: pi ? pi.id : '', dichiarante: pd ? pd.id : '',
      quota: isNaN(G.parseImporto(get('Quota730'))) ? 100 : G.parseImporto(get('Quota730')),
      split: true, basePct: 100, documento: get('Documento730')
    };
  });
  G.on('toolbar.buttons', function () {
    var c = calcola(FX.anno, false);
    return '<button id="fxBtn" title="730: spese, fondo pensione, riepilogo e regole">730 <b>' + G.money(c.beneficio) + '</b></button>';
  });
  G.on('drawer.sections', function (o, src) {
    if (!src) return '';
    if (src.id === FX.fp.voceId) {
      return '<div class="hr"></div><div class="field"><label>Fondo pensione</label>' +
        '<p class="note ok">Questa voce alimenta il pannello fondo pensione come deduzione. Il flag detrazione e disattivato per evitare doppi conteggi.</p>' +
        '<button class="mini primary" id="fxDwFp">Apri fondo pensione</button></div>';
    }
    var f = fxOf(src) || {}, tr = tracciabile(metRec(src)), alim = hasAlimentatore(src);
    return '<div class="hr"></div><div class="field"><label>Detrazione 730 · spese ' + FX.anno + ' → ' + annoDich() + '</label>' +
      (alim ? '<p class="fx-warn">Questa voce ha un piano o un dettaglio allegato: il contenuto alimenta gia il 730. Non accendere il flag qui, conterebbe due volte.</p>' : '') +
      '<label class="switch fx-sw"><span class="sl">Spesa detraibile</span><input type="checkbox" id="fxDOn"' + (f.on ? ' checked' : '') + (alim ? ' disabled' : '') + '><span class="track"></span></label>' +
      (tr === false ? '<p class="fx-warn" style="margin-top:8px">Metodo Contanti: non detraibile.</p>' : '') +
      '<div class="fgrid" style="margin-top:8px">' +
      '<div class="field"><label>Tipo detrazione</label><select id="fxDTipo">' + tipiOpts(f.tipo || '') + '</select></div>' +
      '<div class="field"><label>Intestatario</label><select id="fxDInt">' + persOpts(f.intestatario || '') + '</select></div>' +
      '<div class="field"><label>Chi la scarica</label><select id="fxDDic">' + dicOpts(f.dichiarante || '') + '</select></div>' +
      '<div class="field"><label>Quota (%)</label><input type="number" id="fxDQuota" min="1" max="100" value="' + (f.quota == null ? 100 : f.quota) + '"></div>' +
      '<div class="field"><label>Base di calcolo (%)</label><input type="number" id="fxDBase" min="1" max="100" value="' + (f.basePct == null ? 100 : f.basePct) + '"></div>' +
      '<div class="field"><label>Documento</label><input type="text" id="fxDDoc" value="' + G.esc(f.documento || '') + '"></div></div>' +
      '<label class="switch fx-sw" style="margin-top:8px"><span class="sl">Quota restante all altro dichiarante</span><input type="checkbox" id="fxDSplit"' + (f.split === false ? '' : ' checked') + '><span class="track"></span></label>' +
      '<div class="mfoot" style="justify-content:flex-start"><button class="mini primary" id="fxDwSave">Salva dati 730</button>' +
      '<button class="mini" id="fxDwSolo">Copia in solo-730</button></div></div>';
  });
  G.on('lifecycle.afterMutate', function () { FX.cache = null; FX.calcAt = null; autoVoce(); if (isOpen()) ridisegna(); });
  G.on('lifecycle.cloudData', function () { FX.cache = null; FX.calcAt = null; if (isOpen()) ridisegna(); });
  G.on('lifecycle.unlock', function () { setTimeout(attachCloud, 1500); });
  G.on('lifecycle.cloudReady', function () { setTimeout(attachCloud, 800); });

  /* ---------- export ---------- */
  function expSolo() {
    var csv = '\n#Sezione solo-730 · spese ' + FX.anno + ' → dichiarazione ' + annoDich() + '\n\nData;Descrizione;Importo;TipoDetrazione;Metodo;Intestatario;Dichiarante;Quota;Documento;Note;Pluriennale;Percentuale;Anni;AnnoInizio\n';
    FX.spese.forEach(function (s) {
      var p = s.piano || {};
      csv += [G.dmy(G.fromIso(s.data)), String(s.descrizione).replace(/;/g, '|'), G.csvNum(s.importo), nomeTipo(s.tipo),
        s.metodo || '', nomePersona(s.intestatario), nomePersona(s.dichiarante), String(s.quota == null ? 100 : s.quota),
        String(s.documento || '').replace(/;/g, '|'), String(s.note || '').replace(/;/g, '|'),
        p.on ? 'Si' : 'No', p.percentuale || '', p.anni || '', p.annoInizio || ''].join(';') + '\n';
    });
    G.download('Solo730_' + FX.anno + '.csv', csv);
    G.toast('Sezione esportata');
  }
  function expRiep() {
    var c = calcola(FX.anno, true);
    var csv = '\n#Riepilogo 730 · dichiarazione ' + annoDich() + ' su spese ' + FX.anno + '\n#Calcolato;' + oraCalc() + '\n#Nota;Detrazione potenziale e recupero da deduzione, non rimborso effettivo\n\n';
    csv += 'DETRAZIONI\nDichiarante;Tipo;Intestatario;SpesoLordo;Franchigia;Tetto;BaseDetraibile;Aliquota;Detrazione\n';
    c.groups.slice().sort(function (a, b) {
      return String(nomePersona(a.dic)).localeCompare(String(nomePersona(b.dic))) || a.tipo.nome.localeCompare(b.tipo.nome);
    }).forEach(function (g) {
      csv += [nomePersona(g.dic), g.tipo.nome, g.pers ? nomePersona(g.pers) : '', G.csvNum(g.lordo), G.csvNum(g.franchigia),
        G.csvNum(g.tetto), G.csvNum(g.base), g.tipo.aliquota + '%', G.csvNum(g.detrazione)].join(';') + '\n';
    });
    csv += ';;;;;;;TOTALE DETRAZIONI;' + G.csvNum(c.totDetr) + '\n\n';
    csv += 'DEDUZIONI\nIntestatario;Dichiarante;Versato;Datore;TFR;Tetto;Deducibile;Reddito;Aliquota;RecuperoScaglioni\n';
    var f = c.fp;
    csv += [nomePersona(f.int), nomePersona(f.dic), G.csvNum(f.versato), G.csvNum(f.datore), G.csvNum(f.tfr),
      G.csvNum(f.tetto), G.csvNum(f.deducibile), G.csvNum(f.reddito), f.aliquota + '%', G.csvNum(f.recupero)].join(';') + '\n';
    csv += '\n;;;;;;;BENEFICIO COMPLESSIVO;;' + G.csvNum(c.beneficio) + '\n';
    G.download('Riepilogo730_' + annoDich() + '_su_' + FX.anno + '.csv', csv);
    G.toast('Riepilogo esportato');
  }
  function expDet() {
    var c = calcola(FX.anno, true);
    var csv = '\n#Dettaglio righe · spese ' + FX.anno + ' → dichiarazione ' + annoDich() + '\n#Calcolato;' + oraCalc() + '\n\nFonte;Data;Descrizione;Importo;BasePercento;Tipo;Intestatario;Dichiarante;Quota;Metodo;Documento;QuotaAnno\n';
    c.righe.slice().sort(function (a, b) { return a.data < b.data ? -1 : 1; }).forEach(function (r) {
      csv += [FONTI[r.fonte] || r.fonte, G.dmy(G.fromIso(r.data)), String(r.descrizione).replace(/;/g, '|'), G.csvNum(r.importo),
        (r.basePct == null ? 100 : r.basePct) + '%', nomeTipo(r.tipo), nomePersona(r.intestatario), nomePersona(r.dichiarante),
        (r.quota == null ? 100 : r.quota) + '%', r.metodo || '', String(r.documento || '').replace(/;/g, '|'),
        r.n ? (r.idx + '/' + r.n) : ''].join(';') + '\n';
    });
    G.download('Dettaglio730_' + FX.anno + '.csv', csv);
    G.toast('Dettaglio esportato');
  }

  /* ---------- azioni ---------- */
  function saveSpesa() {
    var desc = G.getVal('fxSDesc').trim(), data = G.getVal('fxSData'), imp = parseFloat(G.getVal('fxSImp'));
    var tp = G.getVal('fxSTipo'), it = G.getVal('fxSInt'), dc = G.getVal('fxSDic');
    if (!desc || !data || isNaN(imp) || imp <= 0) { G.toast('Descrizione, data e importo positivo obbligatori', 'err'); return; }
    if (!tp) { G.toast('Scegli il tipo di detrazione', 'err'); return; }
    if (!it || !dc) { G.toast('Intestatario e dichiarante vanno scelti', 'err'); return; }
    if (tracciabile(G.getVal('fxSMet')) === false) G.toast('Pagamento in contanti: non detraibile', 'warn');
    snap(FX.editing && FX.editing !== 'new' ? 'modifica spesa' : 'nuova spesa');
    var obj = {
      id: (FX.editing && FX.editing !== 'new') ? FX.editing : G.uid(),
      descrizione: desc, data: data, importo: imp, tipo: tp, metodo: G.getVal('fxSMet'),
      intestatario: it, dichiarante: dc,
      quota: Math.max(1, Math.min(100, parseFloat(G.getVal('fxSQuota')) || 100)), split: G.getChk('fxSSplit'),
      documento: G.getVal('fxSDoc').trim(), note: G.getVal('fxSNote').trim(),
      piano: {
        on: G.getChk('fxSPlanOn'),
        percentuale: Math.max(1, Math.min(100, parseFloat(G.getVal('fxSPlanPct')) || 50)),
        anni: Math.max(1, Math.min(20, parseInt(G.getVal('fxSPlanAnni'), 10) || 10)),
        annoInizio: parseInt(G.getVal('fxSPlanAnno'), 10) || FX.anno
      },
      link: FX.pendingLink || null
    };
    if (FX.editing && FX.editing !== 'new') {
      var i = FX.spese.findIndex(function (x) { return x.id === FX.editing; });
      if (i >= 0) { obj.link = FX.spese[i].link || obj.link; FX.spese[i] = obj; }
    } else FX.spese.push(obj);
    FX.editing = null; FX.pendingLink = null;
    save(); ridisegna();
    G.toast('Spesa 730 salvata', null, { label: 'Annulla', fn: undo });
  }
  function planPreview() {
    var imp = parseFloat(G.getVal('fxSImp')) || 0, on = G.getChk('fxSPlanOn');
    var pct = parseFloat(G.getVal('fxSPlanPct')) || 0, anni = Math.max(1, parseInt(G.getVal('fxSPlanAnni'), 10) || 1);
    var inizio = parseInt(G.getVal('fxSPlanAnno'), 10) || FX.anno, q = on ? imp * pct / 100 / anni : imp;
    G.setText('fxSPlanQ', G.money(q) + (on ? ' × ' + anni + ' anni' : ''));
    var out = '';
    if (on) {
      var a = [];
      for (var i = 0; i < anni; i++) {
        var y = inizio + i, st = y < FX.anno ? 'pass' : (y === FX.anno ? 'cur' : '');
        a.push('<span class="' + st + '">' + y + ' · ' + G.money(q) + '</span>');
      }
      out = '<div class="fx-q">' + a.join('') + '</div>';
    }
    G.setHTML('fxSPlanRows', out);
  }
  function currentDrawerRec() {
    var nome = document.getElementById('dwTitle') ? document.getElementById('dwTitle').textContent : '';
    return G.S.spese.find(function (r) { return r.nome === nome; }) || G.S.movimenti.find(function (r) { return r.nome === nome; }) || null;
  }
  function salvaScaglioni() {
    var arr = [];
    document.querySelectorAll('#fxHost .fx-scag[data-si]').forEach(function (r) {
      var f = parseFloat(r.querySelector('.fx-sf').value);
      var a = parseFloat(r.querySelector('.fx-sa').value);
      if (isNaN(f) || isNaN(a)) return;
      arr.push({ fino: f, al: a });
    });
    if (!arr.length) { G.toast('Serve almeno uno scaglione valido', 'err'); return; }
    arr.sort(function (x, y) { return x.fino - y.fino; });
    annoCfg(FX.anno).scaglioni = arr;
    save(); ridisegna();
    G.toast('Scaglioni ' + FX.anno + ' salvati: ' + arr.length + ' fasce');
  }

  /* ---------- eventi ---------- */
  function bindOnce() {
    document.addEventListener('click', function (ev) {
      var t = ev.target;
      if (t.closest('#fxHost [data-close]')) {
        var m = t.closest('.modal');
        if (m) m.classList.remove('open');
        FX.editing = null;
        return;
      }
      if (t.closest('#fxBtn')) { FX.editing = null; apri('spese'); return; }
      var tb = t.closest('#fxHost [data-tab]');
      if (tb) { FX.editing = null; apri(tb.dataset.tab); return; }
      if (t.closest('#fxUndo')) { undo(); return; }
      if (t.closest('#fxRecalc')) { FX.cache = null; ridisegna(); G.toast('Riepilogo ricalcolato alle ' + oraCalc()); return; }
      if (t.closest('#fxNew')) { FX.editing = 'new'; FX.pendingLink = null; ridisegna(); setTimeout(planPreview, 40); return; }
      if (t.closest('#fxSCancel')) { FX.editing = null; FX.pendingLink = null; ridisegna(); return; }
      if (t.closest('#fxSalvaSpesa')) { saveSpesa(); return; }
      if (t.closest('#fxExp')) { expSolo(); return; }
      if (t.closest('#fxRExp')) { expRiep(); return; }
      if (t.closest('#fxRDet')) { expDet(); return; }
      if (t.closest('#fxReset')) { FX.q = ''; FX.filtroTipo = 'tutti'; FX.filtroPersona = 'tutti'; FX.sort = 'data-desc'; ridisegna(); return; }
      var ed = t.closest('.fx-edit');
      if (ed) { FX.editing = ed.closest('.fx-row').dataset.sid; FX.pendingLink = null; ridisegna(); setTimeout(planPreview, 40); return; }
      var dp = t.closest('.fx-dup');
      if (dp) {
        var id = dp.closest('.fx-row').dataset.sid, s = FX.spese.find(function (x) { return x.id === id; });
        if (s) {
          snap('duplicazione');
          var c = JSON.parse(JSON.stringify(s)); c.id = G.uid();
          FX.spese.push(c); save(); ridisegna();
          G.toast('Spesa duplicata', null, { label: 'Annulla', fn: undo });
        }
        return;
      }
      var dl = t.closest('.fx-del');
      if (dl) {
        var sid = dl.closest('.fx-row').dataset.sid, sp = FX.spese.find(function (x) { return x.id === sid; });
        if (sp && window.confirm('Eliminare ' + sp.descrizione + ' dalla sezione solo-730? Registro e saldi non vengono toccati.')) {
          snap('eliminazione');
          FX.spese = FX.spese.filter(function (x) { return x.id !== sid; });
          save(); ridisegna();
          G.toast('Spesa eliminata', null, { label: 'Annulla', fn: undo });
        }
        return;
      }
      if (t.closest('#fxSLink')) { FX.pendingLink = { kind: 'uni', id: t.closest('#fxSLink').dataset.id }; G.toast('Collegamento pronto: salva per confermare'); return; }
      if (t.closest('#fxSUnlink')) {
        FX.pendingLink = null;
        if (FX.editing && FX.editing !== 'new') { var ss = FX.spese.find(function (x) { return x.id === FX.editing; }); if (ss) ss.link = null; }
        G.toast('Collegamento rimosso: salva');
        return;
      }
      if (t.closest('#fpExAdd')) {
        var d = G.getVal('fpExData'), i = parseFloat(G.getVal('fpExImp'));
        if (!d || isNaN(i) || i <= 0) { G.toast('Data e importo positivi obbligatori', 'err'); return; }
        snap('versamento aggiuntivo');
        FX.fp.extra.push({ id: G.uid(), data: d, imp: i, nota: G.getVal('fpExNota').trim() });
        save(); ridisegna();
        G.toast('Versamento aggiunto', null, { label: 'Annulla', fn: undo });
        return;
      }
      var fd = t.closest('.fp-del');
      if (fd) {
        var fid = fd.closest('.fx-row').dataset.fpid;
        snap('rimozione versamento');
        FX.fp.extra = FX.fp.extra.filter(function (x) { return x.id !== fid; });
        save(); ridisegna();
        return;
      }
      if (t.closest('#fxPAdd')) { FX.persone.push({ id: G.uid(), nome: 'Nuova persona', ruolo: 'carico' }); save(); ridisegna(); return; }
      if (t.closest('#fxPSave')) {
        document.querySelectorAll('#fxHost .fx-pers[data-pid]').forEach(function (r) {
          var p = persona(r.dataset.pid); if (!p) return;
          p.nome = r.querySelector('.fx-pn').value.trim() || p.nome;
          p.ruolo = r.querySelector('.fx-pr').value;
        });
        save(); ridisegna(); G.toast('Persone salvate');
        return;
      }
      var pd = t.closest('.fx-pdel');
      if (pd) {
        var pid = pd.closest('.fx-pers').dataset.pid;
        if (FX.spese.some(function (s) { return s.intestatario === pid || s.dichiarante === pid; }) && !window.confirm('Persona usata in alcune spese. Eliminare comunque?')) return;
        FX.persone = FX.persone.filter(function (x) { return x.id !== pid; });
        save(); ridisegna();
        return;
      }
      if (t.closest('#fxTAdd')) { FX.tipi.push({ id: G.uid(), nome: 'Nuovo tipo', aliquota: 19, tetto: 0, franchigia: 0, scope: 'dichiarazione' }); save(); ridisegna(); return; }
      if (t.closest('#fxTSave')) {
        document.querySelectorAll('#fxHost .fx-tipo[data-tid]').forEach(function (r) {
          var x = tipo(r.dataset.tid); if (!x) return;
          x.nome = r.querySelector('.fx-tn').value.trim() || x.nome;
          x.aliquota = Math.max(0, Math.min(100, parseFloat(r.querySelector('.fx-ta').value) || 0));
          x.tetto = Math.max(0, parseFloat(r.querySelector('.fx-tt').value) || 0);
          x.franchigia = Math.max(0, parseFloat(r.querySelector('.fx-tf').value) || 0);
          x.scope = r.querySelector('.fx-ts').value;
        });
        save(); ridisegna(); G.toast('Regole salvate');
        return;
      }
      if (t.closest('#fxTReset')) {
        if (window.confirm('Ripristinare aliquote, tetti e franchigie standard?')) { FX.tipi = JSON.parse(JSON.stringify(TIPI)); save(); ridisegna(); }
        return;
      }
      var td = t.closest('.fx-tdel');
      if (td) { FX.tipi = FX.tipi.filter(function (x) { return x.id !== td.closest('.fx-tipo').dataset.tid; }); save(); ridisegna(); return; }
      if (t.closest('#fxScAdd')) {
        var sc0 = scaglioni(FX.anno);
        var last = sc0[sc0.length - 1] || { fino: 0, al: 19 };
        annoCfg(FX.anno).scaglioni = sc0.concat([{ fino: last.fino === 999999999 ? 100000 : last.fino + 20000, al: last.al }])
          .sort(function (x, y) { return x.fino - y.fino; });
        save(); ridisegna();
        G.toast('Scaglione aggiunto: modifica i valori e salva');
        return;
      }
      if (t.closest('#fxScSave')) { salvaScaglioni(); return; }
      if (t.closest('#fxScStd')) {
        annoCfg(FX.anno).scaglioni = JSON.parse(JSON.stringify(SCAGLIONI_STD));
        save(); ridisegna(); G.toast('Scaglioni standard per il ' + FX.anno);
        return;
      }
      if (t.closest('#fxScCopy')) {
        var prev = FX.anni[FX.anno - 1];
        if (!prev || !prev.scaglioni) { G.toast('Nessuno scaglione salvato per il ' + (FX.anno - 1), 'warn'); return; }
        annoCfg(FX.anno).scaglioni = JSON.parse(JSON.stringify(prev.scaglioni));
        save(); ridisegna(); G.toast('Copiati gli scaglioni del ' + (FX.anno - 1));
        return;
      }
      var sd = t.closest('.fx-sdel');
      if (sd) {
        var arr = scaglioni(FX.anno);
        arr.splice(+sd.closest('.fx-scag').dataset.si, 1);
        if (!arr.length) { G.toast('Serve almeno uno scaglione', 'err'); return; }
        annoCfg(FX.anno).scaglioni = arr;
        save(); ridisegna();
        return;
      }
      if (t.closest('#fxDwFp')) { G.closeDrawer(); apri('fondo'); return; }
      if (t.closest('#fxDwSave')) {
        var rec = currentDrawerRec();
        if (!rec) { G.toast('Voce non individuata', 'err'); return; }
        if (hasAlimentatore(rec)) { G.toast('Questa voce ha gia un alimentatore dedicato: il flag resterebbe un doppio conteggio', 'warn'); return; }
        var on = G.getChk('fxDOn');
        G.mutate(function () {
          rec.extra = rec.extra || {};
          if (on) {
            rec.extra.fisco = {
              on: true, tipo: G.getVal('fxDTipo') || 'altro', intestatario: G.getVal('fxDInt') || '',
              dichiarante: G.getVal('fxDDic') || '', quota: Math.max(1, Math.min(100, parseFloat(G.getVal('fxDQuota')) || 100)),
              basePct: Math.max(1, Math.min(100, parseFloat(G.getVal('fxDBase')) || 100)),
              documento: G.getVal('fxDDoc').trim(), split: G.getChk('fxDSplit')
            };
          } else delete rec.extra.fisco;
          G.cloudSet(G.recordCol(rec), rec);
        }, on ? 'Dati 730 salvati su ' + rec.nome : 'Detrazione rimossa da ' + rec.nome);
        G.closeDrawer();
        return;
      }
      if (t.closest('#fxDwSolo')) {
        var r2 = currentDrawerRec();
        if (!r2) { G.toast('Voce non individuata', 'err'); return; }
        if (!G.getChk('fxDOn')) { G.toast('Attiva prima Spesa detraibile', 'warn'); return; }
        snap('copia dal registro');
        FX.spese.push({
          id: G.uid(), descrizione: r2.nome, data: r2.data || G.iso(new Date(FX.anno, 11, 15)),
          importo: Math.abs(Number(r2.importo) || 0), tipo: G.getVal('fxDTipo') || 'altro', metodo: metRec(r2) || 'Bonifico',
          intestatario: G.getVal('fxDInt') || '', dichiarante: G.getVal('fxDDic') || '',
          quota: parseFloat(G.getVal('fxDQuota')) || 100, split: G.getChk('fxDSplit'),
          documento: G.getVal('fxDDoc').trim(), note: 'Copiata dal registro',
          piano: { on: false, percentuale: 50, anni: 10, annoInizio: FX.anno },
          link: { kind: r2.frequenza ? 'ric' : 'uni', id: r2.id }
        });
        save(); G.closeDrawer(); apri('spese');
        G.toast('Copiata e collegata', null, { label: 'Annulla', fn: undo });
        return;
      }
    });

    document.addEventListener('change', function (ev) {
      var t = ev.target;
      if (t.id === 'fxAnno') { FX.anno = parseInt(t.value, 10); FX.cache = null; save(); ridisegna(); return; }
      if (t.id === 'fxFT') { FX.filtroTipo = t.value; ridisegna(); return; }
      if (t.id === 'fxFP') { FX.filtroPersona = t.value; ridisegna(); return; }
      if (t.id === 'fxSort') { FX.sort = t.value; ridisegna(); return; }
      if (['fxSPlanOn', 'fxSPlanPct', 'fxSPlanAnni', 'fxSPlanAnno', 'fxSImp'].indexOf(t.id) >= 0) { planPreview(); return; }
      if (t.id === 'fpVoce') { FX.fp.voceId = t.value; save(); ridisegna(); G.toast('Voce fondo pensione collegata'); return; }
      if (t.id === 'fpInt') { fpAnno(FX.anno).int = t.value; save(); ridisegna(); return; }
      if (t.id === 'fpDic') { fpAnno(FX.anno).dic = t.value; save(); ridisegna(); return; }
      if (t.id === 'fpTetto') { fpAnno(FX.anno).tetto = Math.max(0, parseFloat(t.value) || 0); save(); ridisegna(); return; }
      if (t.id === 'fpDatore') { fpAnno(FX.anno).datore = Math.max(0, parseFloat(t.value) || 0); save(); ridisegna(); return; }
      if (t.id === 'fpTfr') { fpAnno(FX.anno).tfr = Math.max(0, parseFloat(t.value) || 0); save(); ridisegna(); return; }
      if (t.id === 'fpOverride') { var v = t.value.trim(); fpAnno(FX.anno).override = v === '' ? null : parseFloat(v); save(); ridisegna(); return; }
      if (t.classList.contains('fp-mese')) {
        var i = +t.dataset.i, vv = t.value.trim();
        fpAnno(FX.anno).mesi[i] = vv === '' ? null : parseFloat(vv);
        save(); ridisegna();
        return;
      }
    });
    document.addEventListener('input', function (ev) {
      var t = ev.target;
      if (t.id === 'fxQ') {
        FX.q = t.value;
        var pos = t.selectionStart;
        ridisegna();
        setTimeout(function () { var q = document.getElementById('fxQ'); if (q) { q.focus(); try { q.setSelectionRange(pos, pos); } catch (e) {} } }, 20);
        return;
      }
      if (t.id === 'fpSim') {
        FX.fpSim = parseFloat(t.value) || 0;
        ridisegna();
        setTimeout(function () { var s = document.getElementById('fpSim'); if (s) { s.focus(); var l = s.value.length; try { s.setSelectionRange(l, l); } catch (e) {} } }, 20);
        return;
      }
      if (['fxSPlanPct', 'fxSPlanAnni', 'fxSImp'].indexOf(t.id) >= 0) planPreview();
    });
  }

  /* ---------- avvio ---------- */
  function start() {
    if (FX.ready) return;
    FX.ready = true;
    injectStyle(); load(); host(); bindOnce();
    G.refresh();
  }
  G.on('lifecycle.init', function () { start(); G.toast('730 pronto · spese · fondo pensione · riepilogo · regole'); });
  if (G.S && G.S.spese && G.S.spese.length && !FX.ready) start();
   G.on('lifecycle.afterRender', function () {
    var open = document.querySelector('#fxHost .modal.open');
    if (!open || open.contains(document.activeElement)) return;
    FX.cache = null;
    paint(true);
  });
})();
