// Officina Iodice – interfaccia (v3). Grafica e flussi della v2.0, dati su Supabase tramite l'API.
import { Archivio, ErroreApi } from './lib/sync.js';
import { parseEuroToCents, formatCents } from './lib/core/money.js';
import { riepilogoMese, testoRiepilogo } from './lib/core/domain.js';

/* ---------- utilità ---------- */
const $=(s,r=document)=>r.querySelector(s);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const uid=()=>crypto.randomUUID();
const z=n=>String(n).padStart(2,'0');
const ymd=d=>d.getFullYear()+'-'+z(d.getMonth()+1)+'-'+z(d.getDate());
const today=()=>ymd(new Date());
const parseYmd=s=>{const [y,m,d]=String(s).split('-').map(Number);return new Date(y,(m||1)-1,d||1)};
const fmtD=s=>s?parseYmd(s).toLocaleDateString('it-IT',{day:'numeric',month:'short',year:'numeric'}):'';
const fmtLong=s=>parseYmd(s).toLocaleDateString('it-IT',{weekday:'long',day:'numeric',month:'long'});
// Numeri scritti all'italiana: "1.234,56" → 1234.56 (prima veniva letto 1,234).
const num=s=>{if(typeof s==='number')return isFinite(s)?s:0;const c=parseEuroToCents(s);return c==null||Number.isNaN(c)?0:c/100};
const fmtN=n=>(Number(n)||0).toLocaleString('it-IT',{maximumFractionDigits:2});
const eur=n=>formatCents(Math.round((Number(n)||0)*100));
const addDays=(s,n)=>{const d=parseYmd(s);d.setDate(d.getDate()+n);return ymd(d)};
const byNome=(a,b)=>(a.nome||'').localeCompare(b.nome||'','it');
const byDataOra=(a,b)=>((a.data||'')+(a.ora||'')).localeCompare((b.data||'')+(b.ora||''));
const byIngDesc=(a,b)=>((b.dataIngresso||'')+(b.agg||0)).localeCompare((a.dataIngresso||'')+(a.agg||0));
const clone=o=>JSON.parse(JSON.stringify(o||{}));
const importoValido=s=>{const c=parseEuroToCents(s);return !Number.isNaN(c)};

/* ---------- stati ---------- */
const STATI={accettato:['Accettato','#64748b'],lavorazione:['In lavorazione','#2563eb'],ricambi:['Attesa ricambi','#d97706'],pronto:['Pronto al ritiro','#16a34a'],consegnato:['Consegnato','#94a3b8']};
const PSTATI={bozza:['Bozza','#64748b'],inviato:['Inviato','#2563eb'],accettato:['Accettato','#16a34a'],rifiutato:['Rifiutato','#dc2626']};
const ASTATI={programmato:['Programmato','#2563eb'],arrivato:['Arrivato','#16a34a'],annullato:['Annullato','#94a3b8']};
const badge=(m,k)=>{const s=m[k]||[k||'—','#64748b'];return `<span class="badge" style="--c:${s[1]}">${esc(s[0])}</span>`};
const opts=(m,v)=>Object.entries(m).map(([k,s])=>`<option value="${k}" ${k===v?'selected':''}>${esc(s[0])}</option>`).join('');

/* ---------- dati (server + coda offline) ---------- */
const archivio=new Archivio({
  onCambio:()=>{S=archivio.S;ECON=archivio.econ;TITOLARE=archivio.titolare;if(archivio.autenticato&&S.profilo)mostraApp();render()},
  onErrore:m=>toast(m,6000),
  onUscita:()=>mostraLogin(),
});
let S=archivio.S,ECON=archivio.econ,TITOLARE=archivio.titolare;
let mode='loading';
async function put(col,obj){return archivio.salva(col,obj)}
function del(col,id){
  const prima=S[col][id];archivio.elimina(col,id);
  toastAzione('Eliminato',TITOLARE?'Annulla':null,async()=>{try{await attendiCoda();await archivio.ripristina(col,id);toast('Ripristinato')}catch(e){toast(e.message||'Ripristino non riuscito')}});
  return prima;
}
async function saveCfg(cfg){archivio.salva('impostazioni',{...cfg})}
const attendiCoda=()=>new Promise(res=>{const t=setInterval(()=>{if(!archivio.inAttesa){clearInterval(t);res()}},200)});
function statoSync(){
  if(!archivio.online)return {cls:'off',pill:`OFFLINE${archivio.inAttesa?' · '+archivio.inAttesa+' IN ATTESA':''}`,txt:'Senza connessione',txt2:archivio.inAttesa?`${archivio.inAttesa} modifiche da inviare`:'Dati dell’ultimo aggiornamento'};
  if(archivio.inAttesa)return {cls:'off',pill:`${archivio.inAttesa} DA SINCRONIZZARE`,txt:'Invio in corso',txt2:`${archivio.inAttesa} modifiche non ancora confermate`};
  const ora=archivio.ultimoAggiornamento?new Date(archivio.ultimoAggiornamento).toLocaleTimeString('it-IT',{hour:'2-digit',minute:'2-digit'}):'—';
  return {cls:'',pill:'SINCRONIZZATO',txt:'Archivio online',txt2:`Aggiornato alle ${ora} · v3.0`};
}

async function init(){
  drawNav();
  if(!archivio.autenticato){mostraLogin();return}
  if(S.profilo){mostraApp();render()}
  try{await archivio.aggiorna();mode='cloud'}catch(e){mode='cloud';if(e instanceof ErroreApi&&e.status===0)banner('<b>Senza connessione.</b> Stai vedendo gli ultimi dati scaricati; le modifiche verranno inviate appena torna la rete.');else if(e.status!==401)banner('<b>Errore.</b> '+esc(e.message))}
  if(archivio.autenticato&&!archivio.S.profilo&&archivio.server){mostraLogin('Il tuo account non è abilitato: chiedi al titolare di attivarlo.');return}
  archivio.invia();render();
}
// Aggiornamenti: ogni 30 secondi con l'app aperta, al ritorno in primo piano e al ritorno della rete.
setInterval(()=>{if(document.visibilityState==='visible'&&archivio.autenticato&&!archivio.inAttesa)archivio.aggiorna().then(hideBanner).catch(()=>render())},30000);
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&archivio.autenticato){archivio.invia();if(!archivio.inAttesa)archivio.aggiorna().then(hideBanner).catch(()=>render())}});
addEventListener('online',()=>{archivio.online=true;archivio.invia();hideBanner();render()});
addEventListener('offline',()=>{archivio.online=false;render()});
setInterval(()=>{if(archivio.inAttesa&&archivio.autenticato)archivio.invia()},15000);

/* ---------- accesso ---------- */
function mostraLogin(msg){
  $('#login').hidden=false;$('#appwrap').hidden=true;
  const e=$('#loginErr');if(msg){e.textContent=msg;e.hidden=false}else e.hidden=true;
}
function mostraApp(){$('#login').hidden=true;$('#appwrap').hidden=false}
$('#loginForm').addEventListener('submit',async ev=>{
  ev.preventDefault();const b=$('#loginBtn');b.disabled=true;b.textContent='Accesso…';
  try{await archivio.accedi($('#loginEmail').value.trim(),$('#loginPwd').value);$('#loginPwd').value='';
    if(!archivio.S.profilo){mostraLogin('Il tuo account non è abilitato: chiedi al titolare di attivarlo.');archivio.esci();return}
    mode='cloud';mostraApp();drawNav();render();archivio.invia();
  }catch(e){mostraLogin(e.message||'Accesso non riuscito')}
  finally{b.disabled=false;b.textContent='Accedi'}
});
/* ---------- helper dominio ---------- */
const cli=id=>S.clienti[id];
const vei=id=>S.veicoli[id];
const veicoliDi=cid=>Object.values(S.veicoli).filter(v=>v.clienteId===cid).sort((a,b)=>(a.targa||'').localeCompare(b.targa||''));
const vLabel=v=>v?[v.marca,v.modello].filter(Boolean).join(' '):'';
const plate=t=>t?`<span class="plate">${esc(t)}</span>`:'';
const initials=n=>(n||'?').split(/\s+/).filter(Boolean).slice(0,2).map(w=>w[0].toUpperCase()).join('');
function waNum(t){let d=String(t||'').replace(/\D/g,'');if(d.startsWith('00'))d=d.slice(2);if(d.length<=10&&/^3/.test(d))d='39'+d;return d}
const waLink=(tel,txt)=>`https://wa.me/${waNum(tel)}${txt?'?text='+encodeURIComponent(txt):''}`;
function totali(p){
  const imp=(p.righe||[]).reduce((s,r)=>s+num(r.qta)*num(r.prezzo),0);
  const sc=imp*num(p.sconto)/100,base=imp-sc;
  const ivaP=(p.iva===''||p.iva==null)?num(S.cfg.iva):num(p.iva);const iva=base*ivaP/100;
  return {imp,sc,base,iva,ivaP,tot:base+iva};
}
function nextNum(){const y=today().slice(0,4);let m=0;Object.values(S.preventivi).forEach(p=>{const r=String(p.numero||'').match(new RegExp('^'+y+'[-/](\\d+)'));if(r)m=Math.max(m,+r[1])});return y+'-'+String(m+1).padStart(3,'0')}
function revInfo(v){if(!v||!v.revisione)return '';const d=v.revisione,t=today();if(d<t)return `<span class="bad">Revisione scaduta (${fmtD(d)})</span>`;if(d<=addDays(t,30))return `<span class="warn">Revisione entro il ${fmtD(d)}</span>`;return `<span class="muted">Revisione: ${fmtD(d)}</span>`}

/* ---------- UI di base ---------- */
let tab='oggi',fLav='aperti',fPrev='tutti',selDay=today(),q='';
const ICONS={
  oggi:'<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/>',
  lavori:'<path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.6 2.6-2.4-.6-.6-2.4z"/>',
  agenda:'<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/>',
  preventivi:'<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M8 13h8M8 17h5"/>',
  clienti:'<circle cx="9" cy="8" r="4"/><path d="M2 21a7 7 0 0 1 14 0M16 4a4 4 0 0 1 0 8M22 21a7 7 0 0 0-4-6.3"/>',
  veicoli:'<path d="M5 17h14M3 13l2-6a2 2 0 0 1 2-1.4h10A2 2 0 0 1 19 7l2 6v5a1 1 0 0 1-1 1h-2v-2M3 13v5a1 1 0 0 0 1 1h2v-2M3 13h18"/><circle cx="7.5" cy="15" r=".8"/><circle cx="16.5" cy="15" r=".8"/>',
  commercianti:'<path d="M3 21h18M5 21V8l7-5 7 5v13M9 21v-6h6v6M9 10h.01M15 10h.01"/>',
  impostazioni:'<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-2.8 1.2V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-2.9-1.2l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1A1.7 1.7 0 0 0 3.1 14H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.2-2.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1A1.7 1.7 0 0 0 10 3.1V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 2.9 1.2l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1A1.7 1.7 0 0 0 20.9 10H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>'
};
const ico=(k,s=22)=>`<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICONS[k]}</svg>`;
const TABS=[['oggi','Panoramica','Home'],['agenda','Agenda','Agenda'],['clienti','Clienti','Clienti'],['commercianti','Commercianti','Comm.'],['veicoli','Veicoli','Veicoli'],['lavori','Lavorazioni','Lavori'],['preventivi','Preventivi','Preventivi']];
function drawNav(){
  const T=TABS.filter(t=>ECON||t[0]!=='preventivi');if(!ECON&&tab==='preventivi')tab='oggi';
  $('#sidenav').innerHTML=T.map(([k,l])=>`<button data-act="tab" data-tab="${k}" class="${k===tab?'on':''}">${ico(k,20)}${l}</button>`).join('')+`<button data-act="settings">${ico('impostazioni',20)}Impostazioni</button>`;
  $('#bnav').innerHTML=['oggi','agenda','lavori',...(ECON?['preventivi']:[]),'veicoli','clienti'].map(k=>{const t=TABS.find(x=>x[0]===k);return `<button data-act="tab" data-tab="${k}" class="${k===tab||(k==='clienti'&&tab==='commercianti')?'on':''}">${ico(k,21)}${t[2]}</button>`}).join('')}
function banner(t){const b=$('#banner');b.innerHTML=t;b.hidden=false}
function hideBanner(){$('#banner').hidden=true}
let toastT;function toast(t,ms=3500){const e=$('#toast');e.textContent=t;e.hidden=false;clearTimeout(toastT);toastT=setTimeout(()=>e.hidden=true,ms)}
function toastAzione(t,label,fn){const e=$('#toast');e.innerHTML='';e.append(document.createTextNode(t));if(label){const b=document.createElement('button');b.className='tbtn';b.textContent=label;b.onclick=()=>{e.hidden=true;fn()};e.append(b)}e.hidden=false;clearTimeout(toastT);toastT=setTimeout(()=>e.hidden=true,7000)}
const empty=t=>`<div class="empty">${t}</div>`;

