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

// Upload de foto da social: lê do celular, corrige orientação, redimensiona
// (máx. 1280px) e comprime em JPEG até caber (~300 KB) para salvar no banco.
async function prepararFotoSocial(arquivo) {
  if (!arquivo) return null;
  if (!/^image\//.test(arquivo.type || '')) throw new Error('Escolha uma imagem (foto da galeria ou câmera).');
  let bitmap = null, url = null;
  try {
    if (window.createImageBitmap) {
      try { bitmap = await createImageBitmap(arquivo, { imageOrientation: 'from-image' }); }
      catch { bitmap = await createImageBitmap(arquivo); }
    }
  } catch { bitmap = null; }
  let fonte = bitmap, largura, altura;
  if (bitmap) { largura = bitmap.width; altura = bitmap.height; }
  else {
    url = URL.createObjectURL(arquivo);
    fonte = await new Promise((ok, falha) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => falha(new Error('Não consegui abrir essa foto. Tente outra.')); i.src = url; });
    largura = fonte.naturalWidth; altura = fonte.naturalHeight;
  }
  try {
    if (!largura || !altura) throw new Error('Não consegui abrir essa foto. Tente outra.');
    let maxLado = 1280, qualidade = 0.82, dataUrl = '';
    for (let tentativa = 0; tentativa < 8; tentativa++) {
      const escala = Math.min(1, maxLado / Math.max(largura, altura));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(largura * escala));
      canvas.height = Math.max(1, Math.round(altura * escala));
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(fonte, 0, 0, canvas.width, canvas.height);
      dataUrl = canvas.toDataURL('image/jpeg', qualidade);
      if (dataUrl.length <= 420000) break; // ~315 KB de imagem
      if (qualidade > 0.5) qualidade -= 0.12; else maxLado = Math.round(maxLado * 0.8);
    }
    if (dataUrl.length > 460000) throw new Error('Foto muito grande mesmo comprimindo. Tente outra foto.');
    return dataUrl;
  } finally {
    if (bitmap && bitmap.close) bitmap.close();
    if (url) URL.revokeObjectURL(url);
  }
}
// Liga um input file + prévia: guarda a foto pronta em window[destino].
function ligarFotoSocial(inputId, previaId, destino, msgId) {
  const input = $(inputId); if (!input) return;
  input.addEventListener('change', async () => {
    const arquivo = input.files && input.files[0];
    window[destino] = null;
    const previa = $(previaId);
    if (previa) previa.innerHTML = '';
    if (!arquivo) return;
    if (msgId) aviso($(msgId), 'Preparando foto…', 'aviso');
    try {
      const dataUrl = await prepararFotoSocial(arquivo);
      window[destino] = dataUrl;
      if (previa) previa.innerHTML = `<img src="${dataUrl}" alt="Prévia da foto" style="width:100%;border-radius:12px;margin:8px 0">
        <button type="button" class="alt" onclick="removerFotoSocial('${inputId}','${previaId}','${destino}')">Remover foto</button>`;
      if (msgId) aviso($(msgId), '');
    } catch (e) {
      input.value = '';
      if (msgId) aviso($(msgId), e.message || 'Não consegui preparar a foto.');
    }
  });
}
function removerFotoSocial(inputId, previaId, destino) {
  window[destino] = null;
  const input = $(inputId); if (input) input.value = '';
  const previa = $(previaId); if (previa) previa.innerHTML = '';
}
