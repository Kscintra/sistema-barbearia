const crypto = require('crypto');
const { configChave, salvarConfigChave, whatsappCanonico, VARIAVEIS_WHATS } = require('./_lib');

/* WhatsApp Business Platform (Cloud API oficial da Meta), por barbearia.
   O token NUNCA fica no perfil público nem volta para o navegador: ele é
   guardado em configuracoes numa chave separada, criptografado com
   AES-256-GCM. A chave de criptografia vem só de env do servidor
   (WHATSAPP_ENCRYPTION_SECRET; sem ela, SESSION_SECRET). Sem segredo forte
   no servidor, o sistema se recusa a salvar token em vez de guardar aberto. */

const GRAPH_VERSION_PADRAO = 'v23.0';
const PARAMS_PADRAO = ['nome', 'servico', 'data', 'hora', 'barbearia', 'barbeiro'];
// Aviso ao usuário (master/barbeiro): {cliente} é quem agendou.
const PARAMS_NOVO_AGENDAMENTO_PADRAO = ['cliente', 'servico', 'data', 'hora', 'barbearia', 'barbeiro'];

function segredoCriptografia() {
  const segredo = process.env.WHATSAPP_ENCRYPTION_SECRET || process.env.SESSION_SECRET || '';
  return String(segredo).length >= 16 ? String(segredo) : '';
}
function chaveCriptografia() {
  const segredo = segredoCriptografia();
  if (!segredo) return null;
  return crypto.createHash('sha256').update('barbearia-whatsapp-token:' + segredo).digest();
}
function criptografarToken(token) {
  const chave = chaveCriptografia();
  if (!chave) throw new Error('Servidor sem WHATSAPP_ENCRYPTION_SECRET/SESSION_SECRET forte: token não foi salvo.');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', chave, iv);
  const dados = Buffer.concat([cipher.update(String(token), 'utf8'), cipher.final()]);
  return {
    v: 1,
    iv: iv.toString('base64url'),
    tag: cipher.getAuthTag().toString('base64url'),
    dados: dados.toString('base64url'),
  };
}
function descriptografarToken(cifrado) {
  const chave = chaveCriptografia();
  if (!chave || !cifrado || cifrado.v !== 1) return '';
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', chave, Buffer.from(cifrado.iv, 'base64url'));
    decipher.setAuthTag(Buffer.from(cifrado.tag, 'base64url'));
    return Buffer.concat([
      decipher.update(Buffer.from(cifrado.dados, 'base64url')),
      decipher.final(),
    ]).toString('utf8');
  } catch { return ''; }
}

function normalizarParametrosTemplate(valor) {
  const lista = Array.isArray(valor) ? valor : String(valor || '').split(',');
  const params = lista.map(x => String(x || '').trim().toLowerCase().replace(/[{}]/g, '')).filter(Boolean);
  return params.length ? [...new Set(params)].slice(0, 10) : [...PARAMS_PADRAO];
}
function validarParametrosTemplate(params) {
  return params.every(p => VARIAVEIS_WHATS.includes(p));
}
function normalizarConfigWhatsAppApi(salva) {
  const cfg = salva && typeof salva === 'object' ? salva : {};
  return {
    ativo: cfg.ativo === true,
    phone_number_id: String(cfg.phone_number_id || '').replace(/\D/g, '').slice(0, 30),
    template_confirmacao: String(cfg.template_confirmacao || '').trim().toLowerCase().slice(0, 80),
    template_novo_agendamento: String(cfg.template_novo_agendamento || '').trim().toLowerCase().slice(0, 80),
    template_novo_agendamento_parametros: normalizarParametrosTemplate(
      cfg.template_novo_agendamento_parametros || PARAMS_NOVO_AGENDAMENTO_PADRAO),
    template_idioma: String(cfg.template_idioma || 'pt_BR').trim().slice(0, 10) || 'pt_BR',
    template_parametros: normalizarParametrosTemplate(cfg.template_parametros),
    modo: cfg.modo === 'texto' ? 'texto' : 'template',
    token_cifrado: cfg.token_cifrado && typeof cfg.token_cifrado === 'object' ? cfg.token_cifrado : null,
    ultimo_teste: cfg.ultimo_teste && typeof cfg.ultimo_teste === 'object' ? cfg.ultimo_teste : null,
    ultimo_envio: cfg.ultimo_envio && typeof cfg.ultimo_envio === 'object' ? cfg.ultimo_envio : null,
    ultimo_envio_usuario: cfg.ultimo_envio_usuario && typeof cfg.ultimo_envio_usuario === 'object' ? cfg.ultimo_envio_usuario : null,
    atualizado_em: cfg.atualizado_em || null,
  };
}
const chaveConfigApi = barbeariaId => 'barbearia:' + barbeariaId + ':whatsapp_api';

async function carregarConfigWhatsAppApi(barbeariaId) {
  const salva = barbeariaId ? await configChave(chaveConfigApi(barbeariaId)).catch(() => null) : null;
  return normalizarConfigWhatsAppApi(salva);
}
async function salvarConfigWhatsAppApi(barbeariaId, cfg) {
  const normalizada = { ...normalizarConfigWhatsAppApi(cfg), atualizado_em: new Date().toISOString() };
  await salvarConfigChave(chaveConfigApi(barbeariaId), normalizada);
  return normalizada;
}