/* ---------- card ---------- */
function cardLavoro(l){const v=vei(l.veicoloId),c=cli(l.clienteId);
  return `<button class="card" data-act="open-lavoro" data-id="${l.id}"><div class="row1">${plate(v&&v.targa)}<span class="muted sm">${esc(vLabel(v))}</span>${badge(STATI,l.stato)}</div><div class="t">${esc(l.descrizione||'Senza descrizione')}</div><div class="muted sm">${esc(c?c.nome:'—')} · entrato ${fmtD(l.dataIngresso)}${l.consegnaPrevista&&l.stato!=='consegnato'?' · consegna '+fmtD(l.consegnaPrevista):''}${l.meccanico?' · '+esc(l.meccanico):''}</div></button>`}
function cardApp(a,showDate){const v=vei(a.veicoloId),c=cli(a.clienteId);
  return `<button class="card app ${a.stato==='annullato'?'off':''}" data-act="open-app" data-id="${a.id}"><div class="ora">${esc(a.ora||'--:--')}${showDate?`<small>${fmtD(a.data)}</small>`:''}</div><div style="flex:1;min-width:0"><div class="row1"><b>${esc(c?c.nome:'—')}</b>${badge(ASTATI,a.stato)}</div><div class="sm" style="margin-top:4px">${plate(v&&v.targa)} <span class="muted">${esc(vLabel(v))}</span></div><div class="sm" style="margin-top:4px">${esc(a.motivo||'')}</div></div></button>`}
function cardPrev(p){const v=vei(p.veicoloId),c=cli(p.clienteId);
  return `<button class="card" data-act="open-prev" data-id="${p.id}"><div class="row1"><b>N. ${esc(p.numero)}</b><span class="muted sm">${fmtD(p.data)}</span>${badge(PSTATI,p.stato)}</div><div class="row1" style="margin-top:6px"><span>${esc(c?c.nome:'—')}</span>${plate(v&&v.targa)}<b style="margin-left:auto">${eur(totali(p).tot)}</b></div></button>`}
const isComm=c=>!!c&&c.tipo==='commerciante';
const openLav=vid=>Object.values(S.lavori).find(l=>l.veicoloId===vid&&l.stato!=='consegnato');
const nonPagati=cid=>Object.values(S.lavori).filter(l=>l.clienteId===cid&&l.stato==='consegnato'&&!l.pagato&&num(l.importo)).sort(byIngDesc);
const daIncassare=cid=>nonPagati(cid).reduce((s,l)=>s+num(l.importo),0);
function cardComm(c){const vs=veicoliDi(c.id);const inOff=Object.values(S.lavori).filter(l=>l.clienteId===c.id&&l.stato!=='consegnato');const due=daIncassare(c.id);
  return `<button class="card" data-act="open-cli" data-id="${c.id}"><div class="row1"><span class="ic p" style="width:34px;height:34px">${ico('commercianti',17)}</span><div style="min-width:0"><b>${esc(c.nome)}</b><div class="muted sm">${esc([c.referente,c.telefono].filter(Boolean).join(' · ')||'—')}</div></div></div>
  <div class="sm" style="margin-top:10px"><b>${vs.length}</b> auto · <b>${inOff.length}</b> in officina${due?` · <span class="due">da incassare ${eur(due)}</span>`:''}</div>
  ${inOff.length?`<div class="row1" style="margin-top:8px">${inOff.slice(0,8).map(l=>plate((vei(l.veicoloId)||{}).targa)).join('')}${inOff.length>8?`<span class="muted sm">+${inOff.length-8}</span>`:''}</div>`:''}</button>`}
function cardCliente(c){if(isComm(c))return cardComm(c);const vs=veicoliDi(c.id);
  return `<button class="card" data-act="open-cli" data-id="${c.id}"><div class="row1"><b>${esc(c.nome)}</b><span class="muted sm" style="margin-left:auto">${esc(c.telefono||'')}</span></div>${vs.length?`<div class="row1" style="margin-top:6px">${vs.map(v=>plate(v.targa)).join('')}</div>`:''}</button>`}
function cardVeicolo(v){const L=storicoV(v.id),c=cli(v.clienteId);
  const ol=openLav(v.id);
  return `<button class="card" data-act="open-veicolo" data-id="${v.id}"><div class="row1">${plate(v.targa)}<b>${esc(vLabel(v)||'Veicolo')}</b>${v.anno?`<span class="muted sm">${esc(v.anno)}</span>`:''}${ol?badge(STATI,ol.stato):''}</div><div class="sm" style="margin-top:4px">${v.km?`<span class="muted">${Number(num(v.km)).toLocaleString('it-IT')} km</span> · `:''}${revInfo(v)||`<span class="muted">${esc(c?c.nome:'')}</span>`}</div><div class="sm muted" style="margin-top:4px">${L.length?`${L.length} interventi · ultimo ${fmtD(lavDate(L[0]))}: ${esc(L[0].descrizione||'')}`:'Nessun intervento registrato'}</div></button>`}
const normT=s=>String(s||'').toUpperCase().replace(/[^A-Z0-9]/g,'');
const lavDate=l=>l.dataConsegna||l.dataIngresso||'';
const storicoV=id=>Object.values(S.lavori).filter(l=>l.veicoloId===id).sort((a,b)=>(lavDate(b)+(b.agg||0)).localeCompare(lavDate(a)+(a.agg||0)));
function itemStorico(l){
  return `<button class="card hist" data-act="open-lavoro" data-id="${l.id}"><div class="row1"><b>${fmtD(lavDate(l))}</b>${l.km?`<span class="muted sm">${Number(num(l.km)).toLocaleString('it-IT')} km</span>`:''}${l.stato!=='consegnato'?badge(STATI,l.stato):''}${num(l.importo)?`<span class="imp">${eur(num(l.importo))}</span>`:''}</div><div class="t">${esc(l.descrizione||'Senza descrizione')}</div>${l.eseguito?`<div class="sm" style="white-space:pre-wrap">${esc(l.eseguito)}</div>`:''}${l.meccanico?`<div class="muted sm">${esc(l.meccanico)}</div>`:''}</button>`}
let tq='';
function targaRes(){const s=normT(tq);if(!s)return '';
  const V=Object.values(S.veicoli).filter(v=>normT(v.targa).includes(s)).sort((a,b)=>(a.targa||'').localeCompare(b.targa||'')).slice(0,20);
  const exact=V.some(v=>normT(v.targa)===s);
  const ex=V.find(v=>normT(v.targa)===s);
  const nuovo=ex?`<button class="btn primary bigbtn" data-act="lavoro-targa" data-t="${esc(ex.targa)}" data-cliente="${ex.clienteId}">+ Nuovo lavoro su ${esc(ex.targa)}</button>`
    :(s.length>=5?`<button class="btn primary bigbtn" data-act="lavoro-targa" data-t="${esc(s)}">+ Nuovo lavoro su ${esc(s)} (auto nuova)</button>`:'');
  return `${nuovo}<div class="list" style="margin:8px 0">${V.map(cardVeicolo).join('')}${!V.length&&s.length<5?empty('Nessuna targa trovata.'):''}</div>`}

/* ---------- viste ---------- */
function prow(icon,title,sub,badgeHtml,act,id){return `<button class="prow" data-act="${act}" data-id="${id}">${icon}<div style="min-width:0"><div class="pt">${title}</div><div class="ps">${sub}</div></div>${badgeHtml}</button>`}
const MESI=['gen','feb','mar','apr','mag','giu','lug','ago','set','ott','nov','dic'];
function vOggi(){
  const L=Object.values(S.lavori);const aperti=L.filter(l=>l.stato!=='consegnato').sort(byIngDesc);const pronti=L.filter(l=>l.stato==='pronto');
  const inCorso=L.filter(l=>['accettato','lavorazione','ricambi'].includes(l.stato));
  const A=Object.values(S.appuntamenti).filter(a=>a.stato!=='annullato');
  const appOggi=A.filter(a=>a.data===today());const next=A.filter(a=>a.data>=today()).sort(byDataOra).slice(0,5);
  const prev=Object.values(S.preventivi).filter(p=>p.stato==='inviato'||p.stato==='bozza').sort((a,b)=>(b.data||'').localeCompare(a.data||''));
  const rev=Object.values(S.veicoli).filter(v=>v.revisione&&v.revisione<=addDays(today(),30)&&v.revisione>=addDays(today(),-60)).sort((a,b)=>a.revisione.localeCompare(b.revisione));
  const stat=(cls,ic,tag,n,l,act,extra='')=>`<button class="stat" data-act="${act}" ${extra}><div class="sh"><span class="ic ${cls}">${ico(ic,19)}</span><span class="tag">${tag}</span></div><b>${n}</b><span class="l">${l}</span></button>`;
  const wr=`<span class="ic b">${ico('lavori',18)}</span>`;
  const sub=(a)=>{const v=vei(a.veicoloId),c=cli(a.clienteId);return [c&&esc(c.nome),v&&esc(v.targa)].filter(Boolean).join(' · ')||'—'};
  return `<div class="stats">
    ${stat('b','agenda','OGGI',appOggi.length,'Appuntamenti di oggi','tab','data-tab="agenda"')}
    ${stat('a','lavori','ADESSO',inCorso.length,'Lavori in corso','tab','data-tab="lavori"')}
    ${stat('g','clienti','TOTALE',Object.keys(S.clienti).length,'Clienti registrati','tab','data-tab="clienti"')}
    ${stat('p','veicoli','ADESSO',pronti.length,'Veicoli pronti','goto-pronti')}
  </div>
  <div class="quick">
    <button data-act="new-lavoro">${ico('lavori',18)}Nuovo lavoro</button>
    <button data-act="new-app">${ico('agenda',18)}Appuntamento</button>
    ${ECON?`<button data-act="new-prev">${ico('preventivi',18)}Preventivo</button>`:''}
    <button data-act="new-cli">${ico('clienti',18)}Cliente</button>
  </div>
  <div class="panels">
    <div class="panel"><div class="ph"><div><h3>Prossimi appuntamenti</h3><p>Gli impegni da gestire in officina</p></div><button class="lnk" data-act="tab" data-tab="agenda">Apri agenda →</button></div>
      ${next.map(a=>{const d=parseYmd(a.data);return prow(`<div class="dbox"><b>${d.getDate()}</b><small>${MESI[d.getMonth()]}</small></div>`,`${esc(a.motivo||'Appuntamento')} · ${esc(a.ora||'')}`,sub(a),badge(ASTATI,a.stato),'open-app',a.id)}).join('')||'<div class="pempty">Nessun appuntamento in programma.</div>'}</div>
    <div class="panel"><div class="ph"><div><h3>Lavorazioni attive</h3><p>Stato delle riparazioni in officina</p></div><button class="lnk" data-act="tab" data-tab="lavori">Vedi tutte →</button></div>
      ${aperti.slice(0,6).map(l=>prow(wr,esc(l.descrizione||'Senza descrizione'),sub(l),badge(STATI,l.stato),'open-lavoro',l.id)).join('')||'<div class="pempty">Nessuna lavorazione aperta.</div>'}</div>
  </div>
  ${(prev.length||rev.length)?`<div class="panels even">
    ${prev.length?`<div class="panel"><div class="ph"><div><h3>Preventivi in attesa</h3><p>Da inviare o in attesa di risposta</p></div><button class="lnk" data-act="tab" data-tab="preventivi">Vedi tutti →</button></div>${prev.slice(0,5).map(p=>prow(`<span class="ic a">${ico('preventivi',18)}</span>`,`N. ${esc(p.numero)} · ${eur(totali(p).tot)}`,sub(p),badge(PSTATI,p.stato),'open-prev',p.id)).join('')}</div>`:''}
    ${rev.length?`<div class="panel"><div class="ph"><div><h3>Revisioni in scadenza</h3><p>Prossimi 30 giorni e scadute</p></div></div>${rev.slice(0,6).map(v=>{const c=cli(v.clienteId);return prow(`<span class="ic p">${ico('veicoli',18)}</span>`,`${esc(v.targa)} · ${esc(vLabel(v))}`,`${c?esc(c.nome)+' · ':''}${fmtD(v.revisione)}`,v.revisione<today()?'<span class="badge" style="--c:#dc2626">Scaduta</span>':'<span class="badge" style="--c:#d97706">In scadenza</span>','open-veicolo',v.id)}).join('')}</div>`:''}
  </div>`:''}`;
}
function vOggiShell(){const nome=S.cfg.nome||'Officina Iodice';
  return `<div class="hero"><div style="position:relative;z-index:1"><div class="eb">GESTIONE OFFICINA SEMPLICE</div><h2>Buon lavoro, ${esc(nome)}.</h2><p>Appuntamenti, clienti e riparazioni sempre a portata di mano.</p><div class="dt">${fmtLong(today())} ${today().slice(0,4)}</div></div><img src="${$('.logo img').src}" alt="Logo"></div>
  <div class="tri" style="padding-left:0"><i style="background:#16a34a"></i><i style="background:#dc2626"></i></div>
  <input class="search tsearch" id="tq" type="search" placeholder="Cerca una targa per vedere lo storico dell’auto" value="${esc(tq)}" autocomplete="off" autocapitalize="characters" enterkeyhint="search"><div id="tres">${targaRes()}</div><div id="obody" ${normT(tq)?'hidden':''}>${vOggi()}</div>`}
