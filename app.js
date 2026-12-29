// ---------- versione app ----------
// Cambia SOLO questo numero a ogni modifica, prima di ricaricare i file su GitHub.
// Compare accanto a Backstage in alto: serve a capire a colpo d'occhio
// se il telefono sta girando la versione vecchia o quella nuova.
const APP_VERSION = 'v13';

// Regole che tengono in piedi questa pagina:
// - il progetto e' scritto sul tasto che si preme, prima di parlare e prima di mandare;
// - quello che hai detto, scritto o fotografato si salva prima sul telefono, poi parte;
// - si butta solo col tasto Butta, toccato due volte.

// ---------- memoria del telefono ----------
// Le prime due chiavi sono quelle di sempre: impostazioni e appunti gia' salvati restano dove sono.
const SETTINGS_KEY = 'backstage_settings_v1';
const LOG_KEY = 'backstage_log_v1';
const PROGETTO_KEY = 'backstage_progetto_v1'; // l'ultimo progetto scelto; '' = lo trova Claude
const BOZZA_KEY = 'backstage_bozza_v1';       // { testo, foto: nome nel magazzino o null }

const $ = id => document.getElementById(id);

function getSettings(){
  try{ return JSON.parse(localStorage.getItem(SETTINGS_KEY)) || {}; }
  catch(e){ return {}; }
}
function saveSettingsToStorage(s){
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
}
function getLog(){
  try{ return JSON.parse(localStorage.getItem(LOG_KEY)) || []; }
  catch(e){ return []; }
}
function saveLog(items){
  // se ne tengono 50, ma uno non ancora arrivato non si butta mai da solo
  localStorage.setItem(LOG_KEY, JSON.stringify(items.filter((v, i)=> i < 50 || v.nota)));
}

// Foto e vocali non stanno in localStorage: hanno un magazzino loro. Se il telefono lo nega restano in memoria.
const inMemoria = new Map();
let magazzino = null;
function apriMagazzino(){
  return magazzino || (magazzino = new Promise((si, no)=>{
    const r = indexedDB.open('backstage-note', 1);
    r.onupgradeneeded = ()=> r.result.createObjectStore('cose');
    r.onsuccess = ()=> si(r.result);
    r.onerror = ()=>{ magazzino = null; no(r.error); };
  }));
}
async function nelMagazzino(modo, fai){
  const db = await apriMagazzino();
  return new Promise((si, no)=>{
    const t = db.transaction('cose', modo), r = fai(t.objectStore('cose'));
    t.oncomplete = ()=> si(r.result);
    t.onerror = t.onabort = ()=> no(t.error);
  });
}
async function metti(nome, blob){
  try{ await nelMagazzino('readwrite', m => m.put(blob, nome)); }
  catch(e){ inMemoria.set(nome, blob); }
}
async function prendi(nome){
  if(inMemoria.has(nome)) return inMemoria.get(nome);
  return (await nelMagazzino('readonly', m => m.get(nome)).catch(()=> null)) || null;
}
async function togli(nome){
  inMemoria.delete(nome);
  await nelMagazzino('readwrite', m => m.delete(nome)).catch(()=>{});
}
async function nomiVoci(){
  const salvati = await nelMagazzino('readonly', m => m.getAllKeys()).catch(()=> []);
  return [...new Set([...salvati, ...inMemoria.keys()])].filter(n => n.startsWith('voce-')).sort();
}

// ---------- movimento ----------
// Pochi e brevi, e solo per dire cosa e' successo. Un movimento nuovo prende il posto di quello in corso;
// con "riduci movimento" non parte niente. Lo usa anche scelte.js.
const FUORI = 'cubic-bezier(0.23, 1, 0.32, 1)', FOGLIO = 'cubic-bezier(0.32, 0.72, 0, 1)';
const calma = matchMedia('(prefers-reduced-motion: reduce)');
const inMoto = new WeakMap();
function muovi(e, passi, durata, curva = FUORI){
  if(inMoto.has(e)) inMoto.get(e).cancel();
  if(calma.matches || !e.animate) return null;
  const a = e.animate(passi, { duration:durata, easing:curva });
  inMoto.set(e, a);
  return a;
}

// ---------- pezzi ----------
function icona(nome){
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), u = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  u.setAttribute('href', '#i-' + nome);
  s.setAttribute('aria-hidden', 'true');
  s.append(u);
  return s;
}
function pezzo(tag, classe, ...dentro){
  const e = document.createElement(tag);
  if(classe) e.className = classe;
  if(tag === 'button') e.type = 'button';
  e.append(...dentro.filter(x => x != null));
  return e;
}
// Butta: il primo tocco chiede, il secondo fa.
function dueTocchi(b, fai){
  const testo = b.textContent;
  let conto = 0;
  b.addEventListener('click', ()=>{
    if(conto){ clearTimeout(conto); conto = 0; b.textContent = testo; fai(); return; }
    b.textContent = 'Butto davvero?';
    conto = setTimeout(()=>{ conto = 0; b.textContent = testo; }, 3000);
  });
}

