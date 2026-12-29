// ---------- le scelte con le foto ----------
// Legge scelte/scelte.json e le foto dal repo privato degli appunti e rimanda ogni
// risposta come file a parte in scelte/risposte/. Li prepara e li raccoglie scelte-pc.py.
// Usa da app.js: getSettings, ghRequest, transcribeWithGroq, openSettings, setStatus, recording, muovi.
//
// Regole che tengono in piedi il giro:
// - una risposta si scrive prima sul telefono, poi parte: senza rete non si perde;
// - ogni risposta ha un nome suo, deciso una volta sola: mandata due volte resta una;
// - un vocale resta sul telefono finche' il testo (o l'audio) non e' in coda;
// - una domanda a schermo mentre parlava e' risposta solo quando il vocale e' arrivato; si puo' sempre riaprire;
// - il numero e' quello della pagina sul PC, anche quando le altre spariscono.
(()=>{
const K = { dati:'backstage_scelte_v1', coda:'backstage_scelte_coda_v1', date:'backstage_scelte_date_v1',
            bozze:'backstage_scelte_bozze_v1', voci:'backstage_scelte_voci_v1',
            avvisi:'backstage_scelte_avvisi_v1' };
const FOTO_CACHE = 'backstage-foto'; // lo stesso nome e' in sw.js, che non deve svuotarla

const leggi = (k, vuoto)=>{ try{ return JSON.parse(localStorage.getItem(k)) || vuoto; }catch(e){ return vuoto; } };
const scrivi = (k, v)=> localStorage.setItem(k, JSON.stringify(v));

const card = document.getElementById('scelteCard');
const casa = document.getElementById('scelte');

let dati = leggi(K.dati, null);     // l'ultimo scelte.json visto
let bozze = leggi(K.bozze, {});     // id -> { o: indice o null, nota }
let date = leggi(K.date, {});       // id -> { nome, o, nota } risposte gia' in coda o mandate
let voci = leggi(K.voci, {});       // id -> [{ nome, ora, testo, arrivato, riaperta }] i vocali registrati con quella domanda a schermo
for(const id in voci) if(!Array.isArray(voci[id])) voci[id] = [{ ...voci[id], vecchio:true }]; // fino alla v12 era uno solo
let mazzo = [], pos = 0, aperta = false;
let guaio = null;                   // { testo, chiavi } l'ultimo problema da far vedere
let ultima = '';                    // conferma dell'ultima cosa mandata
let sospesi = [];                   // vocali ancora solo sul telefono
let viste = new Set();              // domande passate a schermo da quando e' aperta

function el(tag, classe, testo){
  const e = document.createElement(tag);
  if(classe) e.className = classe;
  if(testo != null) e.textContent = testo;
  if(tag === 'button') e.type = 'button';
  return e;
}
function tasto(classe, testo, fai, nome){
  const b = el('button', classe, testo);
  b.addEventListener('click', fai);
  if(nome) b.setAttribute('aria-label', nome);
  return b;
}
const due = n => String(n).padStart(2, '0');
function oraLocale(d = new Date()){
  const f = -d.getTimezoneOffset(), s = f < 0 ? '-' : '+', a = Math.abs(f);
  return `${d.getFullYear()}-${due(d.getMonth()+1)}-${due(d.getDate())}T${due(d.getHours())}:${due(d.getMinutes())}:${due(d.getSeconds())}${s}${due(Math.floor(a/60))}:${due(a%60)}`;
}
function nomeNuovo(cosa){
  const caso = Array.from(crypto.getRandomValues(new Uint8Array(3)), b => b.toString(16).padStart(2,'0')).join('');
  return `${oraLocale().slice(0,19).replace(/:/g,'-')}_${cosa.replace(/[^a-z0-9-]+/gi,'-')}_${caso}`;
}
const pronto = ()=>{ const s = getSettings(); return !!(s.ghToken && s.ghRepo); };
function apriChiavi(){
  openSettings('chiavi');
}

// ---------- domande ----------
async function aggiorna(){
  if(!pronto()){ disegnaCard(); return; }
  try{
    const res = await ghRequest('scelte/scelte.json',
      { method:'GET', cache:'no-store', headers:{ 'Accept':'application/vnd.github.raw' } }, getSettings());
    if(!res.ok) throw erroreGitHub(res.status, true);
    dati = await res.json();
    scrivi(K.dati, dati);
    accogli();
    if(guaio && guaio.da === 'lettura') guaio = null;
  }catch(e){
    guaio = { ...spiega(e), da:'lettura' };
  }
  disegnaCard();
  if(aperta) disegnaTesta();
}
// Domande arrivate mentre sta rispondendo: vanno in fondo. Quella a schermo, i numeri e lo scorrimento non si toccano.
function accogli(){
  if(!aperta) return;
  const nuove = daFare().filter(d => !mazzo.some(x => x.id === d.id));
  if(!nuove.length) return;
  const allaFine = pos === mazzo.length;
  mazzo.push(...nuove);
  if(!trascrivo) ultima = nuove.length === 1 ? 'Una domanda nuova' : `${nuove.length} domande nuove`;
  if(allaFine){
    const giu = el_.corpo.scrollTop;
    pos = mazzo.length;
    disegnaDomanda();
    el_.corpo.scrollTop = giu;
  }
  faiScorta();
}
// Risposta a voce: almeno un vocale arrivato e non riaperta dopo. Uno ancora sul telefono non basta.
const detta = d => !date[d.id] && (voci[d.id] || []).some(v => v.arrivato && !v.riaperta);
const inViaggio = d => !date[d.id] && !detta(d) && (voci[d.id] || []).some(v => !v.arrivato);
const aperte = lista => lista.filter(d => !date[d.id] && !detta(d));
const daFare = ()=> dati ? aperte(dati.domande) : [];
const dette = ()=> dati ? dati.domande.filter(detta) : [];

function erroreGitHub(stato, lettura){
  const e = new Error('GitHub ' + stato);
  e.stato = stato; e.lettura = lettura;
  return e;
}
function spiega(e){
  if(e.stato === 401) return { testo:'Il token GitHub è scaduto.', chiavi:true };
  if(e.stato === 404 && e.lettura) return { testo:'Non trovo le scelte. Controlla token e repo.', chiavi:true };
  if(e.stato === 403 || e.stato === 404) return { testo:'Il token GitHub non può scrivere.', chiavi:true };
  if(e.stato) return { testo:`GitHub non risponde (${e.stato}). Riprovo da solo.` };
  return { testo:'Manca la rete. Riprovo da solo.', rete:true };
}

// ---------- foto e suoni ----------
const caricate = new Map();
function media(f){
  if(!caricate.has(f)){
    const p = prendi(f);
    caricate.set(f, p);
    p.catch(()=> caricate.delete(f)); // cosi' si puo' riprovare
  }
  return caricate.get(f);
}
async function prendi(f){
  const tipo = { webp:'image/webp', mp3:'audio/mpeg', mp4:'video/mp4' }[f.split('.').pop()] || '';
  const chiave = location.origin + '/__scelte/' + f;
  let cassetto = null;
  try{ cassetto = await caches.open(FOTO_CACHE); }catch(e){ /* senza cache si va in rete ogni volta */ }
  const gia = cassetto && await cassetto.match(chiave);
  if(gia) return URL.createObjectURL(await gia.blob());
  const res = await ghRequest('scelte/' + f, { method:'GET', headers:{ 'Accept':'application/vnd.github.raw' } }, getSettings());
  if(!res.ok) throw erroreGitHub(res.status, true);
  const blob = new Blob([await res.arrayBuffer()], { type: tipo });
  if(cassetto) cassetto.put(chiave, new Response(blob, { headers:{ 'Content-Type': tipo } })).catch(()=>{});
  return URL.createObjectURL(blob);
}
let scorta = false;
async function faiScorta(){ // una alla volta, cosi' la foto davanti agli occhi arriva prima
  if(scorta) return;
  scorta = true;
  try{
    for(const d of mazzo.slice(pos).concat(mazzo.slice(0, pos)))
      for(const f of d.foto.map(x => x.f).concat(d.suoni.flatMap(s => s.f))) await media(f);
    for(const d of mazzo) for(const x of d.foto) if(x.video) await media(x.video); // pesano: per ultimi
  }catch(e){ /* la foto che manca lo dice da sola quando serve */ }
  scorta = false;
}

function quadro(d, i){
  const m = d.foto[i];
  const q = el('div', 'sc-quadro');
  q.style.aspectRatio = `${m.w} / ${m.h}`;
  const prova = ()=>{
    const chiesta = performance.now();
    q.textContent = '';
    q.classList.remove('manca');
    media(m.f).then(url=>{
      const im = el('img');
      im.alt = m.c || d.titolo;
      im.draggable = false;
      im.onload = ()=>{ if(performance.now() - chiesta > 150) muovi(im, [{ opacity:0 }, { opacity:1 }], 150); }; // solo se si e' fatta aspettare
      im.src = url;
      q.replaceChildren(im);
      if(m.video) filmato(q, m, im, url);
    }).catch(()=>{
      q.classList.add('manca');
      q.replaceChildren(tasto('sc-riprova', 'Foto non caricata. Tocca per riprovare.', e=>{ e.stopPropagation(); prova(); }));
    });
  };
  prova();
  q.addEventListener('click', ()=>{ if(q.querySelector('img')) apriLente(d, i, q); });
  return q;
}
// La foto ferma si vede subito; il filmato prende il suo posto solo quando c'e'. Se non arriva o non parte, torna la foto.
function filmato(q, m, im, url){
  const no = ()=> q.replaceChildren(im, tasto('sc-nofilm', 'Filmato non caricato. Riprova.', e=>{ e.stopPropagation(); q.replaceChildren(im); filmato(q, m, im, url); }));
  media(m.video).then(u=>{
    const v = el('video');
    v.controls = true; v.playsInline = true; v.preload = 'metadata'; v.poster = url;
    v.setAttribute('aria-label', nomeFoto(m) || 'Filmato');
    v.onerror = no;
    v.src = u;
    q.replaceChildren(v);
  }).catch(no);
}
const nomeFoto = m => m.c || (m.v ? m.v : '');

// ---------- schermata ----------
card.addEventListener('click', ()=>{
  if(!pronto() || (guaio && guaio.chiavi)){ apriChiavi(); return; }
  if(typeof recording !== 'undefined' && recording){ setStatus('Prima finisci di registrare.'); return; }
  if(daFare().length || dette().length) apri();
  else aggiorna();
});

// Da una notifica si arriva dritti alle scelte
function entra(){
  if(aperta || !pronto() || !daFare().length || (typeof recording !== 'undefined' && recording)) return;
  apri();
}

function disegnaCard(){
  card.classList.remove('hidden');
  card.textContent = '';
  card.classList.remove('piena');
  const testi = el('span', 'sc-card-testi');
  const riga = (a, b)=>{ testi.append(el('b', '', a)); if(b) testi.append(el('span', '', b)); };
  const n = daFare().length;
  if(!pronto()) riga('Le scelte con le foto', 'Serve il token GitHub. Tocca per metterlo.');
  else if(guaio && guaio.chiavi) riga(guaio.testo, 'Tocca per aprire le impostazioni.');
  else if(n){
    const prima = daFare().find(d => !inViaggio(d)) || daFare()[0];
    const progetti = [...new Set(daFare().map(d => d.progetto))].join(', ');
    if(prima.foto.length){
      const im = el('img');
      im.alt = '';
      media(prima.foto[0].f).then(u => im.src = u).catch(()=> im.remove());
      card.append(im);
    }
    card.classList.add('piena');
    riga(n === 1 ? 'Una scelta da fare' : `${n} scelte da fare`, progetti);
  }
  else if(dette().length) riga('Hai risposto a tutto', 'Tocca per rivedere quello che hai detto.');
  else if(!dati) riga(guaio ? guaio.testo : 'Cerco le scelte…');
  else riga('Per ora niente da scegliere', dati.arriva.length ? 'Sto preparando: ' + dati.arriva.join(', ') + '.' : '');
  const fermi = leggi(K.coda, []).length + sospesi.length;
  if(fermi) testi.append(el('span', 'sc-fermi', fermi === 1 ? 'Una risposta aspetta di partire.' : `${fermi} risposte aspettano di partire.`));
  card.append(testi);
}

function apri(){
  mazzo = dati.domande.filter(d => !date[d.id]);
  const primo = mazzo.findIndex(d => !detta(d) && !inViaggio(d)), poi = mazzo.findIndex(d => !detta(d));
  pos = primo >= 0 ? primo : poi >= 0 ? poi : mazzo.length; // tutte dette: si apre sul riepilogo
  aperta = true;
  ultima = '';
  viste = new Set();
  casa.classList.remove('hidden');
  document.documentElement.classList.add('sc-ferma');
  disegna();
  muovi(casa, [{ opacity:0, transform:'translateY(12px)' }, { opacity:1, transform:'none' }], 220);
  faiScorta();
  spedisci();
}
function chiudi(){
  if(reg) fermaVoce();
  aperta = false;
  const via = ()=>{ if(aperta) return; casa.classList.add('hidden'); casa.textContent = ''; };
  const a = muovi(casa, [{ opacity:1, transform:'none' }, { opacity:0, transform:'translateY(12px)' }], 150);
  if(a){ casa.style.pointerEvents = 'none'; a.onfinish = via; }
  else via();
  document.documentElement.classList.remove('sc-ferma');
  disegnaCard();
  aggiorna();
}

const el_ = {}; // i pezzi vivi della schermata
function disegna(){
  casa.className = 'sc';
  casa.style.pointerEvents = '';
  casa.textContent = '';
  const testa = el('header', 'sc-testa');
  el_.stato = el('p', 'sc-stato');
  el_.stato.setAttribute('aria-live', 'polite');
  const chiudo = tasto('sc-tondo', '', chiudi, 'Chiudi le scelte');
  chiudo.append(icona('M6 6l12 12M18 6L6 18'));
  el_.indietro = tasto('sc-tondo', '', ()=> vai(pos - 1), 'Domanda di prima');
  el_.indietro.append(icona('M15 5l-7 7 7 7'));
  testa.append(chiudo, el_.indietro, el_.stato);
  el_.barra = el('div', 'sc-barra');
  el_.avviso = el('div', 'sc-avviso');
  el_.corpo = el('main', 'sc-corpo');
  el_.piede = el('footer', 'sc-piede');
  casa.append(testa, el_.barra, el_.avviso, el_.corpo, el_.piede);
  disegnaDomanda();
}

function disegnaTesta(){
  const n = aperte(mazzo).length;
  const inCoda = leggi(K.coda, []).length;
  const detto = reg ? 'Ti ascolto' : inCoda && guaio ? `${inCoda} in attesa`
    : ultima || (n === 0 ? 'Hai finito' : n === 1 ? 'Ne manca una' : `Ne mancano ${n}`);
  if(el_.stato.textContent !== detto){
    if(el_.stato.textContent) muovi(el_.stato, [{ opacity:0, transform:'translateY(4px)' }, { opacity:1, transform:'none' }], 150);
    el_.stato.textContent = detto;
  }
  while(el_.barra.children.length < mazzo.length) el_.barra.append(el('i')); // restano gli stessi, cosi' il colore passa
  mazzo.forEach((d, i)=> el_.barra.children[i].className = (date[d.id] ? 'data ' : detta(d) ? 'voce ' : inViaggio(d) ? 'viaggio ' : '') + (i === pos ? 'ora' : ''));

  el_.avviso.textContent = '';
  const v = sospesi.find(x => x.errore);
  if(v){
    el_.avviso.append(el('p', '', v.errore));
    const f = el('div', 'sc-fila');
    if(v.chiavi) f.append(tasto('', 'Apri le impostazioni', apriChiavi));
    f.append(tasto('', 'Riprova', ()=> lavoraVocali(true)), tasto('', "Manda l'audio", ()=> mandaAudio(v)),
             tasto('', 'Buttalo', ()=> buttaVocale(v)));
    el_.avviso.append(f);
  }else if(guaio && (inCoda || guaio.chiavi)){
    el_.avviso.append(guaio.chiavi ? tasto('sc-riga', guaio.testo + ' Apri le impostazioni.', apriChiavi)
                                   : el('p', '', guaio.testo + ' Le risposte sono salvate qui.'));
  }
}

function disegnaDomanda(verso){
  const c = el_.corpo;
  c.textContent = '';
  c.scrollTop = 0;
  const d = mazzo[pos];
  casa.classList.toggle('finita', !d);
  if(!d) disegnaFine(c);
  else{ viste.add(d.id); disegnaFoto(c, d); }
  disegnaPiede();
  disegnaTesta();
  misuraFoto();
  if(!verso) return;
  // il contenuto arriva dal lato in cui si va; le risposte non si spostano, sono sotto il pollice
  muovi(c, [{ opacity:0, transform:`translateX(${verso * 21}px)` }, { opacity:1, transform:'none' }], 200);
  const r = el_.piede.querySelector('.sc-risposte');
  if(r) muovi(r, [{ opacity:0 }, { opacity:1 }], 150);
}
// La foto sta tutta sopra le risposte, qualunque sia il telefono
function misuraFoto(){
  const g = casa.querySelector('.sc-galleria');
  if(!g) return;
  let resto = 21;
  for(const e of el_.corpo.children) if(e !== g) resto += e.matches('.sc-domanda') ? Math.min(e.offsetHeight, 48) : e.offsetHeight; // due righe di testo si devono vedere
  g.style.maxHeight = Math.max(180, el_.corpo.clientHeight - resto) + 'px';
}
addEventListener('resize', misuraFoto);

function titolo(d){
  const h = el('h1');
  h.append(el('span', 'sc-n', d.n), document.createTextNode(d.titolo));
  return h;
}
function parole(d){
  const f = document.createDocumentFragment();
  if(d.testo) f.append(el('p', 'sc-testo', d.testo));
  if(d.lista.length){ const l = el('ol', 'sc-lista'); d.lista.forEach(x => l.append(el('li', '', x))); f.append(l); }
  const v = el('div', 'sc-tuo');
  scriviTuo(v, d);
  f.append(v);
  return f;
}
// Tutti i vocali di questa domanda, dal primo all'ultimo, e a che punto sono
function scriviTuo(w, d){
  w.textContent = '';
  const miei = voci[d.id] || [];
  if(detta(d)) w.append(el('p', 'sc-arrivato', 'Risposto a voce, arrivato'));
  miei.forEach(v => w.append(el('p', '', (v.testo ? `Alle ${v.ora} hai detto: «${v.testo}»` : `C'è un tuo vocale delle ${v.ora}.`)
    + (v.arrivato ? '' : ' Non è ancora partito.'))));
  if(detta(d)) w.append(tasto('sc-riapri', 'Non ho finito, riaprila', ()=>{
    miei.forEach(v =>{ if(v.arrivato) v.riaperta = true; });
    scrivi(K.voci, voci);
    ultima = '';
    aggiornaTuo();
  }));
}
// Un vocale e' cambiato di stato: si riscrive solo quello, senza toccare scorrimento e tastiera
function aggiornaTuo(){
  if(!aperta) return;
  const d = mazzo[pos], w = casa.querySelector('.sc-tuo');
  if(d && w) scriviTuo(w, d);
  else if(!d){ const giu = el_.corpo.scrollTop; el_.corpo.textContent = ''; disegnaFine(el_.corpo); el_.corpo.scrollTop = giu; }
  disegnaTesta();
}
function mostraTuo(nome){
  const p = aperta && casa.querySelector('.sc-tuo'), d = mazzo[pos];
  if(p && d && (voci[d.id] || []).some(x => x.nome === nome)) p.scrollIntoView({ block:'nearest' });
}
const segnaVoce = (nome, pezzo)=>{
  Object.values(voci).forEach(l => l.forEach(v =>{ if(v.nome === nome) Object.assign(v, pezzo); }));
  scrivi(K.voci, voci);
};
function suoni(d){
  const w = el('div', 'sc-suoni');
  d.suoni.forEach(s=>{
    const r = el('div', 'sc-suono');
    r.append(el('b', '', s.nome));
    s.f.forEach(f=>{
      const a = el('audio');
      a.controls = true;
      a.addEventListener('play', ()=> casa.querySelectorAll('audio').forEach(x => x !== a && x.pause()));
      r.append(a);
      media(f).then(u => a.src = u).catch(()=> a.replaceWith(el('p', 'sc-tuo', 'Suono non caricato.')));
    });
    w.append(r);
  });
  return w;
}

const scelta = d => bozze[d.id] || (date[d.id] ? { o:date[d.id].o, nota:date[d.id].nota } : { o:null, nota:'' });
function cambia(d, pezzo){
  bozze[d.id] = { ...scelta(d), ...pezzo };
  scrivi(K.bozze, bozze);
  casa.querySelectorAll('.sc-o').forEach(b => b.setAttribute('aria-pressed', +b.dataset.i === bozze[d.id].o));
  aggiornaAvanti();
}
function daMandare(d){
  const s = scelta(d), p = date[d.id];
  if(p) return s.o !== p.o || s.nota.trim() !== p.nota;
  return s.o !== null || s.nota.trim() !== '';
}
function opzione(d, i){
  const o = d.opzioni[i];
  const b = tasto('sc-o', '', ()=> cambia(d, { o: scelta(d).o === i ? null : i }));
  b.dataset.i = i;
  b.setAttribute('aria-pressed', scelta(d).o === i);
  b.append(el('b', '', o.t));
  if(o.si || o.s){
    const s = el('small');
    if(o.si) s.append(el('span', 'sc-si', 'Consigliata' + (o.s ? '. ' : '')));
    s.append(o.s);
    b.append(s);
  }
  return b;
}
function nota(d){
  const t = el('textarea', 'sc-nota');
  t.rows = 2;
  t.placeholder = 'Due parole, se vuoi';
  t.setAttribute('aria-label', 'Aggiungi due parole');
  t.value = scelta(d).nota;
  t.addEventListener('input', ()=>{ cambia(d, { nota: t.value }); });
  return t;
}

// Risposte corte a due a due; una rimasta sola o con una spiegazione lunga prende la riga.
function risposte(d){
  const r = el('div', 'sc-risposte coppie');
  const corta = o => o && o.t.length <= 32 && o.s.length <= 34;
  for(let i = 0; i < d.opzioni.length; i++){
    const b = opzione(d, i);
    r.append(b);
    if(corta(d.opzioni[i]) && corta(d.opzioni[i+1])) r.append(opzione(d, ++i));
    else b.classList.add('larga');
  }
  return r;
}

// Una foto alla volta. Foto e testo sopra, risposte sempre ferme sotto il pollice
function disegnaFoto(c, d){
  const alto = el('div', 'sc-alto');
  alto.append(titolo(d));
  c.append(alto);
  if(d.foto.length){
    const g = el('div', 'sc-galleria'), nome = el('p', 'sc-nome'), fila = el('div', 'sc-provini');
    d.foto.forEach((m, i)=>{
      const f = el('div', 'sc-posto');
      f.append(quadro(d, i));
      g.append(f);
      if(d.foto.length > 1){
        const b = tasto('', '', ()=> g.scrollTo({ left: i * g.clientWidth }), nomeFoto(m) || `Foto ${i+1}`);
        const im = el('img'); im.alt = '';
        media(m.f).then(u => im.src = u).catch(()=>{});
        b.append(im);
        fila.append(b);
      }
    });
    // l'altezza e' quella della foto piu' alta di questa domanda: scorrendo non balla niente
    g.style.setProperty('--alta', Math.max(...d.foto.map(m => m.h / m.w)));
    const segna = ()=>{
      const i = Math.max(0, Math.min(d.foto.length - 1, Math.round(g.scrollLeft / (g.clientWidth || 1))));
      nome.textContent = nomeFoto(d.foto[i]);
      [...fila.children].forEach((b, j)=> b.classList.toggle('ora', j === i));
    };
    g.addEventListener('scroll', segna, { passive:true });
    c.append(g);
    if(d.foto.some(nomeFoto)) c.append(nome);
    if(d.foto.length > 1) c.append(fila);
    segna();
  }
  const t = el('div', 'sc-domanda');
  t.append(parole(d));
  if(d.suoni.length) t.append(suoni(d));
  if(scelta(d).nota) t.append(nota(d));
  c.append(t);
}

function disegnaPiede(){
  const p = el_.piede, d = mazzo[pos];
  p.textContent = '';
  el_.indietro.disabled = pos === 0;
  const avanti = d ? tasto('sc-avanti', '', ()=>{
      if(Date.now() - arrivo < 350) return; // il secondo colpo di un doppio tocco salterebbe una domanda
      if(daMandare(d)) manda_(d);
      else if(!trascrivo) ultima = ''; // la conferma si e' vista: torna quante ne mancano
      let i = pos + 1;
      while(mazzo[i] && detta(mazzo[i])) i++; // quelle gia' dette a voce non si ripropongono
      vai(i);
    })
                   : tasto('sc-avanti', 'Chiudi', chiudi);
  const fila = el('div', 'sc-fila-piede');
  fila.append(voce());
  if(d){
    p.append(risposte(d));
    const penna = tasto('sc-penna', '', ()=>{
      let n = el_.corpo.querySelector('.sc-nota');
      if(!n){ n = nota(d); el_.corpo.lastElementChild.append(n); }
      n.focus();
      n.scrollIntoView({ block:'nearest' });
    }, 'Scrivi due parole');
    penna.append(icona('M4 20l1-4L16 5l3 3L8 19l-4 1zM14 7l3 3'));
    fila.append(penna);
  }
  fila.append(avanti);
  p.append(fila);
  aggiornaAvanti();
}
function aggiornaAvanti(){
  const d = mazzo[pos], b = casa.querySelector('.sc-avanti');
  if(!d || !b) return;
  const manda = daMandare(d);
  b.classList.toggle('pieno', manda);
  b.textContent = manda ? (date[d.id] ? 'Cambia' : 'Manda') : 'Avanti';
}
function icona(tratto){
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', tratto);
  s.append(p);
  return s;
}
let arrivo = 0;
function vai(i){
  arrivo = Date.now();
  const prima = pos;
  pos = Math.max(0, Math.min(mazzo.length, i));
  segnaSchermo();
  disegnaDomanda(Math.sign(pos - prima));
}

function disegnaFine(c){
  const t = el('div', 'sc-domanda');
  const partono = aperte(mazzo).filter(inViaggio), saltate = aperte(mazzo).filter(d => !inViaggio(d)), gia = mazzo.filter(detta);
  const mai = saltate.filter(d => !viste.has(d.id)).length; // arrivate adesso
  t.append(el('h1', '', !saltate.length ? (partono.length ? 'Il vocale non è ancora partito' : 'Hai finito')
    : !mai ? 'Queste le hai saltate' : mai < saltate.length ? 'Queste sono ancora aperte'
    : mai === 1 ? 'È arrivata una domanda nuova' : `Sono arrivate ${mai} domande nuove`));
  t.append(el('p', 'sc-testo', saltate.length ? 'Se vuoi, tocca e rispondi adesso.'
    : partono.length ? 'È salvato qui. Finché non parte, queste restano aperte.' : 'Le tue risposte arrivano alle chat, che le mettono al lavoro.'));
  const elenco = lista =>{
    const r = el('div', 'sc-risposte');
    lista.forEach(d=>{
      const b = tasto('sc-o', '', ()=> vai(mazzo.indexOf(d)));
      b.append(el('b', '', `${d.n}. ${d.titolo}`));
      r.append(b);
    });
    t.append(r);
  };
  elenco(saltate);
  if(partono.length){ if(saltate.length) t.append(el('p', 'sc-gruppo', 'Con un vocale non ancora partito')); elenco(partono); }
  if(gia.length){ t.append(el('p', 'sc-gruppo', 'Risposte a voce, arrivate. Tocca per aggiungere qualcosa.')); elenco(gia); }
  c.append(t);
}

// ---------- mandare ----------
function manda_(d){
  const s = scelta(d), prima = date[d.id], testo = s.nota.trim();
  const nome = nomeNuovo(d.id);
  const corpo = { v:1, tipo:'scelta', id:d.id, n:d.n, progetto:d.progetto, titolo:d.titolo,
                  scelta: s.o === null ? null : d.opzioni[s.o].t, nota:testo, ora:oraLocale(), giro:dati.giro };
  if(prima) corpo.cambia = prima.nome;
  inCoda(nome, corpo, `Scelta ${d.n}: ${d.id}`);
  date[d.id] = { nome, o:s.o, nota:testo };
  scrivi(K.date, date);
  delete bozze[d.id];
  scrivi(K.bozze, bozze);
  ultima = prima ? `La ${d.n} è cambiata` : `La ${d.n} è salvata`;
  spedisci(`La ${d.n} è arrivata`);
}
function inCoda(nome, corpo, messaggio){
  const coda = leggi(K.coda, []);
  coda.push({ nome, corpo, messaggio });
  scrivi(K.coda, coda);
}
const b64 = testo => btoa(String.fromCharCode(...new TextEncoder().encode(testo)));
async function metti(via, contenuto, messaggio){
  for(let giro = 0; ; giro++){
    const res = await ghRequest(via, { method:'PUT', headers:{ 'Content-Type':'application/json' },
      body: JSON.stringify({ message: messaggio, content: contenuto }) }, getSettings());
    if(res.ok) return;
    // 422: il file c'e' gia', cioe' era arrivato e si era persa solo la conferma
    if(res.status === 422 && (await ghRequest(via, { method:'GET', cache:'no-store' }, getSettings())).ok) return;
    if(res.status !== 409 || giro === 3) throw erroreGitHub(res.status);
    await new Promise(r => setTimeout(r, 400 * (giro + 1)));
  }
}
let spedizione = null;
function spedisci(conferma){
  if(spedizione){ spedizione = spedizione.then(()=> lavoraCoda(conferma)); return spedizione; }
  const p = lavoraCoda(conferma).finally(()=>{ if(spedizione === p) spedizione = null; });
  return spedizione = p;
}
async function lavoraCoda(conferma){
  if(!pronto()) return;
  let partite = 0;
  for(;;){
    const primo = leggi(K.coda, [])[0];
    if(!primo) break;
    try{
      await metti(`scelte/risposte/${primo.nome}.json`, b64(JSON.stringify(primo.corpo, null, 1)), primo.messaggio);
      if(primo.corpo.tipo === 'vocale') segnaVoce(primo.nome, { arrivato:true });
      scrivi(K.coda, leggi(K.coda, []).filter(x => x.nome !== primo.nome));
      partite++;
      guaio = null;
    }catch(e){
      guaio = { ...spiega(e), da:'invio' };
      break;
    }
  }
  if(partite && !guaio) ultima = conferma || (partite === 1 ? 'Risposta arrivata' : `${partite} risposte arrivate`);
  if(aperta){ if(partite) aggiornaTuo(); else disegnaTesta(); } else disegnaCard();
}

// ---------- voce ----------
// Un vocale puo' parlare di piu' domande: non si prova a capire quali. Parte intero, con le
// domande aperte e i secondi in cui ognuna era a schermo; lo smista chi lo riceve.
let reg = null, accendo = false;
function voce(){
  const b = tasto('sc-voce', '', ()=> reg ? fermaVoce() : iniziaVoce());
  b.append(el('i'), el('b', '', 'Rispondi a voce'));
  aggiornaVoce(b);
  return b;
}
function aggiornaVoce(b = casa.querySelector('.sc-voce')){
  if(!b) return;
  b.classList.toggle('accesa', !!reg);
  const s = reg ? Math.floor((Date.now() - reg.t0) / 1000) : 0;
  b.querySelector('b').textContent = reg ? `Ferma  ${Math.floor(s/60)}:${due(s%60)}` : accendo ? 'Accendo…' : 'Rispondi a voce';
}
function segnaSchermo(){
  const d = mazzo[pos];
  if(!reg || !d) return;
  reg.schermo.push({ ms: Date.now() - reg.t0, n:d.n, id:d.id });
}
// Le domande di cui il vocale parla, per quanto se ne sa: quelle rimaste a schermo almeno due secondi.
// Una vista di passaggio resta aperta: meglio richiederla che darla per risposta.
const ABBASTANZA = 2000;
function trattate(schermo, durata){
  const quanto = {};
  schermo.forEach((x, i)=> quanto[x.id] = (quanto[x.id] || 0) + (i + 1 < schermo.length ? schermo[i+1].ms : durata) - x.ms);
  const lunga = Math.max(...Object.values(quanto));
  return Object.keys(quanto).filter(id => quanto[id] >= ABBASTANZA || quanto[id] === lunga);
}
async function iniziaVoce(){
  if(accendo) return;
  if(!getSettings().groqKey){ guaio = { testo:'Serve la chiave Groq per i vocali.', chiavi:true }; disegnaTesta(); apriChiavi(); return; }
  accendo = true;
  aggiornaVoce();
  let stream;
  try{ stream = await navigator.mediaDevices.getUserMedia({ audio:true }); }
  catch(e){ guaio = null; ultima = 'Il microfono non si apre'; disegnaTesta(); return; }
  finally{ accendo = false; aggiornaVoce(); }
  if(!aperta){ stream.getTracks().forEach(t => t.stop()); return; }
  casa.querySelectorAll('audio,video').forEach(a => a.pause());
  const tipo = MediaRecorder.isTypeSupported('audio/webm') ? { mimeType:'audio/webm' } : undefined;
  const mr = new MediaRecorder(stream, tipo);
  const io = reg = { mr, stream, pezzi:[], t0:Date.now(), schermo:[] };
  mr.ondataavailable = e => { if(e.data.size) io.pezzi.push(e.data); };
  mr.onstop = ()=> finitaVoce(io);
  stream.getTracks().forEach(t => t.onended = ()=>{ if(reg === io) fermaVoce(); }); // telefonata, Siri
  mr.start(1000);
  segnaSchermo();
  io.orologio = setInterval(()=> aggiornaVoce(), 500);
  aggiornaVoce();
  disegnaTesta();
}
function fermaVoce(){
  const io = reg;
  reg = null;
  clearInterval(io.orologio);
  if(io.mr.state !== 'inactive') io.mr.stop();
  io.stream.getTracks().forEach(t => t.stop());
  aggiornaVoce();
}
async function finitaVoce(io){
  if(reg === io){ reg = null; clearInterval(io.orologio); aggiornaVoce(); }
  const blob = new Blob(io.pezzi, { type: io.mr.mimeType || 'audio/webm' });
  if(blob.size < 1000){ ultima = 'Vocale troppo corto, riprova'; if(aperta) disegnaTesta(); return; }
  const adesso = new Date(), risposte = trattate(io.schermo, adesso - io.t0);
  const visti = [...new Set(io.schermo.map(x => x.id))];
  const v = { nome: nomeNuovo('vocale'), blob, meta:{ v:1, tipo:'vocale', ora:oraLocale(adesso), giro:dati.giro,
    durata_s: Math.round((adesso - io.t0) / 1000), a_schermo: io.schermo.map(x => ({ s:Math.round(x.ms / 1000), n:x.n, id:x.id })), segnate: risposte,
    toccate: visti.map(id => mazzo.find(d => d.id === id)).filter(d => d && scelta(d).o !== null)
      .map(d => ({ n:d.n, id:d.id, opzione:d.opzioni[scelta(d).o].t, mandata: !!date[d.id] && !daMandare(d) })),
    aperte: mazzo.filter(d => !date[d.id]).map(d => ({ n:d.n, id:d.id, titolo:d.titolo, opzioni:d.opzioni.map(o => o.t) })) } };
  const salvato = await cassa('readwrite', s => s.put(v)).then(()=> true, ()=> false);
  if(!salvato) v.soloInMemoria = true;
  sospesi.push(v);
  risposte.forEach(id => (voci[id] = voci[id] || []).push({ nome:v.nome, ora:`${due(adesso.getHours())}:${due(adesso.getMinutes())}` }));
  scrivi(K.voci, voci);
  ultima = 'Trascrivo il vocale…';
  aggiornaTuo();
  lavoraVocali();
}

// i vocali non ancora trascritti stanno in IndexedDB: localStorage non tiene l'audio
function cassa(modo, fai){
  return new Promise((si, no)=>{
    const r = indexedDB.open('backstage', 1);
    r.onupgradeneeded = ()=> r.result.createObjectStore('vocali', { keyPath:'nome' });
    r.onerror = ()=> no(r.error);
    r.onsuccess = ()=>{
      const t = r.result.transaction('vocali', modo), q = fai(t.objectStore('vocali'));
      t.oncomplete = ()=>{ r.result.close(); si(q.result); };
      t.onerror = t.onabort = ()=>{ r.result.close(); no(t.error); };
    };
  });
}
function togliVocale(v){
  sospesi = sospesi.filter(x => x !== v);
  return cassa('readwrite', s => s.delete(v.nome)).catch(()=>{});
}
let trascrivo = false;
async function lavoraVocali(tutti){
  if(trascrivo) return;
  trascrivo = true;
  const provati = new Set();
  for(let v; v = sospesi.find(x => !provati.has(x)); ){ // si riguarda ogni volta: ne puo' arrivare uno mentre si trascrive
    provati.add(v);
    if(v.errore && !v.rete && !tutti) continue; // dopo un no di Groq si riprova solo col tasto
    try{
      const testo = await transcribeWithGroq(v.blob);
      if(!testo) throw new Error('vuoto');
      inCoda(v.nome, { ...v.meta, testo }, 'Scelte: un vocale');
      await togliVocale(v);
      segnaVoce(v.nome, { testo });
      ultima = 'Vocale salvato';
      aggiornaTuo();
      mostraTuo(v.nome);
      await spedisci('Vocale arrivato');
      mostraTuo(v.nome); // sotto e' comparso il tasto per riaprirla
    }catch(e){
      const c = (e.message.match(/^Groq (\d+)/) || [])[1];
      v.rete = !c && e.message !== 'vuoto';
      v.chiavi = c === '401' || !getSettings().groqKey;
      v.errore = (v.chiavi ? 'La chiave Groq non va.' : e.message === 'vuoto' ? 'Nel vocale non sento parole.'
        : c ? `Groq non ha trascritto il vocale (${c}).` : 'Manca la rete, il vocale non è partito.')
        + (v.soloInMemoria ? " Non chiudere l'app: non sono riuscito a salvarlo." : ' È salvato qui.');
      ultima = '';
    }
  }
  trascrivo = false;
  if(aperta) disegnaTesta(); else disegnaCard();
}
async function mandaAudio(v){
  if(v.parte) return;
  v.parte = true;
  ultima = "Mando l'audio…";
  disegnaTesta();
  try{
    const est = /mp4|aac/.test(v.blob.type) ? 'm4a' : 'webm';
    const dentro = await new Promise((si, no)=>{ const r = new FileReader(); r.onload = ()=> si(r.result.split(',')[1]); r.onerror = no; r.readAsDataURL(v.blob); });
    await metti(`scelte/risposte/${v.nome}.${est}`, dentro, 'Scelte: un vocale da ascoltare');
    inCoda(v.nome, { ...v.meta, testo:null, audio:`${v.nome}.${est}` }, 'Scelte: un vocale da ascoltare');
    await togliVocale(v);
    await spedisci("L'audio è arrivato");
  }catch(e){
    v.errore = spiega(e).testo.replace(' Riprovo da solo.', '') + ' Il vocale è salvato qui.';
    ultima = '';
  }
  v.parte = false;
  if(aperta) disegnaTesta();
}
async function buttaVocale(v){
  await togliVocale(v);
  Object.keys(voci).forEach(id =>{ voci[id] = voci[id].filter(x => x.nome !== v.nome); if(!voci[id].length) delete voci[id]; });
  scrivi(K.voci, voci);
  if(aperta) disegnaDomanda();
}

// ---------- notifiche ----------
// Le manda il PC quando ci sono domande nuove (avvisa.py). L'iscrizione di questo telefono va nel repo privato,
// un file per iscrizione. Il permesso si chiede solo dentro al tocco: iOS non lo mostra altrimenti, e dopo un no
// non lo richiede piu'.
const PUBBLICA = 'BMXtunZ7MNJRqGqy1OzADjCNm9mT4yfew5aQ0ORChnKZGMakyp6D-CiGpi6fksiCtEchn9TciJTWyo3zqEaf_Cw';
const riga = el('div', 'sc-avvisi hidden');
riga.setAttribute('aria-live', 'polite');
card.after(riga);
let attivo = false;
const chiaveMia = s => !s.options || !s.options.applicationServerKey
  || btoa(String.fromCharCode(...new Uint8Array(s.options.applicationServerKey))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'') === PUBBLICA;

function scriviAvvisi(testo, tasto_){
  riga.replaceChildren(...[testo && el('p', '', testo), tasto_ && tasto('', tasto_, attivaAvvisi)].filter(Boolean));
  riga.classList.toggle('hidden', !testo && !tasto_);
}
async function disegnaAvvisi(){
  if(attivo) return;
  if(!pronto()) return scriviAvvisi();
  if(!('PushManager' in window && 'Notification' in window && 'serviceWorker' in navigator))
    return scriviAvvisi(navigator.standalone === false ? 'Per le notifiche apri Backstage dalla schermata Home.'
      : navigator.standalone ? 'Per le notifiche serve iOS 16.4 o più nuovo.' : '');
  if(Notification.permission === 'denied')
    return scriviAvvisi(navigator.standalone ? 'Notifiche spente. Si riaccendono da Impostazioni, Notifiche, Backstage.' : 'Notifiche bloccate nel browser.');
  // il tasto si disegna subito, senza aspettare: comparendo dopo sposterebbe "Tocca per parlare" sotto il dito
  if(Notification.permission !== 'granted') return scriviAvvisi('', 'Attiva le notifiche');
  if(!leggi(K.avvisi, {}).id && riga.classList.contains('hidden')) scriviAvvisi('', 'Attiva le notifiche');
  try{
    const s = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
    if(attivo) return;
    if(!s || !chiaveMia(s)) return scriviAvvisi('', 'Attiva le notifiche');
    await salvaAvvisi(s);
    scriviAvvisi();
  }catch(e){ scriviAvvisi('Notifiche non ancora attive. ' + spiega(e).testo); }
}
async function attivaAvvisi(){
  if(attivo) return;
  attivo = true;
  const permesso = Notification.requestPermission(); // prima di ogni attesa, dentro al tocco
  riga.querySelector('button').disabled = true;
  let detto = '';
  try{
    if(await permesso === 'granted'){
      const dove = (await navigator.serviceWorker.ready).pushManager;
      const vecchia = await dove.getSubscription();
      if(vecchia && !chiaveMia(vecchia)) await vecchia.unsubscribe();
      const s = await dove.subscribe({ userVisibleOnly:true, applicationServerKey:PUBBLICA });
      detto = 'salvo';
      await salvaAvvisi(s);
      attivo = false;
      return scriviAvvisi('Notifiche attive.');
    }
  }catch(e){
    attivo = false;
    return detto ? scriviAvvisi('Notifiche non ancora attive. ' + spiega(e).testo)
                 : scriviAvvisi('Non sono riuscito ad attivarle.', 'Riprova');
  }
  attivo = false;
  disegnaAvvisi();
}
async function salvaAvvisi(s){
  const j = s.toJSON();
  const id = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(j.endpoint))),
    b => b.toString(16).padStart(2, '0')).join('').slice(0, 16);
  if(leggi(K.avvisi, {}).id === id) return;
  await metti(`scelte/iscrizioni/${id}.json`, b64(JSON.stringify({ v:1, endpoint:j.endpoint, p256dh:j.keys.p256dh,
    auth:j.keys.auth, ora:oraLocale() }, null, 1)), 'Notifiche: un telefono');
  scrivi(K.avvisi, { id });
}