function vLavori(){
  const F=[['aperti','Aperti'],...Object.entries(STATI).map(([k,s])=>[k,s[0]]),['tutti','Tutti']];
  let L=Object.values(S.lavori);
  if(fLav==='aperti')L=L.filter(l=>l.stato!=='consegnato');else if(fLav!=='tutti')L=L.filter(l=>l.stato===fLav);
  L.sort(byIngDesc);
  return `<div class="chips">${F.map(([k,l])=>`<button class="chip ${k===fLav?'on':''}" data-act="flav" data-v="${k}">${l}</button>`).join('')}</div>
  <div class="list">${L.map(cardLavoro).join('')||empty('Nessuna lavorazione in questa vista.')}</div>`;
}
function vAgenda(){
  const d=parseYmd(selDay);const dow=(d.getDay()+6)%7;const mon=addDays(selDay,-dow);
  const days=[...Array(7)].map((_,i)=>addDays(mon,i));
  const A=Object.values(S.appuntamenti);const cnt=k=>A.filter(a=>a.data===k&&a.stato!=='annullato').length;
  const month=parseYmd(mon).toLocaleDateString('it-IT',{month:'long',year:'numeric'});
  const list=A.filter(a=>a.data===selDay).sort(byDataOra);
  return `<div class="weeknav"><button data-act="week" data-w="-1" aria-label="Settimana precedente">‹</button><div class="month">${month}</div><button data-act="week" data-w="1" aria-label="Settimana successiva">›</button><button class="btn sm" data-act="day" data-d="${today()}">Oggi</button></div>
  <div class="week">${days.map(k=>{const x=parseYmd(k);const n=cnt(k);return `<button class="wd ${k===selDay?'on':''} ${k===today()?'today':''}" data-act="day" data-d="${k}"><span>${x.toLocaleDateString('it-IT',{weekday:'short'}).slice(0,3)}</span><b>${x.getDate()}</b><i>${n?'•'.repeat(Math.min(n,3)):''}</i></button>`}).join('')}</div>
  <h3 class="sec" style="text-transform:capitalize;letter-spacing:0;font-size:16px;color:var(--ink)">${fmtLong(selDay)}</h3>
  <div class="list">${list.map(a=>cardApp(a)).join('')||empty('Nessun appuntamento in questo giorno.')}</div>`;
}
function vPreventivi(){
  const F=[['tutti','Tutti'],...Object.entries(PSTATI).map(([k,s])=>[k,s[0]])];
  let P=Object.values(S.preventivi);if(fPrev!=='tutti')P=P.filter(p=>p.stato===fPrev);
  P.sort((a,b)=>((b.data||'')+(b.numero||'')).localeCompare((a.data||'')+(a.numero||'')));
  return `<div class="chips">${F.map(([k,l])=>`<button class="chip ${k===fPrev?'on':''}" data-act="fprev" data-v="${k}">${l}</button>`).join('')}</div>
  <div class="list">${P.map(cardPrev).join('')||empty('Nessun preventivo.')}</div>`;
}
function clientiList(){
  const s=q.trim().toLowerCase().replace(/\s+/g,'');
  let C=Object.values(S.clienti).filter(c=>!isComm(c)).sort(byNome);
  if(s)C=C.filter(c=>(c.nome||'').toLowerCase().replace(/\s+/g,'').includes(s)||(c.telefono||'').replace(/\D/g,'').includes(s.replace(/\D/g,'')||'§')||veicoliDi(c.id).some(v=>(v.targa||'').toLowerCase().includes(s)));
  return C.map(cardCliente).join('')||empty(s?'Nessun risultato.':'Nessun cliente registrato.');
}
const cliChips=()=>{const all=Object.values(S.clienti),nc=all.filter(isComm).length;return `<div class="chips" id="cchips"><button class="chip ${tab==='clienti'?'on':''}" data-act="tab" data-tab="clienti">Privati (${all.length-nc})</button><button class="chip ${tab==='commercianti'?'on':''}" data-act="tab" data-tab="commercianti">Commercianti (${nc})</button></div>`};
let cq='';
function commList(){const s=cq.trim().toLowerCase();const sT=normT(cq);
  let C=Object.values(S.clienti).filter(isComm).sort(byNome);
  if(s)C=C.filter(c=>(c.nome||'').toLowerCase().includes(s)||(c.referente||'').toLowerCase().includes(s)||(sT.length>=3&&veicoliDi(c.id).some(v=>normT(v.targa).includes(sT))));
  return C.map(cardComm).join('')||empty(s?'Nessun risultato.':'Nessun commerciante. Tocca “Nuovo commerciante” per aggiungere ad esempio un autosalone che ti porta più auto.')}
function vCommercianti(){return `${cliChips()}<input class="search" id="cq" type="search" placeholder="Cerca commerciante o targa" value="${esc(cq)}" autocomplete="off"><div class="list" id="comlist">${commList()}</div>`}
function vClienti(){return `${cliChips()}<input class="search" id="q" type="search" placeholder="Cerca per nome, telefono o targa" value="${esc(q)}" autocomplete="off"><div class="list" id="clist">${clientiList()}</div>`}
let vq='';
function veicoliList(){const s=vq.trim().toLowerCase();const sT=normT(vq);
  let V=Object.values(S.veicoli).sort((a,b)=>(a.targa||'').localeCompare(b.targa||''));
  if(s)V=V.filter(v=>(sT&&normT(v.targa).includes(sT))||vLabel(v).toLowerCase().includes(s)||((cli(v.clienteId)||{}).nome||'').toLowerCase().includes(s));
  return V.map(cardVeicolo).join('')||empty(s?'Nessun veicolo trovato.':'Nessun veicolo registrato.');
}
function vVeicoli(){return `<input class="search" id="vq" type="search" placeholder="Cerca per targa, modello o proprietario" value="${esc(vq)}" autocomplete="off"><div class="list" id="vlist">${veicoliList()}</div>`}

const PAGES={oggi:['Panoramica','Nuovo cliente'],agenda:['Agenda','Nuovo appuntamento'],clienti:['Clienti','Nuovo cliente'],commercianti:['Commercianti','Nuovo commerciante'],veicoli:['Veicoli','Nuovo cliente e auto'],lavori:['Lavorazioni','Nuova lavorazione'],preventivi:['Preventivi','Nuovo preventivo']};
function render(){
  const nome=S.cfg.nome||'Officina Iodice';
  $('#sideName').textContent=(nome.replace(/^officina\s+/i,'')||nome).toUpperCase();
  $('#crumbName').textContent=nome.toUpperCase();
  const [pt,bl]=PAGES[tab];$('#ptitle').textContent=pt;$('#crumbPage').textContent=pt.toUpperCase();$('#topLbl').textContent=bl;
  const ss=statoSync();
  const mp=$('#modePill');mp.textContent=ss.pill;mp.classList.toggle('off',!!ss.cls);
  $('#sdot').classList.toggle('off',!!ss.cls);$('#smode').textContent=ss.txt;$('#smode2').textContent=ss.txt2;
  $('#pfoot').textContent=`${nome.toUpperCase()} · Gestionale officina · ${S.profilo?esc(S.profilo.nome)+' ('+S.profilo.ruolo+')':''}`;
  const m=$('#main');
  if(mode==='loading'&&!Object.values(S.clienti).length&&!Object.values(S.lavori).length){m.innerHTML='<div class="loading">Caricamento…</div>';m.dataset.tab=''}
  else if(tab==='clienti'&&m.dataset.tab==='clienti'&&$('#q')){$('#clist').innerHTML=clientiList();$('#cchips').outerHTML=cliChips();}
  else if(tab==='veicoli'&&m.dataset.tab==='veicoli'&&$('#vq')){$('#vlist').innerHTML=veicoliList();}
  else if(tab==='commercianti'&&m.dataset.tab==='commercianti'&&$('#cq')){$('#comlist').innerHTML=commList();$('#cchips').outerHTML=cliChips();}
  else if(tab==='oggi'&&m.dataset.tab==='oggi'&&$('#tq')){$('#tres').innerHTML=targaRes();$('#obody').innerHTML=vOggi();}
  else{m.innerHTML={oggi:vOggiShell,lavori:vLavori,agenda:vAgenda,preventivi:vPreventivi,clienti:vClienti,veicoli:vVeicoli,commercianti:vCommercianti}[tab]();m.dataset.tab=tab;
    const qi=$('#q');if(qi)qi.addEventListener('input',()=>{q=qi.value;$('#clist').innerHTML=clientiList()});
    const ci=$('#cq');if(ci)ci.addEventListener('input',()=>{cq=ci.value;$('#comlist').innerHTML=commList()});
    const vi=$('#vq');if(vi)vi.addEventListener('input',()=>{vq=vi.value;$('#vlist').innerHTML=veicoliList()});
    const ti=$('#tq');if(ti){ti.addEventListener('input',()=>{tq=ti.value;$('#tres').innerHTML=targaRes();$('#obody').hidden=!!normT(tq)});
      ti.addEventListener('keydown',e=>{if(e.key!=='Enter')return;e.preventDefault();const s=normT(tq);const V=Object.values(S.veicoli).filter(v=>normT(v.targa).includes(s));const ex=V.find(v=>normT(v.targa)===s)||(V.length===1&&V[0]);if(ex){ti.blur();sVeicolo(ex.id)}})}}
  const t=stack[stack.length-1];if(t&&t.live)drawSheet();
}

/* ---------- pannelli ---------- */
const stack=[];
function openSheet(s){stack.push(s);drawSheet(true)}
function closeSheet(){stack.pop();drawSheet(true)}
function drawSheet(reset){
  const t=stack[stack.length-1];const box=$('#sheet');
  if(!t){box.hidden=true;$('#scrim').hidden=true;document.body.classList.remove('lock');return}
  box.hidden=false;$('#scrim').hidden=false;document.body.classList.add('lock');
  const body=$('#sheetBody');const st=reset?0:body.scrollTop;
  $('#sheetTitle').textContent=t.title;body.innerHTML=t.html();if(t.mount)t.mount(body);body.scrollTop=st;
}
const gone=()=>'<p class="muted">Questo elemento è stato eliminato.</p>';
const kv=(k,v)=>v?`<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`:'';
function contactBtns(c,txt){if(!c||!c.telefono)return '';return `<div class="cbtns"><a class="btn" href="tel:${esc(c.telefono.replace(/[^\d+]/g,''))}">Chiama</a><a class="btn wa" href="${esc(waLink(c.telefono,txt||''))}" target="_blank" rel="noopener">WhatsApp</a></div>`}
const delBtn=(col,id,label='Elimina')=>!TITOLARE?'':`<button class="btn danger" data-act="del" data-col="${col}" data-id="${id}">${label}</button>`;

