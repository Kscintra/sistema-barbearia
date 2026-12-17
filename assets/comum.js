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
/* ===== Carregando nos dois painéis (usuário e ADM) =====
   Toda ação que chama a API mostra na hora: botão clicado desabilitado
   com spinner + "Carregando…" (ou o texto específico de botaoOcupado,
   ex.: "Salvando…") e um aviso leve flutuante com spinner. O aviso é
   só visual (pointer-events:none): não trava a tela nem a rolagem.
   Ao terminar, botão e aviso somem e a tela mostra sucesso/erro como
   antes. Atualizações automáticas em segundo plano (agenda a cada 30s,
   verificação de cadastro) passam { silencioso: true } para não piscar. */
const ehPainelCarregando = () => /\/(painel|dono)(\/|$)/.test(location.pathname);
const spinnerHtml = texto => `<span class="spinner" aria-hidden="true"></span>${esc(texto || 'Carregando…')}`;
let _ultimoBotaoAcao = null;
if (typeof document !== 'undefined') document.addEventListener('click', e => {
  if (!ehPainelCarregando() || !e.target || !e.target.closest) return;
  const btn = e.target.closest('button, a.btn');
  if (!btn || btn.disabled) return;
  // Abas/filtros/faixas/sugestões são instantâneos; links externos/navegação
  // não chamam API aqui — não viram o botão da próxima ação.
  if (btn.closest('.abas, .agenda-filtros, .faixas, .whats-variaveis, .whats-sugestoes')) return;
  if (btn.tagName === 'A' && (btn.target === '_blank' || !btn.getAttribute('onclick'))) return;
  _ultimoBotaoAcao = { btn, em: Date.now() };
}, true);
let _carregandoQtd = 0, _carregandoEl = null;
function mostrarCarregando(texto) {
  if (!ehPainelCarregando() || typeof document === 'undefined' || !document.body) return () => {};
  if (!_carregandoEl || !_carregandoEl.isConnected) {
    _carregandoEl = document.createElement('div');
    _carregandoEl.className = 'carregando-overlay';
    _carregandoEl.setAttribute('role', 'status');
    _carregandoEl.setAttribute('aria-live', 'polite');
    _carregandoEl.innerHTML = '<div class="carregando-caixa"></div>';
    document.body.appendChild(_carregandoEl);
  }
  _carregandoQtd++;
  _carregandoEl.querySelector('.carregando-caixa').innerHTML = spinnerHtml(texto);
  _carregandoEl.classList.add('on');
  document.body.setAttribute('aria-busy', 'true');
  let fechou = false;
  return () => {
    if (fechou) return; fechou = true;
    _carregandoQtd = Math.max(0, _carregandoQtd - 1);
    if (!_carregandoQtd && _carregandoEl) {
      _carregandoEl.classList.remove('on');
      document.body.removeAttribute('aria-busy');
    }
  };
}
function ocuparBotaoAcao(btn, texto) {
  if (!btn || !btn.isConnected) return () => {};
  if (btn.disabled || btn.classList.contains('btn-carregando')) {
    // Já ocupado com texto específico (Salvando…, Cancelando…): só soma o spinner.
    btn.classList.add('btn-carregando'); btn.setAttribute('aria-busy', 'true');
    return () => { btn.classList.remove('btn-carregando'); btn.removeAttribute('aria-busy'); };
  }
  const original = btn.innerHTML;
  btn.disabled = true;
  btn.classList.add('btn-carregando'); btn.setAttribute('aria-busy', 'true');
  btn.innerHTML = spinnerHtml(texto);
  return () => {
    btn.innerHTML = original;
    btn.disabled = false;
    btn.classList.remove('btn-carregando'); btn.removeAttribute('aria-busy');
  };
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
  if (!ehPainelCarregando() || opts.silencioso) return promessa;
  const texto = opts.carregando || 'Carregando…';
  const btn = opts.botao || (_ultimoBotaoAcao && Date.now() - _ultimoBotaoAcao.em < 120000 ? _ultimoBotaoAcao.btn : null);
  _ultimoBotaoAcao = null; // consome: recarregar lista depois não reaproveita o botão
  const pararOverlay = mostrarCarregando(texto);
  const pararBotao = ocuparBotaoAcao(btn, texto);
  try { return await promessa; }
  finally { pararBotao(); pararOverlay(); }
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
  const original = btn.innerHTML; // preserva ícone SVG ao restaurar
  btn.disabled = true;
  btn.classList.add('btn-carregando'); btn.setAttribute('aria-busy', 'true');
  if (texto) btn.innerHTML = spinnerHtml(texto);
  return (novoTexto, manterDesabilitado) => {
    btn.innerHTML = novoTexto || original;
    btn.disabled = !!manterDesabilitado;
    btn.classList.remove('btn-carregando'); btn.removeAttribute('aria-busy');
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
  const restaurar = botaoOcupado(btn, 'Copiando…');
  try {
    await navigator.clipboard.writeText(texto);
    if (btn) { restaurar('Copiado!', true); setTimeout(() => restaurar(), 1600); }
  } catch { restaurar(); prompt('Copie:', texto); }
}
/* Logo da barbearia: comprime no aparelho para quadrado pequeno (512px,
   WebP/PNG com transparência quando dá) antes de salvar no perfil. */
async function prepararLogoBarbearia(arquivo) {
  if (!arquivo || !/^image\//.test(arquivo.type || '')) throw new Error('Escolha uma imagem para a logo (foto da galeria ou câmera).');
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
    fonte = await new Promise((ok, falha) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => falha(new Error('Não consegui abrir essa imagem. Tente outra.')); i.src = url; });
    largura = fonte.naturalWidth; altura = fonte.naturalHeight;
  }
  try {
    if (!largura || !altura) throw new Error('Não consegui abrir essa imagem. Tente outra.');
    for (const lado of [512, 384, 256, 192]) {
      const canvas = document.createElement('canvas');
      canvas.width = lado; canvas.height = lado;
      const ctx = canvas.getContext('2d');
      const escala = Math.min(lado / largura, lado / altura);
      const w = Math.round(largura * escala), h = Math.round(altura * escala);
      ctx.drawImage(fonte, Math.round((lado - w) / 2), Math.round((lado - h) / 2), w, h);
      for (const [tipo, q] of [['image/webp', 0.88], ['image/png', undefined], ['image/jpeg', 0.88]]) {
        const dataUrl = canvas.toDataURL(tipo, q);
        if (dataUrl.startsWith('data:' + tipo) && dataUrl.length <= 260000) return dataUrl;
      }
    }
    throw new Error('Logo muito grande mesmo comprimindo. Tente uma imagem menor.');
  } finally {
    if (bitmap && bitmap.close) bitmap.close();
    if (url) URL.revokeObjectURL(url);
  }
}
/* Mostra a logo no círculo do topo; sem logo, volta ao texto (tesoura/iniciais). */
function definirLogoTopo(el, logoUrl, textoSemLogo, nome) {
  if (!el) return;
  if (logoUrl) {
    el.classList.add('com-logo');
    el.innerHTML = `<img src="${esc(logoUrl)}" alt="Logo de ${esc(nome || 'barbearia')}">`;
  } else {
    el.classList.remove('com-logo');
    el.textContent = textoSemLogo || '✂';
  }
}
const iniciais = nome => String(nome || '?').trim().split(/\s+/).slice(0, 2).map(p => p[0]).join('').toUpperCase();
/* Tema do negócio (salvo por negócio no perfil): 'barbearia' é o
   preto/dourado padrão; 'estetica' é o claro/rosa/dourado suave tipo
   Bortotto Glow; 'verde' e 'azul' são claros nas respectivas cores.
   Vale para o painel e para o chat/social do cliente.
   No Painel Usuário, aplicarTema só é chamado depois do login; aplicar
   o tema do assinante remove a identidade NexAgenda da tela de acesso. */
