/* NexAgenda PWA — Painel Usuário
   Cache seguro: só a casca estática do painel (HTML de login, CSS/JS
   versionados, manifest e ícones NexAgenda).
   NUNCA guarda /api/, respostas com login/dados, POST, mídia de
   clientes nem qualquer endereço de fora — agendamento, faturamento
   e senhas sempre vêm da rede, na hora. */
const CACHE = 'nexagenda-painel-v20261217-10';
const CASCA = [
  '/painel/',
  '/painel/manifest.webmanifest',
  '/assets/estilo.css?v=20261217-10',
  '/assets/comum.js?v=20261217-10',
  '/assets/pwa.js?v=20261217-10',
  '/assets/icons/nexagenda-192.png?v=20261217-10',
  '/assets/icons/nexagenda-512.png?v=20261217-10',
  '/assets/icons/nexagenda-maskable-512.png?v=20261217-10',
  '/assets/icons/apple-touch-icon.png?v=20261217-10',
];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(CASCA)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(nomes => Promise.all(nomes
        .filter(n => n.startsWith('nexagenda-painel-') && n !== CACHE)
        .map(n => caches.delete(n))))
      .then(() => self.clients.claim())
  );
});
const ehEstatico = url =>
  url.pathname.startsWith('/assets/') ||
  url.pathname === '/painel/manifest.webmanifest';
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;                       // POST etc.: rede, sem cache
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;        // fora do site: rede
  if (url.pathname.startsWith('/api/')) return;           // dados/login: rede, nunca cache
  if (req.headers.has('authorization')) return;           // idem
  if (req.mode === 'navigate') {
    // Página: rede primeiro (versão nova entra na hora); sem internet,
    // abre a casca guardada e o painel mostra o erro de conexão dele.
    e.respondWith(
      fetch(req).then(res => {
        if (res.ok && url.pathname.startsWith('/painel/')) {
          const copia = res.clone();
          caches.open(CACHE).then(c => c.put('/painel/', copia));
        }
        return res;
      }).catch(() => caches.match('/painel/', { ignoreSearch: true }))
    );
    return;
  }
  if (!ehEstatico(url)) return;                           // resto: rede, sem cache
  e.respondWith(
    caches.match(req).then(guardado => guardado || fetch(req).then(res => {
      if (res.ok && res.type === 'basic') {
        const copia = res.clone();
        caches.open(CACHE).then(c => c.put(req, copia));
      }
      return res;
    }))
  );
});