function sLavoro(id){openSheet({live:true,title:'Ordine di lavoro',html:()=>{
  const l=S.lavori[id];if(!l)return gone();const v=vei(l.veicoloId),c=cli(l.clienteId);
  const msg=c?`Buongiorno ${c.nome}, la informiamo che il suo veicolo${v?' '+vLabel(v)+' targa '+v.targa:''} è pronto per il ritiro${num(l.importo)?'. Importo: '+eur(num(l.importo)):''}. ${S.cfg.nome||''}`:'';
  const p=l.preventivoId&&S.preventivi[l.preventivoId];
  return `<div class="row1">${plate(v&&v.targa)}<b>${esc(vLabel(v))}</b></div>
  <div class="t" style="font-size:19px;font-weight:700;margin:10px 0 2px">${esc(l.descrizione||'')}</div>
  <div style="margin-top:12px" class="sm muted">Stato del lavoro</div>
  <div class="seg">${Object.entries(STATI).map(([k,s])=>`<button style="--c:${s[1]}" class="${k===l.stato?'on':''}" data-act="lav-stato" data-id="${id}" data-v="${k}">${s[0]}</button>`).join('')}</div>
  ${ECON?`<div style="margin-top:10px" class="sm muted">Pagamento</div>
  <div class="seg"><button style="--c:#d97706" class="${!l.pagato?'on':''}" data-act="lav-pag" data-id="${id}" data-v="0">Da pagare</button><button style="--c:#16a34a" class="${l.pagato?'on':''}" data-act="lav-pag" data-id="${id}" data-v="1">Pagato</button></div>`:''}
  ${l.stato==='pronto'&&c&&c.telefono?`<div class="cbtns"><a class="btn wa" href="${esc(waLink(c.telefono,msg))}" target="_blank" rel="noopener">Avvisa il cliente: auto pronta</a></div>`:''}
  <dl class="kv">
    <div><dt>Cliente</dt><dd>${c?`<button class="link" data-act="open-cli" data-id="${c.id}">${esc(c.nome)}</button>${c.telefono?' · '+esc(c.telefono):''}`:'—'}</dd></div>
    ${kv('Meccanico',l.meccanico)}${kv('Ingresso',fmtD(l.dataIngresso))}${kv('Consegna prevista',fmtD(l.consegnaPrevista))}${kv('Consegnato il',fmtD(l.dataConsegna))}
    ${kv('Lavoro eseguito',l.eseguito)}${kv('Km',l.km?Number(num(l.km)).toLocaleString('it-IT'):'')}${kv('Importo',num(l.importo)?eur(num(l.importo)):'')}${kv('Note',l.note)}
    ${p?`<div><dt>Preventivo</dt><dd><button class="link" data-act="open-prev" data-id="${p.id}">N. ${esc(p.numero)} · ${eur(totali(p).tot)}</button></dd></div>`:''}
    ${v?`<div><dt>Veicolo</dt><dd><button class="link" data-act="open-veicolo" data-id="${v.id}">Storico auto (${storicoV(v.id).length})</button> ${revInfo(v)}</dd></div>`:''}
  </dl>
  ${contactBtns(c)}
  <div class="actions"><button class="btn dark" data-act="edit-lavoro" data-id="${id}">Modifica</button>${delBtn('lavori',id)}</div>`}})}

function sApp(id){openSheet({live:true,title:'Appuntamento',html:()=>{
  const a=S.appuntamenti[id];if(!a)return gone();const v=vei(a.veicoloId),c=cli(a.clienteId);
  const msg=c?`Buongiorno ${c.nome}, le ricordiamo l'appuntamento presso ${S.cfg.nome||'la nostra officina'} ${fmtLong(a.data)} alle ${a.ora}. Grazie!`:'';
  const lav=a.lavoroId&&S.lavori[a.lavoroId];
  return `<div class="dtitle" style="text-transform:capitalize">${fmtLong(a.data)} · ${esc(a.ora)}</div>
  <div class="muted" style="margin-top:2px">Durata ${esc(durLabel(a.durata))}</div>
  <div class="seg" style="margin-top:12px">${Object.entries(ASTATI).map(([k,s])=>`<button style="--c:${s[1]}" class="${k===a.stato?'on':''}" data-act="app-stato" data-id="${id}" data-v="${k}">${s[0]}</button>`).join('')}</div>
  <dl class="kv">
    <div><dt>Cliente</dt><dd>${c?`<button class="link" data-act="open-cli" data-id="${c.id}">${esc(c.nome)}</button>${c.telefono?' · '+esc(c.telefono):''}`:'—'}</dd></div>
    ${v?`<div><dt>Veicolo</dt><dd>${plate(v.targa)} ${esc(vLabel(v))}</dd></div>`:''}
    ${kv('Motivo',a.motivo)}${kv('Note',a.note)}
    ${lav?`<div><dt>Ordine di lavoro</dt><dd><button class="link" data-act="open-lavoro" data-id="${lav.id}">Apri lavoro</button> ${badge(STATI,lav.stato)}</dd></div>`:''}
  </dl>
  ${c&&c.telefono?`<div class="cbtns"><a class="btn" href="tel:${esc(c.telefono.replace(/[^\d+]/g,''))}">Chiama</a><a class="btn wa" href="${esc(waLink(c.telefono,msg))}" target="_blank" rel="noopener">Promemoria WhatsApp</a></div>`:''}
  ${!lav&&a.stato!=='annullato'?`<button class="btn primary" style="width:100%;margin-top:6px" data-act="lav-from-app" data-id="${id}">Veicolo arrivato: crea ordine di lavoro</button>`:''}
  <div class="actions"><button class="btn dark" data-act="edit-app" data-id="${id}">Modifica</button>${delBtn('appuntamenti',id)}</div>`}})}

function prevText(p){
  const c=cli(p.clienteId),v=vei(p.veicoloId),t=totali(p),cfg=S.cfg;
  const R=(p.righe||[]),rc=R.filter(r=>r.tipo!=='manodopera'),mo=R.filter(r=>r.tipo==='manodopera');
  const L=[];L.push(`PREVENTIVO N. ${p.numero} del ${fmtD(p.data)}`);
  L.push([cfg.nome,cfg.indirizzo,cfg.telefono&&('Tel. '+cfg.telefono),cfg.piva&&('P.IVA '+cfg.piva)].filter(Boolean).join(' – '));L.push('');
  if(c)L.push('Cliente: '+c.nome);if(v)L.push('Veicolo: '+[vLabel(v),v.targa].filter(Boolean).join(' – '));L.push('');
  if(rc.length){L.push('RICAMBI');rc.forEach(r=>L.push(`• ${r.descr} — ${fmtN(num(r.qta))} × ${eur(num(r.prezzo))} = ${eur(num(r.qta)*num(r.prezzo))}`));L.push('')}
  if(mo.length){L.push('MANODOPERA');mo.forEach(r=>L.push(`• ${r.descr} — ${fmtN(num(r.qta))} h × ${eur(num(r.prezzo))} = ${eur(num(r.qta)*num(r.prezzo))}`));L.push('')}
  L.push('Imponibile: '+eur(t.imp));if(t.sc)L.push(`Sconto ${num(p.sconto)}%: −${eur(t.sc)}`);L.push(`IVA ${t.ivaP}%: ${eur(t.iva)}`);L.push('TOTALE: '+eur(t.tot));
  if(p.note){L.push('');L.push(p.note)}
  return L.join('\n');
}
function sPrev(id){openSheet({live:true,title:'Preventivo',html:()=>{
  const p=S.preventivi[id];if(!p)return gone();const v=vei(p.veicoloId),c=cli(p.clienteId),t=totali(p);
  const lav=p.lavoroId&&S.lavori[p.lavoroId];
  return `<div class="row1"><span class="dtitle">N. ${esc(p.numero)}</span><span class="muted">${fmtD(p.data)}</span></div>
  <div class="row1" style="margin-top:8px">${c?`<button class="link" data-act="open-cli" data-id="${c.id}">${esc(c.nome)}</button>`:'—'} ${plate(v&&v.targa)} <span class="muted sm">${esc(vLabel(v))}</span></div>
  <div class="seg" style="margin-top:12px">${Object.entries(PSTATI).map(([k,s])=>`<button style="--c:${s[1]}" class="${k===p.stato?'on':''}" data-act="prev-stato" data-id="${id}" data-v="${k}">${s[0]}</button>`).join('')}</div>
  <h4>Voci</h4>
  <table class="vv">${(p.righe||[]).map(r=>`<tr><td><div class="tp rtag ${r.tipo==='manodopera'?'manodopera':'ricambio'}">${r.tipo==='manodopera'?'Manodopera':'Ricambio'}</div>${esc(r.descr)}<div class="muted sm">${fmtN(num(r.qta))}${r.tipo==='manodopera'?' h':''} × ${eur(num(r.prezzo))}</div></td><td class="n">${eur(num(r.qta)*num(r.prezzo))}</td></tr>`).join('')||'<tr><td class="muted">Nessuna voce</td></tr>'}</table>
  <div class="tot" style="margin-top:10px">${totHtml(t,p)}</div>
  ${p.note?`<dl class="kv">${kv('Note',p.note)}</dl>`:''}
  <div class="cbtns"><button class="btn" data-act="copy-prev" data-id="${id}">Copia testo</button>${c&&c.telefono?`<a class="btn wa" href="${esc(waLink(c.telefono,prevText(p)))}" target="_blank" rel="noopener">Invia su WhatsApp</a>`:''}</div>
  ${lav?`<dl class="kv"><div><dt>Ordine di lavoro</dt><dd><button class="link" data-act="open-lavoro" data-id="${lav.id}">Apri lavoro</button> ${badge(STATI,lav.stato)}</dd></div></dl>`:`<button class="btn primary" style="width:100%;margin-top:4px" data-act="lav-from-prev" data-id="${id}">Accettato: crea ordine di lavoro</button>`}
  <div class="actions"><button class="btn dark" data-act="edit-prev" data-id="${id}">Modifica</button><button class="btn" data-act="dup-prev" data-id="${id}">Duplica</button>${delBtn('preventivi',id)}</div>`}})}
function totHtml(t,p){return `<div><span>Imponibile</span><span>${eur(t.imp)}</span></div>${t.sc?`<div><span>Sconto ${num(p.sconto)}%</span><span>−${eur(t.sc)}</span></div>`:''}<div><span>IVA ${t.ivaP}%</span><span>${eur(t.iva)}</span></div><div class="big"><span>Totale</span><span>${eur(t.tot)}</span></div>`}

let dvq='';
function cardAuto(v){const L=storicoV(v.id);const ol=L.find(l=>l.stato!=='consegnato');const last=L[0];
  const dp=L.some(l=>l.stato==='consegnato'&&!l.pagato&&num(l.importo));
  const km=l=>l&&l.km?Number(num(l.km)).toLocaleString('it-IT')+' km':'';
  const right=ol?badge(STATI,ol.stato):(dp?'<span class="badge" style="--c:#d97706">Da pagare</span>':'');
  const body=ol?`<div class="t">${esc(ol.descrizione||'Senza descrizione')}</div><div class="muted sm">${['in officina dal '+fmtD(ol.dataIngresso),km(ol),ol.consegnaPrevista?'pronta per '+fmtD(ol.consegnaPrevista):'',num(ol.importo)?eur(num(ol.importo)):''].filter(Boolean).join(' · ')}</div>`
    :(last?`<div class="sm" style="margin-top:6px">Ultimo: <b>${esc(last.descrizione||'')}</b></div><div class="muted sm">${[fmtD(lavDate(last)),km(last),num(last.importo)?eur(num(last.importo)):''].filter(Boolean).join(' · ')}</div>`:`<div class="muted sm" style="margin-top:6px">Nessun lavoro ancora</div>`);
  return `<button class="card ${ol?'hist':''}" data-act="open-veicolo" data-id="${v.id}"><div class="row1">${plate(v.targa)}<span class="muted sm">${esc(vLabel(v))}</span>${right}</div>${body}${L.length>1?`<div class="muted sm" style="margin-top:3px">${L.length} lavori in totale · tocca per lo storico</div>`:''}</button>`}
function autoOrdinate(vs){const k=v=>{const L=storicoV(v.id);return [L.some(l=>l.stato!=='consegnato')?1:0,L[0]?lavDate(L[0]):'']};
  return vs.slice().sort((a,b)=>{const A=k(a),B=k(b);return B[0]-A[0]||B[1].localeCompare(A[1])||(a.targa||'').localeCompare(b.targa||'')})}
function dealerVList(id){const s=dvq.trim().toLowerCase(),sT=normT(dvq);let vs=veicoliDi(id);
  if(s)vs=vs.filter(v=>normT(v.targa).includes(sT)||vLabel(v).toLowerCase().includes(s));
  return autoOrdinate(vs).map(cardAuto).join('')||empty(s?'Nessuna auto trovata.':'Nessuna auto. Tocca “Accetta auto” quando ne porta una.')}
function senzaAuto(id){const L=Object.values(S.lavori).filter(l=>l.clienteId===id&&!vei(l.veicoloId)).sort(byIngDesc);return L.length?`<h4>Lavori senza auto (${L.length})</h4><div class="list">${L.map(cardDL).join('')}</div>`:''}
function cardDL(l){const v=vei(l.veicoloId);
  return `<button class="card hist" data-act="open-lavoro" data-id="${l.id}"><div class="row1">${plate(v&&v.targa)}<span class="muted sm">${esc(vLabel(v))}</span>${l.stato!=='consegnato'?badge(STATI,l.stato):(l.pagato?'<span class="badge" style="--c:#16a34a">Pagato</span>':(num(l.importo)?'<span class="badge" style="--c:#d97706">Da pagare</span>':''))}</div>
  <div class="t">${esc(l.descrizione||'Senza descrizione')}</div>${l.eseguito?`<div class="sm" style="white-space:pre-wrap;margin-bottom:3px">${esc(l.eseguito)}</div>`:''}
  <div class="muted sm">${[l.stato==='consegnato'?'consegnata '+fmtD(l.dataConsegna||l.dataIngresso):'entrata '+fmtD(l.dataIngresso),l.km?Number(num(l.km)).toLocaleString('it-IT')+' km':'',l.consegnaPrevista&&l.stato!=='consegnato'?'pronta per '+fmtD(l.consegnaPrevista):'',l.meccanico?esc(l.meccanico):'',num(l.importo)?eur(num(l.importo)):''].filter(Boolean).join(' · ')}</div></button>`}
