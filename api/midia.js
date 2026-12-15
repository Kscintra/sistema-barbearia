const crypto = require('crypto');
const { sb, barbearia, planoAtivo, uuidOk } = require('./_lib');

// Serve a foto/vídeo de um post como binário (a mídia fica em base64 na
// coluna foto_url). Assim o feed JSON fica leve, o navegador/CDN cacheia
// cada mídia separada e o vídeo baixa sob demanda (com Range p/ avançar).
module.exports = async (req, res) => {
  try {
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.status(405).json({ erro: 'Método não permitido' }); return; }
    const q = req.query || {};
    if (!uuidOk(q.post)) { res.status(400).json({ erro: 'Post inválido' }); return; }
    const b = await barbearia(q.slug);
    if (!b) { res.status(404).json({ erro: 'Barbearia não encontrada' }); return; }
    if (!planoAtivo(b)) { res.status(403).json({ erro: 'Sistema bloqueado por plano' }); return; }
    const p = (await sb('posts?id=eq.' + q.post + '&barbearia_id=eq.' + b.id + '&select=foto_url'))[0];
    const url = p && p.foto_url;
    if (!url) { res.status(404).json({ erro: 'Sem mídia neste post' }); return; }
    if (/^https?:\/\//i.test(url)) { res.writeHead(302, { Location: url, 'Cache-Control': 'public, max-age=3600' }); res.end(); return; }
    const m = /^data:([a-z0-9.+-]+\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=]+)$/i.exec(url);
    if (!m) { res.status(404).json({ erro: 'Mídia inválida' }); return; }
    const buf = Buffer.from(m[2], 'base64');
    const etag = '"' + crypto.createHash('sha256').update(buf).digest('hex').slice(0, 32) + '"';
    const cab = {
      'Content-Type': m[1], ETag: etag, 'Accept-Ranges': 'bytes',
      'Cache-Control': 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800',
      'Content-Disposition': 'inline',
    };
    if ((req.headers || {})['if-none-match'] === etag) { res.writeHead(304, cab); res.end(); return; }
    const faixa = /^bytes=(\d*)-(\d*)$/.exec((req.headers || {}).range || '');
    if (faixa && (faixa[1] || faixa[2])) {
      let ini = faixa[1] ? Number(faixa[1]) : Math.max(0, buf.length - Number(faixa[2]));
      let fim = faixa[1] && faixa[2] ? Math.min(Number(faixa[2]), buf.length - 1) : buf.length - 1;
      if (ini > fim || ini >= buf.length) { res.writeHead(416, { 'Content-Range': 'bytes */' + buf.length }); res.end(); return; }
      const parte = buf.subarray(ini, fim + 1);
      res.writeHead(206, { ...cab, 'Content-Range': `bytes ${ini}-${fim}/${buf.length}`, 'Content-Length': parte.length });
      res.end(req.method === 'HEAD' ? undefined : parte); return;
    }
    res.writeHead(200, { ...cab, 'Content-Length': buf.length });
    res.end(req.method === 'HEAD' ? undefined : buf);
  } catch (e) { res.status(500).json({ erro: e.message || 'Erro interno' }); }
};