// ---------- lente: la foto a schermo intero ----------
// Due dita per ingrandire, doppio tocco per entrare e uscire. Passando da una foto
// all'altra coi tasti l'ingrandimento resta: si confronta lo stesso punto.
let giraFoto = false;
function apriLente(d, i, da){
  const w = el('div', 'sc-lente'), palco = el('div', 'sc-palco'), im = el('img');
  const nome = el('p'), dita = new Map();
  let z = 1, x = 0, y = 0, base = { w:0, h:0 }, gesto = null, tocco = null;
  im.alt = ''; im.draggable = false;
  const mette = ()=>{
    const m = d.foto[i], W = palco.clientWidth, H = palco.clientHeight, r = giraFoto && m.w > m.h;
    const k = r ? Math.min(W / m.h, H / m.w) : Math.min(W / m.w, H / m.h);
    base = r ? { w:m.h * k, h:m.w * k } : { w:m.w * k, h:m.h * k };
    const mx = Math.max(0, (base.w * z - W) / 2), my = Math.max(0, (base.h * z - H) / 2);
    x = Math.max(-mx, Math.min(mx, x)); y = Math.max(-my, Math.min(my, y));
    im.style.width = m.w * k + 'px'; im.style.height = m.h * k + 'px';
    im.style.transform = `translate(-50%,-50%) translate(${x}px,${y}px) scale(${z})${r ? ' rotate(90deg)' : ''}`;
  };
  // zoom col doppio tocco: si passa dal punto in cui e' adesso; se un dito arriva a meta', riparte da li'
  const passa = (prima, durata, curva)=> muovi(im, [{ transform:prima }, { transform:im.style.transform }], durata, curva);
  const ferma = ()=>{
    const a = inMoto.get(im);
    if(!a || a.playState !== 'running') return;
    const m = new DOMMatrix(getComputedStyle(im).transform);
    a.cancel();
    z = Math.max(1, Math.hypot(m.a, m.b)); x = m.e + im.offsetWidth / 2; y = m.f + im.offsetHeight / 2;
    mette();
  };
  // dove sta la foto nella domanda, scritto come posizione dell'immagine grande
  const daQui = ()=>{
    const q = da && da.isConnected && da.getBoundingClientRect(), p = palco.getBoundingClientRect(), m = d.foto[i];
    if(!q || !q.width || !im.offsetWidth) return null;
    const k = Math.min(q.width / m.w, q.height / m.h) * m.w / im.offsetWidth;
    return `translate(-50%,-50%) translate(${q.left + q.width/2 - p.left - p.width/2}px,${q.top + q.height/2 - p.top - p.height/2}px) scale(${k})`;
  };
  // vola una foto sola: quella nella domanda si nasconde finche' la grande e' aperta, e sfuma solo il resto
  const nascosta = q =>{ if(da) da.style.visibility = ''; da = q; if(da) da.style.visibility = 'hidden'; };
  const sfuma = (dal, al, durata)=>{
    muovi(alto, [{ opacity:dal }, { opacity:al }], durata);
    muovi(sotto, [{ opacity:dal }, { opacity:al }], durata);
    return muovi(w, [{ backgroundColor:`rgba(11,12,14,${dal})` }, { backgroundColor:`rgba(11,12,14,${al})` }], durata);
  };
  const mostra = j =>{
    i = (j + d.foto.length) % d.foto.length;
    media(d.foto[i].f).then(u => im.src = u).catch(()=>{ nome.textContent = 'Foto non caricata.'; });
    im.alt = nomeFoto(d.foto[i]) || d.titolo;
    nome.textContent = nomeFoto(d.foto[i]);
    mette();
  };
  const punto = e =>{ const r = palco.getBoundingClientRect(); return { x:e.clientX - r.left - r.width/2, y:e.clientY - r.top - r.height/2 }; };
  const zoomA = (nz, p)=>{ nz = Math.max(1, Math.min(6, nz)); x = p.x - (p.x - x) * nz / z; y = p.y - (p.y - y) * nz / z; z = nz; mette(); };
  const avvia = ()=>{
    const p = [...dita.values()];
    gesto = p.length === 2 ? { due:true, d:Math.hypot(p[0].x-p[1].x, p[0].y-p[1].y), z, m:{ x:(p[0].x+p[1].x)/2, y:(p[0].y+p[1].y)/2 } }
      : p.length === 1 ? { da:p[0], x, y } : null;
  };
  palco.addEventListener('pointerdown', e=>{ ferma(); palco.setPointerCapture(e.pointerId); dita.set(e.pointerId, punto(e)); avvia();
    tocco = dita.size === 1 ? { p:punto(e), t:e.timeStamp, prima:tocco } : null; });
  palco.addEventListener('pointermove', e=>{
    if(!dita.has(e.pointerId)) return;
    dita.set(e.pointerId, punto(e));
    const p = [...dita.values()];
    if(gesto && gesto.due && p.length === 2){
      const m = { x:(p[0].x+p[1].x)/2, y:(p[0].y+p[1].y)/2 };
      x += m.x - gesto.m.x; y += m.y - gesto.m.y; gesto.m = m;
      zoomA(gesto.z * Math.hypot(p[0].x-p[1].x, p[0].y-p[1].y) / gesto.d, m);
    }else if(gesto && !gesto.due && z > 1){
      x = gesto.x + p[0].x - gesto.da.x; y = gesto.y + p[0].y - gesto.da.y; mette();
    }
  });
  const su = e=>{
    if(!dita.has(e.pointerId)) return;
    const p = punto(e), g = gesto;
    dita.delete(e.pointerId);
    avvia();
    if(e.type === 'pointercancel' || !g || g.due || dita.size) { if(g && g.due) tocco = null; return; }
    const dx = p.x - g.da.x, dy = p.y - g.da.y;
    if(Math.hypot(dx, dy) < 10){
      const q = tocco && tocco.prima;
      if(q && e.timeStamp - q.t < 350 && Math.hypot(p.x - q.p.x, p.y - q.p.y) < 40){ const prima = im.style.transform; if(z > 1){ z = 1; mette(); } else zoomA(2.5, p); passa(prima, 220); tocco = null; }
      return;
    }
    tocco = null;
    if(z > 1) return;
    const girata = giraFoto && d.foto[i].w > d.foto[i].h;
    const lungo = girata ? dy : dx, largo = girata ? dx : dy;
    if(Math.abs(lungo) > 50 && Math.abs(lungo) > Math.abs(largo) * 1.5){ if(d.foto.length > 1) mostra(i + (lungo < 0 ? 1 : -1)); }
    else if(!girata && dy > 90) via();
  };
  palco.addEventListener('pointerup', su);
  palco.addEventListener('pointercancel', su);
  const tasti = e=>{ if(e.key === 'Escape') via(); if(e.key === 'ArrowRight') mostra(i+1); if(e.key === 'ArrowLeft') mostra(i-1); };
  let esco = false;
  const via = ()=>{
    if(esco) return;
    esco = true;
    removeEventListener('resize', mette); removeEventListener('keydown', tasti);
    w.style.pointerEvents = 'none';
    // si torna sulla foto che stava guardando, non su quella da cui era entrato
    const g = casa.querySelector('.sc-galleria');
    if(g && g.children[i]){ g.scrollLeft = i * g.clientWidth; nascosta(g.children[i].firstElementChild); }
    const fine = ()=>{ w.remove(); nascosta(null); };
    const la = daQui(), a = la ? sfuma(1, 0, 180) : muovi(w, [{ opacity:1 }, { opacity:0 }], 180);
    if(!a){ fine(); return; }
    // resta ferma all'arrivo finche' la schermata grande non e' tolta, sennò lampeggia
    if(la){ const v = muovi(im, [{ transform:getComputedStyle(im).transform }, { transform:la }], 180); v.effect.updateTiming({ fill:'forwards' }); a.effect.updateTiming({ fill:'forwards' }); }
    a.onfinish = fine;
  };
  const sotto = el('div', 'sc-lente-piede');
  if(d.foto.length > 1) sotto.append(tasto('', '', ()=> mostra(i-1), 'Foto di prima'));
  sotto.append(nome);
  if(d.foto.length > 1) sotto.append(tasto('', '', ()=> mostra(i+1), 'Foto dopo'));
  [...sotto.querySelectorAll('button')].forEach((b, j)=> b.append(icona(j ? 'M9 5l7 7-7 7' : 'M15 5l-7 7 7 7')));
  const alto = el('div', 'sc-lente-testa');
  const esci = tasto('', '', via, 'Chiudi la foto');
  esci.append(icona('M6 6l12 12M18 6L6 18'));
  alto.append(esci, tasto('', 'Gira', ()=>{ giraFoto = !giraFoto; z = 1; mette(); }));
  palco.append(im);
  w.append(alto, palco, sotto);
  document.body.append(w);
  addEventListener('resize', mette);
  addEventListener('keydown', tasti);
  mostra(i);
  const la = daQui();
  if(la){ sfuma(0, 1, 150); passa(la, 260, FOGLIO); }
  else muovi(w, [{ opacity:0 }, { opacity:1 }], 150);
  nascosta(da);
}

