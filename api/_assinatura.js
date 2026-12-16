const crypto = require('crypto');
const {
  sb, config, configChave, hojeSP, normalizarLogin, slugify, SERVICOS_REAIS,
} = require('./_lib');

class ErroAssinatura extends Error {
  constructor(status, mensagem, codigo) {
    super(mensagem);
    this.status = status;
    this.codigo = codigo;
  }
}

const centavos = valor => Math.round(Number(valor || 0) * 100);
const referenciaPagamento = id => String(id || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 25);

// Troca de estado condicional no JSON de configuracoes. É a trava que impede
// webhook + ADM (ou dois webhooks) de criarem a mesma conta duas vezes.
async function trocarEstadoAssinatura(assinatura, statusEsperado, patch) {
  const atualizada = {
    ...assinatura,
    ...patch,
    atualizado_em: new Date().toISOString(),
  };
  const rows = await sb(
    'configuracoes?chave=eq.' + encodeURIComponent('assinatura:' + assinatura.id) +
      '&valor->>status=eq.' + encodeURIComponent(statusEsperado),
    { method: 'PATCH', body: JSON.stringify({ valor: atualizada }) },
  );
  return Array.isArray(rows) && rows.length ? rows[0].valor : null;
}

async function buscarAssinatura(id) {
  if (!id) return null;
  return configChave('assinatura:' + String(id));
}

async function criarContaDaAssinatura(pendente, cfg) {
  const limite = [1, 3, 5].includes(Number(pendente.limite_barbeiros))
    ? Number(pendente.limite_barbeiros) : 1;
  const plano = pendente.plano === 'anual' ? 'anual' : 'mensal';
  const valor = Number(pendente.valor || (cfg.faixas[limite] || cfg.faixas[1])[plano]);
  const loginNovo = normalizarLogin(pendente.login);
  const slugNovo = slugify(pendente.slug || pendente.nome_barbearia);

  // Confere duplicidade antes de criar qualquer coisa.
  const [slugExiste, usuariosExistentes] = await Promise.all([
    sb('barbearias?slug=eq.' + encodeURIComponent(slugNovo) + '&select=id,nome&limit=1'),
    sb('usuarios?select=login&limit=500'),
  ]);
  if (slugExiste.length) {
    throw new ErroAssinatura(409,
      'Não liberei: já existe barbearia com o link "' + slugNovo + '".', 'slug_duplicado');
  }
  if ((usuariosExistentes || []).some(x => normalizarLogin(x.login) === loginNovo)) {
    throw new ErroAssinatura(409,
      'Não liberei: o login "' + loginNovo + '" já existe.', 'login_duplicado');
  }

  const base = new Date(hojeSP() + 'T12:00:00Z');
  base.setUTCDate(base.getUTCDate() + (plano === 'anual' ? 365 : 30));
  const vence = base.toISOString().slice(0, 10);
  const barbeariaNova = (await sb('barbearias', {
    method: 'POST',
    body: JSON.stringify({
      nome: pendente.nome_barbearia,
      slug: slugNovo,
      whatsapp: pendente.whatsapp,
      plano,
      limite_barbeiros: limite,
      status: 'ativo',
      vence_em: vence,
    }),
  }))[0];

  try {
    const usuario = (await sb('usuarios', {
      method: 'POST',
      body: JSON.stringify({
        barbearia_id: barbeariaNova.id,
        nome: pendente.nome_master,
        login: loginNovo,
        senha_hash: pendente.senha_hash,
        telefone: pendente.whatsapp,
        papel: 'master',
        ativo: true,
      }),
    }))[0];
    await sb('barbeiros', {
      method: 'POST',
      body: JSON.stringify({
        barbearia_id: barbeariaNova.id,
        usuario_id: usuario.id,
        nome: pendente.nome_master,
        ativo: true,
      }),
    });
    await sb('servicos', {
      method: 'POST',
      body: JSON.stringify(SERVICOS_REAIS.map(([nome, preco]) => ({
        barbearia_id: barbeariaNova.id,
        nome,
        preco,
        duracao_min: 30,
        ativo: true,
      }))),
    }).catch(() => null);
    await sb('pagamentos', {
      method: 'POST',
      body: JSON.stringify({ barbearia_id: barbeariaNova.id, valor, plano }),
    });
  } catch (e) {
    // Sem conta parcial: apaga a barbearia recém-criada (cascade) e deixa
    // o pedido voltar a pendente para nova tentativa.
    try { await sb('barbearias?id=eq.' + barbeariaNova.id, { method: 'DELETE' }); } catch {}
    throw e;
  }

  return { barbearia: barbeariaNova, login: loginNovo, limite, plano, valor, vence_em: vence };
}