function sComm(id){lq='';openSheet({live:true,title:'Commerciante',html:()=>{
  const c=S.clienti[id];if(!c)return gone();
  return `<div class="dhead"><div class="avatar" style="background:#6d4fd8">${ico('commercianti',22)}</div><div><span class="comm">Commerciante</span><div class="dtitle" style="margin-top:4px">${esc(c.nome)}</div><div class="muted">${esc([c.referente,c.telefono].filter(Boolean).join(' · ')||'Nessun contatto')}</div></div></div>
  ${bloccoLavori(id)}
  ${contactBtns(c)}
  ${(c.email||c.cf||c.indirizzo||c.note)?`<dl class="kv">${kv('Email',c.email)}${kv('P.IVA / CF',c.cf)}${kv('Indirizzo',c.indirizzo)}${kv('Note',c.note)}</dl>`:''}
  <div class="actions"><button class="btn dark" data-act="edit-cli" data-id="${id}">Modifica</button>${delBtn('clienti',id,'Elimina commerciante')}</div>`},
  mount:mountLq(id)})}
function sCliente(id){if(isComm(S.clienti[id]))return sComm(id);lq='';openSheet({live:true,title:'Cliente',html:()=>{
  const c=S.clienti[id];if(!c)return gone();
  const A=Object.values(S.appuntamenti).filter(a=>a.clienteId===id&&a.data>=today()&&a.stato!=='annullato').sort(byDataOra);
  const P=Object.values(S.preventivi).filter(p=>p.clienteId===id&&p.stato!=='accettato').sort((a,b)=>(b.data||'').localeCompare(a.data||''));
  return `<div class="dhead"><div class="avatar">${esc(initials(c.nome))}</div><div><div class="dtitle">${esc(c.nome)}</div><div class="muted">${esc(c.telefono||'Nessun telefono')}</div></div></div>
  ${bloccoLavori(id)}
  ${A.length?`<h4>Appuntamenti in programma</h4><div class="list">${A.map(a=>cardApp(a,true)).join('')}</div>`:''}
  ${P.length?`<h4>Preventivi aperti</h4><div class="list">${P.map(cardPrev).join('')}</div>`:''}
  ${contactBtns(c)}
  ${(c.email||c.cf||c.indirizzo||c.note)?`<dl class="kv">${kv('Email',c.email)}${kv('CF / P.IVA',c.cf)}${kv('Indirizzo',c.indirizzo)}${kv('Note',c.note)}</dl>`:''}
  <div class="actions"><button class="btn dark" data-act="edit-cli" data-id="${id}">Modifica</button>${delBtn('clienti',id,'Elimina cliente')}</div>`},
  mount:mountLq(id)})}

function sVeicolo(id){openSheet({live:true,title:'Scheda auto',html:()=>{
  const v=S.veicoli[id];if(!v)return gone();const c=cli(v.clienteId);const L=storicoV(id);
  const P=Object.values(S.preventivi).filter(p=>p.veicoloId===id).sort((a,b)=>(b.data||'').localeCompare(a.data||''));
  const A=Object.values(S.appuntamenti).filter(a=>a.veicoloId===id&&a.data>=today()&&a.stato!=='annullato').sort(byDataOra);
  const speso=L.reduce((s,l)=>s+(l.stato==='consegnato'?num(l.importo):0),0);
  const pre=`data-cliente="${v.clienteId||''}" data-veicolo="${id}"`;
  return `<div class="vhead"><span class="plate big">${esc(v.targa)}</span><div><div class="dtitle">${esc(vLabel(v)||'Veicolo')}</div><div class="muted">${esc([v.anno,v.alim].filter(Boolean).join(' · '))}</div></div></div>
  <dl class="kv">
    <div><dt>Proprietario</dt><dd>${c?`<button class="link" data-act="open-cli" data-id="${c.id}">${esc(c.nome)}</button>${c.telefono?' · '+esc(c.telefono):''}`:'—'}</dd></div>
    ${kv('Km',v.km?Number(num(v.km)).toLocaleString('it-IT'):'')}${v.revisione?`<div><dt>Revisione</dt><dd>${revInfo(v)}</dd></div>`:''}${kv('Prossimo tagliando',v.tagliando)}${kv('Telaio (VIN)',v.telaio)}${kv('Note',v.note)}
    <div><dt>Interventi</dt><dd>${L.length}${speso?' · totale '+eur(speso):''}</dd></div>
  </dl>
  ${contactBtns(c)}
  <div class="quick3"><button data-act="new-lavoro" ${pre}>+ Lavoro</button><button data-act="new-prev" ${pre}>+ Preventivo</button><button data-act="new-app" ${pre}>+ Appunt.</button></div>
  ${A.length?`<h4>Appuntamenti in programma</h4><div class="list">${A.map(a=>cardApp(a,true)).join('')}</div>`:''}
  <h4>Storico interventi (${L.length})</h4><div class="list">${L.map(itemStorico).join('')||empty('Nessun intervento registrato per questa auto.')}</div>
  ${P.length?`<h4>Preventivi (${P.length})</h4><div class="list">${P.map(cardPrev).join('')}</div>`:''}
  <div class="actions"><button class="btn dark" data-act="edit-veicolo" data-id="${id}">Modifica scheda</button>${delBtn('veicoli',id,'Elimina auto')}</div>`}})}

/* ---------- moduli ---------- */
function formSheet({title,draft,body,onSave,del,onInput}){
  openSheet({title,html:()=>`<form class="form" novalidate>${body(draft)}<div class="err" hidden></div><div class="actions"><button type="button" class="btn" data-act="close-sheet">Annulla</button><button type="submit" class="btn primary">Salva</button></div>${del?`<div class="actions">${del}</div>`:''}</form>`,
  mount(el){const f=el.querySelector('form');
    f.addEventListener('input',ev=>{const t=ev.target;
      if(t.dataset.k){draft[t.dataset.k]=t.value;if(t.dataset.k==='clienteId'){draft.veicoloId='';draft._vtouched=false}if(t.dataset.k==='veicoloId')draft._vtouched=true;if('rr' in t.dataset){drawSheet();return}}
      if(t.dataset.r!==undefined){draft.righe[+t.dataset.r][t.dataset.f]=t.value}
      updTot(el,draft);if(onInput)onInput(el,draft,t)});
    f.addEventListener('click',ev=>{const b=ev.target.closest('[data-row]');if(!b)return;ev.preventDefault();const a=b.dataset.row;
      if(a==='r')draft.righe.push({tipo:'ricambio',descr:'',qta:'1',prezzo:''});
      if(a==='m')draft.righe.push({tipo:'manodopera',descr:'',qta:'1',prezzo:String(S.cfg.tariffa??'')});
      if(a==='del')draft.righe.splice(+b.dataset.i,1);
      drawSheet();if(a!=='del'){const ins=el.querySelectorAll('.rdesc');if(ins.length)ins[ins.length-1].focus()}});
    f.addEventListener('submit',async ev=>{ev.preventDefault();const btn=f.querySelector('[type=submit]');if(btn.disabled)return;btn.disabled=true;
      let r;try{r=await onSave(draft)}catch(e){r=(e&&e.message)||'Errore imprevisto. Riprova.'}
      btn.disabled=false;
      if(typeof r==='string'){const e=f.querySelector('.err');e.textContent=r;e.hidden=false;e.scrollIntoView({block:'nearest'});return}
      closeSheet();if(typeof r==='function')r()});
  }});
}
function updTot(el,d){if(!d.righe)return;const b=el.querySelector('#totBox');if(b)b.innerHTML=totHtml(totali(d),d);d.righe.forEach((r,i)=>{const s=el.querySelector('#rs'+i);if(s)s.textContent=eur(num(r.qta)*num(r.prezzo))})}
const inp=(d,k,label,extra='')=>`<label>${label}<input data-k="${k}" value="${esc(d[k]??'')}" ${extra}></label>`;
const txa=(d,k,label,rows=2,ph='')=>`<label>${label}<textarea data-k="${k}" rows="${rows}" placeholder="${esc(ph)}">${esc(d[k]??'')}</textarea></label>`;

function pickCV(d){
  const cl=Object.values(S.clienti).sort(byNome);
  let h=`<div class="box"><div class="bt">Cliente e veicolo</div><label>Cliente<select data-k="clienteId" data-rr><option value="">— Scegli il cliente —</option><option value="__new" ${d.clienteId==='__new'?'selected':''}>+ Nuovo cliente</option>${(()=>{const o=c=>`<option value="${c.id}" ${d.clienteId===c.id?'selected':''}>${esc(c.nome)}${c.telefono?' · '+esc(c.telefono):''}</option>`;const co=cl.filter(isComm),pr=cl.filter(c=>!isComm(c));return (co.length?`<optgroup label="Commercianti">${co.map(o).join('')}</optgroup><optgroup label="Privati">`:'')+pr.map(o).join('')+(co.length?'</optgroup>':'')})()}</select></label>`;
  if(d.clienteId==='__new')h+=`<div class="grid2">${inp(d,'nc_nome','Nome e cognome *','autocomplete="off"')}${inp(d,'nc_tel','Telefono','type="tel" inputmode="tel"')}</div>`;
  if(d.clienteId){
    const vs=d.clienteId==='__new'?[]:veicoliDi(d.clienteId);
    if(!d.veicoloId&&d.clienteId!=='__new'&&vs.length===1&&!d._vtouched)d.veicoloId=vs[0].id;
    if(d.clienteId==='__new'&&!d._vtouched&&!d.veicoloId)d.veicoloId='__new';
    h+=`<label>Veicolo<select data-k="veicoloId" data-rr><option value="">— Nessuno —</option><option value="__new" ${d.veicoloId==='__new'?'selected':''}>+ Nuovo veicolo</option>${vs.map(v=>`<option value="${v.id}" ${d.veicoloId===v.id?'selected':''}>${esc(v.targa)} · ${esc(vLabel(v))}</option>`).join('')}</select></label>`;
    if(d.veicoloId&&d.veicoloId!=='__new'&&vei(d.veicoloId)){const L=storicoV(d.veicoloId).filter(l=>l.id!==d.id);
      h+=`<div class="lastint">${L.length?`Ultimo intervento ${fmtD(lavDate(L[0]))}${L[0].km?' a '+Number(num(L[0].km)).toLocaleString('it-IT')+' km':''}: <b>${esc(L[0].descrizione||'')}</b>`:'Nessun intervento precedente.'} ${L.length?`<button type="button" class="link" data-act="open-veicolo" data-id="${d.veicoloId}">Vedi storico (${L.length})</button>`:''}</div>`}
    if(d.veicoloId==='__new')h+=`<div class="grid3">${inp(d,'nv_targa','Targa *','autocapitalize="characters" autocomplete="off" style="text-transform:uppercase"')}${inp(d,'nv_marca','Marca')}${inp(d,'nv_modello','Modello')}</div><div style="height:12px"></div>`;
  }
  return h+'</div>';
}
async function resolveCV(d){
  if(!d.clienteId)return 'Scegli un cliente (o “+ Nuovo cliente”).';
  if(d.clienteId==='__new'&&!(d.nc_nome||'').trim())return 'Inserisci il nome del nuovo cliente.';
  let targa='';
  if(d.veicoloId==='__new'){targa=(d.nv_targa||'').toUpperCase().replace(/[\s-]/g,'');if(!targa)return 'Inserisci la targa del nuovo veicolo.';
    const ex=Object.values(S.veicoli).find(v=>v.targa===targa);if(ex){const o=cli(ex.clienteId);return `La targa ${targa} è già registrata${o?' per '+o.nome:''}. Selezionala dall’elenco veicoli.`}}
  if(d.clienteId==='__new'){d.clienteId=await put('clienti',{nome:d.nc_nome.trim(),telefono:(d.nc_tel||'').trim(),creato:today()})}
  if(d.veicoloId==='__new'){d.veicoloId=await put('veicoli',{clienteId:d.clienteId,targa,marca:(d.nv_marca||'').trim(),modello:(d.nv_modello||'').trim()})}
  return null;
}
const strip=d=>{const o={};for(const k in d)if(!/^(nc_|nv_|_)/.test(k))o[k]=d[k];return o};

