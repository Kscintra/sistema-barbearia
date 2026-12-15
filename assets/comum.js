const $ = id => document.getElementById(id);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = v => v == null || v === '' ? 'valor a definir' : 'R$ ' + Number(v).toFixed(2).replace('.', ',');
const soDigitos = v => String(v || '').replace(/\D/g, '');
const fmtData = d => String(d || '').slice(0, 10).split('-').reverse().join('/');
const fmtHora = h => String(h || '').slice(0, 5);
const slugAtual = () => new URLSearchParams(location.search).get('b') || 'bruno-prado-barbearia';
const _memStore = {};
const storeGet = k => { try { return localStorage.getItem(k); } catch { return _memStore[k] ?? null; } };
const storeSet = (k, v) => { _memStore[k] = v; try { localStorage.setItem(k, v); } catch {} };
const storeRemove = k => { delete _memStore[k]; try { localStorage.removeItem(k); } catch {} };
function fingerprint() {
  let f = storeGet('fp');
  if (!f) { f = 'fp-' + Math.random().toString(36).slice(2) + Date.now().toString(36); storeSet('fp', f); }
  return f;
}
const _apiEmVoo = new Map();
async function api(caminho, corpo, token, opts = {}) {
  const chave = !corpo ? caminho + '|' + (token || '') : null;
  if (chave && _apiEmVoo.has(chave)) return _apiEmVoo.get(chave);
  const promessa = (async () => {
    const ctrl = window.AbortController ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), opts.timeout || (corpo ? 15000 : 8000)) : null;
    try {
      const r = await fetch(caminho, {
        method: corpo ? 'POST' : 'GET',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
        body: corpo ? JSON.stringify(corpo) : undefined,
        cache: corpo ? 'no-store' : 'no-cache',
        signal: ctrl ? ctrl.signal : undefined,
      });
      let d = {}; try { d = await r.json(); } catch {}
      return [r, d];
    } catch (e) {
      return [{ ok: false, status: 0 }, { erro: e && e.name === 'AbortError' ? 'Demorou demais. Tente de novo.' : 'Sem conexão. Tente de novo.' }];
    } finally { if (timer) clearTimeout(timer); }
  })();
  if (chave) { _apiEmVoo.set(chave, promessa); promessa.finally(() => _apiEmVoo.delete(chave)); }
  return promessa;
}
const CACHE_V = 'v3:';
try { Object.keys(sessionStorage).filter(k => /^(publico:|painel)/.test(k)).forEach(k => sessionStorage.removeItem(k)); } catch {}
function cacheLer(chave, ttlMs) {
  try {
    const x = JSON.parse(sessionStorage.getItem(CACHE_V + chave) || 'null');
    return x && Date.now() - x.em < ttlMs ? x.dados : null;
  } catch { return null; }
}
function cacheGravar(chave, dados) {
  try { sessionStorage.setItem(CACHE_V + chave, JSON.stringify({ em: Date.now(), dados })); } catch {}
}
function cacheLimpar(prefixo) {
  try { Object.keys(sessionStorage).filter(k => k.startsWith(prefixo) || k.startsWith(CACHE_V + prefixo)).forEach(k => sessionStorage.removeItem(k)); } catch {}
}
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

