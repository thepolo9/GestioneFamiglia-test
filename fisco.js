 /* ============================================================================
   GestioneFamiglia — modulo FISCO
   Blocco B: persone, intestatario/dichiarante, sezione solo-730 indipendente,
   rateizzazione pluriennale, riepilogo per anno con tetti e franchigie.
   Si aggancia al nucleo tramite window.GF. Non modifica il registro né i saldi.
   ========================================================================== */
(function () {
  'use strict';

  var G = window.GF;
  if (!G) {
    if (window.console) console.error('[fisco] nucleo GF non disponibile: carica prima index.html');
    return;
  }

  /* ══════════ STATO ══════════ */
  var LS_FX = 'gf_fisco_v1';
  var FX = {
    persone: [],
    tipi: [],
    spese: [],
    anno: new Date().getFullYear(),
    filtroTipo: 'tutti',
    filtroPersona: 'tutti',
    q: '',
    sort: 'data-desc',
    editing: null,
    initialized: false,
    undo: []
  };

  var PERSONE_DEFAULT = [
    { id: 'matteo', nome: 'Matteo', ruolo: 'dichiarante' },
    { id: 'marta', nome: 'Marta', ruolo: 'dichiarante' },
    { id: 'camilla', nome: 'Camilla', ruolo: 'carico' },
    { id: 'carlotta', nome: 'Carlotta', ruolo: 'carico' }
  ];

  /* aliquota, tetto e franchigia sono configurabili: cambiano per anno e per norma */
  var TIPI_DEFAULT = [
    { id: 'sanitarie', nome: 'Spese sanitarie', aliquota: 19, tetto: 0, franchigia: 129.11, scope: 'persona' },
    { id: 'farmaci', nome: 'Farmaci e scontrini parlanti', aliquota: 19, tetto: 0, franchigia: 129.11, scope: 'persona' },
    { id: 'mutuo', nome: 'Interessi mutuo prima casa', aliquota: 19, tetto: 4000, franchigia: 0, scope: 'dichiarazione' },
    { id: 'istruzione', nome: 'Istruzione e università', aliquota: 19, tetto: 1000, franchigia: 0, scope: 'persona' },
    { id: 'sport', nome: 'Sport ragazzi (5–18 anni)', aliquota: 19, tetto: 210, franchigia: 0, scope: 'persona' },
    { id: 'veterinarie', nome: 'Spese veterinarie', aliquota: 19, tetto: 550, franchigia: 129.11, scope: 'dichiarazione' },
    { id: 'assicurazioni', nome: 'Assicurazioni vita / infortuni', aliquota: 19, tetto: 530, franchigia: 0, scope: 'dichiarazione' },
    { id: 'trasporto', nome: 'Abbonamenti trasporto pubblico', aliquota: 19, tetto: 250, franchigia: 0, scope: 'dichiarazione' },
    { id: 'ristrutturazione', nome: 'Ristrutturazione edilizia', aliquota: 50, tetto: 96000, franchigia: 0, scope: 'persona' },
    { id: 'energetico', nome: 'Risparmio energetico', aliquota: 50, tetto: 60000, franchigia: 0, scope: 'persona' },
    { id: 'affitto', nome: 'Canone di locazione', aliquota: 19, tetto: 300, franchigia: 0, scope: 'dichiarazione' },
    { id: 'altro', nome: 'Altra spesa detraibile', aliquota: 19, tetto: 0, franchigia: 0, scope: 'dichiarazione' }
  ];

  var FONTI = { registro: '📒', solo: '🧾', allegato: '📎' };

  /* ══════════ PERSISTENZA ══════════ */
  function load() {
    try {
      var raw = localStorage.getItem(LS_FX);
      if (raw) {
        var d = JSON.parse(raw);
        FX.persone = Array.isArray(d.persone) && d.persone.length ? d.persone : PERSONE_DEFAULT.slice();
        FX.tipi = Array.isArray(d.tipi) && d.tipi.length ? d.tipi : JSON.parse(JSON.stringify(TIPI_DEFAULT));
        FX.spese = Array.isArray(d.spese) ? d.spese : [];
        FX.anno = d.anno || FX.anno;
      } else {
        FX.persone = PERSONE_DEFAULT.slice();
        FX.tipi = JSON.parse(JSON.stringify(TIPI_DEFAULT));
      }
    } catch (e) {
      FX.persone = PERSONE_DEFAULT.slice();
      FX.tipi = JSON.parse(JSON.stringify(TIPI_DEFAULT));
    }
    FX.persone.forEach(function (p) { if (!p.id) p.id = slug(p.nome); });
    FX.tipi.forEach(function (t) { if (!t.id) t.id = slug(t.nome); });
  }
  function save() {
    try {
      localStorage.setItem(LS_FX, JSON.stringify({
        persone: FX.persone, tipi: FX.tipi, spese: FX.spese, anno: FX.anno
      }));
    } catch (e) {}
    pushCloud();
  }
  function pushCloud() {
    if (!G.cloud || !G.cloud.on || !G.cloud.db || G.isLocked()) return;
    try {
      G.cloud.db.collection('Fisco').doc('stato').set({
        persone: FX.persone, tipi: FX.tipi, spese: FX.spese,
        anno: FX.anno, ts: new Date().toISOString()
      }).catch(function () {});
    } catch (e) {}
  }
  function attachCloud() {
    if (!G.cloud || !G.cloud.on || !G.cloud.db || G.isLocked()) return;
    try {
      G.cloud.db.collection('Fisco').doc('stato').onSnapshot(function (doc) {
        if (G.isLocked()) return;
        var d = doc.data();
        if (!d) { pushCloud(); return; }
        if (Array.isArray(d.persone) && d.persone.length) FX.persone = d.persone;
        if (Array.isArray(d.tipi) && d.tipi.length) FX.tipi = d.tipi;
        if (Array.isArray(d.spese)) FX.spese = d.spese;
        try { localStorage.setItem(LS_FX, JSON.stringify({ persone: FX.persone, tipi: FX.tipi, spese: FX.spese, anno: FX.anno })); } catch (e) {}
        G.refresh();
      }, function () {});
    } catch (e) {}
  }
  function fxSnapshot(label) {
    FX.undo.push({ label: label, spese: JSON.parse(JSON.stringify(FX.spese)) });
    if (FX.undo.length > 20) FX.undo.shift();
  }
  function fxUndo() {
    var s = FX.undo.pop();
    if (!s) { G.toast('Niente da annullare nel 730', 'warn'); return; }
    FX.spese = s.spese;
    save(); reopen('#mFx730');
    G.toast('Operazione 730 annullata: ' + s.label);
  }

  /* ══════════ UTILITÀ ══════════ */
  function slug(s) {
    return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || G.uid();
  }
  function personaById(id) { return FX.persone.find(function (p) { return p.id === id; }) || null; }
  function personaByNome(n) { return FX.persone.find(function (p) { return p.nome === n; }) || null; }
  function tipoById(id) { return FX.tipi.find(function (t) { return t.id === id; }) || null; }
  function tipoByNome(n) { return FX.tipi.find(function (t) { return t.nome === n; }) || null; }
  function dichiaranti() { return FX.persone.filter(function (p) { return p.ruolo === 'dichiarante'; }); }
  function altroDichiarante(id) {
    var d = dichiaranti();
    return (d.find(function (p) { return p.id !== id; }) || d[0] || {}).id || '';
  }
  function nomePersona(id) { var p = personaById(id); return p ? p.nome : '—'; }
  function nomeTipo(id) { var t = tipoById(id); return t ? t.nome : '—'; }
  function opts(list, sel, empty) {
    var h = empty != null ? '<option value="">' + G.esc(empty) + '</option>' : '';
    return h + list.map(function (o) {
      var v = o[0], l = o[1];
      return '<option value="' + G.esc(v) + '"' + (v === sel ? ' selected' : '') + '>' + G.esc(l) + '</option>';
    }).join('');
  }
  function personeOpts(sel, empty) {
    return opts(FX.persone.map(function (p) { return [p.id, p.nome]; }), sel, empty);
  }
  function dichiaranteOpts(sel, empty) {
    return opts(dichiaranti().map(function (p) { return [p.id, p.nome]; }), sel, empty);
  }
  function tipiOpts(sel, empty) {
    return opts(FX.tipi.map(function (t) { return [t.id, t.nome + ' · ' + t.aliquota + '%']; }), sel, empty);
  }
  function metOpts(sel) {
    var f = G.fieldById('met');
    var list = f && f.options ? f.options : G.TAX_MET;
    return opts(list.map(function (v) { return [v, v]; }), sel, '— scegli —');
  }
  function tracciabile(metodo) {
    var m = String(metodo || '').toLowerCase();
    if (!m) return null;
    return m.indexOf('contant') < 0;
  }
  function anniOpts(sel) {
    var out = [];
    for (var y = 2020; y <= 2040; y++) out.push([String(y), String(y)]);
    return opts(out, String(sel), '');
  }

  /* ══════════ CONFIG DETRAZIONE SULLE VOCI DEL REGISTRO ══════════ */
  function fxOf(rec) {
    var f = rec && rec.extra && rec.extra.fisco;
    return f && typeof f === 'object' ? f : null;
  }
  function isDetraibile(rec) { var f = fxOf(rec); return !!(f && f.on); }
  function metOfRec(rec) { return rec && rec.extra ? (rec.extra.met || '') : ''; }

  /* ══════════ RATEIZZAZIONE PLURIENNALE ══════════ */
  function quotaAnno(spesa, anno) {
    var p = spesa.piano;
    var importo = Number(spesa.importo) || 0;
    if (!p || !p.on) return { quote: importo, attiva: true, n: 1, idx: 1 };
    var anni = Math.max(1, parseInt(p.anni, 10) || 1);
    var pct = Math.max(0, Math.min(100, Number(p.percentuale) || 0));
    var inizio = parseInt(p.annoInizio, 10) || anno;
    var idx = anno - inizio + 1;
    var attiva = idx >= 1 && idx <= anni;
    return { quote: attiva ? importo * pct / 100 / anni : 0, attiva: attiva, n: anni, idx: idx, inizio: inizio, pct: pct };
  }
  function pianoRows(spesa) {
    var p = spesa.piano;
    if (!p || !p.on) return '';
    var anni = Math.max(1, parseInt(p.anni, 10) || 1);
    var pct = Math.max(0, Math.min(100, Number(p.percentuale) || 0));
    var inizio = parseInt(p.annoInizio, 10) || FX.anno;
    var q = (Number(spesa.importo) || 0) * pct / 100 / anni;
    var out = [];
    for (var i = 0; i < anni; i++) {
      var y = inizio + i;
      var stato = y < FX.anno ? 'passata' : (y === FX.anno ? 'in corso' : 'futura');
      out.push('<span class="fx-q ' + stato + '">' + y + ' · ' + G.money(q) + '</span>');
    }
    return '<div class="fx-quote">' + out.join('') + '</div>';
  }

  /* ══════════ RACCOLTA RIGHE PER IL RIEPILOGO ══════════ */
  function righeRegistro(anno) {
    var out = [];
    var ini = new Date(anno, 0, 1, 12), fin = new Date(anno, 11, 31, 12);
    G.CONTI.forEach(function (c) {
      G.occurrences(c.id, ini, fin, { ignoreFilters: true }).forEach(function (o) {
        if (G.isDestRow(o)) return;
        var rec = G.recordOfMeta({ kind: o.kind, src: o.src });
        if (!rec || !isDetraibile(rec)) return;
        var f = fxOf(rec);
        out.push({
          fonte: 'registro', key: o.key, data: G.iso(o.data),
          descrizione: rec.nome, importo: Math.abs(o.val),
          tipo: f.tipo || 'altro', metodo: metOfRec(rec),
          intestatario: f.intestatario || '', dichiarante: f.dichiarante || '',
          quota: f.quota == null ? 100 : Number(f.quota),
          split: !!f.split, basePct: f.basePct == null ? 100 : Number(f.basePct),
          documento: f.documento || '', piano: null, rec: rec, ym: o.ym
        });
      });
    });
    return out;
  }
  function righeSolo(anno) {
    return FX.spese.filter(function (s) {
      var q = quotaAnno(s, anno);
      return q.attiva;
    }).map(function (s) {
      var q = quotaAnno(s, anno);
      return {
        fonte: 'solo', key: s.id, data: s.data, descrizione: s.descrizione,
        importo: q.quote, tipo: s.tipo || 'altro', metodo: s.metodo || '',
        intestatario: s.intestatario || '', dichiarante: s.dichiarante || '',
        quota: s.quota == null ? 100 : Number(s.quota), split: !!s.split,
        basePct: 100, documento: s.documento || '', piano: s.piano || null,
        spesa: s, idx: q.idx, n: q.n
      };
    });
  }
  function tutteRighe(anno) {
    var list = righeRegistro(anno).concat(righeSolo(anno));
    var extra = G.collect('fisco.rows', anno);
    if (extra.length) list = list.concat(extra);
    return list;
  }

  /* ══════════ CALCOLO RIEPILOGO ══════════ */
  /* Le quote si applicano per persona; tetti e franchigie per ambito del tipo. */
  function calcola(anno) {
    var righe = tutteRighe(anno);
    var buckets = {};
    var problemi = { noDoc: [], noTracc: [], noPers: [] };

    righe.forEach(function (r) {
      var t = tipoById(r.tipo) || tipoById('altro');
      var base = (Number(r.importo) || 0) * (r.basePct == null ? 100 : r.basePct) / 100;
      if (!r.dichiarante || !r.intestatario) problemi.noPers.push(r);
      if (!r.documento) problemi.noDoc.push(r);
      var tr = tracciabile(r.metodo);
      if (tr === false) problemi.noTracc.push(r);
      var dic = r.dichiarante || '(da assegnare)';
      var parti = [{ dic: dic, pct: (r.quota == null ? 100 : r.quota) }];
      if (r.split && (r.quota == null ? 100 : r.quota) < 100) {
        parti.push({ dic: altroDichiarante(dic), pct: 100 - (r.quota == null ? 100 : r.quota) });
      }
      parti.forEach(function (p) {
        var val = base * p.pct / 100;
        if (!val) return;
        var k = p.dic + '|' + t.id + '|' + (t.scope === 'persona' ? r.intestatario || '(?)' : '_');
        if (!buckets[k]) buckets[k] = { dic: p.dic, tipo: t, pers: t.scope === 'persona' ? (r.intestatario || '') : '', lordo: 0, righe: [] };
        buckets[k].lordo += val;
        buckets[k].righe.push({ r: r, val: val, dic: p.dic, pct: p.pct });
      });
    });

    var groups = Object.keys(buckets).map(function (k) {
      var b = buckets[k];
      var fr = Number(b.tipo.franchigia) || 0;
      var tetto = Number(b.tipo.tetto) || 0;
      var dopoFr = Math.max(0, b.lordo - fr);
      var base = tetto > 0 ? Math.min(dopoFr, tetto) : dopoFr;
      var detr = base * (Number(b.tipo.aliquota) || 0) / 100;
      return {
        dic: b.dic, tipo: b.tipo, pers: b.pers, lordo: b.lordo,
        franchigia: fr, dopoFr: dopoFr, tetto: tetto, base: base,
        detrazione: detr, righe: b.righe,
        tagliato: tetto > 0 && dopoFr > tetto, inFranchigia: fr > 0 && b.lordo <= fr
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
    Object.keys(perDic).forEach(function (d) {
      perDic[d].groups.sort(function (a, b) { return b.detrazione - a.detrazione; });
    });

    var totDetr = Object.keys(perDic).reduce(function (a, d) { return a + perDic[d].detrazione; }, 0);
    var totLordo = Object.keys(perDic).reduce(function (a, d) { return a + perDic[d].lordo; }, 0);
    return { righe: righe, groups: groups, perDic: perDic, totDetr: totDetr, totLordo: totLordo, problemi: problemi };
  }

  /* ══════════ STILI ══════════ */
  function injectStyle() {
    if (document.getElementById('fx-style')) return;
    var s = document.createElement('style');
    s.id = 'fx-style';
    s.textContent = [
      '.tag.fx-d{color:var(--ok);border-style:solid;font-weight:700}',
      '.tag.fx-w{color:var(--warn);border-style:dashed}',
      '.fx-line{font-size:9.5px;display:block;color:var(--faint)}',
      '.fx-stat{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin:10px 0}',
      '.fx-stat .t{background:var(--surface2);border:1px solid var(--line2);border-radius:10px;padding:8px 10px}',
      '.fx-stat .t small{display:block;font-size:9.5px;text-transform:uppercase;letter-spacing:.6px;color:var(--faint);font-weight:600}',
      '.fx-stat .t b{font-family:var(--disp);font-size:16px;font-variant-numeric:tabular-nums}',
      '.fx-row{display:grid;grid-template-columns:88px 1fr 104px 120px 128px 62px;gap:8px;align-items:center;border:1px solid var(--line);border-radius:10px;padding:7px 9px;margin-bottom:6px;background:var(--surface2);font-size:12px}',
      '.fx-row .d{font-family:var(--mono);font-size:11px;color:var(--muted)}',
      '.fx-row .nm{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600}',
      '.fx-row .nm small{display:block;font-weight:400;color:var(--faint);font-size:10px}',
      '.fx-row .v{text-align:right;font-family:var(--disp);font-weight:700;font-variant-numeric:tabular-nums}',
      '.fx-row .acts{display:flex;gap:4px;justify-content:flex-end}',
      '.fx-row.dup{border-color:rgba(255,176,32,.55);background:rgba(255,176,32,.08)}',
      '.fx-quote{display:flex;flex-wrap:wrap;gap:5px;margin-top:6px}',
      '.fx-q{font-size:10px;font-family:var(--mono);padding:2px 7px;border-radius:999px;border:1px solid var(--line2);background:var(--surface)}',
      '.fx-q.passata{color:var(--faint);text-decoration:line-through}',
      '.fx-q.in{color:var(--ok);border-color:var(--ok)}',
      '.fx-q.futura{color:var(--info)}',
      '.fx-dic{border:1px solid var(--line2);border-radius:14px;padding:12px;margin-bottom:12px;background:linear-gradient(160deg,var(--surface),var(--surface2))}',
      '.fx-dic .hd{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:8px}',
      '.fx-dic .hd b{font-family:var(--disp);font-size:16px}',
      '.fx-dic .hd .tot{margin-left:auto;font-family:var(--disp);font-size:19px;font-weight:700;color:var(--ok)}',
      '.fx-tb{width:100%;border-collapse:collapse;font-size:11.5px}',
      '.fx-tb th{text-align:left;padding:5px 7px;font-size:9.5px;text-transform:uppercase;letter-spacing:.6px;color:var(--faint);border-bottom:1px solid var(--line2)}',
      '.fx-tb td{padding:5px 7px;border-bottom:1px solid var(--line);font-variant-numeric:tabular-nums}',
      '.fx-tb td.n{text-align:right}',
      '.fx-tb tr:last-child td{border-bottom:0}',
      '.fx-tb .cut{color:var(--warn)}',
      '.fx-pers{display:grid;grid-template-columns:1fr 150px 34px;gap:8px;align-items:center;margin-bottom:8px}',
      '.fx-tipo{display:grid;grid-template-columns:1fr 78px 96px 96px 130px 34px;gap:8px;align-items:center;margin-bottom:8px}',
      '.fx-tipo.head,.fx-pers.head{font-size:9.5px;text-transform:uppercase;letter-spacing:.6px;color:var(--faint);font-weight:600}',
      '.fx-warn{border:1px solid rgba(255,176,32,.4);background:rgba(255,176,32,.08);border-radius:10px;padding:8px 10px;font-size:11.5px;color:var(--warn);margin-bottom:8px}',
      '.fx-empty{padding:24px 12px;text-align:center;color:var(--faint);font-size:12px}',
      '.fx-bar{display:flex;gap:8px;align-items:center;flex-wrap:wrap;background:rgba(0,168,120,.10);border:1px solid rgba(0,168,120,.35);border-radius:12px;padding:7px 10px;margin-bottom:10px}',
      '@media (max-width:760px){.fx-row{grid-template-columns:80px 1fr 96px}.fx-row .fx-c1,.fx-row .fx-c2,.fx-row .acts{grid-column:2/-1}.fx-tipo{grid-template-columns:1fr 70px 34px}.fx-tipo .fx-t2{grid-column:1/-1}.fx-tipo.head{display:none}.fx-stat{grid-template-columns:1fr 1fr}}'
    ].join('\n');
    document.head.appendChild(s);
  }

  /* ══════════ HOOK: RIGHE DEL REGISTRO ══════════ */
  G.on('row.tags', function (o) {
    var rec = G.recordOfMeta({ kind: o.kind, src: o.src });
    if (!rec || !isDetraibile(rec)) return [];
    var f = fxOf(rec), t = tipoById(f.tipo);
    var out = [];
    var ok = f.intestatario && f.dichiarante && tracciabile(metOfRec(rec)) !== false;
    out.push('<span class="tag ' + (ok ? 'fx-d' : 'fx-w') + '" title="' +
      G.esc(t ? t.nome : 'Detraibile') + ' · ' + (t ? t.aliquota : 19) + '%' +
      (ok ? '' : ' — dati fiscali incompleti') + '">730</span>');
    return out;
  });
  G.on('row.extra', function (o) {
    var rec = G.recordOfMeta({ kind: o.kind, src: o.src });
    if (!rec || !isDetraibile(rec)) return [];
    var f = fxOf(rec);
    var bits = [];
    if (f.intestatario) bits.push('👤 ' + G.esc(nomePersona(f.intestatario)));
    if (f.dichiarante) bits.push('🧾 ' + G.esc(nomePersona(f.dichiarante)) + (f.quota != null && f.quota < 100 ? ' ' + f.quota + '%' : ''));
    if (f.documento) bits.push('📄 ' + G.esc(f.documento));
    else bits.push('<span style="color:var(--warn)">📄 documento mancante</span>');
    return bits.length ? ['<small class="fx-line">' + bits.join(' · ') + '</small>'] : [];
  });

  /* ══════════ HOOK: ANALISI ══════════ */
  G.on('analysis.groups', function () {
    return [['fx-int', 'Intestatario 730'], ['fx-dic', 'Dichiarante 730'], ['fx-tipo', 'Tipo detrazione']];
  });
  G.on('analysis.key', function (o, g) {
    if (['fx-int', 'fx-dic', 'fx-tipo'].indexOf(g) < 0) return null;
    var rec = G.recordOfMeta({ kind: o.kind, src: o.src });
    if (!rec || !isDetraibile(rec)) return '(non detraibile)';
    var f = fxOf(rec);
    if (g === 'fx-int') return f.intestatario ? nomePersona(f.intestatario) : '(da assegnare)';
    if (g === 'fx-dic') return f.dichiarante ? nomePersona(f.dichiarante) : '(da assegnare)';
    return nomeTipo(f.tipo || 'altro');
  });
  G.on('analysis.tiles', function () {
    var c = calcola(FX.anno);
    return '<div class="an-tile"><small>Detrazione ' + FX.anno + '</small><b class="pos">' + G.money(c.totDetr) + '</b></div>';
  });

  /* ══════════ HOOK: CSV ══════════ */
  G.on('csv.columns', function () {
    return ['Detraibile730', 'TipoDetrazione', 'Intestatario730', 'Dichiarante730', 'Quota730', 'Documento730'];
  });
  G.on('csv.values', function (rec) {
    var f = fxOf(rec);
    if (!f || !f.on) return ['', '', '', '', '', ''];
    return [
      'Sì', nomeTipo(f.tipo || 'altro'),
      f.intestatario ? nomePersona(f.intestatario) : '',
      f.dichiarante ? nomePersona(f.dichiarante) : '',
      f.quota == null ? '100' : String(f.quota),
      f.documento || ''
    ];
  });
  G.on('csv.parseRow', function (head, cols, rec) {
    function get(n) {
      var i = head.findIndex(function (h) { return h.toLowerCase() === n.toLowerCase(); });
      return i >= 0 && i < cols.length ? String(cols[i]).trim() : '';
    }
    if (!/^(sì|si|true)$/i.test(get('Detraibile730'))) return;
    var t = tipoByNome(get('TipoDetrazione'));
    var pi = personaByNome(get('Intestatario730'));
    var pd = personaByNome(get('Dichiarante730'));
    rec.extra = rec.extra || {};
    rec.extra.fisco = {
      on: true, tipo: t ? t.id : 'altro',
      intestatario: pi ? pi.id : '', dichiarante: pd ? pd.id : '',
      quota: parseImportoSafe(get('Quota730'), 100), split: true,
      basePct: 100, documento: get('Documento730')
    };
  });
  function parseImportoSafe(s, dflt) {
    var v = G.parseImporto(s);
    return isNaN(v) ? dflt : v;
  }

  /* ══════════ HOOK: FORM E DETTAGLIO ══════════ */
  function fiscoFields(f, prefix, metodo) {
    f = f || {};
    var tr = tracciabile(metodo);
    return '<div class="hr"></div><div class="field"><label>Detrazione 730</label>' +
      '<label class="switch"><input type="checkbox" id="' + prefix + 'On"' + (f.on ? ' checked' : '') +
      '><span class="track"></span><span class="sl">Spesa detraibile</span></label>' +
      (tr === false ? '<p class="fx-warn" style="margin-top:8px">Metodo «Contanti»: questa spesa non è detraibile. Cambia metodo o togli il flag.</p>' : '') +
      '<div class="fgrid" style="margin-top:8px">' +
      '<div class="field"><label>Tipo detrazione</label><select id="' + prefix + 'Tipo">' + tipiOpts(f.tipo || '', '— scegli —') + '</select></div>' +
      '<div class="field"><label>Intestatario della spesa</label><select id="' + prefix + 'Int">' + personeOpts(f.intestatario || '', '— scegli —') + '</select></div>' +
      '<div class="field"><label>Chi la scarica (dichiarante)</label><select id="' + prefix + 'Dic">' + dichiaranteOpts(f.dichiarante || '', '— scegli —') + '</select></div>' +
      '<div class="field"><label>Quota al dichiarante (%)</label><input type="number" id="' + prefix + 'Quota" min="1" max="100" step="1" value="' + (f.quota == null ? 100 : f.quota) + '"></div>' +
      '<div class="field"><label>Base di calcolo (%)</label><input type="number" id="' + prefix + 'Base" min="1" max="100" step="1" value="' + (f.basePct == null ? 100 : f.basePct) + '" title="Utile per il mutuo: solo la quota interessi è detraibile"></div>' +
      '<div class="field"><label>Documento (fattura / scontrino)</label><input type="text" id="' + prefix + 'Doc" value="' + G.esc(f.documento || '') + '" placeholder="Es. fattura 128/2026"></div>' +
      '</div>' +
      '<label class="switch" style="margin-top:8px"><input type="checkbox" id="' + prefix + 'Split"' +
      (f.split === false ? '' : ' checked') + '><span class="track"></span><span class="sl">La quota restante va all\'altro dichiarante</span></label>' +
      '<p class="note" style="margin-top:8px">Tetti e franchigie si applicano nel <b>riepilogo annuale</b>, per persona e per tipo, non sulla singola riga.</p>' +
      '</div>';
  }
  function readFiscoFields(prefix) {
    var on = G.getChk(prefix + 'On');
    if (!on) return { on: false };
    return {
      on: true,
      tipo: G.getVal(prefix + 'Tipo') || 'altro',
      intestatario: G.getVal(prefix + 'Int') || '',
      dichiarante: G.getVal(prefix + 'Dic') || '',
      quota: Math.max(1, Math.min(100, parseFloat(G.getVal(prefix + 'Quota')) || 100)),
      basePct: Math.max(1, Math.min(100, parseFloat(G.getVal(prefix + 'Base')) || 100)),
      documento: G.getVal(prefix + 'Doc').trim(),
      split: G.getChk(prefix + 'Split')
    };
  }
  G.on('form.extra', function (src) {
    return fiscoFields(fxOf(src), 'fxF_', src ? metOfRec(src) : '');
  });
  G.on('form.beforeSave', function (obj) {
    obj.extra = obj.extra || {};
    var f = readFiscoFields('fxF_');
    if (f.on) {
      if (!f.intestatario || !f.dichiarante) G.toast('730: intestatario e dichiarante da scegliere', 'warn');
      obj.extra.fisco = f;
    } else delete obj.extra.fisco;
  });
  G.on('drawer.sections', function (o, src) {
    if (!src) return '';
    return fiscoFields(fxOf(src), 'fxD_', metOfRec(src)) +
      '<div class="mfoot" style="justify-content:flex-start"><button class="mini primary" id="fxDwSave">💾 Salva dati 730</button>' +
      '<button class="mini" id="fxDwToSolo">🧾 Copia nella sezione solo-730</button></div>';
  });

  /* ══════════ HOOK: TOOLBAR ══════════ */
  G.on('toolbar.buttons', function () {
    var c = calcola(FX.anno);
    return '<button id="fxBtn730" title="Sezione spese solo-730: non tocca il registro né i saldi">🧾 <span class="t">730</span> <b>' + G.fmtInt(FX.spese.length) + '</b></button>' +
      '<button id="fxBtnRiep" title="Riepilogo detrazioni per anno, persona e dichiarante">📈 <span class="t">Riepilogo</span> <b>' + G.money(c.totDetr) + '</b></button>';
  });

  /* ══════════ PANNELLO: PERSONE E TIPI ══════════ */
  function panelPers() {
    var pers = FX.persone.map(function (p) {
      return '<div class="fx-pers" data-pid="' + G.esc(p.id) + '">' +
        '<input type="text" class="fx-pn" value="' + G.esc(p.nome) + '">' +
        '<select class="fx-pr">' + opts([['dichiarante', 'Dichiarante'], ['carico', 'Familiare a carico']], p.ruolo, '') + '</select>' +
        '<button class="icon danger fx-pdel">✕</button></div>';
    }).join('');
    var tipi = FX.tipi.map(function (t) {
      return '<div class="fx-tipo" data-tid="' + G.esc(t.id) + '">' +
        '<input type="text" class="fx-tn" value="' + G.esc(t.nome) + '">' +
        '<input type="number" class="fx-ta" step="1" min="0" max="100" value="' + t.aliquota + '" title="Aliquota %">' +
        '<input type="number" class="fx-tt fx-t2" step="0.01" min="0" value="' + t.tetto + '" title="Tetto € (0 = nessun tetto)">' +
        '<input type="number" class="fx-tf fx-t2" step="0.01" min="0" value="' + t.franchigia + '" title="Franchigia €">' +
        '<select class="fx-ts fx-t2">' + opts([['persona', 'Per intestatario'], ['dichiarazione', 'Per dichiarazione']], t.scope, '') + '</select>' +
        '<button class="icon danger fx-tdel">✕</button></div>';
    }).join('');
    return '<div class="modal" id="mFxPers"><div class="mcard wide">' +
      '<h2>Persone e regole di detrazione <button class="icon x" data-close title="Chiudi">✕</button></h2>' +
      '<p class="note">Intestatario e dichiarante sono due cose diverse: una visita di Camilla può essere scaricata da Matteo. I valori di aliquota, tetto e franchigia <b>cambiano per anno e per norma</b>: sono modificabili e vanno verificati con il commercialista.</p>' +
      '<div class="an-sub">Persone</div>' +
      '<div class="fx-pers head"><span>Nome</span><span>Ruolo</span><span></span></div>' + pers +
      '<div class="mfoot" style="justify-content:flex-start"><button class="primary" id="fxPAdd">＋ Aggiungi persona</button>' +
      '<button id="fxPSave">💾 Salva persone</button></div>' +
      '<div class="an-sub">Tipi di detrazione</div>' +
      '<div class="fx-tipo head"><span>Tipo</span><span>Aliquota %</span><span>Tetto €</span><span>Franchigia €</span><span>Ambito</span><span></span></div>' +
      '<div style="max-height:34vh;overflow-y:auto">' + tipi + '</div>' +
      '<div class="mfoot" style="justify-content:flex-start"><button id="fxTAdd">＋ Aggiungi tipo</button>' +
      '<button id="fxTSave">💾 Salva tipi</button>' +
      '<button id="fxTReset">↺ Ripristina valori standard</button></div>' +
      '<div class="mfoot"><button class="primary" data-close>Chiudi</button></div>' +
      '</div></div>';
  }

  /* ══════════ PANNELLO: SEZIONE SOLO-730 ══════════ */
  function speseFiltrate() {
    var list = FX.spese.slice();
    if (FX.q) {
      var q = FX.q.toLowerCase();
      list = list.filter(function (s) {
        return String(s.descrizione).toLowerCase().indexOf(q) >= 0 ||
          String(s.documento || '').toLowerCase().indexOf(q) >= 0;
      });
    }
    if (FX.filtroTipo !== 'tutti') list = list.filter(function (s) { return (s.tipo || 'altro') === FX.filtroTipo; });
    if (FX.filtroPersona !== 'tutti') list = list.filter(function (s) { return s.intestatario === FX.filtroPersona || s.dichiarante === FX.filtroPersona; });
    var cmp = {
      'data-desc': function (a, b) { return a.data < b.data ? 1 : -1; },
      'data-asc': function (a, b) { return a.data > b.data ? 1 : -1; },
      'imp-desc': function (a, b) { return Math.abs(b.importo) - Math.abs(a.importo); },
      'imp-asc': function (a, b) { return Math.abs(a.importo) - Math.abs(b.importo); },
      'nome': function (a, b) { return String(a.descrizione).localeCompare(String(b.descrizione)); }
    }[FX.sort];
    return list.sort(cmp);
  }
  function duplicatiRegistro(s) {
    var out = [];
    var d = G.fromIso(s.data), imp = Math.abs(Number(s.importo) || 0);
    var nome = String(s.descrizione).toLowerCase().slice(0, 6);
    G.S.movimenti.forEach(function (m) {
      var dm = G.fromIso(m.data);
      if (Math.abs(dm - d) <= 5 * 86400000 && Math.abs(Math.abs(m.importo) - imp) < 0.02 &&
          String(m.nome).toLowerCase().indexOf(nome) >= 0) out.push({ kind: 'uni', id: m.id, nome: m.nome, data: m.data });
    });
    return out;
  }
  function panelSolo() {
    var list = speseFiltrate();
    var tot = list.reduce(function (a, s) { return a + (Number(s.importo) || 0); }, 0);
    var totAnno = list.reduce(function (a, s) { return a + quotaAnno(s, FX.anno).quote; }, 0);
    var rows = list.map(function (s) {
      var q = quotaAnno(s, FX.anno);
      var tr = tracciabile(s.metodo);
      var dup = !s.link ? duplicatiRegistro(s) : [];
      var flags = '';
      if (!s.documento) flags += ' <span class="tag fx-w">doc?</span>';
      if (tr === false) flags += ' <span class="tag fx-w">contanti</span>';
      if (!s.intestatario || !s.dichiarante) flags += ' <span class="tag fx-w">persone?</span>';
      if (dup.length) flags += ' <span class="tag fx-w" title="Possibile doppione con una voce del registro">doppio?</span>';
      if (s.link) flags += ' <span class="tag fx-d" title="Collegata a una voce del registro: contata una volta sola">🔗</span>';
      if (s.piano && s.piano.on) flags += ' <span class="tag fx-d">' + q.idx + '/' + q.n + '</span>';
      return '<div class="fx-row' + (dup.length ? ' dup' : '') + '" data-sid="' + G.esc(s.id) + '">' +
        '<span class="d">' + G.dmy(G.fromIso(s.data)) + '</span>' +
        '<span class="nm">' + G.esc(s.descrizione) + flags +
        '<small>' + G.esc(nomeTipo(s.tipo)) + (s.metodo ? ' · ' + G.esc(s.metodo) : '') + '</small></span>' +
        '<span class="v">' + G.money(s.importo) + (s.piano && s.piano.on ? '<br><small style="font-size:9.5px;color:var(--info)">' + FX.anno + ': ' + G.money(q.quote) + '</small>' : '') + '</span>' +
        '<span class="fx-c1" style="font-size:11px">👤 ' + G.esc(nomePersona(s.intestatario)) + '</span>' +
        '<span class="fx-c2" style="font-size:11px">🧾 ' + G.esc(nomePersona(s.dichiarante)) + (s.quota < 100 ? ' ' + s.quota + '%' : '') + '</span>' +
        '<span class="acts"><button class="mini fx-edit" title="Modifica">✎</button>' +
        '<button class="mini fx-dup" title="Duplica">⧉</button>' +
        '<button class="mini danger fx-del" title="Elimina">🗑</button></span>' +
        '</div>';
    }).join('');
    return '<div class="modal" id="mFx730"><div class="mcard wide">' +
      '<h2>Spese solo-730 <button class="icon x" data-close title="Chiudi">✕</button></h2>' +
      '<p class="note ok">Questa sezione ha vita propria: <b>non compare nel registro</b>, non muove il saldo dei conti, non entra nei totali del mese né nell\'analisi dei flussi. Serve solo al calcolo fiscale.</p>' +
      '<div class="fx-stat">' +
      '<div class="t"><small>Spese registrate</small><b>' + G.fmtInt(FX.spese.length) + '</b></div>' +
      '<div class="t"><small>Filtrate</small><b>' + G.fmtInt(list.length) + '</b></div>' +
      '<div class="t"><small>Importo filtrato</small><b>' + G.money(tot) + '</b></div>' +
      '<div class="t"><small>Quota ' + FX.anno + '</small><b class="pos">' + G.money(totAnno) + '</b></div>' +
      '</div>' +
      '<div class="fx-bar">' +
      '<button class="primary" id="fxNew">＋ Nuova spesa</button>' +
      '<button id="fxPers">👥 Persone e regole</button>' +
      '<button id="fxRiep">📈 Riepilogo</button>' +
      '<button id="fxUndo">↩ Annulla</button>' +
      '<button id="fxExp">⬆ Esporta CSV</button>' +
      '<span style="flex:1"></span>' +
      '<span class="lbl">Anno</span><select id="fxAnno">' + anniOpts(FX.anno) + '</select>' +
      '</div>' +
      '<div class="an-controls">' +
      '<div class="search" style="max-width:220px"><span class="mag">⌕</span><input type="text" id="fxQ" value="' + G.esc(FX.q) + '" placeholder="Cerca descrizione o documento…"></div>' +
      '<span class="lbl">Tipo</span><select id="fxFT">' + opts([['tutti', 'Tutti']].concat(FX.tipi.map(function (t) { return [t.id, t.nome]; })), FX.filtroTipo, '') + '</select>' +
      '<span class="lbl">Persona</span><select id="fxFP">' + opts([['tutti', 'Tutti']].concat(FX.persone.map(function (p) { return [p.id, p.nome]; })), FX.filtroPersona, '') + '</select>' +
      '<span class="lbl">Ordina</span><select id="fxSort">' + opts([['data-desc', 'Data ↓'], ['data-asc', 'Data ↑'], ['imp-desc', 'Importo ↓'], ['imp-asc', 'Importo ↑'], ['nome', 'Descrizione A–Z']], FX.sort, '') + '</select>' +
      '<button class="mini" id="fxReset">✕ Reset</button>' +
      '</div>' +
      '<div style="max-height:44vh;overflow-y:auto">' + (rows || '<div class="fx-empty">Nessuna spesa solo-730: premi «＋ Nuova spesa».</div>') + '</div>' +
      '<div class="mfoot"><button class="primary" data-close>Chiudi</button></div>' +
      '</div></div>';
  }

  /* ══════════ PANNELLO: FORM SPESA SOLO-730 ══════════ */
  function panelForm() {
    var s = FX.editing ? FX.spese.find(function (x) { return x.id === FX.editing; }) : null;
    s = s || { data: G.iso(new Date()), descrizione: '', importo: '', tipo: '', metodo: 'Bonifico', intestatario: '', dichiarante: '', quota: 100, split: true, documento: '', note: '', piano: { on: false, percentuale: 50, anni: 10, annoInizio: FX.anno }, link: null };
    var p = s.piano || { on: false, percentuale: 50, anni: 10, annoInizio: FX.anno };
    var dup = s.id ? duplicatiRegistro(s) : [];
    return '<div class="modal" id="mFxForm"><div class="mcard">' +
      '<h2>' + (FX.editing ? 'Modifica spesa 730' : 'Nuova spesa 730') + ' <button class="icon x" data-close title="Chiudi">✕</button></h2>' +
      (dup.length ? '<div class="fx-warn">Possibile doppione: nel registro esiste «' + G.esc(dup[0].nome) + '» del ' + G.dmy(G.fromIso(dup[0].data)) + ' con importo simile. Collega la riga per contarla una volta sola, oppure ignora se sono spese diverse.</div>' : '') +
      '<div class="fgrid">' +
      '<div class="field full"><label>Descrizione</label><input type="text" id="fxSDesc" value="' + G.esc(s.descrizione) + '" placeholder="Es. Bonifico dentista, fattura idraulico"></div>' +
      '<div class="field"><label>Data pagamento</label><input type="date" id="fxSData" value="' + G.esc(s.data) + '"></div>' +
      '<div class="field"><label>Importo totale (€)</label><input type="number" id="fxSImp" step="0.01" value="' + G.esc(s.importo) + '" placeholder="350,00"></div>' +
      '<div class="field"><label>Tipo detrazione</label><select id="fxSTipo">' + tipiOpts(s.tipo, '— scegli —') + '</select></div>' +
      '<div class="field"><label>Metodo di pagamento</label><select id="fxSMet">' + metOpts(s.metodo) + '</select></div>' +
      '<div class="field"><label>Intestatario della spesa</label><select id="fxSInt">' + personeOpts(s.intestatario, '— scegli —') + '</select></div>' +
      '<div class="field"><label>Chi la scarica (dichiarante)</label><select id="fxSDic">' + dichiaranteOpts(s.dichiarante, '— scegli —') + '</select></div>' +
      '<div class="field"><label>Quota al dichiarante (%)</label><input type="number" id="fxSQuota" min="1" max="100" step="1" value="' + (s.quota == null ? 100 : s.quota) + '"></div>' +
      '<div class="field"><label>Documento</label><input type="text" id="fxSDoc" value="' + G.esc(s.documento || '') + '" placeholder="Es. fattura 128/2026"></div>' +
      '<div class="field full"><label>Note</label><input type="text" id="fxSNote" value="' + G.esc(s.note || '') + '" placeholder="Opzionale"></div>' +
      '</div>' +
      '<label class="switch" style="margin-top:10px"><input type="checkbox" id="fxSSplit"' + (s.split === false ? '' : ' checked') + '><span class="track"></span><span class="sl">La quota restante va all\'altro dichiarante</span></label>' +
      '<div class="hr"></div>' +
      '<label class="switch"><input type="checkbox" id="fxSPlanOn"' + (p.on ? ' checked' : '') + '><span class="track"></span><span class="sl">Detrazione ripartita in più anni</span></label>' +
      '<div class="fgrid" style="margin-top:8px">' +
      '<div class="field"><label>Percentuale detraibile (%)</label><input type="number" id="fxSPlanPct" min="1" max="100" step="1" value="' + (p.percentuale == null ? 50 : p.percentuale) + '"></div>' +
      '<div class="field"><label>Numero di quote annuali</label><input type="number" id="fxSPlanAnni" min="1" max="20" step="1" value="' + (p.anni == null ? 10 : p.anni) + '"></div>' +
      '<div class="field"><label>Anno prima quota</label><select id="fxSPlanAnno">' + anniOpts(p.annoInizio || FX.anno) + '</select></div>' +
      '<div class="field"><label>Quota annua calcolata</label><div id="fxSPlanQ" style="font-family:var(--disp);font-size:17px;font-weight:700;padding:6px 0">—</div></div>' +
      '</div>' +
      '<div id="fxSPlanRows"></div>' +
      '<p class="note" style="margin-top:8px">Esempio: 20.000 € al 50% in 10 anni → <b>1.000 € l\'anno</b>. Il riepilogo di ogni anno mostra la sua quota, non il totale.</p>' +
      (s.link ? '<p class="note ok" style="margin-top:8px">🔗 Collegata a una voce del registro: nel riepilogo viene contata una sola volta.</p>' : '') +
      '<div class="mfoot">' +
      (dup.length && !s.link ? '<button id="fxSLink" data-id="' + G.esc(dup[0].id) + '" data-kind="' + G.esc(dup[0].kind) + '">🔗 Collega al registro</button>' : '') +
      (s.link ? '<button id="fxSUnlink">⏏ Scollega</button>' : '') +
      '<button data-close>Annulla</button><button class="primary" id="fxSSave">Salva</button></div>' +
      '</div></div>';
  }

  /* ══════════ PANNELLO: RIEPILOGO ══════════ */
  function panelRiep() {
    var c = calcola(FX.anno);
    var dics = Object.keys(c.perDic);
    var blocks = dics.map(function (d) {
      var b = c.perDic[d];
      var rows = b.groups.map(function (g) {
        return '<tr><td>' + G.esc(g.tipo.nome) + (g.pers ? '<br><small style="color:var(--faint)">👤 ' + G.esc(nomePersona(g.pers)) + '</small>' : '') + '</td>' +
          '<td class="n">' + G.money(g.lordo) + '</td>' +
          '<td class="n">' + (g.franchigia ? G.money(g.franchigia) : '—') + '</td>' +
          '<td class="n' + (g.tagliato ? ' cut' : '') + '">' + (g.tetto ? G.money(g.tetto) : '—') + '</td>' +
          '<td class="n">' + G.money(g.base) + '</td>' +
          '<td class="n">' + g.tipo.aliquota + '%</td>' +
          '<td class="n"><b class="pos">' + G.money(g.detrazione) + '</b></td></tr>';
      }).join('');
      return '<div class="fx-dic"><div class="hd"><b>🧾 ' + G.esc(nomePersona(d)) + '</b>' +
        '<span class="note" style="padding:3px 8px">' + G.fmtInt(b.groups.length) + ' gruppi</span>' +
        '<span class="tot">' + G.money(b.detrazione) + '</span></div>' +
        '<div style="overflow-x:auto"><table class="fx-tb"><tr><th>Tipo / intestatario</th><th class="n">Speso</th><th class="n">Franchigia</th><th class="n">Tetto</th><th class="n">Base</th><th class="n">Aliq.</th><th class="n">Detrazione</th></tr>' +
        rows + '</table></div></div>';
    }).join('');
    var pr = c.problemi;
    var warns = '';
    if (pr.noPers.length) warns += '<div class="fx-warn">' + G.fmtInt(pr.noPers.length) + ' righe senza intestatario o dichiarante: non entrano nel calcolo finché non le assegni.</div>';
    if (pr.noTracc.length) warns += '<div class="fx-warn">' + G.fmtInt(pr.noTracc.length) + ' righe pagate in contanti: escluse dalla detrazione.</div>';
    if (pr.noDoc.length) warns += '<div class="fx-warn">' + G.fmtInt(pr.noDoc.length) + ' righe senza riferimento documento: da completare prima dell\'invio.</div>';
    var fonti = {};
    c.righe.forEach(function (r) { fonti[r.fonte] = (fonti[r.fonte] || 0) + 1; });
    var fonteTxt = Object.keys(fonti).map(function (k) { return (FONTI[k] || '') + ' ' + G.fmtInt(fonti[k]); }).join(' · ');
    return '<div class="modal" id="mFxRiep"><div class="mcard wide">' +
      '<h2>Riepilogo detrazioni <button class="icon x" data-close title="Chiudi">✕</button></h2>' +
      '<div class="an-controls"><span class="lbl">Anno fiscale</span><select id="fxRAnno">' + anniOpts(FX.anno) + '</select>' +
      '<button class="mini" id="fxRPers">👥 Persone e regole</button>' +
      '<button class="mini" id="fxRExp">⬆ Esporta per commercialista</button>' +
      '<button class="mini" id="fxRDet">⬇ Esporta dettaglio righe</button></div>' +
      '<div class="fx-stat">' +
      '<div class="t"><small>Anno</small><b>' + FX.anno + '</b></div>' +
      '<div class="t"><small>Righe conteggiate</small><b>' + G.fmtInt(c.righe.length) + '</b></div>' +
      '<div class="t"><small>Spesa lorda</small><b>' + G.money(c.totLordo) + '</b></div>' +
      '<div class="t"><small>Detrazione potenziale</small><b class="pos">' + G.money(c.totDetr) + '</b></div>' +
      '</div>' +
      '<p class="note">Fonti unite: ' + fonteTxt + ' — 📒 registro · 🧾 solo-730 · 📎 allegati. Le righe collegate al registro sono contate una volta sola.</p>' +
      warns +
      (blocks || '<div class="fx-empty">Nessuna spesa detraibile per il ' + FX.anno + '. Marca le voci del registro o inserisci spese nella sezione solo-730.</div>') +
      '<p class="note warn">Quella mostrata è la <b>detrazione potenziale</b>, non il rimborso che arriverà: il rimborso effettivo dipende dalla capienza IRPEF e dagli altri redditi. Aliquote, tetti e franchigie vanno verificati per l\'anno in corso.</p>' +
      '<div class="mfoot"><button class="primary" data-close>Chiudi</button></div>' +
      '</div></div>';
  }

  G.on('panels.html', function () { return panelPers() + panelSolo() + panelForm() + panelRiep(); });

  /* ══════════ AZIONI ══════════ */
  function reopen(sel) {
    G.refresh();
    setTimeout(function () { G.openM(sel); if (sel === '#mFxForm') updatePlanPreview(); }, 50);
  }
  function updatePlanPreview() {
    var imp = parseFloat(G.getVal('fxSImp')) || 0;
    var on = G.getChk('fxSPlanOn');
    var pct = parseFloat(G.getVal('fxSPlanPct')) || 0;
    var anni = Math.max(1, parseInt(G.getVal('fxSPlanAnni'), 10) || 1);
    var inizio = parseInt(G.getVal('fxSPlanAnno'), 10) || FX.anno;
    var q = on ? imp * pct / 100 / anni : imp;
    G.setText('fxSPlanQ', G.money(q) + (on ? ' × ' + anni + ' anni' : ''));
    G.setHTML('fxSPlanRows', on ? pianoRows({ importo: imp, piano: { on: true, percentuale: pct, anni: anni, annoInizio: inizio } }) : '');
  }
  function saveSpesa() {
    var desc = G.getVal('fxSDesc').trim();
    var data = G.getVal('fxSData');
    var imp = parseFloat(G.getVal('fxSImp'));
    var tipo = G.getVal('fxSTipo');
    var int = G.getVal('fxSInt'), dic = G.getVal('fxSDic');
    if (!desc || !data || isNaN(imp) || imp <= 0) { G.toast('Descrizione, data e importo positivo obbligatori', 'err'); return; }
    if (!tipo) { G.toast('Scegli il tipo di detrazione', 'err'); return; }
    if (!int || !dic) { G.toast('Intestatario e dichiarante vanno scelti', 'err'); return; }
    var met = G.getVal('fxSMet');
    if (tracciabile(met) === false) G.toast('Attenzione: pagamento in contanti, non detraibile', 'warn');
    fxSnapshot(FX.editing ? 'modifica spesa' : 'nuova spesa');
    var obj = {
      id: FX.editing || G.uid(),
      descrizione: desc, data: data, importo: imp, tipo: tipo, metodo: met,
      intestatario: int, dichiarante: dic,
      quota: Math.max(1, Math.min(100, parseFloat(G.getVal('fxSQuota')) || 100)),
      split: G.getChk('fxSSplit'),
      documento: G.getVal('fxSDoc').trim(),
      note: G.getVal('fxSNote').trim(),
      piano: {
        on: G.getChk('fxSPlanOn'),
        percentuale: Math.max(1, Math.min(100, parseFloat(G.getVal('fxSPlanPct')) || 50)),
        anni: Math.max(1, Math.min(20, parseInt(G.getVal('fxSPlanAnni'), 10) || 10)),
        annoInizio: parseInt(G.getVal('fxSPlanAnno'), 10) || FX.anno
      },
      link: FX.pendingLink || null
    };
    if (FX.editing) {
      var i = FX.spese.findIndex(function (x) { return x.id === FX.editing; });
      if (i >= 0) { obj.link = FX.spese[i].link || obj.link; FX.spese[i] = obj; }
    } else FX.spese.push(obj);
    FX.editing = null; FX.pendingLink = null;
    save();
    G.closeM('#mFxForm');
    reopen('#mFx730');
    G.toast('Spesa 730 salvata', null, { label: 'Annulla', fn: fxUndo });
  }
  function exportSolo() {
    var csv = '\n#Sezione solo-730\n#Generato il;' + G.dmy(new Date()) + '\n\n' +
      'Data;Descrizione;Importo;TipoDetrazione;Metodo;Intestatario;Dichiarante;Quota;Documento;Note;Pluriennale;Percentuale;Anni;AnnoInizio\n';
    FX.spese.forEach(function (s) {
      var p = s.piano || {};
      csv += [G.dmy(G.fromIso(s.data)), String(s.descrizione).replace(/;/g, '|'), G.csvNum(s.importo),
        nomeTipo(s.tipo), s.metodo || '', nomePersona(s.intestatario), nomePersona(s.dichiarante),
        String(s.quota == null ? 100 : s.quota), String(s.documento || '').replace(/;/g, '|'),
        String(s.note || '').replace(/;/g, '|'), p.on ? 'Sì' : 'No',
        p.percentuale || '', p.anni || '', p.annoInizio || ''].join(';') + '\n';
    });
    G.download('Solo730_' + G.iso(new Date()) + '.csv', csv);
    G.toast('Sezione solo-730 esportata');
  }
  function exportRiep() {
    var c = calcola(FX.anno);
    var csv = '\n#Riepilogo detrazioni ' + FX.anno + '\n#Generato il;' + G.dmy(new Date()) +
      '\n#Nota;Detrazione potenziale, non rimborso effettivo\n\n' +
      'Dichiarante;TipoDetrazione;Intestatario;SpesoLordo;Franchigia;Tetto;BaseDetraibile;Aliquota;Detrazione\n';
    c.groups.slice().sort(function (a, b) {
      return String(nomePersona(a.dic)).localeCompare(String(nomePersona(b.dic))) || a.tipo.nome.localeCompare(b.tipo.nome);
    }).forEach(function (g) {
      csv += [nomePersona(g.dic), g.tipo.nome, g.pers ? nomePersona(g.pers) : '',
        G.csvNum(g.lordo), G.csvNum(g.franchigia), G.csvNum(g.tetto), G.csvNum(g.base),
        g.tipo.aliquota + '%', G.csvNum(g.detrazione)].join(';') + '\n';
    });
    csv += '\n;;;;;;;TOTALE;' + G.csvNum(c.totDetr) + '\n';
    G.download('Riepilogo_730_' + FX.anno + '.csv', csv);
    G.toast('Riepilogo esportato');
  }
  function exportDettaglio() {
    var c = calcola(FX.anno);
    var csv = '\n#Dettaglio righe detraibili ' + FX.anno + '\n\n' +
      'Fonte;Data;Descrizione;Importo;BasePercento;TipoDetrazione;Intestatario;Dichiarante;Quota;Metodo;Documento;QuotaAnno\n';
    c.righe.slice().sort(function (a, b) { return a.data < b.data ? -1 : 1; }).forEach(function (r) {
      csv += [FONTI[r.fonte] || r.fonte, G.dmy(G.fromIso(r.data)), String(r.descrizione).replace(/;/g, '|'),
        G.csvNum(r.importo), (r.basePct == null ? 100 : r.basePct) + '%', nomeTipo(r.tipo),
        nomePersona(r.intestatario), nomePersona(r.dichiarante), (r.quota == null ? 100 : r.quota) + '%',
        r.metodo || '', String(r.documento || '').replace(/;/g, '|'),
        r.n ? (r.idx + '/' + r.n) : ''].join(';') + '\n';
    });
    G.download('Dettaglio_730_' + FX.anno + '.csv', csv);
    G.toast('Dettaglio righe esportato');
  }

  /* ══════════ DELEGAZIONE EVENTI (una sola volta) ══════════ */
  function bindOnce() {
    document.addEventListener('click', function (ev) {
      var t = ev.target;
      var cl = t.closest('#mFxPers [data-close],#mFx730 [data-close],#mFxForm [data-close],#mFxRiep [data-close]');
      if (cl) { var m = cl.closest('.modal'); if (m) m.classList.remove('open'); if (m && m.id === 'mFxForm') { FX.editing = null; FX.pendingLink = null; } return; }

      if (t.closest('#fxBtn730')) { FX.editing = null; reopen('#mFx730'); return; }
      if (t.closest('#fxBtnRiep')) { reopen('#mFxRiep'); return; }
      if (t.closest('#fxNew')) { FX.editing = null; FX.pendingLink = null; reopen('#mFxForm'); return; }
      if (t.closest('#fxPers') || t.closest('#fxRPers')) { reopen('#mFxPers'); return; }
      if (t.closest('#fxRiep')) { reopen('#mFxRiep'); return; }
      if (t.closest('#fxUndo')) { fxUndo(); return; }
      if (t.closest('#fxExp')) { exportSolo(); return; }
      if (t.closest('#fxRExp')) { exportRiep(); return; }
      if (t.closest('#fxRDet')) { exportDettaglio(); return; }
      if (t.closest('#fxReset')) { FX.q = ''; FX.filtroTipo = 'tutti'; FX.filtroPersona = 'tutti'; FX.sort = 'data-desc'; reopen('#mFx730'); return; }

      var ed = t.closest('.fx-edit');
      if (ed) { FX.editing = ed.closest('.fx-row').dataset.sid; FX.pendingLink = null; reopen('#mFxForm'); return; }
      var dp = t.closest('.fx-dup');
      if (dp) {
        var id = dp.closest('.fx-row').dataset.sid;
        var s = FX.spese.find(function (x) { return x.id === id; });
        if (s) {
          fxSnapshot('duplicazione');
          var c = JSON.parse(JSON.stringify(s)); c.id = G.uid();
          FX.spese.push(c); save(); reopen('#mFx730');
          G.toast('Spesa duplicata', null, { label: 'Annulla', fn: fxUndo });
        }
        return;
      }
      var dl = t.closest('.fx-del');
      if (dl) {
        var sid = dl.closest('.fx-row').dataset.sid;
        var sp = FX.spese.find(function (x) { return x.id === sid; });
        if (sp && window.confirm('Eliminare «' + sp.descrizione + '» dalla sezione solo-730?\nIl registro e i saldi non vengono toccati.')) {
          fxSnapshot('eliminazione');
          FX.spese = FX.spese.filter(function (x) { return x.id !== sid; });
          save(); reopen('#mFx730');
          G.toast('Spesa 730 eliminata', null, { label: 'Annulla', fn: fxUndo });
        }
        return;
      }

      if (t.closest('#fxSSave')) { saveSpesa(); return; }
      if (t.closest('#fxSLink')) {
        var b = t.closest('#fxSLink');
        FX.pendingLink = { kind: b.dataset.kind, id: b.dataset.id };
        G.toast('Collegamento pronto: salva per confermare');
        return;
      }
      if (t.closest('#fxSUnlink')) { FX.pendingLink = null; if (FX.editing) { var ss = FX.spese.find(function (x) { return x.id === FX.editing; }); if (ss) ss.link = null; } G.toast('Collegamento rimosso: salva per confermare'); return; }

      if (t.closest('#fxPAdd')) { FX.persone.push({ id: G.uid(), nome: 'Nuova persona', ruolo: 'carico' }); save(); reopen('#mFxPers'); return; }
      if (t.closest('#fxPSave')) {
        document.querySelectorAll('#mFxPers .fx-pers[data-pid]').forEach(function (r) {
          var p = personaById(r.dataset.pid); if (!p) return;
          p.nome = r.querySelector('.fx-pn').value.trim() || p.nome;
          p.ruolo = r.querySelector('.fx-pr').value;
        });
        save(); reopen('#mFxPers'); G.toast('Persone salvate'); return;
      }
      var pdel = t.closest('.fx-pdel');
      if (pdel) {
        var pid = pdel.closest('.fx-pers').dataset.pid;
        var usata = FX.spese.some(function (s) { return s.intestatario === pid || s.dichiarante === pid; });
        if (usata && !window.confirm('Questa persona è usata in alcune spese 730. Eliminarla comunque?')) return;
        FX.persone = FX.persone.filter(function (x) { return x.id !== pid; });
        save(); reopen('#mFxPers'); return;
      }
      if (t.closest('#fxTAdd')) { FX.tipi.push({ id: G.uid(), nome: 'Nuovo tipo', aliquota: 19, tetto: 0, franchigia: 0, scope: 'dichiarazione' }); save(); reopen('#mFxPers'); return; }
      if (t.closest('#fxTSave')) { saveTipi(); return; }
      if (t.closest('#fxTReset')) {
        if (window.confirm('Ripristinare aliquote, tetti e franchigie ai valori standard?')) {
          FX.tipi = JSON.parse(JSON.stringify(TIPI_DEFAULT)); save(); reopen('#mFxPers'); G.toast('Valori standard ripristinati');
        }
        return;
      }
      var tdel = t.closest('.fx-tdel');
      if (tdel) {
        var tid = tdel.closest('.fx-tipo').dataset.tid;
        FX.tipi = FX.tipi.filter(function (x) { return x.id !== tid; });
        save(); reopen('#mFxPers'); return;
      }

      if (t.closest('#fxDwSave')) { saveDrawerFisco(); return; }
      if (t.closest('#fxDwToSolo')) { copyToSolo(); return; }
    });

    document.addEventListener('change', function (ev) {
      var t = ev.target;
      if (t.id === 'fxAnno' || t.id === 'fxRAnno') { FX.anno = parseInt(t.value, 10); save(); reopen(t.id === 'fxAnno' ? '#mFx730' : '#mFxRiep'); return; }
      if (t.id === 'fxFT') { FX.filtroTipo = t.value; reopen('#mFx730'); return; }
      if (t.id === 'fxFP') { FX.filtroPersona = t.value; reopen('#mFx730'); return; }
      if (t.id === 'fxSort') { FX.sort = t.value; reopen('#mFx730'); return; }
      if (['fxSPlanOn', 'fxSPlanPct', 'fxSPlanAnni', 'fxSPlanAnno', 'fxSImp'].indexOf(t.id) >= 0) { updatePlanPreview(); return; }
    });
    document.addEventListener('input', function (ev) {
      var t = ev.target;
      if (t.id === 'fxQ') { FX.q = t.value; G.refresh(); setTimeout(function () { G.openM('#mFx730'); var q = document.getElementById('fxQ'); if (q) { q.focus(); q.setSelectionRange(q.value.length, q.value.length); } }, 40); return; }
      if (['fxSPlanPct', 'fxSPlanAnni', 'fxSImp'].indexOf(t.id) >= 0) updatePlanPreview();
    });
  }
  function saveTipi() {
    document.querySelectorAll('#mFxPers .fx-tipo[data-tid]').forEach(function (r) {
      var t = tipoById(r.dataset.tid); if (!t) return;
      t.nome = r.querySelector('.fx-tn').value.trim() || t.nome;
      t.aliquota = Math.max(0, Math.min(100, parseFloat(r.querySelector('.fx-ta').value) || 0));
      t.tetto = Math.max(0, parseFloat(r.querySelector('.fx-tt').value) || 0);
      t.franchigia = Math.max(0, parseFloat(r.querySelector('.fx-tf').value) || 0);
      t.scope = r.querySelector('.fx-ts').value;
    });
    save(); reopen('#mFxPers'); G.toast('Regole di detrazione salvate');
  }
  function currentDrawerRec() {
    var nome = document.getElementById('dwTitle') ? document.getElementById('dwTitle').textContent : '';
    return G.S.spese.find(function (r) { return r.nome === nome; }) ||
           G.S.movimenti.find(function (r) { return r.nome === nome; }) || null;
  }
  function saveDrawerFisco() {
    var rec = currentDrawerRec();
    if (!rec) { G.toast('Voce non individuata', 'err'); return; }
    var f = readFiscoFields('fxD_');
    G.mutate(function () {
      rec.extra = rec.extra || {};
      if (f.on) rec.extra.fisco = f; else delete rec.extra.fisco;
      G.cloudSet(G.recordCol(rec), rec);
    }, f.on ? 'Dati 730 salvati su ' + rec.nome : 'Detrazione rimossa da ' + rec.nome);
    G.closeDrawer();
  }
  function copyToSolo() {
    var rec = currentDrawerRec();
    if (!rec) { G.toast('Voce non individuata', 'err'); return; }
    var f = readFiscoFields('fxD_');
    if (!f.on) { G.toast('Attiva prima «Spesa detraibile»', 'warn'); return; }
    fxSnapshot('copia dal registro');
    FX.spese.push({
      id: G.uid(), descrizione: rec.nome,
      data: rec.data || G.iso(new Date()),
      importo: Math.abs(Number(rec.importo) || 0),
      tipo: f.tipo, metodo: metOfRec(rec) || 'Bonifico',
      intestatario: f.intestatario, dichiarante: f.dichiarante,
      quota: f.quota, split: f.split, documento: f.documento, note: 'Copiata dal registro',
      piano: { on: false, percentuale: 50, anni: 10, annoInizio: FX.anno },
      link: { kind: rec.frequenza ? 'ric' : 'uni', id: rec.id }
    });
    save(); G.closeDrawer(); reopen('#mFx730');
    G.toast('Copiata nella sezione solo-730 e collegata', null, { label: 'Annulla', fn: fxUndo });
  }

  /* ══════════ AVVIO ══════════ */
  G.on('lifecycle.init', function () {
    if (FX.initialized) return;
    FX.initialized = true;
    injectStyle(); load(); bindOnce(); G.refresh();
    G.toast('Modulo 730 attivo · ' + FX.persone.length + ' persone · ' + FX.tipi.length + ' tipi di detrazione');
  });
  G.on('lifecycle.unlock', function () { setTimeout(attachCloud, 1200); });
  G.on('lifecycle.cloudReady', function () { setTimeout(attachCloud, 600); });

  if (G.S && G.S.spese && !FX.initialized) {
    FX.initialized = true;
    injectStyle(); load(); bindOnce(); G.refresh();
  }
})();