function fLavoro(id,pre={}){
  const isNew=!id;const d=isNew?{stato:'accettato',dataIngresso:today(),descrizione:'',...pre}:clone(S.lavori[id]);if(!d)return;
  formSheet({title:isNew?'Nuovo lavoro':'Modifica lavoro',draft:d,del:null,
    body:d=>pickCV(d)+`${txa(d,'descrizione','Lavoro da eseguire *',3,'Es. tagliando completo, pastiglie anteriori, rumore sospensione…')}
    <div class="grid2"><label>Stato<select data-k="stato">${opts(STATI,d.stato)}</select></label>${inp(d,'meccanico','Meccanico')}</div>
    <div class="grid2">${inp(d,'dataIngresso','Data ingresso','type="date"')}${inp(d,'consegnaPrevista','Consegna prevista','type="date"')}</div>
    <div class="grid2">${inp(d,'km','Km','inputmode="numeric"')}${ECON?inp(d,'importo','Importo € (IVA incl.)','inputmode="decimal" placeholder="Es. 1.234,56"'):''}</div>
    ${txa(d,'eseguito','Lavoro eseguito / ricambi montati',3,'Es. olio 5W30 4,5 L, filtro olio, filtro aria, pastiglie Brembo')}
    ${txa(d,'note','Note interne',2)}`,
    onSave:async d=>{if(!(d.descrizione||'').trim())return 'Scrivi il lavoro da eseguire.';if(ECON&&!importoValido(d.importo))return 'Importo non valido: scrivi ad esempio 1.234,56';const e=await resolveCV(d);if(e)return e;
      const o=strip(d);if(o.stato==='consegnato'&&!o.dataConsegna)o.dataConsegna=today();
      const v=vei(o.veicoloId);if(v&&num(o.km)>num(v.km))put('veicoli',{...v,km:String(num(o.km))});
      const nid=await put('lavori',o);return isNew?()=>sLavoro(nid):null}});
}
const DUR=[[30,'30 min'],[60,'1 ora'],[90,'1 ora e mezza'],[120,'2 ore'],[180,'3 ore'],[240,'Mezza giornata'],[480,'Giornata intera']];
const durLabel=m=>(DUR.find(x=>String(x[0])===String(m))||[0,(m||60)+' min'])[1];
function fApp(id,pre={}){
  const isNew=!id;const d=isNew?{data:selDay>=today()?selDay:today(),ora:'09:00',durata:'60',stato:'programmato',...pre}:clone(S.appuntamenti[id]);
  formSheet({title:isNew?'Nuovo appuntamento':'Modifica appuntamento',draft:d,
    body:d=>pickCV(d)+`<div class="grid2">${inp(d,'data','Giorno *','type="date"')}${inp(d,'ora','Ora *','type="time" step="900"')}</div>
    <div class="grid2"><label>Durata<select data-k="durata">${DUR.map(([m,l])=>`<option value="${m}" ${String(d.durata)===String(m)?'selected':''}>${l}</option>`).join('')}</select></label><label>Stato<select data-k="stato">${opts(ASTATI,d.stato)}</select></label></div>
    ${txa(d,'motivo','Motivo',2,'Es. tagliando, cambio gomme, diagnosi spia motore')}${txa(d,'note','Note',2)}`,
    onSave:async d=>{if(!d.data||!d.ora)return 'Inserisci giorno e ora.';const e=await resolveCV(d);if(e)return e;
      const o=strip(d);const nid=await put('appuntamenti',o);selDay=o.data;return isNew?()=>sApp(nid):null}});
}
function rowHtml(r,i){const m=r.tipo==='manodopera';
  return `<div class="riga"><div class="rtag ${m?'manodopera':'ricambio'}">${m?'Manodopera':'Ricambio'}</div><button type="button" class="x" data-row="del" data-i="${i}" aria-label="Rimuovi voce">×</button>
  <input class="rdesc" data-r="${i}" data-f="descr" value="${esc(r.descr)}" placeholder="${m?'Es. sostituzione pastiglie':'Es. kit pastiglie anteriori'}">
  <div class="grid3" style="margin-top:8px"><label>${m?'Ore':'Q.tà'}<input data-r="${i}" data-f="qta" inputmode="decimal" value="${esc(r.qta)}"></label><label>${m?'€ / ora':'Prezzo €'}<input data-r="${i}" data-f="prezzo" inputmode="decimal" value="${esc(r.prezzo)}"></label><div class="rsub" id="rs${i}">${eur(num(r.qta)*num(r.prezzo))}</div></div></div>`}
function fPrevForm(id,pre={}){
  const isNew=!id;const d=isNew?{numero:nextNum(),data:today(),stato:'bozza',sconto:'',iva:String(S.cfg.iva??22),righe:[{tipo:'ricambio',descr:'',qta:'1',prezzo:''},{tipo:'manodopera',descr:'',qta:'1',prezzo:String(S.cfg.tariffa??'')}],...pre}:clone(S.preventivi[id]);
  d.righe=d.righe||[];
  formSheet({title:isNew?'Nuovo preventivo':'Modifica preventivo',draft:d,
    body:d=>pickCV(d)+`<div class="grid2"><label>Numero<input value="${esc(isNew?'Assegnato al salvataggio':d.numero)}" disabled></label>${inp(d,'data','Data','type="date"')}</div>
    <h4 style="margin-top:6px">Voci (prezzi IVA esclusa)</h4>${d.righe.map(rowHtml).join('')||'<p class="muted sm">Nessuna voce.</p>'}
    <div class="rowbtns"><button type="button" class="btn sm" data-row="r">+ Ricambio</button><button type="button" class="btn sm" data-row="m">+ Manodopera</button></div>
    <div class="grid2">${inp(d,'sconto','Sconto %','inputmode="decimal" placeholder="0"')}${inp(d,'iva','IVA %','inputmode="decimal"')}</div>
    <div class="tot" id="totBox">${totHtml(totali(d),d)}</div>
    <label>Stato<select data-k="stato">${opts(PSTATI,d.stato)}</select></label>
    ${txa(d,'note','Note per il cliente',2,'Es. validità 30 giorni, tempi di consegna ricambi')}`,
    onSave:async d=>{d.righe=d.righe.filter(r=>(r.descr||'').trim()||num(r.prezzo));if(!d.righe.length)return 'Aggiungi almeno una voce con descrizione o prezzo.';
      const e=await resolveCV(d);if(e)return e;const o=strip(d);o.totale=totali(o).tot;const nid=await put('preventivi',o);return isNew?()=>sPrev(nid):null}});
}
function fCliente(id,pre={}){
  const isNew=!id;const d=isNew?{nome:'',telefono:'',...pre}:clone(S.clienti[id]);
  formSheet({title:isNew?(d.tipo==='commerciante'?'Nuovo commerciante':'Nuovo cliente'):'Modifica cliente',draft:d,
    body:d=>`<label>Tipo di cliente<select data-k="tipo" data-rr><option value="">Privato</option><option value="commerciante" ${d.tipo==='commerciante'?'selected':''}>Commerciante / Autosalone (porta più auto)</option></select></label>
    ${d.tipo==='commerciante'?`${inp(d,'nome','Nome attività *','autocomplete="off" placeholder="Es. Autosalone Rossi"')}${inp(d,'referente','Referente','placeholder="Es. Mario Rossi"')}`:inp(d,'nome','Nome e cognome *','autocomplete="off"')}
    <div class="grid2">${inp(d,'telefono','Telefono','type="tel" inputmode="tel"')}${inp(d,'email','Email','type="email" inputmode="email"')}</div>
    ${inp(d,'cf','Codice fiscale / P.IVA','autocapitalize="characters"')}${inp(d,'indirizzo','Indirizzo')}${txa(d,'note','Note',2)}
    ${isNew&&d.tipo==='commerciante'?`<div class="box"><div class="bt">Auto del commerciante</div>${txa(d,'nv_elenco','Una per riga: targa, poi marca e modello',5,'AB123CD Fiat Panda\nEF 456 GH Volkswagen Golf')}<p class="muted sm" style="margin:-4px 0 12px">Puoi aggiungerne altre in seguito dalla scheda del commerciante.</p></div>`:''}
    ${isNew&&d.tipo!=='commerciante'?`<div class="box"><div class="bt">Primo veicolo (facoltativo)</div><div class="grid3">${inp(d,'nv_targa','Targa','autocapitalize="characters" style="text-transform:uppercase"')}${inp(d,'nv_marca','Marca')}${inp(d,'nv_modello','Modello')}</div><div style="height:12px"></div></div>`:''}`,
    onSave:async d=>{if(!(d.nome||'').trim())return d.tipo==='commerciante'?'Inserisci il nome dell’attività.':'Inserisci il nome del cliente.';if(d.tipo==='commerciante')d.nv_targa='';
      let R=[];if(isNew&&d.tipo==='commerciante'){R=String(d.nv_elenco||'').split(/\n/).map(parseRiga).filter(Boolean);
        const seen=new Set();for(const r of R){if(seen.has(r.targa))return `La targa ${r.targa} è scritta due volte.`;seen.add(r.targa);const ex=Object.values(S.veicoli).find(v=>v.targa===r.targa);if(ex){const o=cli(ex.clienteId);return `La targa ${r.targa} è già registrata${o?' per '+o.nome:''}.`}}}
      const targa=(d.nv_targa||'').toUpperCase().replace(/[\s-]/g,'');
      if(isNew&&targa){const ex=Object.values(S.veicoli).find(v=>v.targa===targa);if(ex)return `La targa ${targa} è già registrata.`}
      const o=strip(d);o.nome=o.nome.trim();if(isNew)o.creato=today();const nid=await put('clienti',o);
      if(isNew&&targa)await put('veicoli',{clienteId:nid,targa,marca:(d.nv_marca||'').trim(),modello:(d.nv_modello||'').trim()});
      for(const r of R)await put('veicoli',{clienteId:nid,...r});
      return isNew?()=>sCliente(nid):null}});
}
function ownerOpts(sel){const all=Object.values(S.clienti).sort(byNome);const o=c=>`<option value="${c.id}" ${c.id===sel?'selected':''}>${esc(c.nome)}</option>`;
  const co=all.filter(isComm),pr=all.filter(c=>!isComm(c));return `${co.length?`<optgroup label="Commercianti">${co.map(o).join('')}</optgroup>`:''}<optgroup label="Privati">${pr.map(o).join('')}</optgroup>`}
function parseRiga(line){line=line.trim();if(!line)return null;let targa,rest;
  const m=line.match(/^([A-Za-z]{2})[\s-]*(\d{3})[\s-]*([A-Za-z]{2})\b\s*(.*)$/);
  if(m){targa=(m[1]+m[2]+m[3]).toUpperCase();rest=m[4]}else{const t=line.split(/\s+/);targa=normT(t.shift());rest=t.join(' ')}
  rest=rest.replace(/^[-–:,]\s*/,'');const w=rest.split(/\s+/).filter(Boolean);return targa?{targa,marca:w[0]||'',modello:w.slice(1).join(' ')}:null}
function tinfo(d,cid){const t=normT(d.targa);const c=cli(cid);
  const ex=t.length>=4&&Object.values(S.veicoli).find(v=>normT(v.targa)===t);
  if(ex){const L=storicoV(ex.id);const last=L[0];const o=cli(ex.clienteId);
    return `<div class="${ex.clienteId===cid?'tok':'tmove'}">${ex.clienteId===cid?'✓ Auto già registrata':'Questa targa era di <b>'+esc(o?o.nome:'un altro cliente')+'</b>: verrà assegnata a '+esc(c?c.nome:'')}: <b>${esc(vLabel(ex)||ex.targa)}</b>${last?`<br>Ultimo intervento ${fmtD(lavDate(last))}${last.km?' a '+Number(num(last.km)).toLocaleString('it-IT')+' km':''}: ${esc(last.descrizione||'')}`:''}</div>`}
  return `<div class="grid2">${inp(d,'marca','Marca')}${inp(d,'modello','Modello')}</div>`}