// Libera uma assinatura pendente. Usado pelo ADM e pelo webhook de pagamento
// confirmado; a origem fica registrada, mas a criação da conta é a mesma.
async function aprovarAssinatura(id, opcoes = {}) {
  const pendente = await buscarAssinatura(id);
  if (!pendente) throw new ErroAssinatura(404, 'Assinatura pendente não encontrada', 'nao_encontrada');

  if (pendente.status === 'aprovada') {
    return {
      ok: true,
      ja_liberado: true,
      liberado: true,
      assinatura: pendente,
      login: normalizarLogin(pendente.login),
      slug: pendente.slug,
      barbearia_id: pendente.barbearia_id || null,
      mensagem: 'Pagamento já confirmado e login já liberado.',
    };
  }
  if (pendente.status === 'recusada') {
    throw new ErroAssinatura(409, 'Esta assinatura foi recusada e não pode ser liberada.', 'recusada');
  }
  if (pendente.status === 'processando_pagamento') {
    const mesmoPagamento = opcoes.pagamento_id &&
      String(pendente.pagamento_id || '') === String(opcoes.pagamento_id);
    throw new ErroAssinatura(409,
      mesmoPagamento
        ? 'Pagamento confirmado recebido; a liberação já está em andamento.'
        : 'Esta assinatura já está sendo liberada.',
      'processando');
  }
  if (pendente.status !== 'pendente') {
    throw new ErroAssinatura(409, 'Assinatura em estado inválido para liberação.', 'estado_invalido');
  }

  const cfg = opcoes.cfg || await config();
  const limite = [1, 3, 5].includes(Number(pendente.limite_barbeiros))
    ? Number(pendente.limite_barbeiros) : 1;
  const plano = pendente.plano === 'anual' ? 'anual' : 'mensal';
  const valorEsperado = Number(pendente.valor || (cfg.faixas[limite] || cfg.faixas[1])[plano]);
  if (opcoes.valor != null && centavos(opcoes.valor) !== centavos(valorEsperado)) {
    throw new ErroAssinatura(422,
      'Valor confirmado não confere com o valor do cadastro. Login não liberado.',
      'valor_divergente');
  }

  const tokenProcessamento = crypto.randomUUID();
  const reivindicada = await trocarEstadoAssinatura(pendente, 'pendente', {
    status: 'processando_pagamento',
    processamento_token: tokenProcessamento,
    processamento_inicio: new Date().toISOString(),
    origem_confirmacao: opcoes.origem || 'adm',
    provedor_pagamento: opcoes.provedor || null,
    pagamento_id: opcoes.pagamento_id || null,
    evento_pagamento_id: opcoes.evento_id || null,
    valor_confirmado: opcoes.valor != null ? Number(opcoes.valor) : valorEsperado,
    pago_em: opcoes.pago_em || new Date().toISOString(),
  });
  if (!reivindicada) {
    const atual = await buscarAssinatura(id);
    if (atual && atual.status === 'aprovada') {
      return {
        ok: true, ja_liberado: true, liberado: true, assinatura: atual,
        login: normalizarLogin(atual.login), slug: atual.slug,
        barbearia_id: atual.barbearia_id || null,
        mensagem: 'Pagamento já confirmado e login já liberado.',
      };
    }
    throw new ErroAssinatura(409, 'Esta assinatura já está sendo liberada.', 'processando');
  }

  try {
    const criada = await criarContaDaAssinatura(reivindicada, cfg);
    const aprovada = await trocarEstadoAssinatura(reivindicada, 'processando_pagamento', {
      status: 'aprovada',
      barbearia_id: criada.barbearia.id,
      slug: criada.barbearia.slug,
      aprovada_em: new Date().toISOString(),
      processamento_token: null,
      erro_processamento: null,
    });
    return {
      ok: true,
      liberado: true,
      assinatura: aprovada || { ...reivindicada, status: 'aprovada', barbearia_id: criada.barbearia.id },
      barbearia: criada.barbearia,
      login: criada.login,
      slug: criada.barbearia.slug,
      vence_em: criada.vence_em,
      mensagem: 'Pagamento confirmado: ' + criada.barbearia.nome +
        ' ativa e login master ' + criada.login + ' liberado. Link do cliente: /?b=' +
        criada.barbearia.slug + ' · Painel: /painel/',
    };
  } catch (e) {
    // Volta para pendente (só se ainda for esta tentativa) para o webhook/ADM
    // poder tentar de novo sem duplicar conta.
    try {
      await trocarEstadoAssinatura(reivindicada, 'processando_pagamento', {
        status: 'pendente',
        processamento_token: null,
        erro_processamento: String(e.message || e).slice(0, 300),
        erro_processamento_em: new Date().toISOString(),
      });
    } catch {}
    throw e;
  }
}

// Botão "Já paguei": registra o aviso do usuário, mas NÃO muda o status nem
// libera login. Liberação exige webhook assinado do provedor ou ADM.
async function registrarPagamentoInformado(assinatura) {
  if (!assinatura || assinatura.status !== 'pendente') return assinatura;
  const agora = new Date().toISOString();
  const atualizada = await trocarEstadoAssinatura(assinatura, 'pendente', {
    status: 'pendente',
    pagamento_informado: true,
    pagamento_informado_em: assinatura.pagamento_informado_em || agora,
    pagamento_informado_ultimo_em: agora,
  });
  return atualizada || await buscarAssinatura(assinatura.id);
}

module.exports = {
  ErroAssinatura,
  aprovarAssinatura,
  buscarAssinatura,
  centavos,
  referenciaPagamento,
  registrarPagamentoInformado,
  trocarEstadoAssinatura,
};
