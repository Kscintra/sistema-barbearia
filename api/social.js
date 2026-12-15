const {sb,barbearia,planoAtivo,json}=require('./_lib');
module.exports=async(req,res)=>{
 try{
  const b=await barbearia((req.body&&req.body.slug)||'bruno-prado-barbearia');
  if(!b||!planoAtivo(b))return json(res,403,{erro:'Sistema bloqueado'});
  const d=req.body||{};
  if(d.acao==='comentar'){
   const r=await sb('comentarios',{method:'POST',body:JSON.stringify({post_id:d.post_id,autor_nome:d.nome,texto:d.texto})});
   return json(res,201,{ok:true,comentario:r[0]});
  }
  const r=await sb('posts',{method:'POST',body:JSON.stringify({barbearia_id:b.id,autor_nome:d.nome,autor_tipo:d.tipo||'cliente',texto:d.texto,foto_url:d.foto_url||null})});
  return json(res,201,{ok:true,post:r[0]});
 }catch(e){return json(res,500,{erro:e.message})}
};
