const {sb,auth,hash,json,FAIXAS,PIX}=require('./_lib');
const crypto=require('crypto');
module.exports=async(req,res)=>{
 const u=auth(req); if(!u||u.papel!=='dono')return json(res,401,{erro:'Acesso restrito ao dono'});
 try{
  if(req.method==='GET'){
   const [barbearias,usuarios,pagamentos,codigos]=await Promise.all([
    sb('barbearias?select=*&order=criado_em'),sb('usuarios?select=id,nome,login,telefone,papel,ativo,barbearia_id'),
    sb('pagamentos?select=*&order=pago_em.desc'),sb('codigos_vitalicios?select=*&order=criado_em.desc')]);
   const mes=new Date().toISOString().slice(0,7), ano=mes.slice(0,4);
   const soma=f=>pagamentos.filter(f).reduce((s,p)=>s+Number(p.valor||0),0);
   return json(res,200,{barbearias,usuarios,pagamentos,codigos,faixas:FAIXAS,pix:PIX,
    faturamento:{mes:soma(p=>String(p.pago_em).startsWith(mes)),ano:soma(p=>String(p.pago_em).startsWith(ano)),total:soma(()=>true)},
    ativos:barbearias.filter(b=>b.status==='ativo').length,bloqueados:barbearias.filter(b=>b.status!=='ativo').length});
  }
  const d=req.body||{};
  if(d.acao==='renovar'){
   const b=(await sb('barbearias?id=eq.'+d.barbearia_id+'&select=*'))[0]; if(!b)return json(res,404,{erro:'Não encontrada'});
   const limite=[1,3,5].includes(d.limite_barbeiros)?d.limite_barbeiros:(b.limite_barbeiros||1);
   const valor=FAIXAS[limite][d.plano==='anual'?'anual':'mensal'];
   const base=b.vence_em&&new Date(b.vence_em)>new Date()?new Date(b.vence_em):new Date();
   base.setDate(base.getDate()+(d.plano==='anual'?365:30));
   await sb('barbearias?id=eq.'+b.id,{method:'PATCH',body:JSON.stringify({status:'ativo',plano:d.plano==='anual'?'anual':'mensal',limite_barbeiros:limite,vence_em:base.toISOString().slice(0,10)})});
   await sb('pagamentos',{method:'POST',body:JSON.stringify({barbearia_id:b.id,valor,plano:d.plano})});
   return json(res,200,{ok:true,valor,vence_em:base.toISOString().slice(0,10)});
  }
  if(d.acao==='cancelar'){ // só bloqueia, não apaga dados
   await sb('barbearias?id=eq.'+d.barbearia_id,{method:'PATCH',body:JSON.stringify({status:'cancelado'})});
   return json(res,200,{ok:true});
  }
  if(d.acao==='gerar_codigo'){
   const codigo='VIT-'+crypto.randomBytes(4).toString('hex').toUpperCase();
   const r=await sb('codigos_vitalicios',{method:'POST',body:JSON.stringify({codigo})});
   return json(res,201,{ok:true,codigo:r[0].codigo});
  }
  if(d.acao==='revogar_codigo'){
   await sb('codigos_vitalicios?id=eq.'+d.id,{method:'PATCH',body:JSON.stringify({revogado:true})});
   return json(res,200,{ok:true});
  }
  if(d.acao==='aplicar_codigo'){
   const c=(await sb('codigos_vitalicios?codigo=eq.'+encodeURIComponent(d.codigo)+'&revogado=eq.false&select=*'))[0];
   if(!c||c.usado_por)return json(res,400,{erro:'Código inválido ou já usado'});
   await sb('barbearias?id=eq.'+d.barbearia_id,{method:'PATCH',body:JSON.stringify({status:'ativo',plano:'vitalicio',vence_em:null})});
   await sb('codigos_vitalicios?id=eq.'+c.id,{method:'PATCH',body:JSON.stringify({usado_por:d.barbearia_id,usado_em:new Date().toISOString()})});
   return json(res,200,{ok:true});
  }
  if(d.acao==='redefinir_senha'){
   await sb('usuarios?id=eq.'+d.usuario_id,{method:'PATCH',body:JSON.stringify({senha_hash:hash(d.nova_senha)})});
   return json(res,200,{ok:true});
  }
  if(d.acao==='criar_barbearia'){
   const b=(await sb('barbearias',{method:'POST',body:JSON.stringify({nome:d.nome,slug:d.slug,whatsapp:d.whatsapp,limite_barbeiros:d.limite_barbeiros||1,status:'bloqueado'})}))[0];
   const usr=(await sb('usuarios',{method:'POST',body:JSON.stringify({barbearia_id:b.id,nome:d.master_nome,login:d.master_login,senha_hash:hash(d.master_senha),telefone:d.master_telefone||null,papel:'master'})}))[0];
   await sb('barbeiros',{method:'POST',body:JSON.stringify({barbearia_id:b.id,usuario_id:usr.id,nome:d.master_nome})});
   return json(res,201,{ok:true,barbearia:b});
  }
  return json(res,400,{erro:'Ação inválida'});
 }catch(e){return json(res,500,{erro:e.message})}
};
