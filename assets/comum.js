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
const _apiEmVoo = new Map();
async function api(caminho, corpo, token) {
  // GET repetido (toque duplo/atualizar) reaproveita a mesma requisição.
  const chave = !corpo ? caminho + '|' + (token || '') : null;
  if (chave && _apiEmVoo.has(chave)) return _apiEmVoo.get(chave);
  const promessa = (async () => {
    const ctrl = window.AbortController ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 20000) : null;
    try {
      const r = await fetch(caminho, {
        method: corpo ? 'POST' : 'GET',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
        body: corpo ? JSON.stringify(corpo) : undefined,
        signal: ctrl ? ctrl.signal : undefined,
      });
      let d = {}; try { d = await r.json(); } catch {}
      return [r, d];
    } catch (e) {
      // Nunca deixa botão preso: erro de rede vira resposta tratável.
      return [{ ok: false, status: 0 }, { erro: e && e.name === 'AbortError' ? 'Demorou demais. Tente de novo.' : 'Sem conexão. Tente de novo.' }];
    } finally { if (timer) clearTimeout(timer); }
  })();
  if (chave) { _apiEmVoo.set(chave, promessa); promessa.finally(() => _apiEmVoo.delete(chave)); }
  return promessa;
}
// Cache leve (sessionStorage) para abrir rápido no celular.
function cacheLer(chave, ttlMs) {
  try {
    const x = JSON.parse(sessionStorage.getItem(chave) || 'null');
    return x && Date.now() - x.em < ttlMs ? x.dados : null;
  } catch { return null; }
}
function cacheGravar(chave, dados) {
  try { sessionStorage.setItem(chave, JSON.stringify({ em: Date.now(), dados })); } catch {}
}
function cacheLimpar(prefixo) {
  try { Object.keys(sessionStorage).filter(k => k.startsWith(prefixo)).forEach(k => sessionStorage.removeItem(k)); } catch {}
}
// Botão responde na hora e volta ao normal em qualquer desfecho.
function botaoOcupado(btn, texto) {
  if (!btn) return () => {};
  const original = btn.textContent;
  btn.disabled = true; if (texto) btn.textContent = texto;
  return (novoTexto, manterDesabilitado) => {
    btn.textContent = novoTexto || original;
    btn.disabled = !!manterDesabilitado;
  };
}
const whatsappCanonico = v => {
  let d = soDigitos(v).replace(/^0+/, '');
  if ((d.length === 10 || d.length === 11) && !d.startsWith('55')) d = '55' + d;
  return d;
};
// Mesma deduplicação da API, como defesa no frontend.
const SERVICOS_REAIS = [
  ['Corte', 40], ['Corte + sobrancelha + bigode', 50], ['Corte + sobrancelha', 45],
  ['Corte & barba', 80], ['Barba', 40], ['Pigmentação', 25], ['Platinado', 200],
  ['Luzes', 150], ['Progressiva', 60], ['Pezinho e sobrancelha', 20],
  ['Combo corte & barba', null], ['Combo corte', null],
];
const chaveServico = nome => String(nome || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/&/g, ' e ').replace(/\+/g, ' + ').replace(/[^a-z0-9+]+/g, ' ').replace(/\s+/g, ' ').trim()
  .replace(/^combo corte e barba$/, 'combo corte & barba').replace(/^corte e barba$/, 'corte & barba')
  .replace(/^pezinho \+ sobrancelha$/, 'pezinho e sobrancelha');