function fAccetta(cid,lid,pre={}){const c=cid?cli(cid):null;if(cid&&!c)return;
  const old=lid&&S.lavori[lid];const ov=old&&vei(old.veicoloId);
  const d=old?{targa:ov?ov.targa:'',marca:'',modello:'',km:old.km||'',descrizione:old.descrizione||'',importo:old.importo||'',data:old.dataConsegna||old.dataIngresso||today(),pagato:old.pagato?'1':'0',finito:'1'}
    :{targa:'',marca:'',modello:'',km:'',descrizione:'',importo:'',data:today(),pagato:'0',finito:'1',clienteSel:'',nc_nome:'',nc_tel:'',nc_tipo:'',...pre};
  const scegli=!cid;
  const cidOf=d=>scegli?d.clienteSel:cid;
  formSheet({title:(old?'Modifica lavoro':'Nuovo lavoro')+(c?' · '+(c.referente||c.nome):''),draft:d,del:old?delBtn('lavori',lid,'Elimina lavoro'):null,
    body:d=>`<label>Targa *<input class="tplate" data-k="targa" value="${esc(d.targa)}" autocomplete="off" autocapitalize="characters" placeholder="AB123CD"></label>
    <div id="tinfo">${tinfo(d,cidOf(d))}</div>
    ${scegli?`<label>Cliente *<select data-k="clienteSel" data-rr><option value="">— Scegli —</option><option value="__new" ${d.clienteSel==='__new'?'selected':''}>+ Nuovo cliente</option>${Object.values(S.clienti).sort(byNome).map(x=>`<option value="${x.id}" ${d.clienteSel===x.id?'selected':''}>${esc(x.nome)}${isComm(x)?' (commerciante)':''}</option>`).join('')}</select></label>
      ${d.clienteSel==='__new'?`<div class="grid2">${inp(d,'nc_nome','Nome *','autocomplete="off"')}${inp(d,'nc_tel','Telefono','type="tel"')}</div><label>Tipo<select data-k="nc_tipo"><option value="">Privato</option><option value="commerciante" ${d.nc_tipo==='commerciante'?'selected':''}>Commerciante</option></select></label>`:''}`:''}
    ${inp(d,'km','Km','inputmode="numeric" placeholder="Es. 85000"')}
    ${old?'':`<label>Il lavoro è<select data-k="finito" data-rr><option value="1" ${d.finito!=='0'?'selected':''}>Già finito (Consegnato)</option><option value="0" ${d.finito==='0'?'selected':''}>Ancora da fare (resta in officina)</option></select></label>`}
    ${txa(d,'descrizione',d.finito==='0'?'Lavoro da fare *':'Lavoro eseguito *',3,'Es. tagliando, pastiglie anteriori, frizione…')}
    <div class="grid2">${ECON?inp(d,'importo','Importo €','inputmode="decimal" placeholder="Es. 1.234,56"'):''}${inp(d,'data',d.finito==='0'?'Data ingresso':'Data','type="date"')}</div>
    ${ECON&&d.finito!=='0'?`<label>Pagamento<select data-k="pagato"><option value="0" ${d.pagato!=='1'?'selected':''}>Da pagare</option><option value="1" ${d.pagato==='1'?'selected':''}>Pagato</option></select></label>`:''}`,
    onInput:(el,d,t)=>{if(t.dataset.k==='targa'){const b=el.querySelector('#tinfo');if(b)b.innerHTML=tinfo(d,cidOf(d));
      if(scegli&&!d.clienteSel){const v=Object.values(S.veicoli).find(x=>normT(x.targa)===normT(d.targa));if(v){d.clienteSel=v.clienteId;drawSheet()}}}},
    onSave:async d=>{const t=normT(d.targa);if(t.length<2)return 'Scrivi la targa.';if(!(d.descrizione||'').trim())return 'Scrivi il lavoro.';
      if(ECON&&!importoValido(d.importo))return 'Importo non valido: scrivi ad esempio 1.234,56';
      let id=cidOf(d);
      if(!id)return 'Scegli il cliente.';
      if(id==='__new'){if(!(d.nc_nome||'').trim())return 'Scrivi il nome del nuovo cliente.';id=await put('clienti',{nome:d.nc_nome.trim(),telefono:(d.nc_tel||'').trim(),tipo:d.nc_tipo||''});d.clienteSel=id}
      let v=Object.values(S.veicoli).find(x=>normT(x.targa)===t);let vid;
      if(v){vid=v.id;const nv={...v,clienteId:id};if(num(d.km)>num(v.km))nv.km=String(num(d.km));if(nv.clienteId!==v.clienteId||nv.km!==v.km)await put('veicoli',nv)}
      else vid=await put('veicoli',{clienteId:id,targa:t,marca:(d.marca||'').trim(),modello:(d.modello||'').trim(),km:d.km?String(num(d.km)):''});
      const data=d.data||today();const finito=old?old.stato==='consegnato':d.finito!=='0';
      const o={...(old||{}),clienteId:id,veicoloId:vid,descrizione:d.descrizione.trim(),km:d.km?String(num(d.km)):''};
      if(finito){o.stato='consegnato';o.dataIngresso=old?(old.dataIngresso||data):data;o.dataConsegna=data}else{o.stato=old?old.stato:'accettato';o.dataIngresso=data}
      if(ECON){o.importo=d.importo||'';o.pagato=finito&&d.pagato==='1'}
      if(old)o.id=lid;
      await put('lavori',o);return ()=>toast(old?'Lavoro aggiornato':'Lavoro registrato · '+t+(archivio.online?'':' (verrà inviato appena torna la rete)'))}});
}
function cardEseguito(l){const v=vei(l.veicoloId);
  return `<button class="card" data-act="edit-rapido" data-id="${l.id}"><div class="row1">${plate(v&&v.targa)}<span class="muted sm">${esc(vLabel(v))}</span>${ECON&&num(l.importo)?`<b style="margin-left:auto;font-size:16px">${eur(num(l.importo))}</b>`:''}</div>
  <div class="t">${esc(l.descrizione||'Senza descrizione')}</div>
  <div class="row1 sm"><span class="muted">${[fmtD(lavDate(l)),l.km?Number(num(l.km)).toLocaleString('it-IT')+' km':''].filter(Boolean).join(' · ')}</span>${l._pending?'<span class="badge" style="--c:#b45309">In attesa di invio</span>':''}${l.stato!=='consegnato'?badge(STATI,l.stato):(!ECON?'':l.pagato?'<span class="badge" style="--c:#16a34a">Pagato</span>':'<span class="badge" style="--c:#d97706">Da pagare</span>')}</div></button>`}
let lq='';
function lavoriCliente(id){const s=lq.trim().toLowerCase(),sT=normT(lq);
  let L=Object.values(S.lavori).filter(l=>l.clienteId===id);
  if(s)L=L.filter(l=>{const v=vei(l.veicoloId);return (sT&&v&&normT(v.targa).includes(sT))||(l.descrizione||'').toLowerCase().includes(s)||(v&&vLabel(v).toLowerCase().includes(s))});
  L.sort((a,b)=>(lavDate(b)+(b.agg||0)).localeCompare(lavDate(a)+(a.agg||0)));
  return L.map(cardEseguito).join('')||empty(s?'Nessun lavoro trovato.':'Nessun lavoro. Tocca “Nuovo lavoro” e inserisci la targa.')}
function bloccoLavori(id){const L=Object.values(S.lavori).filter(l=>l.clienteId===id);const np=nonPagati(id);const due=np.reduce((s,l)=>s+num(l.importo),0);
  const tot=L.reduce((s,l)=>s+num(l.importo),0);
  return `<button class="btn primary bigbtn" data-act="accetta" data-cliente="${id}"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>Nuovo lavoro</button>
  ${ECON?`<div class="mstats"><div><b>${L.length}</b><span>Lavori</span></div><div><b>${eur(tot)}</b><span>Totale</span></div><div><b>${eur(tot-due)}</b><span>Pagato</span></div><div class="${due?'due':''}"><b>${eur(due)}</b><span>Da incassare</span></div></div>
  <div style="display:flex;justify-content:space-between;margin-top:4px">${isComm(cli(id))?`<button class="link" data-act="riepilogo" data-cliente="${id}">Riepilogo del mese</button>`:'<span></span>'}${np.length?`<button class="link" data-act="segna-pagati" data-cliente="${id}">Segna tutto pagato</button>`:''}</div>`:''}
  <h4>Lavori eseguiti (${L.length})</h4>
  ${L.length>5?`<input class="search" id="lq" type="search" placeholder="Cerca targa o lavoro" value="${esc(lq)}" autocomplete="off" style="margin-bottom:10px">`:''}
  <div class="list" id="llist">${lavoriCliente(id)}</div>`}
