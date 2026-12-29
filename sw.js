// Strategia: NETWORK-FIRST.
// Si prova sempre la rete: così ogni modifica caricata su GitHub arriva subito,
// senza dover ricordarsi di cambiare il numero di versione della cache.
// La cache serve solo come rete di sicurezza quando il telefono è offline.
const CACHE_NAME = 'backstage-shell';
const SHELL_FILES = ['./', './index.html', './style.css', './app.js', './manifest.json',
  './scelte.css', './scelte.js'];
// Le foto delle scelte gia' scaricate (scelte.js): non si buttano a ogni versione.
const FOTO_CACHE = 'backstage-foto';

self.addEventListener('install', (event)=>{
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => cache.addAll(SHELL_FILES))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event)=>{
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE_NAME && k !== FOTO_CACHE).map(k => caches.delete(k)))
    )
  );
  self.clients.claim();
});

// ---------- notifiche ----------
// Le manda il PC (avvisa.py). Dentro c'e' solo un numero: il testo si scrive qui e resta generico.
// iOS vuole che ogni messaggio mostri qualcosa, sennò toglie il permesso: si mostra anche se il numero non si legge.
self.addEventListener('push', (event)=>{
  let d = {};
  try{ d = event.data.json() || {}; }catch(e){ /* messaggio vuoto o rovinato */ }
  const n = Number.isInteger(d.n) && d.n > 0 ? d.n : 0;
  const titolo = d.prova ? 'Le notifiche funzionano' : n === 1 ? 'Una scelta nuova' : n ? `${n} scelte nuove` : 'Scelte nuove';
  event.waitUntil(self.registration.showNotification(titolo, { icon:'icon-192.png', tag:'scelte-' + (d.giro || 'x') }));
});

self.addEventListener('notificationclick', (event)=>{
  event.notification.close();
  event.waitUntil((async ()=>{
    const aperte = await self.clients.matchAll({ type:'window', includeUncontrolled:true });
    if(!aperte.length) return self.clients.openWindow('./index.html#scelte');
    aperte[0].postMessage('scelte');
    return aperte[0].focus();
  })());
});

self.addEventListener('fetch', (event)=>{
  const req = event.request;

  // Tocchiamo solo i file di questa app: le chiamate a Groq, Claude e GitHub
  // devono passare intatte (sono POST e su altri domini).
  if(req.method !== 'GET') return;
  if(new URL(req.url).origin !== self.location.origin) return;

  // cache:'no-store' salta anche la cache HTTP del browser: senza questo il
  // telefono "va in rete" ma si riprende la propria copia scaduta di recente,
  // e le modifiche appena pubblicate non arrivano per una decina di minuti.
  event.respondWith(
    fetch(req, { cache: 'no-store' })
      .then(res => {
        // Copia aggiornata in cache per il prossimo avvio offline.
        const copy = res.clone();
        caches.open(CACHE_NAME).then(cache => cache.put(req, copy));
        return res;
      })
      .catch(() => caches.match(req)) // offline: si usa l'ultima versione salvata
  );
});
