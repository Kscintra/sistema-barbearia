/* NexAgenda PWA — link do CLIENTE (por barbearia, slug na URL).
   Escopo raiz porque o link do cliente é /?b=<slug>, mas o cache e a
   navegação aqui são SÓ do cliente: /painel/, /dono/ e /api/ nunca são
   guardados nem interceptados (os painéis têm service workers próprios,
   mais específicos, que vencem nas rotas deles).
   Push: lembrete diário para agendar; tocar abre o link da barbearia. */
const CACHE = 'nexagenda-cliente-v20261218-2';
const CASCA = [
  '/assets/estilo.css?v=20261218-2',
  '/assets/comum.js?v=20261218-2',
  '/assets/cliente-pwa.js?v=20261218-2',
];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(CASCA)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(nomes => Promise.all(nomes
        .filter(n => n.startsWith('nexagenda-cliente-') && n !== CACHE)
        .map(n => caches.delete(n))))
      .then(() => self.clients.claim())
  );
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;             // dados: rede, nunca cache
  if (url.pathname.startsWith('/painel/') || url.pathname.startsWith('/dono/')) return;
  if (req.headers.has('authorization')) return;
  if (req.mode === 'navigate') {
    if (url.pathname !== '/') return;                      // só o link do cliente
    e.respondWith(
      fetch(req).then(res => {
        if (res.ok) {
          const copia = res.clone();
          caches.open(CACHE).then(c => c.put('/', copia));
        }
        return res;
      }).catch(() => caches.match('/', { ignoreSearch: true }))
    );
    return;
  }
  if (!url.pathname.startsWith('/assets/')) return;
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

self.addEventListener('push', e => {
  let dados = {};
  try { dados = e.data ? e.data.json() : {}; } catch { dados = {}; }
  const titulo = dados.titulo || dados.title || 'Hora de agendar seu horário';
  const opcoes = {
    body: dados.corpo || dados.body || 'Toque para escolher o melhor dia e horário.',
    icon: dados.icon || '/assets/icons/nexagenda-192.png',
    badge: '/assets/icons/favicon-32.png',
    tag: dados.tag || 'lembrete-agendar',
    renotify: true,
    vibrate: [200, 100, 200],
    data: { url: dados.url || '/' },
  };
  e.waitUntil(self.registration.showNotification(titulo, opcoes));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const destino = new URL((e.notification.data && e.notification.data.url) || '/', self.location.origin).href;
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(janelas => {
      for (const janela of janelas) {
        const u = new URL(janela.url);
        if (u.origin === self.location.origin && u.pathname === '/' && 'focus' in janela) {
          if ('navigate' in janela) janela.navigate(destino).catch(() => {});
          return janela.focus();
        }
      }
      return self.clients.openWindow(destino);
    })
  );
});
/* Inscrição trocou: reassina com a mesma chave e avisa a página do
   cliente para registrar de novo no servidor (com slug/WhatsApp dela). */
self.addEventListener('pushsubscriptionchange', e => {
  const chave = e.oldSubscription && e.oldSubscription.options &&
    e.oldSubscription.options.applicationServerKey;
  e.waitUntil((async () => {
    try {
      if (chave) {
        await self.registration.pushManager.subscribe({
          userVisibleOnly: true, applicationServerKey: chave,
        });
      }
    } catch { /* próxima abertura do link tenta de novo */ }
    const janelas = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    janelas.forEach(j => j.postMessage({ tipo: 'push-cliente-inscricao-mudou' }));
  })());
});
