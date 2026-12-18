const { barbearia, perfilBarbearia, normalizarTema, json, erro } = require('./_lib');

/* PWA do cliente, por barbearia: manifest e ícone dinâmicos do slug.
   - ?slug=<slug>&tipo=manifest: nome/tema/logo DESTE negócio, start_url
     no link do cliente (/?b=<slug>), sem marca da plataforma e sem
     nenhuma entrada de painel.
   - ?slug=<slug>&tipo=icone: a logo cadastrada em Meu negócio (data URL
     validada no perfil) servida como imagem; sem logo, cai no ícone
     padrão para a instalação continuar possível. */
const CORES_TEMA = {
  barbearia: { theme: '#0b0b0b', background: '#0b0b0b' },
  estetica: { theme: '#fdf3f5', background: '#fdf3f5' },
  verde: { theme: '#f0f8f2', background: '#f0f8f2' },
  azul: { theme: '#eff6ff', background: '#eff6ff' },
};

module.exports = async (req, res) => {
  try {
    if (req.method !== 'GET') return json(res, 405, { erro: 'Método não permitido' });
    const slug = (req.query && req.query.slug) || 'bruno-prado-barbearia';
    const tipo = (req.query && req.query.tipo) || 'manifest';
    const b = await barbearia(slug);
    if (!b) return json(res, 404, { erro: 'Barbearia não encontrada' });
    const perfil = await perfilBarbearia(b);
    const logo = perfil.logo_url || '';

    if (tipo === 'icone') {
      const m = logo.match(/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/);
      if (!m) {
        if (res.writeHead) { res.writeHead(302, { Location: '/assets/icons/nexagenda-512.png', 'Cache-Control': 'public, s-maxage=300' }); return res.end(); }
        return json(res, 404, { erro: 'Sem logo cadastrada' });
      }
      const bytes = Buffer.from(m[2], 'base64');
      if (res.setHeader) {
        res.setHeader('Content-Type', m[1]);
        res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=3600');
        res.setHeader('Content-Length', bytes.length);
      }
      if (res.status) res.status(200);
      return res.end(bytes);
    }

    const tema = normalizarTema(perfil.tema);
    const cores = CORES_TEMA[tema] || CORES_TEMA.barbearia;
    const iconeUrl = '/api/cliente-pwa?slug=' + encodeURIComponent(b.slug) + '&tipo=icone';
    const tipoIcone = logo.startsWith('data:image/jpeg') ? 'image/jpeg'
      : logo.startsWith('data:image/webp') ? 'image/webp' : 'image/png';
    const curto = String(b.nome || 'Agendamento').trim().slice(0, 30);
    if (res.setHeader) {
      res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
      res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=3600');
    }
    return json(res, 200, {
      name: b.nome + ' — Agendamento',
      short_name: curto,
      description: 'Agende seu horário na ' + b.nome + ', veja seus horários e a loja.',
      id: '/?b=' + b.slug,
      start_url: '/?b=' + b.slug,
      scope: '/',
      display: 'standalone',
      orientation: 'portrait',
      lang: 'pt-BR',
      dir: 'ltr',
      background_color: cores.background,
      theme_color: cores.theme,
      categories: ['lifestyle'],
      icons: logo ? [
        { src: iconeUrl, sizes: 'any', type: tipoIcone, purpose: 'any' },
        { src: iconeUrl, sizes: 'any', type: tipoIcone, purpose: 'maskable' },
      ] : [
        { src: '/assets/icons/nexagenda-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
        { src: '/assets/icons/nexagenda-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
        { src: '/assets/icons/nexagenda-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
      ],
    });
  } catch (e) { return erro(res, e); }
};
