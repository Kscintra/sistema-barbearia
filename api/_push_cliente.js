const { sb, configChave, salvarConfigChave, planoAtivo, hojeSP, whatsappCanonico, mesmoWhatsapp } = require('./_lib');
const { chavesVapid, normalizarSubscription, enviarParaAparelho } = require('./_push');

/* Push do CLIENTE (link público de cada barbearia), sem migration nova.
   Inscrições em configuracoes, chave barbearia:<id>:push_clientes.
   Regra pedida pelo Kauan (2026-12-18): cliente que ativou recebe
   lembrete TODO DIA para agendar; quando agenda, para de receber e só
   volta na outra semana (pausa de 7 dias contados do agendamento —
   se o horário marcado for mais longe, a pausa vai até 7 dias depois
   dele, para não lembrar quem já tem horário futuro). Cancelou e não
   tem outro horário futuro: o lembrete volta no dia seguinte.
   O endpoint é capacidade de envio: nunca devolvido a outro cliente. */

const MAX_CLIENTES_NEGOCIO = 500;
const DIA_MS = 864e5;

const chaveConfigPushCliente = barbeariaId => 'barbearia:' + barbeariaId + ':push_clientes';

function statusPushCliente() {
  const chaves = chavesVapid();
  return {
    configurado: chaves.configurado,
    chave_publica: chaves.configurado ? chaves.publicaB64 : '',
  };
}

async function carregarPushClientes(barbeariaId) {
  const salvo = barbeariaId ? await configChave(chaveConfigPushCliente(barbeariaId)).catch(() => null) : null;
  const lista = salvo && Array.isArray(salvo.assinaturas) ? salvo.assinaturas : [];
  return lista.filter(a => a && normalizarSubscription(a)).slice(0, MAX_CLIENTES_NEGOCIO);
}
async function salvarPushClientes(barbeariaId, assinaturas) {
  const limpas = (assinaturas || []).slice(0, MAX_CLIENTES_NEGOCIO);
  await salvarConfigChave(chaveConfigPushCliente(barbeariaId), { assinaturas: limpas });
  return limpas;
}

// Pausa pós-agendamento: 7 dias da marcação ou 7 dias depois do horário
// marcado, o que for mais tarde (horário futuro longe não recebe lembrete).
function calcularPausaAposAgendar(data, horario, agora = new Date()) {
  const base = agora.getTime() + 7 * DIA_MS;
  let doHorario = 0;
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(data || ''))) {
    const h = /^\d{2}:\d{2}/.test(String(horario || '')) ? String(horario).slice(0, 5) : '12:00';
    // Horário de São Paulo (UTC-3, sem horário de verão).
    const quando = new Date(`${data}T${h}:00-03:00`).getTime();
    if (Number.isFinite(quando)) doHorario = quando + 7 * DIA_MS;
  }
  return new Date(Math.max(base, doHorario)).toISOString();
}

// Horários futuros confirmados deste WhatsApp nesta barbearia.
async function futurosDoCliente(barbeariaId, whatsapp) {
  const whats = whatsappCanonico(whatsapp);
  if (whats.length < 12) return [];
  const rows = await sb('agendamentos?barbearia_id=eq.' + barbeariaId +
    '&status=eq.confirmado&data=gte.' + hojeSP() +
    '&select=id,cliente_whatsapp,data,horario&order=data,horario&limit=1000').catch(() => []);
  return (rows || []).filter(a => mesmoWhatsapp(a.cliente_whatsapp, whats));
}

