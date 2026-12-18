const { sb, auth, hash, slugify, normalizarLogin, resolverVinculoUsuario, normalizarInstagram, configChave, salvarConfigChave, perfilBarbearia, salvarPerfilBarbearia, logoValida, TEMAS_BARBEARIA, normalizarTema, barbearia: barbeariaPorSlug, planoAtivo, temEquipe, ehMaster, ehMasterEquipe, ehMasterUnico, diasRestantes, config, soDigitos, whatsappCanonico, telefoneRecuperacao, telefoneRecuperacaoEmUso, chaveServico, servicoReal, normalizarServicos, normalizarVinculos, feedSocial, LOJA_MAX_PRODUTOS, precoProduto, fotoProdutoValida, normalizarProduto, produtosLoja, salvarProdutosLoja, normalizarMensagensWhats, normalizarWhatsAppBusiness, renderMensagemWhats, linkWhatsApp, VARIAVEIS_WHATS, uuidOk, json, erro, WHATS_BARBEARIA, ENDERECO_WHATS } = require('./_lib');
const { criptografarToken, normalizarParametrosTemplate, validarParametrosTemplate, carregarConfigWhatsAppApi, salvarConfigWhatsAppApi, statusWhatsAppApi, enviarWhatsAppApi, registrarResultadoWhatsAppApi } = require('./_whatsapp');
const { statusPush, statusPushUsuario, registrarPush, removerPush, enviarPushTeste, normalizarSubscription } = require('./_push');
const { retomarLembreteAposCancelar } = require('./_push_cliente');
const fmtData = d => String(d).slice(0, 10).split('-').reverse().join('/');

