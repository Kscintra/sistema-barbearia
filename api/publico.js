const crypto = require('crypto');
const { sb, hash, slugify, salvarConfigChave, barbearia, perfilBarbearia, planoAtivo, diasRestantes, hojeSP, config, pixPayload, soDigitos, whatsappCanonico, mesmoWhatsapp, normalizarServicos, normalizarVinculos, servicoReal, uuidOk, json, erro, WHATS_BARBEARIA, ENDERECO_WHATS } = require('./_lib');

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

async function feed(bid) {
  const posts = await sb('posts?barbearia_id=eq.' + bid + '&select=id,autor_nome,autor_tipo,texto,foto_url,fixado,promovido,criado_em&order=fixado.desc,promovido.desc,criado_em.desc&limit=30');
  if (!posts.length) return [];
  const ids = posts.map(p => p.id).join(',');
  const [comentarios, likes] = await Promise.all([
    sb('comentarios?post_id=in.(' + ids + ')&select=id,post_id,autor_nome,texto,criado_em&order=criado_em').catch(() => []),
    sb('post_likes?post_id=in.(' + ids + ')&select=post_id,fingerprint').catch(() => []),
  ]);
  return posts.map(p => ({
    ...p,
    comentarios: comentarios.filter(c => c.post_id === p.id),
    curtidas: likes.filter(l => l.post_id === p.id).length,
    curtido_por: likes.filter(l => l.post_id === p.id).map(l => l.fingerprint),
  }));
}