const TEMAS_NEGOCIO = ['barbearia', 'estetica', 'verde', 'azul'];
const normalizarTema = tema => (TEMAS_NEGOCIO.includes(tema) ? tema : 'barbearia');
function aplicarTema(tema) {
  const t = normalizarTema(tema);
  if (document.body) {
    document.body.classList.remove('acesso-nexagenda');
    document.body.classList.remove('aguardando-tema');
    TEMAS_NEGOCIO.forEach(nome => document.body.classList.toggle('tema-' + nome, t === nome && nome !== 'barbearia'));
    document.body.dataset.tema = t;
  }
  if (document.documentElement) {
    document.documentElement.dataset.temaCliente = t;
    document.documentElement.classList.add('tema-conhecido');
  }
  const fundoTema = { estetica: '#fdf3f5', verde: '#f0f8f2', azul: '#eff6ff' }[t] || '#0b0b0b';
  if (document.documentElement) {
    document.documentElement.style.backgroundColor = fundoTema;
    document.documentElement.style.colorScheme = t === 'barbearia' ? 'dark' : 'light';
  }
  const metaTema = document.querySelector('meta[name="theme-color"]');
  if (metaTema) metaTema.setAttribute('content', fundoTema);
  return t;
}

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
/* Vídeo social: base64 fica na coluna foto_url, então o limite final é
   propositalmente pequeno (2 MB) para não travar upload nem o feed.
   Vídeos maiores (até 30 MB/30 s) são comprimidos no navegador quando o
   aparelho suporta; sem suporte, o usuário recebe o aviso do limite. */
