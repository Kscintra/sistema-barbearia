const crypto = require('crypto');
const { json, erro } = require('./_lib');
const { aprovarAssinatura, buscarAssinatura, centavos, ErroAssinatura } = require('./_assinatura');

// Webhook genérico de confirmação de pagamento.
//
// IMPORTANTE: a chave Pix estática atual NÃO chama este endpoint. Para a
// liberação automática funcionar de verdade, é preciso ligar um provedor/
// adaptador de pagamento (banco/PSP) que, após confirmar o Pix, envie um
// POST assinado para /api/pagamento-webhook com o formato normalizado:
// {
//   "evento_id": "evt_...",
//   "pagamento_id": "pay_...",
//   "assinatura_id": "<id devolvido no cadastro>",
//   "status": "paid",              // paid|approved|confirmed|payment.paid
//   "valor": 30.00,                // ou "valor_centavos": 3000
//   "moeda": "BRL",
//   "provedor": "nome-do-provedor",
//   "pago_em": "2026-12-16T12:00:00Z"
// }
// Assinatura obrigatória no header:
//   x-pagamento-assinatura: sha256=<HMAC-SHA256 do corpo bruto>
// usando PAGAMENTO_WEBHOOK_SECRET (só na Vercel, nunca no navegador/GitHub).
// Sem esse segredo/provedor, o endpoint fica desligado e nada é liberado
// automaticamente; o botão "Já paguei" também não libera sem esta verificação.

async function lerCorpoBruto(req) {
  if (Buffer.isBuffer(req.rawBody)) return req.rawBody;
  if (typeof req.rawBody === 'string') return Buffer.from(req.rawBody);
  if (Buffer.isBuffer(req.body)) return req.body;
  if (typeof req.body === 'string') return Buffer.from(req.body);
  if (req.body && typeof req.body === 'object' && Object.keys(req.body).length) {
    // Fallback se a plataforma já tiver parseado o JSON: usa a serialização
    // do objeto. O caminho principal continua sendo o corpo bruto acima.
    return Buffer.from(JSON.stringify(req.body));
  }
  const partes = [];
  for await (const parte of req) partes.push(Buffer.isBuffer(parte) ? parte : Buffer.from(parte));
  return Buffer.concat(partes);
}

function assinaturaValida(corpoBruto, header, segredo) {
  const recebida = String(header || '').trim().replace(/^sha256=/i, '').toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(recebida)) return false;
  const esperada = crypto.createHmac('sha256', segredo).update(corpoBruto).digest('hex');
  return crypto.timingSafeEqual(Buffer.from(recebida), Buffer.from(esperada));
}

const primeiro = (...valores) => valores.find(v => v != null && String(v).trim() !== '');

function normalizarEvento(body, headers = {}) {
  const data = body && typeof body.data === 'object' && body.data ? body.data : {};
  const metadata = {
    ...(body && body.metadata && typeof body.metadata === 'object' ? body.metadata : {}),
    ...(data.metadata && typeof data.metadata === 'object' ? data.metadata : {}),
  };
  const valorCentavos = primeiro(body.valor_centavos, body.amount_cents, data.valor_centavos, data.amount_cents);
  const valor = valorCentavos != null
    ? Number(valorCentavos) / 100
    : Number(primeiro(body.valor, body.amount, body.transaction_amount, data.valor, data.amount, data.transaction_amount));
  return {
    assinatura_id: String(primeiro(
      body.assinatura_id, body.external_reference, body.reference,
      data.assinatura_id, data.external_reference, data.reference,
      metadata.assinatura_id, metadata.external_reference,
    ) || ''),
    pagamento_id: String(primeiro(
      body.pagamento_id, body.payment_id, body.transaction_id,
      data.pagamento_id, data.payment_id, data.transaction_id, data.id, body.id,
    ) || ''),
    evento_id: String(primeiro(
      headers['x-event-id'], headers['x-pagamento-evento-id'],
      body.evento_id, body.event_id, body.idempotency_key, data.evento_id, data.event_id,
    ) || ''),
    status: String(primeiro(body.status, body.type, body.event, data.status, data.type) || '')
      .trim().toLowerCase(),
    valor,
    moeda: String(primeiro(body.moeda, body.currency, data.moeda, data.currency) || 'BRL').toUpperCase(),
    provedor: String(primeiro(body.provedor, body.provider, data.provedor, data.provider) || 'webhook').slice(0, 60),
    pago_em: primeiro(body.pago_em, body.paid_at, data.pago_em, data.paid_at) || new Date().toISOString(),
  };
}