// ---------- cosa dire quando qualcosa non va ----------
// Dice cosa e' successo e chi deve fare qualcosa. rete = riparte da solo; chiavi = serve aprire le impostazioni.
function umano(err){
  const m = String(err && err.message || err);
  const [, chi, codice] = m.match(/^(Groq|Claude|GitHub)\D*(\d{3})/) || [];
  if(!chi && (err instanceof TypeError || !navigator.onLine)) return { testo:'Manca la rete. Riparte da solo.', rete:true };
  if(!chi) return { testo:m };
  const c = +codice, chiave = { Groq:'La chiave Groq', Claude:'La chiave Anthropic', GitHub:'Il token GitHub' }[chi];
  if(c === 401 || c === 403) return { testo:`${chiave} non va più bene.`, chiavi:true };
  if(chi === 'GitHub' && c === 404) return { testo:'Non trovo il repo degli appunti.', chiavi:true };
  if(chi === 'Claude' && /credit balance/i.test(m)) return { testo:'Il credito Anthropic è finito.' };
  if(c === 429 || c >= 500) return { testo:`${chi} adesso non risponde (${c}). Riprova fra poco.` };
  return { testo:`${chi} ha detto di no (${c}).` };
}

// ---------- stato ----------
const noteText = $('noteText'), saveBtn = $('saveBtn'), recordBtn = $('recordBtn'), statusLine = $('statusLine');
const imageInput = $('imageInput'), logList = $('logList'), banco = $('banco');

let bozza = { testo:'', foto:null };
try{ bozza = Object.assign(bozza, JSON.parse(localStorage.getItem(BOZZA_KEY))); }catch(e){}
let scrivendo = false;  // il foglio e' aperto anche se e' ancora vuoto
let recording = false;  // lo guarda anche scelte.js
let secondi = 0;

function salvaBozza(){ localStorage.setItem(BOZZA_KEY, JSON.stringify(bozza)); }
function setStatus(msg, isError){
  statusLine.textContent = msg || '';
  statusLine.classList.toggle('error', !!isError);
}

// ---------- di che progetto parli ----------
// In corso per primi, poi quelli sempre aperti, poi i fermi. Gia' scelto c'e' l'ultimo usato.
const STATI = ['fermo', 'attivo', 'background'];
const STATO_LABEL = { fermo:'Fermo', attivo:'In corso', background:'Sempre aperto' };
const PESO_STATO = { attivo:0, background:1, fermo:2 };
const inOrdine = (nomi, stati)=> nomi.slice().sort((a, b)=>
  PESO_STATO[stati[a] || 'fermo'] - PESO_STATO[stati[b] || 'fermo'] || a.localeCompare(b, 'it'));

let scelto = '';
function scegliAllInizio(){
  const s = getSettings(), nomi = inOrdine(s.projects || [], s.projectStates || {});
  const ultimo = localStorage.getItem(PROGETTO_KEY);
  if(ultimo === '' || nomi.includes(ultimo)) scelto = ultimo;
  else scelto = nomi.find(n => (s.projectStates || {})[n] === 'attivo') || '';
}
function disegnaProgetti(){
  const s = getSettings(), nomi = inOrdine(s.projects || [], s.projectStates || {});
  const fila = $('progetti');
  fila.textContent = '';
  if(!nomi.length){
    const b = pezzo('button', '', 'Aggiungi un progetto');
    b.addEventListener('click', ()=> openSettings('progetti'));
    fila.append(b);
  }else ['', ...nomi].forEach(nome=>{
    const b = pezzo('button', '', nome || 'Non so');
    b.setAttribute('aria-pressed', nome === scelto);
    b.addEventListener('click', ()=>{
      scelto = nome;
      localStorage.setItem(PROGETTO_KEY, nome);
      fila.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', x === b));
      mostraScelto(true);
      disegnaBanco();
    });
    fila.append(b);
  });
  mostraScelto(false);
}
function mostraScelto(piano){
  const fila = $('progetti'), b = fila.querySelector('[aria-pressed=true]');
  if(b) fila.scrollTo({ left:b.offsetLeft - (fila.clientWidth - b.offsetWidth) / 2, behavior:piano && !calma.matches ? 'smooth' : 'instant' });
}

// ---------- il banco ----------
// Tre stati: fermo (foto, Parla, scrivi), registra (solo Ferma), bozza (c'e' qualcosa: Manda).
function disegnaBanco(){
  const piena = !!(bozza.testo.trim() || bozza.foto), foglio = piena || scrivendo;
  banco.classList.toggle('registra', recording);
  banco.classList.toggle('bozza', foglio && !recording);
  $('foglio').classList.toggle('hidden', !foglio);
  saveBtn.disabled = !piena;
  $('parlaTesto').textContent = recording ? `Ferma ${Math.floor(secondi / 60)}:${String(secondi % 60).padStart(2, '0')}` : 'Parla';
  $('parlaDi').textContent = scelto ? (recording ? 'parli di ' : 'di ') + scelto : 'il progetto lo trovo io';
  $('mandaIn').textContent = scelto ? 'in ' + scelto : 'trovo io il progetto';
  recordBtn.setAttribute('aria-label', recording ? 'Ferma la registrazione' : scelto ? 'Parla di ' + scelto : 'Parla');
}
function altezzaTesto(){
  noteText.style.height = 'auto';
  noteText.style.height = noteText.scrollHeight + 4 + 'px'; // 4 = i due bordi
}
function scriviNelFoglio(testo){
  bozza.testo = testo;
  noteText.value = testo;
  salvaBozza();
  disegnaBanco();
  altezzaTesto();
}

