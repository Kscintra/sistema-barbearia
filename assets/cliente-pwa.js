/* NexAgenda — PWA do CLIENTE (link público de cada barbearia).
   - Instalar app: manifest dinâmico por slug (nome/logo do negócio,
     /api/cliente-pwa) + service worker do cliente (/sw-cliente.js).
     Android/Chrome: convite oficial; iPhone: Compartilhar → Adicionar
     à Tela de Início (push no iPhone só pelo app instalado).
   - Ativar notificações: push diário lembrando de agendar. Agendou,
     o servidor pausa por 7 dias (outra semana) — regra no servidor
     (api/_push_cliente.js), aqui só inscreve/desinscreve o aparelho.
   Sem entrada de painel aqui: cliente só agenda, vê horários e loja. */
(function () {
  if (location.pathname !== '/') return;
  var slug = slugAtual();
  var convite = null;
  var cfgPush = null;          // { configurado, chave_publica } da API pública
  var estadoPush = null;       // { este_aparelho, pausado_ate }
  var sincronizado = false;

  var jaInstalado = function () {
    return (window.matchMedia && matchMedia('(display-mode: standalone)').matches) ||
      navigator.standalone === true;
  };
  var ehIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  var pushSuportado = function () {
    return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  };
  var nomeNegocio = function () {
    var el = $('nome-barbearia');
    var perfil = window.__perfilClienteInicial || {};
    return (el && el.textContent.trim()) || perfil.nome || 'barbearia';
  };
  var chaveBytes = function (b64url) {
    var pad = '='.repeat((4 - b64url.length % 4) % 4);
    var base64 = (b64url + pad).replace(/-/g, '+').replace(/_/g, '/');
    var bruto = atob(base64);
    var bytes = new Uint8Array(bruto.length);
    for (var i = 0; i < bruto.length; i++) bytes[i] = bruto.charCodeAt(i);
    return bytes;
  };

  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    convite = e;
    renderizar();
  });
  window.addEventListener('appinstalled', function () { convite = null; renderizar(); });

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', function () {
      navigator.serviceWorker
        .register('/sw-cliente.js', { scope: '/', updateViaCache: 'none' })
        .catch(function () { /* sem PWA neste aparelho: link segue normal */ });
    });
    navigator.serviceWorker.addEventListener('message', function (e) {
      if (e.data && e.data.tipo === 'push-cliente-inscricao-mudou') sincronizar(true);
    });
  }

  function dispensado() {
    var ate = Number(storeGet('clientePwaDispensado:' + slug) || 0);
    return ate > Date.now();
  }
  function dispensar() {
    storeSet('clientePwaDispensado:' + slug, String(Date.now() + 7 * 864e5));
    renderizar();
  }

  function fecharDicaIOS() {
    var d = $('pwa-dica-ios');
    if (d) d.remove();
  }
  function mostrarDicaIOS() {
    if ($('pwa-dica-ios')) return fecharDicaIOS();
    var d = document.createElement('div');
    d.id = 'pwa-dica-ios';
    d.className = 'pwa-dica';
    d.setAttribute('role', 'dialog');
    d.innerHTML =
      '<b>Instalar o app da ' + esc(nomeNegocio()) + ' no iPhone</b>' +
      '<ol><li>Toque em <b>Compartilhar</b> (quadrado com seta ↑) no Safari</li>' +
      '<li>Toque em <b>Adicionar à Tela de Início</b></li>' +
      '<li>Toque em <b>Adicionar</b> — o ícone fica na tela inicial</li>' +
      '<li>Abra pelo ícone e toque em <b>Ativar notificações</b></li></ol>' +
      '<button type="button" class="alt" id="pwa-dica-fechar">Fechar</button>';
    document.body.appendChild(d);
    $('pwa-dica-fechar').addEventListener('click', fecharDicaIOS);
  }

  async function instalar() {
    if (convite) {
      var c = convite;
      convite = null;
      renderizar();
      try { c.prompt(); await c.userChoice; } catch (e) { /* fechou */ }
    } else if (ehIOS) {
      mostrarDicaIOS();
    }
  }

  async function inscricaoAtual() {
    if (!pushSuportado()) return null;
    var reg = await navigator.serviceWorker.ready;
    return reg.pushManager.getSubscription();
  }

  // Endpoint atual para o agendamento pausar o lembrete deste aparelho.
  window.ClientePWA = {
    endpointAtual: async function () {
      try {
        var sub = await inscricaoAtual();
        return sub ? sub.endpoint : null;
      } catch (e) { return null; }
    },
    // Depois de agendar: confirma a pausa no servidor (o agendamento já
    // pausa pelo WhatsApp/endpoint; isto cobre inscrição refeita).
    aposAgendar: function () { sincronizar(true); },
    renderizar: renderizar,
  };

  async function carregarCfg() {
    if (cfgPush) return cfgPush;
    try {
      var dados = (typeof S !== 'undefined' && S && S.notificacoes_cliente) || null;
      if (dados) { cfgPush = dados; return cfgPush; }
    } catch (e) {}
    var r = await api('/api/publico', { acao: 'push_cliente_status', slug: slug }, null, { silencioso: true })
      .catch(function () { return [null, null]; });
    if (r[0] && r[0].ok && r[1]) {
      cfgPush = r[1].notificacoes_cliente || null;
      estadoPush = cfgPush;
    }
    return cfgPush;
  }

  async function sincronizar(forcar) {
    if (sincronizado && !forcar) return;
    try {
      var cfg = await carregarCfg();
      if (!cfg || !cfg.configurado || !pushSuportado()) return;
      if (Notification.permission !== 'granted') return;
      var sub = await inscricaoAtual();
      if (!sub) return;
      sincronizado = true;
      var r = await api('/api/publico', {
        acao: 'push_cliente_ativar', slug: slug, subscription: sub.toJSON(),
        whatsapp: storeGet('clienteWhats') || '', nome: storeGet('clienteNome') || '',
      }, null, { silencioso: true }).catch(function () { return [null, null]; });
      if (r[0] && r[0].ok && r[1]) estadoPush = r[1].notificacoes_cliente || estadoPush;
      renderizar();
    } catch (e) { /* próxima abertura tenta de novo */ }
  }

  function mensagem(html, tipo) {
    var el = $('cliente-pwa-msg');
    if (el) el.innerHTML = html ? '<div class="' + (tipo || 'aviso') + '">' + html + '</div>' : '';
  }

  async function ativar(btn) {
    var restaurar = typeof botaoOcupado === 'function' ? botaoOcupado(btn, 'Ativando…') : function () {};
    try {
      var cfg = await carregarCfg();
      if (!cfg || !cfg.configurado || !cfg.chave_publica) {
        restaurar('Ativar notificações');
        return mensagem('Notificações ainda não configuradas neste servidor. Tente de novo mais tarde.', 'erro');
      }
      if (!pushSuportado()) {
        restaurar('Ativar notificações');
        if (ehIOS && !jaInstalado()) { mostrarDicaIOS(); return mensagem('No iPhone, instale o app primeiro e abra pelo ícone para ativar.', 'aviso'); }
        return mensagem('Este navegador não suporta notificação. Use o app instalado (Android/Chrome ou iPhone pela Tela de Início).', 'erro');
      }
      var permissao = await Notification.requestPermission();
      if (permissao !== 'granted') {
        restaurar('Ativar notificações');
        return mensagem('Notificações não permitidas. Libere nas configurações do navegador/app e toque de novo.', 'erro');
      }
      var reg = await navigator.serviceWorker.ready;
      var sub = await reg.pushManager.getSubscription();
      if (sub) {
        var atual = sub.options && sub.options.applicationServerKey
          ? new Uint8Array(sub.options.applicationServerKey) : null;
        var esperada = chaveBytes(cfg.chave_publica);
        var igual = atual && atual.length === esperada.length &&
          atual.every(function (v, i) { return v === esperada[i]; });
        if (!igual) { await sub.unsubscribe().catch(function () {}); sub = null; }
      }
      if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: chaveBytes(cfg.chave_publica) });
      var r = await api('/api/publico', {
        acao: 'push_cliente_ativar', slug: slug, subscription: sub.toJSON(),
        whatsapp: storeGet('clienteWhats') || '', nome: storeGet('clienteNome') || '',
      });
      if (!r[0].ok) {
        restaurar('Ativar notificações');
        return mensagem(esc((r[1] && r[1].erro) || 'Não consegui ativar agora. Tente de novo.'), 'erro');
      }
      estadoPush = r[1].notificacoes_cliente || { este_aparelho: true };
      sincronizado = true;
      renderizar();
      mensagem('✅ Notificações ativadas! Todo dia eu te lembro de agendar — quando você agendar, paro e só volto na outra semana.', 'ok');
    } catch (e) {
      restaurar('Ativar notificações');
      mensagem('Não consegui ativar agora. Tente de novo.', 'erro');
    }
  }

  async function desativar(btn) {
    var restaurar = typeof botaoOcupado === 'function' ? botaoOcupado(btn, 'Desativando…') : function () {};
    try {
      var sub = await inscricaoAtual();
      if (sub) {
        await api('/api/publico', { acao: 'push_cliente_desativar', slug: slug, endpoint: sub.endpoint },
          null, { silencioso: true }).catch(function () {});
        await sub.unsubscribe().catch(function () {});
      }
      estadoPush = { este_aparelho: false };
      sincronizado = false;
      renderizar();
      mensagem('Notificações desativadas neste aparelho.', 'ok');
    } catch (e) {
      restaurar('Desativar notificações');
      mensagem('Não consegui desativar agora. Tente de novo.', 'erro');
    }
  }

  function renderizar() {
    var caixa = $('cliente-pwa');
    if (!caixa) return;
    var instalado = jaInstalado();
    var podeInstalar = !instalado && (convite || ehIOS);
    var ativo = !!(estadoPush && estadoPush.este_aparelho) ||
      (pushSuportado() && Notification.permission === 'granted' && sincronizado);
    if (dispensado() && !ativo) { caixa.innerHTML = ''; return; }
    if (!podeInstalar && !pushSuportado() && !ehIOS) { caixa.innerHTML = ''; return; }
    var pausado = estadoPush && estadoPush.pausado_ate &&
      new Date(estadoPush.pausado_ate).getTime() > Date.now();
    caixa.innerHTML =
      '<section class="card cliente-pwa-card">' +
      '<div class="cliente-pwa-texto"><b>📲 App da ' + esc(nomeNegocio()) + '</b>' +
      '<p class="mut">' + (ativo
        ? (pausado
          ? '✅ Notificações ativadas. Você já agendou — só te lembro de novo na outra semana.'
          : '✅ Notificações ativadas. Todo dia eu te lembro de agendar seu horário.')
        : 'Instale o app e ative as notificações: todo dia eu te lembro de agendar. Agendou, eu paro e só volto na outra semana.') +
      '</p><div id="cliente-pwa-msg"></div></div>' +
      '<div class="cliente-pwa-acoes">' +
      (podeInstalar ? '<button type="button" id="cliente-pwa-instalar">Instalar app</button>' : '') +
      (ativo
        ? '<button type="button" class="alt" id="cliente-pwa-desativar">Desativar notificações</button>'
        : '<button type="button" id="cliente-pwa-ativar">Ativar notificações</button>') +
      (!ativo ? '<button type="button" class="alt" id="cliente-pwa-agora-nao">Agora não</button>' : '') +
      '</div></section>';
    var bi = $('cliente-pwa-instalar');
    if (bi) bi.addEventListener('click', instalar);
    var ba = $('cliente-pwa-ativar');
    if (ba) ba.addEventListener('click', function () { ativar(ba); });
    var bd = $('cliente-pwa-desativar');
    if (bd) bd.addEventListener('click', function () { desativar(bd); });
    var bn = $('cliente-pwa-agora-nao');
    if (bn) bn.addEventListener('click', dispensar);
  }

  function iniciar() {
    renderizar();
    carregarCfg().then(function () { renderizar(); sincronizar(false); });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar);
  else iniciar();
})();
