/* NexAgenda PWA — Painel Usuário
   Cache seguro: só a casca estática do painel (HTML de login, CSS/JS
   versionados, manifest e ícones NexAgenda).
   NUNCA guarda /api/, respostas com login/dados, POST, mídia de
   clientes nem qualquer endereço de fora — agendamento, faturamento
   e senhas sempre vêm da rede, na hora. */
const CACHE = 'nexagenda-painel-v20261217-21';
const CASCA = [
  '/painel/',
  '/painel/manifest.webmanifest',
  '/assets/estilo.css?v=20261217-21',
  '/assets/comum.js?v=20261217-21',
  '/assets/pwa.js?v=20261217-21',
  '/assets/icons/nexagenda-192.png?v=20261217-21',
  '/assets/icons/nexagenda-512.png?v=20261217-21',
  '/assets/icons/nexagenda-maskable-512.png?v=20261217-21',
  '/assets/icons/apple-touch-icon.png?v=20261217-21',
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

/* Notificações push de novo agendamento (Web Push/VAPID).
   O payload vem criptografado do servidor; aqui só mostra o aviso e,
   ao tocar, abre/foca o Painel Usuário. Sem payload legível, mostra um
   aviso genérico (o navegador exige mostrar algo em push visível). */
self.addEventListener('push', e => {
  let dados = {};
  try { dados = e.data ? e.data.json() : {}; } catch { dados = {}; }
  const titulo = dados.titulo || dados.title || 'Novo agendamento';
  const opcoes = {
    body: dados.corpo || dados.body || 'Alguém agendou um horário. Toque para abrir a agenda.',
    icon: '/assets/icons/nexagenda-192.png',
    badge: '/assets/icons/favicon-32.png',
    tag: dados.tag || 'novo-agendamento',
    renotify: true,
    vibrate: [200, 100, 200],
    data: { url: dados.url || '/painel/', agendamento_id: dados.agendamento_id || null },
  };
  e.waitUntil(self.registration.showNotification(titulo, opcoes));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const destino = new URL((e.notification.data && e.notification.data.url) || '/painel/', self.location.origin).href;
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(janelas => {
      for (const janela of janelas) {
        if (janela.url.startsWith(self.location.origin + '/painel/') && 'focus' in janela) {
          if ('navigate' in janela) janela.navigate(destino).catch(() => {});
          return janela.focus();
        }
      }
      return self.clients.openWindow(destino);
    })
  );
});
/* O navegador trocou a inscrição: tenta reassinar com a mesma chave e
   avisa as janelas abertas do painel para registrarem de novo no servidor
   (o token de login fica só na página, nunca no service worker). Se o
   painel estiver fechado, a próxima abertura sincroniza sozinha. */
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
    } catch { /* próxima abertura do painel tenta de novo */ }
    const janelas = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    janelas.forEach(j => j.postMessage({ tipo: 'push-inscricao-mudou' }));
  })());
});