$('scriviBtn').addEventListener('click', ()=>{
  scrivendo = true;
  setStatus('');
  disegnaBanco();
  altezzaTesto();
  noteText.focus(); // subito, dentro al tocco: iOS apre la tastiera solo cosi'
});
noteText.addEventListener('input', ()=>{ bozza.testo = noteText.value; salvaBozza(); disegnaBanco(); altezzaTesto(); });
noteText.addEventListener('focus', ()=>{ scrivendo = true; });
noteText.addEventListener('blur', ()=> setTimeout(()=>{ // un attimo dopo: senno' il tasto si sposta da sotto il dito
  if(document.activeElement === noteText) return;
  scrivendo = false;
  disegnaBanco();
}, 150));

// La tastiera di iOS copre la pagina senza rimpicciolirla: si usa solo lo spazio che resta sopra.
if(window.visualViewport){
  const vv = window.visualViewport, radice = document.documentElement;
  const misura = ()=>{
    const su = innerHeight - vv.height * vv.scale > 120;
    radice.classList.toggle('tastiera', su);
    if(su){ radice.style.setProperty('--alto', vv.height + 'px'); radice.style.setProperty('--su', vv.offsetTop + 'px'); }
  };
  vv.addEventListener('resize', misura);
  vv.addEventListener('scroll', misura);
}

