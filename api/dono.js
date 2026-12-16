const crypto = require('crypto');
const { sb, auth, hash, slugify, normalizarLogin, configChave, salvarConfigChave, SERVICOS_REAIS, planoAtivo, diasRestantes, hojeSP, config, soDigitos, uuidOk, json, erro } = require('./_lib');

module.exports = async (req, res) => {
  const u = auth(req);
  if (!u || u.papel !== 'dono') return json(res, 401, { erro: 'Acesso restrito ao dono' });
  try {
    const cfg = await config();
    if (req.method === 'GET') {
      const [barbearias, usuarios, pagamentos, codigos, barbeiros] = await Promise.all([
        sb('barbearias?select=*&order=criado_em'),
        sb('usuarios?select=id,nome,login,telefone,papel,ativo,barbearia_id&order=criado_em'),
        sb('pagamentos?select=*&order=pago_em.desc'),
        sb('codigos_vitalicios?select=*&order=criado_em.desc'),
        sb('barbeiros?select=id,barbearia_id,ativo'),
      ]);
      let resets = [], assinaturas = [];
      try {
        const rows = await sb('configuracoes?chave=like.assinatura:*&select=chave,valor');
        assinaturas = (rows || []).map(r => r.valor).filter(x => x && x.status === 'pendente')
          .map(({ senha_hash, ...resto }) => resto).sort((a,b)=>String(b.criado_em).localeCompare(String(a.criado_em)));
      } catch {}
      try { resets = await sb('password_resets?usado=eq.false&expira_em=gt.' + new Date().toISOString() + '&select=telefone,codigo,expira_em,usuario_id&order=criado_em.desc&limit=20'); } catch {}
      const hoje = hojeSP(), mes = hoje.slice(0, 7), ano = hoje.slice(0, 4);
      const soma = f => pagamentos.filter(f).reduce((s, p) => s + Number(p.valor || 0), 0);
      const mensal = [];
      for (let i = 11; i >= 0; i--) {
        const dt = new Date(Date.UTC(Number(ano), Number(mes.slice(5)) - 1 - i, 1));
        const chave = dt.toISOString().slice(0, 7);
        mensal.push({ mes: chave, total: soma(p => String(p.pago_em).startsWith(chave)), pagamentos: pagamentos.filter(p => String(p.pago_em).startsWith(chave)).length });
      }
      const ativas = barbearias.filter(b => planoAtivo(b));
      const previsao = ativas.filter(b => b.plano !== 'vitalicio').reduce((s, b) => {
        const faixa = cfg.faixas[b.limite_barbeiros] || cfg.faixas[1];
        return s + (b.plano === 'anual' ? faixa.anual / 12 : faixa.mensal);
      }, 0);
      return json(res, 200, {
        barbearias: barbearias.map(b => ({
          ...b, ativo: planoAtivo(b), dias_restantes: diasRestantes(b),
          total_barbeiros: barbeiros.filter(x => x.barbearia_id === b.id && x.ativo).length,
        })),
        usuarios, pagamentos, codigos, resets, assinaturas, faixas: cfg.faixas, pix: cfg.pix, whatsapp_renovacao: cfg.whatsapp_renovacao,
        faturamento: {
          mes: soma(p => String(p.pago_em).startsWith(mes)),
          ano: soma(p => String(p.pago_em).startsWith(ano)),
          total: soma(() => true), previsao_proximo_mes: Math.round(previsao * 100) / 100, mensal,
        },
        contadores: {
          total: barbearias.length, ativos: ativas.length, bloqueados: barbearias.length - ativas.length,
          mensais: ativas.filter(b => b.plano === 'mensal').length,
          anuais: ativas.filter(b => b.plano === 'anual').length,
          vitalicios: ativas.filter(b => b.plano === 'vitalicio').length,
          vencendo_7_dias: ativas.filter(b => { const d = diasRestantes(b); return d != null && d <= 7; }).length,
        },
      });
    }
    if (req.method !== 'POST') return json(res, 405, { erro: 'Método não permitido' });
    const d = req.body || {};

    if (d.acao === 'renovar') {
      const b = (await sb('barbearias?id=eq.' + d.barbearia_id + '&select=*'))[0];
      if (!b) return json(res, 404, { erro: 'Sistema não encontrado' });
      const limite = [1, 3, 5].includes(Number(d.limite_barbeiros)) ? Number(d.limite_barbeiros) : (b.limite_barbeiros || 1);
      const plano = d.plano === 'anual' ? 'anual' : 'mensal';
      const valor = (cfg.faixas[limite] || cfg.faixas[1])[plano];
      const base = b.vence_em && String(b.vence_em).slice(0, 10) > hojeSP() && b.plano !== 'vitalicio'
        ? new Date(String(b.vence_em).slice(0, 10) + 'T12:00:00Z') : new Date(hojeSP() + 'T12:00:00Z');
      base.setUTCDate(base.getUTCDate() + (plano === 'anual' ? 365 : 30));
      const vence = base.toISOString().slice(0, 10);
      await sb('barbearias?id=eq.' + b.id, { method: 'PATCH', body: JSON.stringify({ status: 'ativo', plano, limite_barbeiros: limite, vence_em: vence }) });
      await sb('pagamentos', { method: 'POST', body: JSON.stringify({ barbearia_id: b.id, valor, plano }) });
      return json(res, 200, { ok: true, valor, vence_em: vence });
    }
    if (d.acao === 'aprovar_assinatura' || d.acao === 'recusar_assinatura') {
      const pendente = await configChave('assinatura:' + String(d.assinatura_id || ''));
      if (!pendente || pendente.status !== 'pendente') return json(res, 404, { erro: 'Assinatura pendente não encontrada' });
      if (d.acao === 'recusar_assinatura') {
        await salvarConfigChave('assinatura:' + pendente.id, { ...pendente, status: 'recusada' });
        return json(res, 200, { ok: true, mensagem: 'Assinatura recusada.' });
      }
      const limite = [1, 3, 5].includes(Number(pendente.limite_barbeiros)) ? Number(pendente.limite_barbeiros) : 1;
      const plano = pendente.plano === 'anual' ? 'anual' : 'mensal';
      const valor = Number(pendente.valor || (cfg.faixas[limite] || cfg.faixas[1])[plano]);
      const loginNovo = normalizarLogin(pendente.login);
      const slugNovo = slugify(pendente.slug || pendente.nome_barbearia);
      // Só aqui, com pagamento confirmado pelo ADM, login/senha são liberados.
      // Confere duplicidade antes de criar qualquer coisa.
      const [slugExiste, usuariosExistentes] = await Promise.all([
        sb('barbearias?slug=eq.' + encodeURIComponent(slugNovo) + '&select=id,nome&limit=1'),
        sb('usuarios?select=login&limit=500'),
      ]);
      if (slugExiste.length) return json(res, 409, { erro: 'Não aprovei: já existe barbearia com o link "' + slugNovo + '". Recuse o pedido ou ajuste o cadastro.' });
      if ((usuariosExistentes || []).some(x => normalizarLogin(x.login) === loginNovo))
        return json(res, 409, { erro: 'Não aprovei: o login "' + loginNovo + '" já existe. Recuse o pedido ou peça outro login.' });
      const base = new Date(hojeSP() + 'T12:00:00Z');
      base.setUTCDate(base.getUTCDate() + (plano === 'anual' ? 365 : 30));
      const vence = base.toISOString().slice(0, 10);
      const b = (await sb('barbearias', { method: 'POST', body: JSON.stringify({
        nome: pendente.nome_barbearia, slug: slugNovo, whatsapp: pendente.whatsapp,
        plano, limite_barbeiros: limite, status: 'ativo', vence_em: vence }) }))[0];
      try {
        const usr = (await sb('usuarios', { method: 'POST', body: JSON.stringify({
          barbearia_id: b.id, nome: pendente.nome_master, login: loginNovo,
          senha_hash: pendente.senha_hash, telefone: pendente.whatsapp, papel: 'master', ativo: true }) }))[0];
        await sb('barbeiros', { method: 'POST', body: JSON.stringify({ barbearia_id: b.id, usuario_id: usr.id, nome: pendente.nome_master, ativo: true }) });
        await sb('servicos', { method: 'POST', body: JSON.stringify(SERVICOS_REAIS.map(([nome, preco]) =>
          ({ barbearia_id: b.id, nome, preco, duracao_min: 30, ativo: true }))) }).catch(() => null);
        await sb('pagamentos', { method: 'POST', body: JSON.stringify({ barbearia_id: b.id, valor, plano }) });
      } catch (e) {
        // Sem conta parcial: se falhar no meio, apaga a barbearia recém-criada
        // e o pedido continua pendente para o ADM tentar de novo/recusar.
        try { await sb('barbearias?id=eq.' + b.id, { method: 'DELETE' }); } catch {}
        throw e;
      }
      await salvarConfigChave('assinatura:' + pendente.id, { ...pendente, status: 'aprovada', barbearia_id: b.id, aprovada_em: new Date().toISOString() });
      return json(res, 201, { ok: true, barbearia: b, vence_em: vence,
        mensagem: `Pagamento confirmado: ${b.nome} ativa e login master ${loginNovo} liberado. Link do cliente: /?b=${b.slug} · Painel: /painel/` });
    }
    if (d.acao === 'cancelar') { // lixo: só bloqueia, NÃO apaga dados anteriores
      await sb('barbearias?id=eq.' + d.barbearia_id, { method: 'PATCH', body: JSON.stringify({ status: 'cancelado' }) });
      return json(res, 200, { ok: true, mensagem: 'Plano cancelado e sistema bloqueado. Os dados ficam salvos.' });
    }
    if (d.acao === 'gerar_codigo') {
      // Gerar 1 ou mais de uma vez (máx. 20 por vez).
      const quantidade = Math.min(20, Math.max(1, Math.floor(Number(d.quantidade) || 1)));
      const novos = [...new Set(Array.from({ length: quantidade },
        () => 'VIT-' + crypto.randomBytes(4).toString('hex').toUpperCase()))]
        .map(codigo => ({ codigo }));
      const r = await sb('codigos_vitalicios', { method: 'POST', body: JSON.stringify(novos) });
      const codigos = (r || []).map(c => c.codigo);
      return json(res, 201, { ok: true, codigo: codigos[0], codigos,
        mensagem: codigos.length === 1 ? 'Código gerado: ' + codigos[0]
          : codigos.length + ' códigos gerados:\n' + codigos.join('\n') });
    }
    if (d.acao === 'excluir_codigo') {
      // Só apaga código DISPONÍVEL gerado sem querer. Usado/revogado fica
      // no histórico e nunca é apagado por aqui.
      if (!uuidOk(d.id)) return json(res, 400, { erro: 'Código inválido. Atualize a lista e tente de novo.' });
      const c = (await sb('codigos_vitalicios?id=eq.' + d.id + '&select=*'))[0];
      if (!c) return json(res, 404, { erro: 'Código não encontrado. Atualize a lista.' });
      if (c.usado_por) return json(res, 409, { erro: 'Este código já foi usado e não pode ser apagado — ele fica no histórico dos códigos usados.' });
      if (c.revogado) return json(res, 409, { erro: 'Este código está revogado e fica no histórico. Só código disponível pode ser excluído.' });
      // Filtros repetidos no DELETE: se for usado/revogado nesse meio-tempo, não apaga.
      const apagados = await sb('codigos_vitalicios?id=eq.' + c.id + '&usado_por=is.null&revogado=eq.false', { method: 'DELETE' });
      if (!Array.isArray(apagados) || !apagados.length)
        return json(res, 409, { erro: 'Não excluí: o código deixou de estar disponível. Atualize a lista.' });
      return json(res, 200, { ok: true, mensagem: 'Código ' + c.codigo + ' excluído.' });
    }
    if (d.acao === 'revogar_codigo') {
      const c = (await sb('codigos_vitalicios?id=eq.' + d.id + '&select=*'))[0];
      if (!c) return json(res, 404, { erro: 'Código não encontrado' });
      await sb('codigos_vitalicios?id=eq.' + c.id, { method: 'PATCH', body: JSON.stringify({ revogado: true }) });
      if (c.usado_por) await sb('barbearias?id=eq.' + c.usado_por + '&plano=eq.vitalicio', { method: 'PATCH', body: JSON.stringify({ status: 'bloqueado' }) });
      return json(res, 200, { ok: true });
    }
    if (d.acao === 'aplicar_codigo') {
      const c = (await sb('codigos_vitalicios?codigo=eq.' + encodeURIComponent(String(d.codigo || '').trim().toUpperCase()) + '&revogado=eq.false&select=*'))[0];
      if (!c || c.usado_por) return json(res, 400, { erro: 'Código inválido ou já usado' });
      await sb('barbearias?id=eq.' + d.barbearia_id, { method: 'PATCH', body: JSON.stringify({ status: 'ativo', plano: 'vitalicio', vence_em: null }) });
      await sb('codigos_vitalicios?id=eq.' + c.id, { method: 'PATCH', body: JSON.stringify({ usado_por: d.barbearia_id, usado_em: new Date().toISOString() }) });
      return json(res, 200, { ok: true });
    }
    if (d.acao === 'redefinir_senha') {
      if (!uuidOk(d.usuario_id)) return json(res, 400, { erro: 'Não consegui trocar a senha: usuário inválido. Atualize a lista de logins e tente de novo.' });
      if (!d.nova_senha || String(d.nova_senha).length < 4) return json(res, 400, { erro: 'Não consegui trocar a senha: a nova senha precisa ter no mínimo 4 caracteres.' });
      const alvo = (await sb('usuarios?id=eq.' + d.usuario_id + '&select=id,nome,login&limit=1'))[0];
      if (!alvo) return json(res, 404, { erro: 'Não consegui trocar a senha: usuário não encontrado. Atualize a lista de logins e tente de novo.' });
      const atualizado = await sb('usuarios?id=eq.' + alvo.id, { method: 'PATCH', body: JSON.stringify({ senha_hash: hash(d.nova_senha) }) });
      if (!Array.isArray(atualizado) || !atualizado.length)
        return json(res, 409, { erro: 'Não consegui trocar a senha de ' + alvo.nome + ' (' + alvo.login + '). Tente de novo.' });
      return json(res, 200, { ok: true, mensagem: 'Senha de ' + alvo.nome + ' (login ' + alvo.login + ') trocada com sucesso. Passe a nova senha para ele entrar no painel.' });
    }
    if (d.acao === 'cancelar_usuario' || d.acao === 'reativar_usuario') { // só bloqueia o login, dados ficam
      if (!uuidOk(d.usuario_id)) return json(res, 400, { erro: 'Usuário inválido' });
      await sb('usuarios?id=eq.' + d.usuario_id, { method: 'PATCH', body: JSON.stringify({ ativo: d.acao === 'reativar_usuario' }) });
      return json(res, 200, { ok: true });
    }
    if (d.acao === 'criar_barbearia') {
      const nome = String(d.nome || '').trim().replace(/\s+/g, ' ').slice(0, 80);
      const masterNome = String(d.master_nome || '').trim().replace(/\s+/g, ' ').slice(0, 80);
      // Mesmo slugify da busca pública: "João Barbearia" -> "joao-barbearia"
      // (antes o acento virava "-", o link não achava e dava não encontrada).
      const slug = slugify(d.slug || nome);
      const login = normalizarLogin(d.master_login);
      if (!nome || !masterNome || !login || !d.master_senha)
        return json(res, 400, { erro: 'Informe nome do negócio, nome do master e login/senha do master' });
      if (!/^[a-z0-9._-]{3,40}$/.test(login))
        return json(res, 400, { erro: 'Login inválido: use letras, números, ponto, hífen ou underline (mín. 3), sem acento nem espaço' });
      if (String(d.master_senha).length < 4)
        return json(res, 400, { erro: 'Senha temporária do master com no mínimo 4 caracteres' });
      const [slugExiste, usuariosExistentes] = await Promise.all([
        sb('barbearias?slug=eq.' + encodeURIComponent(slug) + '&select=id,nome&limit=1'),
        sb('usuarios?select=login&limit=500'),
      ]);
      if (slugExiste.length) return json(res, 409, { erro: 'Já existe um sistema com o identificador "' + slug + '" (' + slugExiste[0].nome + '). Troque o identificador.' });
      if ((usuariosExistentes || []).some(x => normalizarLogin(x.login) === login))
        return json(res, 409, { erro: 'O login "' + login + '" já existe. Escolha outro login para o master.' });
      const limite = [1, 3, 5].includes(Number(d.limite_barbeiros)) ? Number(d.limite_barbeiros) : 1;
      const b = (await sb('barbearias', { method: 'POST', body: JSON.stringify({
        nome, slug, whatsapp: soDigitos(d.whatsapp) || null,
        plano: 'mensal', limite_barbeiros: limite, status: 'bloqueado', vence_em: null }) }))[0];
      try {
        // Master em toda faixa: único no plano até 1; com equipe nos planos 3/5.
        // Vínculo completo já no cadastro: usuario.barbearia_id + barbeiro + serviços.
        const usr = (await sb('usuarios', { method: 'POST', body: JSON.stringify({
          barbearia_id: b.id, nome: masterNome, login, senha_hash: hash(d.master_senha),
          telefone: soDigitos(d.master_telefone) || null, papel: 'master', ativo: true }) }))[0];
        await sb('barbeiros', { method: 'POST', body: JSON.stringify({ barbearia_id: b.id, usuario_id: usr.id, nome: masterNome, ativo: true }) });
        await sb('servicos', { method: 'POST', body: JSON.stringify(SERVICOS_REAIS.map(([nomeServ, preco]) =>
          ({ barbearia_id: b.id, nome: nomeServ, preco, duracao_min: 30, ativo: true }))) }).catch(() => null);
        return json(res, 201, { ok: true, barbearia: b, login_master: login, link_chat: '/?b=' + b.slug,
          mensagem: 'Sistema criado: ' + b.nome + ' · login master ' + login + ' · link do cliente /?b=' + b.slug +
            '. Nasce bloqueado: renove em Sistemas (ou o master entra no painel e renova) para liberar.' });
      } catch (e) {
        // Sem cadastro parcial/órfão: apaga a barbearia recém-criada (cascade).
        try { await sb('barbearias?id=eq.' + b.id, { method: 'DELETE' }); } catch {}
        throw e;
      }
    }
    if (d.acao === 'salvar_config') {
      const linhas = [];
      if (d.faixas) linhas.push({ chave: 'faixas', valor: d.faixas });
      if (d.pix) linhas.push({ chave: 'pix', valor: String(d.pix) });
      if (d.whatsapp_renovacao) linhas.push({ chave: 'whatsapp_renovacao', valor: soDigitos(d.whatsapp_renovacao) });
      for (const l of linhas)
        await sb('configuracoes', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=representation' }, body: JSON.stringify(l) });
      return json(res, 200, { ok: true });
    }
    return json(res, 400, { erro: 'Ação inválida' });
  } catch (e) { return erro(res, e); }
};