module.exports = async (req, res) => {
  try {
    const slug = (req.query && req.query.slug) || (req.body && req.body.slug) || 'bruno-prado-barbearia';
    const [b, cfg] = await Promise.all([barbearia(slug), config()]);
    if (!b) return json(res, 404, { erro: 'Barbearia não encontrada' });
    const ativo = planoAtivo(b);

    if (req.method === 'GET' && !ativo) {
      const perfil = await perfilBarbearia(b);
      if (res.setHeader) res.setHeader('Cache-Control', 'public, s-maxage=5, stale-while-revalidate=15');
      return json(res, 200, {
        barbearia: { nome: b.nome, slug: b.slug, whatsapp: b.whatsapp || WHATS_BARBEARIA, instagram: perfil.instagram, plano: b.plano, limite_barbeiros: b.limite_barbeiros, vence_em: b.vence_em, status: b.status },
        ativo: false, dias_restantes: diasRestantes(b), hoje: hojeSP(),
        pix: cfg.pix, whatsapp_renovacao: cfg.whatsapp_renovacao, faixas: cfg.faixas,
        servicos: [], barbeiros: [], horarios: [], barbeiro_servicos: [], ocupados: [], posts: null,
        horario_padrao: HORARIO_PADRAO,
      });
    }
    if (req.method === 'GET') {
      const em60 = new Date(Date.now() + 60 * 864e5).toISOString().slice(0, 10);
      const querSocial = req.query && (req.query.social === '1' || req.query.social === 'true');
      // Abertura leve: fotos/posts (pesados) só quando a aba Social é aberta.
      const [servicosBrutos, barbeiros, ocupadosBrutos, posts, perfil] = await Promise.all([
        sb('servicos?barbearia_id=eq.' + b.id + '&ativo=eq.true&select=id,nome,preco,duracao_min,ativo'),
        sb('barbeiros?barbearia_id=eq.' + b.id + '&ativo=eq.true&select=id,nome'),
        sb('agendamentos?barbearia_id=eq.' + b.id + '&status=eq.confirmado&data=gte.' + hojeSP() + '&data=lte.' + em60 + '&select=barbeiro_id,servico_id,data,horario'),
        querSocial ? feed(b.id) : Promise.resolve(null),
        perfilBarbearia(b),
      ]);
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
        barbearia: { nome: b.nome, slug: b.slug, whatsapp: b.whatsapp || WHATS_BARBEARIA, instagram: perfil.instagram, plano: b.plano, limite_barbeiros: b.limite_barbeiros, vence_em: b.vence_em, status: b.status },
        ativo, dias_restantes: diasRestantes(b), hoje: hojeSP(),
        pix: cfg.pix, whatsapp_renovacao: cfg.whatsapp_renovacao, faixas: cfg.faixas,
        servicos, barbeiros, horarios, barbeiro_servicos: vinculos, ocupados, posts,
        horario_padrao: HORARIO_PADRAO,
      });
    }
    if (req.method !== 'POST') return json(res, 405, { erro: 'Método não permitido' });
    const d = req.body || {};

    // Assinar/contratar (novo usuário) e renovar funcionam mesmo bloqueado.
    // Nova assinatura nasce PENDENTE: login/barbearia só são criados após
    // o ADM confirmar o pagamento no Painel ADM.
    if (d.acao === 'assinar_pix') {
      const nomeBarbearia = String(d.nome_barbearia || '').trim().slice(0, 80);
      const nomeMaster = String(d.nome_master || '').trim().slice(0, 80);
      const login = String(d.login || '').trim().toLowerCase().slice(0, 40);
      const senha = String(d.senha || '');
      const whats = whatsappCanonico(d.whatsapp);
      if (!nomeBarbearia || !nomeMaster || !/^[a-z0-9._-]{3,40}$/.test(login) || senha.length < 4 || whats.length < 12)
        return json(res, 400, { erro: 'Preencha nome da barbearia, seu nome, WhatsApp com DDD, login (letras/números) e senha (mín. 4).' });
      const slug = slugify(nomeBarbearia);
      const [loginExiste, slugExiste] = await Promise.all([
        sb('usuarios?login=eq.' + encodeURIComponent(login) + '&select=id&limit=1'),
        sb('barbearias?slug=eq.' + encodeURIComponent(slug) + '&select=id&limit=1'),
      ]);
      if (loginExiste.length) return json(res, 409, { erro: 'Esse login já existe. Escolha outro login.' });
      if (slugExiste.length) return json(res, 409, { erro: 'Já existe uma barbearia com esse nome/link. Ajuste o nome da barbearia.' });
      const limite = [1, 3, 5].includes(Number(d.limite_barbeiros)) ? Number(d.limite_barbeiros) : 1;
      const plano = d.plano === 'anual' ? 'anual' : 'mensal';
      const valor = (cfg.faixas[limite] || cfg.faixas[1])[plano];
      const id = crypto.randomUUID();
      const pendente = { id, status: 'pendente', nome_barbearia: nomeBarbearia, slug, nome_master: nomeMaster,
        login, senha_hash: hash(senha), whatsapp: whats, limite_barbeiros: limite, plano, valor,
        criado_em: new Date().toISOString() };
      await salvarConfigChave('assinatura:' + id, pendente);
      const msg = `Olá! Quero assinar o plano ${plano} (até ${limite} barbeiro${limite > 1 ? 's' : ''}) por R$ ${Number(valor).toFixed(2).replace('.', ',')}.\nBarbearia: ${nomeBarbearia}\nNome: ${nomeMaster}\nLogin: ${login}\nPedido: ${id}\nSegue o comprovante do Pix.`;
      return json(res, 201, { ok: true, assinatura_id: id, valor, limite_barbeiros: limite, plano,
        pix: cfg.pix, payload: pixPayload(cfg.pix, valor),
        mensagem: 'Pedido de assinatura criado. Pague o Pix e envie o comprovante no WhatsApp. Após a confirmação do ADM, seu login master e o nome da barbearia são criados e liberados.',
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

    if (d.acao === 'consultar' || d.acao === 'cancelar') {
      const whats = whatsappCanonico(d.whatsapp);
      if (whats.length < 12) return json(res, 400, { erro: 'Informe seu WhatsApp com DDD' });
      // Busca futuros e compara WhatsApp canônico: registros antigos podem
      // estar com/sem DDI 55, com máscara ou só DDD+número.
      const [futuros, servicosBrutos, barbeiros] = await Promise.all([
        sb('agendamentos?barbearia_id=eq.' + b.id + '&status=eq.confirmado&data=gte.' + hojeSP() + '&select=*&order=data,horario&limit=1000'),
        sb('servicos?barbearia_id=eq.' + b.id + '&select=*'),
        sb('barbeiros?barbearia_id=eq.' + b.id + '&select=id,nome'),
      ]);
      const rows = futuros.filter(a => mesmoWhatsapp(a.cliente_whatsapp, whats));
      const { servicos, mapa } = normalizarServicos(servicosBrutos);
      const detalhe = a => ({ ...a, servico_id: mapa[a.servico_id] || a.servico_id, servico_nome: (servicos.find(s => s.id === (mapa[a.servico_id] || a.servico_id)) || {}).nome || '', barbeiro_nome: (barbeiros.find(x => x.id === a.barbeiro_id) || {}).nome || '' });
      if (d.acao === 'consultar') return json(res, 200, { agendamentos: rows.map(detalhe) });
      if (!uuidOk(d.id)) return json(res, 400, { erro: 'Agendamento inválido. Busque de novo e toque em cancelar.' });
      const alvo = rows.find(a => a.id === d.id);
      if (!alvo) {
        // Idempotente: se já foi cancelado (toque duplo/outra tela), confirma.
        const ja = (await sb('agendamentos?id=eq.' + d.id + '&barbearia_id=eq.' + b.id + '&select=*'))[0];
        if (ja && ja.status === 'cancelado' && mesmoWhatsapp(ja.cliente_whatsapp, whats))
          return json(res, 200, { ok: true, ja_cancelado: true, mensagem: 'Agendamento já estava cancelado. Horário livre.' });
        return json(res, 404, { erro: 'Agendamento não encontrado para este WhatsApp. Confira o número com DDD.' });
      }
      const atualizado = await sb('agendamentos?id=eq.' + alvo.id + '&barbearia_id=eq.' + b.id + '&status=eq.confirmado', { method: 'PATCH', body: JSON.stringify({ status: 'cancelado' }) });
      if (!Array.isArray(atualizado) || !atualizado.length) return json(res, 409, { erro: 'Não consegui cancelar agora. Busque de novo e tente outra vez.' });
      const det = detalhe(alvo);
      const msg = `Agendamento cancelado na ${b.nome}.\n${det.servico_nome} com ${det.barbeiro_nome}\n${fmtData(alvo.data)} às ${String(alvo.horario).slice(0, 5)}\nCliente: ${alvo.cliente_nome} (${alvo.cliente_whatsapp})`;
      return json(res, 200, { ok: true, mensagem: 'Agendamento cancelado. Horário livre.', link_whatsapp_barbearia: 'https://wa.me/' + (b.whatsapp || WHATS_BARBEARIA) + '?text=' + encodeURIComponent(msg) });
    }

    // Agendar: cliente só nome + WhatsApp, nasce confirmado
    if (!d.nome || soDigitos(d.whatsapp).length < 10 || !uuidOk(d.servico_id) || !uuidOk(d.barbeiro_id) || !/^\d{4}-\d{2}-\d{2}$/.test(d.data || '') || !/^\d{2}:\d{2}/.test(d.horario || ''))
      return json(res, 400, { erro: 'Preencha serviço, barbeiro, data, horário, nome e WhatsApp' });
    if (d.data < hojeSP()) return json(res, 400, { erro: 'Essa data já passou' });
    const [servicosBrutos, barb, vinculosBrutos, horarios] = await Promise.all([
      sb('servicos?barbearia_id=eq.' + b.id + '&ativo=eq.true&select=*'),
      sb('barbeiros?id=eq.' + d.barbeiro_id + '&barbearia_id=eq.' + b.id + '&ativo=eq.true&select=*').then(r => r[0]),
      sb('barbeiro_servicos?barbeiro_id=eq.' + d.barbeiro_id + '&select=*'),
      sb('barbeiro_horarios?barbeiro_id=eq.' + d.barbeiro_id + '&select=*'),
    ]);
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
      const msgCliente = `Agendamento confirmado na ${b.nome}!\nServiço: ${serv.nome}\nBarbeiro: ${barb.nome}\nData: ${fmtData(d.data)} às ${String(d.horario).slice(0, 5)}\nLocal: ${ENDERECO_WHATS}`;
      const msgBarbearia = `Novo agendamento confirmado na ${b.nome}!\nCliente: ${d.nome} (${whatsappCanonico(d.whatsapp)})\nServiço: ${serv.nome}\nBarbeiro: ${barb.nome}\nData: ${fmtData(d.data)} às ${String(d.horario).slice(0, 5)}\nLocal: ${ENDERECO_WHATS}`;
      return json(res, 201, {
        ok: true, agendamento: rows[0], mensagem_whatsapp: msgCliente,
        link_whatsapp_cliente: 'https://wa.me/' + whatsappCanonico(d.whatsapp) + '?text=' + encodeURIComponent(msgCliente),
        link_whatsapp_barbearia: 'https://wa.me/' + (b.whatsapp || WHATS_BARBEARIA) + '?text=' + encodeURIComponent(msgBarbearia),
      });
    } catch (e) {
      if (/duplicate|unique/i.test(e.message)) return json(res, 409, { erro: 'Horário já ocupado para este barbeiro. Escolha outro.' });
      throw e;
    }
  } catch (e) { return erro(res, e); }
};