// ---------- la foto ----------
// Si rimpicciolisce sul telefono: 1600 px bastano per leggere un'etichetta e parte anche con poca rete.
async function rimpicciolisci(file){
  const u = URL.createObjectURL(file);
  try{
    const im = new Image();
    im.src = u;
    await im.decode();
    const k = Math.min(1, 1600 / Math.max(im.naturalWidth, im.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(im.naturalWidth * k);
    c.height = Math.round(im.naturalHeight * k);
    c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
    const b = await new Promise(si => c.toBlob(si, 'image/jpeg', .85));
    if(!b) throw new Error('vuota');
    return b;
  }finally{ URL.revokeObjectURL(u); }
}
let provino = '';
async function mostraFoto(){
  if(provino) URL.revokeObjectURL(provino);
  provino = '';
  const b = bozza.foto && await prendi(bozza.foto);
  if(bozza.foto && !b){ bozza.foto = null; salvaBozza(); }
  if(b) $('imagePreview').src = provino = URL.createObjectURL(b);
  $('imagePreviewWrap').classList.toggle('hidden', !b);
  disegnaBanco();
}
$('fotoBtn').addEventListener('click', ()=> imageInput.click());
imageInput.addEventListener('change', async ()=>{
  const file = imageInput.files[0];
  imageInput.value = '';
  if(!file) return;
  setStatus('');
  try{
    const nome = 'foto-' + Date.now(), vecchia = bozza.foto;
    await metti(nome, await rimpicciolisci(file));
    bozza.foto = nome;
    salvaBozza();
    if(vecchia) togli(vecchia);
    await mostraFoto();
  }catch(e){
    console.warn(e);
    setStatus('Non riesco ad aprire questa foto.', true);
  }
});
$('removeImageBtn').addEventListener('click', ()=>{
  if(bozza.foto) togli(bozza.foto);
  bozza.foto = null;
  salvaBozza();
  mostraFoto();
});

// ---------- la voce ----------
let mediaRecorder = null, audioChunks = [], mediaStream = null, orologio = 0, preparo = false;

recordBtn.addEventListener('click', ()=>{ if(recording) stopRecording(); else startRecording(); });

async function startRecording(){
  if(preparo) return;
  if(!getSettings().groqKey){ openSettings('chiavi', 'Per la voce serve la chiave Groq.'); return; }
  preparo = true;
  try{ mediaStream = await navigator.mediaDevices.getUserMedia({ audio:true }); }
  catch(e){
    setStatus(e.name === 'NotAllowedError' ? 'Il microfono è bloccato: si sblocca dalle impostazioni del telefono.' : 'Non riesco a usare il microfono.', true);
    return;
  }finally{ preparo = false; }
  audioChunks = [];
  const mimeType = MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : '';
  mediaRecorder = mimeType ? new MediaRecorder(mediaStream, { mimeType }) : new MediaRecorder(mediaStream);
  mediaRecorder.ondataavailable = e =>{ if(e.data.size > 0) audioChunks.push(e.data); };
  mediaRecorder.onstop = onRecordingStopped;
  // una telefonata o un'altra app si prende il microfono: quello detto fin li' si tiene
  mediaStream.getTracks().forEach(t => t.addEventListener('ended', ()=>{ if(recording) stopRecording(); }));
  mediaRecorder.start();
  recording = true;
  secondi = 0;
  const inizio = Date.now();
  orologio = setInterval(()=>{ secondi = Math.floor((Date.now() - inizio) / 1000); disegnaBanco(); }, 250);
  setStatus('');
  disegnaBanco();
}
function stopRecording(){
  recording = false;
  clearInterval(orologio);
  disegnaBanco();
  if(mediaRecorder && mediaRecorder.state !== 'inactive') mediaRecorder.stop();
  if(mediaStream) mediaStream.getTracks().forEach(t => t.stop());
}
async function onRecordingStopped(){
  if(recording) stopRecording(); // si e' fermata da sola
  const blob = new Blob(audioChunks, { type: mediaRecorder.mimeType || 'audio/webm' });
  if(blob.size < 1000){ setStatus('Troppo corto, non ho sentito niente. Riprova.', true); return; }
  await metti('voce-' + Date.now(), blob); // prima si salva, poi si trascrive
  trascrivi();
}

let trascrivo = false, vocePerRete = false;
async function trascrivi(){
  if(trascrivo) return;
  trascrivo = true;
  vocePerRete = false;
  let nomi;
  while((nomi = await nomiVoci()).length){
    $('fermo').classList.add('hidden');
    setStatus('Scrivo quello che hai detto…');
    try{
      const blob = await prendi(nomi[0]);
      const testo = blob ? await transcribeWithGroq(blob) : '';
      if(testo) scriviNelFoglio((noteText.value.trim() ? noteText.value.trimEnd() + ' ' : '') + testo);
      await togli(nomi[0]);
      setStatus(testo ? '' : 'Nel vocale non ho sentito parole. Riprova.', !testo);
      if(testo) noteText.scrollTop = noteText.scrollHeight;
    }catch(e){
      console.warn(e);
      const u = umano(e);
      vocePerRete = !!u.rete;
      setStatus('');
      $('fermoTesto').textContent = `${u.testo} ${nomi.length === 1 ? 'Il vocale è salvato qui.' : `I ${nomi.length} vocali sono salvati qui.`}`;
      $('fermoRiprova').textContent = u.chiavi ? 'Apri le chiavi' : 'Riprova';
      $('fermoRiprova').onclick = u.chiavi ? ()=> openSettings('chiavi') : trascrivi;
      $('fermo').classList.remove('hidden');
      break;
    }
  }
  if(!nomi.length) $('fermo').classList.add('hidden');
  trascrivo = false;
}
dueTocchi($('fermoButta'), async ()=>{
  for(const n of await nomiVoci()) await togli(n);
  $('fermo').classList.add('hidden');
});

async function transcribeWithGroq(audioBlob){
  const settings = getSettings();
  const form = new FormData();
  form.append('file', audioBlob, 'nota.webm');
  form.append('model', 'whisper-large-v3'); // non-turbo: leggermente più precisa sul parlato veloce/tecnico
  form.append('language', 'it');
  if(settings.vocab) form.append('prompt', settings.vocab);

  const res = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${settings.groqKey}` },
    body: form
  });
  if(!res.ok){
    const t = await res.text();
    throw new Error(`Groq ${res.status}: ${t.slice(0,200)}`);
  }
  const data = await res.json();
  return (data.text || '').trim();
}

// ---------- ultimi appunti ----------
// Ogni riga dice dov'e' finito l'appunto. Una non arrivata porta con se' tutto quello che serve per ripartire
// (nota: testo, progetto scelto, foto, risposta di Claude): si toglie solo quando e' arrivata.
function quando(v){
  const d = new Date(+v.id), oggi = new Date();
  if(!(+v.id > 1e12)) return v.time || '';
  if(d.toDateString() === oggi.toDateString()) return v.time;
  oggi.setDate(oggi.getDate() - 1);
  return d.toDateString() === oggi.toDateString() ? 'ieri ' + v.time : d.toLocaleDateString('it-IT', { day:'numeric', month:'short' });
}
const righe = new Map(); // id -> { li, firma, status }: si ridisegna solo quella che cambia
const aperte = new Set();
function rigaNota(v){
  const nota = v.nota, guasto = v.status === 'error' || (v.status === 'pending' && !nota); // senza nota: interrotta in una versione vecchia
  const li = pezzo('li', 'riga-nota' + (guasto ? ' guaio' : ''));
  const dove = nota ? nota.scelto : v.project;
  let sotto;
  if(guasto) sotto = 'Non è arrivato';
  else if(v.status === 'ok') sotto = 'in ' + v.project;
  else if(nota.attesa) sotto = 'Aspetta la rete, parte da solo';
  else sotto = dove ? `Lo metto in ${dove}…` : 'Cerco il progetto…';
  const segno = v.status === 'ok' ? icona('fatto') : guasto ? icona('guaio') : pezzo('span', 'giro' + (nota.attesa ? ' fermo-qui' : ''));
  const b = pezzo('button', '', segno, pezzo('span', 'cosa', pezzo('b', '', v.preview || ''), pezzo('small', '', `${sotto} · ${quando(v)}`)));
  li.append(b);

  // gli errori delle versioni vecchie erano scritti in gergo
  const vecchio = /^(Groq|Claude|GitHub)/.test(v.error) ? umano(v.error).testo.replace(' Riprova fra poco.', '') : v.error || 'Si è interrotto a metà.';
  const testo = guasto ? (nota ? v.error : vecchio) : v.cleaned;
  if(testo){
    const p = pezzo('p', 'dentro', testo);
    li.append(p);
    if(!guasto){
      p.classList.toggle('hidden', !aperte.has(v.id));
      b.setAttribute('aria-expanded', aperte.has(v.id));
      b.addEventListener('click', ()=>{
        const apro = p.classList.toggle('hidden') === false;
        b.setAttribute('aria-expanded', apro);
        apro ? aperte.add(v.id) : aperte.delete(v.id);
        if(apro) muovi(p, [{ opacity:0 }, { opacity:1 }], 150);
      });
    }
  }
  if(guasto){
    const via = pezzo('button', '', nota ? 'Butta' : 'Togli');
    dueTocchi(via, ()=> buttaNota(v.id));
    let rifai = null;
    if(nota){
      rifai = pezzo('button', '', v.chiavi ? 'Apri le chiavi' : 'Riprova');
      rifai.addEventListener('click', ()=> v.chiavi ? openSettings('chiavi') : riprova(x => x.id === v.id));
    }
    li.append(pezzo('div', 'azioni', rifai, via));
  }
  return li;
}
function renderLog(){
  const items = getLog();
  $('logEmpty').classList.toggle('hidden', items.length > 0);
  const vive = new Set(items.map(v => v.id));
  for(const [id, r] of righe) if(!vive.has(id)){ r.li.remove(); righe.delete(id); }
  items.forEach((v, i)=>{
    const firma = JSON.stringify(v), r = righe.get(v.id);
    let li = r && r.li;
    if(!r || r.firma !== firma){
      const nuova = rigaNota(v);
      if(li) li.replaceWith(nuova);
      li = nuova;
      righe.set(v.id, { li, firma, status:v.status });
      if(r && r.status !== 'ok' && v.status === 'ok') // e' arrivata adesso: la spunta si disegna
        muovi(li.querySelector('svg'), [{ strokeDasharray:'1 1', strokeDashoffset:1 }, { strokeDasharray:'1 1', strokeDashoffset:0 }], 280);
    }
    if(logList.children[i] !== li) logList.insertBefore(li, logList.children[i] || null);
  });
}
function updateLogEntry(id, patch){
  const items = getLog(), i = items.findIndex(v => v.id === id);
  if(i < 0) return;
  items[i] = { ...items[i], ...patch };
  saveLog(items);
  renderLog();
}
async function buttaNota(id){
  const items = getLog(), v = items.find(x => x.id === id);
  saveLog(items.filter(x => x.id !== id));
  renderLog();
  if(v && v.nota && v.nota.foto) await togli(v.nota.foto);
}

// ---------- Claude: titolo, testo pulito e, se non l'hai scelto tu, il progetto ----------
async function categorize(noteContent, hasImage, settings, project){
  const projectList = settings.projects && settings.projects.length
    ? settings.projects.map(p=>`- ${p}`).join('\n')
    : '(nessun progetto configurato: usa "Da rivedere")';

  const systemPrompt = `Sei un assistente che smista appunti veloci di Bruno nei suoi progetti personali.
Progetti esistenti:
${projectList}
${project ? `\nBruno ha già scelto il progetto di questo appunto: "${project}". Usa quello.\n` : ''}
Ricevi un appunto grezzo (a volte trascritto da un vocale, quindi può contenere ripetizioni o essere poco strutturato, o riferirsi a un'immagine allegata${hasImage ? ': qui la foto c\'è, tu non la vedi ma verrà salvata accanto al testo' : ''}).
Rispondi SOLO con un oggetto JSON, senza markdown, nel formato:
{"project": "<uno dei nomi esatti sopra, oppure 'Da rivedere' se non è chiaro>", "title": "<titolo breve, max 8 parole>", "cleaned": "<versione pulita e leggibile dell'appunto in italiano, in markdown, senza ripetizioni, mantenendo tutte le informazioni utili>"}`;

  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': settings.apiKey,
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true'
    },
    body: JSON.stringify({
      model: 'claude-sonnet-4-6',
      // È solo un tetto: si paga quello che Claude scrive davvero. Con 500 i
      // vocali lunghi venivano tagliati a metà e il JSON arrivava rotto.
      max_tokens: 4000,
      system: systemPrompt,
      messages: [{ role:'user', content: noteContent }]
    })
  });

  if(!res.ok){
    const errText = await res.text();
    throw new Error(`Claude ${res.status}: ${errText.slice(0,200)}`);
  }
  const data = await res.json();
  if(data.stop_reason === 'max_tokens') throw new Error('Appunto troppo lungo per Claude: dividilo in due.');
  const raw = data.content.map(b=>b.text || '').join('').trim();
  let r;
  try{ r = JSON.parse(raw.replace(/^```json\s*|^```\s*|```$/g, '').trim()); }catch(e){}
  if(!r || !r.title || !r.cleaned) throw new Error('Claude ha risposto in un modo che non capisco.');
  return r;
}

