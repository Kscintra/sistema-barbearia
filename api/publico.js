const { sb, barbearia, planoAtivo, diasRestantes, hojeSP, config, pixPayload, soDigitos, uuidOk, json, erro, WHATS_BARBEARIA, ENDERECO_WHATS } = require('./_lib');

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
  const posts = await sb('posts?barbearia_id=eq.' + bid + '&select=id,autor_nome,autor_tipo,texto,foto_url,fixado,promovido,criado_em&order=fixado.desc,promovido.desc,criado_em.desc&limit=50');
  if (!posts.length) return [];
  const ids = posts.map(p => p.id).join(',');
  let comentarios = [], likes = [];
  try { comentarios = await sb('comentarios?post_id=in.(' + ids + ')&select=*&order=criado_em'); } catch {}
  try { likes = await sb('post_likes?post_id=in.(' + ids + ')&select=post_id,fingerprint'); } catch {}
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
    const b = await barbearia(slug);
    if (!b) return json(res, 404, { erro: 'Barbearia não encontrada' });
    const cfg = await config();
    const ativo = planoAtivo(b);

    if (req.method === 'GET') {
      const em60 = new Date(Date.now() + 60 * 864e5).toISOString().slice(0, 10);
      const [servicos, barbeiros, ocupados, posts] = await Promise.all([
        sb('servicos?barbearia_id=eq.' + b.id + '&ativo=eq.true&select=*'),
        sb('barbeiros?barbearia_id=eq.' + b.id + '&ativo=eq.true&select=id,nome'),
        sb('agendamentos?barbearia_id=eq.' + b.id + '&status=eq.confirmado&data=gte.' + hojeSP() + '&data=lte.' + em60 + '&select=barbeiro_id,servico_id,data,horario'),
        feed(b.id),
      ]);
      const bIds = barbeiros.map(x => x.id);
      let horarios = [], vinculos = [];
      if (bIds.length) {
        horarios = await sb('barbeiro_horarios?barbeiro_id=in.(' + bIds.join(',') + ')&select=*');
        vinculos = await sb('barbeiro_servicos?barbeiro_id=in.(' + bIds.join(',') + ')&select=*');
      }
      return json(res, 200, {
        barbearia: { nome: b.nome, slug: b.slug, whatsapp: b.whatsapp || WHATS_BARBEARIA, plano: b.plano, limite_barbeiros: b.limite_barbeiros, vence_em: b.vence_em, status: b.status },
        ativo, dias_restantes: diasRestantes(b), hoje: hojeSP(),
        pix: cfg.pix, whatsapp_renovacao: cfg.whatsapp_renovacao, faixas: cfg.faixas,
        servicos, barbeiros, horarios, barbeiro_servicos: vinculos, ocupados, posts,
        horario_padrao: HORARIO_PADRAO,
      });
    }
    if (req.method !== 'POST') return json(res, 405, { erro: 'Método não permitido' });
    const d = req.body || {};

    // Pix de renovação / código vitalício funcionam mesmo bloqueado
    if (d.acao === 'pix') {
      const limite = [1, 3, 5].includes(Number(d.limite_barbeiros)) ? Number(d.limite_barbeiros) : (b.limite_barbeiros || 1);
      const faixa = cfg.faixas[limite] || cfg.faixas[1];
      const valor = d.plano === 'anual' ? faixa.anual : faixa.mensal;
      return json(res, 200, { ok: true, valor, limite_barbeiros: limite, plano: d.plano === 'anual' ? 'anual' : 'mensal', pix: cfg.pix, payload: pixPayload(cfg.pix, valor) });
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
      const whats = soDigitos(d.whatsapp);
      if (whats.length < 10) return json(res, 400, { erro: 'Informe seu WhatsApp com DDD' });
      const rows = await sb('agendamentos?barbearia_id=eq.' + b.id + '&cliente_whatsapp=eq.' + whats + '&status=eq.confirmado&data=gte.' + hojeSP() + '&select=*&order=data,horario');
      const [servicos, barbeiros] = await Promise.all([
        sb('servicos?barbearia_id=eq.' + b.id + '&select=id,nome'),
        sb('barbeiros?barbearia_id=eq.' + b.id + '&select=id,nome'),
      ]);
      const detalhe = a => ({ ...a, servico_nome: (servicos.find(s => s.id === a.servico_id) || {}).nome || '', barbeiro_nome: (barbeiros.find(x => x.id === a.barbeiro_id) || {}).nome || '' });
      if (d.acao === 'consultar') return json(res, 200, { agendamentos: rows.map(detalhe) });
      const alvo = rows.find(a => a.id === d.id);
      if (!alvo) return json(res, 404, { erro: 'Agendamento não encontrado para este WhatsApp' });
      await sb('agendamentos?id=eq.' + alvo.id, { method: 'PATCH', body: JSON.stringify({ status: 'cancelado' }) });
      const det = detalhe(alvo);
      const msg = `Agendamento cancelado na ${b.nome}.\n${det.servico_nome} com ${det.barbeiro_nome}\n${fmtData(alvo.data)} às ${String(alvo.horario).slice(0, 5)}\nCliente: ${alvo.cliente_nome} (${alvo.cliente_whatsapp})`;
      return json(res, 200, { ok: true, link_whatsapp_barbearia: 'https://wa.me/' + (b.whatsapp || WHATS_BARBEARIA) + '?text=' + encodeURIComponent(msg) });
    }

    // Agendar: cliente só nome + WhatsApp, nasce confirmado
    if (!d.nome || soDigitos(d.whatsapp).length < 10 || !uuidOk(d.servico_id) || !uuidOk(d.barbeiro_id) || !/^\d{4}-\d{2}-\d{2}$/.test(d.data || '') || !/^\d{2}:\d{2}/.test(d.horario || ''))
      return json(res, 400, { erro: 'Preencha serviço, barbeiro, data, horário, nome e WhatsApp' });
    if (d.data < hojeSP()) return json(res, 400, { erro: 'Essa data já passou' });
    const [serv, barb] = await Promise.all([
      sb('servicos?id=eq.' + d.servico_id + '&barbearia_id=eq.' + b.id + '&ativo=eq.true&select=*').then(r => r[0]),
      sb('barbeiros?id=eq.' + d.barbeiro_id + '&barbearia_id=eq.' + b.id + '&ativo=eq.true&select=*').then(r => r[0]),
    ]);
    if (!serv || !barb) return json(res, 400, { erro: 'Serviço ou barbeiro inválido' });

    const vinculos = await sb('barbeiro_servicos?barbeiro_id=eq.' + barb.id + '&select=*');
    const vinc = vinculos.find(v => v.servico_id === serv.id);
    if (vinculos.length && (!vinc || vinc.ativo === false)) return json(res, 400, { erro: barb.nome + ' não atende esse serviço' });
    const preco = vinc && vinc.preco != null ? vinc.preco : serv.preco;
    const duracao = (vinc && vinc.duracao_min) || serv.duracao_min || 30;

    const diaSemana = new Date(d.data + 'T12:00:00Z').getUTCDay();
    const horarios = await sb('barbeiro_horarios?barbeiro_id=eq.' + barb.id + '&select=*');
    const regra = horarios.find(h => h.dia_semana === diaSemana) || HORARIO_PADRAO[diaSemana];
    const ini = min(d.horario), fim = ini + duracao;
    if (!regra || regra.folga || ini < min(regra.inicio) || fim > min(regra.fim) ||
        (regra.almoco_inicio && ini < min(regra.almoco_fim) && fim > min(regra.almoco_inicio)))
      return json(res, 400, { erro: 'Horário fora do atendimento desse barbeiro' });

    const doDia = await sb('agendamentos?barbeiro_id=eq.' + barb.id + '&data=eq.' + d.data + '&status=eq.confirmado&select=horario,servico_id');
    const servs = await sb('servicos?barbearia_id=eq.' + b.id + '&select=id,duracao_min');
    const conflito = doDia.some(a => {
      const durA = (servs.find(s => s.id === a.servico_id) || {}).duracao_min || 30;
      return ini < min(a.horario) + durA && fim > min(a.horario);
    });
    if (conflito) return json(res, 409, { erro: 'Horário já ocupado para este barbeiro. Escolha outro.' });

    try {
      const rows = await sb('agendamentos', {
        method: 'POST',
        body: JSON.stringify({ barbearia_id: b.id, barbeiro_id: barb.id, servico_id: serv.id, cliente_nome: String(d.nome).slice(0, 80), cliente_whatsapp: soDigitos(d.whatsapp), data: d.data, horario: String(d.horario).slice(0, 5), preco, status: 'confirmado' }),
      });
      const msgCliente = `Agendamento confirmado na ${b.nome}!\nServiço: ${serv.nome}\nBarbeiro: ${barb.nome}\nData: ${fmtData(d.data)} às ${String(d.horario).slice(0, 5)}\nLocal: ${ENDERECO_WHATS}`;
      const msgBarbearia = `Novo agendamento confirmado!\nCliente: ${d.nome} (${soDigitos(d.whatsapp)})\nServiço: ${serv.nome}\nBarbeiro: ${barb.nome}\nData: ${fmtData(d.data)} às ${String(d.horario).slice(0, 5)}\nLocal: ${ENDERECO_WHATS}`;
      return json(res, 201, {
        ok: true, agendamento: rows[0], mensagem_whatsapp: msgCliente,
        link_whatsapp_cliente: 'https://wa.me/' + soDigitos(d.whatsapp) + '?text=' + encodeURIComponent(msgCliente),
        link_whatsapp_barbearia: 'https://wa.me/' + (b.whatsapp || WHATS_BARBEARIA) + '?text=' + encodeURIComponent(msgBarbearia),
      });
    } catch (e) {
      if (/duplicate|unique/i.test(e.message)) return json(res, 409, { erro: 'Horário já ocupado para este barbeiro. Escolha outro.' });
      throw e;
    }
  } catch (e) { return erro(res, e); }
};