// Status seguro para o painel: nunca inclui token nem texto cifrado.
function statusWhatsAppApi(cfgBruta, { detalhado = false } = {}) {
  const cfg = normalizarConfigWhatsAppApi(cfgBruta);
  const tokenConfigurado = !!descriptografarToken(cfg.token_cifrado);
  const camposOk = !!cfg.phone_number_id && (cfg.modo === 'texto' || !!cfg.template_confirmacao);
  const configurado = tokenConfigurado && camposOk;
  const status = {
    configurado,
    ativo: cfg.ativo && configurado,
    token_configurado: tokenConfigurado,
    criptografia_disponivel: !!segredoCriptografia(),
    modo: cfg.modo,
    ultimo_teste: cfg.ultimo_teste,
    ultimo_envio: cfg.ultimo_envio,
    ultimo_envio_usuario: cfg.ultimo_envio_usuario,
    // Aviso ao usuário só sai com template próprio aprovado (modo template)
    // ou texto livre dentro da janela de 24h. Sem isso, fallback honesto:
    // o template de confirmação do cliente NÃO é reaproveitado.
    aviso_usuario_configurado: cfg.ativo && configurado &&
      (cfg.modo === 'texto' || !!cfg.template_novo_agendamento),
    mensagem: !segredoCriptografia()
      ? 'Servidor sem segredo de criptografia configurado.'
      : configurado
        ? (cfg.ativo ? 'API oficial ativa: confirmação automática ao agendar.' : 'API oficial configurada, mas desativada. As mensagens serão geradas para envio pelo WhatsApp.')
        : 'API oficial não configurada. As mensagens serão geradas para envio pelo WhatsApp.',
  };
  if (detalhado) {
    status.phone_number_id = cfg.phone_number_id;
    status.template_confirmacao = cfg.template_confirmacao;
    status.template_idioma = cfg.template_idioma;
    status.template_parametros = cfg.template_parametros;
    status.template_novo_agendamento = cfg.template_novo_agendamento;
    status.template_novo_agendamento_parametros = cfg.template_novo_agendamento_parametros;
  }
  return status;
}

function montarPayloadConfirmacao(cfgBruta, destinatario, vars = {}, mensagemTexto = '', tipo = 'confirmacao') {
  const cfg = normalizarConfigWhatsAppApi(cfgBruta);
  const to = whatsappCanonico(destinatario);
  if (cfg.modo === 'texto') {
    return {
      messaging_product: 'whatsapp', recipient_type: 'individual', to, type: 'text',
      text: { preview_url: false, body: String(mensagemTexto || '').slice(0, 4096) },
    };
  }
  const nomesParametros = tipo === 'novo_agendamento'
    ? cfg.template_novo_agendamento_parametros : cfg.template_parametros;
  const parametros = nomesParametros.map(nome => ({
    type: 'text',
    text: String(vars[nome] == null || vars[nome] === '' ? '-' : vars[nome]).slice(0, 1024),
  }));
  return {
    messaging_product: 'whatsapp', recipient_type: 'individual', to, type: 'template',
    template: {
      name: tipo === 'novo_agendamento' ? cfg.template_novo_agendamento : cfg.template_confirmacao,
      language: { code: cfg.template_idioma },
      ...(parametros.length ? { components: [{ type: 'body', parameters: parametros }] } : {}),
    },
  };
}

function mensagemErroMeta(dados, statusHttp) {
  const erro = dados && dados.error && typeof dados.error === 'object' ? dados.error : {};
  const partes = [
    erro.message || (dados && dados.message) || '',
    erro.code ? 'código ' + erro.code : '',
    erro.error_subcode ? 'subcódigo ' + erro.error_subcode : '',
  ].filter(Boolean);
  return (partes.join(' · ') || ('Meta retornou HTTP ' + statusHttp)).slice(0, 300);
}

