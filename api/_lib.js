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

async function sb(path, opts = {}) {
  if (!SUPABASE_URL || !SERVICE_KEY) throw new Error('Supabase não configurado (SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY)');
  const r = await fetch(SUPABASE_URL.replace(/\/$/, '') + '/rest/v1/' + path, {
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
function diasRestantes(b) {
  if (!b || b.plano === 'vitalicio' || !b.vence_em) return null;
  const ms = new Date(String(b.vence_em).slice(0, 10) + 'T12:00:00Z') - new Date(hojeSP() + 'T12:00:00Z');
  return Math.round(ms / 864e5);
}
async function barbearia(slug = 'bruno-prado-barbearia') {
  const r = await sb('barbearias?slug=eq.' + encodeURIComponent(slug || 'bruno-prado-barbearia') + '&select=*&limit=1');
  return r[0] || null;
}
async function config() {
  const cfg = { faixas: JSON.parse(JSON.stringify(FAIXAS_PADRAO)), pix: PIX_PADRAO, whatsapp_renovacao: '5514991920991' };
  try {
    const rows = await sb('configuracoes?select=chave,valor');
    for (const r of rows || []) {
      if (r.chave === 'faixas' && r.valor) cfg.faixas = r.valor;
      if (r.chave === 'pix' && r.valor) cfg.pix = String(r.valor);
      if (r.chave === 'whatsapp_renovacao' && r.valor) cfg.whatsapp_renovacao = String(r.valor);
    }
  } catch { /* sem a tabela configuracoes (migration), usa o padrão */ }
  return cfg;
}

// Pix copia e cola (BR Code / EMV) com CRC16
function pixPayload(chave, valor, nome = 'KAUAN', cidade = 'JAU') {
  const f = (id, v) => id + String(v.length).padStart(2, '0') + v;
  let p = f('00', '01') + f('26', f('00', 'br.gov.bcb.pix') + f('01', chave)) + f('52', '0000') + f('53', '986');
  if (valor) p += f('54', Number(valor).toFixed(2));
  p += f('58', 'BR') + f('59', nome.slice(0, 25)) + f('60', cidade.slice(0, 15)) + f('62', f('05', '***')) + '6304';
  let crc = 0xffff;
  for (const c of p) { crc ^= c.charCodeAt(0) << 8; for (let i = 0; i < 8; i++) crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) : (crc << 1); crc &= 0xffff; }
  return p + crc.toString(16).toUpperCase().padStart(4, '0');
}

const soDigitos = v => String(v || '').replace(/\D/g, '');
const uuidOk = v => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(v || ''));
function json(res, code, obj) { res.status(code).json(obj); }
function erro(res, e) { json(res, 500, { erro: e.message || 'Erro interno' }); }

module.exports = { sb, hash, token, auth, planoAtivo, diasRestantes, hojeSP, barbearia, config, pixPayload, soDigitos, uuidOk, json, erro, PIX_PADRAO, WHATS_BARBEARIA, ENDERECO_WHATS, FAIXAS_PADRAO };
