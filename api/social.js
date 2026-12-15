const { sb, barbearia, planoAtivo, auth, uuidOk, json, erro } = require('./_lib');

// Aceita foto enviada do celular (data URL JPEG/PNG/WebP comprimida no
// navegador, salva na coluna foto_url) ou link http(s) antigo.
function validarFoto(v) {
  if (!v) return null;
  const s = String(v);
  if (/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(s)) return s.length <= 500000 ? s : false;
  if (/^https?:\/\/\S+$/.test(s) && s.length <= 2000) return s;
  return false;
}

module.exports = async (req, res) => {
  try {
    if (req.method !== 'POST') return json(res, 405, { erro: 'Método não permitido' });
    const d = req.body || {};
    const b = await barbearia(d.slug);
    if (!b) return json(res, 404, { erro: 'Barbearia não encontrada' });
    if (!planoAtivo(b)) return json(res, 403, { erro: 'Sistema bloqueado por plano', bloqueado: true });

    const u = auth(req); // master/barbeiro logado posta com o próprio nome/papel
    const nome = u && u.barbearia_id === b.id ? u.nome : String(d.nome || '').trim().slice(0, 60);
    const tipo = u && u.barbearia_id === b.id ? (u.papel === 'master' ? 'master' : 'barbeiro') : 'cliente';

    if (d.acao === 'postar') {
      if (!nome) return json(res, 400, { erro: 'Informe seu nome para postar' });
      const foto = validarFoto(d.foto_url);
      if (foto === false) return json(res, 400, { erro: 'Foto inválida ou muito grande. Escolha outra foto.' });
      if (!String(d.texto || '').trim() && !foto) return json(res, 400, { erro: 'Escreva algo ou envie uma foto' });
      const base = { barbearia_id: b.id, autor_nome: nome, autor_tipo: tipo, texto: String(d.texto || '').slice(0, 1000), foto_url: foto };
      let r;
      try { r = await sb('posts', { method: 'POST', body: JSON.stringify({ ...base, autor_fingerprint: d.fingerprint || null }) }); }
      catch { r = await sb('posts', { method: 'POST', body: JSON.stringify(base) }); }
      return json(res, 201, { ok: true, post: r[0] });
    }
    if (d.acao === 'comentar') {
      if (!nome) return json(res, 400, { erro: 'Informe seu nome para comentar' });
      if (!uuidOk(d.post_id) || !String(d.texto || '').trim()) return json(res, 400, { erro: 'Escreva o comentário' });
      const r = await sb('comentarios', { method: 'POST', body: JSON.stringify({ post_id: d.post_id, autor_nome: nome, texto: String(d.texto).slice(0, 500) }) });
      return json(res, 201, { ok: true, comentario: r[0] });
    }
    if (d.acao === 'curtir') {
      if (!uuidOk(d.post_id) || !d.fingerprint) return json(res, 400, { erro: 'Post inválido' });
      const existente = await sb('post_likes?post_id=eq.' + d.post_id + '&fingerprint=eq.' + encodeURIComponent(d.fingerprint) + '&select=id');
      if (existente.length) {
        await sb('post_likes?id=eq.' + existente[0].id, { method: 'DELETE' });
        return json(res, 200, { ok: true, curtido: false });
      }
      await sb('post_likes', { method: 'POST', body: JSON.stringify({ post_id: d.post_id, fingerprint: String(d.fingerprint).slice(0, 80) }) });
      return json(res, 201, { ok: true, curtido: true });
    }
    if (d.acao === 'excluir_meu_post') {
      if (!uuidOk(d.post_id) || !d.fingerprint) return json(res, 400, { erro: 'Post inválido' });
      const p = (await sb('posts?id=eq.' + d.post_id + '&barbearia_id=eq.' + b.id + '&select=*'))[0];
      if (!p || p.autor_fingerprint !== d.fingerprint) return json(res, 403, { erro: 'Só quem postou (ou o master) pode excluir' });
      await sb('posts?id=eq.' + p.id, { method: 'DELETE' });
      return json(res, 200, { ok: true });
    }
    return json(res, 400, { erro: 'Ação inválida' });
  } catch (e) { return erro(res, e); }
};
