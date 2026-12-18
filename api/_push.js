const crypto = require('crypto');
const { sb, configChave, salvarConfigChave, uuidOk } = require('./_lib');

/* Notificações Web Push (PWA do Painel Usuário), sem dependência externa.
   VAPID (RFC 8292) + payload criptografado aes128gcm (RFC 8291) com o
   crypto nativo do Node. Chaves só de env do servidor:
   - VAPID_PUBLIC_KEY: chave pública (ponto EC P-256 não comprimido,
     65 bytes em base64url) — é pública por natureza e vai ao navegador
     só para assinar a inscrição (applicationServerKey);
   - VAPID_PRIVATE_KEY: escalar privado (32 bytes em base64url) — NUNCA
     sai do servidor, nunca vai ao navegador/GitHub;
   - VAPID_SUBJECT: contato do remetente (mailto:... ou https://...).
   Sem as três envs válidas, push fica desligado e o sistema avisa com
   honestidade (fallback: aviso com o painel aberto + WhatsApp).
   As inscrições (endpoint + chaves do aparelho) ficam em configuracoes,
   chave barbearia:<id>:push_subscriptions, sem migration nova. Endpoint
   de push é uma capacidade de envio: nunca é devolvido ao navegador de
   outro usuário nem aparece em resposta pública. */

const MAX_APARELHOS_NEGOCIO = 30;
const MAX_APARELHOS_USUARIO = 5;
// Só serviços de push conhecidos dos navegadores: a inscrição vem de um
// usuário logado, mas o servidor não deve virar cliente HTTP de endereço
// arbitrário (SSRF) por causa de um endpoint colado/forjado.
const HOSTS_PUSH = [
  'fcm.googleapis.com',
  'android.googleapis.com',
  'updates.push.services.mozilla.com',
  'web.push.apple.com',
];
const SUFIXOS_PUSH = [
  '.push.services.mozilla.com',
  '.push.apple.com',
  '.notify.windows.com',
  '.wns.windows.com',
];

const b64urlParaBuffer = v => {
  const s = String(v || '').trim();
  if (!/^[A-Za-z0-9_-]+={0,2}$/.test(s)) return null;
  try { return Buffer.from(s, 'base64url'); } catch { return null; }
};
const bufferParaB64url = b => Buffer.from(b).toString('base64url');

function chavesVapid() {
  const publicaBruta = String(process.env.VAPID_PUBLIC_KEY || '').trim();
  const privadaBruta = String(process.env.VAPID_PRIVATE_KEY || '').trim();
  const subject = String(process.env.VAPID_SUBJECT || '').trim();
  const publica = b64urlParaBuffer(publicaBruta);
  const privada = b64urlParaBuffer(privadaBruta);
  const subjectOk = /^mailto:[^\s@]+@[^\s@]+\.[^\s@]+$/.test(subject) ||
    /^https:\/\/[^\s]+$/.test(subject);
  const ok = !!publica && publica.length === 65 && publica[0] === 0x04 &&
    !!privada && privada.length === 32 && subjectOk;
  return ok
    ? { configurado: true, publica, privada, publicaB64: bufferParaB64url(publica), subject }
    : { configurado: false, publica: null, privada: null, publicaB64: '', subject: '' };
}
function statusPush() {
  const chaves = chavesVapid();
  return {
    configurado: chaves.configurado,
    // A chave pública é pública por natureza (applicationServerKey).
    chave_publica: chaves.configurado ? chaves.publicaB64 : '',
    mensagem: chaves.configurado
      ? 'Notificações push disponíveis neste servidor. Ative neste aparelho para receber aviso quando alguém agendar.'
      : 'Push ainda não configurado no servidor (faltam as chaves VAPID na Vercel). Por enquanto, o aviso aparece com o painel aberto e pelo WhatsApp, se a API oficial estiver ativa.',
  };
}