// ---------- GitHub ----------
function slugify(str){
  return str.toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g,'')
    .replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'') || 'da-rivedere';
}

async function ghRequest(path, opts, settings){
  const url = `https://api.github.com/repos/${settings.ghRepo}/contents/${path}`;
  return fetch(url, {
    ...opts,
    headers: {
      'Authorization': `Bearer ${settings.ghToken}`,
      'Accept': 'application/vnd.github+json',
      ...(opts.headers || {})
    }
  });
}

async function commitMarkdown(project, title, cleanedMd, stamp, settings){
  const path = `inbox/${slugify(project)}.md`;
  const testa = `### ${title}\n*${stamp}*\n`;
  for(let giro = 0; ; giro++){
    const getRes = await ghRequest(path, { method:'GET', cache:'no-store' }, settings);
    let existingContent = '', sha = null;
    if(getRes.status === 200){
      const fileData = await getRes.json();
      // oltre 1 MB GitHub non rimanda il contenuto: scriverci sopra cancellerebbe tutto
      if(fileData.size > 0 && !fileData.content) throw new Error('Il file di questo progetto è troppo grande, va diviso dal PC.');
      sha = fileData.sha;
      existingContent = decodeURIComponent(escape(atob(fileData.content.replace(/\n/g,''))));
    } else if(getRes.status !== 404) throw new Error(`GitHub ${getRes.status}`);

    const entry = `\n\n---\n${testa}\n${cleanedMd}\n`;
    if(existingContent.includes(entry)) return; // era gia' arrivato, si era persa solo la conferma

    const newContent = existingContent ? existingContent + entry : `# ${project}\n${entry}`;
    const putRes = await ghRequest(path, {
      method:'PUT',
      headers:{ 'Content-Type':'application/json' },
      body: JSON.stringify({
        message: `Backstage: nuovo appunto - ${title}`,
        content: btoa(unescape(encodeURIComponent(newContent))),
        ...(sha ? { sha } : {})
      })
    }, settings);
    if(putRes.ok) return;
    if((putRes.status === 409 || putRes.status === 422) && giro < 2) continue; // qualcuno ha scritto nel frattempo: si rilegge
    throw new Error(`GitHub ${putRes.status}: ${(await putRes.text()).slice(0,200)}`);
  }
}

