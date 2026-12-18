const crypto = require('crypto');

// Chaves SOMENTE de variáveis de ambiente da Vercel (nunca no navegador/GitHub).
const SUPABASE_URL = process.env.SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

const PIX_PADRAO = '+5514991920991';
const WHATS_BARBEARIA = '5514991286052';
const ENDERECO_WHATS = 'Neozor Mantovanelli, 701, Jaú/SP'; // só nas mensagens de WhatsApp
const FAIXAS_PADRAO = {
  1: { limite: 1, mensal: 30, anual: 240 },
  3: { limite: 3, mensal: 70, anual: 560 },
  5: { limite: 5, mensal: 100, anual: 800 },
};
// Mensagens do WhatsApp Business de cada barbearia (editáveis no painel).
// Variáveis: {nome} {cliente} {whatsapp_cliente} {servico} {data} {hora}
// {barbearia} {barbeiro} {endereco}. {cliente}/{whatsapp_cliente} servem
// principalmente ao template de novo agendamento (aviso ao usuário).
const MENSAGENS_WHATS_PADRAO = {
  boas_vindas: 'Olá! Bem-vindo à {barbearia}. Como posso ajudar?',
  confirmacao: 'Olá, {nome}! Seu agendamento na {barbearia} está confirmado.\nServiço: {servico}\nBarbeiro: {barbeiro}\nData: {data} às {hora}\nLocal: {endereco}\nTe esperamos!',
  cancelamento: 'Olá, {nome}. Seu agendamento na {barbearia} foi cancelado.\nServiço: {servico}\nData: {data} às {hora}\nPara remarcar, é só chamar aqui.',
  lembrete: 'Olá, {nome}! Passando para lembrar do seu horário na {barbearia}.\nServiço: {servico}\nData: {data} às {hora}\nAté já!',
};
const VARIAVEIS_WHATS = ['nome', 'cliente', 'whatsapp_cliente', 'servico', 'data', 'hora', 'barbearia', 'barbeiro', 'endereco'];
function normalizarMensagensWhats(mensagens) {
  const salvas = mensagens && typeof mensagens === 'object' ? mensagens : {};
  const out = {};
  for (const chave of Object.keys(MENSAGENS_WHATS_PADRAO)) {
    const texto = String(salvas[chave] || '').trim().slice(0, 1000);
    out[chave] = texto || MENSAGENS_WHATS_PADRAO[chave];
  }
  return out;
}
function normalizarWhatsAppBusiness(salvo, b) {
  const cfg = salvo && typeof salvo === 'object' ? salvo : {};
  const numero = whatsappCanonico(cfg.numero || (b && b.whatsapp) || WHATS_BARBEARIA);
  return { numero, mensagens: normalizarMensagensWhats(cfg.mensagens) };
}
function renderMensagemWhats(template, vars = {}) {
  return String(template || '').replace(/\{([a-z_]+)\}/gi, (trecho, chave) => {
    const valor = vars[String(chave).toLowerCase()];
    return valor == null ? trecho : String(valor);
  }).replace(/^[^:\n]+:\s*$/gm, '').replace(/\n{3,}/g, '\n\n').replace(/[ \t]+\n/g, '\n').trim();
}
const linkWhatsApp = (numero, mensagem) =>
  'https://wa.me/' + whatsappCanonico(numero) + (mensagem ? '?text=' + encodeURIComponent(mensagem) : '');

async function sb(path, opts = {}) {
  if (!SUPABASE_URL || !SERVICE_KEY) throw new Error('Supabase não configurado (SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY)');
  const r = await fetch(SUPABASE_URL.replace(/\/$/, '') + '/rest/v1/' + path, {
    signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(opts.timeout || 6000) : undefined,
    method: opts.method || 'GET',
    headers: {
      apikey: SERVICE_KEY,
      Authorization: 'Bearer ' + SERVICE_KEY,
      'Content-Type': 'application/json',
      Prefer: opts.prefer || 'return=representation',
      ...(opts.headers || {}),
    },
    body: opts.body,
  });
  const t = await r.text();
  let d; try { d = t ? JSON.parse(t) : null; } catch { d = t; }
  if (!r.ok) throw new Error((d && (d.message || d.hint)) || t || ('Supabase ' + r.status));
  return d;
}