function endpointPushValido(endpoint) {
  let url;
  try { url = new URL(String(endpoint || '')); } catch { return null; }
  if (url.protocol !== 'https:' || url.username || url.password) return null;
  const host = url.hostname.toLowerCase();
  if (!HOSTS_PUSH.includes(host) && !SUFIXOS_PUSH.some(s => host.endsWith(s))) return null;
  const texto = url.toString();
  return texto.length <= 2000 ? texto : null;
}
// Inscrição como o navegador entrega (subscription.toJSON()).
function normalizarSubscription(bruta) {
  const sub = bruta && typeof bruta === 'object' ? bruta : {};
  const endpoint = endpointPushValido(sub.endpoint);
  const keys = sub.keys && typeof sub.keys === 'object' ? sub.keys : {};
  const p256dh = b64urlParaBuffer(keys.p256dh);
  const auth = b64urlParaBuffer(keys.auth);
  if (!endpoint || !p256dh || p256dh.length !== 65 || p256dh[0] !== 0x04 ||
      !auth || auth.length < 16 || auth.length > 64) return null;
  return {
    endpoint,
    keys: { p256dh: bufferParaB64url(p256dh), auth: bufferParaB64url(auth) },
    expiration_time: sub.expirationTime || sub.expiration_time || null,
  };
}
const idAparelho = endpoint =>
  crypto.createHash('sha256').update(String(endpoint || '')).digest('hex').slice(0, 32);

const chaveConfigPush = barbeariaId => 'barbearia:' + barbeariaId + ':push_subscriptions';
async function carregarAssinaturasPush(barbeariaId) {
  const salvo = barbeariaId ? await configChave(chaveConfigPush(barbeariaId)).catch(() => null) : null;
  const lista = salvo && Array.isArray(salvo.assinaturas) ? salvo.assinaturas : [];
  return lista.filter(a => a && normalizarSubscription(a) && uuidOk(a.usuario_id))
    .slice(0, MAX_APARELHOS_NEGOCIO);
}
async function salvarAssinaturasPush(barbeariaId, assinaturas) {
  const limpas = (assinaturas || []).slice(0, MAX_APARELHOS_NEGOCIO);
  await salvarConfigChave(chaveConfigPush(barbeariaId), { assinaturas: limpas });
  return limpas;
}
// Registra/atualiza o aparelho do usuário logado (master ou barbeiro).
// Mesmo endpoint de novo só atualiza o dono/papel (aparelho compartilhado).
async function registrarPush(barbeariaId, usuario, barbeiroId, subscriptionBruta, userAgent) {
  const sub = normalizarSubscription(subscriptionBruta);
  if (!sub) return null;
  const agora = new Date().toISOString();
  let lista = await carregarAssinaturasPush(barbeariaId);
  const anterior = lista.find(a => a.endpoint === sub.endpoint);
  lista = lista.filter(a => a.endpoint !== sub.endpoint);
  // Teto por usuário: aparelhos antigos do mesmo usuário saem primeiro.
  const meus = lista.filter(a => a.usuario_id === usuario.id);
  if (meus.length >= MAX_APARELHOS_USUARIO) {
    const excedentes = new Set(meus.slice(0, meus.length - MAX_APARELHOS_USUARIO + 1)
      .map(a => a.endpoint));
    lista = lista.filter(a => !excedentes.has(a.endpoint));
  }
  lista.push({
    id: idAparelho(sub.endpoint),
    endpoint: sub.endpoint,
    keys: sub.keys,
    usuario_id: usuario.id,
    barbeiro_id: barbeiroId || null,
    papel: usuario.papel === 'master' ? 'master' : 'barbeiro',
    user_agent: String(userAgent || '').slice(0, 160),
    criado_em: anterior ? anterior.criado_em : agora,
    atualizado_em: agora,
  });
  await salvarAssinaturasPush(barbeariaId, lista);
  return { aparelhos_usuario: lista.filter(a => a.usuario_id === usuario.id).length };
}
async function removerPush(barbeariaId, usuarioId, endpoint) {
  const lista = await carregarAssinaturasPush(barbeariaId);
  const restantes = lista.filter(a => !(a.endpoint === endpoint && a.usuario_id === usuarioId));
  if (restantes.length !== lista.length) await salvarAssinaturasPush(barbeariaId, restantes);
  return { removido: restantes.length !== lista.length,
    aparelhos_usuario: restantes.filter(a => a.usuario_id === usuarioId).length };
}
async function statusPushUsuario(barbeariaId, usuarioId, endpoint) {
  const lista = await carregarAssinaturasPush(barbeariaId).catch(() => []);
  return {
    ...statusPush(),
    aparelhos_usuario: lista.filter(a => a.usuario_id === usuarioId).length,
    este_aparelho: !!endpoint && lista.some(a => a.endpoint === endpoint && a.usuario_id === usuarioId),
  };
}