const STATUS_PAGO = new Set([
  'paid', 'approved', 'confirmed', 'succeeded', 'success', 'completed',
  'payment.paid', 'payment.approved', 'payment.confirmed', 'pix.paid',
  'pix.approved', 'charge.paid', 'pago', 'aprovado', 'confirmado',
]);

async function handler(req, res) {
  try {
    if (req.method !== 'POST') return json(res, 405, { erro: 'Método não permitido' });

    const segredo = process.env.PAGAMENTO_WEBHOOK_SECRET || process.env.PAYMENT_WEBHOOK_SECRET || '';
    if (String(segredo).length < 16) {
      return json(res, 503, {
        erro: 'Confirmação automática de pagamento não configurada.',
        confirmacao_automatica_disponivel: false,
      });
    }

    const corpoBruto = await lerCorpoBruto(req);
    const headers = req.headers || {};
    const headerAssinatura = headers['x-pagamento-assinatura'] ||
      headers['x-webhook-signature'] || headers['x-signature'];
    if (!assinaturaValida(corpoBruto, headerAssinatura, segredo)) {
      return json(res, 401, { erro: 'Assinatura do webhook inválida.' });
    }

    let body;
    try { body = JSON.parse(corpoBruto.toString('utf8') || '{}'); }
    catch { return json(res, 400, { erro: 'Corpo do webhook inválido.' }); }

    const evento = normalizarEvento(body, headers);
    if (!STATUS_PAGO.has(evento.status)) {
      // Evento válido, mas ainda não é pagamento confirmado: não libera.
      return json(res, 200, { ok: true, ignorado: true, liberado: false, status: evento.status || null });
    }
    if (!evento.assinatura_id || !evento.pagamento_id || !Number.isFinite(evento.valor)) {
      return json(res, 400, { erro: 'Webhook sem assinatura_id, pagamento_id ou valor.' });
    }
    if (evento.moeda !== 'BRL') {
      return json(res, 422, { erro: 'Moeda do pagamento não é BRL. Login não liberado.' });
    }

    const assinatura = await buscarAssinatura(evento.assinatura_id);
    if (!assinatura) return json(res, 404, { erro: 'Assinatura não encontrada.' });
    if (centavos(evento.valor) !== centavos(assinatura.valor)) {
      return json(res, 422, { erro: 'Valor confirmado não confere com o cadastro. Login não liberado.' });
    }

    const resultado = await aprovarAssinatura(evento.assinatura_id, {
      origem: 'webhook',
      provedor: evento.provedor,
      pagamento_id: evento.pagamento_id,
      evento_id: evento.evento_id || evento.pagamento_id,
      valor: evento.valor,
      pago_em: evento.pago_em,
    });
    return json(res, resultado.ja_liberado ? 200 : 201, {
      ok: true,
      liberado: true,
      ja_liberado: !!resultado.ja_liberado,
      assinatura_id: evento.assinatura_id,
      login: resultado.login,
      slug: resultado.slug,
      mensagem: resultado.mensagem,
    });
  } catch (e) {
    if (e instanceof ErroAssinatura) return json(res, e.status, { erro: e.message, codigo: e.codigo });
    return erro(res, e);
  }
}

// Precisa do corpo bruto para conferir o HMAC exatamente como o provedor assinou.
handler.config = { api: { bodyParser: false } };
module.exports = handler;
