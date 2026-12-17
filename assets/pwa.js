/* NexAgenda PWA — só nos painéis (usuário e ADM), nunca no link do cliente.
   Registra o service worker do próprio painel e mostra o botão
   "Instalar app" quando o aparelho oferece a instalação:
   - Android/Chrome: usa o convite oficial (beforeinstallprompt);
   - iPhone/iPad (Safari não tem convite): botão abre o passo a passo
     Compartilhar → Adicionar à Tela de Início.
   Já instalado (abrindo pelo ícone), o botão some. */
(function () {
  var m = location.pathname.match(/^\/(painel|dono)(\/|$)/);
  if (!m) return;
  var painel = m[1];
  var nomeApp = painel === 'dono' ? 'NexAgenda ADM' : 'NexAgenda Usuário';
  var convite = null;

  var jaInstalado = function () {
    return (window.matchMedia && matchMedia('(display-mode: standalone)').matches) ||
      navigator.standalone === true;
  };
  var ehIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

  function botao() { return document.getElementById('btn-instalar-pwa'); }
  function atualizarBotao() {
    var b = botao();
    if (!b) return;
    b.hidden = jaInstalado() || !(convite || ehIOS);
  }

  // O convite pode chegar antes de a página terminar de montar:
  // guarda aqui e o botão aparece assim que existir no topo.
  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    convite = e;
    atualizarBotao();
  });
  window.addEventListener('appinstalled', function () {
    convite = null;
    atualizarBotao();
    fecharDicaIOS();
  });

  function fecharDicaIOS() {
    var d = document.getElementById('pwa-dica-ios');
    if (d) d.remove();
  }
  function mostrarDicaIOS() {
    if (document.getElementById('pwa-dica-ios')) return fecharDicaIOS();
    var d = document.createElement('div');
    d.id = 'pwa-dica-ios';
    d.className = 'pwa-dica';
    d.setAttribute('role', 'dialog');
    d.innerHTML =
      '<b>Instalar o ' + nomeApp + ' no iPhone</b>' +
      '<ol><li>Toque em <b>Compartilhar</b> (quadrado com seta ↑) no Safari</li>' +
      '<li>Toque em <b>Adicionar à Tela de Início</b></li>' +
      '<li>Toque em <b>Adicionar</b> — o ícone NexAgenda fica na tela inicial</li></ol>' +
      '<button type="button" class="alt" id="pwa-dica-fechar">Fechar</button>';
    document.body.appendChild(d);
    document.getElementById('pwa-dica-fechar').addEventListener('click', fecharDicaIOS);
  }

  async function instalar() {
    if (convite) {
      var c = convite;
      convite = null; // o convite só pode ser usado uma vez
      atualizarBotao();
      try { c.prompt(); await c.userChoice; } catch (e) { /* usuário fechou */ }
    } else if (ehIOS) {
      mostrarDicaIOS();
    }
  }

  function ligarBotao() {
    var b = botao();
    if (b && !b.dataset.pwaLigado) {
      b.dataset.pwaLigado = '1';
      b.addEventListener('click', instalar);
    }
    atualizarBotao();
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', ligarBotao);
  } else {
    ligarBotao();
  }

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', function () {
      navigator.serviceWorker
        .register('/' + painel + '/sw.js', { scope: '/' + painel + '/', updateViaCache: 'none' })
        .catch(function () { /* sem PWA neste aparelho: painel segue normal */ });
    });
  }
})();
