const crypto = require('crypto');
const { sb, hash, token, planoAtivo, normalizarLogin, resolverVinculoUsuario, telefoneRecuperacao, mesmoWhatsapp, json, erro } = require('./_lib');

module.exports = async (req, res) => {
  if (req.method !== 'POST') return json(res, 405, { erro: 'Método não permitido' });
  try {
    const d = req.body || {};

    if (d.acao === 'esqueci') {
      // Código de 6 dígitos, 10 min, uso único. Sem API oficial do WhatsApp,
      // o dono/master vê o código pendente no painel e envia pelo WhatsApp dele.
      // Aceita o número salvo com/sem DDI e com máscara: "(14) 99999-9999",
      // "14999999999" e "+55 14 99999-9999" acham o mesmo usuário.
      const tel = telefoneRecuperacao(d.telefone);
      if (tel) {
        const usuarios = await sb('usuarios?ativo=eq.true&select=id,telefone&limit=500');
        const achados = (usuarios || []).filter(x => mesmoWhatsapp(x.telefone, tel));
        // Só gera código se o número for de um único usuário ativo
        // (duplicidade antiga não pode recuperar a conta errada).
        const u = achados.length === 1 ? achados[0] : null;
        if (u) {
          const codigo = String(crypto.randomInt(100000, 1000000));
          try {
            await sb('password_resets', { method: 'POST', body: JSON.stringify({ usuario_id: u.id, telefone: tel, codigo, expira_em: new Date(Date.now() + 10 * 60000).toISOString() }) });
          } catch { /* sem migration: dono/master redefine direto no painel */ }
        }
      }
      return json(res, 200, { ok: true, mensagem: 'Se esse número estiver salvo como recuperação, o código fica pendente para envio a esse WhatsApp (vale 10 minutos).' });
    }

    if (d.acao === 'redefinir') {
      const tel = telefoneRecuperacao(d.telefone);
      if (!tel || !d.codigo || !d.nova_senha || String(d.nova_senha).length < 4)
        return json(res, 400, { erro: 'Informe o número de recuperação salvo (com DDD), o código e a nova senha (mín. 4 caracteres)' });
      const resets = await sb('password_resets?usado=eq.false&select=*&order=criado_em.desc&limit=20');
      const r = (resets || []).find(x => mesmoWhatsapp(x.telefone, tel));
      if (!r || new Date(r.expira_em) < new Date()) return json(res, 400, { erro: 'Código expirado. Peça um novo.' });
      if (r.tentativas >= 5) return json(res, 429, { erro: 'Muitas tentativas. Peça um novo código.' });
      if (String(r.codigo) !== String(d.codigo).trim()) {
        await sb('password_resets?id=eq.' + r.id, { method: 'PATCH', body: JSON.stringify({ tentativas: (r.tentativas || 0) + 1 }) });
        return json(res, 400, { erro: 'Código incorreto' });
      }
      // Grava a nova senha (só hash) e já deixa o número canônico salvo.
      await sb('usuarios?id=eq.' + r.usuario_id, { method: 'PATCH', body: JSON.stringify({ senha_hash: hash(d.nova_senha), telefone: tel }) });
      await sb('password_resets?usuario_id=eq.' + r.usuario_id + '&usado=eq.false', { method: 'PATCH', body: JSON.stringify({ usado: true }) });
      return json(res, 200, { ok: true, mensagem: 'Senha redefinida. Entre com a nova senha.' });
    }

    if (!d.login || !d.senha) return json(res, 400, { erro: 'Informe usuário e senha' });
    // Login sem diferenciar maiúsculas: criado "Joao" no ADM entra como "joao".
    const login = normalizarLogin(d.login);
    let candidatos = await sb('usuarios?login=eq.' + encodeURIComponent(login) + '&ativo=eq.true&select=*');
    if (!candidatos.length) {
      const todos = await sb('usuarios?ativo=eq.true&select=*&limit=500');
      candidatos = (todos || []).filter(x => normalizarLogin(x.login) === login);
    }
    const achado = candidatos[0];
    if (!achado || achado.senha_hash !== hash(d.senha)) return json(res, 401, { erro: 'Usuário ou senha incorretos' });
    if (achado.papel === 'dono') {
      return json(res, 200, { token: token(achado), usuario: { id: achado.id, nome: achado.nome, login: achado.login, papel: achado.papel, barbearia_id: null, telefone: achado.telefone } });
    }
    // Repara o vínculo usuário->barbearia (token/banco) antes de emitir a sessão.
    const { usuario: u, barbearia: b } = await resolverVinculoUsuario(achado);
    if (!b) return json(res, 404, { erro: 'Seu login não está vinculado a nenhuma barbearia. Peça ao ADM para conferir o cadastro no Painel ADM > Sistemas/Logins.' });
    // Plano inativo NÃO barra o login: a sessão abre a tela de bloqueio/
    // renovação do painel (agenda/social continuam pausados na API).
    return json(res, 200, {
      token: token(u), plano_ativo: planoAtivo(b), bloqueado: !planoAtivo(b),
      usuario: { id: u.id, nome: u.nome, login: u.login, papel: u.papel, barbearia_id: b.id, telefone: u.telefone },
      barbearia: { nome: b.nome, slug: b.slug }, link_chat: '/?b=' + b.slug, link_painel: '/painel/',
    });
  } catch (e) { return erro(res, e); }
};
