const crypto = require('crypto');
const { sb, hash, token, planoAtivo, soDigitos, json, erro } = require('./_lib');

module.exports = async (req, res) => {
  if (req.method !== 'POST') return json(res, 405, { erro: 'Método não permitido' });
  try {
    const d = req.body || {};

    if (d.acao === 'esqueci') {
      // Código de 6 dígitos, 10 min, uso único. Sem API oficial do WhatsApp,
      // o dono/master vê o código pendente no painel e envia pelo WhatsApp dele.
      const tel = soDigitos(d.telefone);
      if (tel.length >= 10) {
        const u = (await sb('usuarios?telefone=eq.' + tel + '&ativo=eq.true&select=id'))[0];
        if (u) {
          const codigo = String(crypto.randomInt(100000, 1000000));
          try {
            await sb('password_resets', { method: 'POST', body: JSON.stringify({ usuario_id: u.id, telefone: tel, codigo, expira_em: new Date(Date.now() + 10 * 60000).toISOString() }) });
          } catch { /* sem migration: dono/master redefine direto no painel */ }
        }
      }
      return json(res, 200, { ok: true, mensagem: 'Se o telefone estiver cadastrado, você receberá um código de recuperação pelo WhatsApp.' });
    }

    if (d.acao === 'redefinir') {
      const tel = soDigitos(d.telefone);
      if (!tel || !d.codigo || !d.nova_senha || String(d.nova_senha).length < 4)
        return json(res, 400, { erro: 'Informe telefone, código e nova senha (mín. 4 caracteres)' });
      const r = (await sb('password_resets?telefone=eq.' + tel + '&usado=eq.false&select=*&order=criado_em.desc&limit=1'))[0];
      if (!r || new Date(r.expira_em) < new Date()) return json(res, 400, { erro: 'Código expirado. Peça um novo.' });
      if (r.tentativas >= 5) return json(res, 429, { erro: 'Muitas tentativas. Peça um novo código.' });
      if (String(r.codigo) !== String(d.codigo).trim()) {
        await sb('password_resets?id=eq.' + r.id, { method: 'PATCH', body: JSON.stringify({ tentativas: (r.tentativas || 0) + 1 }) });
        return json(res, 400, { erro: 'Código incorreto' });
      }
      await sb('usuarios?id=eq.' + r.usuario_id, { method: 'PATCH', body: JSON.stringify({ senha_hash: hash(d.nova_senha) }) });
      await sb('password_resets?id=eq.' + r.id, { method: 'PATCH', body: JSON.stringify({ usado: true }) });
      return json(res, 200, { ok: true, mensagem: 'Senha redefinida. Entre com a nova senha.' });
    }

    if (!d.login || !d.senha) return json(res, 400, { erro: 'Informe usuário e senha' });
    const u = (await sb('usuarios?login=eq.' + encodeURIComponent(String(d.login).trim()) + '&ativo=eq.true&select=*'))[0];
    if (!u || u.senha_hash !== hash(d.senha)) return json(res, 401, { erro: 'Usuário ou senha incorretos' });
    if (u.papel !== 'dono') {
      const b = (await sb('barbearias?id=eq.' + u.barbearia_id + '&select=*'))[0];
      if (!planoAtivo(b)) return json(res, 403, { erro: 'Plano inativo. Renove para entrar.', bloqueado: true });
    }
    return json(res, 200, { token: token(u), usuario: { id: u.id, nome: u.nome, login: u.login, papel: u.papel, barbearia_id: u.barbearia_id, telefone: u.telefone } });
  } catch (e) { return erro(res, e); }
};