const VIDEO_SOCIAL_MAX_BYTES = 2 * 1024 * 1024;
const VIDEO_SOCIAL_MAX_SEGUNDOS = 30;
const VIDEO_SOCIAL_ORIGINAL_MAX_BYTES = 30 * 1024 * 1024;
const fmtMB = bytes => (bytes / (1024 * 1024)).toFixed(1).replace('.', ',') + ' MB';
function mimeVideoSocial(arquivo) {
  const tipo = String((arquivo && arquivo.type) || '').toLowerCase();
  if (['video/mp4', 'video/webm', 'video/quicktime', 'video/x-m4v'].includes(tipo)) return tipo;
  const nome = String((arquivo && arquivo.name) || '').toLowerCase();
  if (/\.mp4$/.test(nome)) return 'video/mp4';
  if (/\.webm$/.test(nome)) return 'video/webm';
  if (/\.mov$/.test(nome)) return 'video/quicktime';
  if (/\.m4v$/.test(nome)) return 'video/x-m4v';
  return '';
}
function blobParaDataUrl(blob) {
  return new Promise((ok, falha) => {
    const leitor = new FileReader();
    leitor.onload = () => ok(String(leitor.result || ''));
    leitor.onerror = () => falha(new Error('Não consegui ler esse arquivo. Tente outro.'));
    leitor.readAsDataURL(blob);
  });
}
function carregarVideoSocial(arquivo) {
  return new Promise((ok, falha) => {
    const url = URL.createObjectURL(arquivo);
    const video = document.createElement('video');
    video.preload = 'metadata'; video.playsInline = true; video.src = url;
    const timer = setTimeout(() => { URL.revokeObjectURL(url); falha(new Error('Não consegui abrir esse vídeo. Tente MP4 ou WebM.')); }, 15000);
    video.onloadedmetadata = () => { clearTimeout(timer); ok({ video, url, duracao: video.duration, largura: video.videoWidth, altura: video.videoHeight }); };
    video.onerror = () => { clearTimeout(timer); URL.revokeObjectURL(url); falha(new Error('Não consegui abrir esse vídeo. Tente MP4 ou WebM.')); };
  });
}
async function comprimirVideoSocial(arquivo, meta) {
  if (!window.MediaRecorder || !document.createElement('canvas').captureStream) throw new Error('sem-suporte');
  const mime = ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']
    .find(m => { try { return MediaRecorder.isTypeSupported(m); } catch { return false; } });
  if (!mime) throw new Error('sem-suporte');
  const escala = Math.min(1, 720 / Math.max(meta.largura || 720, meta.altura || 720));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(2, Math.round((meta.largura || 720) * escala / 2) * 2);
  canvas.height = Math.max(2, Math.round((meta.altura || 720) * escala / 2) * 2);
  const ctx = canvas.getContext('2d');
  const stream = canvas.captureStream(30);
  let audioCtx = null;
  try { // captura o áudio sem tocar alto no aparelho
    const AC = window.AudioContext || window.webkitAudioContext;
    if (AC) {
      audioCtx = new AC();
      const fonte = audioCtx.createMediaElementSource(meta.video);
      const destino = audioCtx.createMediaStreamDestination();
      const ganho = audioCtx.createGain(); ganho.gain.value = 0;
      fonte.connect(destino); fonte.connect(ganho); ganho.connect(audioCtx.destination);
      destino.stream.getAudioTracks().forEach(t => stream.addTrack(t));
      await audioCtx.resume();
    }
  } catch { audioCtx = null; }
  const alvoBytes = 1.85 * 1024 * 1024;
  const bitsTotal = Math.floor(alvoBytes * 8 / Math.max(1, meta.duracao));
  const gravador = new MediaRecorder(stream, {
    mimeType: mime,
    videoBitsPerSecond: Math.max(200000, Math.min(850000, bitsTotal - 64000)),
    audioBitsPerSecond: 64000,
  });
  const partes = [];
  gravador.ondataavailable = e => { if (e.data && e.data.size) partes.push(e.data); };
  const parado = new Promise(ok => { gravador.onstop = ok; });
  let desenhando = true;
  const desenhar = () => {
    if (!desenhando) return;
    try { ctx.drawImage(meta.video, 0, 0, canvas.width, canvas.height); } catch {}
    requestAnimationFrame(desenhar);
  };
  try {
    meta.video.currentTime = 0;
    gravador.start(250); desenhar();
    await meta.video.play();
    await Promise.race([
      new Promise(ok => { meta.video.onended = ok; }),
      new Promise((_, falha) => setTimeout(() => falha(new Error('tempo')), (meta.duracao + 8) * 1000)),
    ]);
  } finally {
    desenhando = false;
    try { meta.video.pause(); } catch {}
    if (gravador.state !== 'inactive') gravador.stop();
    if (audioCtx) { try { await audioCtx.close(); } catch {} }
  }
  await parado;
  const blob = new Blob(partes, { type: mime.split(';')[0] });
  if (!blob.size || blob.size > VIDEO_SOCIAL_MAX_BYTES) throw new Error('grande');
  return blob;
}
async function prepararVideoSocial(arquivo, aoStatus) {
  const mime = mimeVideoSocial(arquivo);
  if (!mime) throw new Error('Escolha uma foto ou um vídeo MP4/WebM/MOV.');
  if (arquivo.size > VIDEO_SOCIAL_ORIGINAL_MAX_BYTES) throw new Error(`Vídeo muito grande (${fmtMB(arquivo.size)}). Envie um vídeo curto de até ${VIDEO_SOCIAL_MAX_SEGUNDOS} segundos e, depois de comprimido, até 2 MB.`);
  const meta = await carregarVideoSocial(arquivo);
  try {
    if (!isFinite(meta.duracao) || meta.duracao <= 0) throw new Error('Não consegui ler a duração desse vídeo. Tente MP4 ou WebM.');
    if (meta.duracao > VIDEO_SOCIAL_MAX_SEGUNDOS + 0.5) throw new Error(`Vídeo longo demais (${Math.ceil(meta.duracao)}s). O limite é ${VIDEO_SOCIAL_MAX_SEGUNDOS} segundos.`);
    if (arquivo.size <= VIDEO_SOCIAL_MAX_BYTES) {
      return await blobParaDataUrl(arquivo.type === mime ? arquivo : new Blob([arquivo], { type: mime }));
    }
    if (aoStatus) aoStatus('Comprimindo vídeo… pode levar o tempo do vídeo. Não feche a tela.');
    try {
      const comprimido = await comprimirVideoSocial(arquivo, meta);
      return await blobParaDataUrl(comprimido);
    } catch {
      throw new Error(`Não consegui comprimir esse vídeo neste aparelho. Envie um vídeo de até ${VIDEO_SOCIAL_MAX_SEGUNDOS} segundos e 2 MB (grave em qualidade menor ou corte o vídeo).`);
    }
  } finally { URL.revokeObjectURL(meta.url); }
}
async function prepararMidiaSocial(arquivo, aoStatus) {
  if (/^image\//.test(arquivo.type || '')) return { dataUrl: await prepararFotoSocial(arquivo), tipo: 'foto' };
  return { dataUrl: await prepararVideoSocial(arquivo, aoStatus), tipo: 'video' };
}
function ehVideoSocial(url) {
  const s = String(url || '');
  return /^data:video\//i.test(s) || /\.(mp4|webm|mov|m4v)(\?|#|$)/i.test(s);
}
/* Mídia do feed: foto com loading=lazy; vídeo SEM src no HTML (só data-src,
   preload=none) — baixa só quando chega perto da tela (ativarMidiaLazy) e
   pausa ao sair. Aceita o post leve da API ou uma URL solta (compat). */
function midiaPostHtml(postOuUrl) {
  const p = postOuUrl && typeof postOuUrl === 'object' ? postOuUrl : null;
  const url = p ? (p.midia_url || p.foto_url) : postOuUrl;
  if (!url) return '';
  const video = p ? p.midia_tipo === 'video' : ehVideoSocial(url);
  if (video) return `<div class="midia-wrap"><video class="midia-video" data-src="${esc(url)}" controls playsinline preload="none"></video><span class="midia-selo">▶ Vídeo</span></div>`;
  return `<img src="${esc(url)}" alt="Foto do post" loading="lazy" decoding="async" fetchpriority="low">`;
}
let _midiaObserver = null;
function ativarMidiaLazy(raiz) {
  const videos = (raiz || document).querySelectorAll('video.midia-video:not([data-observado])');
  if (!videos.length) return;
  if (!window.IntersectionObserver) { videos.forEach(v => { if (!v.src) v.src = v.dataset.src; }); return; }
  if (!_midiaObserver) _midiaObserver = new IntersectionObserver(entradas => {
    for (const e of entradas) {
      const v = e.target;
      if (e.isIntersecting) {
        if (!v.src && v.dataset.src) { v.preload = 'metadata'; v.src = v.dataset.src; }
        const selo = v.parentElement && v.parentElement.querySelector('.midia-selo');
        if (selo) selo.style.display = 'none';
      } else if (!v.paused) v.pause(); // rolou para fora: pausa (economiza dados/bateria)
    }
  }, { rootMargin: '500px 0px', threshold: 0.01 });
  videos.forEach(v => { v.dataset.observado = '1'; _midiaObserver.observe(v); });
}
/* Ordem do social: fixado sempre primeiro, depois destaque, depois recentes. */
function ordenarPostsSocial(lista) {
  return [...(lista || [])].sort((a, b) =>
    (Number(!!b.fixado) - Number(!!a.fixado)) ||
    (Number(!!b.promovido) - Number(!!a.promovido)) ||
    (new Date(b.criado_em) - new Date(a.criado_em)));
}
function dataHoraSocial(iso) {
  const d = new Date(iso); if (isNaN(d)) return '';
  const min = Math.floor((Date.now() - d) / 60000);
  if (min < 1) return 'agora';
  if (min < 60) return 'há ' + min + ' min';
  if (min < 1440) return 'há ' + Math.floor(min / 60) + ' h';
  return d.toLocaleDateString('pt-BR') + ' ' + d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}
function ligarMidiaSocial(inputId, previaId, destino, msgId) {
  const input = $(inputId); if (!input) return;
  input.addEventListener('change', async () => {
    const arquivo = input.files && input.files[0];
    window[destino] = null;
    const previa = $(previaId);
    if (previa) previa.innerHTML = '';
    if (!arquivo) return;
    const ehVideo = !!mimeVideoSocial(arquivo) || /^video\//.test(arquivo.type || '');
    if (msgId) aviso($(msgId), ehVideo ? 'Preparando vídeo…' : 'Preparando foto…', 'aviso');
    const pararCarregando = mostrarCarregando(ehVideo ? 'Preparando vídeo…' : 'Preparando foto…');
    const btnPublicar = $('sp-publicar');
    const restaurarPublicar = btnPublicar ? botaoOcupado(btnPublicar, 'Preparando…') : null;
    try {
      const { dataUrl, tipo } = await prepararMidiaSocial(arquivo, texto => { if (msgId) aviso($(msgId), texto, 'aviso'); });
      window[destino] = dataUrl;
      if (previa) previa.innerHTML = (tipo === 'video'
        ? `<video src="${dataUrl}" controls playsinline preload="metadata" style="width:100%;border-radius:12px;margin:8px 0"></video>`
        : `<img src="${dataUrl}" alt="Prévia da foto" style="width:100%;border-radius:12px;margin:8px 0">`) +
        `<button type="button" class="alt" onclick="removerMidiaSocial('${inputId}','${previaId}','${destino}')">Remover ${tipo === 'video' ? 'vídeo' : 'foto'}</button>`;
      if (msgId) aviso($(msgId), tipo === 'video' ? 'Vídeo pronto para publicar.' : '', 'ok');
    } catch (e) {
      input.value = '';
      if (msgId) aviso($(msgId), e.message || 'Não consegui preparar esse arquivo.');
    } finally {
      if (restaurarPublicar) restaurarPublicar();
      pararCarregando();
    }
  });
}
const ligarFotoSocial = ligarMidiaSocial;
function removerMidiaSocial(inputId, previaId, destino) {
  window[destino] = null;
  const input = $(inputId); if (input) input.value = '';
  const previa = $(previaId); if (previa) previa.innerHTML = '';
}
const removerFotoSocial = removerMidiaSocial;

const FAIXAS_PLANOS = { 1:{limite:1,mensal:30,anual:240}, 3:{limite:3,mensal:70,anual:560}, 5:{limite:5,mensal:100,anual:800} };
function faixasPlanos(faixas){ const f={}; [1,3,5].forEach(l=>{ const x=(faixas&&(faixas[l]||faixas[String(l)]))||{}; f[l]={limite:l,mensal:Number(x.mensal??FAIXAS_PLANOS[l].mensal),anual:Number(x.anual??FAIXAS_PLANOS[l].anual)}; }); return f; }
let _planosSeq = 0;
function planosHtml(faixas, atualLimite, atualPlano, acao, whatsapp, modo){
  const verbo = modo === 'assinar' ? 'Assinar' : modo === 'cadastrar' ? 'Cadastrar' : 'Renovar';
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
      <button class="btn-pix" data-pix onclick="pagarPlanoSelecionado('${id}','${tipo}',this)">${verbo === 'Renovar' ? '↻' : '✦'} ${verbo} ${tipo} · ${money(valor)} com Pix</button>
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
    btn.innerHTML = `${ctx.verbo === 'Renovar' || !ctx.verbo ? '↻' : '✦'} ${ctx.verbo || 'Renovar'} ${tipo} · ${money(valor)} com Pix`;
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
  const cadastro = d.assinatura_id ? `<div class="linha" style="margin-top:10px">
      <button type="button" onclick="jaPagueiCadastro(this)">Já paguei</button>
      <button type="button" class="alt" onclick="verificarCadastro(this)">Verificar confirmação</button>
    </div>
    <p class="mut">${d.confirmacao_automatica_disponivel
      ? 'Assim que o provedor confirmar o pagamento, o login é liberado automaticamente aqui.'
      : '“Já paguei” só avisa e verifica: com o Pix manual atual, o login só libera após a verificação do comprovante.'}</p>` : '';
  return `<div class="item" style="text-align:center"><b>Pagar ${money(d.valor)} com Pix</b>
    <p class="mut">Plano ${esc(d.plano)} · até ${esc(d.limite_barbeiros)} barbeiro(s)<br>Chave: ${esc(d.pix)}${d.referencia_pagamento ? '<br>Referência: ' + esc(d.referencia_pagamento) : ''}</p>
    <img alt="QR Code Pix" width="220" height="220" style="background:#fff;border-radius:12px;padding:8px" src="https://api.qrserver.com/v1/create-qr-code/?size=220x220&data=${encodeURIComponent(d.payload)}">
    <textarea readonly rows="3">${esc(d.payload)}</textarea>
    <button onclick="copiar(this.previousElementSibling.value,this)">Copiar código Pix</button>${whats}${cadastro}</div>`;
}
