// Utilidades compartilhadas (cliente, painel e dono)
const $ = id => document.getElementById(id);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = v => v == null || v === '' ? 'valor a definir' : 'R$ ' + Number(v).toFixed(2).replace('.', ',');
const soDigitos = v => String(v || '').replace(/\D/g, '');
const fmtData = d => String(d || '').slice(0, 10).split('-').reverse().join('/');
const fmtHora = h => String(h || '').slice(0, 5);
const slugAtual = () => new URLSearchParams(location.search).get('b') || 'bruno-prado-barbearia';
function fingerprint() {
  let f = localStorage.getItem('fp');
  if (!f) { f = 'fp-' + Math.random().toString(36).slice(2) + Date.now().toString(36); localStorage.setItem('fp', f); }
  return f;
}
async function api(caminho, corpo, token) {
  const r = await fetch(caminho, {
    method: corpo ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: corpo ? JSON.stringify(corpo) : undefined,
  });
  let d = {}; try { d = await r.json(); } catch {}
  return [r, d];
}
function aviso(el, texto, tipo = 'erro') { if (el) el.innerHTML = texto ? `<div class="${tipo}">${esc(texto)}</div>` : ''; }
async function copiar(texto, btn) {
  try { await navigator.clipboard.writeText(texto); if (btn) { const t = btn.textContent; btn.textContent = 'Copiado!'; setTimeout(() => btn.textContent = t, 1600); } }
  catch { prompt('Copie:', texto); }
}
const iniciais = nome => String(nome || '?').trim().split(/\s+/).slice(0, 2).map(p => p[0]).join('').toUpperCase();
