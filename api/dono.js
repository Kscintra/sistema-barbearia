const crypto = require('crypto');
const { sb, auth, hash, configChave, salvarConfigChave, SERVICOS_REAIS, planoAtivo, diasRestantes, hojeSP, config, soDigitos, uuidOk, json, erro } = require('./_lib');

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
      const base = new Date(hojeSP() + 'T12:00:00Z');
      base.setUTCDate(base.getUTCDate() + (plano === 'anual' ? 365 : 30));
      const vence = base.toISOString().slice(0, 10);
      const b = (await sb('barbearias', { method: 'POST', body: JSON.stringify({
        nome: pendente.nome_barbearia, slug: pendente.slug, whatsapp: pendente.whatsapp,
        plano, limite_barbeiros: limite, status: 'ativo', vence_em: vence }) }))[0];
      const usr = (await sb('usuarios', { method: 'POST', body: JSON.stringify({
        barbearia_id: b.id, nome: pendente.nome_master, login: pendente.login,
        senha_hash: pendente.senha_hash, telefone: pendente.whatsapp, papel: 'master', ativo: true }) }))[0];
      await sb('barbeiros', { method: 'POST', body: JSON.stringify({ barbearia_id: b.id, usuario_id: usr.id, nome: pendente.nome_master }) });
      await sb('servicos', { method: 'POST', body: JSON.stringify(SERVICOS_REAIS.map(([nome, preco]) =>
        ({ barbearia_id: b.id, nome, preco, duracao_min: 30, ativo: true }))) }).catch(() => null);
      await sb('pagamentos', { method: 'POST', body: JSON.stringify({ barbearia_id: b.id, valor, plano }) });
      await salvarConfigChave('assinatura:' + pendente.id, { ...pendente, status: 'aprovada', barbearia_id: b.id, aprovada_em: new Date().toISOString() });
      return json(res, 201, { ok: true, barbearia: b, vence_em: vence,
        mensagem: `Assinatura aprovada: ${b.nome} ativa, login master ${pendente.login} criado. Link: /?b=${b.slug}` });
    }
    if (d.acao === 'cancelar') { // lixo: só bloqueia, NÃO apaga dados anteriores
      await sb('barbearias?id=eq.' + d.barbearia_id, { method: 'PATCH', body: JSON.stringify({ status: 'cancelado' }) });
      return json(res, 200, { ok: true, mensagem: 'Plano cancelado e sistema bloqueado. Os dados ficam salvos.' });
    }
    if (d.acao === 'gerar_codigo') {
      const codigo = 'VIT-' + crypto.randomBytes(4).toString('hex').toUpperCase();
      const r = await sb('codigos_vitalicios', { method: 'POST', body: JSON.stringify({ codigo }) });
      return json(res, 201, { ok: true, codigo: r[0].codigo });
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
      if (!uuidOk(d.usuario_id) || !d.nova_senha || String(d.nova_senha).length < 4) return json(res, 400, { erro: 'Informe o usuário e a nova senha (mín. 4)' });
      await sb('usuarios?id=eq.' + d.usuario_id, { method: 'PATCH', body: JSON.stringify({ senha_hash: hash(d.nova_senha) }) });
      return json(res, 200, { ok: true });
    }
    if (d.acao === 'cancelar_usuario' || d.acao === 'reativar_usuario') { // só bloqueia o login, dados ficam
      if (!uuidOk(d.usuario_id)) return json(res, 400, { erro: 'Usuário inválido' });
      await sb('usuarios?id=eq.' + d.usuario_id, { method: 'PATCH', body: JSON.stringify({ ativo: d.acao === 'reativar_usuario' }) });
      return json(res, 200, { ok: true });
    }
    if (d.acao === 'criar_barbearia') {
      if (!d.nome || !d.slug || !d.master_nome || !d.master_login || !d.master_senha)
        return json(res, 400, { erro: 'Informe nome, slug e login/senha do master' });
      const limite = [1, 3, 5].includes(Number(d.limite_barbeiros)) ? Number(d.limite_barbeiros) : 1;
      const b = (await sb('barbearias', { method: 'POST', body: JSON.stringify({ nome: d.nome, slug: String(d.slug).toLowerCase().replace(/[^a-z0-9-]/g, '-'), whatsapp: soDigitos(d.whatsapp) || null, limite_barbeiros: limite, status: 'bloqueado' }) }))[0];
      // Master em toda faixa: único no plano até 1; com equipe nos planos 3/5.
      const usr = (await sb('usuarios', { method: 'POST', body: JSON.stringify({ barbearia_id: b.id, nome: d.master_nome, login: String(d.master_login).trim(), senha_hash: hash(d.master_senha), telefone: soDigitos(d.master_telefone) || null, papel: 'master' }) }))[0];
      await sb('barbeiros', { method: 'POST', body: JSON.stringify({ barbearia_id: b.id, usuario_id: usr.id, nome: d.master_nome }) });
      return json(res, 201, { ok: true, barbearia: b });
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
