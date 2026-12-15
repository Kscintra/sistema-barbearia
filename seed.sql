-- Seed inicial: rode no Supabase SQL Editor DEPOIS do schema.sql
-- Troque as senhas temporárias abaixo antes de rodar (hash sha256 gerado no banco).
insert into barbearias (nome,slug,whatsapp,plano,limite_barbeiros,status,vence_em)
values ('Bruno Prado Barbearia','bruno-prado-barbearia','5514991286052','mensal',5,'ativo',current_date+30)
on conflict (slug) do nothing;

insert into usuarios (barbearia_id,nome,login,senha_hash,telefone,papel)
select id,'Bruno Prado','bruno',encode(sha256('troque-esta-senha'::bytea),'hex'),'5514991286052','master'
from barbearias where slug='bruno-prado-barbearia'
on conflict (login) do nothing;

insert into usuarios (nome,login,senha_hash,telefone,papel)
values ('Kauan','dono',encode(sha256('troque-a-senha-do-dono'::bytea),'hex'),'5514991920991','dono')
on conflict (login) do nothing;

insert into barbeiros (barbearia_id,usuario_id,nome)
select b.id,u.id,'Bruno Prado' from barbearias b join usuarios u on u.login='bruno'
where b.slug='bruno-prado-barbearia'
and not exists (select 1 from barbeiros where usuario_id=u.id);

insert into servicos (barbearia_id,nome,preco,duracao_min)
select b.id,s.nome,s.preco,30 from barbearias b cross join (values
 ('Corte',40),('Corte + sobrancelha + bigode',50),('Corte + sobrancelha',45),
 ('Corte & barba',80),('Barba',40),('Pigmentação',25),('Platinado',200),
 ('Luzes',150),('Progressiva',60),('Pezinho e sobrancelha',20),
 ('Combo corte & barba',null),('Combo corte',null)
) as s(nome,preco)
where b.slug='bruno-prado-barbearia'
and not exists (select 1 from servicos x where x.barbearia_id=b.id and x.nome=s.nome);