const mountLq=id=>el=>{const i=el.querySelector('#lq');if(i)i.addEventListener('input',()=>{lq=i.value;el.querySelector('#llist').innerHTML=lavoriCliente(id)})};
function fVeicoliMulti(cid){const c=cli(cid);const d={elenco:''};
  formSheet({title:'Aggiungi più auto',draft:d,
    body:d=>`<p class="muted" style="margin-top:0">Per <b style="color:var(--ink)">${esc(c?c.nome:'')}</b>. Scrivi un’auto per riga: targa, poi marca e modello (facoltativi).</p>
    ${txa(d,'elenco','Auto da aggiungere',9,'AB123CD Fiat Panda\nEF 456 GH Volkswagen Golf\nIL789MN Ford Fiesta')}`,
    onSave:async d=>{const R=String(d.elenco||'').split(/\n/).map(parseRiga).filter(Boolean);if(!R.length)return 'Scrivi almeno una targa.';
      let n=0,skip=[];const seen=new Set();
      for(const r of R){if(seen.has(r.targa)||Object.values(S.veicoli).some(v=>v.targa===r.targa)){skip.push(r.targa);continue}seen.add(r.targa);await put('veicoli',{clienteId:cid,...r});n++}
      return ()=>toast(`Aggiunte ${n} auto${skip.length?` · già presenti: ${skip.join(', ')}`:''}`)}});
}
function fVeicolo(id,cid){
  const isNew=!id;const d=isNew?{clienteId:cid,targa:''}:clone(S.veicoli[id]);if(!d)return;
  const c=cli(d.clienteId);
  formSheet({title:isNew?'Nuovo veicolo':'Scheda veicolo',draft:d,del:isNew?null:delBtn('veicoli',id,'Elimina veicolo'),
    body:d=>`<label>Proprietario<select data-k="clienteId">${ownerOpts(d.clienteId)}</select></label>
    <div class="grid2">${inp(d,'targa','Targa *','autocapitalize="characters" autocomplete="off" style="text-transform:uppercase"')}${inp(d,'anno','Anno','inputmode="numeric"')}</div>
    <div class="grid2">${inp(d,'marca','Marca')}${inp(d,'modello','Modello')}</div>
    <div class="grid2">${inp(d,'km','Km attuali','inputmode="numeric"')}<label>Alimentazione<select data-k="alim">${['','Benzina','Diesel','GPL','Metano','Ibrida','Elettrica'].map(x=>`<option ${d.alim===x?'selected':''}>${x}</option>`).join('')}</select></label></div>
    ${inp(d,'telaio','Numero di telaio (VIN)','autocapitalize="characters"')}
    <div class="grid2">${inp(d,'revisione','Scadenza revisione','type="date"')}${inp(d,'tagliando','Prossimo tagliando (km o data)')}</div>
    ${txa(d,'note','Note (gomme, olio, particolarità)',2)}`,
    onSave:async d=>{const targa=(d.targa||'').toUpperCase().replace(/[\s-]/g,'');if(!targa)return 'Inserisci la targa.';
      const ex=Object.values(S.veicoli).find(v=>v.targa===targa&&v.id!==id);if(ex)return `La targa ${targa} è già registrata.`;
      const o=strip(d);o.targa=targa;await put('veicoli',o);return null}});
}
function fSettings(){
  const d={...S.cfg};
  const info=`<div class="box"><div class="bt">Account</div><p style="margin:0 0 10px">${esc(S.profilo?.nome||'')} · ${esc(S.profilo?.ruolo||'')}${ECON&&!TITOLARE?' · vede gli importi':''}</p>
    <div class="actions" style="margin-top:0">${TITOLARE?'<button type="button" class="btn" data-act="utenti">Utenti e permessi</button><button type="button" class="btn" data-act="backup">Scarica backup</button><button type="button" class="btn" data-act="csv">Esporta lavori (Excel)</button>':''}<button type="button" class="btn danger" data-act="esci">Esci</button></div></div>`;
  if(!TITOLARE){openSheet({title:'Impostazioni',html:()=>info});return}
  formSheet({title:'Impostazioni officina',draft:d,
    body:d=>`${info}${inp(d,'nome','Nome officina')}${inp(d,'indirizzo','Indirizzo')}
    <div class="grid2">${inp(d,'telefono','Telefono','type="tel"')}${inp(d,'piva','P.IVA')}</div>
    <div class="grid2">${inp(d,'tariffa','Tariffa oraria € (IVA escl.)','inputmode="decimal"')}${inp(d,'iva','IVA % predefinita','inputmode="decimal"')}</div>`,
    onSave:async d=>{if(!importoValido(d.tariffa))return 'Tariffa non valida';await saveCfg({...d});return null}});
}
function sUtenti(){let lista=null,err='';
  const carica=()=>archivio.utenti().then(u=>{lista=u;drawSheet()}).catch(e=>{err=e.message;drawSheet()});
  openSheet({title:'Utenti e permessi',html:()=>`${err?`<div class="err">${esc(err)}</div>`:''}
    ${lista===null?'<p class="muted">Caricamento…</p>':`<div class="list">${lista.map(u=>`<div class="card"><div class="row1"><b>${esc(u.nome)}</b>${badge({titolare:['Titolare','#1d5fd1'],meccanico:['Meccanico','#64748b']},u.ruolo)}${u.attivo?'':'<span class="badge" style="--c:#dc2626">Disattivato</span>'}</div>
      ${u.ruolo==='meccanico'?`<div class="actions" style="margin-top:10px"><button class="btn sm" data-act="ut-econ" data-id="${u.user_id}" data-v="${u.vede_economia?'0':'1'}">${u.vede_economia?'Togli accesso agli importi':'Consenti di vedere gli importi'}</button><button class="btn sm danger" data-act="ut-attivo" data-id="${u.user_id}" data-v="${u.attivo?'0':'1'}">${u.attivo?'Disattiva':'Riattiva'}</button></div>`:''}</div>`).join('')}</div>`}
    <h4>Aggiungi un meccanico</h4>
    <form class="form" id="nuovoUtente"><div class="grid2"><label>Nome<input name="nome" required></label><label>Email<input name="email" type="email" required></label></div>
    <label>Password iniziale (almeno 10 caratteri)<input name="password" type="password" minlength="10" required autocomplete="new-password"></label>
    <label><input type="checkbox" name="econ" style="width:auto;display:inline;margin-right:8px">Può vedere importi e pagamenti</label>
    <button class="btn primary" type="submit">Crea accesso</button></form>`,
    mount(el){const f=el.querySelector('#nuovoUtente');f.addEventListener('submit',async ev=>{ev.preventDefault();const x=new FormData(f);
      try{await archivio.creaUtente({nome:x.get('nome'),email:x.get('email'),password:x.get('password'),ruolo:'meccanico',vede_economia:x.get('econ')==='on'});toast('Accesso creato');err='';carica()}catch(e){err=e.message;drawSheet()}})}});
  carica();
  ACT['ut-econ']=async el=>{try{await archivio.modificaUtente(el.dataset.id,{vede_economia:el.dataset.v==='1'});carica()}catch(e){toast(e.message)}};
  ACT['ut-attivo']=async el=>{try{await archivio.modificaUtente(el.dataset.id,{attivo:el.dataset.v==='1'});carica()}catch(e){toast(e.message)}};
}
function scarica(nome,testo,tipo){const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([testo],{type:tipo}));a.download=nome;document.body.append(a);a.click();setTimeout(()=>{URL.revokeObjectURL(a.href);a.remove()},1000)}
function csvLavori(){const q=v=>'"'+String(v??'').replace(/"/g,'""')+'"';
  const righe=[['Data','Targa','Veicolo','Cliente','Lavoro','Km','Stato','Importo','Pagato'].map(q).join(';')];
  for(const l of Object.values(S.lavori).sort((a,b)=>lavDate(b).localeCompare(lavDate(a)))){const v=vei(l.veicoloId),c=cli(l.clienteId);
    righe.push([lavDate(l),v?.targa,vLabel(v),c?.nome,l.descrizione,l.km,STATI[l.stato]?.[0],ECON?String(num(l.importo)).replace('.',','):'',ECON?(l.pagato?'Sì':'No'):''].map(q).join(';'))}
  return '﻿'+righe.join('\r\n')}
function sRiepilogo(cid){let mese=today().slice(0,7);
  openSheet({live:true,title:'Riepilogo mensile',html:()=>{const c=cli(cid);if(!c)return gone();
    const L=Object.values(S.lavori).filter(l=>l.clienteId===cid).map(l=>({...l,data_consegna:l.dataConsegna,data_ingresso:l.dataIngresso,importo_cent:Math.round(num(l.importo)*100),pagato_cent:l.pagato?Math.round(num(l.importo)*100):(l.pagato_cent||0)}));
    const r=riepilogoMese(L,mese);
    const righe=r.elenco.sort((a,b)=>lavDate(a).localeCompare(lavDate(b))).map(l=>({data:lavDate(l),targa:vei(l.veicoloId)?.targa||'',descrizione:l.descrizione||'',importo_cent:l.importo_cent,pagato:l.pagato_cent>=l.importo_cent&&l.importo_cent>0}));
    const testo=testoRiepilogo({nomeOfficina:S.cfg.nome||'Officina Iodice',cliente:c.nome,mese,righe,totale:r.totale,pagato:r.pagato,daIncassare:r.daIncassare});
    const nomeMese=parseYmd(mese+'-01').toLocaleDateString('it-IT',{month:'long',year:'numeric'});
    return `<div class="weeknav"><button data-act="rmese" data-v="-1" aria-label="Mese precedente">‹</button><div class="month">${nomeMese}</div><button data-act="rmese" data-v="1" aria-label="Mese successivo">›</button></div>
    <div class="dtitle">${esc(c.nome)}</div>
    <div class="mstats"><div><b>${r.lavori}</b><span>Lavori</span></div><div><b>${formatCents(r.totale)}</b><span>Totale</span></div><div><b>${formatCents(r.pagato)}</b><span>Pagato</span></div><div class="${r.daIncassare?'due':''}"><b>${formatCents(r.daIncassare)}</b><span>Da incassare</span></div></div>
    <div class="list" style="margin-top:12px">${righe.map(x=>`<div class="card"><div class="row1"><b>${fmtD(x.data)}</b>${plate(x.targa)}<b style="margin-left:auto">${formatCents(x.importo_cent)}</b></div><div class="sm" style="margin-top:4px;white-space:pre-wrap">${esc(x.descrizione)}</div>${x.pagato?'<span class="badge" style="--c:#16a34a">Pagato</span>':''}</div>`).join('')||empty('Nessun lavoro consegnato in questo mese.')}</div>
    <div class="cbtns" style="margin-top:14px">${c.telefono?`<a class="btn wa" href="${esc(waLink(c.telefono,testo))}" target="_blank" rel="noopener">Invia su WhatsApp</a>`:`<a class="btn wa" href="${esc('https://wa.me/?text='+encodeURIComponent(testo))}" target="_blank" rel="noopener">Condividi su WhatsApp</a>`}<button class="btn" data-act="copia-testo">Copia testo</button></div>
    <textarea id="rtesto" hidden>${esc(testo)}</textarea>`}});
  ACT.rmese=el=>{const d=parseYmd(mese+'-01');d.setMonth(d.getMonth()+Number(el.dataset.v));mese=ymd(d).slice(0,7);drawSheet()};
}

/* ---------- azioni ---------- */
const preFrom=el=>{const o={};if(el.dataset.cliente)o.clienteId=el.dataset.cliente;if(el.dataset.veicolo){o.veicoloId=el.dataset.veicolo;o._vtouched=true}return o};
const ACT={
  tab:el=>{tab=el.dataset.tab;drawNav();render();window.scrollTo(0,0);if(stack.length){stack.length=0;drawSheet()}},
  'goto-pronti':()=>{tab='lavori';fLav='pronto';drawNav();render()},
  flav:el=>{fLav=el.dataset.v;render()},
  fprev:el=>{fPrev=el.dataset.v;render()},
  day:el=>{selDay=el.dataset.d;render()},
  week:el=>{selDay=addDays(selDay,7*+el.dataset.w);render()},
  fab:()=>({lavori:()=>fLavoro(),agenda:()=>fApp(),preventivi:()=>fPrevForm(),commercianti:()=>fCliente(null,{tipo:'commerciante'})}[tab]||(()=>fCliente()))(),
  settings:()=>fSettings(),
  'close-sheet':()=>closeSheet(),
  'open-lavoro':el=>sLavoro(el.dataset.id),'open-app':el=>sApp(el.dataset.id),'open-prev':el=>sPrev(el.dataset.id),'open-cli':el=>sCliente(el.dataset.id),
  'new-lavoro':el=>fLavoro(null,preFrom(el)),
  'new-app':el=>fApp(null,preFrom(el)),
  'new-prev':el=>fPrevForm(null,preFrom(el)),
  'open-veicolo':el=>sVeicolo(el.dataset.id),
  'new-cli-targa':el=>fCliente(null,{nv_targa:el.dataset.t}),
  'new-cli':()=>fCliente(),
  'accetta':el=>fAccetta(el.dataset.cliente),
  'lavoro-targa':el=>fAccetta(el.dataset.cliente||null,null,{targa:el.dataset.t}),
  'riepilogo':el=>sRiepilogo(el.dataset.cliente),
  'copia-testo':async()=>{const t=$('#rtesto')?.value||'';try{await navigator.clipboard.writeText(t);toast('Testo copiato')}catch{toast('Copia non riuscita: seleziona il testo e copialo')}},
  'utenti':()=>sUtenti(),
  'esci':()=>{if(archivio.inAttesa&&!confirm2())return;closeSheet();archivio.esci()},
  'backup':async()=>{try{const b=await archivio.scaricaBackup();scarica(`officina-iodice-backup-${today()}.json`,JSON.stringify(b,null,2),'application/json');toast('Backup scaricato: conservalo in un posto sicuro')}catch(e){toast(e.message)}},
  'csv':()=>{scarica(`officina-iodice-lavori-${today()}.csv`,csvLavori(),'text/csv;charset=utf-8');toast('File per Excel scaricato')},
  'edit-rapido':el=>{const l=S.lavori[el.dataset.id];if(!l)return;if(l.stato!=='consegnato')sLavoro(l.id);else fAccetta(l.clienteId,l.id)},
  'multi-veicoli':el=>fVeicoliMulti(el.dataset.cliente),
  'lav-pag':el=>{const l=S.lavori[el.dataset.id];const v=el.dataset.v==='1';if(!l||!!l.pagato===v)return;put('lavori',{...l,pagato:v})},
  'segna-pagati':el=>{const np=nonPagati(el.dataset.cliente);archivio.segnaPagati(el.dataset.cliente);toast(np.length+' lavori segnati come pagati')},
  'new-veicolo':el=>fVeicolo(null,el.dataset.cliente),
  'edit-veicolo':el=>fVeicolo(el.dataset.id),
  'edit-lavoro':el=>fLavoro(el.dataset.id),'edit-app':el=>fApp(el.dataset.id),'edit-prev':el=>fPrevForm(el.dataset.id),'edit-cli':el=>fCliente(el.dataset.id),
  'lav-stato':el=>{const l=S.lavori[el.dataset.id];if(!l||l.stato===el.dataset.v)return;const o={...l,stato:el.dataset.v};if(o.stato==='consegnato')o.dataConsegna=o.dataConsegna||today();put('lavori',o)},
  'app-stato':el=>{const a=S.appuntamenti[el.dataset.id];if(!a||a.stato===el.dataset.v)return;put('appuntamenti',{...a,stato:el.dataset.v})},
  'prev-stato':el=>{const p=S.preventivi[el.dataset.id];if(!p||p.stato===el.dataset.v)return;put('preventivi',{...p,stato:el.dataset.v})},
  'lav-from-app':async el=>{const a=S.appuntamenti[el.dataset.id];if(!a)return;
    const lid=await put('lavori',{clienteId:a.clienteId||'',veicoloId:a.veicoloId||'',descrizione:a.motivo||'',stato:'accettato',dataIngresso:today(),note:a.note||''});
    await put('appuntamenti',{...a,stato:'arrivato',lavoroId:lid});closeSheet();sLavoro(lid)},
  'lav-from-prev':async el=>{const p=S.preventivi[el.dataset.id];if(!p)return;
    const desc=(p.righe||[]).map(r=>r.descr).filter(Boolean).join(', ');
    const lid=await put('lavori',{clienteId:p.clienteId||'',veicoloId:p.veicoloId||'',descrizione:desc,stato:'accettato',dataIngresso:today(),importo:String(Math.round(totali(p).tot*100)/100),preventivoId:p.id});
    await put('preventivi',{...p,stato:'accettato',lavoroId:lid});closeSheet();sLavoro(lid)},
  'dup-prev':el=>{const p=S.preventivi[el.dataset.id];if(!p)return;const c=clone(p);delete c.id;delete c.lavoroId;delete c.agg;c.numero=nextNum();c.data=today();c.stato='bozza';fPrevForm(null,c)},
  'copy-prev':async el=>{const p=S.preventivi[el.dataset.id];if(!p)return;const t=prevText(p);
    try{await navigator.clipboard.writeText(t);toast('Testo del preventivo copiato')}
    catch(e){openSheet({title:'Copia il testo',html:()=>`<p class="muted">Tieni premuto sul testo, seleziona tutto e copia.</p><textarea style="width:100%;height:60vh;padding:12px;border-radius:10px;border:1px solid #d5d9df;font-size:15px">${esc(t)}</textarea>`})}},
  del:el=>{
    if(!el.classList.contains('armed')){el.classList.add('armed');el.dataset.lbl=el.textContent;el.textContent='Tocca ancora per confermare';setTimeout(()=>{if(el.isConnected){el.classList.remove('armed');el.textContent=el.dataset.lbl}},3500);return}
    const col=el.dataset.col,id=el.dataset.id;
    // Il server nasconde anche i collegamenti (auto, lavori…) e consente il ripristino.
    del(col,id);closeSheet()}
};
document.addEventListener('click',e=>{const el=e.target.closest('[data-act]');if(!el)return;const f=ACT[el.dataset.act];if(f){e.preventDefault();f(el,e)}});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&stack.length)closeSheet()});

function confirm2(){toast('Ci sono modifiche non ancora inviate: attendi la connessione prima di uscire.',6000);return false}
init();

/* ---------- app installabile ---------- */
if('serviceWorker' in navigator&&location.protocol==='https:'){addEventListener('load',()=>navigator.serviceWorker.register('sw.js').catch(()=>{}))}