/* ---- VAPID (JWT ES256) ---- */
function jwtVapid(endpoint, chaves) {
  const aud = new URL(endpoint).origin;
  const cabecalho = bufferParaB64url(Buffer.from(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const corpo = bufferParaB64url(Buffer.from(JSON.stringify({
    aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: chaves.subject,
  })));
  const dados = cabecalho + '.' + corpo;
  const chavePrivada = crypto.createPrivateKey({
    key: {
      kty: 'EC', crv: 'P-256',
      x: bufferParaB64url(chaves.publica.subarray(1, 33)),
      y: bufferParaB64url(chaves.publica.subarray(33, 65)),
      d: bufferParaB64url(chaves.privada),
    },
    format: 'jwk',
  });
  const assinatura = crypto.sign('sha256', Buffer.from(dados), {
    key: chavePrivada, dsaEncoding: 'ieee-p1363',
  });
  return dados + '.' + bufferParaB64url(assinatura);
}

/* ---- Payload aes128gcm (RFC 8291) ---- */
function criptografarPayloadPush(subscription, payloadTexto) {
  const uaPublica = b64urlParaBuffer(subscription.keys.p256dh);
  const authSecret = b64urlParaBuffer(subscription.keys.auth);
  const ecdh = crypto.createECDH('prime256v1');
  const asPublica = ecdh.generateKeys(); // 65 bytes, não comprimida
  const segredoEcdh = ecdh.computeSecret(uaPublica);
  const infoChave = Buffer.concat([
    Buffer.from('WebPush: info\0', 'utf8'), uaPublica, asPublica,
  ]);
  const ikm = Buffer.from(crypto.hkdfSync('sha256', segredoEcdh, authSecret, infoChave, 32));
  const salt = crypto.randomBytes(16);
  const cek = Buffer.from(crypto.hkdfSync(
    'sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0', 'utf8'), 16));
  const nonce = Buffer.from(crypto.hkdfSync(
    'sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0', 'utf8'), 12));
  const registro = 4096;
  const cabecalho = Buffer.alloc(16 + 4 + 1);
  salt.copy(cabecalho, 0);
  cabecalho.writeUInt32BE(registro, 16);
  cabecalho[20] = asPublica.length;
  // Um registro só (payload curto) + delimitador 0x02 de último registro.
  const claro = Buffer.concat([Buffer.from(String(payloadTexto), 'utf8'), Buffer.from([0x02])]);
  const cipher = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const cifrado = Buffer.concat([cipher.update(claro), cipher.final(), cipher.getAuthTag()]);
  return Buffer.concat([cabecalho, asPublica, cifrado]);
}

async function enviarParaAparelho(assinatura, payload, chaves, opts = {}) {
  const fetchImpl = opts.fetchImpl || fetch;
  const corpo = criptografarPayloadPush(assinatura, JSON.stringify(payload));
  const resposta = await fetchImpl(assinatura.endpoint, {
    method: 'POST',
    signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout
      ? AbortSignal.timeout(opts.timeout || 8000) : undefined,
    headers: {
      Authorization: 'vapid t=' + jwtVapid(assinatura.endpoint, chaves) +
        ', k=' + chaves.publicaB64,
      'Content-Type': 'application/octet-stream',
      'Content-Encoding': 'aes128gcm',
      TTL: String(opts.ttl || 86400),
      Urgency: 'high',
      ...(payload.tag ? { Topic: String(payload.tag).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32) } : {}),
    },
    body: corpo,
  });
  // Consome o corpo para liberar a conexão; nunca expõe endpoint/resposta.
  try { await resposta.text(); } catch {}
  return resposta.status;
}