// Registra/atualiza o aparelho do cliente. Se ele já tem horário futuro,
// nasce pausado até 7 dias depois do último horário futuro.
async function registrarPushCliente(barbearia, subscriptionBruta, dados = {}) {
  const sub = normalizarSubscription(subscriptionBruta);
  if (!sub || !barbearia || !barbearia.id) return null;
  const agora = new Date().toISOString();
  let lista = await carregarPushClientes(barbearia.id);
  const anterior = lista.find(a => a.endpoint === sub.endpoint);
  lista = lista.filter(a => a.endpoint !== sub.endpoint);
  const whats = whatsappCanonico(dados.whatsapp || (anterior && anterior.whatsapp) || '');
  let pausadoAte = anterior ? (anterior.pausado_ate || null) : null;
  if (whats.length >= 12) {
    const futuros = await futurosDoCliente(barbearia.id, whats);
    if (futuros.length) {
      const ultimo = futuros[futuros.length - 1];
      const pausa = calcularPausaAposAgendar(ultimo.data, ultimo.horario);
      if (!pausadoAte || pausa > pausadoAte) pausadoAte = pausa;
    }
  }
  lista.push({
    endpoint: sub.endpoint,
    keys: sub.keys,
    whatsapp: whats.length >= 12 ? whats : '',
    nome: String(dados.nome || (anterior && anterior.nome) || '').slice(0, 80),
    user_agent: String(dados.userAgent || '').slice(0, 160),
    pausado_ate: pausadoAte,
    ultimo_lembrete_dia: anterior ? (anterior.ultimo_lembrete_dia || null) : null,
    ultimo_agendamento_em: anterior ? (anterior.ultimo_agendamento_em || null) : null,
    criado_em: anterior ? anterior.criado_em : agora,
    atualizado_em: agora,
  });
  await salvarPushClientes(barbearia.id, lista);
  return { pausado_ate: pausadoAte };
}

async function removerPushCliente(barbeariaId, endpoint) {
  const lista = await carregarPushClientes(barbeariaId);
  const restantes = lista.filter(a => a.endpoint !== endpoint);
  if (restantes.length !== lista.length) await salvarPushClientes(barbeariaId, restantes);
  return { removido: restantes.length !== lista.length };
}

async function statusPushClienteAparelho(barbeariaId, endpoint) {
  const lista = await carregarPushClientes(barbeariaId).catch(() => []);
  const meu = endpoint ? lista.find(a => a.endpoint === endpoint) : null;
  return {
    ...statusPushCliente(),
    este_aparelho: !!meu,
    pausado_ate: meu ? (meu.pausado_ate || null) : null,
  };
}

/* Agendou: liga o aparelho (se o endpoint veio no agendamento) e pausa o
   lembrete deste cliente nesta barbearia. Sem endpoint, pausa todas as
   inscrições deste WhatsApp. Nunca quebra o agendamento. */
async function pausarLembreteAposAgendar(barbearia, dados = {}) {
  try {
    if (!barbearia || !barbearia.id) return { pausado: false };
    const whats = whatsappCanonico(dados.whatsapp || '');
    const pausa = calcularPausaAposAgendar(dados.data, dados.horario, dados.agora || new Date());
    let lista = await carregarPushClientes(barbearia.id);
    let mudou = false;
    lista = lista.map(a => {
      const ehEle = (dados.endpoint && a.endpoint === dados.endpoint) ||
        (whats.length >= 12 && mesmoWhatsapp(a.whatsapp, whats));
      if (!ehEle) return a;
      mudou = true;
      return {
        ...a,
        whatsapp: whats.length >= 12 ? whats : a.whatsapp,
        nome: String(dados.nome || a.nome || '').slice(0, 80),
        pausado_ate: !a.pausado_ate || pausa > a.pausado_ate ? pausa : a.pausado_ate,
        ultimo_agendamento_em: new Date().toISOString(),
        atualizado_em: new Date().toISOString(),
      };
    });
    if (mudou) await salvarPushClientes(barbearia.id, lista);
    return { pausado: mudou, pausado_ate: pausa };
  } catch { return { pausado: false }; }
}

/* Cancelou: se não sobrou horário futuro deste WhatsApp, o lembrete
   diário volta (a partir do dia seguinte — hoje não repete). */
async function retomarLembreteAposCancelar(barbearia, whatsapp) {
  try {
    if (!barbearia || !barbearia.id) return { retomado: false };
    const whats = whatsappCanonico(whatsapp || '');
    if (whats.length < 12) return { retomado: false };
    const futuros = await futurosDoCliente(barbearia.id, whats);
    if (futuros.length) return { retomado: false, motivo: 'ainda_tem_horario' };
    let lista = await carregarPushClientes(barbearia.id);
    let mudou = false;
    lista = lista.map(a => {
      if (!mesmoWhatsapp(a.whatsapp, whats) || !a.pausado_ate) return a;
      mudou = true;
      return { ...a, pausado_ate: null, ultimo_lembrete_dia: hojeSP(), atualizado_em: new Date().toISOString() };
    });
    if (mudou) await salvarPushClientes(barbearia.id, lista);
    return { retomado: mudou };
  } catch { return { retomado: false }; }
}