// ---------- avvio ----------
// Fino alla v12 non si scriveva se un vocale era arrivato. Lo era se non aspetta piu' da nessuna parte.
// Se l'archivio dei vocali non si legge (sicuro = false) decide solo quello che si sa per certo.
function vociVecchie(sicuro){
  if(!Object.values(voci).some(l => l.some(v => v.vecchio))) return;
  const attesa = leggi(K.coda, []).filter(x => x.corpo.tipo === 'vocale').map(x => ({ nome:x.nome, meta:x.corpo })).concat(sospesi);
  for(const id in voci) for(const v of voci[id]) if(v.vecchio){
    const suo = attesa.filter(x => x.meta.a_schermo.some(y => y.id === id)).pop();
    if(suo) v.nome = suo.nome;
    else v.arrivato = sicuro || !!v.testo;
    delete v.vecchio;
  }
  scrivi(K.voci, voci);
}
function riparti(){ lavoraVocali(); spedisci(); disegnaAvvisi(); }
addEventListener('online', ()=>{ riparti(); aggiorna(); });
document.addEventListener('visibilitychange', ()=>{ if(!document.hidden){ riparti(); aggiorna(); } });
let battiti = 0;
setInterval(()=>{ // finche' qualcosa aspetta solo la rete, si riprova
  if(document.hidden) return;
  if(leggi(K.coda, []).length && !(guaio && guaio.chiavi)) spedisci();
  if(sospesi.length && sospesi.every(v => v.rete)) lavoraVocali();
  if(aperta && ++battiti % 4 === 0) aggiorna(); // ogni due minuti: ci sono domande nuove?
}, 30000);
document.getElementById('saveSettingsBtn').addEventListener('click', ()=>{ guaio = null; riparti(); aggiorna(); if(aperta) disegnaTesta(); });

disegnaCard();
disegnaAvvisi();
const pronte = cassa('readonly', s => s.getAll()).then(v =>{ sospesi = v.concat(sospesi); return true; }, ()=> false)
  .then(sicuro =>{ vociVecchie(sicuro); disegnaCard(); riparti(); });
const daNotifica = location.hash === '#scelte';
if(daNotifica) history.replaceState(null, '', location.pathname + location.search);
pronte.then(aggiorna).then(()=>{ if(daNotifica) entra(); });
if('serviceWorker' in navigator)
  navigator.serviceWorker.addEventListener('message', e =>{ if(e.data === 'scelte') aggiorna().then(entra); });
})();