// Le foto stanno in foto/, non in inbox/: chi legge gli appunti dal PC si aspetta solo file .md li' dentro.
async function commitFoto(nome, blob, settings){
  const via = `foto/${nome}.jpg`;
  const content = await new Promise((si, no)=>{
    const r = new FileReader();
    r.onload = ()=> si(r.result.split(',')[1]);
    r.onerror = ()=> no(new Error('Non riesco a rileggere la foto.'));
    r.readAsDataURL(blob);
  });
  const res = await ghRequest(via, {
    method:'PUT', headers:{ 'Content-Type':'application/json' },
    body: JSON.stringify({ message:'Backstage: una foto', content })
  }, settings);
  if(res.ok) return via;
  if(res.status === 422 && (await ghRequest(via, { method:'GET', cache:'no-store' }, settings)).ok) return via; // c'era gia'
  throw new Error(`GitHub ${res.status}: ${(await res.text()).slice(0,200)}`);
}

// ---------- manda ----------
saveBtn.addEventListener('click', ()=>{
  const s = getSettings(), testo = noteText.value.trim();
  if(!testo && !bozza.foto) return;
  if(!s.apiKey || !s.ghToken || !s.ghRepo){ openSettings('chiavi', 'Per mandare servono la chiave Anthropic, il token e il repo.'); return; }

  const items = getLog(), ora = new Date();
  items.unshift({
    id: String(Math.max(Date.now(), 1 + (+(items[0] || {}).id || 0))),
    project: scelto || '…',
    preview: testo ? testo.slice(0, 120) : 'Una foto',
    time: ora.toLocaleTimeString('it-IT', { hour:'2-digit', minute:'2-digit' }),
    status: 'pending',
    nota: { testo, scelto, foto:bozza.foto, stamp:ora.toLocaleString('it-IT') }
  });
  saveLog(items);
  bozza = { testo:'', foto:null };
  scrivendo = false;
  noteText.value = '';
  salvaBozza();
  setStatus('');
  mostraFoto();
  noteText.blur();

  // parte dal banco e si posa in cima alla lista: le altre le fanno posto
  document.querySelector('.vista').scrollTop = 0;
  renderLog();
  const [nuova, ...altre] = logList.children;
  muovi(nuova, [{ opacity:0, transform:'translateY(55px)' }, { opacity:1, transform:'none' }], 240);
  altre.slice(0, 8).forEach(li => muovi(li, [{ transform:`translateY(${-nuova.offsetHeight}px)` }, { transform:'none' }], 200));
  lavora();
});

