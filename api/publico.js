const {sb,barbearia,planoAtivo,diasRestantes,json,PIX,WHATS,FAIXAS}=require('./_lib');
module.exports=async(req,res)=>{
 try{
  const slug=(req.query&&req.query.slug)||(req.body&&req.body.slug)||'bruno-prado-barbearia';
  const b=await barbearia(slug); if(!b)return json(res,404,{erro:'Barbearia não encontrada'});
  if(req.method==='GET'){
   const [servicos,barbeiros,posts]=await Promise.all([
    sb('servicos?barbearia_id=eq.'+b.id+'&ativo=eq.true&select=*&order=nome'),
    sb('barbeiros?barbearia_id=eq.'+b.id+'&ativo=eq.true&select=id,nome'),
    sb('posts?barbearia_id=eq.'+b.id+'&select=*&order=fixado.desc,criado_em.desc&limit=30')]);
   return json(res,200,{barbearia:{nome:b.nome,slug:b.slug,whatsapp:b.whatsapp||WHATS,plano:b.plano,limite_barbeiros:b.limite_barbeiros,vence_em:b.vence_em},ativo:planoAtivo(b),dias_restantes:diasRestantes(b),pix:PIX,faixas:FAIXAS,servicos,barbeiros,posts});
  }
  if(req.method!=='POST')return json(res,405,{erro:'Método não permitido'});
  if(!planoAtivo(b))return json(res,403,{erro:'Plano inativo. Renove para continuar.',bloqueado:true,pix:PIX,faixas:FAIXAS});
  const d=req.body||{};
  if(d.acao==='consultar'||d.acao==='cancelar'){
   if(!d.whatsapp)return json(res,400,{erro:'Informe nome e WhatsApp'});
   const rows=await sb('agendamentos?barbearia_id=eq.'+b.id+'&cliente_whatsapp=eq.'+encodeURIComponent(d.whatsapp.replace(/\D/g,''))+'&status=eq.confirmado&select=*&order=data,horario');
   if(d.acao==='consultar')return json(res,200,{agendamentos:rows});
   if(!d.id)return json(res,400,{erro:'Selecione o agendamento'});
   const up=await sb('agendamentos?id=eq.'+d.id+'&barbearia_id=eq.'+b.id,{method:'PATCH',body:JSON.stringify({status:'cancelado'})});
   return json(res,200,{ok:true,agendamento:up[0]});
  }
  // agendar: só nome + WhatsApp, nasce confirmado
  if(!d.nome||!d.whatsapp||!d.servico_id||!d.barbeiro_id||!d.data||!d.horario)return json(res,400,{erro:'Preencha serviço, barbeiro, data, horário, nome e WhatsApp'});
  const serv=(await sb('servicos?id=eq.'+d.servico_id+'&barbearia_id=eq.'+b.id+'&select=*'))[0];
  if(!serv)return json(res,400,{erro:'Serviço inválido'});
  try{
   const rows=await sb('agendamentos',{method:'POST',body:JSON.stringify({barbearia_id:b.id,barbeiro_id:d.barbeiro_id,servico_id:d.servico_id,cliente_nome:d.nome,cliente_whatsapp:String(d.whatsapp).replace(/\D/g,''),data:d.data,horario:d.horario,preco:serv.preco,status:'confirmado'})});
   const a=rows[0];
   const msg=`Agendamento confirmado na ${b.nome}!\nServiço: ${serv.nome}\nData: ${d.data} às ${d.horario}\nLocal: Neozor Mantovanelli, 701, Jaú/SP`;
   return json(res,201,{ok:true,agendamento:a,mensagem_whatsapp:msg,link_whatsapp_cliente:'https://wa.me/'+String(d.whatsapp).replace(/\D/g,'')+'?text='+encodeURIComponent(msg),link_whatsapp_barbearia:'https://wa.me/'+WHATS+'?text='+encodeURIComponent(msg+'\nCliente: '+d.nome+' ('+d.whatsapp+')')});
  }catch(e){if(/duplicate|unique/i.test(e.message))return json(res,409,{erro:'Horário já ocupado para este barbeiro'});throw e}
 }catch(e){return json(res,500,{erro:e.message})}
};
