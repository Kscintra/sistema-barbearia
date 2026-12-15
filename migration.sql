-- Migration complementar: rode no Supabase SQL Editor DEPOIS do schema.sql
-- (curtidas da social, recuperação de senha, configurações editáveis do dono)
create table if not exists post_likes (
  id uuid primary key default gen_random_uuid(),
  post_id uuid references posts(id) on delete cascade,
  fingerprint text not null,
  criado_em timestamptz default now(),
  unique (post_id, fingerprint)
);
create table if not exists password_resets (
  id uuid primary key default gen_random_uuid(),
  usuario_id uuid references usuarios(id) on delete cascade,
  telefone text not null,
  codigo text not null,
  expira_em timestamptz not null,
  tentativas int default 0,
  usado boolean default false,
  criado_em timestamptz default now()
);
create table if not exists configuracoes (
  chave text primary key,
  valor jsonb not null,
  atualizado_em timestamptz default now()
);
alter table posts add column if not exists autor_fingerprint text;
alter table barbeiro_servicos add column if not exists ativo boolean default true;
create unique index if not exists barbeiro_horarios_unico on barbeiro_horarios (barbeiro_id, dia_semana);
create index if not exists agendamentos_barbearia_data on agendamentos (barbearia_id, data);
create index if not exists comentarios_post on comentarios (post_id);
alter table post_likes enable row level security;
alter table password_resets enable row level security;
alter table configuracoes enable row level security;
alter table barbeiro_servicos enable row level security;
alter table barbeiro_horarios enable row level security;
-- Sem policies públicas: acesso só pelo servidor (service_role na Vercel).