let lavoro = false;
async function lavora(){
  if(lavoro) return;
  lavoro = true;
  let v;
  while((v = getLog().reverse().find(x => x.status === 'pending' && x.nota && !x.nota.attesa))){
    try{ await smista(v); }
    catch(e){
      console.warn(e);
      const u = umano(e), nota = (getLog().find(x => x.id === v.id) || v).nota;
      updateLogEntry(v.id, u.rete ? { nota:{ ...nota, attesa:true } } : { status:'error', error:u.testo, chiavi:!!u.chiavi });
    }
  }
  lavoro = false;
}
async function smista(v){
  const settings = getSettings();
  let nota = v.nota;
  const segna = pezzi =>{ nota = { ...nota, ...pezzi }; updateLogEntry(v.id, { nota }); };

  if(!nota.esito){ // la risposta di Claude si tiene: riprovando non si paga due volte
    let esito;
    if(!nota.testo) esito = { title:'Una foto', cleaned:'' };
    else try{ esito = await categorize(nota.testo, !!nota.foto, settings, nota.scelto); }
    catch(e){
      // col progetto scelto da te l'appunto arriva lo stesso, scritto com'era
      if(!nota.scelto || umano(e).rete) throw e;
      console.warn(e);
      esito = { title:nota.testo.split(/\s+/).slice(0, 8).join(' '), cleaned:nota.testo, grezzo:umano(e).testo };
    }
    const nomi = settings.projects || [];
    const trovato = nomi.find(n => n.toLowerCase() === String(esito.project || '').toLowerCase());
    segna({ esito:{ ...esito, project: nota.scelto || trovato || 'Da rivedere' } });
  }
  const { project, title, cleaned, grezzo } = nota.esito;
  if(nota.foto && !nota.via){
    const blob = await prendi(nota.foto);
    if(blob) segna({ via: await commitFoto(`${v.id}-${slugify(project)}`, blob, settings) });
    else if(!nota.testo) throw new Error('La foto non è più sul telefono.');
  }
  const testo = [cleaned, nota.via && `![Foto](../${nota.via})`].filter(Boolean).join('\n\n');
  await commitMarkdown(project, title, testo, nota.stamp, settings);
  updateLogEntry(v.id, {
    project, preview:title, status:'ok', error:undefined, chiavi:undefined, nota:undefined,
    cleaned: [cleaned, nota.via && 'Con la foto.', grezzo && `Scritto com'era. ${grezzo}`].filter(Boolean).join('\n\n')
  });
  if(nota.foto) togli(nota.foto);
}
function riprova(quali){
  const items = getLog();
  let ce = false;
  items.forEach(v =>{
    if(!v.nota || v.status === 'ok' || !quali(v)) return;
    ce = true;
    v.status = 'pending';
    delete v.nota.attesa;
    delete v.error;
    delete v.chiavi;
  });
  if(ce){ saveLog(items); renderLog(); }
  lavora();
}
function ripartiDaSolo(){
  riprova(v => v.nota.attesa);
  if(vocePerRete) trascrivi();
}
addEventListener('online', ripartiDaSolo);
document.addEventListener('visibilitychange', ()=>{ if(!document.hidden) ripartiDaSolo(); });

// ---------- impostazioni ----------
const settingsModal = $('settingsModal');
let projects = [], projectStates = {}, parole = [], comErano = '', uscita = false;

function rigaLista(nome, prima, fai){
  const x = pezzo('button', 'tondo', icona('via'));
  x.setAttribute('aria-label', 'Togli ' + nome);
  x.addEventListener('click', fai);
  return pezzo('div', 'voce-lista', pezzo('span', '', nome), prima, x);
}
function renderProjects(){
  const lista = $('projectsList');
  lista.textContent = '';
  if(!projects.length) lista.append(pezzo('p', 'vuoto', 'Ancora nessun progetto.'));
  inOrdine(projects, projectStates).forEach(nome=>{
    const come = projectStates[nome] || 'fermo';
    const stato = pezzo('button', 'proj-stato is-' + come, STATO_LABEL[come]);
    stato.setAttribute('aria-label', `${nome}: ${STATO_LABEL[come]}. Tocca per cambiare`);
    stato.addEventListener('click', ()=>{ // la riga resta sotto il dito: si riordina alla prossima apertura
      const nuovo = STATI[(STATI.indexOf(projectStates[nome] || 'fermo') + 1) % STATI.length];
      projectStates[nome] = nuovo;
      stato.className = 'proj-stato is-' + nuovo;
      stato.textContent = STATO_LABEL[nuovo];
      stato.setAttribute('aria-label', `${nome}: ${STATO_LABEL[nuovo]}. Tocca per cambiare`);
    });
    lista.append(rigaLista(nome, stato, ()=>{
      projects = projects.filter(p => p !== nome);
      delete projectStates[nome];
      renderProjects();
    }));
  });
}
function renderParole(){
  const lista = $('vocabChips');
  lista.textContent = '';
  if(!parole.length) lista.append(pezzo('p', 'vuoto', 'Ancora nessuna parola.'));
  parole.forEach(p => lista.append(rigaLista(p, null, ()=>{ parole = parole.filter(x => x !== p); renderParole(); })));
}
// Una voce alla volta; incollandone tante con la virgola diventano voci distinte.
function aggiungi(campo, elenco, dopo){
  let nuove = 0;
  campo.value.split(/[,;\n]/).map(s => s.trim()).filter(Boolean).forEach(p=>{
    if(!elenco.some(v => v.toLowerCase() === p.toLowerCase())){ elenco.push(p); nuove++; }
  });
  campo.value = '';
  if(nuove) dopo();
}
const aggiungiProgetti = ()=> aggiungi($('projectAddInput'), projects, renderProjects);
const aggiungiParole = ()=> aggiungi($('vocabAddInput'), parole, renderParole);
[['projectAddBtn', 'projectAddInput', aggiungiProgetti], ['vocabAddBtn', 'vocabAddInput', aggiungiParole]].forEach(([b, c, fai])=>{
  $(b).addEventListener('click', ()=>{ fai(); $(c).focus(); });
  $(c).addEventListener('keydown', e =>{ if(e.key === 'Enter'){ e.preventDefault(); fai(); } });
});