function normalizarServicosCliente(rows) {
  const reais = new Map(SERVICOS_REAIS.map(([nome, preco], ordem) => [chaveServico(nome), { nome, preco, ordem }]));
  const grupos = new Map();
  for (const s of rows || []) {
    const k = chaveServico(s.nome); if (!k) continue;
    if (!grupos.has(k)) grupos.set(k, []);
    grupos.get(k).push(s);
  }
  const servicos = [], mapa = {};
  for (const [k, lista] of grupos) {
    const real = reais.get(k);
    const rep = [...lista].sort((a, b) =>
      ((real && Number(a.preco) === real.preco ? 0 : 1) - (real && Number(b.preco) === real.preco ? 0 : 1)) ||
      ((a.ativo !== false ? 0 : 1) - (b.ativo !== false ? 0 : 1)) ||
      String(a.id).localeCompare(String(b.id)))[0];
    const item = real ? { ...rep, nome: real.nome, preco: real.preco, ativo: lista.some(x => x.ativo !== false) } : { ...rep };
    servicos.push(item);
    lista.forEach(s => { mapa[s.id] = item.id; });
  }
  servicos.sort((a, b) => {
    const oa = (reais.get(chaveServico(a.nome)) || {}).ordem, ob = (reais.get(chaveServico(b.nome)) || {}).ordem;
    return (oa != null || ob != null) ? (oa ?? 999) - (ob ?? 999) : String(a.nome).localeCompare(String(b.nome), 'pt-BR');
  });
  return { servicos, mapa };
}
function normalizarDadosServicos(dados) {
  if (!dados || !Array.isArray(dados.servicos)) return dados;
  const { servicos, mapa } = normalizarServicosCliente(dados.servicos);
  const porId = new Map(servicos.map(s => [s.id, s]));
  dados.servicos = servicos;
  if (Array.isArray(dados.barbeiro_servicos)) {
    const vistos = new Map();
    for (const v of dados.barbeiro_servicos) {
      const sid = mapa[v.servico_id] || v.servico_id;
      const serv = porId.get(sid);
      const item = { ...v, servico_id: sid, ...(serv && SERVICOS_REAIS.some(([n]) => chaveServico(n) === chaveServico(serv.nome)) ? { preco: serv.preco } : {}) };
      const k = v.barbeiro_id + '|' + sid;
      if (!vistos.has(k) || (vistos.get(k).ativo === false && item.ativo !== false)) vistos.set(k, item);
    }
    dados.barbeiro_servicos = [...vistos.values()];
  }
  for (const campo of ['ocupados', 'agendamentos']) {
    if (Array.isArray(dados[campo])) dados[campo] = dados[campo].map(a => ({ ...a, servico_id: mapa[a.servico_id] || a.servico_id }));
  }
  return dados;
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

// Planos visíveis igual ao Muse: faixas por barbeiros, mensal/anual.
const FAIXAS_PLANOS = { 1:{limite:1,mensal:30,anual:240}, 3:{limite:3,mensal:70,anual:560}, 5:{limite:5,mensal:100,anual:800} };
function faixasPlanos(faixas){ const f={}; [1,3,5].forEach(l=>{ const x=(faixas&&(faixas[l]||faixas[String(l)]))||{}; f[l]={limite:l,mensal:Number(x.mensal??FAIXAS_PLANOS[l].mensal),anual:Number(x.anual??FAIXAS_PLANOS[l].anual)}; }); return f; }
function planosHtml(faixas, atualLimite, atualPlano, acao){
  const f=faixasPlanos(faixas);
  return `<div class="planos">${[1,3,5].map(l=>`<div class="plano ${Number(atualLimite)===l?'atual':''}">
    ${Number(atualLimite)===l?'<span class="badge">Plano atual</span>':''}
    <h3>Até ${l} barbeiro${l>1?'s':''}</h3>
    <div class="plano-preco">${money(f[l].mensal)}<small>/mês</small></div>
    <div class="mut">ou ${money(f[l].anual)}/ano</div>
    <div class="linha" style="margin-top:12px">
      <button onclick="${acao}(${l},'mensal',this)">${atualPlano==='mensal'&&Number(atualLimite)===l?'Renovar':'Pagar'} mensal<br>${money(f[l].mensal)}</button>
      <button class="alt" onclick="${acao}(${l},'anual',this)">${atualPlano==='anual'&&Number(atualLimite)===l?'Renovar':'Pagar'} anual<br>${money(f[l].anual)}</button>
    </div></div>`).join('')}</div>
  <p class="mut">Mensal renova por 30 dias · Anual renova por 365 dias · Código vitalício não vence.</p>`;
}
function pixHtml(d){
  return `<div class="item" style="text-align:center"><b>Pagar ${money(d.valor)} com Pix</b>
    <p class="mut">Plano ${esc(d.plano)} · até ${esc(d.limite_barbeiros)} barbeiro(s)<br>Chave: ${esc(d.pix)}</p>
    <img alt="QR Code Pix" width="220" height="220" style="background:#fff;border-radius:12px;padding:8px" src="https://api.qrserver.com/v1/create-qr-code/?size=220x220&data=${encodeURIComponent(d.payload)}">
    <textarea readonly rows="3">${esc(d.payload)}</textarea>
    <button onclick="copiar(this.previousElementSibling.value,this)">Copiar código Pix</button></div>`;
}