async function enviarWhatsAppApi(cfgBruta, destinatario, vars, mensagemTexto, opts = {}) {
  const cfg = normalizarConfigWhatsAppApi(cfgBruta);
  const status = statusWhatsAppApi(cfg);
  if (!status.ativo) {
    return { tentado: false, enviado: false, fallback: true, mensagem: status.mensagem };
  }
  if (opts.tipo === 'novo_agendamento' && cfg.modo !== 'texto' && !cfg.template_novo_agendamento) {
    return { tentado: false, enviado: false, fallback: true,
      mensagem: 'WhatsApp ao usuário não enviado: falta o template de novo agendamento aprovado na Meta (aba WhatsApp). O template de confirmação do cliente não é reaproveitado.' };
  }
  const token = descriptografarToken(cfg.token_cifrado);
  const versao = /^v\d+\.\d+$/.test(process.env.WHATSAPP_GRAPH_VERSION || '')
    ? process.env.WHATSAPP_GRAPH_VERSION : GRAPH_VERSION_PADRAO;
  const fetchImpl = opts.fetchImpl || fetch;
  try {
    const resposta = await fetchImpl(
      'https://graph.facebook.com/' + versao + '/' + encodeURIComponent(cfg.phone_number_id) + '/messages',
      {
        method: 'POST',
        signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(opts.timeout || 8000) : undefined,
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify(montarPayloadConfirmacao(cfg, destinatario, vars, mensagemTexto, opts.tipo || 'confirmacao')),
      });
    const texto = await resposta.text();
    let dados; try { dados = texto ? JSON.parse(texto) : null; } catch { dados = null; }
    if (!resposta.ok) {
      return { tentado: true, enviado: false, fallback: true, mensagem: mensagemErroMeta(dados, resposta.status) };
    }
    const messageId = dados && Array.isArray(dados.messages) && dados.messages[0] && dados.messages[0].id;
    return {
      tentado: true, enviado: true, fallback: false,
      message_id: messageId ? String(messageId).slice(0, 160) : null,
      mensagem: opts.tipo === 'novo_agendamento'
        ? 'Aviso de novo agendamento enviado pelo WhatsApp Business.'
        : 'Confirmação enviada automaticamente pelo WhatsApp Business.',
    };
  } catch (e) {
    return {
      tentado: true, enviado: false, fallback: true,
      mensagem: ('Não consegui falar com a Meta agora: ' + String(e && e.message || 'erro de rede')).slice(0, 300),
    };
  }
}

/* Aviso de novo agendamento ao usuário (master + barbeiro do horário),
   pela mesma API oficial configurada da barbearia. Destinatários são os
   números pessoais salvos de cada usuário (usuarios.telefone), já
   deduplicados e sem o número Business remetente por quem chama.
   Sem API ativa, sem número salvo ou sem template próprio: fallback
   honesto, nada é fingido como enviado. */
async function enviarWhatsAppNovoAgendamento(cfgBruta, destinatarios, vars, mensagemTexto, opts = {}) {
  const cfg = normalizarConfigWhatsAppApi(cfgBruta);
  const status = statusWhatsAppApi(cfg);
  const numeros = [...new Set((destinatarios || [])
    .map(n => whatsappCanonico(n)).filter(n => n.length >= 12 && n.length <= 13))];
  if (!status.ativo) {
    return { tentado: false, enviado: false, enviados: 0, destinatarios: numeros.length,
      fallback: true, mensagem: 'WhatsApp ao usuário não enviado: ' + status.mensagem };
  }
  if (!numeros.length) {
    return { tentado: false, enviado: false, enviados: 0, destinatarios: 0, fallback: true,
      mensagem: 'WhatsApp ao usuário não enviado: master/barbeiro sem número pessoal salvo (Meus horários e serviços → Número para recuperação de senha), ou só com o próprio número Business remetente.' };
  }
  if (cfg.modo !== 'texto' && !cfg.template_novo_agendamento) {
    return { tentado: false, enviado: false, enviados: 0, destinatarios: numeros.length,
      fallback: true,
      mensagem: 'WhatsApp ao usuário não enviado: falta o template de novo agendamento aprovado na Meta (aba WhatsApp). O template de confirmação do cliente não é reaproveitado.' };
  }
  const resultados = await Promise.all(numeros.map(n =>
    enviarWhatsAppApi(cfg, n, vars, mensagemTexto, { ...opts, tipo: 'novo_agendamento' })));
  const enviados = resultados.filter(r => r.enviado).length;
  const primeiroErro = resultados.find(r => !r.enviado);
  return {
    tentado: true, enviado: enviados > 0, enviados, destinatarios: numeros.length,
    fallback: enviados === 0,
    mensagem: enviados
      ? 'Aviso de novo agendamento enviado no WhatsApp de ' + enviados + ' usuário(s).'
      : 'WhatsApp ao usuário não enviado: ' + ((primeiroErro && primeiroErro.mensagem) || 'a Meta recusou o envio.'),
  };
}

async function registrarResultadoWhatsAppApi(barbeariaId, campo, resultado) {
  try {
    const cfg = await carregarConfigWhatsAppApi(barbeariaId);
    cfg[campo] = {
      em: new Date().toISOString(),
      ok: !!resultado.enviado,
      mensagem: String(resultado.mensagem || '').slice(0, 300),
      message_id: resultado.message_id || null,
    };
    await salvarConfigWhatsAppApi(barbeariaId, cfg);
  } catch { /* registro de status nunca quebra agendamento/teste */ }
}

module.exports = {
  PARAMS_PADRAO, PARAMS_NOVO_AGENDAMENTO_PADRAO,
  criptografarToken,
  descriptografarToken,
  normalizarParametrosTemplate,
  validarParametrosTemplate,
  normalizarConfigWhatsAppApi,
  carregarConfigWhatsAppApi,
  salvarConfigWhatsAppApi,
  statusWhatsAppApi,
  montarPayloadConfirmacao,
  enviarWhatsAppApi, enviarWhatsAppNovoAgendamento,
  registrarResultadoWhatsAppApi,
};
