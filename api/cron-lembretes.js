const { json, erro } = require('./_lib');
const { enviarLembretesDiarios } = require('./_push_cliente');

/* Cron diário da Vercel (vercel.json: 13:00 UTC = 10:00 em Brasília).
   Lembrete push para o cliente que ativou as notificações no link da
   barbearia e ainda não agendou; quem agendou fica pausado por 7 dias
   (regra em api/_push_cliente.js).
   Proteção: a Vercel manda Authorization: Bearer <CRON_SECRET> quando a
   env CRON_SECRET existe. Sem a env, o endpoint se recusa a rodar —
   ninguém de fora dispara lembrete na mão. */
module.exports = async (req, res) => {
  try {
    const segredo = String(process.env.CRON_SECRET || '');
    if (segredo.length < 16)
      return json(res, 503, { ok: false, erro: 'CRON_SECRET não configurado na Vercel (mín. 16 caracteres). Lembrete diário desligado até configurar.' });
    const auth = String((req.headers && req.headers.authorization) || '');
    if (auth !== 'Bearer ' + segredo)
      return json(res, 401, { ok: false, erro: 'Não autorizado' });
    const resultado = await enviarLembretesDiarios();
    return json(res, 200, { ok: true, ...resultado });
  } catch (e) { return erro(res, e); }
};
