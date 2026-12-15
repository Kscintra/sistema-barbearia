const crypto=require('crypto');
const URL_=process.env.SUPABASE_URL, KEY=process.env.SUPABASE_SERVICE_ROLE_KEY;
const PIX='+5514991920991', WHATS='5514991286052';
const FAIXAS={1:{mensal:30,anual:240},3:{mensal:70,anual:560},5:{mensal:100,anual:800}};
async function sb(path,opts={}){if(!URL_||!KEY)throw new Error('Supabase não configurado (SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY)');const r=await fetch(URL_+'/rest/v1/'+path,{...opts,headers:{apikey:KEY,Authorization:'Bearer '+KEY,'Content-Type':'application/json',Prefer:opts.prefer||'return=representation',...(opts.headers||{})}});const t=await r.text();let d;try{d=t?JSON.parse(t):null}catch{d=t}if(!r.ok)throw new Error((d&&d.message)||t||('Supabase '+r.status));return d}
const hash=p=>crypto.createHash('sha256').update(String(p)).digest('hex');
const secret=()=>process.env.SESSION_SECRET||KEY||'dev';
function token(u){const p=Buffer.from(JSON.stringify({id:u.id,papel:u.papel,barbearia_id:u.barbearia_id,exp:Date.now()+7*864e5})).toString('base64url');return p+'.'+crypto.createHmac('sha256',secret()).update(p).digest('base64url')}
function auth(req){try{const t=(req.headers.authorization||'').replace('Bearer ','');const[p,s]=t.split('.');if(crypto.createHmac('sha256',secret()).update(p).digest('base64url')!==s)return null;const u=JSON.parse(Buffer.from(p,'base64url'));return u.exp>Date.now()?u:null}catch{return null}}
function planoAtivo(b){if(!b)return false;if(b.plano==='vitalicio')return b.status==='ativo';return b.status==='ativo'&&b.vence_em&&new Date(b.vence_em+'T23:59:59')>=new Date()}
function diasRestantes(b){if(!b||b.plano==='vitalicio'||!b.vence_em)return null;return Math.ceil((new Date(b.vence_em+'T23:59:59')-new Date())/864e5)}
async function barbearia(slug='bruno-prado-barbearia'){const r=await sb('barbearias?slug=eq.'+encodeURIComponent(slug)+'&select=*');return r[0]||null}
function json(res,code,obj){res.status(code).json(obj)}
module.exports={sb,hash,token,auth,planoAtivo,diasRestantes,barbearia,json,PIX,WHATS,FAIXAS};
