// Guarda la página para poder abrirla sin internet. Con internet usa siempre la versión más nueva.
const COPIA = 'biblioteca-1', ARCHIVOS = ['./', 'estilo.css', 'config.js', 'texto.js', 'app.js', 'pdf.min.js', 'pdf.worker.min.js'];
addEventListener('install', e => { skipWaiting(); e.waitUntil(caches.open(COPIA).then(c => c.addAll(ARCHIVOS))) });
addEventListener('activate', e => e.waitUntil(clients.claim()));
addEventListener('fetch', e => {
  const u = new URL(e.request.url), raiz = new URL('./', location).pathname;
  if (e.request.method !== 'GET' || u.origin !== location.origin || !u.pathname.startsWith(raiz)) return;
  e.respondWith(fetch(e.request).then(r => { if (r.ok) { const k = r.clone(); caches.open(COPIA).then(c => c.put(e.request, k)) } return r }).catch(async () => await caches.match(e.request, { ignoreSearch: true }) || await caches.match('./')));
});
