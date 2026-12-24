 /* ============================================================================
   GestioneFamiglia — modulo PIANI (v3)
   Finanziamenti con calcolo ed estinzione, e piani MANUALI (PayPal 3 rate,
   rateizzazioni): fornitore reale, rate a mano, nessun calcolo né legame.
   Apertura pannelli con ridisegno del contenuto; la data si digita e il
   calendario si apre perché i campi non ridisegnano. Banca e conto visibili.
   ========================================================================== */
(function () {
  'use strict';
  var G = window.GF;
  if (!G) { if (window.console) console.error('[piani] nucleo GF assente'); return; }

  var LS_PN='gf_piani_v1';
  var PN={ sims:[], initialized:false, src:'', est:null, nuovoTipo:'mutuo' };
  var TIPI=[['mutuo','Mutuo prima casa'],['mutuo2','Mutuo seconda casa'],['prestito','Prestito / finanziamento'],['leasing','Leasing'],['manuale','Piano manuale (PayPal, rateizzazioni)']];

  function rec(src){ return G.S.spese.find(function(x){return x.id===src;})||G.S.movimenti.find(function(x){return x.id===src;})||null; }
  function pianoOf(r){ return r&&r.extra&&r.extra.piano&&Array.isArray(r.extra.piano.righe)?r.extra.piano:null; }
  function conPiano(){ return G.S.spese.filter(function(r){return !!pianoOf(r);}).concat(G.S.movimenti.filter(function(r){return !!pianoOf(r);})); }
  function isManuale(p){ return p&&p.tipo==='manuale'; }
  function load(){ try{ var d=JSON.parse(localStorage.getItem(LS_PN)); PN.sims=d&&Array.isArray(d.sims)?d.sims:[]; }catch(e){ PN.sims=[]; } }
  function save(){ try{ localStorage.setItem(LS_PN,JSON.stringify({sims:PN.sims.slice(0,40)})); }catch(e){}
    if(G.cloud&&G.cloud.on&&G.cloud.db&&!G.isLocked()){ try{ G.cloud.db.collection('Piani').doc('simulazioni').set({sims:PN.sims.slice(0,40),ts:new Date().toISOString()}).catch(function(){}); }catch(e){} } }
  function round(v){ return Math.round((Number(v)||0)*100)/100; }

  /* ══════════ APERTURA PANNELLI ══════════ */
  function apri(sel){ G.refresh(); G.openM(sel); }
  function apriPiano(src){ PN.src=src; apri('#mPnEdit'); }
  function apriEst(src){ PN.src=src; PN.est=null; apri('#mPnEst'); }

  function genera(capitale,tasso,durata,primaData,metodo){
    var C=Number(capitale)||0,n=Math.max(1,parseInt(durata,10)||1),i=(Number(tasso)||0)/100/12;
    var d=G.fromIso(primaData),res=C,out=[],rataFissa=i>0?C*i/(1-Math.pow(1+i,-n)):C/n,capFisso=C/n;
    for(var k=0;k<n;k++){
      var data=new Date(d.getFullYear(),d.getMonth()+k,d.getDate(),12),inte=res*i;
      var cap=metodo==='italiano'?capFisso:rataFissa-inte; if(k===n-1) cap=res;
      var rata=cap+inte; res=Math.max(0,res-cap);
      out.push({n:k+1,data:G.iso(data),rata:round(rata),cap:round(cap),int:round(inte),res:round(res),ass:0,alt:0,nota:'',pagata:false});
    }
    return out;
  }
  function stimaTasso(p){ var r0=p.righe[0]; if(!r0) return 0; var res0=(Number(r0.res)||0)+(Number(r0.cap)||0); if(!res0) return 0; return (Number(r0.int)||0)/res0*12*100; }
  function interessiAnno(p,anno){ return p.righe.filter(function(x){return String(x.data).slice(0,4)===String(anno);}).reduce(function(a,x){return a+(Number(x.int)||0);},0); }
  function simulInt(res,i,n,rata){ var r=res,tot=0; for(var k=0;k<n;k++){ var inte=r*i,cap=Math.min(r,rata-inte); tot+=inte; r=Math.max(0,r-cap); } return round(tot); }

  function analizza(p,dataStr,tipoFin,parziale,importoParz,modo){
    var righe=p.righe,D=G.fromIso(dataStr);
    var passate=righe.filter(function(x){return G.fromIso(x.data)<=D;}),future=righe.filter(function(x){return G.fromIso(x.data)>D;});
    var residuo=passate.length?passate[passate.length-1].res:((p.meta&&p.meta.capitale)?p.meta.capitale:(righe[0]?righe[0].res+righe[0].cap:0));
    var intFuturi=future.reduce(function(a,x){return a+(Number(x.int)||0);},0);
    var rataAtt=future.length?future[0].rata:(passate.length?passate[passate.length-1].rata:0),nRes=future.length;
    var tasso=(p.meta&&p.meta.tasso)||stimaTasso(p),penPct=0;
    if(tipoFin==='prestito'||tipoFin==='leasing') penPct=nRes>12?1:0.5;
    var base=residuo,nuovaRes=residuo,nuoviInt=0,nuovaRata=rataAtt,nuovoN=nRes;
    var importo=Math.max(0,Math.min(residuo,Number(importoParz)||0));
    if(parziale){
      nuovaRes=residuo-importo; var i=tasso/100/12;
      if(modo==='durata'){ nuovaRata=rataAtt; nuovoN=i>0?Math.ceil(-Math.log(1-nuovaRes*i/nuovaRata)/Math.log(1+i)):Math.ceil(nuovaRes/nuovaRata);
        if(!isFinite(nuovoN)||nuovoN<1) nuovoN=1; nuoviInt=simulInt(nuovaRes,i,nuovoN,nuovaRata); }
      else { nuovoN=nRes; nuovaRata=i>0?nuovaRes*i/(1-Math.pow(1+i,-nuovoN)):nuovaRes/nuovoN; nuoviInt=simulInt(nuovaRes,i,nuovoN,nuovaRata); }
      base=importo;
    }
    var penale=round(base*penPct/100),esborso=round(base+penale);
    var intRisparmiati=round(parziale?intFuturi-nuoviInt:intFuturi),detrPersa=round(intRisparmiati*0.19),netto=round(intRisparmiati-penale-detrPersa);
    return {data:dataStr,residuo:round(residuo),nRes:nRes,rataAtt:round(rataAtt),intFuturi:round(intFuturi),penPct:penPct,penale:penale,esborso:esborso,
      detrPersa:detrPersa,netto:netto,intRisparmiati:intRisparmiati,parziale:parziale,importo:round(importo),modo:modo,
      nuovaRes:round(nuovaRes),nuovaRata:round(nuovaRata),nuovoN:nuovoN,nuoviInt:round(nuoviInt),tasso:round(tasso*100)/100};
  }

  function injectStyle(){
    if(document.getElementById('pn-style')) return;
    var s=document.createElement('style'); s.id='pn-style';
    s.textContent=[
      '.tag.pn-p{color:var(--violet);border-style:solid;font-weight:700}',
      '.tag.pn-m{color:var(--amber);border-style:solid;font-weight:700}',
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
      '.pn-kv{display:grid;grid-template-columns:1fr auto;gap:3px 10px;font-size:11.5px}',
      '.pn-kv span:nth-child(even){text-align:right;font-variant-numeric:tabular-nums;font-weight:600}',
      '.pn-warn{border:1px solid rgba(255,176,32,.4);background:rgba(255,176,32,.08);border-radius:10px;padding:8px 10px;font-size:11.5px;color:var(--warn);margin-bottom:8px}',
      '.pn-ok{border:1px solid rgba(61,220,132,.4);background:rgba(61,220,132,.08);border-radius:10px;padding:8px 10px;font-size:11.5px;color:var(--ok);margin-bottom:8px}',
      '.pn-empty{padding:22px 12px;text-align:center;color:var(--faint);font-size:12px}',
      '.pn-mrow{display:grid;grid-template-columns:44px 130px 1fr 110px 90px 34px;gap:6px;align-items:center;margin-bottom:6px}',
      '.pn-mrow input{padding:4px 6px;font-size:11.5px;border-radius:7px;min-width:0}',
      '.pn-bar{height:8px;border-radius:5px;background:var(--bg2);border:1px solid var(--line);overflow:hidden;margin-top:6px}',
      '.pn-bar i{display:block;height:100%;background:linear-gradient(90deg,var(--violet),var(--lime))}',
      '.pn-sw{display:flex;align-items:center;justify-content:space-between;gap:10px;width:100%}',
      '@media (max-width:760px){.pn-stat{grid-template-columns:1fr 1fr}.pn-mrow{grid-template-columns:36px 1fr 90px}.pn-mrow .pn-m3{grid-column:1/-1}}'
    ].join('\n');
    document.head.appendChild(s);
  }
  function opts(list,sel,empty){ var h=empty!=null?'<option value="">'+G.esc(empty)+'</option>':'';
    return h+list.map(function(o){ var v=Array.isArray(o)?o[0]:o,l=Array.isArray(o)?o[1]:o;
      return '<option value="'+G.esc(v)+'"'+(v===sel?' selected':'')+'>'+G.esc(l)+'</option>'; }).join(''); }
  function personeOpts(sel){ var list=[]; try{ var d=JSON.parse(localStorage.getItem('gf_fisco_v1')); if(d&&d.persone) list=d.persone.map(function(p){return [p.id,p.nome];}); }catch(e){}
    if(!list.length) list=[['matteo','Matteo'],['marta','Marta'],['camilla','Camilla'],['carlotta','Carlotta']]; return opts(list,sel,'— scegli —'); }
  function dicOpts(sel){ var list=[]; try{ var d=JSON.parse(localStorage.getItem('gf_fisco_v1')); if(d&&d.persone) list=d.persone.filter(function(p){return p.ruolo==='dichiarante';}).map(function(p){return [p.id,p.nome];}); }catch(e){}
    if(!list.length) list=[['matteo','Matteo'],['marta','Marta']]; return opts(list,sel,'— scegli —'); }
  function contoLabel(r){ return r?(r.banca==='F'?'Fineco':'Intesa')+' · '+(G.CONTO_LBL[r.conto]||r.conto):''; }

  /* ══════════ HOOK ══════════ */
  G.on('row.tags',function(o){
    var r=rec(o.src),p=r?pianoOf(r):null; if(!p) return [];
    if(isManuale(p)) return ['<span class="tag pn-m" title="Piano manuale allegato">📐 man</span>'];
    var out=['<span class="tag pn-p" title="Piano di ammortamento allegato">📐</span>'];
    if(o.ym){ var riga=p.righe.find(function(x){return String(x.data).slice(0,7)===o.ym;});
      if(riga){ var delta=Math.abs(Math.abs(G.effImporto(r,o.ym))-(Number(riga.rata)||0));
        if(delta>0.02) out.push('<span class="tag pn-d" title="La rata inserita differisce dal piano">Δ piano '+G.money(delta)+'</span>'); } }
    return out;
  });
  G.on('row.extra',function(o){
    var r=rec(o.src),p=r?pianoOf(r):null; if(!p||!o.ym) return [];
    var riga=p.righe.find(function(x){return String(x.data).slice(0,7)===o.ym;}); if(!riga) return [];
    if(isManuale(p)) return ['<small class="pn-line">📐 '+G.esc(p.fornitore||'piano manuale')+' · rata '+G.money(riga.rata)+(riga.pagata?' · pagata':'')+'</small>'];
    return ['<small class="pn-line">📐 capitale '+G.money(riga.cap)+' · interessi '+G.money(riga.int)+' · residuo '+G.money(riga.res)+'</small>'];
  });
  G.on('fisco.rows',function(anno){
    var out=[];
    conPiano().forEach(function(r){
      var p=pianoOf(r); if(isManuale(p)) return;
      var tot=interessiAnno(p,anno); if(!tot) return;
      var cfg=p.fisco||{};
      out.push({fonte:'allegato',key:'piano@'+r.id+'@'+anno,data:anno+'-12-31',descrizione:'Interessi '+r.nome+' '+anno,
        importo:tot,tipo:'mutuo',metodo:'Addebito SDD',intestatario:cfg.intestatario||'',dichiarante:cfg.dichiarante||'',
        quota:cfg.quota==null?100:cfg.quota,split:cfg.split!==false,basePct:100,documento:'Piano di ammortamento',piano:null});
    });
    return out;
  });
  G.on('toolbar.buttons',function(){ return '<button id="pnBtn" title="Piani di ammortamento e piani manuali">📐 <span class="t">Piani</span> <b>'+G.fmtInt(conPiano().length)+'</b></button>'; });

  G.on('drawer.sections',function(o,src){
    if(!src) return '';
    var p=pianoOf(src);
    if(!p) return '<div class="hr"></div><div class="field"><label>Piano</label><button class="mini" id="pnAttach" data-src="'+G.esc(src.id)+'">📐 Allega piano</button>'+
      '<p class="note" style="margin-top:6px">Finanziamento (calcolo ed estinzione) oppure piano manuale (PayPal, rateizzazioni): nessun calcolo, solo scadenze.</p></div>';
    if(isManuale(p)){
      var riga=p.righe.find(function(x){return String(x.data).slice(0,7)===o.ym;});
      return '<div class="hr"></div><div class="field"><label>Piano manuale · '+G.esc(p.fornitore||'')+' · '+G.esc(contoLabel(src))+'</label>'+
        (riga?'<div class="pn-kv"><span>Rata</span><span>'+G.money(riga.rata)+'</span><span>Stato</span><span>'+(riga.pagata?'pagata':'da pagare')+'</span></div>':'<p class="note">Nessuna rata in questo mese.</p>')+
        '<div class="mfoot" style="justify-content:flex-start;margin-top:8px"><button class="mini" id="pnOpen" data-src="'+G.esc(src.id)+'">📐 Apri piano</button></div></div>';
    }
    var riga2=p.righe.find(function(x){return String(x.data).slice(0,7)===o.ym;});
    var q=riga2?Math.abs(Math.abs(G.effImporto(src,o.ym))-riga2.rata):0;
    return '<div class="hr"></div><div class="field"><label>Piano di ammortamento · '+G.esc(contoLabel(src))+'</label>'+
      (riga2?'<div class="pn-kv"><span>Rata da piano</span><span>'+G.money(riga2.rata)+'</span><span>Quota capitale</span><span>'+G.money(riga2.cap)+'</span>'+
        '<span>Quota interessi</span><span class="pos">'+G.money(riga2.int)+'</span><span>Debito residuo</span><span>'+G.money(riga2.res)+'</span></div>':'<p class="note">Nessuna rata del piano in questo mese.</p>')+
      (q>0.02?'<div class="pn-warn" style="margin-top:8px">La rata inserita differisce dal piano di '+G.money(q)+'. Il piano non sovrascrive nulla.</div>':'')+
      '<div class="mfoot" style="justify-content:flex-start;margin-top:8px"><button class="mini" id="pnOpen" data-src="'+G.esc(src.id)+'">📐 Apri piano</button>'+
      '<button class="mini primary" id="pnEst" data-src="'+G.esc(src.id)+'">⚡ Simula estinzione</button></div></div>';
  });

  /* ══════════ PANNELLI ══════════ */
  function panelList(){
    var rows=conPiano().map(function(r){
      var p=pianoOf(r),oggi=G.iso(new Date());
      if(isManuale(p)){
        var daPag=p.righe.filter(function(x){return !x.pagata;}).length;
        return '<div class="pn-card" data-src="'+G.esc(r.id)+'"><div class="hd"><b>'+G.esc(r.nome)+'</b><span class="tag pn-m">manuale</span>'+
          '<span style="font-size:11px;color:var(--muted)">'+G.esc(p.fornitore||'')+' · '+G.esc(contoLabel(r))+'</span><span style="flex:1"></span>'+
          '<button class="mini pn-open">📐 Apri</button></div>'+
          '<div class="meta">'+G.fmtInt(p.righe.length)+' rate · '+G.fmtInt(daPag)+' da pagare · totale '+G.money(p.righe.reduce(function(a,x){return a+x.rata;},0))+'</div></div>';
      }
      var pass=p.righe.filter(function(x){return x.data<=oggi;}),res=pass.length?pass[pass.length-1].res:((p.meta&&p.meta.capitale)||0);
      var tot=p.righe.reduce(function(a,x){return a+x.rata;},0);
      var pag=tot?(tot-p.righe.filter(function(x){return x.data>oggi;}).reduce(function(a,x){return a+x.rata;},0))/tot*100:0;
      var prox=p.righe.find(function(x){return x.data>oggi;});
      return '<div class="pn-card" data-src="'+G.esc(r.id)+'"><div class="hd"><b>'+G.esc(r.nome)+'</b><span class="tag pn-p">'+G.esc((TIPI.find(function(t){return t[0]===p.tipo;})||['',p.tipo])[1])+'</span>'+
        '<span style="font-size:11px;color:var(--muted)">'+G.esc(contoLabel(r))+' · '+G.fmtInt(p.righe.length)+' rate · tasso '+(p.meta&&p.meta.tasso!=null?p.meta.tasso:round(stimaTasso(p)))+'%</span>'+
        '<span style="flex:1"></span><button class="mini pn-open">📐 Piano</button><button class="mini primary pn-est">⚡ Estinzione</button></div>'+
        '<div class="meta">Debito residuo oggi <b>'+G.money(res)+'</b> · pagato '+Math.round(pag)+'% · prossima rata '+(prox?G.dmy(G.fromIso(prox.data)):'concluso')+'</div>'+
        '<div class="pn-bar"><i style="width:'+pag.toFixed(1)+'%"></i></div></div>';
    }).join('');
    var cand=G.S.spese.filter(function(r){return !pianoOf(r);}).concat(G.S.movimenti.filter(function(r){return !pianoOf(r);}));
    return '<div class="modal" id="mPnList"><div class="mcard wide"><h2>Piani <button class="icon x" data-close>✕</button></h2>'+
      '<p class="note">Il piano è un documento allegato: non genera movimenti e non modifica la rata che inserisci tu. Il finanziamento alimenta gli interessi detraibili e l\'estinzione; il piano manuale è solo uno scadenziario.</p>'+
      '<div style="max-height:38vh;overflow-y:auto">'+(rows||'<div class="pn-empty">Nessun piano allegato.</div>')+'</div>'+
      '<div class="an-sub">Allega un piano</div><div class="fgrid">'+
      '<div class="field"><label>Voce</label><select id="pnSrc">'+opts(cand.map(function(r){return [r.id,r.nome+' · '+contoLabel(r)];}),'','— scegli —')+'</select></div>'+
      '<div class="field"><label>Tipo</label><select id="pnTipo">'+opts(TIPI,'mutuo','')+'</select></div></div>'+
      '<div class="mfoot" style="justify-content:flex-start"><button class="primary" id="pnNew">📐 Allega</button></div>'+
      '<div class="mfoot"><button class="primary" data-close>Chiudi</button></div></div></div>';
  }

  function panelEdit(){
    var r=rec(PN.src),p=r?pianoOf(r):null;
    if(!r) return '<div class="modal" id="mPnEdit"><div class="mcard wide"><h2>Piano <button class="icon x" data-close>✕</button></h2><div class="pn-empty">Nessuna voce selezionata: apri un piano da una voce o dall\'elenco.</div><div class="mfoot"><button id="pnBack">← Elenco</button><button class="primary" data-close>Chiudi</button></div></div></div>';
    var man=p&&isManuale(p);
    var m=(p&&p.meta)||{capitale:120000,tasso:3.2,durata:240,metodo:'francese',dataPrima:G.iso(new Date())};
    var oggi=G.iso(new Date());
    var body='';
    if(!p){
      body='<p class="note">Nessun piano su questa voce. Scegli come crearlo.</p>'+
        '<div class="mfoot" style="justify-content:flex-start">'+
        '<button class="primary" id="pnStartFin">✦ Finanziamento: calcola o importa CSV</button>'+
        '<button id="pnStartMan">📐 Piano manuale: rate a mano</button></div>';
    } else if(man){
      body='<div class="fgrid"><div class="field"><label>Fornitore reale</label><input type="text" id="pnForn" value="'+G.esc(p.fornitore||'')+'" placeholder="Es. PayPal, Amazon, negozio"></div>'+
        '<div class="field"><label>Nota</label><input type="text" id="pnNotaM" value="'+G.esc(p.nota||'')+'" placeholder="Opzionale"></div></div>'+
        '<div class="mfoot" style="justify-content:flex-start"><button class="primary" id="pnMAdd">＋ Rata</button><button id="pnMSave">💾 Salva piano manuale</button>'+
        '<button class="danger" id="pnDel">🗑 Rimuovi piano</button></div>'+
        '<div class="pn-mrow" style="font-size:9.5px;text-transform:uppercase;color:var(--faint);font-weight:600"><span>N.</span><span>Data</span><span>Descrizione</span><span>Importo</span><span>Pagata</span><span></span></div>'+
        '<div style="max-height:34vh;overflow-y:auto">'+(p.righe.map(function(x,i){
          return '<div class="pn-mrow" data-i="'+i+'"><span>'+(i+1)+'</span><input type="date" class="pn-md" value="'+G.esc(x.data)+'">'+
            '<input type="text" class="pn-mx pn-m3" value="'+G.esc(x.nota||'')+'" placeholder="Descrizione">'+
            '<input type="number" class="pn-mi" step="0.01" value="'+x.rata+'">'+
            '<label class="switch"><input type="checkbox" class="pn-mp"'+(x.pagata?' checked':'')+'><span class="track"></span></label>'+
            '<button class="icon danger pn-mdel">✕</button></div>';
        }).join('')||'<div class="pn-empty">Nessuna rata: premi «＋ Rata».</div>')+'</div>'+
        '<p class="note">Nessun calcolo, nessun tasso, nessun collegamento: le rate sono quelle che inserisci tu.</p>';
    } else {
      var rows=p.righe.map(function(x){
        var cls=x.data<oggi?'past':(x.data.slice(0,7)===oggi.slice(0,7)?'cur':'');
        var mx=Math.max.apply(null,[1].concat(p.righe.map(function(z){return z.rata;})));
        return '<tr class="'+cls+'"><td>'+x.n+' · '+G.dmy(G.fromIso(x.data))+'</td><td>'+G.money(x.rata)+'</td><td>'+G.money(x.cap)+'</td><td class="pos">'+G.money(x.int)+'</td><td>'+G.money(x.res)+'</td>'+
          '<td style="text-align:left"><i style="display:inline-block;height:8px;border-radius:3px;width:'+(x.cap/mx*60).toFixed(1)+'px;background:var(--blue)"></i><i style="display:inline-block;height:8px;border-radius:3px;width:'+(x.int/mx*60).toFixed(1)+'px;background:var(--magenta)"></i></td></tr>';
      }).join('');
      var err=p.errori||[];
      body='<div class="mfoot" style="justify-content:flex-start"><button class="primary" id="pnImp">⬇ Carica CSV della banca</button>'+
        '<button id="pnCalc">✦ Ricalcola dai parametri</button><button id="pnExp">⬆ Esporta</button>'+
        '<button class="danger" id="pnDel">🗑 Rimuovi</button></div>'+
        '<input type="file" id="pnFile" accept=".csv,.txt" class="hide">'+
        '<div class="an-sub">Parametri</div><div class="fgrid">'+
        '<div class="field"><label>Capitale iniziale (€)</label><input type="number" id="pnCap" step="0.01" value="'+m.capitale+'"></div>'+
        '<div class="field"><label>Tasso annuo (%)</label><input type="number" id="pnTasso" step="0.01" value="'+m.tasso+'"></div>'+
        '<div class="field"><label>Durata (mesi)</label><input type="number" id="pnDur" step="1" min="1" value="'+m.durata+'"></div>'+
        '<div class="field"><label>Data prima rata</label><input type="date" id="pnPrima" value="'+m.dataPrima+'"></div>'+
        '<div class="field"><label>Metodo</label><select id="pnMetodo">'+opts([['francese','Francese · rata costante'],['italiano','Italiano · capitale costante']],m.metodo,'')+'</select></div>'+
        '<div class="field"><label>Tipo</label><select id="pnTipoE">'+opts(TIPI.filter(function(t){return t[0]!=='manuale';}),p.tipo||'mutuo','')+'</select></div></div>'+
        '<div class="an-sub">Intestazione 730 (quota interessi)</div><div class="fgrid">'+
        '<div class="field"><label>Intestatario</label><select id="pnInt">'+personeOpts((p.fisco&&p.fisco.intestatario)||'')+'</select></div>'+
        '<div class="field"><label>Chi scarica</label><select id="pnDic">'+dicOpts((p.fisco&&p.fisco.dichiarante)||'')+'</select></div>'+
        '<div class="field"><label>Quota (%)</label><input type="number" id="pnQuota" min="1" max="100" value="'+((p.fisco&&p.fisco.quota)||100)+'"></div>'+
        '<div class="field"><label>&nbsp;</label><button class="mini" id="pnFiscoSave" style="width:100%">💾 Salva intestazione</button></div></div>'+
        (err.length?'<div class="pn-warn">'+err.length+' anomalie: '+G.esc(err.slice(0,4).join(' · '))+'</div>':'<p class="pn-ok">Controlli superati.</p>')+
        '<div class="an-sub">Rate ('+p.righe.length+')</div>'+
        '<div style="max-height:34vh;overflow:auto">'+(p.righe.length?'<table class="pn-tb"><tr><th>Rata</th><th>Totale</th><th>Capitale</th><th>Interessi</th><th>Residuo</th><th>Composizione</th></tr>'+rows+'</table>':'<div class="pn-empty">Nessuna rata: carica il CSV o calcolalo.</div>')+'</div>';
    }
    return '<div class="modal" id="mPnEdit"><div class="mcard wide"><h2>Piano · '+G.esc(r.nome)+' · '+G.esc(contoLabel(r))+' <button class="icon x" data-close>✕</button></h2>'+
      '<div class="mfoot" style="justify-content:flex-start"><button id="pnBack">← Elenco</button>'+
      (p&&!man?'<button class="primary" id="pnEst2">⚡ Simula estinzione</button>':'')+
      (p?'<button class="mini" id="pnToggleTipo">'+(man?'Passa a finanziamento':'Passa a manuale')+'</button>':'')+'</div>'+
      body+'<div class="mfoot"><button class="primary" data-close>Chiudi</button></div></div></div>';
  }

  function kvEst(a){
    return '<span>Esborso per estinguere'+(a.parziale?' (quota parziale)':'')+'</span><span>'+G.money(a.esborso)+'</span>'+
      '<span>Penale ('+a.penPct+'%)</span><span>'+G.money(a.penale)+'</span>'+
      '<span>Interessi risparmiati</span><span class="pos">'+G.money(a.intRisparmiati)+'</span>'+
      '<span>Detrazione 19% che perdi</span><span class="neg">−'+G.money(a.detrPersa)+'</span>'+
      '<span><b>Risparmio netto reale</b></span><span class="'+(a.netto>0?'pos':'neg')+'"><b>'+G.money(a.netto)+'</b></span>'+
      (a.parziale?'<span>Nuovo debito residuo</span><span>'+G.money(a.nuovaRes)+'</span><span>Nuova rata</span><span>'+G.money(a.nuovaRata)+'</span><span>Rate residue dopo</span><span>'+G.fmtInt(a.nuovoN)+'</span>':'');
  }
  function confronto(sims){
    var rows=sims.map(function(s){ return '<tr><td>'+G.esc(s.nome)+'</td><td>'+G.dmy(G.fromIso(s.res.data))+'</td><td>'+G.money(s.res.esborso)+'</td><td>'+G.money(s.res.intRisparmiati)+'</td><td>'+G.money(s.res.penale)+'</td><td>'+G.money(s.res.detrPersa)+'</td><td class="'+(s.res.netto>0?'pos':'neg')+'"><b>'+G.money(s.res.netto)+'</b></td></tr>'; }).join('');
    var best=sims.slice().sort(function(a,b){return b.res.netto-a.res.netto;})[0];
    return '<div style="overflow-x:auto;margin-bottom:10px"><table class="pn-tb"><tr><th>Scenario</th><th>Data</th><th>Esborso</th><th>Int. risparmiati</th><th>Penale</th><th>Detr. persa</th><th>Netto</th></tr>'+rows+'</table>'+
      '<p class="pn-ok" style="margin-top:8px">Più conveniente: <b>'+G.esc(best.nome)+'</b> con '+G.money(best.res.netto)+' di risparmio netto.</p></div>';
  }
  function panelEst(){
    var r=rec(PN.src),p=r?pianoOf(r):null;
    if(!p||isManuale(p)) return '<div class="modal" id="mPnEst"><div class="mcard wide"><h2>Estinzione <button class="icon x" data-close>✕</button></h2><div class="pn-empty">Disponibile solo per i finanziamenti con piano di ammortamento.</div><div class="mfoot"><button id="pnEBack">← Piano</button><button class="primary" data-close>Chiudi</button></div></div></div>';
    var e=PN.est||{},data=e.data||G.iso(new Date()),tipo=e.tipo||p.tipo||'mutuo',parz=!!e.parziale,imp=e.importo||0,modo=e.modo||'durata';
    var a=analizza(p,data,tipo,parz,imp,modo);
    var sims=PN.sims.filter(function(s){return s.src===PN.src;});
    var simRows=sims.map(function(s){
      return '<div class="pn-sim" data-sid="'+G.esc(s.id)+'"><div class="hd"><b>'+G.esc(s.nome)+'</b>'+
        '<span class="tag pn-p">'+(s.res.parziale?'parziale · '+(s.res.modo==='durata'?'accorcia durata':'riduci rata'):'totale')+'</span>'+
        '<span style="font-size:11px;color:var(--muted)">'+G.dmy(G.fromIso(s.res.data))+'</span>'+
        '<span class="net '+(s.res.netto>0?'pos':'neg')+'">'+G.money(s.res.netto)+'</span><button class="mini danger pn-sdel">✕</button></div>'+
        '<div class="pn-kv"><span>Esborso</span><span>'+G.money(s.res.esborso)+'</span><span>Interessi risparmiati</span><span>'+G.money(s.res.intRisparmiati)+'</span>'+
        '<span>Penale</span><span>'+G.money(s.res.penale)+'</span><span>Detrazione persa</span><span>'+G.money(s.res.detrPersa)+'</span></div></div>';
    }).join('');
    return '<div class="modal" id="mPnEst"><div class="mcard wide"><h2>Estinzione anticipata · '+G.esc(r.nome)+' · '+G.esc(contoLabel(r))+' <button class="icon x" data-close>✕</button></h2>'+
      '<div class="fgrid"><div class="field"><label>Data di estinzione</label><input type="date" id="pnEData" value="'+data+'"></div>'+
      '<div class="field"><label>Tipo finanziamento</label><select id="pnETipo">'+opts(TIPI.filter(function(t){return t[0]!=='manuale';}),tipo,'')+'</select></div>'+
      '<div class="field"><label>Importo parziale (€)</label><input type="number" id="pnEImp" step="0.01" min="0" value="'+imp+'"'+(parz?'':' disabled')+'></div>'+
      '<div class="field"><label>Modalità</label><select id="pnEModo"'+(parz?'':' disabled')+'>'+opts([['durata','Accorcia la durata'],['rata','Riduci la rata']],modo,'')+'</select></div></div>'+
      '<label class="switch pn-sw" style="margin:8px 0"><span class="sl">Estinzione parziale invece che totale</span><input type="checkbox" id="pnEParz"'+(parz?' checked':'')+'><span class="track"></span></label>'+
      '<div class="pn-stat"><div class="t"><small>Debito residuo</small><b id="pnERes">'+G.money(a.residuo)+'</b></div>'+
      '<div class="t"><small>Rate residue</small><b id="pnEN">'+G.fmtInt(a.nRes)+'</b></div>'+
      '<div class="t"><small>Rata attuale</small><b id="pnERata">'+G.money(a.rataAtt)+'</b></div>'+
      '<div class="t"><small>Interessi futuri</small><b class="tra" id="pnEInt">'+G.money(a.intFuturi)+'</b></div></div>'+
      '<div class="pn-sim"><div class="hd"><b>Esito alla data scelta</b><span class="net '+(a.netto>0?'pos':'neg')+'" id="pnENetto">'+G.money(a.netto)+'</span></div>'+
      '<div class="pn-kv" id="pnEKv">'+kvEst(a)+'</div></div>'+
      (tipo==='mutuo'||tipo==='mutuo2'?'<p class="pn-ok">Mutuo residenziale: nessuna penale (Bersani). Il netto tiene già conto della detrazione persa.</p>'
        :'<div class="pn-warn">Prestito: penale fino all\'1% se la vita residua supera un anno, 0,5% sotto. Verifica il contratto.</div>')+
      '<div class="mfoot" style="justify-content:flex-start"><input type="text" id="pnENome" placeholder="Nome scenario, es. Giugno dopo premio" style="flex:1;min-width:200px">'+
      '<button class="primary" id="pnESave">💾 Salva scenario</button><button id="pnEBack">← Piano</button></div>'+
      '<div class="an-sub">Scenari salvati e confronto</div>'+(sims.length>1?confronto(sims):'')+
      '<div style="max-height:26vh;overflow-y:auto">'+(simRows||'<div class="pn-empty">Nessuno scenario salvato.</div>')+'</div>'+
      '<div class="mfoot"><button class="primary" data-close>Chiudi</button></div></div></div>';
  }

  G.on('panels.html',function(){ return panelList()+panelEdit()+panelEst(); });

  /* ══════════ CSV ══════════ */
  function parsePiano(txt){
    if(txt.charCodeAt(0)===0xFEFF) txt=txt.slice(1);
    var righe=txt.split(/\r?\n/).map(function(r){return r.trim().replace(/"/g,'');}).filter(Boolean);
    var hi=righe.findIndex(function(r){ var l=r.toLowerCase(); return l.indexOf('datarata')>=0||(l.indexOf('numero')>=0&&l.indexOf('rata')>=0); });
    if(hi<0) return {err:'Intestazione non trovata: NumeroRata;DataRata;Rata;QuotaCapitale;QuotaInteressi;DebitoResiduo'};
    var sep=righe[hi].indexOf(';')>=0?';':',',head=righe[hi].split(sep).map(function(h){return h.trim().toLowerCase();});
    function ix(names){ for(var i=0;i<names.length;i++){ var k=head.indexOf(names[i].toLowerCase()); if(k>=0) return k; } return -1; }
    var iN=ix(['NumeroRata','Numero','Rata n']),iD=ix(['DataRata','Data','Scadenza']),iR=ix(['Rata','RataTotale','ImportoRata']),
        iC=ix(['QuotaCapitale','Capitale','Principal']),iI=ix(['QuotaInteressi','Interessi','Interest']),iRes=ix(['DebitoResiduo','Residuo','CapitaleResiduo']),
        iA=ix(['Assicurazione']),iAl=ix(['AltreSpese']),iNo=ix(['Nota']);
    if(iD<0||iR<0) return {err:'Colonne DataRata o Rata mancanti.'};
    function get(c,i){ return i>=0&&i<c.length?c[i].trim():''; }
    var out=[],err=[],prevRes=null;
    for(var r=hi+1;r<righe.length;r++){
      if(righe[r].charAt(0)==='#') continue;
      var c=righe[r].split(sep),d=G.parseData(get(c,iD)),rata=G.parseImporto(get(c,iR));
      if(!d||isNaN(rata)){ err.push('riga '+(r+1)+' illeggibile'); continue; }
      var cap=G.parseImporto(get(c,iC)),inte=G.parseImporto(get(c,iI)),res=G.parseImporto(get(c,iRes));
      var ass=G.parseImporto(get(c,iA))||0,alt=G.parseImporto(get(c,iAl))||0;
      if(isNaN(cap)) cap=rata-(isNaN(inte)?0:inte)-ass-alt;
      if(isNaN(inte)) inte=rata-cap-ass-alt;
      if(isNaN(res)) res=prevRes==null?0:Math.max(0,prevRes-cap);
      var n=parseInt(get(c,iN),10)||(out.length+1),somma=cap+inte+ass+alt;
      if(Math.abs(somma-rata)>0.02) err.push('rata '+n+': componenti ≠ rata');
      if(prevRes!=null&&Math.abs(prevRes-cap-res)>0.05) err.push('rata '+n+': residuo non coerente');
      if(out.length&&G.fromIso(out[out.length-1].data)>=d) err.push('rata '+n+': data non successiva');
      out.push({n:n,data:G.iso(d),rata:round(rata),cap:round(cap),int:round(inte),res:round(res),ass:round(ass),alt:round(alt),nota:get(c,iNo),pagata:false});
      prevRes=res;
    }
    if(!out.length) return {err:'Nessuna rata leggibile.'};
    return {righe:out,errori:err};
  }
  function exportPiano(){
    var r=rec(PN.src),p=r?pianoOf(r):null; if(!p) return;
    var csv='NumeroRata;DataRata;Rata;QuotaCapitale;QuotaInteressi;DebitoResiduo;Assicurazione;AltreSpese;Nota\n';
    p.righe.forEach(function(x){ csv+=[x.n,G.dmy(G.fromIso(x.data)),G.csvNum(x.rata),G.csvNum(x.cap||0),G.csvNum(x.int||0),G.csvNum(x.res||0),G.csvNum(x.ass||0),G.csvNum(x.alt||0),String(x.nota||'').replace(/;/g,'|')].join(';')+'\n'; });
    G.download('Piano_'+r.nome.replace(/\s+/g,'_')+'.csv',csv); G.toast('Piano esportato');
  }
  function writePiano(r,righe,meta,tipo,errori,fornitore){
    G.mutate(function(){
      r.extra=r.extra||{}; var old=pianoOf(r);
      r.extra.piano={tipo:tipo,meta:meta||{},righe:righe,errori:errori||[],fisco:(old&&old.fisco)||{},fornitore:fornitore||(old&&old.fornitore)||'',nota:(old&&old.nota)||''};
      if(tipo!=='manuale'&&r.extra.fisco){ delete r.extra.fisco; G.toast('Flag 730 rimosso dalla rata: gli interessi arrivano dal piano','warn'); }
      G.cloudSet(G.recordCol(r),r);
    },'Piano allegato: '+righe.length+' rate');
  }
  function aggiornaEst(){
    var r=rec(PN.src),p=r?pianoOf(r):null; if(!p||isManuale(p)) return;
    var e=PN.est||{};
    var a=analizza(p,e.data||G.iso(new Date()),e.tipo||p.tipo,!!e.parziale,e.importo||0,e.modo||'durata');
    G.setText('pnERes',G.money(a.residuo)); G.setText('pnEN',G.fmtInt(a.nRes));
    G.setText('pnERata',G.money(a.rataAtt)); G.setText('pnEInt',G.money(a.intFuturi));
    var net=document.getElementById('pnENetto'); if(net){ net.textContent=G.money(a.netto); net.className='net '+(a.netto>0?'pos':'neg'); }
    G.setHTML('pnEKv',kvEst(a));
  }
  function leggiRigheManuali(){
    var r=rec(PN.src),p=r?pianoOf(r):null; if(!p) return null;
    p.fornitore=G.getVal('pnForn').trim(); p.nota=G.getVal('pnNotaM').trim();
    document.querySelectorAll('#mPnEdit .pn-mrow[data-i]').forEach(function(row){
      var x=p.righe[+row.dataset.i]; if(!x) return;
      x.data=row.querySelector('.pn-md').value||x.data;
      x.nota=row.querySelector('.pn-mx').value;
      x.rata=parseFloat(row.querySelector('.pn-mi').value)||0;
      x.pagata=row.querySelector('.pn-mp').checked;
    });
    return p;
  }

  /* ══════════ EVENTI ══════════ */
  function bindOnce(){
    document.addEventListener('click',function(ev){
      var t=ev.target;
      var cl=t.closest('#mPnList [data-close],#mPnEdit [data-close],#mPnEst [data-close]');
      if(cl){ var m=cl.closest('.modal'); if(m) m.classList.remove('open'); return; }

      if(t.closest('#pnBtn')){ apri('#mPnList'); return; }
      if(t.closest('#pnBack')){ apri('#mPnList'); return; }
      if(t.closest('#pnEBack')){ apriPiano(PN.src); return; }
      var at=t.closest('#pnAttach'); if(at){ apriPiano(at.dataset.src); return; }
      var po=t.closest('#pnOpen'); if(po){ apriPiano(po.dataset.src); return; }
      var pe=t.closest('#pnEst'); if(pe){ apriEst(pe.dataset.src); return; }
      var co=t.closest('.pn-open'); if(co){ apriPiano(co.closest('.pn-card').dataset.src); return; }
      var ce=t.closest('.pn-est'); if(ce){ apriEst(ce.closest('.pn-card').dataset.src); return; }

      if(t.closest('#pnNew')){
        var s=G.getVal('pnSrc'); if(!s){ G.toast('Scegli una voce','warn'); return; }
        var tipo=G.getVal('pnTipo')||'mutuo',r=rec(s); if(!r) return;
        PN.src=s; PN.nuovoTipo=tipo;
        if(tipo==='manuale') writePiano(r,[],{},'manuale',[],'');
        apri('#mPnEdit'); return;
      }
      if(t.closest('#pnStartMan')){ var r0=rec(PN.src); if(!r0) return;
        writePiano(r0,[],{},'manuale',[],''); apriPiano(PN.src); return; }
      if(t.closest('#pnStartFin')){ var r0b=rec(PN.src); if(!r0b) return;
        var meta0={capitale:120000,tasso:3.2,durata:240,dataPrima:G.iso(new Date()),metodo:'francese'};
        writePiano(r0b,genera(meta0.capitale,meta0.tasso,meta0.durata,meta0.dataPrima,meta0.metodo),meta0,PN.nuovoTipo==='manuale'?'mutuo':PN.nuovoTipo,[]);
        apriPiano(PN.src); return; }

      if(t.closest('#pnToggleTipo')){ var r2=rec(PN.src),p2=pianoOf(r2); if(!p2) return;
        var nuovo=isManuale(p2)?'mutuo':'manuale';
        G.mutate(function(){ p2.tipo=nuovo; r2.extra.piano=p2; G.cloudSet(G.recordCol(r2),r2); },'Tipo piano: '+nuovo);
        apriPiano(PN.src); return; }
      if(t.closest('#pnMAdd')){ var p3=leggiRigheManuali(); if(!p3) return;
        var r3=rec(PN.src);
        p3.righe.push({n:p3.righe.length+1,data:G.iso(new Date()),rata:0,cap:0,int:0,res:0,nota:'',pagata:false});
        G.mutate(function(){ r3.extra.piano=p3; G.cloudSet(G.recordCol(r3),r3); },'Rata aggiunta');
        apriPiano(PN.src); return; }
      if(t.closest('#pnMSave')){ var p4=leggiRigheManuali(); if(!p4) return;
        var r4=rec(PN.src);
        p4.righe.sort(function(a,b){return a.data<b.data?-1:1;}); p4.righe.forEach(function(x,i){x.n=i+1;});
        G.mutate(function(){ r4.extra.piano=p4; G.cloudSet(G.recordCol(r4),r4); },'Piano manuale salvato');
        apriPiano(PN.src); return; }
      var md=t.closest('.pn-mdel');
      if(md){ var p5=leggiRigheManuali(); if(!p5) return;
        var r5=rec(PN.src);
        p5.righe.splice(+md.closest('.pn-mrow').dataset.i,1); p5.righe.forEach(function(x,i){x.n=i+1;});
        G.mutate(function(){ r5.extra.piano=p5; G.cloudSet(G.recordCol(r5),r5); },'Rata rimossa');
        apriPiano(PN.src); return; }

      if(t.closest('#pnImp')){ var f=document.getElementById('pnFile'); if(f) f.click(); return; }
      if(t.closest('#pnCalc')){ var r6=rec(PN.src); if(!r6) return;
        var meta={capitale:parseFloat(G.getVal('pnCap'))||0,tasso:parseFloat(G.getVal('pnTasso'))||0,durata:parseInt(G.getVal('pnDur'),10)||1,dataPrima:G.getVal('pnPrima')||G.iso(new Date()),metodo:G.getVal('pnMetodo')};
        if(meta.capitale<=0||meta.durata<=0){ G.toast('Capitale e durata obbligatori','err'); return; }
        writePiano(r6,genera(meta.capitale,meta.tasso,meta.durata,meta.dataPrima,meta.metodo),meta,G.getVal('pnTipoE')||'mutuo',[]);
        apriPiano(PN.src); return; }
      if(t.closest('#pnExp')){ exportPiano(); return; }
      if(t.closest('#pnDel')){ var r7=rec(PN.src);
        if(r7&&window.confirm('Rimuovere il piano? La rata nel registro non cambia.')){
          G.mutate(function(){ delete r7.extra.piano; G.cloudSet(G.recordCol(r7),r7); },'Piano rimosso');
          apri('#mPnList'); } return; }
      if(t.closest('#pnFiscoSave')){ var r8=rec(PN.src),p8=pianoOf(r8); if(!p8) return;
        G.mutate(function(){ p8.fisco={intestatario:G.getVal('pnInt'),dichiarante:G.getVal('pnDic'),quota:parseFloat(G.getVal('pnQuota'))||100,split:true}; r8.extra.piano=p8; G.cloudSet(G.recordCol(r8),r8); },'Intestazione 730 salvata');
        apriPiano(PN.src); return; }
      if(t.closest('#pnEst2')){ apriEst(PN.src); return; }

      if(t.closest('#pnESave')){ var r9=rec(PN.src),p9=pianoOf(r9); if(!p9) return;
        var nome=G.getVal('pnENome').trim()||('Scenario '+(PN.sims.length+1)),e2=PN.est||{};
        var res=analizza(p9,e2.data||G.iso(new Date()),e2.tipo||p9.tipo,!!e2.parziale,e2.importo||0,e2.modo||'durata');
        PN.sims.unshift({id:G.uid(),src:PN.src,nome:nome,res:res,at:new Date().toISOString()});
        save(); apri('#mPnEst'); G.toast('Scenario salvato: '+nome); return; }
      var sd=t.closest('.pn-sdel');
      if(sd){ PN.sims=PN.sims.filter(function(x){return x.id!==sd.closest('.pn-sim').dataset.sid;}); save(); apri('#mPnEst'); return; }
    });

    document.addEventListener('change',function(ev){
      var t=ev.target;
      if(t.id==='pnFile'){ var file=t.files[0]; if(!file) return;
        var rd=new FileReader();
        rd.onload=function(){ var res=parsePiano(String(rd.result));
          if(res.err){ G.toast(res.err,'err'); t.value=''; return; }
          var r=rec(PN.src); if(!r) return;
          var old=pianoOf(r);
          var meta={capitale:(old&&old.meta&&old.meta.capitale)||(res.righe[0].res+res.righe[0].cap),
            tasso:(old&&old.meta&&old.meta.tasso)||round(stimaTasso({righe:res.righe})),
            durata:res.righe.length,dataPrima:res.righe[0].data,metodo:(old&&old.meta&&old.meta.metodo)||'francese'};
          writePiano(r,res.righe,meta,(old&&old.tipo&&old.tipo!=='manuale'?old.tipo:(PN.nuovoTipo==='manuale'?'mutuo':PN.nuovoTipo)),res.errori);
          if(res.errori.length) G.toast(res.errori.length+' anomalie: vedi il riquadro','warn');
          apriPiano(PN.src); t.value=''; };
        rd.readAsText(file); return; }
      if(t.id==='pnETipo'){ PN.est=PN.est||{}; PN.est.tipo=t.value; apri('#mPnEst'); return; }
      if(t.id==='pnEParz'){
        PN.est=PN.est||{}; PN.est.parziale=t.checked;
        PN.est.data=G.getVal('pnEData')||G.iso(new Date());
        PN.est.tipo=G.getVal('pnETipo'); PN.est.importo=parseFloat(G.getVal('pnEImp'))||0; PN.est.modo=G.getVal('pnEModo')||'durata';
        var impEl=document.getElementById('pnEImp'),modoEl=document.getElementById('pnEModo');
        if(impEl) impEl.disabled=!t.checked; if(modoEl) modoEl.disabled=!t.checked;
        aggiornaEst(); return; }
      if(t.id==='pnEModo'){ PN.est=PN.est||{}; PN.est.modo=t.value; aggiornaEst(); return; }
      if(t.id==='pnEData'){ PN.est=PN.est||{}; PN.est.data=t.value||G.iso(new Date()); aggiornaEst(); return; }
    });
    document.addEventListener('input',function(ev){
      var t=ev.target;
      if(t.id==='pnEImp'){ PN.est=PN.est||{}; PN.est.importo=parseFloat(t.value)||0; aggiornaEst(); return; }
      if(t.id==='pnEData'){ PN.est=PN.est||{}; PN.est.data=t.value||G.iso(new Date()); aggiornaEst(); return; }
    });
  }

  /* ══════════ AVVIO ══════════ */
  function start(){
    if(PN.initialized) return;
    PN.initialized=true; injectStyle(); load(); bindOnce(); G.refresh();
  }
  G.on('lifecycle.init',function(){ start(); G.toast('Modulo piani attivo · '+conPiano().length+' piani allegati'); });
  if(G.S&&G.S.spese&&G.S.spese.length&&!PN.initialized) start();
})();
