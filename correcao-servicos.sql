-- Correção opcional no banco: preços reais + desativar duplicados.
-- A API/frontend já deduplicam mesmo sem rodar isto. Rode no SQL Editor
-- do Supabase somente se quiser limpar a tabela servicos.
-- Mantém, por nome normalizado, a linha com preço real (ou a primeira) e
-- desativa as demais; agendamentos antigos continuam apontando para elas
-- e são remapeados pela API na leitura.

create extension if not exists unaccent;

with reais(nome, preco) as (values
  ('Corte',40),('Corte + sobrancelha + bigode',50),('Corte + sobrancelha',45),
  ('Corte & barba',80),('Barba',40),('Pigmentação',25),('Platinado',200),
  ('Luzes',150),('Progressiva',60),('Pezinho e sobrancelha',20),
  ('Combo corte & barba',null),('Combo corte',null)
),
norm as (
  select s.*, r.nome as nome_real, r.preco as preco_real,
         row_number() over (
           partition by s.barbearia_id, lower(regexp_replace(unaccent(s.nome), '\s+', ' ', 'g'))
           order by (s.preco is not distinct from r.preco) desc, s.ativo desc, s.id
         ) as rn
  from servicos s
  left join reais r
    on lower(unaccent(r.nome)) = lower(unaccent(s.nome))
)
update servicos s
set nome = coalesce(n.nome_real, s.nome),
    preco = case when n.nome_real is not null then n.preco_real else s.preco end,
    ativo = (n.rn = 1 and s.ativo)
from norm n
where s.id = n.id and n.rn > 1;

with reais(nome, preco) as (values
  ('Corte',40),('Corte + sobrancelha + bigode',50),('Corte + sobrancelha',45),
  ('Corte & barba',80),('Barba',40),('Pigmentação',25),('Platinado',200),
  ('Luzes',150),('Progressiva',60),('Pezinho e sobrancelha',20),
  ('Combo corte & barba',null),('Combo corte',null)
)
update servicos s set nome = r.nome, preco = r.preco
from reais r
where lower(unaccent(s.nome)) = lower(unaccent(r.nome)) and s.ativo;

-- Vínculos com preço divergente de serviço do catálogo voltam ao real.
with reais(nome, preco) as (values
  ('Corte',40),('Corte + sobrancelha + bigode',50),('Corte + sobrancelha',45),
  ('Corte & barba',80),('Barba',40),('Pigmentação',25),('Platinado',200),
  ('Luzes',150),('Progressiva',60),('Pezinho e sobrancelha',20),
  ('Combo corte & barba',null),('Combo corte',null)
)
update barbeiro_servicos v set preco = r.preco
from servicos s join reais r on lower(unaccent(s.nome)) = lower(unaccent(r.nome))
where v.servico_id = s.id;
