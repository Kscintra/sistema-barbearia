const crypto = require('crypto');
const { sb, auth, hash, slugify, normalizarLogin, configChave, salvarConfigChave, SERVICOS_REAIS, planoAtivo, diasRestantes, hojeSP, config, soDigitos, telefoneRecuperacao, telefoneRecuperacaoEmUso, uuidOk, json, erro } = require('./_lib');
const { aprovarAssinatura, ErroAssinatura, trocarEstadoAssinatura } = require('./_assinatura');

module.exports = async (req, res) => {
  const u = auth(req);
  if (!u || u.papel !== 'dono') return json(res, 401, { erro: 'Acesso restrito ao dono' });
  try {
    if (req.method === 'GET') {
      const [cfg, barbearias, usuarios, pagamentos, codigos, barbeiros, rowsAssinaturas, resets] = await Promise.all([
        config(),
        sb('barbearias?select=id,nome,slug,whatsapp,plano,limite_barbeiros,status,vence_em,criado_em&order=criado_em'),
        sb('usuarios?select=id,nome,login,telefone,papel,ativo,barbearia_id&order=criado_em'),
        sb('pagamentos?select=id,barbearia_id,valor,plano,pago_em&order=pago_em.desc'),
        sb('codigos_vitalicios?select=id,codigo,usado_por,usado_em,revogado,criado_em&order=criado_em.desc'),
        sb('barbeiros?select=id,barbearia_id,ativo'),
        sb('configuracoes?chave=like.assinatura:*&select=chave,valor').catch(() => []),
        sb('password_resets?usado=eq.false&expira_em=gt.' + new Date().toISOString() + '&select=telefone,codigo,expira_em,usuario_id&order=criado_em.desc&limit=20').catch(() => []),
      ]);
      const assinaturas = (rowsAssinaturas || []).map(r => r.valor).filter(x => x && ['pendente', 'processando_pagamento'].includes(x.status))
        .map(({ senha_hash, ...resto }) => resto).sort((a,b)=>String(b.criado_em).localeCompare(String(a.criado_em)));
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
        usuario: (usuarios || []).find(x => x.id === u.id) || null,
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
    const cfg = await config();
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
      if (!pendente) return json(res, 404, { erro: 'Assinatura pendente não encontrada' });
      if (d.acao === 'recusar_assinatura') {
        if (pendente.status !== 'pendente')
          return json(res, 409, { erro: 'Não recusei: esta assinatura já está sendo liberada ou já foi concluída.' });
        const recusada = await trocarEstadoAssinatura(pendente, 'pendente', { status: 'recusada' });
        if (!recusada) return json(res, 409, { erro: 'Não recusei: o pagamento acabou de ser confirmado ou a liberação já começou.' });
        return json(res, 200, { ok: true, mensagem: 'Assinatura recusada.' });
      }
      try {
        // Mesma liberação do webhook: trava de estado impede ADM + webhook
        // de criarem a conta duas vezes. ADM continua como alternativa no
        // Pix manual sem confirmação automática.
        const resultado = await aprovarAssinatura(pendente.id, { cfg, origem: 'adm' });
        return json(res, resultado.ja_liberado ? 200 : 201, {
          ok: true,
          liberado: true,
          ja_liberado: !!resultado.ja_liberado,
          barbearia: resultado.barbearia || null,
          vence_em: resultado.vence_em || null,
          mensagem: resultado.mensagem,
        });
      } catch (e) {
        if (e instanceof ErroAssinatura) return json(res, e.status, { erro: e.message, codigo: e.codigo });
        throw e;
      }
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
    if (d.acao === 'trocar_meu_login') {
      // Troca só o login do próprio dono logado, mantendo a senha atual
      // (senha_hash não é tocado). Exige a senha atual como confirmação.
      const atual = String(d.senha_atual || '');
      const novoLogin = normalizarLogin(d.novo_login);
      if (!atual) return json(res, 400, { erro: 'Não troquei o usuário: informe a senha atual para confirmar.' });
      if (!/^[a-z0-9._-]{3,40}$/.test(novoLogin))
        return json(res, 400, { erro: 'Não troquei o usuário: use letras, números, ponto, hífen ou underline (mín. 3), sem acento nem espaço.' });
      if (!uuidOk(u.id)) return json(res, 401, { erro: 'Sessão inválida. Saia e entre de novo no Painel ADM.' });
      const dono = (await sb('usuarios?id=eq.' + u.id + '&papel=eq.dono&ativo=eq.true&select=id,nome,login,senha_hash&limit=1'))[0];
      if (!dono) return json(res, 404, { erro: 'Não troquei o usuário: usuário ADM não encontrado. Saia e entre de novo.' });
      const hashAtual = hash(atual);
      const confere = dono.senha_hash && dono.senha_hash.length === hashAtual.length &&
        crypto.timingSafeEqual(Buffer.from(dono.senha_hash), Buffer.from(hashAtual));
      if (!confere) return json(res, 401, { erro: 'Não troquei o usuário: a senha atual está incorreta.' });
      if (normalizarLogin(dono.login) === novoLogin)
        return json(res, 200, { ok: true, login: dono.login, mensagem: 'O usuário ADM já é ' + dono.login + '. A senha continua a mesma.' });
      const existentes = await sb('usuarios?select=id,login&limit=500');
      if ((existentes || []).some(x => x.id !== dono.id && normalizarLogin(x.login) === novoLogin))
        return json(res, 409, { erro: 'Não troquei o usuário: o login "' + novoLogin + '" já existe. Escolha outro.' });
      // PATCH filtrado pelo login e hash antigos: só muda o login, senha intacta;
      // se algo mudar nesse meio-tempo, não sobrescreve.
      const atualizado = await sb('usuarios?id=eq.' + dono.id + '&papel=eq.dono&login=eq.' + encodeURIComponent(dono.login) +
        '&senha_hash=eq.' + encodeURIComponent(dono.senha_hash),
        { method: 'PATCH', body: JSON.stringify({ login: novoLogin }) });
      if (!Array.isArray(atualizado) || !atualizado.length)
        return json(res, 409, { erro: 'Não consegui trocar o usuário agora. Confira a senha atual e tente de novo.' });
      return json(res, 200, { ok: true, login: novoLogin,
        mensagem: 'Usuário ADM trocado para ' + novoLogin + '. A senha continua a mesma; na próxima entrada, use o novo usuário.' });
    }
    if (d.acao === 'trocar_minha_senha') {
      // Troca da senha do próprio dono logado (aba Configurações do ADM):
      // exige a senha atual e grava só o hash da nova, nunca a senha aberta.
      const atual = String(d.senha_atual || '');
      const nova = String(d.nova_senha || '');
      const confirmar = String(d.confirmar_senha || '');
      if (!atual) return json(res, 400, { erro: 'Não troquei a senha: informe a senha atual.' });
      if (nova.length < 6) return json(res, 400, { erro: 'Não troquei a senha: a nova senha precisa ter no mínimo 6 caracteres.' });
      if (nova !== confirmar) return json(res, 400, { erro: 'Não troquei a senha: a confirmação não é igual à nova senha.' });
      if (nova === atual) return json(res, 400, { erro: 'Não troquei a senha: a nova senha precisa ser diferente da senha atual.' });
      if (!uuidOk(u.id)) return json(res, 401, { erro: 'Sessão inválida. Saia e entre de novo no Painel ADM.' });
      const dono = (await sb('usuarios?id=eq.' + u.id + '&papel=eq.dono&ativo=eq.true&select=id,nome,login,senha_hash&limit=1'))[0];
      if (!dono) return json(res, 404, { erro: 'Não troquei a senha: usuário ADM não encontrado. Saia e entre de novo.' });
      const hashAtual = hash(atual);
      const confere = dono.senha_hash && dono.senha_hash.length === hashAtual.length &&
        crypto.timingSafeEqual(Buffer.from(dono.senha_hash), Buffer.from(hashAtual));
      if (!confere) return json(res, 401, { erro: 'Não troquei a senha: a senha atual está incorreta.' });
      // Filtro pelo hash antigo no PATCH: se a senha mudar nesse meio-tempo, não sobrescreve.
      const atualizado = await sb('usuarios?id=eq.' + dono.id + '&papel=eq.dono&senha_hash=eq.' + encodeURIComponent(dono.senha_hash),
        { method: 'PATCH', body: JSON.stringify({ senha_hash: hash(nova) }) });
      if (!Array.isArray(atualizado) || !atualizado.length)
        return json(res, 409, { erro: 'Não consegui trocar a senha agora. Confira a senha atual e tente de novo.' });
      return json(res, 200, { ok: true, mensagem: 'Senha do Painel ADM trocada com sucesso. Na próxima entrada, use a nova senha.' });
    }
    if (d.acao === 'salvar_telefone_recuperacao') {
      // Número de recuperação do próprio dono logado (Configurações do ADM):
      // salvo em usuarios.telefone, é o número usado no "Esqueci minha senha"
      // do Painel ADM. Exige a senha atual: trocar a recuperação é sensível.
      const tel = telefoneRecuperacao(d.telefone);
      if (!tel) return json(res, 400, { erro: 'Não salvei o número: informe o WhatsApp de recuperação com DDD (ex.: (14) 99999-9999).' });
      const atual = String(d.senha_atual || '');
      if (!atual) return json(res, 400, { erro: 'Não salvei o número: informe a senha atual para confirmar.' });
      if (!uuidOk(u.id)) return json(res, 401, { erro: 'Sessão inválida. Saia e entre de novo no Painel ADM.' });
      const dono = (await sb('usuarios?id=eq.' + u.id + '&papel=eq.dono&ativo=eq.true&select=id,nome,login,senha_hash,telefone&limit=1'))[0];
      if (!dono) return json(res, 404, { erro: 'Não salvei o número: usuário ADM não encontrado. Saia e entre de novo.' });
      const hashAtual = hash(atual);
      const confere = dono.senha_hash && dono.senha_hash.length === hashAtual.length &&
        crypto.timingSafeEqual(Buffer.from(dono.senha_hash), Buffer.from(hashAtual));
      if (!confere) return json(res, 401, { erro: 'Não salvei o número: a senha atual está incorreta.' });
      if (await telefoneRecuperacaoEmUso(tel, dono.id))
        return json(res, 409, { erro: 'Não salvei o número: ele já está salvo como recuperação de outro usuário. Use outro número.' });
      const atualizado = await sb('usuarios?id=eq.' + dono.id + '&papel=eq.dono&senha_hash=eq.' + encodeURIComponent(dono.senha_hash),
        { method: 'PATCH', body: JSON.stringify({ telefone: tel }) });
      if (!Array.isArray(atualizado) || !atualizado.length)
        return json(res, 409, { erro: 'Não consegui salvar o número agora. Confira a senha atual e tente de novo.' });
      return json(res, 200, { ok: true, telefone: tel,
        mensagem: 'Número de recuperação do ADM salvo. Se esquecer a senha, use esse número em "Esqueci minha senha".' });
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
      const telRecuperacao = d.master_telefone ? telefoneRecuperacao(d.master_telefone) : '';
      if (d.master_telefone && !telRecuperacao)
        return json(res, 400, { erro: 'Telefone do master inválido: informe o WhatsApp de recuperação com DDD' });
      if (telRecuperacao && await telefoneRecuperacaoEmUso(telRecuperacao, null))
        return json(res, 409, { erro: 'Esse número já está salvo como recuperação de outro usuário. Use outro número para o master.' });
      const limite = [1, 3, 5].includes(Number(d.limite_barbeiros)) ? Number(d.limite_barbeiros) : 1;
      const b = (await sb('barbearias', { method: 'POST', body: JSON.stringify({
        nome, slug, whatsapp: soDigitos(d.whatsapp) || null,
        plano: 'mensal', limite_barbeiros: limite, status: 'bloqueado', vence_em: null }) }))[0];
      try {
        // Master em toda faixa: único no plano até 1; com equipe nos planos 3/5.
        // Vínculo completo já no cadastro: usuario.barbearia_id + barbeiro + serviços.
        const usr = (await sb('usuarios', { method: 'POST', body: JSON.stringify({
          barbearia_id: b.id, nome: masterNome, login, senha_hash: hash(d.master_senha),
          telefone: telRecuperacao || null, papel: 'master', ativo: true }) }))[0];
        await sb('barbeiros', { method: 'POST', body: JSON.stringify({ barbearia_id: b.id, usuario_id: usr.id, nome: masterNome, ativo: true }) });
        await sb('servicos', { method: 'POST', body: JSON.stringify(SERVICOS_REAIS.map(([nomeServ, preco]) =>
          ({ barbearia_id: b.id, nome: nomeServ, preco, duracao_min: 30, ativo: true }))) }).catch(() => null);
        return json(res, 201, { ok: true, barbearia: b, login_master: login,
          mensagem: 'Sistema criado: ' + b.nome + ' · login master ' + login +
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
