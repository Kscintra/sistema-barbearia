const {sb,auth,hash,json}=require('./_lib');
module.exports=async(req,res)=>{
 const u=auth(req); if(!u||u.papel==='dono')return json(res,401,{erro:'Login necessário'});
 try{
  const bid=u.barbearia_id;
  if(req.method==='GET'){
   const [ag,barbeiros,servicos,horarios,bs]=await Promise.all([
    sb('agendamentos?barbearia_id=eq.'+bid+'&select=*&order=data,horario'),
    sb('barbeiros?barbearia_id=eq.'+bid+'&select=*'),
    sb('servicos?barbearia_id=eq.'+bid+'&select=*&order=nome'),
    sb('barbeiro_horarios?select=*'),
    sb('barbeiro_servicos?select=*')]);
   const fat={}; let total=0;
   ag.filter(a=>a.status==='confirmado').forEach(a=>{fat[a.barbeiro_id]=(fat[a.barbeiro_id]||0)+Number(a.preco||0);total+=Number(a.preco||0)});
   return json(res,200,{agendamentos:u.papel==='master'?ag:ag,barbeiros,servicos,horarios,barbeiro_servicos:bs,faturamento_por_barbeiro:u.papel==='master'?fat:{},faturamento_total:u.papel==='master'?total:null});
  }
  const d=req.body||{};
  if(d.acao==='cancelar_agendamento'){
   await sb('agendamentos?id=eq.'+d.id+'&barbearia_id=eq.'+bid,{method:'PATCH',body:JSON.stringify({status:'cancelado'})});
   return json(res,200,{ok:true});
  }
  if(d.acao==='criar_barbeiro'){
   if(u.papel!=='master')return json(res,403,{erro:'Só o master cadastra barbeiros'});
   const b=(await sb('barbearias?id=eq.'+bid+'&select=*'))[0];
   const atuais=await sb('barbeiros?barbearia_id=eq.'+bid+'&ativo=eq.true&select=id');
   if(atuais.length>=Math.min(b.limite_barbeiros||1,5))return json(res,403,{erro:'Limite do plano atingido. Faça upgrade de faixa.'});
   const usr=(await sb('usuarios',{method:'POST',body:JSON.stringify({barbearia_id:bid,nome:d.nome,login:d.login,senha_hash:hash(d.senha),telefone:d.telefone||null,papel:'barbeiro'})}))[0];
   const barb=(await sb('barbeiros',{method:'POST',body:JSON.stringify({barbearia_id:bid,usuario_id:usr.id,nome:d.nome})}))[0];
   return json(res,201,{ok:true,barbeiro:barb});
  }
  if(d.acao==='salvar_horario'||d.acao==='salvar_servico_barbeiro'){
   // barbeiro configura só o próprio; master configura qualquer um da barbearia
   let barbeiroId=d.barbeiro_id;
   if(u.papel==='barbeiro'){const meu=(await sb('barbeiros?usuario_id=eq.'+u.id+'&select=id'))[0];barbeiroId=meu&&meu.id}
   if(!barbeiroId)return json(res,400,{erro:'Barbeiro não encontrado'});
   if(d.acao==='salvar_horario'){
    const r=await sb('barbeiro_horarios',{method:'POST',headers:{Prefer:'resolution=merge-duplicates,return=representation'},body:JSON.stringify({barbeiro_id:barbeiroId,dia_semana:d.dia_semana,inicio:d.inicio,fim:d.fim,almoco_inicio:d.almoco_inicio||null,almoco_fim:d.almoco_fim||null,folga:!!d.folga})});
    return json(res,200,{ok:true,horario:r[0]});
   }
   const r=await sb('barbeiro_servicos',{method:'POST',headers:{Prefer:'resolution=merge-duplicates,return=representation'},body:JSON.stringify({barbeiro_id:barbeiroId,servico_id:d.servico_id,preco:d.preco??null,duracao_min:d.duracao_min??null})});
   return json(res,200,{ok:true,servico:r[0]});
  }
  if(d.acao==='social_admin'){
   if(u.papel!=='master')return json(res,403,{erro:'Só o master administra a social'});
   if(d.operacao==='remover')await sb('posts?id=eq.'+d.id,{method:'DELETE'});
   else await sb('posts?id=eq.'+d.id,{method:'PATCH',body:JSON.stringify(d.operacao==='fixar'?{fixado:true}:{promovido:true})});
   return json(res,200,{ok:true});
  }
  return json(res,400,{erro:'Ação inválida'});
 }catch(e){return json(res,500,{erro:e.message})}
};
