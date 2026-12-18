const crypto = require('crypto');
const { sb, hash, slugify, salvarConfigChave, barbearia, perfilBarbearia, planoAtivo, diasRestantes, hojeSP, config, pixPayload, confirmacaoAutomaticaDisponivel, soDigitos, whatsappCanonico, mesmoWhatsapp, normalizarServicos, normalizarVinculos, normalizarLogin, SERVICOS_REAIS, servicoReal, feedSocial, produtosLoja, normalizarWhatsAppBusiness, renderMensagemWhats, linkWhatsApp, uuidOk, json, erro, WHATS_BARBEARIA, ENDERECO_WHATS } = require('./_lib');
const { carregarConfigWhatsAppApi, enviarWhatsAppApi, enviarWhatsAppNovoAgendamento, registrarResultadoWhatsAppApi } = require('./_whatsapp');
const { enviarPushNovoAgendamento } = require('./_push');
const { statusPushCliente, registrarPushCliente, removerPushCliente, statusPushClienteAparelho, pausarLembreteAposAgendar, retomarLembreteAposCancelar } = require('./_push_cliente');
const { buscarAssinatura, referenciaPagamento, registrarPagamentoInformado } = require('./_assinatura');

const HORARIO_PADRAO = { // dia_semana 0=domingo ... 6=sábado
  0: { folga: true }, 1: { inicio: '09:00', fim: '19:00', almoco_inicio: '12:00', almoco_fim: '13:00' },
  2: { inicio: '09:00', fim: '19:00', almoco_inicio: '12:00', almoco_fim: '13:00' },
  3: { inicio: '09:00', fim: '19:00', almoco_inicio: '12:00', almoco_fim: '13:00' },
  4: { inicio: '09:00', fim: '19:00', almoco_inicio: '12:00', almoco_fim: '13:00' },
  5: { inicio: '09:00', fim: '19:00', almoco_inicio: '12:00', almoco_fim: '13:00' },
  6: { inicio: '08:00', fim: '17:00', almoco_inicio: '12:00', almoco_fim: '13:00' },
};
const min = h => { const [a, b] = String(h).slice(0, 5).split(':').map(Number); return a * 60 + (b || 0); };
const fmtData = d => String(d).slice(0, 10).split('-').reverse().join('/');
// Cancelamento pelo cliente só de horário ainda futuro (relógio de SP).
function podeCancelarCliente(a) {
  const partes = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date());
  const v = Object.fromEntries(partes.map(x => [x.type, x.value]));
  const agora = `${v.year}-${v.month}-${v.day} ${v.hour}:${v.minute}`;
  return `${String(a.data).slice(0, 10)} ${String(a.horario).slice(0, 5)}` > agora;
}

