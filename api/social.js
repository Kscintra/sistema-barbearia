const { sb, barbearia, planoAtivo, auth, uuidOk, postLeve, comentariosPost, json, erro } = require('./_lib');

// Aceita foto ou vídeo curto enviados do celular (data URL comprimida no
// navegador, salva na coluna foto_url) ou link http(s) antigo.
// Limites do base64: foto ~375 KB; vídeo 2 MB (2.800.000 caracteres),
// para o upload caber na função e o feed não ficar pesado.
const FOTO_MAX_CARACTERES = 500000;
const VIDEO_MAX_CARACTERES = 2800000;
function validarMidia(v) {
  if (!v) return { valor: null };
  const s = String(v);
  if (/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(s)) {
    return s.length <= FOTO_MAX_CARACTERES ? { valor: s } : { erro: 'Foto muito grande. Escolha outra foto.' };
  }
  if (/^data:video\/(mp4|webm|quicktime|x-m4v);base64,[A-Za-z0-9+/]+={0,2}$/.test(s)) {
    return s.length <= VIDEO_MAX_CARACTERES ? { valor: s } : { erro: 'Vídeo muito grande. O limite é 30 segundos e 2 MB depois de comprimido.' };
  }
  if (/^https?:\/\/\S+$/.test(s) && s.length <= 2000) return { valor: s };
  return { erro: 'Foto/vídeo inválido ou muito grande. Vídeo: até 30 segundos e 2 MB (MP4/WebM/MOV).' };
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
      const midia = validarMidia(d.foto_url);
      if (midia.erro) return json(res, 400, { erro: midia.erro });
      if (!String(d.texto || '').trim() && !midia.valor) return json(res, 400, { erro: 'Escreva algo ou envie uma foto/vídeo' });
      const base = { barbearia_id: b.id, autor_nome: nome, autor_tipo: tipo, texto: String(d.texto || '').slice(0, 1000), foto_url: midia.valor };
      let r;
      try { r = await sb('posts', { method: 'POST', body: JSON.stringify({ ...base, autor_fingerprint: d.fingerprint || null }) }); }
      catch { r = await sb('posts', { method: 'POST', body: JSON.stringify(base) }); }
      // Post leve na resposta: não ecoa a foto/vídeo em base64 de volta.
      return json(res, 201, { ok: true, post: { ...postLeve(r[0], b.slug), comentarios_total: 0, curtidas: 0, curtido: false } });
    }
    if (d.acao === 'comentarios') { // sob demanda, paginado
      if (!uuidOk(d.post_id)) return json(res, 400, { erro: 'Post inválido' });
      const r = await comentariosPost(b.id, d.post_id, { pagina: d.pagina, limite: d.limite || 30 });
      if (!r) return json(res, 404, { erro: 'Post não encontrado nesta barbearia' });
      return json(res, 200, { ok: true, ...r });
    }
    if (d.acao === 'comentar') {
      if (!nome) return json(res, 400, { erro: 'Informe seu nome para comentar' });
      if (!uuidOk(d.post_id) || !String(d.texto || '').trim()) return json(res, 400, { erro: 'Escreva o comentário' });
      const post = (await sb('posts?id=eq.' + d.post_id + '&barbearia_id=eq.' + b.id + '&select=id'))[0];
      if (!post) return json(res, 404, { erro: 'Post não encontrado nesta barbearia' });
      const r = await sb('comentarios', { method: 'POST', body: JSON.stringify({ post_id: post.id, autor_nome: nome, texto: String(d.texto).slice(0, 500) }) });
      return json(res, 201, { ok: true, comentario: r[0] });
    }
    if (d.acao === 'curtir') {
      if (!uuidOk(d.post_id) || !d.fingerprint) return json(res, 400, { erro: 'Post inválido' });
      const postCurtir = (await sb('posts?id=eq.' + d.post_id + '&barbearia_id=eq.' + b.id + '&select=id'))[0];
      if (!postCurtir) return json(res, 404, { erro: 'Post não encontrado nesta barbearia' });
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
      const p = (await sb('posts?id=eq.' + d.post_id + '&barbearia_id=eq.' + b.id + '&select=id,autor_fingerprint'))[0];
      if (!p || p.autor_fingerprint !== d.fingerprint) return json(res, 403, { erro: 'Só quem postou (ou o master) pode excluir' });
      await sb('posts?id=eq.' + p.id, { method: 'DELETE' });
      return json(res, 200, { ok: true });
    }
    return json(res, 400, { erro: 'Ação inválida' });
  } catch (e) { return erro(res, e); }
};
