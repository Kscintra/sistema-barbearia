-- Troca o usuário ADM de 'dono' para 'kauan.fscintra', mantendo a senha atual
-- (senha_hash não é tocado). Rode no Supabase SQL Editor do projeto sistema-barbearia.
-- Seguro/idempotente: não faz nada se 'kauan.fscintra' já existir em outro usuário.
update usuarios
set login = 'kauan.fscintra'
where login = 'dono'
  and papel = 'dono'
  and not exists (
    select 1 from usuarios outro
    where lower(outro.login) = 'kauan.fscintra'
  )
returning id, nome, login, papel;
