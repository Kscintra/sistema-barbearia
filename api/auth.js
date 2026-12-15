const {sb,hash,token,barbearia,planoAtivo,json}=require('./_lib');
module.exports=async(req,res)=>{
 if(req.method!=='POST')return json(res,405,{erro:'Método não permitido'});
 try{
  const d=req.body||{};
  if(d.acao==='esqueci'){
   // Sem API oficial do WhatsApp: pedido genérico, dono/master redefine a senha no painel.
   return json(res,200,{ok:true,mensagem:'Se o telefone estiver cadastrado, o dono/master enviará a recuperação pelo WhatsApp.'});
  }
  if(!d.login||!d.senha)return json(res,400,{erro:'Informe usuário e senha'});
  const u=(await sb('usuarios?login=eq.'+encodeURIComponent(d.login)+'&ativo=eq.true&select=*'))[0];
  if(!u||u.senha_hash!==hash(d.senha))return json(res,401,{erro:'Usuário ou senha incorretos'});
  if(u.papel!=='dono'){
   const b=(await sb('barbearias?id=eq.'+u.barbearia_id+'&select=*'))[0];
   if(!planoAtivo(b))return json(res,403,{erro:'Plano inativo. Renove para entrar.',bloqueado:true});
  }
  return json(res,200,{token:token(u),usuario:{id:u.id,nome:u.nome,login:u.login,papel:u.papel,barbearia_id:u.barbearia_id}});
 }catch(e){return json(res,500,{erro:e.message})}
};