module.exports = async (req, res) => {
  const uToken = auth(req);
  if (!uToken || uToken.papel === 'dono') return json(res, 401, { erro: 'Login necessário' });
  try {
    // Não confia só no token: confere/repara usuario.barbearia_id no banco
    // (inclusive pelo registro em barbeiros) — token antigo ou cadastro do
    // ADM sem vínculo não vira mais "Barbearia não encontrada".
    const vinculo = await resolverVinculoUsuario(uToken);
    const u = vinculo.usuario, b = vinculo.barbearia;
    if (!b) return json(res, 404, { erro: 'Seu login não está vinculado a nenhuma barbearia. Peça ao ADM para conferir o cadastro no Painel ADM > Sistemas/Logins.' });
    const bid = b.id;
    if (!planoAtivo(b)) {
      const [cfg, perfilBloq] = await Promise.all([config().catch(() => ({})), perfilBarbearia(b).catch(() => ({}))]);
      return json(res, 403, { erro: 'Plano inativo. Renove para continuar.', bloqueado: true,
        barbearia: { nome: b.nome, slug: b.slug, instagram: perfilBloq.instagram || '', tema: normalizarTema(perfilBloq.tema), logo_url: perfilBloq.logo_url || '', plano: b.plano, limite_barbeiros: b.limite_barbeiros, vence_em: b.vence_em },
        faixas: cfg.faixas, whatsapp_renovacao: cfg.whatsapp_renovacao });
    }
    const master = ehMaster(u); // master único (faixa 1) ou com equipe (3/5)
    const masterEquipe = ehMasterEquipe(u, b);
    const masterUnico = ehMasterUnico(u, b);
    let meuBarbeiro = vinculo.barbeiro && vinculo.barbeiro.barbearia_id === bid ? vinculo.barbeiro : null;
    if (!meuBarbeiro) {
      // Cadastro parcial (usuário sem registro de barbeiro): cria o vínculo.
      try { meuBarbeiro = (await sb('barbeiros', { method: 'POST', body: JSON.stringify({ barbearia_id: bid, usuario_id: u.id, nome: u.nome, ativo: true }) }))[0] || null; }
      catch { meuBarbeiro = null; }
    }

    if (req.method === 'GET') {
      const q = req.query || {};
      // Loja sozinha: produtos (com foto) só quando a aba Loja abre.
      if ((q.loja === '1' || q.loja === 'true') && (q.so_loja === '1' || q.so_loja === 'true')) {
        const produtos = await produtosLoja(b, { incluirInativos: true });
        if (res.setHeader) res.setHeader('Cache-Control', 'private, no-store');
        return json(res, 200, { produtos });
      }
      // Social legada paginada: não baixa agenda/faturamento junto.
      if ((q.social === '1' || q.social === 'true') && (q.so_social === '1' || q.so_social === 'true')) {
        const feed = await feedSocial(b, { pagina: q.pagina, limite: q.limite || 8, fingerprint: q.fp });
        if (res.setHeader) res.setHeader('Cache-Control', 'private, max-age=15, stale-while-revalidate=60');
        return json(res, 200, feed);
      }
      // Agenda sozinha (atualização automática a cada 30s no painel):
      // só agendamentos + faturamento derivado, sem baixar o painel inteiro.
      if ((q.agenda === '1' || q.agenda === 'true') && (q.so_agenda === '1' || q.so_agenda === 'true')) {
        const [agBrutos, servicosBrutos] = await Promise.all([
          sb('agendamentos?barbearia_id=eq.' + bid + '&select=id,barbearia_id,barbeiro_id,servico_id,cliente_nome,cliente_whatsapp,data,horario,preco,status&order=data.desc,horario.desc&limit=500'),
          sb('servicos?barbearia_id=eq.' + bid + '&select=id,nome,preco,duracao_min,ativo'),
        ]);
        const { mapa } = normalizarServicos(servicosBrutos);
        const ag = agBrutos.map(a => ({ ...a, servico_id: mapa[a.servico_id] || a.servico_id, cliente_whatsapp: whatsappCanonico(a.cliente_whatsapp) }));
        const visiveis = master ? ag : ag.filter(a => meuBarbeiro && a.barbeiro_id === meuBarbeiro.id);
        const fat = {}; let total = 0;
        ag.filter(a => a.status === 'confirmado').forEach(a => { fat[a.barbeiro_id] = (fat[a.barbeiro_id] || 0) + Number(a.preco || 0); total += Number(a.preco || 0); });
        const mes = new Date().toISOString().slice(0, 7);
        const fatMes = {}; let totalMes = 0;
        ag.filter(a => a.status === 'confirmado' && String(a.data).startsWith(mes)).forEach(a => { fatMes[a.barbeiro_id] = (fatMes[a.barbeiro_id] || 0) + Number(a.preco || 0); totalMes += Number(a.preco || 0); });
        if (res.setHeader) res.setHeader('Cache-Control', 'private, no-store');
        return json(res, 200, {
          agendamentos: visiveis,
          faturamento_por_barbeiro: masterEquipe ? fat : (meuBarbeiro ? { [meuBarbeiro.id]: fat[meuBarbeiro.id] || 0 } : {}),
          faturamento_total: master ? total : (meuBarbeiro ? (fat[meuBarbeiro.id] || 0) : 0),
          faturamento_mes_por_barbeiro: masterEquipe ? fatMes : (meuBarbeiro ? { [meuBarbeiro.id]: fatMes[meuBarbeiro.id] || 0 } : {}),
          faturamento_mes_total: master ? totalMes : (meuBarbeiro ? (fatMes[meuBarbeiro.id] || 0) : 0),
        });
      }
      const querSocial = req.query && (req.query.social === '1' || req.query.social === 'true');
      const [agBrutos, barbeiros, servicosBrutos, usuarios] = await Promise.all([
        sb('agendamentos?barbearia_id=eq.' + bid + '&select=id,barbearia_id,barbeiro_id,servico_id,cliente_nome,cliente_whatsapp,data,horario,preco,status&order=data.desc,horario.desc&limit=500'),
        sb('barbeiros?barbearia_id=eq.' + bid + '&select=id,barbearia_id,usuario_id,nome,ativo&order=criado_em'),
        sb('servicos?barbearia_id=eq.' + bid + '&select=id,nome,preco,duracao_min,ativo'),
        master ? sb('usuarios?barbearia_id=eq.' + bid + '&select=id,nome,login,telefone,papel,ativo') : Promise.resolve([]),
      ]);
      const bIds = barbeiros.map(x => x.id);
      let horarios = [], vinculos = [], posts = [], resets = [];
      if (bIds.length) {
        [horarios, vinculos] = await Promise.all([
          sb('barbeiro_horarios?barbeiro_id=in.(' + bIds.join(',') + ')&select=barbeiro_id,dia_semana,inicio,fim,almoco_inicio,almoco_fim,folga'),
          sb('barbeiro_servicos?barbeiro_id=in.(' + bIds.join(',') + ')&select=barbeiro_id,servico_id,preco,duracao_min,ativo'),
        ]);
      }
      const { servicos, mapa } = normalizarServicos(servicosBrutos);
      vinculos = normalizarVinculos(vinculos, servicos, mapa);
      const ag = agBrutos.map(a => ({ ...a, servico_id: mapa[a.servico_id] || a.servico_id, cliente_whatsapp: whatsappCanonico(a.cliente_whatsapp) }));
      // Posts só na aba Social, leves e paginados (sem mídia no JSON).
      let socialMeta = { tem_mais: false, proxima_pagina: null };
      if (querSocial) {
        const feed = await feedSocial(b, { pagina: req.query.pagina, limite: req.query.limite || 8, fingerprint: req.query.fp });
        posts = feed.posts; socialMeta = feed;
      }
      if (master) {
        try { resets = await sb('password_resets?usado=eq.false&expira_em=gt.' + new Date().toISOString() + '&select=telefone,codigo,expira_em,usuario_id&order=criado_em.desc&limit=20'); } catch {}
      }
      const visiveis = master ? ag : ag.filter(a => meuBarbeiro && a.barbeiro_id === meuBarbeiro.id);
      const fat = {}; let total = 0;
      ag.filter(a => a.status === 'confirmado').forEach(a => { fat[a.barbeiro_id] = (fat[a.barbeiro_id] || 0) + Number(a.preco || 0); total += Number(a.preco || 0); });
      const mes = new Date().toISOString().slice(0, 7);
      const fatMes = {}; let totalMes = 0;
      ag.filter(a => a.status === 'confirmado' && String(a.data).startsWith(mes)).forEach(a => { fatMes[a.barbeiro_id] = (fatMes[a.barbeiro_id] || 0) + Number(a.preco || 0); totalMes += Number(a.preco || 0); });
      const [perfil, whatsApiCfg, pushStatus, cfgPainel] = await Promise.all([
        perfilBarbearia(b).catch(() => ({})),
        carregarConfigWhatsAppApi(bid).catch(() => null),
        statusPushUsuario(bid, u.id).catch(() => statusPush()),
        config().catch(() => ({})),
      ]);
      return json(res, 200, {
        usuario: { id: u.id, nome: u.nome, login: u.login, papel: u.papel, telefone: u.telefone || '' },
        barbearia: { nome: b.nome, slug: b.slug, whatsapp: (perfil.whatsapp_business && perfil.whatsapp_business.numero) || b.whatsapp || WHATS_BARBEARIA, whatsapp_business: perfil.whatsapp_business, whatsapp_api: statusWhatsAppApi(whatsApiCfg, { detalhado: master }), instagram: perfil.instagram || '', tema: normalizarTema(perfil.tema), logo_url: perfil.logo_url || '', plano: b.plano, limite_barbeiros: b.limite_barbeiros, vence_em: b.vence_em, status: b.status },
        faixas: cfgPainel.faixas, pix: cfgPainel.pix, whatsapp_renovacao: cfgPainel.whatsapp_renovacao,
        dias_restantes: diasRestantes(b), meu_barbeiro_id: meuBarbeiro && meuBarbeiro.id,
        notificacoes_push: pushStatus,
        tem_equipe: temEquipe(b), master_unico: masterUnico, master_equipe: masterEquipe,
        agendamentos: visiveis, barbeiros, servicos, horarios, barbeiro_servicos: vinculos, usuarios, posts, resets,
        social_tem_mais: socialMeta.tem_mais, social_proxima_pagina: socialMeta.proxima_pagina,
        faturamento_por_barbeiro: masterEquipe ? fat : (meuBarbeiro ? { [meuBarbeiro.id]: fat[meuBarbeiro.id] || 0 } : {}),
        faturamento_total: master ? total : (meuBarbeiro ? (fat[meuBarbeiro.id] || 0) : 0),
        faturamento_mes_por_barbeiro: masterEquipe ? fatMes : (meuBarbeiro ? { [meuBarbeiro.id]: fatMes[meuBarbeiro.id] || 0 } : {}),
        faturamento_mes_total: master ? totalMes : (meuBarbeiro ? (fatMes[meuBarbeiro.id] || 0) : 0),
      });
    }
    if (req.method !== 'POST') return json(res, 405, { erro: 'Método não permitido' });
    const d = req.body || {};

    // Notificações push neste aparelho (PWA): cada master/barbeiro ativa
    // no próprio celular. Sem VAPID na Vercel, responde com honestidade e
    // não guarda inscrição nenhuma.
    if (d.acao === 'status_notificacoes_push') {
      const endpoint = d.endpoint ? String(d.endpoint).slice(0, 2000) : '';
      return json(res, 200, { ok: true,
        notificacoes_push: await statusPushUsuario(bid, u.id, endpoint) });
    }
    if (d.acao === 'ativar_notificacoes_push') {
      const status = statusPush();
      if (!status.configurado) return json(res, 503, { erro: status.mensagem, notificacoes_push: status });
      const sub = normalizarSubscription(d.subscription);
      if (!sub) return json(res, 400, { erro: 'Inscrição de notificação inválida neste aparelho. Feche e abra o app instalado e tente ativar de novo.' });
      const resultado = await registrarPush(bid, u, meuBarbeiro && meuBarbeiro.id, sub,
        req.headers && req.headers['user-agent']);
      return json(res, 200, { ok: true, ...resultado,
        notificacoes_push: await statusPushUsuario(bid, u.id, sub.endpoint),
        mensagem: 'Notificações ativadas neste aparelho. Quando alguém agendar' +
          (master ? '' : ' com você') + ', o aviso chega neste celular.' });
    }
    if (d.acao === 'desativar_notificacoes_push') {
      const endpoint = String(d.endpoint || '').slice(0, 2000);
      if (!endpoint) return json(res, 400, { erro: 'Aparelho não identificado para desativar.' });
      const resultado = await removerPush(bid, u.id, endpoint);
      return json(res, 200, { ok: true, ...resultado,
        notificacoes_push: await statusPushUsuario(bid, u.id),
        mensagem: 'Notificações desativadas neste aparelho.' });
    }
    if (d.acao === 'testar_notificacao_push') {
      const resultado = await enviarPushTeste(bid, u.id, b.nome);
      return json(res, resultado.enviados ? 200 : 502, { ok: !!resultado.enviados,
        teste: resultado, mensagem: resultado.mensagem,
        notificacoes_push: await statusPushUsuario(bid, u.id) });
    }

    if (d.acao === 'cancelar_agendamento') {
      if (!uuidOk(d.id)) return json(res, 400, { erro: 'Agendamento inválido. Atualize a agenda e tente de novo.' });
      const a = (await sb('agendamentos?id=eq.' + d.id + '&barbearia_id=eq.' + bid + '&select=*'))[0];
      if (!a) return json(res, 404, { erro: 'Agendamento não encontrado. Atualize a agenda.' });
      if (!master && (!meuBarbeiro || a.barbeiro_id !== meuBarbeiro.id)) return json(res, 403, { erro: 'Você só cancela a sua agenda' });
      const [servRows, barbRows, perfil] = await Promise.all([
        sb('servicos?id=eq.' + a.servico_id + '&select=nome'),
        sb('barbeiros?id=eq.' + a.barbeiro_id + '&select=nome'),
        perfilBarbearia(b).catch(() => ({})),
      ]);
      const serv = servRows[0] || {}, barb = barbRows[0] || {};
      const nomeServ = (servicoReal(serv.nome) || {}).nome || serv.nome || '';
      const whatsBusiness = normalizarWhatsAppBusiness(perfil.whatsapp_business, b);
      const msg = renderMensagemWhats(whatsBusiness.mensagens.cancelamento, {
        nome: a.cliente_nome, cliente: a.cliente_nome, whatsapp_cliente: whatsappCanonico(a.cliente_whatsapp), servico: nomeServ, data: fmtData(a.data),
        hora: String(a.horario).slice(0, 5), barbearia: b.nome, barbeiro: barb.nome || '', endereco: b.slug === 'bruno-prado-barbearia' ? ENDERECO_WHATS : '',
      });
      const link = linkWhatsApp(a.cliente_whatsapp, msg);
      if (a.status === 'cancelado') return json(res, 200, { ok: true, ja_cancelado: true, mensagem: 'Agendamento já estava cancelado. Horário livre.', link_whatsapp_cliente: link });
      const atualizado = await sb('agendamentos?id=eq.' + a.id + '&barbearia_id=eq.' + bid + '&status=eq.confirmado', { method: 'PATCH', body: JSON.stringify({ status: 'cancelado' }) });
      if (!Array.isArray(atualizado) || !atualizado.length) return json(res, 409, { erro: 'Não consegui cancelar agora. Atualize a agenda e tente outra vez.' });
      // Cancelou sem outro horário futuro: lembrete diário do cliente volta.
      await retomarLembreteAposCancelar(b, a.cliente_whatsapp);
      return json(res, 200, { ok: true, mensagem: 'Agendamento cancelado. Horário livre.', link_whatsapp_cliente: link });
    }

    // Apagar só cancelados: master apaga qualquer um da barbearia;
    // barbeiro comum só os da própria agenda. Confirmado nunca é apagado.
    if (d.acao === 'apagar_agendamento_cancelado') {
      if (!uuidOk(d.id)) return json(res, 400, { erro: 'Agendamento inválido. Atualize a agenda e tente de novo.' });
      const a = (await sb('agendamentos?id=eq.' + d.id + '&barbearia_id=eq.' + bid + '&select=id,barbeiro_id,status'))[0];
      if (!a) return json(res, 404, { erro: 'Agendamento não encontrado. Atualize a agenda.' });
      if (!master && (!meuBarbeiro || a.barbeiro_id !== meuBarbeiro.id)) return json(res, 403, { erro: 'Você só apaga cancelados da sua agenda' });
      if (a.status !== 'cancelado') return json(res, 409, { erro: 'Só dá para apagar agendamento cancelado. Cancele primeiro.' });
      const apagado = await sb('agendamentos?id=eq.' + a.id + '&barbearia_id=eq.' + bid + '&status=eq.cancelado', { method: 'DELETE' });
      if (!Array.isArray(apagado) || !apagado.length) return json(res, 409, { erro: 'Não consegui apagar agora. Atualize a agenda e tente outra vez.' });
      return json(res, 200, { ok: true, apagados: apagado.length, mensagem: 'Agendamento cancelado apagado.' });
    }
    if (d.acao === 'salvar_tema') {
      if (!master) return json(res, 403, { erro: 'Só o master muda o tema da barbearia' });
      if (!TEMAS_BARBEARIA.includes(d.tema))
        return json(res, 400, { erro: 'Tema inválido. Escolha Barbearia, Estética, Verde ou Azul.' });
      await salvarPerfilBarbearia(bid, { tema: d.tema });
      return json(res, 200, { ok: true, tema: d.tema,
        mensagem: 'Tema ' + ({ barbearia: 'Barbearia', estetica: 'Estética', verde: 'Verde', azul: 'Azul' }[d.tema] || d.tema) + ' salvo. Ele aparece no painel e no chat do cliente.' });
    }
    if (d.acao === 'salvar_perfil_barbearia') {
      if (!master) return json(res, 403, { erro: 'Só o master edita o nome da barbearia' });
      const nome = String(d.nome || '').trim().replace(/\s+/g, ' ').slice(0, 80);
      if (nome.length < 2) return json(res, 400, { erro: 'Informe o nome da barbearia' });
      const whatsapp = d.whatsapp ? whatsappCanonico(d.whatsapp) : (b.whatsapp || WHATS_BARBEARIA);
      if (whatsapp.length < 12 || whatsapp.length > 13) return json(res, 400, { erro: 'Informe o WhatsApp da barbearia com DDD' });
      const instagram = normalizarInstagram(d.instagram);
      if (instagram && !/^[a-z0-9._]{1,30}$/.test(instagram)) return json(res, 400, { erro: 'Instagram inválido. Use só o @, sem link.' });
      const temLogo = Object.prototype.hasOwnProperty.call(d, 'logo_url');
      const logo = temLogo ? logoValida(d.logo_url) : undefined;
      if (temLogo && logo === null) return json(res, 400, { erro: 'Logo inválida ou muito grande. Envie uma foto menor (PNG/JPG/WebP).' });
      // Slug acompanha o nome; se colidir com outra barbearia/link antigo, usa sufixo.
      let slugNovo = slugify(nome);
      for (let n = 2; slugNovo !== b.slug; n++) {
        const [outra, alias] = await Promise.all([
          sb('barbearias?slug=eq.' + encodeURIComponent(slugNovo) + '&select=id&limit=1'),
          configChave('slug_alias:' + slugNovo),
        ]);
        const donoAlias = alias && (alias.barbearia_id || alias.id);
        if ((!outra.length || outra[0].id === bid) && (!donoAlias || donoAlias === bid)) break;
        slugNovo = slugify(nome).slice(0, 55) + '-' + n;
      }
      const slugAntigo = b.slug;
      // Grava o alias ANTES de trocar: se falhar, não troca o slug e o link
      // antigo não quebra (nome/WhatsApp/Instagram ainda podem ser salvos).
      let aliasOk = slugNovo === slugAntigo;
      if (!aliasOk) {
        try { await salvarConfigChave('slug_alias:' + slugAntigo, { barbearia_id: bid, slug_atual: slugNovo }); aliasOk = true; }
        catch { slugNovo = slugAntigo; }
      }
      let instagramOk = true;
      const perfilAtual = await perfilBarbearia(b).catch(() => ({}));
      const whatsBusinessAtual = normalizarWhatsAppBusiness(perfilAtual.whatsapp_business, b);
      try { await salvarPerfilBarbearia(bid, { instagram, whatsapp_business: { ...whatsBusinessAtual, numero: whatsapp }, ...(temLogo ? { logo_url: logo } : {}) }); }
      catch { instagramOk = false; }
      const atualizado = await sb('barbearias?id=eq.' + bid, {
        method: 'PATCH',
        body: JSON.stringify({ nome, whatsapp, slug: slugNovo }),
      });
      const atual = (Array.isArray(atualizado) && atualizado[0]) || { ...b, nome, whatsapp, slug: slugNovo };
      return json(res, 200, {
        ok: true,
        mensagem: 'Barbearia atualizada.' + (slugNovo !== slugAntigo ? ' Novo link gerado e o link antigo continua funcionando.' : '') +
          (!aliasOk ? ' O identificador do link foi mantido para não quebrar o link atual.' : '') +
          (!instagramOk ? ' Não consegui salvar o Instagram/logo agora.' : ''),
        barbearia: { nome: atual.nome, slug: atual.slug, slug_antigo: slugAntigo, whatsapp: atual.whatsapp || whatsapp, whatsapp_business: { ...whatsBusinessAtual, numero: whatsapp }, instagram, tema: normalizarTema(perfilAtual.tema), ...(temLogo ? { logo_url: logo } : {}) },
      });
    }
    if (d.acao === 'salvar_whatsapp_business') {
      if (!master) return json(res, 403, { erro: 'Só o master configura o WhatsApp Business da barbearia' });
      const numero = whatsappCanonico(d.numero);
      if (numero.length < 12 || numero.length > 13) return json(res, 400, { erro: 'Informe o número do WhatsApp Business com DDD' });
      const mensagensBrutas = d.mensagens && typeof d.mensagens === 'object' ? d.mensagens : {};
      for (const [tipo, texto] of Object.entries(mensagensBrutas)) {
        if (String(texto || '').length > 1000) return json(res, 400, { erro: 'Mensagem muito longa (máx. 1000 caracteres): ' + tipo });
        const desconhecidas = [...String(texto || '').matchAll(/\{([a-z_]+)\}/gi)]
          .map(m => m[1].toLowerCase()).filter(v => !VARIAVEIS_WHATS.includes(v));
        if (desconhecidas.length) return json(res, 400, { erro: 'Variável não reconhecida {' + desconhecidas[0] + '}. Use {nome}, {servico}, {data}, {hora}, {barbearia}, {barbeiro} ou {endereco}.' });
      }
      const whatsapp_business = { numero, mensagens: normalizarMensagensWhats(mensagensBrutas) };
      // API oficial (opcional): token só entra criptografado e nunca volta.
      let whatsApi = await carregarConfigWhatsAppApi(bid).catch(() => null);
      if (d.api && typeof d.api === 'object') {
        const api = d.api;
        const phoneNumberId = String(api.phone_number_id || '').replace(/\D/g, '');
        const template = String(api.template_confirmacao || '').trim().toLowerCase();
        const idioma = String(api.template_idioma || 'pt_BR').trim();
        const modo = api.modo === 'texto' ? 'texto' : 'template';
        const parametros = normalizarParametrosTemplate(api.template_parametros);
        const templateNovo = String(api.template_novo_agendamento || '').trim().toLowerCase();
        const parametrosNovo = normalizarParametrosTemplate(api.template_novo_agendamento_parametros);
        if (phoneNumberId && (phoneNumberId.length < 5 || phoneNumberId.length > 30))
          return json(res, 400, { erro: 'Phone Number ID inválido: copie só os números do ID do número na Meta.' });
        if (template && !/^[a-z0-9_]{1,80}$/.test(template))
          return json(res, 400, { erro: 'Nome do template inválido: use letras minúsculas, números e underline, igual ao aprovado na Meta.' });
        if (!/^[a-z]{2}(_[A-Z]{2})?$/.test(idioma))
          return json(res, 400, { erro: 'Idioma do template inválido. Ex.: pt_BR.' });
        if (!validarParametrosTemplate(parametros))
          return json(res, 400, { erro: 'Parâmetros do template inválidos. Use só nome, cliente, whatsapp_cliente, servico, data, hora, barbearia, barbeiro ou endereco, separados por vírgula.' });
        if (templateNovo && !/^[a-z0-9_]{1,80}$/.test(templateNovo))
          return json(res, 400, { erro: 'Nome do template de novo agendamento inválido: use letras minúsculas, números e underline, igual ao aprovado na Meta.' });
        if (!validarParametrosTemplate(parametrosNovo))
          return json(res, 400, { erro: 'Parâmetros do template de novo agendamento inválidos. Use só cliente, whatsapp_cliente, servico, data, hora, barbearia, barbeiro ou endereco, separados por vírgula.' });
        let tokenCifrado = whatsApi && whatsApi.token_cifrado;
        if (api.remover_token) tokenCifrado = null;
        const tokenNovo = String(api.access_token || '').trim();
        if (tokenNovo) {
          if (tokenNovo.length < 20 || tokenNovo.length > 1000)
            return json(res, 400, { erro: 'Token de acesso inválido. Cole o token permanente gerado na Meta.' });
          try { tokenCifrado = criptografarToken(tokenNovo); }
          catch (e) { return json(res, 503, { erro: e.message }); }
        }
        const ativo = api.ativo === true;
        if (ativo && (!phoneNumberId || !tokenCifrado || (modo === 'template' && !template)))
          return json(res, 400, { erro: 'Para ativar a API oficial, preencha Phone Number ID, token de acesso e template de confirmação aprovado.' });
        whatsApi = await salvarConfigWhatsAppApi(bid, {
          ...(whatsApi || {}), ativo, phone_number_id: phoneNumberId,
          template_confirmacao: template, template_idioma: idioma,
          template_parametros: parametros, modo, token_cifrado: tokenCifrado || null,
          template_novo_agendamento: templateNovo,
          template_novo_agendamento_parametros: parametrosNovo,
        });
      }
      await salvarPerfilBarbearia(bid, { whatsapp_business });
      // Mantém o número principal da barbearia em sincronia com o Business.
      await sb('barbearias?id=eq.' + bid, { method: 'PATCH', body: JSON.stringify({ whatsapp: numero }) });
      return json(res, 200, { ok: true, mensagem: 'WhatsApp Business e mensagens salvos.', whatsapp_business,
        whatsapp_api: statusWhatsAppApi(whatsApi, { detalhado: true }) });
    }
    if (d.acao === 'status_whatsapp_api') {
      const cfgApi = await carregarConfigWhatsAppApi(bid).catch(() => null);
      return json(res, 200, { ok: true, whatsapp_api: statusWhatsAppApi(cfgApi, { detalhado: master }) });
    }
    if (d.acao === 'testar_whatsapp_api') {
      if (!master) return json(res, 403, { erro: 'Só o master testa a API oficial do WhatsApp' });
      const destino = whatsappCanonico(d.destino);
      if (destino.length < 12 || destino.length > 13)
        return json(res, 400, { erro: 'Informe o WhatsApp que vai receber o teste, com DDD.' });
      const cfgApi = await carregarConfigWhatsAppApi(bid).catch(() => null);
      const statusApi = statusWhatsAppApi(cfgApi, { detalhado: true });
      if (!statusApi.ativo)
        return json(res, 400, { erro: 'API oficial ainda não está ativa/configurada. Salve Phone Number ID, token e template e marque ativar.', whatsapp_api: statusApi });
      const perfilTeste = await perfilBarbearia(b).catch(() => ({}));
      const whatsTeste = normalizarWhatsAppBusiness(perfilTeste.whatsapp_business, b);
      const varsTeste = { nome: 'Cliente teste', cliente: 'Cliente teste', whatsapp_cliente: destino, servico: 'Corte', data: fmtData(new Date().toISOString().slice(0, 10)),
        hora: '09:00', barbearia: b.nome, barbeiro: u.nome, endereco: b.slug === 'bruno-prado-barbearia' ? ENDERECO_WHATS : '' };
      const resultado = await enviarWhatsAppApi(cfgApi, destino, varsTeste,
        renderMensagemWhats(whatsTeste.mensagens.confirmacao, varsTeste));
      await registrarResultadoWhatsAppApi(bid, 'ultimo_teste', resultado);
      const cfgDepois = await carregarConfigWhatsAppApi(bid).catch(() => cfgApi);
      return json(res, resultado.enviado ? 200 : 502, {
        ok: resultado.enviado, teste: resultado,
        mensagem: resultado.enviado ? 'Teste enviado pela API oficial. Confira o WhatsApp de destino.' : 'Teste não enviado: ' + resultado.mensagem,
        whatsapp_api: statusWhatsAppApi(cfgDepois, { detalhado: true }),
      });
    }
    if (d.acao === 'criar_barbeiro') {
      if (!masterEquipe) return json(res, 403, { erro: masterUnico ? 'Plano individual: você é o master único, sem cadastrar outros barbeiros. Master com equipe só nos planos até 3 ou 5 barbeiros.' : 'Só o master com equipe (planos até 3 ou 5 barbeiros) cadastra barbeiros' });
      if (!d.nome || !d.login || !d.senha) return json(res, 400, { erro: 'Informe nome, login e senha temporária' });
      const atuais = await sb('barbeiros?barbearia_id=eq.' + bid + '&ativo=eq.true&select=id');
      if (atuais.length >= Math.min(b.limite_barbeiros || 1, 5))
        return json(res, 403, { erro: 'Limite do plano atingido (' + Math.min(b.limite_barbeiros || 1, 5) + '). Faça upgrade de faixa para cadastrar mais.' });
      const loginNovo = normalizarLogin(d.login);
      if (!/^[a-z0-9._-]{3,40}$/.test(loginNovo)) return json(res, 400, { erro: 'Login inválido: use letras, números, ponto, hífen ou underline (mín. 3)' });
      if (String(d.senha).length < 4) return json(res, 400, { erro: 'Senha temporária com no mínimo 4 caracteres' });
      const existentes = await sb('usuarios?select=login&limit=500');
      if ((existentes || []).some(x => normalizarLogin(x.login) === loginNovo)) return json(res, 409, { erro: 'Esse login já existe' });
      const telRecuperacao = d.telefone ? telefoneRecuperacao(d.telefone) : '';
      if (d.telefone && !telRecuperacao) return json(res, 400, { erro: 'Telefone/WhatsApp de recuperação inválido: informe com DDD' });
      if (telRecuperacao && await telefoneRecuperacaoEmUso(telRecuperacao, null))
        return json(res, 409, { erro: 'Esse número já está salvo como recuperação de outro usuário. Use outro número.' });
      const usr = (await sb('usuarios', { method: 'POST', body: JSON.stringify({ barbearia_id: bid, nome: String(d.nome).trim(), login: loginNovo, senha_hash: hash(d.senha), telefone: telRecuperacao || null, papel: 'barbeiro', ativo: true }) }))[0];
      const barb = (await sb('barbeiros', { method: 'POST', body: JSON.stringify({ barbearia_id: bid, usuario_id: usr.id, nome: String(d.nome).trim(), ativo: true }) }))[0];
      return json(res, 201, { ok: true, barbeiro: barb });
    }
    if (d.acao === 'desativar_barbeiro' || d.acao === 'reativar_barbeiro') {
      if (!masterEquipe) return json(res, 403, { erro: masterUnico ? 'Plano individual: master único, sem equipe para administrar. Faça upgrade para até 3 ou 5 barbeiros.' : 'Só o master com equipe administra barbeiros' });
      const barb = (await sb('barbeiros?id=eq.' + d.barbeiro_id + '&barbearia_id=eq.' + bid + '&select=*'))[0];
      if (!barb) return json(res, 404, { erro: 'Barbeiro não encontrado' });
      const ativo = d.acao === 'reativar_barbeiro';
      await sb('barbeiros?id=eq.' + barb.id, { method: 'PATCH', body: JSON.stringify({ ativo }) });
      if (barb.usuario_id) await sb('usuarios?id=eq.' + barb.usuario_id, { method: 'PATCH', body: JSON.stringify({ ativo }) });
      return json(res, 200, { ok: true });
    }
    if (d.acao === 'redefinir_senha_barbeiro') {
      if (!masterEquipe) return json(res, 403, { erro: masterUnico ? 'Plano individual: master único, sem equipe. Troque a sua senha em Meus horários e serviços.' : 'Só o master com equipe redefine senhas da equipe' });
      if (!d.nova_senha || String(d.nova_senha).length < 4) return json(res, 400, { erro: 'Nova senha com no mínimo 4 caracteres' });
      const alvo = (await sb('usuarios?id=eq.' + d.usuario_id + '&barbearia_id=eq.' + bid + '&select=id'))[0];
      if (!alvo) return json(res, 404, { erro: 'Usuário não encontrado' });
      await sb('usuarios?id=eq.' + alvo.id, { method: 'PATCH', body: JSON.stringify({ senha_hash: hash(d.nova_senha) }) });
      return json(res, 200, { ok: true });
    }
    if (d.acao === 'salvar_telefone_recuperacao') {
      // Número de recuperação do próprio usuário logado (master ou barbeiro):
      // salvo em usuarios.telefone, é o número usado no "Esqueci minha senha".
      // Exige a senha atual: trocar o número de recuperação é sensível.
      const tel = telefoneRecuperacao(d.telefone);
      if (!tel) return json(res, 400, { erro: 'Não salvei o número: informe o WhatsApp de recuperação com DDD (ex.: (14) 99999-9999).' });
      if (!d.senha_atual) return json(res, 400, { erro: 'Não salvei o número: informe a senha atual para confirmar.' });
      const eu = (await sb('usuarios?id=eq.' + u.id + '&ativo=eq.true&select=id,senha_hash,telefone&limit=1'))[0];
      if (!eu) return json(res, 404, { erro: 'Não salvei o número: usuário não encontrado. Saia e entre de novo.' });
      if (eu.senha_hash !== hash(d.senha_atual)) return json(res, 401, { erro: 'Não salvei o número: a senha atual está incorreta.' });
      if (await telefoneRecuperacaoEmUso(tel, u.id))
        return json(res, 409, { erro: 'Não salvei o número: ele já está salvo como recuperação de outro usuário. Use outro número.' });
      const atualizado = await sb('usuarios?id=eq.' + u.id, { method: 'PATCH', body: JSON.stringify({ telefone: tel }) });
      if (!Array.isArray(atualizado) || !atualizado.length)
        return json(res, 409, { erro: 'Não consegui salvar o número agora. Confira a senha atual e tente de novo.' });
      return json(res, 200, { ok: true, telefone: tel,
        mensagem: 'Número de recuperação salvo. Se esquecer a senha, use esse número em "Esqueci minha senha".' });
    }
    if (d.acao === 'trocar_minha_senha') {
      const eu = (await sb('usuarios?id=eq.' + u.id + '&select=senha_hash'))[0];
      if (!eu || eu.senha_hash !== hash(d.senha_atual || '')) return json(res, 400, { erro: 'Senha atual incorreta' });
      if (!d.nova_senha || String(d.nova_senha).length < 4) return json(res, 400, { erro: 'Nova senha com no mínimo 4 caracteres' });
      // Compatibilidade: tela antiga mandava o telefone junto; se vier,
      // valida e salva canônico/único. Tela nova usa salvar_telefone_recuperacao.
      const patch = { senha_hash: hash(d.nova_senha) };
      if (d.telefone) {
        const tel = telefoneRecuperacao(d.telefone);
        if (!tel) return json(res, 400, { erro: 'Telefone/WhatsApp de recuperação inválido: informe com DDD' });
        if (await telefoneRecuperacaoEmUso(tel, u.id))
          return json(res, 409, { erro: 'Esse número já está salvo como recuperação de outro usuário. Use outro número.' });
        patch.telefone = tel;
      }
      await sb('usuarios?id=eq.' + u.id, { method: 'PATCH', body: JSON.stringify(patch) });
      return json(res, 200, { ok: true, mensagem: 'Senha trocada com sucesso. Na próxima entrada, use a nova senha.' });
    }

    // Horários/serviços próprios: barbeiro só os dele; master qualquer um da barbearia (no plano 1, só ele mesmo)
    const alvoBarbeiro = async () => {
      if (!master) return meuBarbeiro && meuBarbeiro.id;
      const barb = (await sb('barbeiros?id=eq.' + d.barbeiro_id + '&barbearia_id=eq.' + bid + '&select=id'))[0];
      return barb && barb.id;
    };
    if (d.acao === 'salvar_horarios') {
      const barbeiroId = await alvoBarbeiro();
      if (!barbeiroId || !Array.isArray(d.horarios)) return json(res, 400, { erro: 'Barbeiro ou horários inválidos' });
      await sb('barbeiro_horarios?barbeiro_id=eq.' + barbeiroId, { method: 'DELETE' });
      const linhas = d.horarios.filter(h => h.dia_semana >= 0 && h.dia_semana <= 6).map(h => ({
        barbeiro_id: barbeiroId, dia_semana: h.dia_semana,
        inicio: h.folga ? null : (h.inicio || '09:00'), fim: h.folga ? null : (h.fim || '19:00'),
        almoco_inicio: h.folga ? null : (h.almoco_inicio || null), almoco_fim: h.folga ? null : (h.almoco_fim || null),
        folga: !!h.folga,
      }));
      if (linhas.length) await sb('barbeiro_horarios', { method: 'POST', body: JSON.stringify(linhas) });
      return json(res, 200, { ok: true });
    }
    if (d.acao === 'salvar_servicos_barbeiro') {
      const barbeiroId = await alvoBarbeiro();
      if (!barbeiroId || !Array.isArray(d.servicos)) return json(res, 400, { erro: 'Barbeiro ou serviços inválidos' });
      const todos = await sb('servicos?barbearia_id=eq.' + bid + '&select=*');
      const { servicos: servicosNorm, mapa } = normalizarServicos(todos);
      const porId = new Map(servicosNorm.map(x => [x.id, x]));
      const unicos = new Map();
      for (const s of d.servicos.filter(x => uuidOk(x.servico_id))) {
        const sid = mapa[s.servico_id] || s.servico_id;
        const serv = porId.get(sid);
        if (!serv) continue;
        unicos.set(sid, {
          barbeiro_id: barbeiroId, servico_id: sid,
          // Catálogo real não aceita preço divergente pelo vínculo.
          preco: servicoReal(serv.nome) ? serv.preco : (s.preco === '' || s.preco == null ? null : Number(s.preco)),
          duracao_min: s.duracao_min ? Number(s.duracao_min) : null, ativo: s.ativo !== false,
        });
      }
      await sb('barbeiro_servicos?barbeiro_id=eq.' + barbeiroId, { method: 'DELETE' });
      const linhas = [...unicos.values()];
      if (linhas.length) {
        try { await sb('barbeiro_servicos', { method: 'POST', body: JSON.stringify(linhas) }); }
        catch { await sb('barbeiro_servicos', { method: 'POST', body: JSON.stringify(linhas.map(({ ativo, ...r }) => r)) }); }
      }
      return json(res, 200, { ok: true });
    }
    if (d.acao === 'salvar_servico') {
      if (!master) return json(res, 403, { erro: 'Só o master edita a tabela de serviços' });
      const real = servicoReal(d.nome);
      const dados = { nome: real ? real.nome : String(d.nome || '').trim(), preco: real ? real.preco : (d.preco === '' || d.preco == null ? null : Number(d.preco)), duracao_min: Number(d.duracao_min) || 30, ativo: d.ativo !== false };
      if (!dados.nome) return json(res, 400, { erro: 'Informe o nome do serviço' });
      const existentes = await sb('servicos?barbearia_id=eq.' + bid + '&select=*');
      const { mapa } = normalizarServicos(existentes);
      const mesmoNome = existentes.find(x => chaveServico(x.nome) === chaveServico(dados.nome));
      const alvoId = uuidOk(d.id) ? (mapa[d.id] || d.id) : (mesmoNome && (mapa[mesmoNome.id] || mesmoNome.id));
      if (alvoId) await sb('servicos?id=eq.' + alvoId + '&barbearia_id=eq.' + bid, { method: 'PATCH', body: JSON.stringify(dados) });
      else await sb('servicos', { method: 'POST', body: JSON.stringify({ ...dados, barbearia_id: bid }) });
      return json(res, 200, { ok: true });
    }

    // Loja: master cadastra/edita/remove produtos (foto, nome, preço,
    // descrição, ativo). Fica em configuracoes, sem migration nova.
    if (['salvar_produto', 'remover_produto', 'alternar_produto'].includes(d.acao)) {
      if (!master) return json(res, 403, { erro: 'Só o master cadastra produtos na loja.' });
      const atuais = await produtosLoja(b, { incluirInativos: true });
      if (d.acao === 'remover_produto') {
        if (!uuidOk(d.id) || !atuais.some(x => x.id === d.id))
          return json(res, 404, { erro: 'Produto não encontrado. Atualize a loja.' });
        const produtos = await salvarProdutosLoja(bid, atuais.filter(x => x.id !== d.id));
        return json(res, 200, { ok: true, produtos, mensagem: 'Produto removido da loja.' });
      }
      if (d.acao === 'alternar_produto') {
        const alvo = atuais.find(x => x.id === d.id);
        if (!uuidOk(d.id) || !alvo) return json(res, 404, { erro: 'Produto não encontrado. Atualize a loja.' });
        alvo.ativo = d.ativo !== false;
        const produtos = await salvarProdutosLoja(bid, atuais);
        return json(res, 200, { ok: true, produtos, mensagem: alvo.ativo ? 'Produto visível na loja.' : 'Produto oculto da loja.' });
      }
      const nome = String(d.nome || '').trim().replace(/\s+/g, ' ').slice(0, 100);
      if (nome.length < 2) return json(res, 400, { erro: 'Informe o nome do produto.' });
      const preco = precoProduto(d.preco);
      if (preco == null) return json(res, 400, { erro: 'Informe o preço do produto (ex.: 29,90).' });
      const foto = fotoProdutoValida(d.foto_url);
      if (foto === null) return json(res, 400, { erro: 'Foto inválida ou muito grande. Envie uma foto menor.' });
      const existente = uuidOk(d.id) ? atuais.find(x => x.id === d.id) : null;
      if (d.id && !existente) return json(res, 404, { erro: 'Produto não encontrado. Atualize a loja.' });
      if (!existente && atuais.length >= LOJA_MAX_PRODUTOS)
        return json(res, 400, { erro: 'Limite de ' + LOJA_MAX_PRODUTOS + ' produtos na loja. Remova um para cadastrar outro.' });
      const produto = normalizarProduto({
        id: existente ? existente.id : undefined, nome, preco,
        descricao: d.descricao, foto_url: foto, ativo: d.ativo !== false,
        criado_em: existente ? existente.criado_em : undefined,
      });
      const produtos = await salvarProdutosLoja(bid,
        existente ? atuais.map(x => x.id === produto.id ? produto : x) : [produto, ...atuais]);
      return json(res, 200, { ok: true, produto, produtos,
        mensagem: existente ? 'Produto atualizado na loja.' : 'Produto cadastrado na loja!' });
    }
    if (d.acao === 'social_admin') {
      if (!master) return json(res, 403, { erro: 'Só o master administra a social. Barbeiro comum só posta e comenta.' });
      if (!uuidOk(d.id)) return json(res, 400, { erro: 'Post/comentário inválido' });
      if (d.operacao === 'remover_comentario') {
        // Só remove comentário de post desta barbearia.
        const c = (await sb('comentarios?id=eq.' + d.id + '&select=id,post_id'))[0];
        if (!c) return json(res, 404, { erro: 'Comentário não encontrado' });
        const p = (await sb('posts?id=eq.' + c.post_id + '&barbearia_id=eq.' + bid + '&select=id'))[0];
        if (!p) return json(res, 403, { erro: 'Comentário de outra barbearia' });
        await sb('comentarios?id=eq.' + c.id, { method: 'DELETE' });
        return json(res, 200, { ok: true, mensagem: 'Comentário removido.' });
      }
      const post = (await sb('posts?id=eq.' + d.id + '&barbearia_id=eq.' + bid + '&select=id'))[0];
      if (!post) return json(res, 404, { erro: 'Post não encontrado nesta barbearia' });
      if (d.operacao === 'remover_post') await sb('posts?id=eq.' + post.id + '&barbearia_id=eq.' + bid, { method: 'DELETE' });
      else if (d.operacao === 'fixar') await sb('posts?id=eq.' + post.id + '&barbearia_id=eq.' + bid, { method: 'PATCH', body: JSON.stringify({ fixado: d.valor !== false }) });
      else if (d.operacao === 'promover') await sb('posts?id=eq.' + post.id + '&barbearia_id=eq.' + bid, { method: 'PATCH', body: JSON.stringify({ promovido: d.valor !== false }) });
      else if (d.operacao === 'editar_texto') await sb('posts?id=eq.' + post.id + '&barbearia_id=eq.' + bid, { method: 'PATCH', body: JSON.stringify({ texto: String(d.texto || '').slice(0, 1000) }) });
      else return json(res, 400, { erro: 'Operação inválida' });
      return json(res, 200, { ok: true });
    }
    return json(res, 400, { erro: 'Ação inválida' });
  } catch (e) { return erro(res, e); }
};