function deveLembrarHoje(assinatura, hoje, agora = new Date()) {
  if (!assinatura || !normalizarSubscription(assinatura)) return false;
  if (assinatura.ultimo_lembrete_dia === hoje) return false; // 1 por dia
  if (assinatura.pausado_ate && new Date(assinatura.pausado_ate).getTime() > agora.getTime()) return false;
  return true;
}

/* Lembrete diário (cron da Vercel, 10h de Brasília): para cada barbearia
   com plano ativo, avisa quem ativou, não agendou (pausa) e ainda não
   recebeu hoje. Quem tem horário futuro confirmado é pulado e pausado.
   Inscrição morta (404/410) sai da lista. */
async function enviarLembretesDiarios(opts = {}) {
  const chaves = chavesVapid();
  if (!chaves.configurado) return { configurado: false, negocios: 0, enviados: 0, pulados: 0, removidos: 0 };
  const agora = opts.agora || new Date();
  const hoje = hojeSP();
  const barbearias = opts.barbearias ||
    await sb('barbearias?status=eq.ativo&select=id,nome,slug,whatsapp,plano,limite_barbeiros,status,vence_em&limit=200');
  let enviados = 0, pulados = 0, removidos = 0, negocios = 0;
  for (const b of (barbearias || [])) {
    if (!planoAtivo(b)) continue;
    let lista = await carregarPushClientes(b.id).catch(() => []);
    if (!lista.length) continue;
    negocios++;
    // Horários futuros por WhatsApp, numa busca só por negócio.
    let futurosPorWhats = new Map();
    try {
      const rows = await sb('agendamentos?barbearia_id=eq.' + b.id +
        '&status=eq.confirmado&data=gte.' + hoje +
        '&select=cliente_whatsapp,data,horario&order=data,horario&limit=1000');
      for (const a of rows || []) {
        const w = whatsappCanonico(a.cliente_whatsapp);
        if (w.length >= 12) futurosPorWhats.set(w, a); // ordenado: fica o último
      }
    } catch { futurosPorWhats = new Map(); }
    const restantes = [];
    let mudou = false;
    for (const a of lista) {
      const futuro = a.whatsapp ? futurosPorWhats.get(whatsappCanonico(a.whatsapp)) : null;
      if (futuro) {
        const pausa = calcularPausaAposAgendar(futuro.data, futuro.horario, agora);
        restantes.push({ ...a, pausado_ate: !a.pausado_ate || pausa > a.pausado_ate ? pausa : a.pausado_ate });
        if (!a.pausado_ate || pausa > a.pausado_ate) mudou = true;
        pulados++;
        continue;
      }
      if (!deveLembrarHoje(a, hoje, agora)) { restantes.push(a); pulados++; continue; }
      const primeiroNome = String(a.nome || '').trim().split(/\s+/)[0];
      const payload = {
        titulo: b.nome,
        corpo: (primeiroNome ? primeiroNome + ', hora' : 'Hora') +
          ' de agendar seu horário 💈 Toque para escolher o melhor dia e horário.',
        url: '/?b=' + b.slug,
        tag: 'lembrete-' + b.slug,
        icon: '/api/cliente-pwa?slug=' + encodeURIComponent(b.slug) + '&tipo=icone',
      };
      let status = 0;
      try { status = await enviarParaAparelho(a, payload, chaves, opts); } catch { status = 0; }
      if (status === 404 || status === 410) { removidos++; mudou = true; continue; }
      if (status >= 200 && status < 300) {
        enviados++; mudou = true;
        restantes.push({ ...a, ultimo_lembrete_dia: hoje, atualizado_em: agora.toISOString() });
      } else {
        restantes.push(a); pulados++;
      }
    }
    if (mudou) await salvarPushClientes(b.id, restantes).catch(() => {});
  }
  return { configurado: true, negocios, enviados, pulados, removidos, dia: hoje };
}

module.exports = {
  MAX_CLIENTES_NEGOCIO, chaveConfigPushCliente, statusPushCliente,
  carregarPushClientes, salvarPushClientes, calcularPausaAposAgendar,
  registrarPushCliente, removerPushCliente, statusPushClienteAparelho,
  pausarLembreteAposAgendar, retomarLembreteAposCancelar,
  deveLembrarHoje, enviarLembretesDiarios,
};