// Envia para uma lista de aparelhos; 404/410 = inscrição morta (remove).
async function enviarPushParaAssinaturas(barbeariaId, assinaturas, payload, opts = {}) {
  const chaves = chavesVapid();
  if (!chaves.configurado) {
    return { configurado: false, tentado: false, enviados: 0, aparelhos: 0, fallback: true,
      mensagem: statusPush().mensagem };
  }
  const alvos = (assinaturas || []).filter(a => normalizarSubscription(a));
  if (!alvos.length) {
    return { configurado: true, tentado: false, enviados: 0, aparelhos: 0, fallback: true,
      mensagem: 'Nenhum aparelho com notificações ativadas para este aviso. Ative em Meus horários e serviços → Notificações no celular, em cada celular do master/barbeiro.' };
  }
  const resultados = await Promise.all(alvos.map(async a => {
    try {
      const status = await enviarParaAparelho(a, payload, chaves, opts);
      return { endpoint: a.endpoint, status, ok: status >= 200 && status < 300 };
    } catch { return { endpoint: a.endpoint, status: 0, ok: false }; }
  }));
  const mortos = new Set(resultados.filter(r => r.status === 404 || r.status === 410)
    .map(r => r.endpoint));
  if (mortos.size && barbeariaId) {
    try {
      const lista = await carregarAssinaturasPush(barbeariaId);
      await salvarAssinaturasPush(barbeariaId, lista.filter(a => !mortos.has(a.endpoint)));
    } catch { /* limpeza nunca quebra o agendamento */ }
  }
  const enviados = resultados.filter(r => r.ok).length;
  return {
    configurado: true, tentado: true, enviados, aparelhos: alvos.length,
    fallback: enviados === 0,
    mensagem: enviados
      ? 'Notificação push enviada para ' + enviados + ' aparelho(s).'
      : 'Push não entregue agora (aparelho/serviço recusou). O aviso continua no painel aberto e pelo WhatsApp, se a API oficial estiver ativa.',
  };
}

/* Novo agendamento: master recebe de todos; barbeiro, só dos dele.
   Usuário desativado não recebe. Mesmo aparelho nunca recebe dobrado. */
async function enviarPushNovoAgendamento(barbearia, barbeiro, aviso, opts = {}) {
  const chaves = chavesVapid();
  if (!chaves.configurado) {
    return { configurado: false, tentado: false, enviados: 0, aparelhos: 0, fallback: true,
      mensagem: statusPush().mensagem };
  }
  let lista = await carregarAssinaturasPush(barbearia.id).catch(() => []);
  try {
    const usuarios = await sb('usuarios?barbearia_id=eq.' + barbearia.id +
      '&ativo=eq.true&select=id,papel&limit=100');
    const ativos = new Map((usuarios || []).map(u => [u.id, u.papel]));
    lista = lista.filter(a => ativos.has(a.usuario_id))
      .map(a => ({ ...a, papel: ativos.get(a.usuario_id) === 'master' ? 'master' : 'barbeiro' }));
  } catch { /* sem a conferência, usa o papel salvo na inscrição */ }
  const vistos = new Set();
  const alvos = lista.filter(a => {
    const ehAlvo = a.papel === 'master' || (barbeiro && a.barbeiro_id === barbeiro.id);
    if (!ehAlvo || vistos.has(a.endpoint)) return false;
    vistos.add(a.endpoint);
    return true;
  });
  return enviarPushParaAssinaturas(barbearia.id, alvos, {
    titulo: aviso.titulo || 'Novo agendamento',
    corpo: aviso.corpo || '',
    url: '/painel/',
    tag: aviso.tag || 'novo-agendamento',
    agendamento_id: aviso.agendamento_id || null,
  }, opts);
}

// Teste: só aparelhos do próprio usuário logado.
async function enviarPushTeste(barbeariaId, usuarioId, nomeNegocio, opts = {}) {
  const lista = await carregarAssinaturasPush(barbeariaId).catch(() => []);
  return enviarPushParaAssinaturas(barbeariaId,
    lista.filter(a => a.usuario_id === usuarioId),
    { titulo: 'Notificações ativadas ✅',
      corpo: 'Teste do NexAgenda' + (nomeNegocio ? ' · ' + nomeNegocio : '') +
        ': quando alguém agendar, o aviso chega neste celular.',
      url: '/painel/', tag: 'teste-notificacao' }, opts);
}

module.exports = {
  MAX_APARELHOS_NEGOCIO, MAX_APARELHOS_USUARIO,
  chavesVapid, statusPush, endpointPushValido, normalizarSubscription,
  carregarAssinaturasPush, registrarPush, removerPush, statusPushUsuario,
  jwtVapid, criptografarPayloadPush,
  enviarPushParaAssinaturas, enviarPushNovoAgendamento, enviarPushTeste,
  enviarParaAparelho,
};
