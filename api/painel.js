const { sb, auth, hash, planoAtivo, diasRestantes, soDigitos, uuidOk, json, erro, WHATS_BARBEARIA } = require('./_lib');
const fmtData = d => String(d).slice(0, 10).split('-').reverse().join('/');

module.exports = async (req, res) => {
  const u = auth(req);
  if (!u || u.papel === 'dono') return json(res, 401, { erro: 'Login necessário' });
  try {
    const bid = u.barbearia_id;
    const b = (await sb('barbearias?id=eq.' + bid + '&select=*'))[0];
    if (!b) return json(res, 404, { erro: 'Barbearia não encontrada' });
    if (!planoAtivo(b)) return json(res, 403, { erro: 'Plano inativo. Renove para continuar.', bloqueado: true });
    const master = u.papel === 'master';
    const meuBarbeiro = (await sb('barbeiros?usuario_id=eq.' + u.id + '&select=*'))[0] || null;

    if (req.method === 'GET') {
      const [ag, barbeiros, servicos, usuarios] = await Promise.all([
        sb('agendamentos?barbearia_id=eq.' + bid + '&select=*&order=data.desc,horario.desc&limit=500'),
        sb('barbeiros?barbearia_id=eq.' + bid + '&select=*&order=criado_em'),
        sb('servicos?barbearia_id=eq.' + bid + '&select=*'),
        master ? sb('usuarios?barbearia_id=eq.' + bid + '&select=id,nome,login,telefone,papel,ativo') : Promise.resolve([]),
      ]);
      const bIds = barbeiros.map(x => x.id);
      let horarios = [], vinculos = [], posts = [], resets = [];
      if (bIds.length) {
        horarios = await sb('barbeiro_horarios?barbeiro_id=in.(' + bIds.join(',') + ')&select=*');
        vinculos = await sb('barbeiro_servicos?barbeiro_id=in.(' + bIds.join(',') + ')&select=*');
      }
      posts = await sb('posts?barbearia_id=eq.' + bid + '&select=id,autor_nome,autor_tipo,texto,foto_url,fixado,promovido,criado_em&order=fixado.desc,criado_em.desc&limit=50');
      if (posts.length) {
        const ids = posts.map(p => p.id).join(',');
        const comentarios = await sb('comentarios?post_id=in.(' + ids + ')&select=*&order=criado_em').catch(() => []);
        posts = posts.map(p => ({ ...p, comentarios: comentarios.filter(c => c.post_id === p.id) }));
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
      return json(res, 200, {
        usuario: { id: u.id, nome: u.nome, login: u.login, papel: u.papel },
        barbearia: { nome: b.nome, slug: b.slug, whatsapp: b.whatsapp || WHATS_BARBEARIA, plano: b.plano, limite_barbeiros: b.limite_barbeiros, vence_em: b.vence_em },
        dias_restantes: diasRestantes(b), meu_barbeiro_id: meuBarbeiro && meuBarbeiro.id,
        agendamentos: visiveis, barbeiros, servicos, horarios, barbeiro_servicos: vinculos, usuarios, posts, resets,
        faturamento_por_barbeiro: master ? fat : (meuBarbeiro ? { [meuBarbeiro.id]: fat[meuBarbeiro.id] || 0 } : {}),
        faturamento_total: master ? total : (meuBarbeiro ? (fat[meuBarbeiro.id] || 0) : 0),
        faturamento_mes_por_barbeiro: master ? fatMes : (meuBarbeiro ? { [meuBarbeiro.id]: fatMes[meuBarbeiro.id] || 0 } : {}),
        faturamento_mes_total: master ? totalMes : (meuBarbeiro ? (fatMes[meuBarbeiro.id] || 0) : 0),
      });
    }
    if (req.method !== 'POST') return json(res, 405, { erro: 'Método não permitido' });
    const d = req.body || {};

    if (d.acao === 'cancelar_agendamento') {
      const a = (await sb('agendamentos?id=eq.' + d.id + '&barbearia_id=eq.' + bid + '&select=*'))[0];
      if (!a) return json(res, 404, { erro: 'Agendamento não encontrado' });
      if (!master && (!meuBarbeiro || a.barbeiro_id !== meuBarbeiro.id)) return json(res, 403, { erro: 'Você só cancela a sua agenda' });
      await sb('agendamentos?id=eq.' + a.id, { method: 'PATCH', body: JSON.stringify({ status: 'cancelado' }) });
      const serv = (await sb('servicos?id=eq.' + a.servico_id + '&select=nome'))[0] || {};
      const msg = `Olá ${a.cliente_nome}, seu agendamento na ${b.nome} foi cancelado.\n${serv.nome || ''} em ${fmtData(a.data)} às ${String(a.horario).slice(0, 5)}.\nPara remarcar, é só chamar aqui.`;
      return json(res, 200, { ok: true, link_whatsapp_cliente: 'https://wa.me/' + a.cliente_whatsapp + '?text=' + encodeURIComponent(msg) });
    }

    if (d.acao === 'criar_barbeiro') {
      if (!master) return json(res, 403, { erro: 'Só o master cadastra barbeiros' });
      if (!d.nome || !d.login || !d.senha) return json(res, 400, { erro: 'Informe nome, login e senha temporária' });
      const atuais = await sb('barbeiros?barbearia_id=eq.' + bid + '&ativo=eq.true&select=id');
      if (atuais.length >= Math.min(b.limite_barbeiros || 1, 5))
        return json(res, 403, { erro: 'Limite do plano atingido (' + Math.min(b.limite_barbeiros || 1, 5) + '). Faça upgrade de faixa para cadastrar mais.' });
      const existe = await sb('usuarios?login=eq.' + encodeURIComponent(String(d.login).trim()) + '&select=id');
      if (existe.length) return json(res, 409, { erro: 'Esse login já existe' });
      const usr = (await sb('usuarios', { method: 'POST', body: JSON.stringify({ barbearia_id: bid, nome: d.nome, login: String(d.login).trim(), senha_hash: hash(d.senha), telefone: soDigitos(d.telefone) || null, papel: 'barbeiro' }) }))[0];
      const barb = (await sb('barbeiros', { method: 'POST', body: JSON.stringify({ barbearia_id: bid, usuario_id: usr.id, nome: d.nome }) }))[0];
      return json(res, 201, { ok: true, barbeiro: barb });
    }
    if (d.acao === 'desativar_barbeiro' || d.acao === 'reativar_barbeiro') {
      if (!master) return json(res, 403, { erro: 'Só o master administra barbeiros' });
      const barb = (await sb('barbeiros?id=eq.' + d.barbeiro_id + '&barbearia_id=eq.' + bid + '&select=*'))[0];
      if (!barb) return json(res, 404, { erro: 'Barbeiro não encontrado' });
      const ativo = d.acao === 'reativar_barbeiro';
      await sb('barbeiros?id=eq.' + barb.id, { method: 'PATCH', body: JSON.stringify({ ativo }) });
      if (barb.usuario_id) await sb('usuarios?id=eq.' + barb.usuario_id, { method: 'PATCH', body: JSON.stringify({ ativo }) });
      return json(res, 200, { ok: true });
    }
    if (d.acao === 'redefinir_senha_barbeiro') {
      if (!master) return json(res, 403, { erro: 'Só o master redefine senhas da equipe' });
      if (!d.nova_senha || String(d.nova_senha).length < 4) return json(res, 400, { erro: 'Nova senha com no mínimo 4 caracteres' });
      const alvo = (await sb('usuarios?id=eq.' + d.usuario_id + '&barbearia_id=eq.' + bid + '&select=id'))[0];
      if (!alvo) return json(res, 404, { erro: 'Usuário não encontrado' });
      await sb('usuarios?id=eq.' + alvo.id, { method: 'PATCH', body: JSON.stringify({ senha_hash: hash(d.nova_senha) }) });
      return json(res, 200, { ok: true });
    }
    if (d.acao === 'trocar_minha_senha') {
      const eu = (await sb('usuarios?id=eq.' + u.id + '&select=senha_hash'))[0];
      if (!eu || eu.senha_hash !== hash(d.senha_atual || '')) return json(res, 400, { erro: 'Senha atual incorreta' });
      if (!d.nova_senha || String(d.nova_senha).length < 4) return json(res, 400, { erro: 'Nova senha com no mínimo 4 caracteres' });
      await sb('usuarios?id=eq.' + u.id, { method: 'PATCH', body: JSON.stringify({ senha_hash: hash(d.nova_senha), telefone: soDigitos(d.telefone) || undefined }) });
      return json(res, 200, { ok: true });
    }

    // Horários/serviços próprios: barbeiro só os dele; master qualquer um da barbearia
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
      await sb('barbeiro_servicos?barbeiro_id=eq.' + barbeiroId, { method: 'DELETE' });
      const linhas = d.servicos.filter(s => uuidOk(s.servico_id)).map(s => ({
        barbeiro_id: barbeiroId, servico_id: s.servico_id,
        preco: s.preco === '' || s.preco == null ? null : Number(s.preco),
        duracao_min: s.duracao_min ? Number(s.duracao_min) : null, ativo: s.ativo !== false,
      }));
      if (linhas.length) {
        try { await sb('barbeiro_servicos', { method: 'POST', body: JSON.stringify(linhas) }); }
        catch { await sb('barbeiro_servicos', { method: 'POST', body: JSON.stringify(linhas.map(({ ativo, ...r }) => r)) }); }
      }
      return json(res, 200, { ok: true });
    }
    if (d.acao === 'salvar_servico') {
      if (!master) return json(res, 403, { erro: 'Só o master edita a tabela de serviços' });
      const dados = { nome: String(d.nome || '').trim(), preco: d.preco === '' || d.preco == null ? null : Number(d.preco), duracao_min: Number(d.duracao_min) || 30, ativo: d.ativo !== false };
      if (!dados.nome) return json(res, 400, { erro: 'Informe o nome do serviço' });
      if (uuidOk(d.id)) await sb('servicos?id=eq.' + d.id + '&barbearia_id=eq.' + bid, { method: 'PATCH', body: JSON.stringify(dados) });
      else await sb('servicos', { method: 'POST', body: JSON.stringify({ ...dados, barbearia_id: bid }) });
      return json(res, 200, { ok: true });
    }

    if (d.acao === 'social_admin') {
      if (!master) return json(res, 403, { erro: 'Só o master administra a social' });
      if (!uuidOk(d.id)) return json(res, 400, { erro: 'Post inválido' });
      if (d.operacao === 'remover_post') await sb('posts?id=eq.' + d.id + '&barbearia_id=eq.' + bid, { method: 'DELETE' });
      else if (d.operacao === 'remover_comentario') await sb('comentarios?id=eq.' + d.id, { method: 'DELETE' });
      else if (d.operacao === 'fixar') await sb('posts?id=eq.' + d.id + '&barbearia_id=eq.' + bid, { method: 'PATCH', body: JSON.stringify({ fixado: d.valor !== false }) });
      else if (d.operacao === 'promover') await sb('posts?id=eq.' + d.id + '&barbearia_id=eq.' + bid, { method: 'PATCH', body: JSON.stringify({ promovido: d.valor !== false }) });
      else return json(res, 400, { erro: 'Operação inválida' });
      return json(res, 200, { ok: true });
    }
    return json(res, 400, { erro: 'Ação inválida' });
  } catch (e) { return erro(res, e); }
};