const hash = p => crypto.createHash('sha256').update(String(p)).digest('hex');
const secret = () => process.env.SESSION_SECRET || SERVICE_KEY || 'dev-only';

function token(u) {
  const p = Buffer.from(JSON.stringify({ id: u.id, nome: u.nome, login: u.login, papel: u.papel, barbearia_id: u.barbearia_id, exp: Date.now() + 7 * 864e5 })).toString('base64url');
  return p + '.' + crypto.createHmac('sha256', secret()).update(p).digest('base64url');
}
function auth(req) {
  try {
    const t = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    const [p, s] = t.split('.');
    if (!p || !s) return null;
    const esperado = crypto.createHmac('sha256', secret()).update(p).digest('base64url');
    if (s.length !== esperado.length || !crypto.timingSafeEqual(Buffer.from(s), Buffer.from(esperado))) return null;
    const u = JSON.parse(Buffer.from(p, 'base64url').toString());
    return u.exp > Date.now() ? u : null;
  } catch { return null; }
}

function hojeSP() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}
function planoAtivo(b) {
  if (!b || b.status !== 'ativo') return false;
  if (b.plano === 'vitalicio') return true;
  return !!b.vence_em && String(b.vence_em).slice(0, 10) >= hojeSP();
}
// Master existe em toda faixa: no plano até 1 ele é o master ÚNICO (só ele,
// sem cadastrar outros); master COM EQUIPE (cadastra barbeiros, faturamento
// separado) só nos planos até 3 ou 5 barbeiros.
const limiteBarbeiros = b => Math.min(Number(b && b.limite_barbeiros) || 1, 5);
const temEquipe = b => limiteBarbeiros(b) >= 3;
const ehMaster = u => !!u && u.papel === 'master';
const ehMasterEquipe = (u, b) => ehMaster(u) && temEquipe(b);
const ehMasterUnico = (u, b) => ehMaster(u) && !temEquipe(b);
function diasRestantes(b) {
  if (!b || b.plano === 'vitalicio' || !b.vence_em) return null;
  const ms = new Date(String(b.vence_em).slice(0, 10) + 'T12:00:00Z') - new Date(hojeSP() + 'T12:00:00Z');
  return Math.round(ms / 864e5);
}
const slugify = nome => String(nome || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .toLowerCase().replace(/&/g, ' e ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'barbearia';
const normalizarLogin = v => String(v || '').trim().toLowerCase().slice(0, 40);
const normalizarInstagram = v => String(v || '').trim()
  .replace(/^https?:\/\/(www\.)?instagram\.com\//i, '').replace(/^@/, '').replace(/\/$/, '').split(/[/?#]/)[0].toLowerCase();
async function configChave(chave) {
  try {
    const r = await sb('configuracoes?chave=eq.' + encodeURIComponent(chave) + '&select=valor&limit=1');
    return r[0] ? r[0].valor : null;
  } catch { return null; }
}
async function salvarConfigChave(chave, valor) {
  if (['faixas','pix','whatsapp_renovacao'].includes(chave)) _configCache = null;
  await sb('configuracoes', {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
    body: JSON.stringify({ chave, valor }),
  });
}
// Tema visual de cada negócio: 'barbearia' (preto/dourado, padrão),
// 'estetica' (claro/rosa/dourado suave, tipo Bortotto Glow), 'verde'
// (claro/verde) ou 'azul' (claro/azul). Outro valor cai no padrão.
const TEMAS_BARBEARIA = ['barbearia', 'estetica', 'verde', 'azul'];
const normalizarTema = v => (TEMAS_BARBEARIA.includes(v) ? v : 'barbearia');
// Instagram, logo e tema ficam em configuracoes (sem coluna nova): chave por barbearia.
// Logo é imagem comprimida no navegador (data URL pequena, validada aqui).
const LOGO_MAX_CHARS = 280000; // ~210 KB de imagem
function logoValida(v) {
  if (v == null || v === '') return '';
  const s = String(v);
  return s.length <= LOGO_MAX_CHARS && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(s) ? s : null;
}
async function perfilBarbearia(b) {
  const salvo = b && b.id ? await configChave('barbearia:' + b.id + ':perfil') : null;
  const instagram = normalizarInstagram((salvo && salvo.instagram) || (b && b.instagram) ||
    (b && b.slug === 'bruno-prado-barbearia' ? 'brunoprado_barbearia' : ''));
  return {
    instagram,
    tema: normalizarTema(salvo && salvo.tema),
    logo_url: logoValida(salvo && salvo.logo_url) || '',
    whatsapp_business: normalizarWhatsAppBusiness(salvo && salvo.whatsapp_business, b),
  };
}
async function salvarPerfilBarbearia(id, patch) {
  const chave = 'barbearia:' + id + ':perfil';
  const atual = await configChave(chave).catch(() => null);
  const perfil = { ...(atual && typeof atual === 'object' ? atual : {}), ...patch };
  if (!perfil.logo_url) delete perfil.logo_url;
  await salvarConfigChave(chave, perfil);
  return perfil;
}
const CAMPOS_BARBEARIA = 'id,nome,slug,whatsapp,plano,limite_barbeiros,status,vence_em';
async function barbeariaPorId(id) {
  if (!id) return null;
  const r = await sb('barbearias?id=eq.' + encodeURIComponent(id) + '&select=' + CAMPOS_BARBEARIA + '&limit=1');
  return r[0] || null;
}
async function barbearia(slug = 'bruno-prado-barbearia') {
  const buscado = slugify(slug || 'bruno-prado-barbearia');
  const r = await sb('barbearias?slug=eq.' + encodeURIComponent(buscado) + '&select=' + CAMPOS_BARBEARIA + '&limit=1');
  if (r[0]) return r[0];
  // Link antigo: slug anterior continua resolvendo para a mesma barbearia.
  const alias = await configChave('slug_alias:' + buscado);
  const idAlias = alias && (alias.barbearia_id || alias.id);
  if (idAlias) {
    const atual = await barbeariaPorId(idAlias);
    if (atual) return atual;
  }
  // Reparo de cadastros antigos do ADM: slug gravado com acento/maiúscula/
  // caractere trocado (ex.: "jo-o-barbearia") ou link montado pelo login do
  // master (ex.: /?b=joao) não pode virar "Barbearia não encontrada".
  try {
    const todas = await sb('barbearias?select=' + CAMPOS_BARBEARIA + '&limit=200');
    const porSlugOuNome = (todas || []).find(b => slugify(b.slug) === buscado || slugify(b.nome) === buscado);
    if (porSlugOuNome) return porSlugOuNome;
    const usuarios = await sb('usuarios?papel=neq.dono&ativo=eq.true&select=login,barbearia_id&limit=500');
    const donoDoLogin = (usuarios || []).find(u => normalizarLogin(u.login) === buscado && u.barbearia_id);
    if (donoDoLogin) return await barbeariaPorId(donoDoLogin.barbearia_id);
  } catch { /* sem reparo: cai no não encontrada de verdade */ }
  return null;
}
// Vínculo usuário -> barbearia sempre conferido no banco (não só no token):
// token antigo/sem barbearia_id ou usuario.barbearia_id nulo são reparados
// pelo registro em barbeiros (usuario_id -> barbearia_id).
async function resolverVinculoUsuario(uToken) {
  if (!uToken || !uToken.id) return { usuario: uToken, barbearia: null, barbeiro: null };
  let usuario = uToken, barbeiro = null;
  // Usuário fresco e registro de barbeiro são independentes: busca junto.
  const [fresco, barb] = await Promise.all([
    sb('usuarios?id=eq.' + encodeURIComponent(uToken.id) + '&select=id,nome,login,telefone,papel,ativo,barbearia_id&limit=1').then(r => r[0] || null).catch(() => null),
    sb('barbeiros?usuario_id=eq.' + encodeURIComponent(uToken.id) + '&select=id,barbearia_id,usuario_id,nome,ativo&limit=1').then(r => r[0] || null).catch(() => null),
  ]);
  if (fresco) usuario = { ...uToken, ...fresco };
  barbeiro = barb;
  if (usuario.papel === 'dono') return { usuario, barbearia: null, barbeiro: null };
  const candidatos = [usuario.barbearia_id, barbeiro && barbeiro.barbearia_id, uToken.barbearia_id].filter(Boolean);
  let b = null;
  for (const id of [...new Set(candidatos)]) { b = await barbeariaPorId(id).catch(() => null); if (b) break; }
  if (b) {
    if (usuario.barbearia_id !== b.id) {
      usuario = { ...usuario, barbearia_id: b.id };
      try { await sb('usuarios?id=eq.' + usuario.id, { method: 'PATCH', body: JSON.stringify({ barbearia_id: b.id }) }); } catch {}
    }
    if (barbeiro && barbeiro.barbearia_id !== b.id) barbeiro = null;
  }
  return { usuario, barbearia: b, barbeiro };
}
let _configCache = null; // função quente da Vercel: config muda raramente
async function config() {
  if (_configCache && Date.now() - _configCache.em < 10000) return _configCache.cfg;
  const cfg = { faixas: JSON.parse(JSON.stringify(FAIXAS_PADRAO)), pix: PIX_PADRAO, whatsapp_renovacao: '5514991920991' };
  try {
    const rows = await sb('configuracoes?chave=in.(faixas,pix,whatsapp_renovacao)&select=chave,valor');
    for (const r of rows || []) {
      if (r.chave === 'faixas' && r.valor) cfg.faixas = r.valor;
      if (r.chave === 'pix' && r.valor) cfg.pix = String(r.valor);
      if (r.chave === 'whatsapp_renovacao' && r.valor) cfg.whatsapp_renovacao = String(r.valor);
    }
  } catch { /* sem a tabela configuracoes (migration), usa o padrão */ }
  _configCache = { em: Date.now(), cfg };
  return cfg;
}

// A confirmação automática só existe quando um provedor/adaptador de
// pagamento estiver ligado ao webhook assinado. A chave Pix estática, sozinha,
// não avisa o servidor que alguém pagou.
function confirmacaoAutomaticaDisponivel() {
  const segredo = process.env.PAGAMENTO_WEBHOOK_SECRET || process.env.PAYMENT_WEBHOOK_SECRET || '';
  return String(segredo).length >= 16;
}

// Pix copia e cola (BR Code / EMV) com CRC16. O txid/referência identifica
// o pedido para conciliação/webhook; ele não confirma pagamento por si só.
function pixPayload(chave, valor, nome = 'KAUAN', cidade = 'JAU', txid = '***') {
  const f = (id, v) => id + String(v.length).padStart(2, '0') + v;
  const referencia = String(txid || '***').replace(/[^A-Za-z0-9]/g, '').slice(0, 25) || '***';
  let p = f('00', '01') + f('26', f('00', 'br.gov.bcb.pix') + f('01', chave)) + f('52', '0000') + f('53', '986');
  if (valor) p += f('54', Number(valor).toFixed(2));
  p += f('58', 'BR') + f('59', nome.slice(0, 25)) + f('60', cidade.slice(0, 15)) + f('62', f('05', referencia)) + '6304';
  let crc = 0xffff;
  for (const c of p) { crc ^= c.charCodeAt(0) << 8; for (let i = 0; i < 8; i++) crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) : (crc << 1); crc &= 0xffff; }
  return p + crc.toString(16).toUpperCase().padStart(4, '0');
}

const soDigitos = v => String(v || '').replace(/\D/g, '');
// WhatsApp canônico BR com DDI: "(14) 99999-9999", "14999999999" e
// "+55 14 99999-9999" precisam localizar o mesmo agendamento.
function whatsappCanonico(v) {
  let d = soDigitos(v).replace(/^0+/, '');
  if ((d.length === 10 || d.length === 11) && !d.startsWith('55')) d = '55' + d;
  return d;
}
const mesmoWhatsapp = (a, b) => {
  const x = whatsappCanonico(a), y = whatsappCanonico(b);
  return !!x && x === y;
};
// Número de recuperação de senha: salvo por usuário em usuarios.telefone,
// sempre canônico com DDI (55 + DDD + número). '' = inválido/sem DDD.
function telefoneRecuperacao(v) {
  const tel = whatsappCanonico(v);
  return tel.length >= 12 && tel.length <= 13 ? tel : '';
}
// Um número de recuperação só pode pertencer a UM usuário ativo: se dois
// usuários tivessem o mesmo número, o "Esqueci minha senha" não saberia
// de quem é o código.
async function telefoneRecuperacaoEmUso(tel, excetoId) {
  if (!tel) return false;
  const rows = await sb('usuarios?ativo=eq.true&select=id,telefone&limit=500');
  return (rows || []).some(x => x.id !== excetoId && mesmoWhatsapp(x.telefone, tel));
}

// Catálogo real da Bruno Prado. Se o banco tiver duplicados/divergentes
// (ex.: Barba R$ 30 e Barba R$ 40), a API expõe um item só, com preço real.
const SERVICOS_REAIS = [
  ['Corte', 40], ['Corte + sobrancelha + bigode', 50], ['Corte + sobrancelha', 45],
  ['Corte & barba', 80], ['Barba', 40], ['Pigmentação', 25], ['Platinado', 200],
  ['Luzes', 150], ['Progressiva', 60], ['Pezinho e sobrancelha', 20],
  ['Combo corte & barba', null], ['Combo corte', null],
];
const chaveServico = nome => String(nome || '')
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/&/g, ' e ').replace(/\+/g, ' + ')
  .replace(/[^a-z0-9+]+/g, ' ').replace(/\s+/g, ' ').trim()
  .replace(/^combo corte e barba$/, 'combo corte & barba')
  .replace(/^corte e barba$/, 'corte & barba')
  .replace(/^pezinho \+ sobrancelha$/, 'pezinho e sobrancelha');
const CATALOGO_SERVICOS = new Map(SERVICOS_REAIS.map(([nome, preco], ordem) => [chaveServico(nome), { nome, preco, ordem }]));
function servicoReal(nome) { return CATALOGO_SERVICOS.get(chaveServico(nome)) || null; }
// Retorna lista única + mapa de qualquer id duplicado -> id representante.
function normalizarServicos(rows) {
  const grupos = new Map();
  for (const s of rows || []) {
    const chave = chaveServico(s.nome);
    if (!chave) continue;
    if (!grupos.has(chave)) grupos.set(chave, []);
    grupos.get(chave).push(s);
  }
  const servicos = [], mapa = {};
  for (const [chave, lista] of grupos) {
    const real = CATALOGO_SERVICOS.get(chave);
    const ordenada = [...lista].sort((a, b) => {
      const pa = real && Number(a.preco) === real.preco ? 0 : 1;
      const pb = real && Number(b.preco) === real.preco ? 0 : 1;
      if (pa !== pb) return pa - pb;
      if ((a.ativo !== false) !== (b.ativo !== false)) return a.ativo !== false ? -1 : 1;
      return String(a.id).localeCompare(String(b.id));
    });
    const rep = ordenada[0];
    const item = real
      ? { ...rep, nome: real.nome, preco: real.preco, ativo: lista.some(x => x.ativo !== false) }
      : { ...rep };
    servicos.push(item);
    for (const s of lista) mapa[s.id] = item.id;
  }
  servicos.sort((a, b) => {
    const oa = (servicoReal(a.nome) || {}).ordem, ob = (servicoReal(b.nome) || {}).ordem;
    if (oa != null || ob != null) return (oa ?? 999) - (ob ?? 999);
    return String(a.nome).localeCompare(String(b.nome), 'pt-BR');
  });
  return { servicos, mapa };
}
// Vínculos barbeiro×serviço também deduplicados; preço conhecido é o real.
function normalizarVinculos(vinculos, servicosNorm, mapa = {}) {
  const porId = new Map((servicosNorm || []).map(s => [s.id, s]));
  const vistos = new Map();
  for (const v of vinculos || []) {
    const servicoId = mapa[v.servico_id] || v.servico_id;
    const serv = porId.get(servicoId);
    const chave = v.barbeiro_id + '|' + servicoId;
    const atual = vistos.get(chave);
    const item = serv && servicoReal(serv.nome)
      ? { ...v, servico_id: servicoId, preco: serv.preco }
      : { ...v, servico_id: servicoId };
    if (!atual || (atual.ativo === false && item.ativo !== false)) vistos.set(chave, item);
  }
  return [...vistos.values()];
}
/* ---- Loja (produtos) sem migration ----
   Produtos ficam em configuracoes, chave barbearia:<id>:loja, como
   { produtos: [{ id, nome, preco, descricao, foto_url, ativo, criado_em }] }.
   Foto enviada é comprimida no navegador (data URL pequena); link
   https externo também vale. Cliente só vê ativos e pede no WhatsApp. */
const LOJA_MAX_PRODUTOS = 60;
const FOTO_PRODUTO_MAX_CHARS = 470000; // ~350 KB, igual ao teto da foto social
function precoProduto(v) {
  if (v == null || v === '') return null;
  let t = String(v).trim().replace(/R\$/gi, '').replace(/\s/g, '');
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 && n <= 999999 ? Math.round(n * 100) / 100 : null;
}
function fotoProdutoValida(v) {
  if (v == null || v === '') return '';
  const s = String(v).trim();
  if (/^https:\/\/[^\s]{4,2000}$/i.test(s)) return s;
  return s.length <= FOTO_PRODUTO_MAX_CHARS &&
    /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(s) ? s : null;
}
function normalizarProduto(p) {
  if (!p || typeof p !== 'object') return null;
  const nome = String(p.nome || '').trim().replace(/\s+/g, ' ').slice(0, 100);
  if (nome.length < 2) return null;
  const foto = fotoProdutoValida(p.foto_url);
  if (foto === null) return null;
  return {
    id: uuidOk(p.id) ? p.id : crypto.randomUUID(),
    nome,
    preco: precoProduto(p.preco),
    descricao: String(p.descricao || '').trim().slice(0, 600),
    foto_url: foto,
    ativo: p.ativo !== false,
    criado_em: p.criado_em || new Date().toISOString(),
  };
}
async function produtosLoja(b, opts = {}) {
  const salvo = b && b.id ? await configChave('barbearia:' + b.id + ':loja') : null;
  const lista = salvo && Array.isArray(salvo.produtos) ? salvo.produtos : [];
  const produtos = lista.map(normalizarProduto).filter(Boolean).slice(0, LOJA_MAX_PRODUTOS);
  return opts.incluirInativos ? produtos : produtos.filter(p => p.ativo);
}
async function salvarProdutosLoja(id, produtos) {
  const limpos = (produtos || []).map(normalizarProduto).filter(Boolean).slice(0, LOJA_MAX_PRODUTOS);
  await salvarConfigChave('barbearia:' + id + ':loja', { produtos: limpos });
  return limpos;
}
/* ---- Social leve (legado: posts preservados no banco, sem aba na tela) ----
   A mídia (base64 na coluna foto_url) NUNCA vai no JSON do feed: post com
   foto/vídeo enviado vira midia_url=/api/midia?... (binário com cache do
   navegador/CDN e Range para vídeo). Link externo continua direto.
   Feed paginado, comentários só contagem (lista sob demanda) e curtidas
   só total + se ESTE aparelho curtiu (sem lista de fingerprints). */
function tipoMidia(url) {
  const s = String(url || '');
  if (!s) return null;
  if (/^data:video\//i.test(s) || /\.(mp4|webm|mov|m4v)(\?|#|$)/i.test(s)) return 'video';
  return 'foto';
}
function postLeve(p, slug) {
  const externa = /^https?:\/\//i.test(String(p.foto_url || ''));
  return {
    id: p.id, autor_nome: p.autor_nome, autor_tipo: p.autor_tipo, texto: p.texto || '',
    fixado: !!p.fixado, promovido: !!p.promovido, criado_em: p.criado_em,
    midia_tipo: tipoMidia(p.foto_url),
    midia_url: !p.foto_url ? null : externa ? p.foto_url
      : '/api/midia?slug=' + encodeURIComponent(slug || 'bruno-prado-barbearia') + '&post=' + p.id,
    foto_url: externa ? p.foto_url : null,
  };
}
async function feedSocial(b, opts = {}) {
  const limite = Math.min(20, Math.max(1, Number(opts.limite) || 10));
  const pagina = Math.max(0, Number(opts.pagina) || 0);
  const rows = await sb('posts?barbearia_id=eq.' + b.id +
    '&select=id,autor_nome,autor_tipo,texto,foto_url,fixado,promovido,criado_em' +
    '&order=fixado.desc,promovido.desc,criado_em.desc&limit=' + (limite + 1) + '&offset=' + pagina * limite);
  const temMais = rows.length > limite;
  const posts = rows.slice(0, limite);
  if (!posts.length) return { posts: [], pagina, tem_mais: false, proxima_pagina: null };
  const ids = posts.map(p => p.id).join(',');
  const fp = String(opts.fingerprint || '').slice(0, 80);
  const [coms, likes, meus] = await Promise.all([
    sb('comentarios?post_id=in.(' + ids + ')&select=post_id').catch(() => []),
    sb('post_likes?post_id=in.(' + ids + ')&select=post_id').catch(() => []),
    fp ? sb('post_likes?post_id=in.(' + ids + ')&fingerprint=eq.' + encodeURIComponent(fp) + '&select=post_id').catch(() => []) : Promise.resolve([]),
  ]);
  const conta = lista => lista.reduce((m, x) => (m[x.post_id] = (m[x.post_id] || 0) + 1, m), {});
  const nCom = conta(coms), nLike = conta(likes), curti = new Set(meus.map(x => x.post_id));
  return {
    posts: posts.map(p => ({ ...postLeve(p, b.slug), comentarios_total: nCom[p.id] || 0, curtidas: nLike[p.id] || 0, curtido: curti.has(p.id) })),
    pagina, tem_mais: temMais, proxima_pagina: temMais ? pagina + 1 : null,
  };
}
async function comentariosPost(bid, postId, opts = {}) {
  const post = (await sb('posts?id=eq.' + postId + '&barbearia_id=eq.' + bid + '&select=id'))[0];
  if (!post) return null;
  const limite = Math.min(50, Math.max(1, Number(opts.limite) || 30));
  const pagina = Math.max(0, Number(opts.pagina) || 0);
  const rows = await sb('comentarios?post_id=eq.' + postId +
    '&select=id,post_id,autor_nome,texto,criado_em&order=criado_em&limit=' + (limite + 1) + '&offset=' + pagina * limite);
  const temMais = rows.length > limite;
  return { comentarios: rows.slice(0, limite), pagina, tem_mais: temMais, proxima_pagina: temMais ? pagina + 1 : null };
}
const uuidOk = v => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(v || ''));
function json(res, code, obj) { res.status(code).json(obj); }
function erro(res, e) { json(res, 500, { erro: e.message || 'Erro interno' }); }

module.exports = { sb, hash, token, auth, planoAtivo, limiteBarbeiros, temEquipe, ehMaster, ehMasterEquipe, ehMasterUnico, diasRestantes, hojeSP, barbearia, barbeariaPorId, resolverVinculoUsuario, slugify, normalizarLogin, normalizarInstagram, configChave, salvarConfigChave, perfilBarbearia, salvarPerfilBarbearia, logoValida, TEMAS_BARBEARIA, normalizarTema, config, pixPayload, confirmacaoAutomaticaDisponivel, soDigitos, whatsappCanonico, mesmoWhatsapp, telefoneRecuperacao, telefoneRecuperacaoEmUso, MENSAGENS_WHATS_PADRAO, VARIAVEIS_WHATS, normalizarMensagensWhats, normalizarWhatsAppBusiness, renderMensagemWhats, linkWhatsApp, SERVICOS_REAIS, chaveServico, servicoReal, normalizarServicos, normalizarVinculos, tipoMidia, postLeve, feedSocial, LOJA_MAX_PRODUTOS, precoProduto, fotoProdutoValida, normalizarProduto, produtosLoja, salvarProdutosLoja, comentariosPost, uuidOk, json, erro, PIX_PADRAO, WHATS_BARBEARIA, ENDERECO_WHATS, FAIXAS_PADRAO };