module.exports = async (req, res) => {
  try {
    const slug = (req.query && req.query.slug) || (req.body && req.body.slug) || 'bruno-prado-barbearia';
    // Planos/cadastro não dependem de uma barbearia existente: quem ainda
    // não tem conta precisa ver as faixas e gerar o Pix do cadastro.
    if (req.method === 'GET' && req.query && (req.query.planos === '1' || req.query.planos === 'true')) {
      const cfgPlanos = await config();
      return json(res, 200, { faixas: cfgPlanos.faixas, whatsapp_renovacao: cfgPlanos.whatsapp_renovacao });
    }
    const ehCadastro = req.method === 'POST' && req.body &&
      ['assinar_pix', 'status_assinatura', 'ja_paguei'].includes(req.body.acao);
    const [cfg, b] = await Promise.all([config(), ehCadastro ? Promise.resolve(null) : barbearia(slug)]);
    if (!b && !ehCadastro) return json(res, 404, { erro: 'Barbearia não encontrada' });
    const ativo = b ? planoAtivo(b) : false;

    if (req.method === 'GET' && !ativo) {
      const perfil = await perfilBarbearia(b);
      if (res.setHeader) res.setHeader('Cache-Control', 'public, s-maxage=5, stale-while-revalidate=15');
      return json(res, 200, {
        barbearia: { nome: b.nome, slug: b.slug, whatsapp: perfil.whatsapp_business.numero, whatsapp_business: perfil.whatsapp_business, mensagens: perfil.whatsapp_business.mensagens, instagram: perfil.instagram, tema: perfil.tema || 'barbearia', logo_url: perfil.logo_url || '' },
        ativo: false, hoje: hojeSP(),
        whatsapp_renovacao: cfg.whatsapp_renovacao, faixas: cfg.faixas,
        servicos: [], barbeiros: [], horarios: [], barbeiro_servicos: [], ocupados: [], posts: null, produtos: null,
        horario_padrao: HORARIO_PADRAO,
      });
    }
    if (req.method === 'GET') {
      const q = req.query || {};
      // Loja sozinha: produtos ativos (com foto) só quando a aba Loja abre;
      // cliente pede pelo WhatsApp do negócio.
      if ((q.loja === '1' || q.loja === 'true') && (q.so_loja === '1' || q.so_loja === 'true')) {
        const [produtos, perfilLoja] = await Promise.all([produtosLoja(b), perfilBarbearia(b)]);
        if (res.setHeader) res.setHeader('Cache-Control', 'public, s-maxage=10, stale-while-revalidate=30');
        return json(res, 200, { ativo: true,
          barbearia: { nome: b.nome, slug: b.slug, whatsapp: perfilLoja.whatsapp_business.numero },
          produtos });
      }
      // Social legada paginada: abrir/rolar o feed não baixa serviços,
      // agenda nem mídia (posts leves, 8 por página).
      if ((q.social === '1' || q.social === 'true') && (q.so_social === '1' || q.so_social === 'true')) {
        const feed = await feedSocial(b, { pagina: q.pagina, limite: q.limite || 8, fingerprint: q.fp });
        if (res.setHeader) res.setHeader('Cache-Control', 'private, max-age=15, stale-while-revalidate=60');
        return json(res, 200, { ativo: true, barbearia: { nome: b.nome, slug: b.slug }, ...feed });
      }
      const em60 = new Date(Date.now() + 60 * 864e5).toISOString().slice(0, 10);
      const querSocial = req.query && (req.query.social === '1' || req.query.social === 'true');
      // Abertura leve: fotos/posts (pesados) só quando a aba Social é aberta.
      let [servicosBrutos, barbeiros, ocupadosBrutos, posts, perfil] = await Promise.all([
        sb('servicos?barbearia_id=eq.' + b.id + '&ativo=eq.true&select=id,nome,preco,duracao_min,ativo'),
        sb('barbeiros?barbearia_id=eq.' + b.id + '&ativo=eq.true&select=id,nome,ativo'),
        sb('agendamentos?barbearia_id=eq.' + b.id + '&status=eq.confirmado&data=gte.' + hojeSP() + '&data=lte.' + em60 + '&select=barbeiro_id,servico_id,data,horario'),
        querSocial ? feedSocial(b, { pagina: req.query.pagina, limite: req.query.limite || 8, fingerprint: req.query.fp }) : Promise.resolve(null),
        perfilBarbearia(b),
      ]);
      const feed = posts; posts = feed ? feed.posts : null;
      const { servicos, mapa } = normalizarServicos(servicosBrutos);
      const ocupados = ocupadosBrutos.map(o => ({ ...o, servico_id: mapa[o.servico_id] || o.servico_id }));
      const bIds = barbeiros.map(x => x.id);
      let horarios = [], vinculos = [];
      if (bIds.length) {
        [horarios, vinculos] = await Promise.all([
          sb('barbeiro_horarios?barbeiro_id=in.(' + bIds.join(',') + ')&select=barbeiro_id,dia_semana,inicio,fim,almoco_inicio,almoco_fim,folga'),
          sb('barbeiro_servicos?barbeiro_id=in.(' + bIds.join(',') + ')&select=barbeiro_id,servico_id,preco,duracao_min,ativo'),
        ]);
        vinculos = normalizarVinculos(vinculos, servicos, mapa);
      }
      if (res.setHeader) res.setHeader('Cache-Control', querSocial ? 'private, max-age=10, stale-while-revalidate=30' : 'public, s-maxage=10, stale-while-revalidate=30');
      return json(res, 200, {
        barbearia: { nome: b.nome, slug: b.slug, whatsapp: perfil.whatsapp_business.numero, whatsapp_business: perfil.whatsapp_business, mensagens: perfil.whatsapp_business.mensagens, instagram: perfil.instagram, tema: perfil.tema || 'barbearia', logo_url: perfil.logo_url || '' },
        ativo, hoje: hojeSP(),
        notificacoes_cliente: statusPushCliente(),
        whatsapp_renovacao: cfg.whatsapp_renovacao, faixas: cfg.faixas,
        servicos, barbeiros, horarios, barbeiro_servicos: vinculos, ocupados, posts, produtos: null,
        social_tem_mais: feed ? feed.tem_mais : false, social_proxima_pagina: feed ? feed.proxima_pagina : null,
        horario_padrao: HORARIO_PADRAO,
      });
    }
    if (req.method !== 'POST') return json(res, 405, { erro: 'Método não permitido' });
    const d = req.body || {};

    // Status do cadastro e botão "Já paguei". O botão só registra o aviso e
    // consulta o estado: ele NÃO libera login. A liberação automática exige
    // confirmação segura do provedor via /api/pagamento-webhook; com o Pix
    // manual atual (sem webhook), continua valendo comprovante + ADM.
    if (d.acao === 'status_assinatura' || d.acao === 'ja_paguei') {
      const assinaturaId = String(d.assinatura_id || '');
      const loginStatus = normalizarLogin(d.login);
      const whatsStatus = whatsappCanonico(d.whatsapp);
      let assinatura = uuidOk(assinaturaId) ? await buscarAssinatura(assinaturaId) : null;
      if (!assinatura || normalizarLogin(assinatura.login) !== loginStatus ||
          whatsappCanonico(assinatura.whatsapp) !== whatsStatus) {
        return json(res, 404, { erro: 'Cadastro não encontrado para este login/WhatsApp.' });
      }
      if (d.acao === 'ja_paguei' && assinatura.status === 'pendente') {
        assinatura = await registrarPagamentoInformado(assinatura) || assinatura;
      }
      const automatica = confirmacaoAutomaticaDisponivel();
      const liberado = assinatura.status === 'aprovada';
      const mensagens = {
        aprovada: 'Pagamento confirmado e login liberado! Entre no painel com o login ' +
          normalizarLogin(assinatura.login) + ' e a senha cadastrada.',
        processando_pagamento: 'Pagamento confirmado recebido. Liberando seu login…',
        recusada: 'Este cadastro foi recusado. Fale com o ADM.',
        pendente: automatica
          ? 'Aguardando a confirmação segura do pagamento. Assim que o provedor confirmar, seu login é liberado automaticamente, sem esperar o ADM.'
          : 'Aguardando confirmação do pagamento. O Pix manual atual não confirma sozinho: envie o comprovante no WhatsApp para o ADM liberar. Tocar em “Já paguei” não libera sem verificação.',
      };
      return json(res, 200, {
        ok: true,
        assinatura_id: assinatura.id,
        status: assinatura.status,
        liberado,
        pagamento_informado: !!assinatura.pagamento_informado,
        confirmacao_automatica_disponivel: automatica,
        login: liberado ? normalizarLogin(assinatura.login) : null,
        slug: liberado ? assinatura.slug : null,
        link_chat: liberado ? '/?b=' + assinatura.slug : null,
        mensagem: mensagens[assinatura.status] || mensagens.pendente,
      });
    }

    // Assinar/contratar (novo usuário) e renovar funcionam mesmo bloqueado.
    // Nova assinatura nasce PENDENTE: login/barbearia só são criados após
    // confirmação segura do pagamento (webhook do provedor) ou, no Pix
    // manual sem webhook, após o ADM confirmar o comprovante.
    if (d.acao === 'assinar_pix') {
      const nomeBarbearia = String(d.nome_barbearia || '').trim().slice(0, 80);
      const nomeMaster = String(d.nome_master || '').trim().slice(0, 80);
      const login = normalizarLogin(d.login);
      const senha = String(d.senha || '');
      const whats = whatsappCanonico(d.whatsapp);
      if (!nomeBarbearia || !nomeMaster || !/^[a-z0-9._-]{3,40}$/.test(login) || senha.length < 4 || whats.length < 12)
        return json(res, 400, { erro: 'Preencha nome da barbearia, seu nome, WhatsApp com DDD, login (letras/números, sem acento/espaço) e senha (mín. 4).' });
      if (d.senha_confirmacao != null && String(d.senha_confirmacao) !== senha)
        return json(res, 400, { erro: 'As senhas não conferem. Digite a mesma senha nos dois campos.' });
      const slug = slugify(nomeBarbearia);
      const limite = [1, 3, 5].includes(Number(d.limite_barbeiros)) ? Number(d.limite_barbeiros) : 1;
      const plano = d.plano === 'anual' ? 'anual' : 'mensal';
      // Código opcional de ATIVAÇÃO VITALÍCIA, liberado só pelo dono.
      // Se informado, precisa ser válido: código errado NÃO vira Pix nem
      // cadastro pendente, para a pessoa conferir e tentar de novo.
      const codigo = String(d.codigo || d.codigo_vitalicio || '').trim().toUpperCase().slice(0, 80);
      const [usuariosExistentes, slugExiste, pedidos, codigoRow] = await Promise.all([
        sb('usuarios?select=login&limit=500'),
        barbearia(slug),
        sb('configuracoes?chave=like.assinatura:*&select=valor').catch(() => []),
        codigo ? sb('codigos_vitalicios?codigo=eq.' + encodeURIComponent(codigo) + '&revogado=eq.false&select=*').then(r => r[0] || null) : Promise.resolve(null),
      ]);
      if (codigo && (!codigoRow || codigoRow.usado_por))
        return json(res, 400, { erro: 'Código inválido' });
      if ((usuariosExistentes || []).some(x => normalizarLogin(x.login) === login))
        return json(res, 409, { erro: 'Esse login já existe. Escolha outro login.' });
      if (slugExiste) return json(res, 409, { erro: 'Já existe uma barbearia com esse nome/link. Ajuste o nome da barbearia.' });
      // Cadastro repetido não cria outro pedido nem libera login: se já há
      // pedido pendente deste login/WhatsApp, devolve o mesmo Pix/comprovante
      // para a pessoa terminar de pagar; login/nome pendente de outra pessoa
      // fica reservado até o ADM confirmar ou recusar.
      const pendentes = (pedidos || []).map(x => x.valor).filter(x => x && x.status === 'pendente');
      const meuPendente = pendentes.find(x => normalizarLogin(x.login) === login && whatsappCanonico(x.whatsapp) === whats);
      // Com código válido, não devolve o Pix do pendente: cai na ativação
      // vitalícia abaixo e o login é criado/liberado na hora.
      if (meuPendente && !codigo) {
        const limiteP = [1, 3, 5].includes(Number(meuPendente.limite_barbeiros)) ? Number(meuPendente.limite_barbeiros) : 1;
        const planoP = meuPendente.plano === 'anual' ? 'anual' : 'mensal';
        const valorP = Number(meuPendente.valor || (cfg.faixas[limiteP] || cfg.faixas[1])[planoP]);
        const referenciaP = meuPendente.referencia_pagamento || referenciaPagamento(meuPendente.id);
        const automaticaP = confirmacaoAutomaticaDisponivel();
        const msgP = `Olá! Quero assinar o plano ${planoP} (até ${limiteP} barbeiro${limiteP > 1 ? 's' : ''}) por R$ ${valorP.toFixed(2).replace('.', ',')}.\nBarbearia: ${meuPendente.nome_barbearia}\nNome: ${meuPendente.nome_master}\nLogin: ${meuPendente.login}\nPedido: ${meuPendente.id}\nSegue o comprovante do Pix.`;
        return json(res, 200, { ok: true, pendente: true, status: 'pendente', assinatura_id: meuPendente.id, valor: valorP, limite_barbeiros: limiteP, plano: planoP,
          referencia_pagamento: referenciaP, confirmacao_automatica_disponivel: automaticaP,
          pix: cfg.pix, payload: pixPayload(cfg.pix, valorP, 'KAUAN', 'JAU', referenciaP),
          mensagem: automaticaP
            ? 'Seu cadastro está aguardando pagamento. Pague o Pix abaixo: assim que o provedor confirmar, seu login é liberado automaticamente, sem esperar o ADM.'
            : 'Seu cadastro já está pendente aguardando pagamento. Pague o Pix abaixo e envie o comprovante no WhatsApp — o Pix manual atual não confirma sozinho, então só depois da verificação seu login e senha são liberados.',
          link_whatsapp_comprovante: 'https://wa.me/' + cfg.whatsapp_renovacao + '?text=' + encodeURIComponent(msgP) });
      }
      if (!meuPendente && pendentes.some(x => normalizarLogin(x.login) === login))
        return json(res, 409, { erro: 'Esse login já tem um cadastro pendente aguardando confirmação. Escolha outro login ou fale com o ADM.' });
      if (!meuPendente && pendentes.some(x => slugify(x.slug || x.nome_barbearia) === slug))
        return json(res, 409, { erro: 'Já existe um cadastro pendente com esse nome de barbearia. Ajuste o nome ou fale com o ADM.' });
      if (codigo) {
        // Ativação vitalícia: cria e libera na hora, sem Pix e sem esperar
        // confirmação do ADM. A faixa escolhida define o limite de barbeiros.
        const bNova = (await sb('barbearias', { method: 'POST', body: JSON.stringify({
          nome: nomeBarbearia, slug, whatsapp: whats,
          plano: 'vitalicio', limite_barbeiros: limite, status: 'ativo', vence_em: null }) }))[0];
        try {
          const usr = (await sb('usuarios', { method: 'POST', body: JSON.stringify({
            barbearia_id: bNova.id, nome: nomeMaster, login,
            senha_hash: hash(senha), telefone: whats, papel: 'master', ativo: true }) }))[0];
          await sb('barbeiros', { method: 'POST', body: JSON.stringify({ barbearia_id: bNova.id, usuario_id: usr.id, nome: nomeMaster, ativo: true }) });
          await sb('servicos', { method: 'POST', body: JSON.stringify(SERVICOS_REAIS.map(([nomeServ, preco]) =>
            ({ barbearia_id: bNova.id, nome: nomeServ, preco, duracao_min: 30, ativo: true }))) }).catch(() => null);
          // Consome o código só com a conta pronta e só se ainda estiver livre;
          // se outra ativação usou o mesmo código no meio, desfaz esta conta.
          const consumido = await sb('codigos_vitalicios?id=eq.' + codigoRow.id + '&revogado=eq.false&usado_por=is.null',
            { method: 'PATCH', body: JSON.stringify({ usado_por: bNova.id, usado_em: new Date().toISOString() }) });
          if (!Array.isArray(consumido) || !consumido.length)
            throw new Error('CODIGO_JA_USADO');
        } catch (e) {
          try { await sb('barbearias?id=eq.' + bNova.id, { method: 'DELETE' }); } catch {}
          if (e.message === 'CODIGO_JA_USADO')
            return json(res, 409, { erro: 'Código inválido' });
          throw e;
        }
        if (meuPendente) {
          try { await salvarConfigChave('assinatura:' + meuPendente.id,
            { ...meuPendente, status: 'aprovada', plano: 'vitalicio', valor: 0, barbearia_id: bNova.id, aprovada_em: new Date().toISOString(), ativacao_vitalicia: true }); } catch {}
        }
        return json(res, 201, { ok: true, liberado: true, vitalicio: true, plano: 'vitalicio', limite_barbeiros: limite,
          login, slug: bNova.slug, link_chat: '/?b=' + bNova.slug,
          mensagem: 'Login criado! Código válido: cadastro vitalício liberado sem Pix. Entre no painel com o login ' + login + ' e a senha que você cadastrou. Link do cliente: /?b=' + bNova.slug });
      }
      const valor = (cfg.faixas[limite] || cfg.faixas[1])[plano];
      const id = crypto.randomUUID();
      const referencia = referenciaPagamento(id);
      const automatica = confirmacaoAutomaticaDisponivel();
      const pendente = { id, status: 'pendente', nome_barbearia: nomeBarbearia, slug, nome_master: nomeMaster,
        login, senha_hash: hash(senha), whatsapp: whats, limite_barbeiros: limite, plano, valor,
        referencia_pagamento: referencia, pagamento_status: 'aguardando',
        confirmacao_automatica_disponivel: automatica,
        criado_em: new Date().toISOString() };
      await salvarConfigChave('assinatura:' + id, pendente);
      const msg = `Olá! Quero assinar o plano ${plano} (até ${limite} barbeiro${limite > 1 ? 's' : ''}) por R$ ${Number(valor).toFixed(2).replace('.', ',')}.\nBarbearia: ${nomeBarbearia}\nNome: ${nomeMaster}\nLogin: ${login}\nPedido: ${id}\nSegue o comprovante do Pix.`;
      return json(res, 201, { ok: true, pendente: true, status: 'pendente', assinatura_id: id, valor, limite_barbeiros: limite, plano,
        referencia_pagamento: referencia, confirmacao_automatica_disponivel: automatica,
        pix: cfg.pix, payload: pixPayload(cfg.pix, valor, 'KAUAN', 'JAU', referencia),
        mensagem: automatica
          ? 'Cadastro criado. Pague o Pix abaixo: assim que o provedor confirmar o pagamento, seu login é liberado automaticamente, sem esperar o ADM.'
          : 'Cadastro pendente criado. Pague o Pix e envie o comprovante no WhatsApp. O Pix manual atual não confirma sozinho: só depois da verificação do pagamento seu login e senha são liberados — antes disso não entra no painel.',
        link_whatsapp_comprovante: 'https://wa.me/' + cfg.whatsapp_renovacao + '?text=' + encodeURIComponent(msg) });
    }
    if (d.acao === 'pix') {
      const limite = [1, 3, 5].includes(Number(d.limite_barbeiros)) ? Number(d.limite_barbeiros) : (b.limite_barbeiros || 1);
      const faixa = cfg.faixas[limite] || cfg.faixas[1];
      const valor = d.plano === 'anual' ? faixa.anual : faixa.mensal;
      const planoPix = d.plano === 'anual' ? 'anual' : 'mensal';
      const msgPix = `Olá! Paguei a renovação do plano ${planoPix} (até ${limite} barbeiro${limite > 1 ? 's' : ''}) da ${b.nome}. Segue o comprovante.`;
      return json(res, 200, { ok: true, valor, limite_barbeiros: limite, plano: planoPix, pix: cfg.pix, payload: pixPayload(cfg.pix, valor), link_whatsapp_comprovante: 'https://wa.me/' + cfg.whatsapp_renovacao + '?text=' + encodeURIComponent(msgPix) });
    }
    if (d.acao === 'aplicar_codigo') {
      const c = (await sb('codigos_vitalicios?codigo=eq.' + encodeURIComponent(String(d.codigo || '').trim().toUpperCase()) + '&revogado=eq.false&select=*'))[0];
      if (!c || c.usado_por) return json(res, 400, { erro: 'Código inválido ou já usado' });
      await sb('barbearias?id=eq.' + b.id, { method: 'PATCH', body: JSON.stringify({ status: 'ativo', plano: 'vitalicio', vence_em: null }) });
      await sb('codigos_vitalicios?id=eq.' + c.id, { method: 'PATCH', body: JSON.stringify({ usado_por: b.id, usado_em: new Date().toISOString() }) });
      return json(res, 200, { ok: true, mensagem: 'Código vitalício aplicado. Sistema liberado!' });
    }

    if (!ativo) return json(res, 403, { erro: 'Sistema bloqueado por plano. Renove para continuar.', bloqueado: true, pix: cfg.pix, faixas: cfg.faixas });

    // Push do cliente: lembrete diário para agendar (pausa 7 dias ao
    // agendar — api/_push_cliente.js). Sem login, só o aparelho.
    if (d.acao === 'push_cliente_status') {
      return json(res, 200, { ok: true,
        notificacoes_cliente: await statusPushClienteAparelho(b.id, String(d.endpoint || '')) });
    }
    if (d.acao === 'push_cliente_ativar') {
      const whatsPush = whatsappCanonico(d.whatsapp || '');
      if (d.whatsapp && whatsPush.length < 12)
        return json(res, 400, { erro: 'Informe seu WhatsApp com DDD' });
      const registrado = await registrarPushCliente(b, d.subscription, {
        whatsapp: whatsPush, nome: d.nome,
        userAgent: req.headers && req.headers['user-agent'],
      });
      if (!registrado) return json(res, 400, { erro: 'Não consegui registrar este aparelho. Tente de novo.' });
      return json(res, 200, { ok: true,
        notificacoes_cliente: { ...statusPushCliente(), este_aparelho: true, pausado_ate: registrado.pausado_ate },
        mensagem: 'Notificações ativadas! Todo dia eu te lembro de agendar — quando você agendar, paro e só volto na outra semana.' });
    }
    if (d.acao === 'push_cliente_desativar') {
      const endpoint = String(d.endpoint || '');
      if (!endpoint) return json(res, 400, { erro: 'Aparelho não identificado para desativar.' });
      await removerPushCliente(b.id, endpoint);
      return json(res, 200, { ok: true,
        notificacoes_cliente: { ...statusPushCliente(), este_aparelho: false },
        mensagem: 'Notificações desativadas neste aparelho.' });
    }

    if (d.acao === 'consultar' || d.acao === 'cancelar') {
      const whats = whatsappCanonico(d.whatsapp);
      if (whats.length < 12) return json(res, 400, { erro: 'Informe seu WhatsApp com DDD' });
      // Busca futuros e compara WhatsApp canônico: registros antigos podem
      // estar com/sem DDI 55, com máscara ou só DDD+número.
      const [futuros, servicosBrutos, barbeiros, perfil] = await Promise.all([
        sb('agendamentos?barbearia_id=eq.' + b.id + '&status=eq.confirmado&data=gte.' + hojeSP() + '&select=id,barbeiro_id,servico_id,cliente_nome,cliente_whatsapp,data,horario,preco,status&order=data,horario&limit=1000'),
        sb('servicos?barbearia_id=eq.' + b.id + '&select=id,nome,preco,duracao_min,ativo'),
        sb('barbeiros?barbearia_id=eq.' + b.id + '&select=id,nome'),
        perfilBarbearia(b).catch(() => ({})),
      ]);
      const whatsBusiness = normalizarWhatsAppBusiness(perfil.whatsapp_business, b);
      const rows = futuros.filter(a => mesmoWhatsapp(a.cliente_whatsapp, whats));
      const { servicos, mapa } = normalizarServicos(servicosBrutos);
      // Resposta enxuta: nunca devolve nome/WhatsApp nem dados de outros
      // clientes — só os horários confirmados deste WhatsApp nesta barbearia.
      const detalhe = a => ({
        id: a.id, data: String(a.data).slice(0, 10), horario: String(a.horario).slice(0, 5),
        preco: a.preco, status: a.status, pode_cancelar: podeCancelarCliente(a),
        servico_nome: (servicos.find(s => s.id === (mapa[a.servico_id] || a.servico_id)) || {}).nome || '',
        barbeiro_nome: (barbeiros.find(x => x.id === a.barbeiro_id) || {}).nome || '',
      });
      if (d.acao === 'consultar') return json(res, 200, { agendamentos: rows.map(detalhe) });
      if (!uuidOk(d.id)) return json(res, 400, { erro: 'Agendamento inválido. Busque de novo e toque em cancelar.' });
      const alvo = rows.find(a => a.id === d.id);
      if (!alvo) {
        // Idempotente: se já foi cancelado (toque duplo/outra tela), confirma.
        const ja = (await sb('agendamentos?id=eq.' + d.id + '&barbearia_id=eq.' + b.id + '&select=id,cliente_whatsapp,status'))[0];
        if (ja && ja.status === 'cancelado' && mesmoWhatsapp(ja.cliente_whatsapp, whats))
          return json(res, 200, { ok: true, ja_cancelado: true, mensagem: 'Agendamento já estava cancelado. Horário livre.' });
        return json(res, 404, { erro: 'Agendamento não encontrado para este WhatsApp. Confira o número com DDD.' });
      }
      if (!podeCancelarCliente(alvo))
        return json(res, 409, { erro: 'Esse horário já passou e não pode mais ser cancelado aqui. Fale com a barbearia pelo WhatsApp.' });
      const atualizado = await sb('agendamentos?id=eq.' + alvo.id + '&barbearia_id=eq.' + b.id + '&status=eq.confirmado', { method: 'PATCH', body: JSON.stringify({ status: 'cancelado' }) });
      if (!Array.isArray(atualizado) || !atualizado.length) return json(res, 409, { erro: 'Não consegui cancelar agora. Busque de novo e tente outra vez.' });
      // Cancelou sem outro horário futuro: lembrete diário volta amanhã.
      await retomarLembreteAposCancelar(b, whats);
      const det = detalhe(alvo);
      const msg = renderMensagemWhats(whatsBusiness.mensagens.cancelamento, {
        nome: alvo.cliente_nome, cliente: alvo.cliente_nome, whatsapp_cliente: whatsappCanonico(alvo.cliente_whatsapp), servico: det.servico_nome, data: fmtData(alvo.data),
        hora: String(alvo.horario).slice(0, 5), barbearia: b.nome, barbeiro: det.barbeiro_nome, endereco: b.slug === 'bruno-prado-barbearia' ? ENDERECO_WHATS : '',
      }) + `\nCliente: ${alvo.cliente_nome} (${alvo.cliente_whatsapp})`;
      return json(res, 200, { ok: true, mensagem: 'Agendamento cancelado. Horário livre.', link_whatsapp_barbearia: linkWhatsApp(whatsBusiness.numero, msg) });
    }

    // Agendar: cliente só nome + WhatsApp, nasce confirmado
    if (!d.nome || soDigitos(d.whatsapp).length < 10 || !uuidOk(d.servico_id) || !uuidOk(d.barbeiro_id) || !/^\d{4}-\d{2}-\d{2}$/.test(d.data || '') || !/^\d{2}:\d{2}/.test(d.horario || ''))
      return json(res, 400, { erro: 'Preencha serviço, barbeiro, data, horário, nome e WhatsApp' });
    if (d.data < hojeSP()) return json(res, 400, { erro: 'Essa data já passou' });
    const [servicosBrutos, barb, vinculosBrutos, horarios, perfil] = await Promise.all([
      sb('servicos?barbearia_id=eq.' + b.id + '&ativo=eq.true&select=*'),
      sb('barbeiros?id=eq.' + d.barbeiro_id + '&barbearia_id=eq.' + b.id + '&ativo=eq.true&select=*').then(r => r[0]),
      sb('barbeiro_servicos?barbeiro_id=eq.' + d.barbeiro_id + '&select=*'),
      sb('barbeiro_horarios?barbeiro_id=eq.' + d.barbeiro_id + '&select=*'),
      perfilBarbearia(b).catch(() => ({})),
    ]);
    const whatsBusiness = normalizarWhatsAppBusiness(perfil.whatsapp_business, b);
    const { servicos: servicosNorm, mapa } = normalizarServicos(servicosBrutos);
    const serv = servicosNorm.find(s => s.id === (mapa[d.servico_id] || d.servico_id));
    if (!serv || !barb) return json(res, 400, { erro: 'Serviço ou barbeiro inválido' });

    const vinculos = normalizarVinculos(vinculosBrutos, servicosNorm, mapa);
    const vinc = vinculos.find(v => v.servico_id === serv.id);
    if (vinculos.length && (!vinc || vinc.ativo === false)) return json(res, 400, { erro: barb.nome + ' não atende esse serviço' });
    // Serviço do catálogo real: preço é sempre o real, mesmo se houver
    // duplicado/vínculo divergente no banco.
    const preco = servicoReal(serv.nome) ? serv.preco : (vinc && vinc.preco != null ? vinc.preco : serv.preco);
    const duracao = (vinc && vinc.duracao_min) || serv.duracao_min || 30;

    const diaSemana = new Date(d.data + 'T12:00:00Z').getUTCDay();
    const regra = horarios.find(h => h.dia_semana === diaSemana) || HORARIO_PADRAO[diaSemana];
    const ini = min(d.horario), fim = ini + duracao;
    if (!regra || regra.folga || ini < min(regra.inicio) || fim > min(regra.fim) ||
        (regra.almoco_inicio && ini < min(regra.almoco_fim) && fim > min(regra.almoco_inicio)))
      return json(res, 400, { erro: 'Horário fora do atendimento desse barbeiro' });

    const doDia = await sb('agendamentos?barbeiro_id=eq.' + barb.id + '&data=eq.' + d.data + '&status=eq.confirmado&select=horario,servico_id');
    const conflito = doDia.some(a => {
      const durA = (servicosNorm.find(s => s.id === (mapa[a.servico_id] || a.servico_id)) || {}).duracao_min || 30;
      return ini < min(a.horario) + durA && fim > min(a.horario);
    });
    if (conflito) return json(res, 409, { erro: 'Horário já ocupado para este barbeiro. Escolha outro.' });

    try {
      const rows = await sb('agendamentos', {
        method: 'POST',
        body: JSON.stringify({ barbearia_id: b.id, barbeiro_id: barb.id, servico_id: serv.id, cliente_nome: String(d.nome).slice(0, 80), cliente_whatsapp: whatsappCanonico(d.whatsapp), data: d.data, horario: String(d.horario).slice(0, 5), preco, status: 'confirmado' }),
      });
      const varsMsg = {
        nome: String(d.nome).slice(0, 80), cliente: String(d.nome).slice(0, 80),
        whatsapp_cliente: whatsappCanonico(d.whatsapp),
        servico: serv.nome, data: fmtData(d.data),
        hora: String(d.horario).slice(0, 5), barbearia: b.nome, barbeiro: barb.nome, endereco: b.slug === 'bruno-prado-barbearia' ? ENDERECO_WHATS : '',
      };
      const msgCliente = renderMensagemWhats(whatsBusiness.mensagens.confirmacao, varsMsg);
      const msgBarbearia = `Novo agendamento confirmado na ${b.nome}!\nCliente: ${d.nome} (${whatsappCanonico(d.whatsapp)})\nServiço: ${serv.nome}\nBarbeiro: ${barb.nome}\nData: ${fmtData(d.data)} às ${String(d.horario).slice(0, 5)}`;
      /* Avisos do novo agendamento, em paralelo e sem desfazer nada se
         falharem (links wa.me abaixo continuam disponíveis):
         1) confirmação ao cliente pela API oficial da Meta, se ativa;
         2) WhatsApp ao usuário (master + barbeiro do horário) pela mesma
            API, nos números pessoais salvos — template próprio aprovado
            no modo template, texto livre só na janela de 24h;
         3) push no celular de quem ativou no Painel Usuário (master de
            todos, barbeiro só dos dele), se o servidor tiver VAPID.
         Sem configuração, cada um volta como fallback honesto. */
      const cfgApi = await carregarConfigWhatsAppApi(b.id).catch(() => null);
      const avisoPush = {
        titulo: 'Novo agendamento · ' + b.nome,
        corpo: varsMsg.cliente + ' · ' + serv.nome + ' com ' + barb.nome +
          ' · ' + varsMsg.data + ' às ' + varsMsg.hora,
        tag: 'agendamento-' + ((rows[0] && rows[0].id) || ''),
        agendamento_id: rows[0] && rows[0].id,
      };
      const [, resCliente, resUsuario, resPush] = await Promise.allSettled([
        // Agendou: pausa o lembrete diário deste cliente por 7 dias
        // (outra semana), ligando o aparelho se o endpoint veio junto.
        pausarLembreteAposAgendar(b, {
          whatsapp: d.whatsapp, nome: d.nome, data: d.data, horario: d.horario,
          endpoint: typeof d.push_endpoint === 'string' ? d.push_endpoint : null,
        }),
        (async () => {
          const r = await enviarWhatsAppApi(cfgApi, d.whatsapp, varsMsg, msgCliente);
          if (r.tentado) await registrarResultadoWhatsAppApi(b.id, 'ultimo_envio', r);
          return r;
        })(),
        (async () => {
          // Números pessoais do master e do barbeiro do horário; o número
          // Business remetente nunca é destinatário de si mesmo.
          let destinatarios = [];
          try {
            const usuarios = await sb('usuarios?barbearia_id=eq.' + b.id +
              '&ativo=eq.true&select=id,papel,telefone&limit=100');
            destinatarios = (usuarios || [])
              .filter(u => u.papel === 'master' || (barb.usuario_id && u.id === barb.usuario_id))
              .map(u => whatsappCanonico(u.telefone))
              .filter(n => n.length >= 12 && n.length <= 13 && n !== whatsBusiness.numero);
          } catch { /* sem números: fallback honesto abaixo */ }
          const r = await enviarWhatsAppNovoAgendamento(cfgApi, destinatarios, varsMsg, msgBarbearia);
          if (r.tentado) await registrarResultadoWhatsAppApi(b.id, 'ultimo_envio_usuario', r);
          return r;
        })(),
        enviarPushNovoAgendamento(b, barb, avisoPush),
      ]);
      const whatsappAutomatico = resCliente.status === 'fulfilled' ? resCliente.value
        : { tentado: false, enviado: false, fallback: true, mensagem: 'API oficial não configurada. A mensagem será gerada para envio pelo WhatsApp.' };
      const whatsappUsuario = resUsuario.status === 'fulfilled' ? resUsuario.value
        : { tentado: false, enviado: false, enviados: 0, destinatarios: 0, fallback: true, mensagem: 'WhatsApp ao usuário não enviado agora.' };
      const pushUsuario = resPush.status === 'fulfilled' ? resPush.value
        : { configurado: false, tentado: false, enviados: 0, aparelhos: 0, fallback: true, mensagem: 'Push não enviado agora.' };
      return json(res, 201, {
        ok: true, agendamento: rows[0], mensagem_whatsapp: msgCliente,
        whatsapp_automatico: whatsappAutomatico,
        // Só contagens/status, sem número nem endpoint de ninguém.
        notificacoes_usuario: { whatsapp: whatsappUsuario, push: pushUsuario },
        link_whatsapp_cliente: linkWhatsApp(d.whatsapp, msgCliente),
        link_whatsapp_barbearia: linkWhatsApp(whatsBusiness.numero, msgBarbearia),
      });
    } catch (e) {
      if (/duplicate|unique/i.test(e.message)) return json(res, 409, { erro: 'Horário já ocupado para este barbeiro. Escolha outro.' });
      throw e;
    }
  } catch (e) { return erro(res, e); }
};