const CAMPI = { apiKey:'apiKeyInput', groqKey:'groqKeyInput', ghToken:'ghTokenInput', ghRepo:'ghRepoInput' };
function comeSono(){
  const s = { vocab:parole.join(', '), projects:projects.slice(), projectStates:{ ...projectStates } };
  for(const k in CAMPI) s[k] = $(CAMPI[k]).value.trim();
  return s;
}
function openSettings(scheda, avviso){
  const s = getSettings(), chiusa = settingsModal.classList.contains('hidden');
  for(const k in CAMPI) $(CAMPI[k]).value = s[k] || '';
  $('projectAddInput').value = $('vocabAddInput').value = '';
  projects = (s.projects || []).slice();
  projectStates = { ...(s.projectStates || {}) };
  parole = s.vocab ? s.vocab.split(',').map(v => v.trim()).filter(Boolean) : [];
  renderProjects();
  renderParole();
  comErano = JSON.stringify(comeSono());
  uscita = false;
  $('avvisoImposta').textContent = avviso || '';
  if(typeof scheda === 'string') mostraScheda(scheda);
  settingsModal.classList.remove('hidden');
  settingsModal.style.pointerEvents = '';
  if(chiusa || inMoto.has(settingsModal)) muovi(settingsModal, [{ opacity:0, transform:'translateY(12px)' }, { opacity:1, transform:'none' }], 220);
}
function closeSettings(){
  if(document.activeElement) document.activeElement.blur();
  const a = muovi(settingsModal, [{ opacity:1, transform:'none' }, { opacity:0, transform:'translateY(12px)' }], 150);
  if(!a){ settingsModal.classList.add('hidden'); return; }
  settingsModal.style.pointerEvents = 'none';
  a.onfinish = ()=> settingsModal.classList.add('hidden');
}
function mostraScheda(nome){
  document.querySelectorAll('.tab').forEach(t=>{
    t.classList.toggle('is-active', t.dataset.tab === nome);
    t.setAttribute('aria-selected', t.dataset.tab === nome);
  });
  document.querySelectorAll('.tab-panel').forEach(p => p.classList.toggle('is-active', p.dataset.panel === nome));
  document.querySelector('.pannelli').scrollTop = 0;
}
document.querySelectorAll('.tab').forEach(t => t.addEventListener('click', ()=> mostraScheda(t.dataset.tab)));
$('settingsBtn').addEventListener('click', ()=>{
  if(recording){ setStatus('Prima ferma la registrazione.'); return; }
  openSettings('progetti');
});
$('closeSettingsBtn').addEventListener('click', ()=>{
  if(!uscita && JSON.stringify(comeSono()) !== comErano){
    uscita = true;
    $('avvisoImposta').textContent = 'Non hai salvato. Tocca ancora la X per uscire lo stesso.';
    return;
  }
  closeSettings();
});
$('saveSettingsBtn').addEventListener('click', ()=>{
  aggiungiProgetti(); // anche quello scritto e non ancora aggiunto col piu'
  aggiungiParole();
  saveSettingsToStorage({ ...getSettings(), ...comeSono() });
  scegliAllInizio();
  disegnaProgetti();
  disegnaBanco();
  setStatus('');
  closeSettings();
  riprova(v => v.chiavi || v.nota.attesa); // le chiavi nuove possono sbloccare quello che era fermo
  trascrivi();
});

// ---------- forza aggiornamento ----------
// Scorciatoia per quando il telefono resta incollato a una versione vecchia:
// butta via service worker e cache, poi ricarica da un indirizzo mai visto.
// NON tocca le impostazioni: chiavi, progetti e vocabolario restano dove sono.
$('forceUpdateBtn').addEventListener('click', async e =>{
  e.currentTarget.textContent = 'Aggiorno…';
  try{
    let avvisi = false; // togliere il service worker spegnerebbe le notifiche: se sono attive si aggiorna e basta
    if('serviceWorker' in navigator){
      const regs = await navigator.serviceWorker.getRegistrations();
      for(const r of regs) if(r.pushManager && await r.pushManager.getSubscription().catch(()=> null)) avvisi = true;
      await Promise.all(regs.map(r => avvisi ? r.update() : r.unregister()));
    }
    if(window.caches){
      // col service worker al suo posto la copia dell'app resta: serve ad aprirla senza rete, e con la rete non si usa
      const keys = (await caches.keys()).filter(k => !(avvisi && k === 'backstage-shell'));
      await Promise.all(keys.map(k => caches.delete(k)));
    }
  }catch(err){
    console.warn(err); // anche se la pulizia fallisce, la ricarica va tentata
  }
  location.replace(location.pathname + '?u=' + Date.now());
});

// ---------- si parte ----------
$('appVersion').textContent = $('appVersionFoot').textContent = APP_VERSION;
scegliAllInizio();
disegnaProgetti();
noteText.value = bozza.testo;
disegnaBanco();
altezzaTesto();
mostraFoto();
renderLog();
if(!getSettings().apiKey) openSettings('chiavi'); // prima apertura: senza chiavi non si fa niente
riprova(v => v.status === 'pending'); // quello rimasto a meta' quando l'app si e' chiusa
trascrivi();

// ---------- service worker ----------
if('serviceWorker' in navigator){
  window.addEventListener('load', ()=>{
    navigator.serviceWorker.register('sw.js').catch(()=>{});
  });
}