const FAIXAS_PLANOS = { 1:{limite:1,mensal:30,anual:240}, 3:{limite:3,mensal:70,anual:560}, 5:{limite:5,mensal:100,anual:800} };
function faixasPlanos(faixas){ const f={}; [1,3,5].forEach(l=>{ const x=(faixas&&(faixas[l]||faixas[String(l)]))||{}; f[l]={limite:l,mensal:Number(x.mensal??FAIXAS_PLANOS[l].mensal),anual:Number(x.anual??FAIXAS_PLANOS[l].anual)}; }); return f; }
let _planosSeq = 0;
function planosHtml(faixas, atualLimite, atualPlano, acao, whatsapp, modo){
  const verbo = modo === 'assinar' ? 'Assinar' : 'Renovar';
  const f = faixasPlanos(faixas);
  const sel = [1,3,5].includes(Number(atualLimite)) ? Number(atualLimite) : 1;
  const id = 'planos-' + (++_planosSeq);
  window._planosCtx = window._planosCtx || {};
  window._planosCtx[id] = { f, acao, verbo, whatsapp: soDigitos(whatsapp) || '5514991920991', atualLimite: Number(atualLimite) || null, atualPlano, selecionado: sel };
  const whatsNum = soDigitos(whatsapp) || '5514991920991';
  const card = (tipo) => {
    const mensal = tipo === 'mensal';
    const valor = mensal ? f[sel].mensal : f[sel].anual;
    const eco = f[sel].mensal * 12 - f[sel].anual;
    const whatsHref = 'https://wa.me/' + whatsNum + '?text=' + encodeURIComponent(`Olá! Quero ${verbo.toLowerCase()} o plano ${tipo} (até ${sel} barbeiro${sel>1?'s':''}) por ${money(valor)}.`);
    return `<div class="plano-card" data-tipo="${tipo}">
      ${mensal ? '' : `<span class="plano-selo" data-economia${eco>0?'':' style="display:none"'}>Economize ${money(eco)}</span>`}
      <div class="plano-nome">PLANO ${mensal ? 'MENSAL' : 'ANUAL'}</div>
      <div class="plano-preco-grande"><span data-preco>${money(valor)}</span><small>/${mensal ? 'mês' : 'ano'}</small></div>
      <p class="plano-desc" data-desc>${mensal ? '30' : '365'} dias de acesso · agendamento, painel e área social · ${sel === 1 ? 'master único, sem cadastrar outros barbeiros' : 'master com equipe: cadastra barbeiros e vê o faturamento separado'}</p>
      <button class="btn-pix" data-pix onclick="pagarPlanoSelecionado('${id}','${tipo}',this)">${verbo === 'Assinar' ? '✦' : '↻'} ${verbo} ${tipo} · ${money(valor)} com Pix</button>
      <a class="btn-whats" data-whats target="_blank" rel="noopener" href="${whatsHref}">💬 Falar no WhatsApp</a>
    </div>`;
  };
  return `<div class="planos-muse" id="${id}">
    <div class="faixas" role="tablist" aria-label="Quantidade de barbeiros">
      ${[1,3,5].map(l => `<button type="button" class="faixa ${l===sel?'on':''}" data-faixa="${l}" onclick="selecionarFaixaPlano('${id}',${l})">Até ${l} barbeiro${l>1?'s':''}${Number(atualLimite)===l?' · atual':''}</button>`).join('')}
    </div>
    ${card('mensal')}
    ${card('anual')}
  </div>`;
}
function selecionarFaixaPlano(id, limite){
  const ctx = (window._planosCtx || {})[id]; const raiz = $(id);
  if (!ctx || !raiz) return;
  ctx.selecionado = limite;
  raiz.querySelectorAll('.faixa').forEach(b => b.classList.toggle('on', Number(b.dataset.faixa) === limite));
  const f = ctx.f[limite];
  raiz.querySelectorAll('.plano-card').forEach(cardEl => {
    const tipo = cardEl.dataset.tipo;
    const valor = tipo === 'mensal' ? f.mensal : f.anual;
    cardEl.querySelector('[data-preco]').textContent = money(valor);
    const btn = cardEl.querySelector('[data-pix]');
    btn.innerHTML = `${ctx.verbo === 'Assinar' ? '✦' : '↻'} ${ctx.verbo || 'Renovar'} ${tipo} · ${money(valor)} com Pix`;
    const whats = cardEl.querySelector('[data-whats]');
    whats.href = 'https://wa.me/' + ctx.whatsapp + '?text=' + encodeURIComponent(`Olá! Quero ${(ctx.verbo || 'Renovar').toLowerCase()} o plano ${tipo} (até ${limite} barbeiro${limite>1?'s':''}) por ${money(valor)}.`);
    const desc = cardEl.querySelector('[data-desc]');
    if (desc) desc.textContent = `${tipo === 'mensal' ? '30' : '365'} dias de acesso · agendamento, painel e área social · ${limite === 1 ? 'master único, sem cadastrar outros barbeiros' : 'master com equipe: cadastra barbeiros e vê o faturamento separado'}`;
    const selo = cardEl.querySelector('[data-economia]');
    if (selo) { const eco = f.mensal * 12 - f.anual; selo.textContent = eco > 0 ? `Economize ${money(eco)}` : ''; selo.style.display = eco > 0 ? '' : 'none'; }
  });
}
function pagarPlanoSelecionado(id, tipo, btn){
  const ctx = (window._planosCtx || {})[id];
  if (!ctx) return;
  const fn = window[ctx.acao];
  if (typeof fn === 'function') fn(ctx.selecionado || 1, tipo, btn);
}
function codigoVitalicioHtml(nomePadrao, funcaoAplicar){
  return `<section class="codigo-card">
    <h3>👑 TEM UM CÓDIGO VITALÍCIO?</h3>
    <p>Códigos vitalícios são liberados só pelo dono do sistema para algumas pessoas. Ao ativar, o app fica liberado <b>para sempre</b>, sem vencimento e sem mensalidade.</p>
    <label for="codigo-nome">Seu nome ou nome da barbearia</label>
    <input id="codigo-nome" placeholder="Ex.: Bruno Prado Barbearia" value="${esc(nomePadrao || '')}" autocomplete="name">
    <label for="codigo">Código vitalício</label>
    <input id="codigo" placeholder="BARBEARIA-XXXX-XXXX" autocomplete="off" style="text-transform:uppercase">
    <button class="btn-ativar-codigo" onclick="${funcaoAplicar}(this)">🔑 ATIVAR CÓDIGO VITALÍCIO</button>
  </section>`;
}
function pixHtml(d){
  const whats = d.link_whatsapp_comprovante ? `<p><a class="btn-whats" target="_blank" rel="noopener" href="${esc(d.link_whatsapp_comprovante)}">💬 Enviar comprovante no WhatsApp</a></p>` : '';
  return `<div class="item" style="text-align:center"><b>Pagar ${money(d.valor)} com Pix</b>
    <p class="mut">Plano ${esc(d.plano)} · até ${esc(d.limite_barbeiros)} barbeiro(s)<br>Chave: ${esc(d.pix)}</p>
    <img alt="QR Code Pix" width="220" height="220" style="background:#fff;border-radius:12px;padding:8px" src="https://api.qrserver.com/v1/create-qr-code/?size=220x220&data=${encodeURIComponent(d.payload)}">
    <textarea readonly rows="3">${esc(d.payload)}</textarea>
    <button onclick="copiar(this.previousElementSibling.value,this)">Copiar código Pix</button>${whats}</div>`;
}
