-- ============================================================================
-- BUNDLE ÚNICO PARA O SQL EDITOR DO SUPABASE (PÚBLICO / SEM GABARITOS)
-- Projeto: Operação Nave Skeld (Among Us Educacional)
-- Execute este arquivo ANTES de colar supabase/seed_private/bundle_private.sql.
-- ============================================================================

-- >>> SEÇÃO 1/10: 0001_schema_and_rls.sql <<<
-- Etapa 3 · Passo 3.1: Schema Relacional, Segredos, Gabaritos Server-Side e RLS
-- Projeto: Operação Nave Skeld (Among Us Educacional)
-- Regra de segurança: zero mutação direta via PostgREST; apenas chave pública anon no cliente;
-- papéis secretos, gabaritos e auditoria de sabotagem ficam estritamente fora do alcance dos clientes.

-- Utiliza gen_random_uuid() nativo do PostgreSQL 13+ (pg_catalog, sem dependência de extensão externa)

-- =============================================================================
-- 1. ENUMS ALINHADOS A src/types/game.ts
-- =============================================================================
do $$ begin
  create type public.mission_module_t as enum ('aula1', 'aula2', 'aula3', 'turbo', 'completa');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.sector_id_t as enum (
    'cafeteria', 'armazem', 'motores', 'navegacao', 'eletrica',
    'reator', 'hangares', 'comunicacoes', 'medbay'
  );
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.player_role_t as enum ('crewmate', 'impostor');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.player_status_t as enum ('alive', 'ghost', 'ejected');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.match_phase_t as enum (
    'lobby', 'role_reveal', 'playing',
    'meeting_discussion', 'meeting_voting', 'ejection', 'ended'
  );
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.sabotage_id_t as enum ('sabotage_cafeteria', 'sabotage_eletrica');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.error_category_t as enum ('montagem', 'multiplicacao', 'divisao', 'conceito');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.chat_channel_t as enum ('meeting_alive', 'ghost');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.connection_status_t as enum ('online', 'reconnecting', 'offline');
exception when duplicate_object then null; end $$;

-- =============================================================================
-- 2. TABELAS (18 TABELAS PUBLIC.*)
-- =============================================================================

-- 2.1 Keep-alive mínimo para evitar pausa de 7 dias no Supabase Free
create table if not exists public.healthcheck (
  id int primary key,
  updated_at timestamptz not null default now()
);

-- 2.2 Topologia oficial do grafo discreto de 9 setores / 14 corredores (sem movimento contínuo)
create table if not exists public.sector_edges (
  from_sector public.sector_id_t not null,
  to_sector public.sector_id_t not null,
  primary key (from_sector, to_sector)
);

-- 2.3 Hub docente (agrega até 4 salas simultâneas para o Telão do professor)
create table if not exists public.hubs (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references auth.users(id) on delete cascade,
  title text not null default 'Turma Nave Skeld',
  created_at timestamptz not null default now()
);

-- 2.4 Salas das equipes (máximo 4 ativas por hub; 4–15 jogadores, ideal 7–12)
create table if not exists public.rooms (
  id uuid primary key default gen_random_uuid(),
  hub_id uuid not null references public.hubs(id) on delete cascade,
  teacher_id uuid not null references auth.users(id) on delete cascade,
  code text not null unique check (code ~ '^SKD-[A-Z0-9]{4}$'),
  label text not null check (char_length(trim(label)) between 2 and 48),
  phase public.match_phase_t not null default 'lobby',
  config jsonb not null default '{
    "missionModule": "completa",
    "impostorCount": 1,
    "killCooldownSeconds": 35,
    "sabotageCooldownSeconds": 60,
    "discussionSeconds": 45,
    "votingSeconds": 30,
    "chatEnabledInMeetings": true,
    "revealRoleOnEject": true,
    "sabotageCanWin": true
  }'::jsonb,
  assigned_task_ids text[] not null default array[
    'cafeteria_combustivel','cafeteria_falsa_proporcao','armazem_calibracao',
    'motores_abastecer','navegacao_asteroides','eletrica_aquecimento',
    'eletrica_nivel1','reator_nivel2','hangares_nivel3',
    'comunicacoes_sombras','medbay_scan'
  ],
  completed_task_blocks int not null default 0,
  total_task_blocks int not null default 7,
  winner public.player_role_t,
  victory_reason text,
  started_at timestamptz,
  immunity_ends_at timestamptz,
  updated_at timestamptz not null default now()
);

-- 2.5 Estado público dos jogadores (NUNCA inclui role, completedTaskIds nem fakeTaskIds)
create table if not exists public.match_players (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(trim(name)) between 2 and 22),
  suit_color_id text not null,
  sector_id public.sector_id_t not null default 'cafeteria',
  status public.player_status_t not null default 'alive',
  connection_status public.connection_status_t not null default 'online',
  has_reported_body boolean not null default false,
  has_voted_current_meeting boolean not null default false,
  emergency_calls_used int not null default 0,
  joined_at timestamptz not null default now(),
  unique (room_id, user_id),
  unique (room_id, suit_color_id)
);

-- 2.6 Segredos estritos do jogador (SOMENTE SERVIDOR / RPCs SECURITY DEFINER)
create table if not exists public.player_secrets (
  player_id uuid primary key references public.match_players(id) on delete cascade,
  room_id uuid not null references public.rooms(id) on delete cascade,
  role public.player_role_t not null,
  completed_task_ids text[] not null default '{}',
  fake_task_ids text[] not null default '{}',
  last_kill_at timestamptz,
  last_sabotage_at timestamptz,
  last_chat_at timestamptz,
  last_move_at timestamptz
);

-- 2.7 Gabaritos matemáticos das tarefas (SOMENTE SERVIDOR; nunca vão no bundle)
create table if not exists public.task_answer_keys (
  task_id text primary key,
  sector_id public.sector_id_t not null,
  kind text not null,
  answer_spec jsonb not null
);

-- 2.8 Gabaritos das sabotagens pedagógicas (SOMENTE SERVIDOR)
create table if not exists public.sabotage_answer_keys (
  sabotage_id public.sabotage_id_t primary key,
  sector_id public.sector_id_t not null,
  answer_spec jsonb not null
);

-- 2.9 Progresso passo a passo por tarefa (impede pular etapas do Painel 2x2 via console)
create table if not exists public.player_task_progress (
  room_id uuid not null references public.rooms(id) on delete cascade,
  player_id uuid not null references public.match_players(id) on delete cascade,
  task_id text not null references public.task_answer_keys(task_id) on delete cascade,
  current_stage text not null default 'start',
  step_state jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (room_id, player_id, task_id)
);

-- 2.10 Tarefas realmente creditadas na Barra de Tasks (SOMENTE SERVIDOR)
create table if not exists public.credited_player_tasks (
  room_id uuid not null references public.rooms(id) on delete cascade,
  player_id uuid not null references public.match_players(id) on delete cascade,
  task_id text not null,
  credited_at timestamptz not null default now(),
  primary key (room_id, player_id, task_id)
);

-- 2.11 Logs pedagógicos (as_impostor_disguise ocultado em view até phase = 'ended')
create table if not exists public.task_attempt_logs (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms(id) on delete cascade,
  player_id uuid not null references public.match_players(id) on delete cascade,
  task_id text not null,
  task_title text not null,
  math_topic text not null,
  is_correct boolean not null,
  error_category public.error_category_t,
  short_circuit_detected boolean not null default false,
  as_impostor_disguise boolean not null default false,
  created_at timestamptz not null default now()
);

-- 2.12 Corpos públicos (SEM killer_id!)
create table if not exists public.bodies (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms(id) on delete cascade,
  victim_id uuid not null references public.match_players(id) on delete cascade,
  victim_name text not null,
  victim_suit_color_id text not null,
  sector_id public.sector_id_t not null,
  reported boolean not null default false,
  created_at timestamptz not null default now()
);

-- 2.13 Sabotagens públicas (SEM triggered_by_player_id para nunca vazar autor!)
create table if not exists public.sabotages (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms(id) on delete cascade,
  sabotage_id public.sabotage_id_t not null,
  sector_id public.sector_id_t not null,
  title text not null,
  expires_at timestamptz not null,
  resolved boolean not null default false,
  created_at timestamptz not null default now()
);

-- 2.14 Auditoria privada de quem acionou sabotagem (SOMENTE SERVIDOR)
create table if not exists public.sabotage_audit (
  sabotage_row_id uuid primary key references public.sabotages(id) on delete cascade,
  room_id uuid not null references public.rooms(id) on delete cascade,
  triggered_by_player_id uuid not null references public.match_players(id) on delete cascade,
  created_at timestamptz not null default now()
);

-- 2.15 Reuniões de emergência / reportes
create table if not exists public.meetings (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms(id) on delete cascade,
  reason text not null check (reason in ('body_report', 'emergency_button')),
  called_by_player_id uuid not null references public.match_players(id) on delete cascade,
  called_by_name text not null,
  victim_name text,
  sector_id public.sector_id_t not null,
  started_at timestamptz not null default now(),
  discussion_ends_at timestamptz not null,
  voting_ends_at timestamptz not null,
  ejection_result jsonb,
  closed boolean not null default false
);

-- 2.16 Votos secretos durante meeting_voting (revelados após phase in ('ejection', 'ended'))
create table if not exists public.meeting_votes (
  meeting_id uuid not null references public.meetings(id) on delete cascade,
  room_id uuid not null references public.rooms(id) on delete cascade,
  voter_id uuid not null references public.match_players(id) on delete cascade,
  target_player_id uuid references public.match_players(id) on delete cascade,
  is_skip boolean not null default false,
  cast_at timestamptz not null default now(),
  primary key (meeting_id, voter_id),
  check ((is_skip and target_player_id is null) or (not is_skip and target_player_id is not null))
);

-- 2.17 Chat da reunião com isolamento de canal vivos vs. fantasmas
create table if not exists public.meeting_messages (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms(id) on delete cascade,
  meeting_id uuid references public.meetings(id) on delete cascade,
  sender_id uuid not null references public.match_players(id) on delete cascade,
  sender_name text not null,
  suit_color_id text not null,
  channel public.chat_channel_t not null default 'meeting_alive',
  body text not null check (char_length(trim(body)) between 1 and 180),
  created_at timestamptz not null default now()
);

-- 2.18 Chaves de idempotência contra cliques duplicados em Wi-Fi instável (SOMENTE SERVIDOR)
create table if not exists public.idempotency_keys (
  key text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  action text not null,
  response jsonb not null,
  created_at timestamptz not null default now()
);

-- 2.19 Allowlist privada do professor (SOMENTE SERVIDOR / SQL Editor; nenhum SELECT para anon/authenticated)
create table if not exists public.teacher_allowlist (
  email text primary key check (email = lower(trim(email)) and position('@' in email) > 1),
  user_id uuid unique references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

-- Índices úteis para consultas em RLS e snapshots
create index if not exists idx_rooms_hub on public.rooms(hub_id);
create index if not exists idx_match_players_room_user on public.match_players(room_id, user_id);
create index if not exists idx_bodies_room_reported on public.bodies(room_id, reported);
create index if not exists idx_sabotages_room_resolved on public.sabotages(room_id, resolved);
create index if not exists idx_meetings_room_closed on public.meetings(room_id, closed);
create index if not exists idx_attempt_logs_room_player on public.task_attempt_logs(room_id, player_id);

-- =============================================================================
-- 3. BLOQUEIO GLOBAL DE ESCRITA DIRETA E ISOLAMENTO DE TABELAS SERVIDOR
-- =============================================================================
revoke insert, update, delete on
  public.healthcheck,
  public.sector_edges,
  public.hubs,
  public.rooms,
  public.match_players,
  public.player_secrets,
  public.task_answer_keys,
  public.sabotage_answer_keys,
  public.player_task_progress,
  public.credited_player_tasks,
  public.task_attempt_logs,
  public.bodies,
  public.sabotages,
  public.sabotage_audit,
  public.meetings,
  public.meeting_votes,
  public.meeting_messages,
  public.idempotency_keys,
  public.teacher_allowlist
from anon, authenticated;

-- Permissões explícitas de leitura apenas nas tabelas públicas/protegidas por RLS
grant select on public.healthcheck to anon, authenticated;
grant select on
  public.sector_edges,
  public.hubs,
  public.rooms,
  public.match_players,
  public.bodies,
  public.sabotages,
  public.meetings,
  public.meeting_votes,
  public.meeting_messages
to authenticated;

-- Tabelas estritamente invisíveis para clientes (nem SELECT é permitido)
revoke select on
  public.player_secrets,
  public.task_answer_keys,
  public.sabotage_answer_keys,
  public.player_task_progress,
  public.credited_player_tasks,
  public.task_attempt_logs,
  public.sabotage_audit,
  public.idempotency_keys,
  public.teacher_allowlist
from anon, authenticated;

-- Identifica SOMENTE o professor autorizado na teacher_allowlist privada (não basta conta não-anônima)
create or replace function public.is_authenticated_teacher()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select
    auth.uid() is not null
    and coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false
    and exists (
      select 1
      from public.teacher_allowlist ta
      where ta.user_id = auth.uid()
         or ta.email = lower(trim(coalesce(
           nullif(auth.jwt() ->> 'email', ''),
           (select u.email from auth.users u where u.id = auth.uid()),
           ''
         )))
    );
$$;

revoke all on function public.is_authenticated_teacher() from public;
grant execute on function public.is_authenticated_teacher() to authenticated;

-- View segura para relatórios pedagógicos sem expor as_impostor_disguise antes de 'ended'
create or replace view public.task_attempt_logs_safe as
select
  l.id,
  l.room_id,
  l.player_id,
  l.task_id,
  l.task_title,
  l.math_topic,
  l.is_correct,
  l.error_category,
  l.short_circuit_detected,
  case
    when r.phase = 'ended' then l.as_impostor_disguise
    else null
  end as as_impostor_disguise,
  l.created_at
from public.task_attempt_logs l
join public.rooms r on r.id = l.room_id
where
  (r.teacher_id = auth.uid() and public.is_authenticated_teacher())
  or exists (
    select 1 from public.match_players mp
    where mp.id = l.player_id and mp.user_id = auth.uid()
  );

grant select on public.task_attempt_logs_safe to authenticated;

-- =============================================================================
-- 4. ROW LEVEL SECURITY (RLS) NAS 19 TABELAS PUBLIC.*
-- =============================================================================
alter table public.healthcheck enable row level security;
alter table public.sector_edges enable row level security;
alter table public.hubs enable row level security;
alter table public.rooms enable row level security;
alter table public.match_players enable row level security;
alter table public.player_secrets enable row level security;
alter table public.task_answer_keys enable row level security;
alter table public.sabotage_answer_keys enable row level security;
alter table public.player_task_progress enable row level security;
alter table public.credited_player_tasks enable row level security;
alter table public.task_attempt_logs enable row level security;
alter table public.bodies enable row level security;
alter table public.sabotages enable row level security;
alter table public.sabotage_audit enable row level security;
alter table public.meetings enable row level security;
alter table public.meeting_votes enable row level security;
alter table public.meeting_messages enable row level security;
alter table public.idempotency_keys enable row level security;
alter table public.teacher_allowlist enable row level security;

-- Funções helper SECURITY DEFINER (evitam recursão de RLS e validam pertença)
create or replace function public.is_hub_teacher(p_hub_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select
    public.is_authenticated_teacher()
    and exists (
      select 1 from public.hubs h
      where h.id = p_hub_id and h.teacher_id = auth.uid()
    );
$$;

create or replace function public.is_room_member(p_room_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select (
    public.is_authenticated_teacher()
    and exists (
      select 1 from public.rooms r
      where r.id = p_room_id and r.teacher_id = auth.uid()
    )
  )
  or exists (
    select 1 from public.match_players mp
    where mp.room_id = p_room_id and mp.user_id = auth.uid()
  );
$$;

create or replace function public.is_room_ghost(p_room_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.match_players mp
    where mp.room_id = p_room_id
      and mp.user_id = auth.uid()
      and mp.status in ('ghost', 'ejected')
  );
$$;

revoke all on function public.is_hub_teacher(uuid) from public;
revoke all on function public.is_room_member(uuid) from public;
revoke all on function public.is_room_ghost(uuid) from public;
grant execute on function public.is_hub_teacher(uuid) to authenticated;
grant execute on function public.is_room_member(uuid) to authenticated;
grant execute on function public.is_room_ghost(uuid) to authenticated;

-- Políticas de leitura pública mínima
drop policy if exists healthcheck_select_all on public.healthcheck;
create policy healthcheck_select_all on public.healthcheck
  for select to anon, authenticated
  using (id = 1);

drop policy if exists sector_edges_select_auth on public.sector_edges;
create policy sector_edges_select_auth on public.sector_edges
  for select to authenticated
  using (true);

-- Hubs: somente o professor autorizado dono (na allowlist e não anônimo)
drop policy if exists hubs_select_teacher on public.hubs;
create policy hubs_select_teacher on public.hubs
  for select to authenticated
  using (teacher_id = auth.uid() and public.is_authenticated_teacher());

-- Rooms: apenas membros da sala ou professor dono
drop policy if exists rooms_select_member on public.rooms;
create policy rooms_select_member on public.rooms
  for select to authenticated
  using (public.is_room_member(id));

-- Jogadores públicos: apenas membros da sala
drop policy if exists match_players_select_member on public.match_players;
create policy match_players_select_member on public.match_players
  for select to authenticated
  using (public.is_room_member(room_id));

-- Corpos, sabotagens e reuniões: apenas membros da sala
drop policy if exists bodies_select_member on public.bodies;
create policy bodies_select_member on public.bodies
  for select to authenticated
  using (public.is_room_member(room_id));

drop policy if exists sabotages_select_member on public.sabotages;
create policy sabotages_select_member on public.sabotages
  for select to authenticated
  using (public.is_room_member(room_id));

drop policy if exists meetings_select_member on public.meetings;
create policy meetings_select_member on public.meetings
  for select to authenticated
  using (public.is_room_member(room_id));

-- Votos: próprios votos sempre visíveis ao votante; votos gerais somente após encerrar votação
drop policy if exists meeting_votes_select_safe on public.meeting_votes;
create policy meeting_votes_select_safe on public.meeting_votes
  for select to authenticated
  using (
    public.is_room_member(room_id)
    and (
      exists (
        select 1 from public.match_players mp
        where mp.id = meeting_votes.voter_id and mp.user_id = auth.uid()
      )
      or exists (
        select 1 from public.rooms r
        where r.id = meeting_votes.room_id and r.phase in ('ejection', 'ended')
      )
    )
  );

-- Mensagens: canal 'meeting_alive' para membros da sala; canal 'ghost' estritamente isolado para fantasmas/ejetados
drop policy if exists meeting_messages_select_isolated on public.meeting_messages;
create policy meeting_messages_select_isolated on public.meeting_messages
  for select to authenticated
  using (
    (channel = 'meeting_alive' and public.is_room_member(room_id))
    or (channel = 'ghost' and public.is_room_ghost(room_id))
  );

-- =============================================================================
-- 5. REALTIME PRIVADO (RLS EM realtime.messages) E PUBLICAÇÃO SELETIVA
-- =============================================================================
-- Nota: RLS já vem habilitado em realtime.messages no Supabase; nunca executar ALTER TABLE nela.

do $$ begin
  if to_regclass('realtime.messages') is not null then
    drop policy if exists rt_room_select_member on realtime.messages;
    create policy rt_room_select_member on realtime.messages
      for select to authenticated
      using (
        (
          realtime.topic() ~ '^room:[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}(:sector:(cafeteria|armazem|motores|navegacao|eletrica|reator|hangares|comunicacoes|medbay))?$'
          and public.is_room_member((split_part(realtime.topic(), ':', 2))::uuid)
        )
        or (
          realtime.topic() ~ '^telao:[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
          and public.is_hub_teacher((split_part(realtime.topic(), ':', 2))::uuid)
        )
      );

    drop policy if exists rt_room_insert_member on realtime.messages;
    create policy rt_room_insert_member on realtime.messages
      for insert to authenticated
      with check (
        (
          realtime.topic() ~ '^room:[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}(:sector:(cafeteria|armazem|motores|navegacao|eletrica|reator|hangares|comunicacoes|medbay))?$'
          and public.is_room_member((split_part(realtime.topic(), ':', 2))::uuid)
        )
        or (
          realtime.topic() ~ '^telao:[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
          and public.is_hub_teacher((split_part(realtime.topic(), ':', 2))::uuid)
        )
      );
  end if;
end $$;

-- Publicação Realtime estritamente seletiva (nunca inclui segredos, gabaritos ou auditoria)
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table
      public.rooms,
      public.bodies,
      public.sabotages,
      public.meetings;
  end if;
exception when duplicate_object then null; end $$;

-- >>> SEÇÃO 2/10: 0002_seed_skeld_catalog.sql <<<
-- Etapa 3 · Passo 3.1 (Público / Sem Gabaritos): Seed Estrutural da Nave Skeld
--
-- IMPORTANTE (Segurança Pedagógica):
-- Este arquivo público NÃO contém respostas nem gabaritos das tarefas matemáticas.
-- Os gabaritos reais ficam no arquivo privado ignorado pelo Git:
--   supabase/seed_private/0002_private_answer_keys.sql
-- Execute o seed privado manualmente no SQL Editor do Supabase após rodar as migrações públicas.

-- 1. Keep-alive inicial
insert into public.healthcheck (id, updated_at)
values (1, now())
on conflict (id) do update set updated_at = excluded.updated_at;

-- 2. Grafo discreto de 9 setores e 14 corredores bidirecionais (= 28 arestas)
insert into public.sector_edges (from_sector, to_sector) values
  ('reator', 'motores'), ('motores', 'reator'),
  ('reator', 'eletrica'), ('eletrica', 'reator'),
  ('motores', 'medbay'), ('medbay', 'motores'),
  ('motores', 'cafeteria'), ('cafeteria', 'motores'),
  ('medbay', 'cafeteria'), ('cafeteria', 'medbay'),
  ('medbay', 'eletrica'), ('eletrica', 'medbay'),
  ('eletrica', 'armazem'), ('armazem', 'eletrica'),
  ('cafeteria', 'armazem'), ('armazem', 'cafeteria'),
  ('cafeteria', 'hangares'), ('hangares', 'cafeteria'),
  ('cafeteria', 'navegacao'), ('navegacao', 'cafeteria'),
  ('armazem', 'comunicacoes'), ('comunicacoes', 'armazem'),
  ('hangares', 'navegacao'), ('navegacao', 'hangares'),
  ('hangares', 'comunicacoes'), ('comunicacoes', 'hangares'),
  ('navegacao', 'comunicacoes'), ('comunicacoes', 'navegacao')
on conflict (from_sector, to_sector) do nothing;

-- 3. Template com placeholders (NÃO contém gabaritos reais; apenas referência de formato)
-- Para popular os gabaritos no seu projeto Supabase, execute supabase/seed_private/0002_private_answer_keys.sql.
/*
insert into public.task_answer_keys (task_id, sector_id, kind, answer_spec) values
  ('cafeteria_combustivel', 'cafeteria', 'fuel_ratio', '{"expectedWaterA": <NUM>, "expectedWaterB": <NUM>}'::jsonb),
  ('cafeteria_falsa_proporcao', 'cafeteria', 'false_proportion_triage', '{"correctVerdict": "<VERDICT>", "correctJustificationId": "<ID>"}'::jsonb),
  ('armazem_calibracao', 'armazem', 'warehouse_two_stage', '{"expectedFactor": <NUM>, "expectedBottomRight": <NUM>, "rowA": [<A>, <B>], "rowB": [<C>, "x"], "crossProduct": <PROD>, "divisor": <DIV>, "expectedX": <X>}'::jsonb),
  ('motores_abastecer', 'motores', 'panel_2x2', '{"rowA": [<A>, <B>], "rowB": [<C>, "x"], "crossProduct": <PROD>, "divisor": <DIV>, "expectedX": <X>}'::jsonb),
  ('navegacao_asteroides', 'navegacao', 'panel_2x2', '{"rowA": [<A>, <B>], "rowB": [<C>, "x"], "crossProduct": <PROD>, "divisor": <DIV>, "expectedX": <X>}'::jsonb),
  ('eletrica_aquecimento', 'eletrica', 'tales_panel_2x2', '{"rowA": [<A>, <B>], "rowB": [<C>, "x"], "crossProduct": <PROD>, "divisor": <DIV>, "expectedX": <X>, "isTalesParallelFloors": true}'::jsonb),
  ('eletrica_nivel1', 'eletrica', 'tales_panel_2x2', '{"rowA": [<A>, <B>], "rowB": [<C>, "x"], "crossProduct": <PROD>, "divisor": <DIV>, "expectedX": <X>, "isTalesParallelFloors": true}'::jsonb),
  ('reator_nivel2', 'reator', 'tales_panel_2x2', '{"rowA": ["x", <B>], "rowB": [<C>, <D>], "crossProduct": <PROD>, "divisor": <DIV>, "expectedX": <X>, "isTalesParallelFloors": true}'::jsonb),
  ('hangares_nivel3', 'hangares', 'tales_panel_2x2', '{"rowA": [<A>, <B>], "rowB": [<C>, "x"], "crossProduct": <PROD>, "divisor": <DIV>, "expectedX": <X>, "isTalesParallelFloors": true}'::jsonb),
  ('comunicacoes_sombras', 'comunicacoes', 'shadows_panel_2x2', '{"rowA": [<A>, <B>], "rowB": ["x", <D>], "crossProduct": <PROD>, "divisor": <DIV>, "expectedX": <X>}'::jsonb),
  ('medbay_scan', 'medbay', 'medbay_scan', '{"scans": [...]}'::jsonb);
*/

-- >>> SEÇÃO 3/10: 0003_auth_and_snapshot_rpc.sql <<<
-- Etapa 3 · Passo 3.2: Helpers de Autenticação Docente e RPCs de Snapshot / Descoberta Segura

-- Verifica se o usuário autenticado é SOMENTE o professor autorizado na teacher_allowlist privada
create or replace function public.is_authenticated_teacher()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select
    auth.uid() is not null
    and coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false
    and exists (
      select 1
      from public.teacher_allowlist ta
      where ta.user_id = auth.uid()
         or ta.email = lower(trim(coalesce(
           nullif(auth.jwt() ->> 'email', ''),
           (select u.email from auth.users u where u.id = auth.uid()),
           ''
         )))
    );
$$;

-- Descoberta segura por código exato (aluno anônimo não consegue listar salas de outras equipes)
create or replace function public.find_room_public_by_code(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_code text := upper(trim(coalesce(p_code, '')));
  v_room record;
  v_count int;
begin
  if auth.uid() is null then
    raise exception 'Sessão autenticada obrigatória.';
  end if;

  select id, code, label, phase
  into v_room
  from public.rooms
  where upper(code) = v_code;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'Nenhuma sala encontrada com este código.');
  end if;

  select count(*)::int into v_count
  from public.match_players
  where room_id = v_room.id;

  return jsonb_build_object(
    'ok', true,
    'room', jsonb_build_object(
      'roomId', v_room.id,
      'code', v_room.code,
      'label', v_room.label,
      'phase', v_room.phase,
      'playerCount', v_count
    )
  );
end;
$$;

-- Snapshot completo e sanitizado da sala para hidratação inicial e reconexão
create or replace function public.fetch_room_snapshot(p_room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_room public.rooms%rowtype;
  v_me public.match_players%rowtype;
  v_my_secret public.player_secrets%rowtype;
  v_is_teacher boolean := false;
  v_players jsonb;
  v_bodies jsonb;
  v_sabotage jsonb;
  v_meeting jsonb;
  v_my_logs jsonb;
  v_events jsonb := '[]'::jsonb;
  v_fellow_impostors jsonb := '[]'::jsonb;
  v_revealed_roles jsonb := null;
  v_my_vote text := null;
begin
  if v_uid is null then
    raise exception 'Sessão autenticada obrigatória.';
  end if;

  select * into v_room from public.rooms where id = p_room_id;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'Sala não encontrada.');
  end if;

  v_is_teacher := (v_room.teacher_id = v_uid) and public.is_authenticated_teacher();

  select * into v_me
  from public.match_players
  where room_id = p_room_id and user_id = v_uid;

  if not v_is_teacher and v_me.id is null then
    return jsonb_build_object('ok', false, 'error', 'Você não faz parte desta equipe.');
  end if;

  if v_me.id is not null then
    select * into v_my_secret
    from public.player_secrets
    where player_id = v_me.id and room_id = p_room_id;

    if v_my_secret.role = 'impostor' then
      select coalesce(jsonb_agg(mp.id order by mp.joined_at), '[]'::jsonb)
      into v_fellow_impostors
      from public.player_secrets ps
      join public.match_players mp on mp.id = ps.player_id
      where ps.room_id = p_room_id
        and ps.role = 'impostor'
        and ps.player_id <> v_me.id;
    end if;
  end if;

  -- Lista pública dos jogadores (sem role e sem listas de tarefas de terceiros)
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', mp.id,
        'name', mp.name,
        'suitColorId', mp.suit_color_id,
        'sectorId', mp.sector_id,
        'status', mp.status,
        'connectionStatus', mp.connection_status,
        'hasReportedBody', mp.has_reported_body,
        'hasVotedCurrentMeeting', mp.has_voted_current_meeting,
        'emergencyCallsUsed', mp.emergency_calls_used,
        'completedTaskIds', case when mp.id = v_me.id then to_jsonb(coalesce(v_my_secret.completed_task_ids, '{}'::text[])) else '[]'::jsonb end,
        'fakeTaskIds', case when mp.id = v_me.id then to_jsonb(coalesce(v_my_secret.fake_task_ids, '{}'::text[])) else '[]'::jsonb end
      )
      order by mp.joined_at asc
    ),
    '[]'::jsonb
  )
  into v_players
  from public.match_players mp
  where mp.room_id = p_room_id;

  -- Corpos ativos (sem killer_id)
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', b.id,
        'victimId', b.victim_id,
        'victimName', b.victim_name,
        'victimSuitColorId', b.victim_suit_color_id,
        'sectorId', b.sector_id,
        'createdAt', (extract(epoch from b.created_at) * 1000)::bigint
      )
      order by b.created_at asc
    ),
    '[]'::jsonb
  )
  into v_bodies
  from public.bodies b
  where b.room_id = p_room_id and b.reported = false;

  -- Sabotagem ativa (sem triggered_by_player_id)
  select jsonb_build_object(
    'id', s.sabotage_id,
    'sectorId', s.sector_id,
    'title', s.title,
    'triggeredByPlayerId', '',
    'expiresAt', (extract(epoch from s.expires_at) * 1000)::bigint,
    'resolved', s.resolved
  )
  into v_sabotage
  from public.sabotages s
  where s.room_id = p_room_id and s.resolved = false
  order by s.created_at desc
  limit 1;

  -- Reunião ativa (com isolamento estrito do canal 'ghost' e votos secretos durante votação)
  select
    (
      select
        case
          when mv.is_skip then 'skip'
          else mv.target_player_id::text
        end
      from public.meeting_votes mv
      where mv.meeting_id = m.id and mv.voter_id = v_me.id
      limit 1
    )
  into v_my_vote
  from public.meetings m
  where m.room_id = p_room_id and m.closed = false
  order by m.started_at desc
  limit 1;

  select jsonb_build_object(
    'id', m.id,
    'reason', m.reason,
    'calledByPlayerId', m.called_by_player_id,
    'calledByName', m.called_by_name,
    'victimName', m.victim_name,
    'sectorId', m.sector_id,
    'startedAt', (extract(epoch from m.started_at) * 1000)::bigint,
    'discussionEndsAt', (extract(epoch from m.discussion_ends_at) * 1000)::bigint,
    'votingEndsAt', (extract(epoch from m.voting_ends_at) * 1000)::bigint,
    'ejectionResult', m.ejection_result,
    'votes', case
      when v_room.phase in ('ejection', 'ended') then (
        select coalesce(
          jsonb_object_agg(
            mv.voter_id::text,
            case when mv.is_skip then 'skip' else mv.target_player_id::text end
          ),
          '{}'::jsonb
        )
        from public.meeting_votes mv
        where mv.meeting_id = m.id
      )
      when v_me.id is not null and v_my_vote is not null then jsonb_build_object(v_me.id::text, v_my_vote)
      else '{}'::jsonb
    end,
    'chatMessages', (
      select coalesce(
        jsonb_agg(
          jsonb_build_object(
            'id', msg.id,
            'senderId', msg.sender_id,
            'senderName', msg.sender_name,
            'suitColorId', msg.suit_color_id,
            'channel', msg.channel,
            'text', msg.body,
            'timestamp', (extract(epoch from msg.created_at) * 1000)::bigint
          )
          order by msg.created_at asc
        ),
        '[]'::jsonb
      )
      from public.meeting_messages msg
      where msg.meeting_id = m.id
        and (
          msg.channel = 'meeting_alive'
          or (
            msg.channel = 'ghost'
            and v_me.id is not null
            and v_me.status in ('ghost', 'ejected')
          )
        )
    )
  )
  into v_meeting
  from public.meetings m
  where m.room_id = p_room_id and m.closed = false
  order by m.started_at desc
  limit 1;

  -- Logs pedagógicos seguros (professor vê sala toda sem flag de disfarce antes do fim; aluno vê os próprios)
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', l.id,
        'playerId', l.player_id,
        'playerName', mp.name,
        'taskId', l.task_id,
        'taskTitle', l.task_title,
        'mathTopic', l.math_topic,
        'isCorrect', l.is_correct,
        'errorCategory', l.error_category,
        'shortCircuitDetected', l.short_circuit_detected,
        'timestamp', (extract(epoch from l.created_at) * 1000)::bigint,
        'asImpostorDisguise', case when v_room.phase = 'ended' then l.as_impostor_disguise else null end
      )
      order by l.created_at desc
    ),
    '[]'::jsonb
  )
  into v_my_logs
  from public.task_attempt_logs l
  join public.match_players mp on mp.id = l.player_id
  where l.room_id = p_room_id
    and (v_is_teacher or l.player_id = v_me.id);

  -- Papéis revelados apenas quando a partida terminou
  if v_room.phase = 'ended' then
    select coalesce(
      jsonb_object_agg(ps.player_id::text, ps.role),
      '{}'::jsonb
    )
    into v_revealed_roles
    from public.player_secrets ps
    where ps.room_id = p_room_id;
  end if;

  return jsonb_build_object(
    'ok', true,
    'serverNow', (extract(epoch from clock_timestamp()) * 1000)::bigint,
    'isTeacher', v_is_teacher,
    'myPlayerId', v_me.id,
    'mySecret', case
      when v_me.id is not null and v_my_secret.player_id is not null then jsonb_build_object(
        'role', v_my_secret.role,
        'fellowImpostorIds', v_fellow_impostors,
        'lastKillAt', case when v_my_secret.last_kill_at is null then null else (extract(epoch from v_my_secret.last_kill_at) * 1000)::bigint end,
        'lastSabotageAt', case when v_my_secret.last_sabotage_at is null then null else (extract(epoch from v_my_secret.last_sabotage_at) * 1000)::bigint end,
        'lastChatAt', case when v_my_secret.last_chat_at is null then null else (extract(epoch from v_my_secret.last_chat_at) * 1000)::bigint end
      )
      else null
    end,
    'revealedRoles', v_revealed_roles,
    'room', jsonb_build_object(
      'roomId', v_room.id,
      'hubId', v_room.hub_id,
      'code', v_room.code,
      'label', v_room.label,
      'phase', v_room.phase,
      'config', v_room.config,
      'assignedTaskIds', to_jsonb(v_room.assigned_task_ids),
      'completedTaskBlocks', v_room.completed_task_blocks,
      'totalTaskBlocks', v_room.total_task_blocks,
      'players', v_players,
      'bodies', v_bodies,
      'activeSabotage', v_sabotage,
      'meeting', v_meeting,
      'winner', v_room.winner,
      'victoryReason', v_room.victory_reason,
      'startedAt', case when v_room.started_at is null then null else (extract(epoch from v_room.started_at) * 1000)::bigint end,
      'immunityEndsAt', case when v_room.immunity_ends_at is null then null else (extract(epoch from v_room.immunity_ends_at) * 1000)::bigint end,
      'attemptLogs', v_my_logs,
      'events', v_events
    )
  );
end;
$$;

-- Painel agregado do professor (até 4 salas sem expor papéis em andamento)
create or replace function public.get_teacher_hub_summary()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_hub public.hubs%rowtype;
  v_rooms jsonb;
begin
  if not public.is_authenticated_teacher() then
    raise exception 'Apenas o professor autenticado pode consultar o resumo do hub.';
  end if;

  select * into v_hub
  from public.hubs
  where teacher_id = v_uid
  order by created_at asc
  limit 1;

  if not found then
    insert into public.hubs (teacher_id, title)
    values (v_uid, 'Turma Operação Nave Skeld')
    returning * into v_hub;
  end if;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'roomId', r.id,
        'hubId', r.hub_id,
        'code', r.code,
        'label', r.label,
        'phase', r.phase,
        'config', r.config,
        'assignedTaskIds', to_jsonb(r.assigned_task_ids),
        'completedTaskBlocks', r.completed_task_blocks,
        'totalTaskBlocks', r.total_task_blocks,
        'winner', r.winner,
        'victoryReason', r.victory_reason,
        'playerCount', (select count(*)::int from public.match_players mp where mp.room_id = r.id),
        'aliveCount', (select count(*)::int from public.match_players mp where mp.room_id = r.id and mp.status = 'alive'),
        'activeBodiesCount', (select count(*)::int from public.bodies b where b.room_id = r.id and b.reported = false),
        'hasActiveSabotage', exists (select 1 from public.sabotages s where s.room_id = r.id and s.resolved = false)
      )
      order by r.updated_at desc
    ),
    '[]'::jsonb
  )
  into v_rooms
  from public.rooms r
  where r.hub_id = v_hub.id;

  return jsonb_build_object(
    'ok', true,
    'serverNow', (extract(epoch from clock_timestamp()) * 1000)::bigint,
    'hubId', v_hub.id,
    'title', v_hub.title,
    'rooms', v_rooms
  );
end;
$$;

-- Relatório pedagógico completo da sala para o Painel do Professor
create or replace function public.get_teacher_room_report(p_room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_room public.rooms%rowtype;
  v_topics jsonb;
  v_players jsonb;
  v_events jsonb;
  v_total_attempts int := 0;
  v_total_correct int := 0;
  v_short_circuits int := 0;
begin
  if not public.is_authenticated_teacher() then
    raise exception 'Apenas o professor autenticado pode consultar o relatório pedagógico.';
  end if;

  select * into v_room from public.rooms where id = p_room_id;
  if not found or v_room.teacher_id <> auth.uid() then
    return jsonb_build_object('ok', false, 'error', 'Sala não encontrada ou acesso negado.');
  end if;

  select
    count(*)::int,
    count(*) filter (where l.is_correct)::int,
    count(*) filter (where l.short_circuit_detected)::int
  into v_total_attempts, v_total_correct, v_short_circuits
  from public.task_attempt_logs l
  where l.room_id = p_room_id;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'mathTopic', t.math_topic,
        'attempts', t.attempts,
        'correct', t.correct,
        'errors', t.errors,
        'shortCircuits', t.short_circuits,
        'errorCategories', t.error_categories
      )
      order by t.errors desc, t.math_topic asc
    ),
    '[]'::jsonb
  )
  into v_topics
  from (
    select
      l.math_topic,
      count(*)::int as attempts,
      count(*) filter (where l.is_correct)::int as correct,
      count(*) filter (where not l.is_correct)::int as errors,
      count(*) filter (where l.short_circuit_detected)::int as short_circuits,
      jsonb_build_object(
        'montagem', count(*) filter (where l.error_category = 'montagem')::int,
        'multiplicacao', count(*) filter (where l.error_category = 'multiplicacao')::int,
        'divisao', count(*) filter (where l.error_category = 'divisao')::int,
        'conceito', count(*) filter (where l.error_category = 'conceito')::int
      ) as error_categories
    from public.task_attempt_logs l
    where l.room_id = p_room_id
    group by l.math_topic
  ) t;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', mp.id,
        'name', mp.name,
        'suitColorId', mp.suit_color_id,
        'sectorId', mp.sector_id,
        'status', mp.status,
        'connectionStatus', mp.connection_status,
        'attempts', coalesce(s.attempts, 0),
        'correct', coalesce(s.correct, 0),
        'creditedTasks', coalesce((
          select count(*)::int from public.credited_player_tasks cpt
          where cpt.room_id = p_room_id and cpt.player_id = mp.id
        ), 0),
        'role', case when v_room.phase = 'ended' then ps.role else null end
      )
      order by mp.joined_at asc
    ),
    '[]'::jsonb
  )
  into v_players
  from public.match_players mp
  left join public.player_secrets ps on ps.player_id = mp.id
  left join (
    select
      l.player_id,
      count(*)::int as attempts,
      count(*) filter (where l.is_correct)::int as correct
    from public.task_attempt_logs l
    where l.room_id = p_room_id
    group by l.player_id
  ) s on s.player_id = mp.id
  where mp.room_id = p_room_id;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', ev.id,
        'tone', ev.tone,
        'text', ev.text,
        'timestamp', ev.ts
      )
      order by ev.ts desc
    ),
    '[]'::jsonb
  )
  into v_events
  from (
    select
      m.id,
      'warning'::text as tone,
      format('Reunião convocada por %s (%s).', m.called_by_name, m.reason) as text,
      (extract(epoch from m.started_at) * 1000)::bigint as ts
    from public.meetings m
    where m.room_id = p_room_id
    union all
    select
      s.id,
      case when s.resolved then 'success' else 'danger' end as tone,
      format('Sabotagem: %s (%s).', s.title, case when s.resolved then 'desarmada' else 'ativa' end) as text,
      (extract(epoch from s.created_at) * 1000)::bigint as ts
    from public.sabotages s
    where s.room_id = p_room_id
    order by ts desc
    limit 20
  ) ev;

  return jsonb_build_object(
    'ok', true,
    'roomId', v_room.id,
    'code', v_room.code,
    'label', v_room.label,
    'phase', v_room.phase,
    'completedTaskBlocks', v_room.completed_task_blocks,
    'totalTaskBlocks', v_room.total_task_blocks,
    'winner', v_room.winner,
    'victoryReason', v_room.victory_reason,
    'summary', jsonb_build_object(
      'totalAttempts', v_total_attempts,
      'totalCorrect', v_total_correct,
      'totalErrors', v_total_attempts - v_total_correct,
      'shortCircuits', v_short_circuits
    ),
    'topics', v_topics,
    'players', v_players,
    'events', v_events
  );
end;
$$;

revoke all on function public.is_authenticated_teacher() from public;
revoke all on function public.find_room_public_by_code(text) from public;
revoke all on function public.fetch_room_snapshot(uuid) from public;
revoke all on function public.get_teacher_hub_summary() from public;
revoke all on function public.get_teacher_room_report(uuid) from public;

grant execute on function public.is_authenticated_teacher() to authenticated;
grant execute on function public.find_room_public_by_code(text) to authenticated;
grant execute on function public.fetch_room_snapshot(uuid) to authenticated;
grant execute on function public.get_teacher_hub_summary() to authenticated;
grant execute on function public.get_teacher_room_report(uuid) to authenticated;

-- >>> SEÇÃO 4/10: 0004_game_rpcs.sql <<<
-- Etapa 3 · Passos 3.3 e 3.6: RPCs Autoritativas SECURITY DEFINER, Locks e Validação Passo a Passo
-- Todas as regras críticas (papéis, adjacência, imunidade, cooldowns, gabaritos, votação e vitória)
-- são executadas no servidor usando clock_timestamp()/now() e SELECT ... FOR UPDATE.

-- =============================================================================
-- 1. HELPERS INTERNOS DE VALIDAÇÃO MATEMÁTICA E VITÓRIA (NÃO EXPOSTOS)
-- =============================================================================

create or replace function public._module_meta(p_module text)
returns jsonb
language plpgsql
immutable
as $$
begin
  case p_module
    when 'aula1' then
      return jsonb_build_object(
        'totalBlocks', 5,
        'taskIds', jsonb_build_array('cafeteria_combustivel','cafeteria_falsa_proporcao','armazem_calibracao','motores_abastecer','navegacao_asteroides')
      );
    when 'aula2' then
      return jsonb_build_object(
        'totalBlocks', 4,
        'taskIds', jsonb_build_array('eletrica_aquecimento','eletrica_nivel1','reator_nivel2','hangares_nivel3')
      );
    when 'aula3' then
      return jsonb_build_object(
        'totalBlocks', 4,
        'taskIds', jsonb_build_array('comunicacoes_sombras','medbay_scan')
      );
    when 'turbo' then
      return jsonb_build_object(
        'totalBlocks', 5,
        'taskIds', jsonb_build_array('cafeteria_combustivel','cafeteria_falsa_proporcao','armazem_calibracao','motores_abastecer','eletrica_nivel1','hangares_nivel3','comunicacoes_sombras','medbay_scan')
      );
    else
      return jsonb_build_object(
        'totalBlocks', 7,
        'taskIds', jsonb_build_array('cafeteria_combustivel','cafeteria_falsa_proporcao','armazem_calibracao','motores_abastecer','navegacao_asteroides','eletrica_aquecimento','eletrica_nivel1','reator_nivel2','hangares_nivel3','comunicacoes_sombras','medbay_scan')
      );
  end case;
end;
$$;

create or replace function public._validate_panel2x2_setup(p_grid jsonb, p_spec jsonb)
returns jsonb
language plpgsql
immutable
as $$
declare
  v_tl text := nullif(p_grid ->> 'topLeft', '');
  v_tr text := nullif(p_grid ->> 'topRight', '');
  v_bl text := nullif(p_grid ->> 'bottomLeft', '');
  v_br text := nullif(p_grid ->> 'bottomRight', '');
  v_ra0 text := (p_spec -> 'rowA') ->> 0;
  v_ra1 text := (p_spec -> 'rowA') ->> 1;
  v_rb0 text := (p_spec -> 'rowB') ->> 0;
  v_rb1 text := (p_spec -> 'rowB') ->> 1;
  v_is_tales boolean := coalesce((p_spec ->> 'isTalesParallelFloors')::boolean, false);
  v_left_ok boolean;
  v_right_ok boolean;
begin
  if v_tl is null or v_tr is null or v_bl is null or v_br is null then
    return jsonb_build_object(
      'ok', false,
      'errorCategory', 'montagem',
      'shortCircuitDetected', false,
      'message', 'Preencha todas as 4 células do Painel 2×2 antes de avançar.'
    );
  end if;

  if (v_tl = v_ra0 and v_tr = v_ra1 and v_bl = v_rb0 and v_br = v_rb1)
     or (v_tl = v_rb0 and v_tr = v_rb1 and v_bl = v_ra0 and v_br = v_ra1) then
    return jsonb_build_object(
      'ok', true,
      'shortCircuitDetected', false,
      'message', 'Painel 2×2 montado corretamente! Agora cruze a diagonal cheia.'
    );
  end if;

  if v_is_tales then
    v_left_ok := (v_tl = v_ra0 and v_bl = v_rb0) or (v_tl = v_rb0 and v_bl = v_ra0);
    v_right_ok := (v_tr = v_ra1 and v_br = v_rb1) or (v_tr = v_rb1 and v_br = v_ra1);
    if v_left_ok and v_right_ok then
      return jsonb_build_object(
        'ok', false,
        'errorCategory', 'montagem',
        'shortCircuitDetected', true,
        'message', 'Curto-circuito! Você ligou o andar de cima de um fio com o andar de baixo do outro. Os números da mesma faixa paralela precisam ficar na mesma linha!'
      );
    end if;
    return jsonb_build_object(
      'ok', false,
      'errorCategory', 'montagem',
      'shortCircuitDetected', true,
      'message', 'Curto-circuito na montagem: mantenha cada fio em sua coluna e cada andar paralelo na mesma linha.'
    );
  end if;

  return jsonb_build_object(
    'ok', false,
    'errorCategory', 'montagem',
    'shortCircuitDetected', false,
    'message', 'Confira os slots: mantenha a mesma grandeza em cada coluna e os pares correspondentes na mesma linha.'
  );
end;
$$;

create or replace function public._evaluate_match_victory(
  p_room_id uuid,
  p_sabotage_expired boolean default false
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_room public.rooms%rowtype;
  v_alive_crew int;
  v_alive_imp int;
  v_total_players int;
  v_winner public.player_role_t := null;
  v_reason text := null;
begin
  select * into v_room from public.rooms where id = p_room_id;
  if not found or v_room.phase = 'ended' or v_room.phase = 'lobby' then
    return false;
  end if;

  if p_sabotage_expired then
    v_winner := 'impostor';
    v_reason := 'Uma sabotagem crítica não foi desarmada a tempo.';
  else
    select count(*)::int into v_total_players
    from public.match_players where room_id = p_room_id;

    select
      count(*) filter (where mp.status = 'alive' and ps.role = 'crewmate')::int,
      count(*) filter (where mp.status = 'alive' and ps.role = 'impostor')::int
    into v_alive_crew, v_alive_imp
    from public.match_players mp
    join public.player_secrets ps on ps.player_id = mp.id
    where mp.room_id = p_room_id;

    if v_alive_imp = 0 and v_total_players >= 4 then
      v_winner := 'crewmate';
      v_reason := 'Todos os Impostores foram identificados e ejetados!';
    elsif v_room.total_task_blocks > 0 and v_room.completed_task_blocks >= v_room.total_task_blocks then
      v_winner := 'crewmate';
      v_reason := 'A Barra de Tasks fechou em 100%! A Nave Skeld decolou em segurança.';
    elsif v_alive_imp > 0 and v_alive_imp >= v_alive_crew then
      v_winner := 'impostor';
      v_reason := format('Os Impostores atingiram superioridade numérica (%s vs %s).', v_alive_imp, v_alive_crew);
    end if;
  end if;

  if v_winner is not null then
    update public.rooms
    set
      phase = 'ended',
      winner = v_winner,
      victory_reason = v_reason,
      updated_at = now()
    where id = p_room_id;
    return true;
  end if;

  return false;
end;
$$;

-- =============================================================================
-- 2. RPCs DO PROFESSOR (EXIGEM is_authenticated_teacher())
-- =============================================================================

create or replace function public.create_room(p_label text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_hub public.hubs%rowtype;
  v_room_count int;
  v_code text;
  v_room_id uuid;
  v_label text;
  v_chars text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_bytes bytea;
  v_i int;
  v_attempts int := 0;
begin
  if not public.is_authenticated_teacher() then
    raise exception 'Apenas o professor autenticado pode criar salas.';
  end if;

  select * into v_hub from public.hubs where teacher_id = v_uid order by created_at asc limit 1;
  if not found then
    insert into public.hubs (teacher_id, title)
    values (v_uid, 'Turma Operação Nave Skeld')
    returning * into v_hub;
  end if;

  perform 1 from public.hubs where id = v_hub.id for update;

  select count(*)::int into v_room_count from public.rooms where hub_id = v_hub.id;
  if v_room_count >= 4 then
    return jsonb_build_object('ok', false, 'error', 'Limite máximo de 4 equipes simultâneas atingido.');
  end if;

  v_label := coalesce(nullif(trim(p_label), ''), format('Equipe %s', v_room_count + 1));

  loop
    v_attempts := v_attempts + 1;
    v_bytes := decode(replace(gen_random_uuid()::text, '-', ''), 'hex');
    v_code := 'SKD-';
    for v_i in 0..3 loop
      v_code := v_code || substr(v_chars, (get_byte(v_bytes, v_i) % length(v_chars)) + 1, 1);
    end loop;

    exit when not exists (select 1 from public.rooms where code = v_code) or v_attempts > 25;
  end loop;

  insert into public.rooms (hub_id, teacher_id, code, label)
  values (v_hub.id, v_uid, v_code, left(v_label, 48))
  returning id into v_room_id;

  return jsonb_build_object('ok', true, 'roomId', v_room_id, 'hubId', v_hub.id, 'code', v_code);
end;
$$;

create or replace function public.delete_room(p_room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
begin
  if not public.is_authenticated_teacher() then
    raise exception 'Acesso restrito ao professor.';
  end if;

  delete from public.rooms where id = p_room_id and teacher_id = v_uid;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'Sala não encontrada.');
  end if;

  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.update_room_config(p_room_id uuid, p_patch jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_room public.rooms%rowtype;
  v_next_cfg jsonb;
  v_player_count int;
  v_imp int;
  v_module text;
  v_mod_meta jsonb;
  v_task_ids text[];
begin
  if not public.is_authenticated_teacher() then
    raise exception 'Acesso restrito ao professor.';
  end if;

  select * into v_room from public.rooms where id = p_room_id and teacher_id = v_uid for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'Sala não encontrada.');
  end if;
  if v_room.phase <> 'lobby' then
    return jsonb_build_object('ok', false, 'error', 'Configurações só podem ser alteradas no Lobby.');
  end if;

  v_next_cfg := v_room.config || coalesce(p_patch, '{}'::jsonb);
  select count(*)::int into v_player_count from public.match_players where room_id = p_room_id;

  v_imp := coalesce((v_next_cfg ->> 'impostorCount')::int, 1);
  if v_player_count >= 4 and (v_imp < 1 or v_imp > 3 or (v_player_count - v_imp) < (2 * v_imp + 1)) then
    v_imp := case when v_player_count >= 13 then 3 when v_player_count >= 8 then 2 else 1 end;
    v_next_cfg := jsonb_set(v_next_cfg, '{impostorCount}', to_jsonb(v_imp));
  end if;

  v_module := coalesce(v_next_cfg ->> 'missionModule', 'completa');
  v_mod_meta := public._module_meta(v_module);
  select array_agg(val) into v_task_ids
  from jsonb_array_elements_text(v_mod_meta -> 'taskIds') as t(val);

  update public.rooms
  set
    config = v_next_cfg,
    assigned_task_ids = v_task_ids,
    total_task_blocks = (v_mod_meta ->> 'totalBlocks')::int,
    updated_at = now()
  where id = p_room_id;

  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.start_match(p_room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_room public.rooms%rowtype;
  v_count int;
  v_imp_count int;
  v_mod_meta jsonb;
  v_task_ids text[];
  v_rec record;
  v_idx int := 0;
begin
  if not public.is_authenticated_teacher() then
    raise exception 'Apenas o professor autenticado pode iniciar a partida.';
  end if;

  select * into v_room from public.rooms where id = p_room_id and teacher_id = v_uid for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'Sala não encontrada.');
  end if;
  if v_room.phase <> 'lobby' then
    return jsonb_build_object('ok', false, 'error', 'A partida já foi iniciada.');
  end if;

  select count(*)::int into v_count from public.match_players where room_id = p_room_id;
  if v_count < 4 then
    return jsonb_build_object('ok', false, 'error', format('Mínimo de 4 jogadores exigido para iniciar (atual: %s).', v_count));
  end if;

  v_imp_count := coalesce((v_room.config ->> 'impostorCount')::int, 1);
  if v_imp_count < 1 or v_imp_count > 3 or (v_count - v_imp_count) < (2 * v_imp_count + 1) then
    v_imp_count := case when v_count >= 13 then 3 when v_count >= 8 then 2 else 1 end;
  end if;

  v_mod_meta := public._module_meta(coalesce(v_room.config ->> 'missionModule', 'completa'));
  select array_agg(val) into v_task_ids
  from jsonb_array_elements_text(v_mod_meta -> 'taskIds') as t(val);

  delete from public.player_secrets where room_id = p_room_id;
  delete from public.player_task_progress where room_id = p_room_id;
  delete from public.credited_player_tasks where room_id = p_room_id;
  delete from public.task_attempt_logs where room_id = p_room_id;
  delete from public.bodies where room_id = p_room_id;
  delete from public.sabotages where room_id = p_room_id;
  delete from public.meetings where room_id = p_room_id;

  update public.match_players
  set
    sector_id = 'cafeteria',
    status = 'alive',
    has_reported_body = false,
    has_voted_current_meeting = false,
    emergency_calls_used = 0
  where room_id = p_room_id;

  -- Sorteio criptográfico dos papéis no servidor
  for v_rec in
    select id from public.match_players
    where room_id = p_room_id
    order by gen_random_uuid()
  loop
    v_idx := v_idx + 1;
    insert into public.player_secrets (player_id, room_id, role)
    values (
      v_rec.id,
      p_room_id,
      case when v_idx <= v_imp_count then 'impostor'::public.player_role_t else 'crewmate'::public.player_role_t end
    );
  end loop;

  update public.rooms
  set
    phase = 'role_reveal',
    config = jsonb_set(v_room.config, '{impostorCount}', to_jsonb(v_imp_count)),
    assigned_task_ids = v_task_ids,
    completed_task_blocks = 0,
    total_task_blocks = (v_mod_meta ->> 'totalBlocks')::int,
    winner = null,
    victory_reason = null,
    started_at = now(),
    immunity_ends_at = now() + interval '20 seconds',
    updated_at = now()
  where id = p_room_id;

  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.reset_room_to_lobby(p_room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_room public.rooms%rowtype;
  v_mod_meta jsonb;
  v_task_ids text[];
begin
  if not public.is_authenticated_teacher() then
    raise exception 'Apenas o professor autenticado pode reiniciar a sala.';
  end if;

  select * into v_room from public.rooms where id = p_room_id and teacher_id = v_uid for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'Sala não encontrada.');
  end if;

  v_mod_meta := public._module_meta(coalesce(v_room.config ->> 'missionModule', 'completa'));
  select array_agg(val) into v_task_ids
  from jsonb_array_elements_text(v_mod_meta -> 'taskIds') as t(val);

  delete from public.player_secrets where room_id = p_room_id;
  delete from public.player_task_progress where room_id = p_room_id;
  delete from public.credited_player_tasks where room_id = p_room_id;
  delete from public.bodies where room_id = p_room_id;
  delete from public.sabotages where room_id = p_room_id;
  delete from public.meetings where room_id = p_room_id;

  update public.match_players
  set
    sector_id = 'cafeteria',
    status = 'alive',
    has_reported_body = false,
    has_voted_current_meeting = false,
    emergency_calls_used = 0
  where room_id = p_room_id;

  update public.rooms
  set
    phase = 'lobby',
    assigned_task_ids = v_task_ids,
    completed_task_blocks = 0,
    total_task_blocks = (v_mod_meta ->> 'totalBlocks')::int,
    winner = null,
    victory_reason = null,
    started_at = null,
    immunity_ends_at = null,
    updated_at = now()
  where id = p_room_id;

  return jsonb_build_object('ok', true);
end;
$$;

-- =============================================================================
-- 3. RPCs DOS JOGADORES (auth.uid() OBRIGATÓRIO + LOCK DA SALA)
-- =============================================================================

create or replace function public.join_room_by_code(
  p_code text,
  p_name text,
  p_suit_color_id text default 'terracota'
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_room public.rooms%rowtype;
  v_existing public.match_players%rowtype;
  v_clean_name text := left(trim(coalesce(p_name, '')), 22);
  v_count int;
  v_suit text := trim(coalesce(p_suit_color_id, 'terracota'));
  v_suits text[] := array['terracota','laranja','ouro','ocre','esmeralda','pinho','ciano','ceu','oceano','ameixa','coral','bronze','grafite','prata','marfim'];
  v_s text;
  v_player_id uuid;
  v_imp int;
begin
  if v_uid is null then
    raise exception 'Sessão autenticada obrigatória.';
  end if;

  select * into v_room
  from public.rooms
  where upper(code) = upper(trim(coalesce(p_code, '')))
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'Nenhuma sala encontrada com este código.');
  end if;

  -- Reconexão transparente se este auth.uid() já pertence à sala
  select * into v_existing
  from public.match_players
  where room_id = v_room.id and user_id = v_uid;

  if found then
    update public.match_players
    set connection_status = 'online'
    where id = v_existing.id;
    return jsonb_build_object('ok', true, 'roomId', v_room.id, 'playerId', v_existing.id, 'reconnected', true);
  end if;

  if v_room.phase <> 'lobby' then
    return jsonb_build_object('ok', false, 'error', 'Esta sala já está em partida. Aguarde a próxima rodada.');
  end if;

  if char_length(v_clean_name) < 2 then
    return jsonb_build_object('ok', false, 'error', 'Informe um nome com pelo menos 2 letras.');
  end if;

  select count(*)::int into v_count from public.match_players where room_id = v_room.id;
  if v_count >= 15 then
    return jsonb_build_object('ok', false, 'error', 'Sala lotada (15/15 jogadores).');
  end if;

  if exists (
    select 1 from public.match_players
    where room_id = v_room.id and lower(name) = lower(v_clean_name)
  ) then
    return jsonb_build_object('ok', false, 'error', 'Já existe um jogador com esse nome nesta sala.');
  end if;

  if not (v_suit = any(v_suits)) or exists (
    select 1 from public.match_players where room_id = v_room.id and suit_color_id = v_suit
  ) then
    foreach v_s in array v_suits loop
      if not exists (select 1 from public.match_players where room_id = v_room.id and suit_color_id = v_s) then
        v_suit := v_s;
        exit;
      end if;
    end loop;
  end if;

  insert into public.match_players (room_id, user_id, name, suit_color_id)
  values (v_room.id, v_uid, v_clean_name, v_suit)
  returning id into v_player_id;

  v_count := v_count + 1;
  v_imp := case when v_count >= 13 then 3 when v_count >= 8 then 2 else 1 end;
  update public.rooms
  set
    config = jsonb_set(v_room.config, '{impostorCount}', to_jsonb(v_imp)),
    updated_at = now()
  where id = v_room.id;

  return jsonb_build_object('ok', true, 'roomId', v_room.id, 'playerId', v_player_id, 'reconnected', false);
end;
$$;

create or replace function public.finish_role_reveal(p_room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_room public.rooms%rowtype;
begin
  if not public.is_room_member(p_room_id) then
    return jsonb_build_object('ok', false, 'error', 'Sem permissão nesta sala.');
  end if;

  select * into v_room from public.rooms where id = p_room_id for update;
  if not found or v_room.phase <> 'role_reveal' then
    return jsonb_build_object('ok', true);
  end if;

  update public.rooms set phase = 'playing', updated_at = now() where id = p_room_id;
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.move_sector(
  p_room_id uuid,
  p_target_sector public.sector_id_t
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_room public.rooms%rowtype;
  v_me public.match_players%rowtype;
  v_sec public.player_secrets%rowtype;
begin
  select * into v_room from public.rooms where id = p_room_id for update;
  if not found or v_room.phase <> 'playing' then
    return jsonb_build_object('ok', false, 'error', 'Movimentação disponível apenas durante a exploração.');
  end if;

  select * into v_me from public.match_players where room_id = p_room_id and user_id = v_uid;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'Jogador não encontrado.');
  end if;
  if v_me.status = 'ejected' then
    return jsonb_build_object('ok', false, 'error', 'Jogador ejetado.');
  end if;
  if v_me.sector_id = p_target_sector then
    return jsonb_build_object('ok', true, 'sectorId', p_target_sector);
  end if;

  if not exists (
    select 1 from public.sector_edges
    where from_sector = v_me.sector_id and to_sector = p_target_sector
  ) then
    return jsonb_build_object('ok', false, 'error', 'Mova-se apenas para setores conectados por corredor.');
  end if;

  select * into v_sec from public.player_secrets where player_id = v_me.id;
  if v_sec.last_move_at is not null and clock_timestamp() - v_sec.last_move_at < interval '550 milliseconds' then
    return jsonb_build_object('ok', false, 'error', 'Aguarde um instante antes de trocar de setor novamente.');
  end if;

  update public.match_players set sector_id = p_target_sector where id = v_me.id;
  update public.player_secrets set last_move_at = clock_timestamp() where player_id = v_me.id;

  return jsonb_build_object('ok', true, 'sectorId', p_target_sector);
end;
$$;

-- Validação passo a passo de tarefas no servidor (gabarito nunca sai do Postgres)
create or replace function public.validate_task_step(
  p_room_id uuid,
  p_task_id text,
  p_step text,
  p_payload jsonb,
  p_idempotency_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_room public.rooms%rowtype;
  v_me public.match_players%rowtype;
  v_sec public.player_secrets%rowtype;
  v_key public.task_answer_keys%rowtype;
  v_prog public.player_task_progress%rowtype;
  v_scan jsonb;
  v_panel jsonb;
  v_res jsonb;
  v_ok boolean := false;
  v_completed boolean := false;
  v_msg text := '';
  v_err_cat public.error_category_t := null;
  v_short boolean := false;
  v_num1 numeric;
  v_num2 numeric;
  v_crew_count int;
  v_credited_count int;
  v_new_blocks int;
  v_cached jsonb;
  v_extra jsonb := '{}'::jsonb;
begin
  if p_idempotency_key is not null then
    select response into v_cached
    from public.idempotency_keys
    where key = p_idempotency_key and user_id = v_uid;
    if found then
      return v_cached;
    end if;
  end if;

  select * into v_room from public.rooms where id = p_room_id for update;
  if not found or v_room.phase <> 'playing' then
    return jsonb_build_object('ok', false, 'completed', false, 'message', 'Tarefas só podem ser entregues durante a exploração.');
  end if;

  select * into v_me from public.match_players where room_id = p_room_id and user_id = v_uid;
  if not found or v_me.status = 'ejected' then
    return jsonb_build_object('ok', false, 'completed', false, 'message', 'Jogador inválido ou ejetado.');
  end if;

  select * into v_sec from public.player_secrets where player_id = v_me.id;
  select * into v_key from public.task_answer_keys where task_id = p_task_id;
  if not found then
    return jsonb_build_object('ok', false, 'completed', false, 'message', 'Tarefa desconhecida no catálogo do servidor.');
  end if;

  if not (p_task_id = any(v_room.assigned_task_ids)) then
    return jsonb_build_object('ok', false, 'completed', false, 'message', 'Esta tarefa não faz parte da missão atual.');
  end if;

  if v_me.sector_id <> v_key.sector_id then
    return jsonb_build_object('ok', false, 'completed', false, 'message', 'Você precisa estar no setor da tarefa para validá-la.');
  end if;

  insert into public.player_task_progress (room_id, player_id, task_id, current_stage, step_state)
  values (p_room_id, v_me.id, p_task_id, 'start', '{}'::jsonb)
  on conflict (room_id, player_id, task_id) do nothing;

  select * into v_prog
  from public.player_task_progress
  where room_id = p_room_id and player_id = v_me.id and task_id = p_task_id;

  -- Dispatch por formato + etapa (exigindo ordem sequencial nas tarefas multi-etapas)
  if v_key.kind = 'fuel_ratio' and p_step = 'fuel_submit' then
    begin
      v_num1 := (replace(p_payload ->> 'waterA', ',', '.'))::numeric;
      v_num2 := (replace(p_payload ->> 'waterB', ',', '.'))::numeric;
    exception when others then
      v_num1 := null;
    end;
    if v_num1 is not null and v_num2 is not null
       and abs(v_num1 - (v_key.answer_spec ->> 'expectedWaterA')::numeric) < 0.0001
       and abs(v_num2 - (v_key.answer_spec ->> 'expectedWaterB')::numeric) < 0.0001 then
      v_ok := true; v_completed := true;
      v_msg := 'Combustível misturado na proporção exata (1:3)!';
    else
      v_err_cat := 'multiplicacao';
      v_msg := 'Lembre-se da proporção: se o cristal multiplica por um fator, a água pura multiplica pelo mesmo fator.';
    end if;

  elsif v_key.kind = 'false_proportion_triage' and p_step = 'triage_submit' then
    if (p_payload ->> 'verdict') = (v_key.answer_spec ->> 'correctVerdict')
       and (p_payload ->> 'justificationId') = (v_key.answer_spec ->> 'correctJustificationId') then
      v_ok := true; v_completed := true;
      v_msg := 'Falsa proporção identificada e ejetada!';
    else
      v_err_cat := 'conceito';
      v_msg := 'Avalie se idade e número da bota crescem na mesma proporção e escolha a justificativa certa.';
    end if;

  elsif v_key.kind = 'warehouse_two_stage' and p_step = 'warehouse_stage_a' then
    begin
      v_num1 := (replace(p_payload ->> 'factor', ',', '.'))::numeric;
      v_num2 := (replace(p_payload ->> 'pilhas', ',', '.'))::numeric;
    exception when others then
      v_num1 := null;
    end;
    if v_num1 is not null and v_num2 is not null
       and abs(v_num1 - (v_key.answer_spec ->> 'expectedFactor')::numeric) < 0.0001
       and abs(v_num2 - (v_key.answer_spec ->> 'expectedBottomRight')::numeric) < 0.0001 then
      v_ok := true;
      v_msg := 'Painel A calibrado! Agora ative o Painel 2×2 (Regra da Cruz).';
      update public.player_task_progress set current_stage = 'panel_setup', updated_at = now()
      where room_id = p_room_id and player_id = v_me.id and task_id = p_task_id;
    else
      v_err_cat := 'multiplicacao';
      v_msg := 'De 2 para 6 caixas, multiplicamos por quanto? Aplique o mesmo fator em 14 pilhas.';
    end if;

  elsif p_step in ('panel_setup', 'panel_multiply', 'panel_divide')
        and v_key.kind in ('warehouse_two_stage', 'panel_2x2', 'tales_panel_2x2', 'shadows_panel_2x2', 'medbay_scan') then

    if v_key.kind = 'warehouse_two_stage' and v_prog.current_stage = 'start' then
      return jsonb_build_object('ok', false, 'completed', false, 'message', 'Conclua a Fase 1 do Armazém primeiro.');
    end if;

    if v_key.kind = 'medbay_scan' then
      v_scan := (v_key.answer_spec -> 'scans') -> coalesce((p_payload ->> 'scanIndex')::int, -1);
      if v_scan is null or (v_scan ->> 'kind') <> 'panel_2x2' then
        return jsonb_build_object('ok', false, 'completed', false, 'message', 'Etapa inválida do Scan Médico.');
      end if;
      v_panel := v_scan;
    else
      v_panel := v_key.answer_spec;
    end if;

    if p_step = 'panel_setup' then
      v_res := public._validate_panel2x2_setup(p_payload -> 'grid', v_panel);
      v_ok := (v_res ->> 'ok')::boolean;
      v_msg := v_res ->> 'message';
      v_short := coalesce((v_res ->> 'shortCircuitDetected')::boolean, false);
      if not v_ok then
        v_err_cat := 'montagem';
      else
        update public.player_task_progress set current_stage = 'panel_multiply', updated_at = now()
        where room_id = p_room_id and player_id = v_me.id and task_id = p_task_id;
      end if;

    elsif p_step = 'panel_multiply' then
      if v_prog.current_stage not in ('panel_multiply', 'panel_divide') then
        return jsonb_build_object('ok', false, 'completed', false, 'message', 'Monte o Painel 2×2 antes de multiplicar.');
      end if;
      begin
        v_num1 := (replace(p_payload ->> 'value', ',', '.'))::numeric;
      exception when others then
        v_num1 := null;
      end;
      if v_num1 is not null and abs(v_num1 - (v_panel ->> 'crossProduct')::numeric) < 0.0001 then
        v_ok := true;
        v_msg := format('Produto correto (%s)! Agora divida pelo termo isolado (%s).', v_panel ->> 'crossProduct', v_panel ->> 'divisor');
        v_extra := jsonb_build_object(
          'crossProduct', (v_panel ->> 'crossProduct')::numeric,
          'divisor', (v_panel ->> 'divisor')::numeric
        );
        update public.player_task_progress set current_stage = 'panel_divide', updated_at = now()
        where room_id = p_room_id and player_id = v_me.id and task_id = p_task_id;
      else
        v_err_cat := 'multiplicacao';
        v_msg := 'Confira a multiplicação: cruze apenas os dois números da diagonal que não tem o x.';
      end if;

    elsif p_step = 'panel_divide' then
      if v_prog.current_stage <> 'panel_divide' then
        return jsonb_build_object('ok', false, 'completed', false, 'message', 'Confirme a multiplicação antes de dividir.');
      end if;
      begin
        v_num1 := (replace(p_payload ->> 'value', ',', '.'))::numeric;
      exception when others then
        v_num1 := null;
      end;
      if v_num1 is not null and abs(v_num1 - (v_panel ->> 'expectedX')::numeric) < 0.0001 then
        v_ok := true;
        v_msg := format('Código %s confirmado! Painel calibrado.', v_panel ->> 'expectedX');
        if v_key.kind = 'medbay_scan' and coalesce((p_payload ->> 'scanIndex')::int, 0) < 2 then
          v_completed := false;
          update public.player_task_progress set current_stage = 'panel_setup', updated_at = now()
          where room_id = p_room_id and player_id = v_me.id and task_id = p_task_id;
        else
          v_completed := true;
        end if;
      else
        v_err_cat := 'divisao';
        v_msg := format('Confira a divisão: pegue %s e divida pelo termo isolado na diagonal do x (%s).', v_panel ->> 'crossProduct', v_panel ->> 'divisor');
      end if;
    end if;

  elsif v_key.kind = 'medbay_scan' and p_step = 'medbay_scan1' then
    v_scan := (v_key.answer_spec -> 'scans') -> 0;
    begin
      v_num1 := (replace(p_payload ->> 'valA', ',', '.'))::numeric;
      v_num2 := (replace(p_payload ->> 'valB', ',', '.'))::numeric;
    exception when others then
      v_num1 := null;
    end;
    if v_num1 is not null and v_num2 is not null
       and abs(v_num1 - (v_scan ->> 'expectedA')::numeric) < 0.0001
       and abs(v_num2 - (v_scan ->> 'expectedB')::numeric) < 0.0001 then
      v_ok := true;
      v_msg := 'Scan 1 aprovado!';
      update public.player_task_progress set current_stage = 'panel_setup', updated_at = now()
      where room_id = p_room_id and player_id = v_me.id and task_id = p_task_id;
    else
      v_err_cat := 'multiplicacao';
      v_msg := 'Cada cápsula tem 4 cristais de O₂. Multiplique pela quantidade de cápsulas.';
    end if;
  else
    return jsonb_build_object('ok', false, 'completed', false, 'message', 'Etapa de tarefa não reconhecida.');
  end if;

  -- Registra tentativa pedagógica quando há erro OU na conclusão final
  if (not v_ok) or v_completed then
    insert into public.task_attempt_logs (
      room_id, player_id, task_id, task_title, math_topic,
      is_correct, error_category, short_circuit_detected, as_impostor_disguise
    )
    values (
      p_room_id, v_me.id, p_task_id, p_task_id, v_key.kind,
      v_ok, v_err_cat, v_short, (v_sec.role = 'impostor')
    );
  end if;

  -- Se concluiu a tarefa completa: atualiza progresso (disfarce para impostor; barra real para tripulante)
  if v_completed then
    delete from public.player_task_progress
    where room_id = p_room_id and player_id = v_me.id and task_id = p_task_id;

    if v_sec.role = 'impostor' then
      update public.player_secrets
      set fake_task_ids = case when p_task_id = any(fake_task_ids) then fake_task_ids else array_append(fake_task_ids, p_task_id) end
      where player_id = v_me.id;
    else
      update public.player_secrets
      set completed_task_ids = case when p_task_id = any(completed_task_ids) then completed_task_ids else array_append(completed_task_ids, p_task_id) end
      where player_id = v_me.id;

      insert into public.credited_player_tasks (room_id, player_id, task_id)
      values (p_room_id, v_me.id, p_task_id)
      on conflict (room_id, player_id, task_id) do nothing;

      select count(*)::int into v_crew_count
      from public.player_secrets where room_id = p_room_id and role = 'crewmate';

      select count(*)::int into v_credited_count
      from public.credited_player_tasks where room_id = p_room_id;

      v_new_blocks := least(
        v_room.total_task_blocks,
        floor(
          (v_credited_count::numeric / greatest(1, v_crew_count * coalesce(array_length(v_room.assigned_task_ids, 1), 1))::numeric)
          * v_room.total_task_blocks + 0.000001
        )::int
      );

      update public.rooms
      set completed_task_blocks = v_new_blocks, updated_at = now()
      where id = p_room_id;

      perform public._evaluate_match_victory(p_room_id, false);
    end if;
  end if;

  v_res := jsonb_build_object(
    'ok', v_ok,
    'completed', v_completed,
    'message', v_msg,
    'errorCategory', v_err_cat,
    'shortCircuitDetected', v_short
  ) || v_extra;

  if p_idempotency_key is not null and v_ok then
    insert into public.idempotency_keys (key, user_id, action, response)
    values (p_idempotency_key, v_uid, 'validate_task_step', v_res)
    on conflict (key) do nothing;
  end if;

  return v_res;
end;
$$;

create or replace function public.attempt_elimination(
  p_room_id uuid,
  p_target_player_id uuid,
  p_idempotency_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_room public.rooms%rowtype;
  v_imp public.match_players%rowtype;
  v_imp_sec public.player_secrets%rowtype;
  v_target public.match_players%rowtype;
  v_target_sec public.player_secrets%rowtype;
  v_cd int;
  v_res jsonb;
  v_cached jsonb;
begin
  if p_idempotency_key is not null then
    select response into v_cached from public.idempotency_keys where key = p_idempotency_key and user_id = v_uid;
    if found then return v_cached; end if;
  end if;

  select * into v_room from public.rooms where id = p_room_id for update;
  if not found or v_room.phase <> 'playing' then
    return jsonb_build_object('ok', false, 'error', 'Eliminações só ocorrem durante a exploração.');
  end if;

  select * into v_imp from public.match_players where room_id = p_room_id and user_id = v_uid;
  if not found or v_imp.status <> 'alive' then
    return jsonb_build_object('ok', false, 'error', 'Apenas um Impostor vivo pode eliminar.');
  end if;
  select * into v_imp_sec from public.player_secrets where player_id = v_imp.id;
  if v_imp_sec.role <> 'impostor' then
    return jsonb_build_object('ok', false, 'error', 'Apenas um Impostor vivo pode eliminar.');
  end if;

  select * into v_target from public.match_players where id = p_target_player_id and room_id = p_room_id;
  if not found or v_target.status <> 'alive' then
    return jsonb_build_object('ok', false, 'error', 'Alvo inválido ou já eliminado.');
  end if;
  select * into v_target_sec from public.player_secrets where player_id = v_target.id;
  if v_target_sec.role = 'impostor' then
    return jsonb_build_object('ok', false, 'error', 'Não é possível eliminar outro Impostor.');
  end if;

  if v_imp.sector_id <> v_target.sector_id then
    return jsonb_build_object('ok', false, 'error', 'Você precisa estar no mesmo setor que o alvo.');
  end if;

  if v_room.immunity_ends_at is not null and clock_timestamp() < v_room.immunity_ends_at then
    return jsonb_build_object('ok', false, 'error', 'Imunidade inicial ativa!');
  end if;

  v_cd := coalesce((v_room.config ->> 'killCooldownSeconds')::int, 35);
  if v_imp_sec.last_kill_at is not null and clock_timestamp() < v_imp_sec.last_kill_at + make_interval(secs => v_cd) then
    return jsonb_build_object('ok', false, 'error', 'Recarga de eliminação ainda ativa.');
  end if;

  update public.match_players set status = 'ghost' where id = v_target.id;
  update public.player_secrets set last_kill_at = clock_timestamp() where player_id = v_imp.id;

  insert into public.bodies (room_id, victim_id, victim_name, victim_suit_color_id, sector_id)
  values (p_room_id, v_target.id, v_target.name, v_target.suit_color_id, v_target.sector_id);

  perform public._evaluate_match_victory(p_room_id, false);

  v_res := jsonb_build_object('ok', true);
  if p_idempotency_key is not null then
    insert into public.idempotency_keys (key, user_id, action, response)
    values (p_idempotency_key, v_uid, 'attempt_elimination', v_res)
    on conflict (key) do nothing;
  end if;
  return v_res;
end;
$$;

create or replace function public.trigger_sabotage(
  p_room_id uuid,
  p_sabotage_id public.sabotage_id_t,
  p_payload jsonb default '{}'::jsonb,
  p_idempotency_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_room public.rooms%rowtype;
  v_imp public.match_players%rowtype;
  v_imp_sec public.player_secrets%rowtype;
  v_skey public.sabotage_answer_keys%rowtype;
  v_cd int;
  v_dur int;
  v_sab_row_id uuid;
  v_setup jsonb;
  v_res jsonb;
begin
  select * into v_room from public.rooms where id = p_room_id for update;
  if not found or v_room.phase <> 'playing' then
    return jsonb_build_object('ok', false, 'error', 'Sabotagens só podem ser acionadas em exploração.');
  end if;

  if exists (select 1 from public.sabotages where room_id = p_room_id and resolved = false) then
    return jsonb_build_object('ok', false, 'error', 'Já existe uma sabotagem ativa na nave.');
  end if;

  select * into v_imp from public.match_players where room_id = p_room_id and user_id = v_uid;
  if not found or v_imp.status <> 'alive' then
    return jsonb_build_object('ok', false, 'error', 'Apenas um Impostor vivo pode sabotar.');
  end if;
  select * into v_imp_sec from public.player_secrets where player_id = v_imp.id;
  if v_imp_sec.role <> 'impostor' then
    return jsonb_build_object('ok', false, 'error', 'Apenas um Impostor vivo pode sabotar.');
  end if;

  v_cd := coalesce((v_room.config ->> 'sabotageCooldownSeconds')::int, 60);
  if v_imp_sec.last_sabotage_at is not null and clock_timestamp() < v_imp_sec.last_sabotage_at + make_interval(secs => v_cd) then
    return jsonb_build_object('ok', false, 'error', 'Recarga de sabotagem ainda ativa.');
  end if;

  select * into v_skey from public.sabotage_answer_keys where sabotage_id = p_sabotage_id;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'Sabotagem não configurada no servidor.');
  end if;

  -- Validação do microdesafio de sabotagem
  if p_sabotage_id = 'sabotage_cafeteria' then
    if (p_payload ->> 'verdict') <> (v_skey.answer_spec ->> 'impostorSabotageVerdict')
       or (p_payload ->> 'justificationId') <> (v_skey.answer_spec ->> 'impostorSabotageJustificationId') then
      return jsonb_build_object('ok', false, 'error', 'Para sabotar como Impostor, aprove a afirmação falsa fingindo que é Tripulante.');
    end if;
  else
    v_setup := public._validate_panel2x2_setup(p_payload -> 'grid', v_skey.answer_spec);
    if (v_setup ->> 'ok')::boolean then
      return jsonb_build_object('ok', false, 'error', 'Assim você consertou o painel! Para sabotar, misture os andares.');
    end if;
  end if;

  v_dur := coalesce((v_skey.answer_spec ->> 'durationSeconds')::int, 45);
  insert into public.sabotages (room_id, sabotage_id, sector_id, title, expires_at)
  values (
    p_room_id,
    p_sabotage_id,
    v_skey.sector_id,
    case when p_sabotage_id = 'sabotage_cafeteria' then 'Falsa Proporção na Cafeteria' else 'Curto-Circuito na Elétrica' end,
    clock_timestamp() + make_interval(secs => v_dur)
  )
  returning id into v_sab_row_id;

  insert into public.sabotage_audit (sabotage_row_id, room_id, triggered_by_player_id)
  values (v_sab_row_id, p_room_id, v_imp.id);

  update public.player_secrets set last_sabotage_at = clock_timestamp() where player_id = v_imp.id;

  v_res := jsonb_build_object('ok', true);
  if p_idempotency_key is not null then
    insert into public.idempotency_keys (key, user_id, action, response)
    values (p_idempotency_key, v_uid, 'trigger_sabotage', v_res)
    on conflict (key) do nothing;
  end if;
  return v_res;
end;
$$;

create or replace function public.resolve_sabotage(
  p_room_id uuid,
  p_step text,
  p_payload jsonb,
  p_idempotency_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_room public.rooms%rowtype;
  v_me public.match_players%rowtype;
  v_sab public.sabotages%rowtype;
  v_skey public.sabotage_answer_keys%rowtype;
  v_res jsonb;
  v_num numeric;
begin
  select * into v_room from public.rooms where id = p_room_id for update;
  if not found or v_room.phase <> 'playing' then
    return jsonb_build_object('ok', false, 'completed', false, 'message', 'Partida fora de exploração.');
  end if;

  select * into v_me from public.match_players where room_id = p_room_id and user_id = v_uid;
  if not found or v_me.status <> 'alive' then
    return jsonb_build_object('ok', false, 'completed', false, 'message', 'Apenas jogadores vivos podem desarmar sabotagens.');
  end if;

  select * into v_sab from public.sabotages where room_id = p_room_id and resolved = false order by created_at desc limit 1;
  if not found then
    return jsonb_build_object('ok', false, 'completed', false, 'message', 'Nenhuma sabotagem ativa para desarmar.');
  end if;

  if v_me.sector_id <> v_sab.sector_id then
    return jsonb_build_object('ok', false, 'completed', false, 'message', 'Vá até o setor sabotado para realizar o reparo.');
  end if;

  select * into v_skey from public.sabotage_answer_keys where sabotage_id = v_sab.sabotage_id;

  if v_sab.sabotage_id = 'sabotage_cafeteria' then
    if (p_payload ->> 'verdict') = (v_skey.answer_spec ->> 'correctVerdict')
       and (p_payload ->> 'justificationId') = (v_skey.answer_spec ->> 'correctJustificationId') then
      update public.sabotages set resolved = true where id = v_sab.id;
      return jsonb_build_object('ok', true, 'completed', true, 'message', 'Sabotagem na Cafeteria desarmada!');
    end if;
    return jsonb_build_object('ok', false, 'completed', false, 'errorCategory', 'conceito', 'message', 'Identifique o erro como Impostor e escolha a justificativa matemática correta.');
  end if;

  -- sabotage_eletrica (3 etapas no Painel 2x2)
  if p_step = 'panel_setup' then
    return public._validate_panel2x2_setup(p_payload -> 'grid', v_skey.answer_spec) || jsonb_build_object('completed', false);
  elsif p_step = 'panel_multiply' then
    begin v_num := (replace(p_payload ->> 'value', ',', '.'))::numeric; exception when others then v_num := null; end;
    if v_num is not null and abs(v_num - (v_skey.answer_spec ->> 'crossProduct')::numeric) < 0.0001 then
      return jsonb_build_object(
        'ok', true, 'completed', false,
        'crossProduct', (v_skey.answer_spec ->> 'crossProduct')::numeric,
        'divisor', (v_skey.answer_spec ->> 'divisor')::numeric,
        'message', 'Produto correto! Agora divida pelo termo isolado.'
      );
    end if;
    return jsonb_build_object('ok', false, 'completed', false, 'errorCategory', 'multiplicacao', 'message', 'Confira a multiplicação da diagonal cheia.');
  elsif p_step = 'panel_divide' then
    begin v_num := (replace(p_payload ->> 'value', ',', '.'))::numeric; exception when others then v_num := null; end;
    if v_num is not null and abs(v_num - (v_skey.answer_spec ->> 'expectedX')::numeric) < 0.0001 then
      update public.sabotages set resolved = true where id = v_sab.id;
      v_res := jsonb_build_object('ok', true, 'completed', true, 'message', 'Fiação paralela restaurada! Sabotagem desarmada.');
      if p_idempotency_key is not null then
        insert into public.idempotency_keys (key, user_id, action, response)
        values (p_idempotency_key, v_uid, 'resolve_sabotage', v_res)
        on conflict (key) do nothing;
      end if;
      return v_res;
    end if;
    return jsonb_build_object('ok', false, 'completed', false, 'errorCategory', 'divisao', 'message', 'Confira a divisão pelo termo isolado.');
  end if;

  return jsonb_build_object('ok', false, 'completed', false, 'message', 'Etapa inválida.');
end;
$$;

create or replace function public.call_meeting(
  p_room_id uuid,
  p_reason text,
  p_body_id uuid default null,
  p_idempotency_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_room public.rooms%rowtype;
  v_me public.match_players%rowtype;
  v_body public.bodies%rowtype;
  v_disc int;
  v_vote int;
  v_victim text := null;
  v_res jsonb;
  v_cached jsonb;
begin
  if p_idempotency_key is not null then
    select response into v_cached from public.idempotency_keys where key = p_idempotency_key and user_id = v_uid;
    if found then return v_cached; end if;
  end if;

  select * into v_room from public.rooms where id = p_room_id for update;
  if not found or v_room.phase <> 'playing' then
    return jsonb_build_object('ok', false, 'error', 'Reunião só pode ser convocada durante a exploração.');
  end if;

  select * into v_me from public.match_players where room_id = p_room_id and user_id = v_uid;
  if not found or v_me.status <> 'alive' then
    return jsonb_build_object('ok', false, 'error', 'Fantasmas não podem convocar reuniões.');
  end if;

  if p_reason = 'emergency_button' then
    if v_me.sector_id <> 'cafeteria' then
      return jsonb_build_object('ok', false, 'error', 'O botão de emergência fica na Cafeteria.');
    end if;
    if v_me.emergency_calls_used >= 1 then
      return jsonb_build_object('ok', false, 'error', 'Você já utilizou sua Reunião de Emergência nesta partida.');
    end if;
    if exists (select 1 from public.sabotages where room_id = p_room_id and resolved = false) then
      return jsonb_build_object('ok', false, 'error', 'Desarme a sabotagem ativa antes de apertar o botão.');
    end if;
    update public.match_players set emergency_calls_used = emergency_calls_used + 1 where id = v_me.id;
  elsif p_reason = 'body_report' then
    select * into v_body from public.bodies where id = p_body_id and room_id = p_room_id and reported = false;
    if not found or v_body.sector_id <> v_me.sector_id then
      return jsonb_build_object('ok', false, 'error', 'Nenhum colega caído encontrado neste setor para reportar.');
    end if;
    v_victim := v_body.victim_name;
  else
    return jsonb_build_object('ok', false, 'error', 'Motivo de reunião inválido.');
  end if;

  update public.bodies set reported = true where room_id = p_room_id and reported = false;
  update public.sabotages set resolved = true where room_id = p_room_id and resolved = false;
  update public.match_players set sector_id = 'cafeteria', has_voted_current_meeting = false
  where room_id = p_room_id and status = 'alive';

  v_disc := coalesce((v_room.config ->> 'discussionSeconds')::int, 45);
  v_vote := coalesce((v_room.config ->> 'votingSeconds')::int, 30);

  insert into public.meetings (
    room_id, reason, called_by_player_id, called_by_name, victim_name,
    sector_id, started_at, discussion_ends_at, voting_ends_at
  )
  values (
    p_room_id, p_reason, v_me.id, v_me.name, v_victim,
    v_me.sector_id, clock_timestamp(),
    clock_timestamp() + make_interval(secs => v_disc),
    clock_timestamp() + make_interval(secs => v_disc + v_vote)
  );

  update public.rooms set phase = 'meeting_discussion', updated_at = now() where id = p_room_id;

  v_res := jsonb_build_object('ok', true);
  if p_idempotency_key is not null then
    insert into public.idempotency_keys (key, user_id, action, response)
    values (p_idempotency_key, v_uid, 'call_meeting', v_res)
    on conflict (key) do nothing;
  end if;
  return v_res;
end;
$$;

create or replace function public.send_meeting_chat(
  p_room_id uuid,
  p_body text,
  p_channel public.chat_channel_t default 'meeting_alive'
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_room public.rooms%rowtype;
  v_me public.match_players%rowtype;
  v_sec public.player_secrets%rowtype;
  v_meeting public.meetings%rowtype;
  v_clean text := left(trim(coalesce(p_body, '')), 180);
  v_msg_id uuid;
begin
  select * into v_room from public.rooms where id = p_room_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'Sala não encontrada.');
  end if;

  select * into v_me from public.match_players where room_id = p_room_id and user_id = v_uid;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'Jogador não encontrado.');
  end if;

  if p_channel = 'ghost' then
    if v_me.status = 'alive' then
      return jsonb_build_object('ok', false, 'error', 'Jogadores vivos não podem enviar no canal de fantasmas.');
    end if;
  else
    if v_room.phase not in ('meeting_discussion', 'meeting_voting') then
      return jsonb_build_object('ok', false, 'error', 'O chat só é liberado durante reuniões.');
    end if;
    if not coalesce((v_room.config ->> 'chatEnabledInMeetings')::boolean, true) then
      return jsonb_build_object('ok', false, 'error', 'Modo Discussão Oral ativo (chat desativado).');
    end if;
    if v_me.status <> 'alive' then
      return jsonb_build_object('ok', false, 'error', 'Fantasmas conversam apenas no canal de fantasmas.');
    end if;
  end if;

  if char_length(v_clean) < 1 then
    return jsonb_build_object('ok', false, 'error', 'Mensagem vazia.');
  end if;

  select * into v_sec from public.player_secrets where player_id = v_me.id;
  if v_sec.last_chat_at is not null and clock_timestamp() - v_sec.last_chat_at < interval '3 seconds' then
    return jsonb_build_object('ok', false, 'error', 'Aguarde 3s antes de enviar outra mensagem.');
  end if;

  select * into v_meeting from public.meetings where room_id = p_room_id and closed = false order by started_at desc limit 1;

  insert into public.meeting_messages (room_id, meeting_id, sender_id, sender_name, suit_color_id, channel, body)
  values (p_room_id, v_meeting.id, v_me.id, v_me.name, v_me.suit_color_id, p_channel, v_clean)
  returning id into v_msg_id;

  update public.player_secrets set last_chat_at = clock_timestamp() where player_id = v_me.id;

  return jsonb_build_object('ok', true, 'messageId', v_msg_id);
end;
$$;

create or replace function public.advance_meeting_to_voting(p_room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_room public.rooms%rowtype;
begin
  if not public.is_room_member(p_room_id) then
    return jsonb_build_object('ok', false, 'error', 'Sem permissão.');
  end if;
  select * into v_room from public.rooms where id = p_room_id for update;
  if not found or v_room.phase <> 'meeting_discussion' then
    return jsonb_build_object('ok', true);
  end if;
  update public.rooms set phase = 'meeting_voting', updated_at = now() where id = p_room_id;
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.finalize_voting(p_room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_room public.rooms%rowtype;
  v_meeting public.meetings%rowtype;
  v_top_key text := null;
  v_top_votes int := 0;
  v_tie boolean := false;
  v_rec record;
  v_ejected public.match_players%rowtype;
  v_ejected_role public.player_role_t := null;
  v_reveal boolean;
  v_reason text := 'Ninguém foi ejetado (empate).';
begin
  if not public.is_room_member(p_room_id) then
    return jsonb_build_object('ok', false, 'error', 'Sem permissão.');
  end if;

  select * into v_room from public.rooms where id = p_room_id for update;
  if not found or v_room.phase <> 'meeting_voting' then
    return jsonb_build_object('ok', true);
  end if;

  select * into v_meeting from public.meetings where room_id = p_room_id and closed = false order by started_at desc limit 1;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'Nenhuma reunião ativa.');
  end if;

  for v_rec in
    select
      case when mv.is_skip then 'skip' else mv.target_player_id::text end as candidate,
      count(*)::int as total
    from public.meeting_votes mv
    join public.match_players mp on mp.id = mv.voter_id
    where mv.meeting_id = v_meeting.id and mp.status = 'alive'
    group by 1
    order by total desc
  loop
    if v_rec.total > v_top_votes then
      v_top_votes := v_rec.total;
      v_top_key := v_rec.candidate;
      v_tie := false;
    elsif v_rec.total = v_top_votes then
      v_tie := true;
    end if;
  end loop;

  v_reveal := coalesce((v_room.config ->> 'revealRoleOnEject')::boolean, true);

  if v_top_votes > 0 and not v_tie and v_top_key = 'skip' then
    v_reason := 'A tripulação decidiu pular a votação. Ninguém foi ejetado.';
  elsif v_top_votes > 0 and not v_tie and v_top_key is not null then
    select * into v_ejected from public.match_players where id = v_top_key::uuid and room_id = p_room_id;
    if found then
      update public.match_players set status = 'ejected' where id = v_ejected.id;
      if v_reveal then
        select role into v_ejected_role from public.player_secrets where player_id = v_ejected.id;
        v_reason := format('%s foi ejetado! Papel revelado: %s.', v_ejected.name, case when v_ejected_role = 'impostor' then 'IMPOSTOR' else 'TRIPULANTE' end);
      else
        v_reason := format('%s foi ejetado! (Papéis ocultos até o fim.)', v_ejected.name);
      end if;
    end if;
  end if;

  update public.meetings
  set ejection_result = jsonb_build_object(
    'ejectedPlayerId', case when v_ejected.id is not null then v_ejected.id::text else null end,
    'ejectedPlayerName', v_ejected.name,
    'revealedRole', v_ejected_role,
    'reasonText', v_reason
  )
  where id = v_meeting.id;

  update public.rooms set phase = 'ejection', updated_at = now() where id = p_room_id;
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.cast_vote(
  p_room_id uuid,
  p_target_player_id uuid default null,
  p_is_skip boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_room public.rooms%rowtype;
  v_me public.match_players%rowtype;
  v_meeting public.meetings%rowtype;
  v_alive_count int;
  v_vote_count int;
begin
  select * into v_room from public.rooms where id = p_room_id for update;
  if not found or v_room.phase <> 'meeting_voting' then
    return jsonb_build_object('ok', false, 'error', 'A votação ainda não está aberta.');
  end if;

  select * into v_me from public.match_players where room_id = p_room_id and user_id = v_uid;
  if not found or v_me.status <> 'alive' then
    return jsonb_build_object('ok', false, 'error', 'Apenas jogadores vivos podem votar.');
  end if;

  if not p_is_skip then
    if not exists (
      select 1 from public.match_players
      where id = p_target_player_id and room_id = p_room_id and status = 'alive'
    ) then
      return jsonb_build_object('ok', false, 'error', 'Só é possível votar em jogadores vivos.');
    end if;
  end if;

  select * into v_meeting from public.meetings where room_id = p_room_id and closed = false order by started_at desc limit 1;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'Nenhuma reunião ativa.');
  end if;

  insert into public.meeting_votes (meeting_id, room_id, voter_id, target_player_id, is_skip)
  values (v_meeting.id, p_room_id, v_me.id, case when p_is_skip then null else p_target_player_id end, p_is_skip)
  on conflict (meeting_id, voter_id) do update set
    target_player_id = excluded.target_player_id,
    is_skip = excluded.is_skip,
    cast_at = clock_timestamp();

  update public.match_players set has_voted_current_meeting = true where id = v_me.id;

  select count(*)::int into v_alive_count from public.match_players where room_id = p_room_id and status = 'alive';
  select count(*)::int into v_vote_count from public.meeting_votes where meeting_id = v_meeting.id;

  if v_vote_count >= v_alive_count then
    perform public.finalize_voting(p_room_id);
  end if;

  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.resume_after_ejection(p_room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_room public.rooms%rowtype;
  v_ended boolean;
begin
  if not public.is_room_member(p_room_id) then
    return jsonb_build_object('ok', false, 'error', 'Sem permissão.');
  end if;

  select * into v_room from public.rooms where id = p_room_id for update;
  if not found or v_room.phase <> 'ejection' then
    return jsonb_build_object('ok', true);
  end if;

  update public.meetings set closed = true where room_id = p_room_id and closed = false;
  update public.match_players set has_voted_current_meeting = false where room_id = p_room_id;

  v_ended := public._evaluate_match_victory(p_room_id, false);
  if not v_ended then
    update public.rooms set phase = 'playing', updated_at = now() where id = p_room_id;
  end if;

  return jsonb_build_object('ok', true);
end;
$$;

-- Transições idempotentes guiadas pelos deadlines do relógio do Postgres
create or replace function public.tick_room_phase(p_room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_room public.rooms%rowtype;
  v_sab public.sabotages%rowtype;
  v_meeting public.meetings%rowtype;
begin
  if not public.is_room_member(p_room_id) then
    return jsonb_build_object('ok', false);
  end if;

  select * into v_room from public.rooms where id = p_room_id for update;
  if not found then
    return jsonb_build_object('ok', false);
  end if;

  if v_room.phase = 'role_reveal' and v_room.started_at is not null and clock_timestamp() >= v_room.started_at + interval '6 seconds' then
    update public.rooms set phase = 'playing', updated_at = now() where id = p_room_id;
  elsif v_room.phase = 'playing' and coalesce((v_room.config ->> 'sabotageCanWin')::boolean, true) then
    select * into v_sab from public.sabotages where room_id = p_room_id and resolved = false order by created_at desc limit 1;
    if found and clock_timestamp() >= v_sab.expires_at then
      perform public._evaluate_match_victory(p_room_id, true);
    end if;
  elsif v_room.phase = 'meeting_discussion' then
    select * into v_meeting from public.meetings where room_id = p_room_id and closed = false order by started_at desc limit 1;
    if found and clock_timestamp() >= v_meeting.discussion_ends_at then
      update public.rooms set phase = 'meeting_voting', updated_at = now() where id = p_room_id;
    end if;
  elsif v_room.phase = 'meeting_voting' then
    select * into v_meeting from public.meetings where room_id = p_room_id and closed = false order by started_at desc limit 1;
    if found and clock_timestamp() >= v_meeting.voting_ends_at then
      perform public.finalize_voting(p_room_id);
    end if;
  end if;

  return jsonb_build_object('ok', true);
end;
$$;

-- Permissões de execução estritas
revoke all on function public._module_meta(text) from public;
revoke all on function public._validate_panel2x2_setup(jsonb, jsonb) from public;
revoke all on function public._evaluate_match_victory(uuid, boolean) from public;
revoke all on function public.create_room(text) from public;
revoke all on function public.delete_room(uuid) from public;
revoke all on function public.update_room_config(uuid, jsonb) from public;
revoke all on function public.start_match(uuid) from public;
revoke all on function public.reset_room_to_lobby(uuid) from public;
revoke all on function public.join_room_by_code(text, text, text) from public;
revoke all on function public.finish_role_reveal(uuid) from public;
revoke all on function public.move_sector(uuid, public.sector_id_t) from public;
revoke all on function public.validate_task_step(uuid, text, text, jsonb, text) from public;
revoke all on function public.attempt_elimination(uuid, uuid, text) from public;
revoke all on function public.trigger_sabotage(uuid, public.sabotage_id_t, jsonb, text) from public;
revoke all on function public.resolve_sabotage(uuid, text, jsonb, text) from public;
revoke all on function public.call_meeting(uuid, text, uuid, text) from public;
revoke all on function public.send_meeting_chat(uuid, text, public.chat_channel_t) from public;
revoke all on function public.advance_meeting_to_voting(uuid) from public;
revoke all on function public.finalize_voting(uuid) from public;
revoke all on function public.cast_vote(uuid, uuid, boolean) from public;
revoke all on function public.resume_after_ejection(uuid) from public;
revoke all on function public.tick_room_phase(uuid) from public;

grant execute on function public.create_room(text) to authenticated;
grant execute on function public.delete_room(uuid) to authenticated;
grant execute on function public.update_room_config(uuid, jsonb) to authenticated;
grant execute on function public.start_match(uuid) to authenticated;
grant execute on function public.reset_room_to_lobby(uuid) to authenticated;
grant execute on function public.join_room_by_code(text, text, text) to authenticated;
grant execute on function public.finish_role_reveal(uuid) to authenticated;
grant execute on function public.move_sector(uuid, public.sector_id_t) to authenticated;
grant execute on function public.validate_task_step(uuid, text, text, jsonb, text) to authenticated;
grant execute on function public.attempt_elimination(uuid, uuid, text) to authenticated;
grant execute on function public.trigger_sabotage(uuid, public.sabotage_id_t, jsonb, text) to authenticated;
grant execute on function public.resolve_sabotage(uuid, text, jsonb, text) to authenticated;
grant execute on function public.call_meeting(uuid, text, uuid, text) to authenticated;
grant execute on function public.send_meeting_chat(uuid, text, public.chat_channel_t) to authenticated;
grant execute on function public.advance_meeting_to_voting(uuid) to authenticated;
grant execute on function public.finalize_voting(uuid) to authenticated;
grant execute on function public.cast_vote(uuid, uuid, boolean) to authenticated;
grant execute on function public.resume_after_ejection(uuid) to authenticated;
grant execute on function public.tick_room_phase(uuid) to authenticated;

-- >>> SEÇÃO 5/10: 0005_teacher_panel_and_telao.sql <<<
-- Etapa 4 · Passo 4.1: Painel de Comando Privado do Professor + Telão Público (Sem Spoilers) + Log de Auditoria
-- Regras:
--   1. Toda ação docente exige public.is_authenticated_teacher() (allowlist privada) e grava em teacher_audit_logs.
--   2. teacher_audit_logs é 100% invisível para anon/authenticated (nem SELECT nem escrita direta).
--   3. get_telao_public_snapshot NUNCA inclui papéis por jogador, atribuição de kill, nomes em erros ou gabaritos.

-- =============================================================================
-- 1. EXTENSÃO DE COLUNAS E NOVA TABELA PRIVADA (20ª TABELA PUBLIC.*)
-- =============================================================================
alter table public.rooms
  add column if not exists is_paused boolean not null default false,
  add column if not exists paused_at timestamptz,
  add column if not exists join_locked boolean not null default false,
  add column if not exists code_hidden boolean not null default false,
  add column if not exists broadcast_message text,
  add column if not exists broadcast_show_on_telao boolean not null default true,
  add column if not exists broadcast_sent_at timestamptz;

alter table public.match_players
  add column if not exists is_absent boolean not null default false,
  add column if not exists replaceable boolean not null default false;

create table if not exists public.teacher_audit_logs (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references auth.users(id) on delete cascade,
  room_id uuid references public.rooms(id) on delete set null,
  target_player_id uuid,
  action text not null,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_teacher_audit_teacher_time
  on public.teacher_audit_logs(teacher_id, created_at desc);

revoke insert, update, delete on public.teacher_audit_logs from anon, authenticated;
revoke select on public.teacher_audit_logs from anon, authenticated;
alter table public.teacher_audit_logs enable row level security;

-- Helper privado para registrar auditoria docente
create or replace function public._log_teacher_audit(
  p_action text,
  p_room_id uuid default null,
  p_target_player_id uuid default null,
  p_details jsonb default '{}'::jsonb
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  insert into public.teacher_audit_logs (teacher_id, room_id, target_player_id, action, details)
  values (auth.uid(), p_room_id, p_target_player_id, p_action, coalesce(p_details, '{}'::jsonb));
end;
$$;

-- =============================================================================
-- 2. ATUALIZAÇÃO DE join_room_by_code (RESPEITA join_locked E VAGA SUBSTITUÍVEL)
-- =============================================================================
create or replace function public.join_room_by_code(
  p_code text,
  p_name text,
  p_suit_color_id text default 'terracota'
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_room public.rooms%rowtype;
  v_existing public.match_players%rowtype;
  v_clean_name text := left(trim(coalesce(p_name, '')), 22);
  v_count int;
  v_suit text := trim(coalesce(p_suit_color_id, 'terracota'));
  v_suits text[] := array['terracota','laranja','ouro','ocre','esmeralda','pinho','ciano','ceu','oceano','ameixa','coral','bronze','grafite','prata','marfim'];
  v_s text;
  v_player_id uuid;
  v_imp int;
begin
  if v_uid is null then
    raise exception 'Sessão autenticada obrigatória.';
  end if;

  select * into v_room
  from public.rooms
  where upper(code) = upper(trim(coalesce(p_code, '')))
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'Nenhuma sala encontrada com este código.');
  end if;

  -- Reconexão transparente se este auth.uid() já pertence à sala
  select * into v_existing
  from public.match_players
  where room_id = v_room.id and user_id = v_uid;

  if found then
    update public.match_players
    set connection_status = 'online', is_absent = false, replaceable = false
    where id = v_existing.id;
    return jsonb_build_object('ok', true, 'roomId', v_room.id, 'playerId', v_existing.id, 'reconnected', true);
  end if;

  -- Substituição autorizada pelo professor (novo Chromebook assume a vaga pelo nome)
  if char_length(v_clean_name) >= 2 then
    select * into v_existing
    from public.match_players
    where room_id = v_room.id
      and replaceable = true
      and lower(name) = lower(v_clean_name)
    limit 1;

    if found then
      update public.match_players
      set user_id = v_uid, connection_status = 'online', is_absent = false, replaceable = false
      where id = v_existing.id;
      return jsonb_build_object('ok', true, 'roomId', v_room.id, 'playerId', v_existing.id, 'reconnected', true);
    end if;
  end if;

  if v_room.join_locked then
    return jsonb_build_object('ok', false, 'error', 'A entrada nesta equipe foi travada pelo professor.');
  end if;

  if v_room.phase <> 'lobby' then
    return jsonb_build_object('ok', false, 'error', 'Esta sala já está em partida. Aguarde a próxima rodada.');
  end if;

  if char_length(v_clean_name) < 2 then
    return jsonb_build_object('ok', false, 'error', 'Informe um nome com pelo menos 2 letras.');
  end if;

  select count(*)::int into v_count from public.match_players where room_id = v_room.id;
  if v_count >= 15 then
    return jsonb_build_object('ok', false, 'error', 'Sala lotada (15/15 jogadores).');
  end if;

  if exists (
    select 1 from public.match_players
    where room_id = v_room.id and lower(name) = lower(v_clean_name)
  ) then
    return jsonb_build_object('ok', false, 'error', 'Já existe um jogador com esse nome nesta sala.');
  end if;

  if not (v_suit = any(v_suits)) or exists (
    select 1 from public.match_players where room_id = v_room.id and suit_color_id = v_suit
  ) then
    foreach v_s in array v_suits loop
      if not exists (select 1 from public.match_players where room_id = v_room.id and suit_color_id = v_s) then
        v_suit := v_s;
        exit;
      end if;
    end loop;
  end if;

  insert into public.match_players (room_id, user_id, name, suit_color_id)
  values (v_room.id, v_uid, v_clean_name, v_suit)
  returning id into v_player_id;

  v_count := v_count + 1;
  v_imp := case when v_count >= 13 then 3 when v_count >= 8 then 2 else 1 end;
  update public.rooms
  set
    config = jsonb_set(v_room.config, '{impostorCount}', to_jsonb(v_imp)),
    updated_at = now()
  where id = v_room.id;

  return jsonb_build_object('ok', true, 'roomId', v_room.id, 'playerId', v_player_id, 'reconnected', false);
end;
$$;

-- =============================================================================
-- 3. TELÃO PÚBLICO SEM SPOILERS (ZERO ROLES, ZERO KILLERS, ZERO ERROS POR ALUNO)
-- =============================================================================
create or replace function public.get_telao_public_snapshot(p_hub_id uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_hub public.hubs%rowtype;
  v_rooms jsonb;
  v_topics jsonb;
  v_events jsonb;
  v_broadcast jsonb := null;
begin
  if not public.is_authenticated_teacher() then
    raise exception 'Apenas o professor autenticado pode consultar o Telão da turma.';
  end if;

  if p_hub_id is not null then
    select * into v_hub from public.hubs where id = p_hub_id and teacher_id = v_uid;
  else
    select * into v_hub from public.hubs where teacher_id = v_uid order by created_at asc limit 1;
  end if;

  if not found then
    insert into public.hubs (teacher_id, title)
    values (v_uid, 'Turma Operação Nave Skeld')
    returning * into v_hub;
  end if;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'roomId', r.id,
        'label', r.label,
        'code', case when r.code_hidden then 'OCULTO' else r.code end,
        'codeHidden', r.code_hidden,
        'phase', r.phase,
        'isPaused', r.is_paused,
        'missionModule', coalesce(r.config ->> 'missionModule', 'completa'),
        'completedTaskBlocks', r.completed_task_blocks,
        'totalTaskBlocks', r.total_task_blocks,
        'playerCount', (select count(*)::int from public.match_players mp where mp.room_id = r.id),
        'livingCrewCount', (
          select count(*)::int
          from public.match_players mp
          join public.player_secrets ps on ps.player_id = mp.id
          where mp.room_id = r.id and mp.status = 'alive' and ps.role = 'crewmate'
        ),
        'impostorsRemaining', (
          select count(*)::int
          from public.match_players mp
          join public.player_secrets ps on ps.player_id = mp.id
          where mp.room_id = r.id and mp.status = 'alive' and ps.role = 'impostor'
        ),
        'eliminatedCount', (
          select count(*)::int from public.match_players mp
          where mp.room_id = r.id and mp.status = 'ghost'
        ),
        'ejectedCount', (
          select count(*)::int from public.match_players mp
          where mp.room_id = r.id and mp.status = 'ejected'
        ),
        'meetingsHeld', (
          select count(*)::int from public.meetings m where m.room_id = r.id
        ),
        'winner', r.winner,
        'victoryReason', r.victory_reason,
        'startedAt', case when r.started_at is null then null else (extract(epoch from r.started_at) * 1000)::bigint end,
        'activeSabotage', (
          select jsonb_build_object(
            'id', s.sabotage_id,
            'sectorId', s.sector_id,
            'title', s.title,
            'expiresAt', (extract(epoch from s.expires_at) * 1000)::bigint
          )
          from public.sabotages s
          where s.room_id = r.id and s.resolved = false
          order by s.created_at desc
          limit 1
        )
      )
      order by r.label asc, r.id asc
    ),
    '[]'::jsonb
  )
  into v_rooms
  from public.rooms r
  where r.hub_id = v_hub.id;

  -- Acurácia agregada por conteúdo matemático da turma INTEIRA (zero nomes individuais)
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'mathTopic', t.math_topic,
        'attempts', t.attempts,
        'correct', t.correct,
        'accuracyPct', case when t.attempts > 0 then round((t.correct::numeric / t.attempts) * 100)::int else 0 end
      )
      order by t.attempts desc, t.math_topic asc
    ),
    '[]'::jsonb
  )
  into v_topics
  from (
    select
      l.math_topic,
      count(*)::int as attempts,
      count(*) filter (where l.is_correct)::int as correct
    from public.task_attempt_logs l
    join public.rooms r on r.id = l.room_id
    where r.hub_id = v_hub.id
    group by l.math_topic
  ) t;

  -- Faixa de eventos agregados SEM spoilers (sem nome de autor de kill ou papel secreto oculto)
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', ev.id,
        'roomId', ev.room_id,
        'roomLabel', ev.room_label,
        'tone', ev.tone,
        'text', ev.text,
        'timestamp', ev.ts
      )
      order by ev.ts desc
    ),
    '[]'::jsonb
  )
  into v_events
  from (
    select
      m.id,
      r.id as room_id,
      r.label as room_label,
      'warning'::text as tone,
      case
        when m.reason = 'body_report' then format('Corpo reportado em %s!', r.label)
        else format('Reunião de emergência na %s!', r.label)
      end as text,
      (extract(epoch from m.started_at) * 1000)::bigint as ts
    from public.meetings m
    join public.rooms r on r.id = m.room_id
    where r.hub_id = v_hub.id
    union all
    select
      s.id,
      r.id as room_id,
      r.label as room_label,
      case when s.resolved then 'success' else 'danger' end as tone,
      case
        when s.resolved then format('%s conteve %s!', r.label, s.title)
        else format('Sabotagem em %s: %s!', r.label, s.title)
      end as text,
      (extract(epoch from s.created_at) * 1000)::bigint as ts
    from public.sabotages s
    join public.rooms r on r.id = s.room_id
    where r.hub_id = v_hub.id
    order by ts desc
    limit 16
  ) ev;

  select jsonb_build_object(
    'text', r.broadcast_message,
    'sentAt', (extract(epoch from r.broadcast_sent_at) * 1000)::bigint
  )
  into v_broadcast
  from public.rooms r
  where r.hub_id = v_hub.id
    and r.broadcast_show_on_telao = true
    and r.broadcast_message is not null
    and char_length(trim(r.broadcast_message)) > 0
  order by r.broadcast_sent_at desc nulls last
  limit 1;

  return jsonb_build_object(
    'ok', true,
    'serverNow', (extract(epoch from clock_timestamp()) * 1000)::bigint,
    'hubId', v_hub.id,
    'title', v_hub.title,
    'broadcast', v_broadcast,
    'rooms', v_rooms,
    'topics', v_topics,
    'events', v_events
  );
end;
$$;

-- =============================================================================
-- 4. PAINEL DE COMANDO PRIVADO DO PROFESSOR (VISÃO COMPLETA + AÇÕES AUDITADAS)
-- =============================================================================
create or replace function public.teacher_get_command_snapshot()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_hub public.hubs%rowtype;
  v_rooms jsonb;
  v_audits jsonb;
begin
  if not public.is_authenticated_teacher() then
    raise exception 'Acesso restrito ao professor autorizado.';
  end if;

  select * into v_hub from public.hubs where teacher_id = v_uid order by created_at asc limit 1;
  if not found then
    insert into public.hubs (teacher_id, title)
    values (v_uid, 'Turma Operação Nave Skeld')
    returning * into v_hub;
  end if;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'roomId', r.id,
        'code', r.code,
        'label', r.label,
        'phase', r.phase,
        'isPaused', r.is_paused,
        'joinLocked', r.join_locked,
        'codeHidden', r.code_hidden,
        'broadcastMessage', r.broadcast_message,
        'config', r.config,
        'completedTaskBlocks', r.completed_task_blocks,
        'totalTaskBlocks', r.total_task_blocks,
        'winner', r.winner,
        'victoryReason', r.victory_reason,
        'startedAt', case when r.started_at is null then null else (extract(epoch from r.started_at) * 1000)::bigint end,
        'activeSabotage', (
          select jsonb_build_object(
            'id', s.sabotage_id,
            'sectorId', s.sector_id,
            'title', s.title,
            'expiresAt', (extract(epoch from s.expires_at) * 1000)::bigint
          )
          from public.sabotages s where s.room_id = r.id and s.resolved = false limit 1
        ),
        'players', coalesce((
          select jsonb_agg(
            jsonb_build_object(
              'id', mp.id,
              'name', mp.name,
              'suitColorId', mp.suit_color_id,
              'sectorId', mp.sector_id,
              'status', mp.status,
              'connectionStatus', mp.connection_status,
              'isAbsent', mp.is_absent,
              'replaceable', mp.replaceable,
              'role', ps.role,
              'creditedTasks', (
                select count(*)::int from public.credited_player_tasks cpt
                where cpt.room_id = r.id and cpt.player_id = mp.id
              )
            )
            order by mp.joined_at asc
          )
          from public.match_players mp
          left join public.player_secrets ps on ps.player_id = mp.id
          where mp.room_id = r.id
        ), '[]'::jsonb)
      )
      order by r.label asc, r.id asc
    ),
    '[]'::jsonb
  )
  into v_rooms
  from public.rooms r
  where r.hub_id = v_hub.id;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', a.id,
        'action', a.action,
        'roomId', a.room_id,
        'details', a.details,
        'timestamp', (extract(epoch from a.created_at) * 1000)::bigint
      )
      order by a.created_at desc
    ),
    '[]'::jsonb
  )
  into v_audits
  from (
    select id, action, room_id, details, created_at
    from public.teacher_audit_logs
    where teacher_id = v_uid
    order by created_at desc
    limit 20
  ) a;

  return jsonb_build_object(
    'ok', true,
    'serverNow', (extract(epoch from clock_timestamp()) * 1000)::bigint,
    'hubId', v_hub.id,
    'rooms', v_rooms,
    'auditLogs', v_audits
  );
end;
$$;

-- Helper interno para alocar cor disponível na sala destino
create or replace function public._pick_free_suit(p_room_id uuid, p_preferred text)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_suits text[] := array['terracota','laranja','ouro','ocre','esmeralda','pinho','ciano','ceu','oceano','ameixa','coral','bronze','grafite','prata','marfim'];
  v_s text;
begin
  if not exists (select 1 from public.match_players where room_id = p_room_id and suit_color_id = p_preferred) then
    return p_preferred;
  end if;
  foreach v_s in array v_suits loop
    if not exists (select 1 from public.match_players where room_id = p_room_id and suit_color_id = v_s) then
      return v_s;
    end if;
  end loop;
  return p_preferred;
end;
$$;

-- Mover aluno entre equipes com travas de integridade
create or replace function public.teacher_move_student(
  p_player_id uuid,
  p_target_room_id uuid,
  p_confirm_in_match boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_player public.match_players%rowtype;
  v_secret public.player_secrets%rowtype;
  v_src public.rooms%rowtype;
  v_dst public.rooms%rowtype;
  v_dst_count int;
  v_src_imp_after int;
  v_dst_imp_after int;
  v_src_crew_after int;
  v_new_suit text;
begin
  if not public.is_authenticated_teacher() then
    raise exception 'Acesso restrito ao professor autorizado.';
  end if;

  select * into v_player from public.match_players where id = p_player_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'Aluno não encontrado.');
  end if;

  if v_player.room_id = p_target_room_id then
    return jsonb_build_object('ok', true, 'note', 'Aluno já pertence a esta sala.');
  end if;

  select * into v_src from public.rooms where id = v_player.room_id and teacher_id = v_uid for update;
  select * into v_dst from public.rooms where id = p_target_room_id and teacher_id = v_uid for update;
  if v_src.id is null or v_dst.id is null then
    return jsonb_build_object('ok', false, 'error', 'Sala de origem ou destino inválida.');
  end if;

  select count(*)::int into v_dst_count from public.match_players where room_id = v_dst.id;
  if v_dst_count >= 15 then
    return jsonb_build_object('ok', false, 'error', 'Sala de destino está lotada (15/15).');
  end if;

  if exists (select 1 from public.match_players where room_id = v_dst.id and user_id = v_player.user_id) then
    return jsonb_build_object('ok', false, 'error', 'Este aluno já possui registro na sala de destino.');
  end if;

  if v_src.phase <> 'lobby' or v_dst.phase <> 'lobby' then
    if not p_confirm_in_match then
      return jsonb_build_object('ok', false, 'error', 'Confirme a movimentação em partida em andamento.');
    end if;
    if v_src.phase in ('meeting_discussion', 'meeting_voting', 'ejection')
       or v_dst.phase in ('meeting_discussion', 'meeting_voting', 'ejection') then
      return jsonb_build_object('ok', false, 'error', 'Não é permitido mover durante reunião ou votação.');
    end if;

    select * into v_secret from public.player_secrets where player_id = v_player.id;
    if v_secret.role = 'impostor' and v_player.status = 'alive' then
      select count(*)::int into v_src_imp_after
      from public.match_players mp join public.player_secrets ps on ps.player_id = mp.id
      where mp.room_id = v_src.id and mp.id <> v_player.id and mp.status = 'alive' and ps.role = 'impostor';
      if v_src_imp_after < 1 then
        return jsonb_build_object('ok', false, 'error', 'Mover o último impostor vivo encerraria a sala de origem.');
      end if;
    end if;

    select count(*)::int into v_src_crew_after
    from public.match_players mp join public.player_secrets ps on ps.player_id = mp.id
    where mp.room_id = v_src.id and mp.id <> v_player.id and mp.status = 'alive' and ps.role = 'crewmate';
    if v_src.phase = 'playing' and v_src_crew_after < 1 then
      return jsonb_build_object('ok', false, 'error', 'A sala de origem precisa manter ao menos 1 tripulante vivo.');
    end if;
  end if;

  v_new_suit := public._pick_free_suit(v_dst.id, v_player.suit_color_id);

  update public.match_players
  set room_id = v_dst.id,
      suit_color_id = v_new_suit,
      sector_id = 'cafeteria',
      has_voted_current_meeting = false
  where id = v_player.id;

  update public.player_secrets
  set room_id = v_dst.id
  where player_id = v_player.id;

  perform public._log_teacher_audit('move_student', v_dst.id, v_player.id, jsonb_build_object('fromRoomId', v_src.id, 'toRoomId', v_dst.id, 'inMatch', v_src.phase <> 'lobby'));
  return jsonb_build_object('ok', true, 'newSuitColorId', v_new_suit);
end;
$$;

-- Trocar dois alunos entre duas salas
create or replace function public.teacher_swap_students(
  p_player_a_id uuid,
  p_player_b_id uuid,
  p_confirm_in_match boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_a public.match_players%rowtype;
  v_b public.match_players%rowtype;
  v_sa public.player_secrets%rowtype;
  v_sb public.player_secrets%rowtype;
  v_ra public.rooms%rowtype;
  v_rb public.rooms%rowtype;
  v_suit_a text;
  v_suit_b text;
begin
  if not public.is_authenticated_teacher() then
    raise exception 'Acesso restrito ao professor autorizado.';
  end if;

  if p_player_a_id = p_player_b_id then
    return jsonb_build_object('ok', false, 'error', 'Selecione dois alunos diferentes para trocar.');
  end if;

  select * into v_a from public.match_players where id = p_player_a_id for update;
  select * into v_b from public.match_players where id = p_player_b_id for update;
  if not found or v_a.id is null or v_b.id is null then
    return jsonb_build_object('ok', false, 'error', 'Um dos alunos não foi encontrado.');
  end if;

  if v_a.room_id = v_b.room_id then
    return jsonb_build_object('ok', false, 'error', 'Os dois alunos já estão na mesma equipe.');
  end if;

  select * into v_ra from public.rooms where id = v_a.room_id and teacher_id = v_uid for update;
  select * into v_rb from public.rooms where id = v_b.room_id and teacher_id = v_uid for update;
  if v_ra.id is null or v_rb.id is null then
    return jsonb_build_object('ok', false, 'error', 'Acesso negado às salas informadas.');
  end if;

  if (v_ra.phase <> 'lobby' or v_rb.phase <> 'lobby') then
    if not p_confirm_in_match then
      return jsonb_build_object('ok', false, 'error', 'Confirme a troca em partida em andamento.');
    end if;
    if v_ra.phase in ('meeting_discussion', 'meeting_voting', 'ejection')
       or v_rb.phase in ('meeting_discussion', 'meeting_voting', 'ejection') then
      return jsonb_build_object('ok', false, 'error', 'Troca bloqueada durante reunião/votação.');
    end if;
    select * into v_sa from public.player_secrets where player_id = v_a.id;
    select * into v_sb from public.player_secrets where player_id = v_b.id;
    if v_sa.role is distinct from v_sb.role then
      return jsonb_build_object('ok', false, 'error', 'Em partida, só é permitido trocar alunos com o mesmo papel para manter o equilíbrio de Impostores.');
    end if;
  end if;

  -- Evita colisão temporária de unique(room_id, suit_color_id) e unique(room_id, user_id)
  if exists (select 1 from public.match_players where room_id = v_rb.id and user_id = v_a.user_id)
     or exists (select 1 from public.match_players where room_id = v_ra.id and user_id = v_b.user_id) then
    return jsonb_build_object('ok', false, 'error', 'Um dos alunos já está registrado na outra sala.');
  end if;

  v_suit_a := v_b.suit_color_id;
  v_suit_b := v_a.suit_color_id;

  update public.match_players set suit_color_id = '__swap_tmp_' || id::text where id in (v_a.id, v_b.id);
  update public.match_players set room_id = v_rb.id, suit_color_id = v_suit_a, sector_id = 'cafeteria' where id = v_a.id;
  update public.match_players set room_id = v_ra.id, suit_color_id = v_suit_b, sector_id = 'cafeteria' where id = v_b.id;
  update public.player_secrets set room_id = v_rb.id where player_id = v_a.id;
  update public.player_secrets set room_id = v_ra.id where player_id = v_b.id;

  perform public._log_teacher_audit('swap_students', v_ra.id, v_a.id, jsonb_build_object('playerA', v_a.id, 'playerB', v_b.id, 'roomA', v_ra.id, 'roomB', v_rb.id));
  return jsonb_build_object('ok', true);
end;
$$;

-- Gestão individual de aluno pelo professor (rename, kick, set_absent, set_suit, replace)
create or replace function public.teacher_manage_student(
  p_player_id uuid,
  p_action text,
  p_payload jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_player public.match_players%rowtype;
  v_room public.rooms%rowtype;
  v_new_name text;
  v_new_suit text;
  v_mode text;
begin
  if not public.is_authenticated_teacher() then
    raise exception 'Acesso restrito ao professor autorizado.';
  end if;

  select * into v_player from public.match_players where id = p_player_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'Aluno não encontrado.');
  end if;

  select * into v_room from public.rooms where id = v_player.room_id and teacher_id = v_uid for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'Sala não pertence a este professor.');
  end if;

  case p_action
    when 'rename' then
      v_new_name := left(trim(coalesce(p_payload ->> 'name', '')), 22);
      if char_length(v_new_name) < 2 then
        return jsonb_build_object('ok', false, 'error', 'Nome deve ter pelo menos 2 caracteres.');
      end if;
      update public.match_players set name = v_new_name where id = v_player.id;

    when 'kick' then
      delete from public.match_players where id = v_player.id;
      perform public._evaluate_match_victory(v_room.id, false);

    when 'set_absent' then
      update public.match_players
      set is_absent = coalesce((p_payload ->> 'isAbsent')::boolean, true),
          connection_status = case when coalesce((p_payload ->> 'isAbsent')::boolean, true) then 'offline'::public.connection_status_t else connection_status end
      where id = v_player.id;

    when 'set_suit' then
      v_new_suit := trim(coalesce(p_payload ->> 'suitColorId', ''));
      if v_new_suit = '' or exists (
        select 1 from public.match_players
        where room_id = v_room.id and suit_color_id = v_new_suit and id <> v_player.id
      ) then
        return jsonb_build_object('ok', false, 'error', 'Cor já está em uso nesta sala ou inválida.');
      end if;
      update public.match_players set suit_color_id = v_new_suit where id = v_player.id;

    when 'replace' then
      v_new_name := left(trim(coalesce(p_payload ->> 'newName', '')), 22);
      v_mode := coalesce(p_payload ->> 'mode', 'inherit');
      if char_length(v_new_name) < 2 then
        return jsonb_build_object('ok', false, 'error', 'Informe o nome do aluno substituto (mín. 2 letras).');
      end if;
      update public.match_players
      set name = v_new_name,
          is_absent = false,
          replaceable = true,
          connection_status = 'reconnecting',
          sector_id = case when v_mode = 'restart' then 'cafeteria'::public.sector_id_t else sector_id end,
          status = case when v_mode = 'restart' then 'alive'::public.player_status_t else status end
      where id = v_player.id;

      if v_mode = 'restart' then
        update public.player_secrets
        set completed_task_ids = '{}', fake_task_ids = '{}'
        where player_id = v_player.id;
        delete from public.credited_player_tasks where room_id = v_room.id and player_id = v_player.id;
        delete from public.player_task_progress where room_id = v_room.id and player_id = v_player.id;
      end if;

    else
      return jsonb_build_object('ok', false, 'error', 'Ação de gestão de aluno desconhecida.');
  end case;

  perform public._log_teacher_audit('manage_student:' || p_action, v_room.id, v_player.id, coalesce(p_payload, '{}'::jsonb));
  return jsonb_build_object('ok', true);
end;
$$;

-- Controles administrativos de sala
create or replace function public.teacher_room_control(
  p_room_id uuid,
  p_action text,
  p_payload jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_room public.rooms%rowtype;
  v_sab public.sabotages%rowtype;
  v_meeting public.meetings%rowtype;
  v_first_player public.match_players%rowtype;
  v_extra_sec int := greatest(10, least(120, coalesce((p_payload ->> 'seconds')::int, 30)));
begin
  if not public.is_authenticated_teacher() then
    raise exception 'Acesso restrito ao professor autorizado.';
  end if;

  select * into v_room from public.rooms where id = p_room_id and teacher_id = v_uid for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'Sala não encontrada.');
  end if;

  case p_action
    when 'pause' then
      update public.rooms set is_paused = true, paused_at = now(), updated_at = now() where id = v_room.id;
    when 'resume' then
      update public.rooms set is_paused = false, paused_at = null, updated_at = now() where id = v_room.id;
    when 'end_match' then
      update public.rooms
      set phase = 'ended', winner = 'crewmate', victory_reason = 'Partida encerrada pelo professor.', is_paused = false, updated_at = now()
      where id = v_room.id;
    when 'lock_join' then
      update public.rooms set join_locked = true, updated_at = now() where id = v_room.id;
    when 'unlock_join' then
      update public.rooms set join_locked = false, updated_at = now() where id = v_room.id;
    when 'hide_code' then
      update public.rooms set code_hidden = true, updated_at = now() where id = v_room.id;
    when 'show_code' then
      update public.rooms set code_hidden = false, updated_at = now() where id = v_room.id;
    when 'resolve_sabotage' then
      update public.sabotages set resolved = true where room_id = v_room.id and resolved = false;
      update public.rooms set updated_at = now() where id = v_room.id;
    when 'force_meeting' then
      if v_room.phase <> 'playing' then
        return jsonb_build_object('ok', false, 'error', 'Só é possível convocar reunião durante a partida.');
      end if;
      select * into v_first_player from public.match_players where room_id = v_room.id order by joined_at asc limit 1;
      if found then
        update public.sabotages set resolved = true where room_id = v_room.id and resolved = false;
        insert into public.meetings (room_id, reason, called_by_player_id, called_by_name, sector_id, discussion_ends_at, voting_ends_at)
        values (
          v_room.id,
          'emergency_button',
          v_first_player.id,
          'Professor (Mediação)',
          'cafeteria',
          now() + make_interval(secs => coalesce((v_room.config ->> 'discussionSeconds')::int, 45)),
          now() + make_interval(secs => coalesce((v_room.config ->> 'discussionSeconds')::int, 45) + coalesce((v_room.config ->> 'votingSeconds')::int, 30))
        );
        update public.match_players set has_voted_current_meeting = false where room_id = v_room.id;
        update public.rooms set phase = 'meeting_discussion', updated_at = now() where id = v_room.id;
      end if;
    when 'skip_vote' then
      if v_room.phase not in ('meeting_discussion', 'meeting_voting') then
        return jsonb_build_object('ok', false, 'error', 'Não há reunião ativa para pular.');
      end if;
      update public.meetings
      set closed = true, ejection_result = jsonb_build_object('ejectedPlayerId', null, 'ejectedPlayerName', null, 'revealedRole', null, 'reasonText', 'Votação encerrada pelo professor.')
      where room_id = v_room.id and closed = false;
      update public.rooms set phase = 'playing', updated_at = now() where id = v_room.id;
    when 'extend_timer' then
      select * into v_meeting from public.meetings where room_id = v_room.id and closed = false order by started_at desc limit 1;
      if found then
        update public.meetings
        set discussion_ends_at = discussion_ends_at + make_interval(secs => v_extra_sec),
            voting_ends_at = voting_ends_at + make_interval(secs => v_extra_sec)
        where id = v_meeting.id;
      end if;
      select * into v_sab from public.sabotages where room_id = v_room.id and resolved = false order by created_at desc limit 1;
      if found then
        update public.sabotages set expires_at = expires_at + make_interval(secs => v_extra_sec) where id = v_sab.id;
      end if;
    else
      return jsonb_build_object('ok', false, 'error', 'Controle de sala desconhecido.');
  end case;

  perform public._log_teacher_audit('room_control:' || p_action, v_room.id, null, coalesce(p_payload, '{}'::jsonb));
  return jsonb_build_object('ok', true);
end;
$$;

-- Distribuição aleatória balanceada entre salas em lobby (7–12 por sala)
create or replace function public.teacher_auto_distribute()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_hub public.hubs%rowtype;
  v_room_ids uuid[];
  v_rec record;
  v_idx int := 0;
  v_target uuid;
  v_suit text;
  v_imp int;
  v_cnt int;
begin
  if not public.is_authenticated_teacher() then
    raise exception 'Acesso restrito ao professor autorizado.';
  end if;

  select * into v_hub from public.hubs where teacher_id = v_uid order by created_at asc limit 1;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'Hub do professor não encontrado.');
  end if;

  select array_agg(id order by label asc, id asc)
  into v_room_ids
  from public.rooms
  where hub_id = v_hub.id and phase = 'lobby';

  if v_room_ids is null or array_length(v_room_ids, 1) < 2 then
    return jsonb_build_object('ok', false, 'error', 'São necessárias pelo menos 2 salas no Lobby para redistribuir.');
  end if;

  -- Evita colisão de cores durante a redistribuição
  update public.match_players
  set suit_color_id = '__dist_' || id::text
  where room_id = any(v_room_ids);

  for v_rec in
    select id, room_id, user_id
    from public.match_players
    where room_id = any(v_room_ids)
    order by gen_random_uuid()
  loop
    v_target := v_room_ids[(v_idx % array_length(v_room_ids, 1)) + 1];
    v_idx := v_idx + 1;
    v_suit := public._pick_free_suit(v_target, 'terracota');
    update public.match_players
    set room_id = v_target, suit_color_id = v_suit, sector_id = 'cafeteria'
    where id = v_rec.id;
  end loop;

  foreach v_target in array v_room_ids loop
    select count(*)::int into v_cnt from public.match_players where room_id = v_target;
    v_imp := case when v_cnt >= 13 then 3 when v_cnt >= 8 then 2 else 1 end;
    update public.rooms
    set config = jsonb_set(config, '{impostorCount}', to_jsonb(v_imp)), updated_at = now()
    where id = v_target;
  end loop;

  perform public._log_teacher_audit('auto_distribute', null, null, jsonb_build_object('roomsCount', array_length(v_room_ids, 1), 'playersMoved', v_idx));
  return jsonb_build_object('ok', true, 'playersDistributed', v_idx);
end;
$$;

-- Broadcast de recado do professor para 1 sala ou todas (rate-limit 5s)
create or replace function public.teacher_broadcast_message(
  p_room_id uuid default null,
  p_message text default '',
  p_show_on_telao boolean default true
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_clean text := left(trim(coalesce(p_message, '')), 180);
  v_last timestamptz;
begin
  if not public.is_authenticated_teacher() then
    raise exception 'Acesso restrito ao professor autorizado.';
  end if;

  if char_length(v_clean) > 0 then
    select max(created_at) into v_last
    from public.teacher_audit_logs
    where teacher_id = v_uid and action = 'broadcast_message';

    if v_last is not null and (now() - v_last) < interval '5 seconds' then
      return jsonb_build_object('ok', false, 'error', 'Aguarde 5 segundos entre comunicados.');
    end if;
  end if;

  update public.rooms
  set
    broadcast_message = nullif(v_clean, ''),
    broadcast_show_on_telao = coalesce(p_show_on_telao, true),
    broadcast_sent_at = case when char_length(v_clean) > 0 then now() else null end,
    updated_at = now()
  where teacher_id = v_uid
    and (p_room_id is null or id = p_room_id);

  perform public._log_teacher_audit('broadcast_message', p_room_id, null, jsonb_build_object('showOnTelao', p_show_on_telao, 'length', char_length(v_clean)));
  return jsonb_build_object('ok', true);
end;
$$;

-- Atualiza fetch_room_snapshot para incluir isPaused, joinLocked, codeHidden e broadcastMessage
create or replace function public.fetch_room_snapshot(p_room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_room public.rooms%rowtype;
  v_me public.match_players%rowtype;
  v_my_secret public.player_secrets%rowtype;
  v_is_teacher boolean := false;
  v_players jsonb;
  v_bodies jsonb;
  v_sabotage jsonb;
  v_meeting jsonb;
  v_my_logs jsonb;
  v_events jsonb := '[]'::jsonb;
  v_fellow_impostors jsonb := '[]'::jsonb;
  v_revealed_roles jsonb := null;
  v_my_vote text := null;
begin
  if v_uid is null then
    raise exception 'Sessão autenticada obrigatória.';
  end if;

  select * into v_room from public.rooms where id = p_room_id;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'Sala não encontrada.');
  end if;

  v_is_teacher := (v_room.teacher_id = v_uid) and public.is_authenticated_teacher();

  select * into v_me
  from public.match_players
  where room_id = p_room_id and user_id = v_uid;

  if not v_is_teacher and v_me.id is null then
    return jsonb_build_object('ok', false, 'error', 'Você não faz parte desta equipe.');
  end if;

  if v_me.id is not null then
    select * into v_my_secret
    from public.player_secrets
    where player_id = v_me.id and room_id = p_room_id;

    if v_my_secret.role = 'impostor' then
      select coalesce(jsonb_agg(mp.id order by mp.joined_at), '[]'::jsonb)
      into v_fellow_impostors
      from public.player_secrets ps
      join public.match_players mp on mp.id = ps.player_id
      where ps.room_id = p_room_id
        and ps.role = 'impostor'
        and ps.player_id <> v_me.id;
    end if;
  end if;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', mp.id,
        'name', mp.name,
        'suitColorId', mp.suit_color_id,
        'sectorId', mp.sector_id,
        'status', mp.status,
        'connectionStatus', mp.connection_status,
        'isAbsent', mp.is_absent,
        'hasReportedBody', mp.has_reported_body,
        'hasVotedCurrentMeeting', mp.has_voted_current_meeting,
        'emergencyCallsUsed', mp.emergency_calls_used,
        'completedTaskIds', case when mp.id = v_me.id then to_jsonb(coalesce(v_my_secret.completed_task_ids, '{}'::text[])) else '[]'::jsonb end,
        'fakeTaskIds', case when mp.id = v_me.id then to_jsonb(coalesce(v_my_secret.fake_task_ids, '{}'::text[])) else '[]'::jsonb end
      )
      order by mp.joined_at asc
    ),
    '[]'::jsonb
  )
  into v_players
  from public.match_players mp
  where mp.room_id = p_room_id;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', b.id,
        'victimId', b.victim_id,
        'victimName', b.victim_name,
        'victimSuitColorId', b.victim_suit_color_id,
        'sectorId', b.sector_id,
        'createdAt', (extract(epoch from b.created_at) * 1000)::bigint
      )
      order by b.created_at asc
    ),
    '[]'::jsonb
  )
  into v_bodies
  from public.bodies b
  where b.room_id = p_room_id and b.reported = false;

  select jsonb_build_object(
    'id', s.sabotage_id,
    'sectorId', s.sector_id,
    'title', s.title,
    'triggeredByPlayerId', '',
    'expiresAt', (extract(epoch from s.expires_at) * 1000)::bigint,
    'resolved', s.resolved
  )
  into v_sabotage
  from public.sabotages s
  where s.room_id = p_room_id and s.resolved = false
  order by s.created_at desc
  limit 1;

  select (
    select case when mv.is_skip then 'skip' else mv.target_player_id::text end
    from public.meeting_votes mv
    where mv.meeting_id = m.id and mv.voter_id = v_me.id
    limit 1
  )
  into v_my_vote
  from public.meetings m
  where m.room_id = p_room_id and m.closed = false
  order by m.started_at desc
  limit 1;

  select jsonb_build_object(
    'id', m.id,
    'reason', m.reason,
    'calledByPlayerId', m.called_by_player_id,
    'calledByName', m.called_by_name,
    'victimName', m.victim_name,
    'sectorId', m.sector_id,
    'startedAt', (extract(epoch from m.started_at) * 1000)::bigint,
    'discussionEndsAt', (extract(epoch from m.discussion_ends_at) * 1000)::bigint,
    'votingEndsAt', (extract(epoch from m.voting_ends_at) * 1000)::bigint,
    'ejectionResult', m.ejection_result,
    'votes', case
      when v_room.phase in ('ejection', 'ended') then (
        select coalesce(jsonb_object_agg(mv.voter_id::text, case when mv.is_skip then 'skip' else mv.target_player_id::text end), '{}'::jsonb)
        from public.meeting_votes mv where mv.meeting_id = m.id
      )
      when v_me.id is not null and v_my_vote is not null then jsonb_build_object(v_me.id::text, v_my_vote)
      else '{}'::jsonb
    end,
    'chatMessages', (
      select coalesce(
        jsonb_agg(
          jsonb_build_object(
            'id', msg.id,
            'senderId', msg.sender_id,
            'senderName', msg.sender_name,
            'suitColorId', msg.suit_color_id,
            'channel', msg.channel,
            'text', msg.body,
            'timestamp', (extract(epoch from msg.created_at) * 1000)::bigint
          )
          order by msg.created_at asc
        ),
        '[]'::jsonb
      )
      from public.meeting_messages msg
      where msg.meeting_id = m.id
        and (
          msg.channel = 'meeting_alive'
          or (msg.channel = 'ghost' and v_me.id is not null and v_me.status in ('ghost', 'ejected'))
        )
    )
  )
  into v_meeting
  from public.meetings m
  where m.room_id = p_room_id and m.closed = false
  order by m.started_at desc
  limit 1;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', l.id,
        'playerId', l.player_id,
        'playerName', mp.name,
        'taskId', l.task_id,
        'taskTitle', l.task_title,
        'mathTopic', l.math_topic,
        'isCorrect', l.is_correct,
        'errorCategory', l.error_category,
        'shortCircuitDetected', l.short_circuit_detected,
        'timestamp', (extract(epoch from l.created_at) * 1000)::bigint,
        'asImpostorDisguise', case when v_room.phase = 'ended' then l.as_impostor_disguise else null end
      )
      order by l.created_at desc
    ),
    '[]'::jsonb
  )
  into v_my_logs
  from public.task_attempt_logs l
  join public.match_players mp on mp.id = l.player_id
  where l.room_id = p_room_id and (v_is_teacher or l.player_id = v_me.id);

  if v_room.phase = 'ended' then
    select coalesce(jsonb_object_agg(ps.player_id::text, ps.role), '{}'::jsonb)
    into v_revealed_roles
    from public.player_secrets ps where ps.room_id = p_room_id;
  end if;

  return jsonb_build_object(
    'ok', true,
    'serverNow', (extract(epoch from clock_timestamp()) * 1000)::bigint,
    'isTeacher', v_is_teacher,
    'myPlayerId', v_me.id,
    'mySecret', case
      when v_me.id is not null and v_my_secret.player_id is not null then jsonb_build_object(
        'role', v_my_secret.role,
        'fellowImpostorIds', v_fellow_impostors,
        'lastKillAt', case when v_my_secret.last_kill_at is null then null else (extract(epoch from v_my_secret.last_kill_at) * 1000)::bigint end,
        'lastSabotageAt', case when v_my_secret.last_sabotage_at is null then null else (extract(epoch from v_my_secret.last_sabotage_at) * 1000)::bigint end,
        'lastChatAt', case when v_my_secret.last_chat_at is null then null else (extract(epoch from v_my_secret.last_chat_at) * 1000)::bigint end
      )
      else null
    end,
    'revealedRoles', v_revealed_roles,
    'room', jsonb_build_object(
      'roomId', v_room.id,
      'hubId', v_room.hub_id,
      'code', v_room.code,
      'label', v_room.label,
      'phase', v_room.phase,
      'isPaused', v_room.is_paused,
      'joinLocked', v_room.join_locked,
      'codeHidden', v_room.code_hidden,
      'broadcastMessage', v_room.broadcast_message,
      'config', v_room.config,
      'assignedTaskIds', to_jsonb(v_room.assigned_task_ids),
      'completedTaskBlocks', v_room.completed_task_blocks,
      'totalTaskBlocks', v_room.total_task_blocks,
      'players', v_players,
      'bodies', v_bodies,
      'activeSabotage', v_sabotage,
      'meeting', v_meeting,
      'winner', v_room.winner,
      'victoryReason', v_room.victory_reason,
      'startedAt', case when v_room.started_at is null then null else (extract(epoch from v_room.started_at) * 1000)::bigint end,
      'immunityEndsAt', case when v_room.immunity_ends_at is null then null else (extract(epoch from v_room.immunity_ends_at) * 1000)::bigint end,
      'attemptLogs', v_my_logs,
      'events', v_events
    )
  );
end;
$$;

revoke all on function public._log_teacher_audit(text, uuid, uuid, jsonb) from public;
revoke all on function public._pick_free_suit(uuid, text) from public;
revoke all on function public.get_telao_public_snapshot(uuid) from public;
revoke all on function public.teacher_get_command_snapshot() from public;
revoke all on function public.teacher_move_student(uuid, uuid, boolean) from public;
revoke all on function public.teacher_swap_students(uuid, uuid, boolean) from public;
revoke all on function public.teacher_manage_student(uuid, text, jsonb) from public;
revoke all on function public.teacher_room_control(uuid, text, jsonb) from public;
revoke all on function public.teacher_auto_distribute() from public;
revoke all on function public.teacher_broadcast_message(uuid, text, boolean) from public;

grant execute on function public.get_telao_public_snapshot(uuid) to authenticated;
grant execute on function public.teacher_get_command_snapshot() to authenticated;
grant execute on function public.teacher_move_student(uuid, uuid, boolean) to authenticated;
grant execute on function public.teacher_swap_students(uuid, uuid, boolean) to authenticated;
grant execute on function public.teacher_manage_student(uuid, text, jsonb) to authenticated;
grant execute on function public.teacher_room_control(uuid, text, jsonb) to authenticated;
grant execute on function public.teacher_auto_distribute() to authenticated;
grant execute on function public.teacher_broadcast_message(uuid, text, boolean) to authenticated;

-- >>> SEÇÃO 6/10: 0006_stability_hot_path.sql <<<
-- =============================================================================
-- 0006 — Estabilidade em sala (Supabase Free / instância Nano)
-- 1. Hot path sem `rooms FOR UPDATE`: move_sector e validate_task_step travam só a
--    linha do PRÓPRIO jogador (player_secrets). A sala só é travada no instante raro
--    em que uma task é CONCLUÍDA (recontagem da barra + checagem de vitória).
-- 2. Barra coletiva monotônica: `rooms` só recebe UPDATE quando o bloco aumenta
--    (menos eventos postgres_changes => menos fetch_room_snapshot em cascata).
-- 3. tick_room_phase barato: leitura sem trava; só trava a sala se houver transição vencida.
-- 4. keepalive_ping(): escrita mínima (throttle de 1 min) usada pelo GitHub Actions.
-- Idempotente: apenas `create or replace function` + grants.
-- =============================================================================

create or replace function public.move_sector(
  p_room_id uuid,
  p_target_sector public.sector_id_t
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_room public.rooms%rowtype;
  v_me public.match_players%rowtype;
  v_sec public.player_secrets%rowtype;
begin
  -- Leitura sem trava: a sala não vira fila única para 12 alunos trocando de setor.
  select * into v_room from public.rooms where id = p_room_id;
  if not found or v_room.phase <> 'playing' then
    return jsonb_build_object('ok', false, 'error', 'Movimentação disponível apenas durante a exploração.');
  end if;

  select * into v_me from public.match_players where room_id = p_room_id and user_id = v_uid;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'Jogador não encontrado.');
  end if;
  if v_me.status = 'ejected' then
    return jsonb_build_object('ok', false, 'error', 'Jogador ejetado.');
  end if;
  if v_me.sector_id = p_target_sector then
    return jsonb_build_object('ok', true, 'sectorId', p_target_sector);
  end if;

  if not exists (
    select 1 from public.sector_edges
    where from_sector = v_me.sector_id and to_sector = p_target_sector
  ) then
    return jsonb_build_object('ok', false, 'error', 'Mova-se apenas para setores conectados por corredor.');
  end if;

  -- Trava apenas a linha do próprio jogador (throttle de 550 ms consistente).
  select * into v_sec from public.player_secrets where player_id = v_me.id for update;
  if v_sec.last_move_at is not null and clock_timestamp() - v_sec.last_move_at < interval '550 milliseconds' then
    return jsonb_build_object('ok', false, 'error', 'Aguarde um instante antes de trocar de setor novamente.');
  end if;

  update public.match_players set sector_id = p_target_sector where id = v_me.id;
  update public.player_secrets set last_move_at = clock_timestamp() where player_id = v_me.id;

  return jsonb_build_object('ok', true, 'sectorId', p_target_sector);
end;
$$;

-- Validação passo a passo de tarefas no servidor (gabarito nunca sai do Postgres)
create or replace function public.validate_task_step(
  p_room_id uuid,
  p_task_id text,
  p_step text,
  p_payload jsonb,
  p_idempotency_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_room public.rooms%rowtype;
  v_me public.match_players%rowtype;
  v_sec public.player_secrets%rowtype;
  v_key public.task_answer_keys%rowtype;
  v_prog public.player_task_progress%rowtype;
  v_scan jsonb;
  v_panel jsonb;
  v_res jsonb;
  v_ok boolean := false;
  v_completed boolean := false;
  v_msg text := '';
  v_err_cat public.error_category_t := null;
  v_short boolean := false;
  v_num1 numeric;
  v_num2 numeric;
  v_crew_count int;
  v_credited_count int;
  v_new_blocks int;
  v_cached jsonb;
  v_extra jsonb := '{}'::jsonb;
begin
  if p_idempotency_key is not null then
    select response into v_cached
    from public.idempotency_keys
    where key = p_idempotency_key and user_id = v_uid;
    if found then
      return v_cached;
    end if;
  end if;

  -- Hot path sem trava da sala: tentativas (certas ou erradas) não serializam a turma.
  select * into v_room from public.rooms where id = p_room_id;
  if not found or v_room.phase <> 'playing' then
    return jsonb_build_object('ok', false, 'completed', false, 'message', 'Tarefas só podem ser entregues durante a exploração.');
  end if;

  select * into v_me from public.match_players where room_id = p_room_id and user_id = v_uid;
  if not found or v_me.status = 'ejected' then
    return jsonb_build_object('ok', false, 'completed', false, 'message', 'Jogador inválido ou ejetado.');
  end if;

  select * into v_sec from public.player_secrets where player_id = v_me.id;
  select * into v_key from public.task_answer_keys where task_id = p_task_id;
  if not found then
    return jsonb_build_object('ok', false, 'completed', false, 'message', 'Tarefa desconhecida no catálogo do servidor.');
  end if;

  if not (p_task_id = any(v_room.assigned_task_ids)) then
    return jsonb_build_object('ok', false, 'completed', false, 'message', 'Esta tarefa não faz parte da missão atual.');
  end if;

  if v_me.sector_id <> v_key.sector_id then
    return jsonb_build_object('ok', false, 'completed', false, 'message', 'Você precisa estar no setor da tarefa para validá-la.');
  end if;

  insert into public.player_task_progress (room_id, player_id, task_id, current_stage, step_state)
  values (p_room_id, v_me.id, p_task_id, 'start', '{}'::jsonb)
  on conflict (room_id, player_id, task_id) do nothing;

  select * into v_prog
  from public.player_task_progress
  where room_id = p_room_id and player_id = v_me.id and task_id = p_task_id;

  -- Dispatch por formato + etapa (exigindo ordem sequencial nas tarefas multi-etapas)
  if v_key.kind = 'fuel_ratio' and p_step = 'fuel_submit' then
    begin
      v_num1 := (replace(p_payload ->> 'waterA', ',', '.'))::numeric;
      v_num2 := (replace(p_payload ->> 'waterB', ',', '.'))::numeric;
    exception when others then
      v_num1 := null;
    end;
    if v_num1 is not null and v_num2 is not null
       and abs(v_num1 - (v_key.answer_spec ->> 'expectedWaterA')::numeric) < 0.0001
       and abs(v_num2 - (v_key.answer_spec ->> 'expectedWaterB')::numeric) < 0.0001 then
      v_ok := true; v_completed := true;
      v_msg := 'Combustível misturado na proporção exata (1:3)!';
    else
      v_err_cat := 'multiplicacao';
      v_msg := 'Lembre-se da proporção: se o cristal multiplica por um fator, a água pura multiplica pelo mesmo fator.';
    end if;

  elsif v_key.kind = 'false_proportion_triage' and p_step = 'triage_submit' then
    if (p_payload ->> 'verdict') = (v_key.answer_spec ->> 'correctVerdict')
       and (p_payload ->> 'justificationId') = (v_key.answer_spec ->> 'correctJustificationId') then
      v_ok := true; v_completed := true;
      v_msg := 'Falsa proporção identificada e ejetada!';
    else
      v_err_cat := 'conceito';
      v_msg := 'Avalie se idade e número da bota crescem na mesma proporção e escolha a justificativa certa.';
    end if;

  elsif v_key.kind = 'warehouse_two_stage' and p_step = 'warehouse_stage_a' then
    begin
      v_num1 := (replace(p_payload ->> 'factor', ',', '.'))::numeric;
      v_num2 := (replace(p_payload ->> 'pilhas', ',', '.'))::numeric;
    exception when others then
      v_num1 := null;
    end;
    if v_num1 is not null and v_num2 is not null
       and abs(v_num1 - (v_key.answer_spec ->> 'expectedFactor')::numeric) < 0.0001
       and abs(v_num2 - (v_key.answer_spec ->> 'expectedBottomRight')::numeric) < 0.0001 then
      v_ok := true;
      v_msg := 'Painel A calibrado! Agora ative o Painel 2×2 (Regra da Cruz).';
      update public.player_task_progress set current_stage = 'panel_setup', updated_at = now()
      where room_id = p_room_id and player_id = v_me.id and task_id = p_task_id;
    else
      v_err_cat := 'multiplicacao';
      v_msg := 'De 2 para 6 caixas, multiplicamos por quanto? Aplique o mesmo fator em 14 pilhas.';
    end if;

  elsif p_step in ('panel_setup', 'panel_multiply', 'panel_divide')
        and v_key.kind in ('warehouse_two_stage', 'panel_2x2', 'tales_panel_2x2', 'shadows_panel_2x2', 'medbay_scan') then

    if v_key.kind = 'warehouse_two_stage' and v_prog.current_stage = 'start' then
      return jsonb_build_object('ok', false, 'completed', false, 'message', 'Conclua a Fase 1 do Armazém primeiro.');
    end if;

    if v_key.kind = 'medbay_scan' then
      v_scan := (v_key.answer_spec -> 'scans') -> coalesce((p_payload ->> 'scanIndex')::int, -1);
      if v_scan is null or (v_scan ->> 'kind') <> 'panel_2x2' then
        return jsonb_build_object('ok', false, 'completed', false, 'message', 'Etapa inválida do Scan Médico.');
      end if;
      v_panel := v_scan;
    else
      v_panel := v_key.answer_spec;
    end if;

    if p_step = 'panel_setup' then
      v_res := public._validate_panel2x2_setup(p_payload -> 'grid', v_panel);
      v_ok := (v_res ->> 'ok')::boolean;
      v_msg := v_res ->> 'message';
      v_short := coalesce((v_res ->> 'shortCircuitDetected')::boolean, false);
      if not v_ok then
        v_err_cat := 'montagem';
      else
        update public.player_task_progress set current_stage = 'panel_multiply', updated_at = now()
        where room_id = p_room_id and player_id = v_me.id and task_id = p_task_id;
      end if;

    elsif p_step = 'panel_multiply' then
      if v_prog.current_stage not in ('panel_multiply', 'panel_divide') then
        return jsonb_build_object('ok', false, 'completed', false, 'message', 'Monte o Painel 2×2 antes de multiplicar.');
      end if;
      begin
        v_num1 := (replace(p_payload ->> 'value', ',', '.'))::numeric;
      exception when others then
        v_num1 := null;
      end;
      if v_num1 is not null and abs(v_num1 - (v_panel ->> 'crossProduct')::numeric) < 0.0001 then
        v_ok := true;
        v_msg := format('Produto correto (%s)! Agora divida pelo termo isolado (%s).', v_panel ->> 'crossProduct', v_panel ->> 'divisor');
        v_extra := jsonb_build_object(
          'crossProduct', (v_panel ->> 'crossProduct')::numeric,
          'divisor', (v_panel ->> 'divisor')::numeric
        );
        update public.player_task_progress set current_stage = 'panel_divide', updated_at = now()
        where room_id = p_room_id and player_id = v_me.id and task_id = p_task_id;
      else
        v_err_cat := 'multiplicacao';
        v_msg := 'Confira a multiplicação: cruze apenas os dois números da diagonal que não tem o x.';
      end if;

    elsif p_step = 'panel_divide' then
      if v_prog.current_stage <> 'panel_divide' then
        return jsonb_build_object('ok', false, 'completed', false, 'message', 'Confirme a multiplicação antes de dividir.');
      end if;
      begin
        v_num1 := (replace(p_payload ->> 'value', ',', '.'))::numeric;
      exception when others then
        v_num1 := null;
      end;
      if v_num1 is not null and abs(v_num1 - (v_panel ->> 'expectedX')::numeric) < 0.0001 then
        v_ok := true;
        v_msg := format('Código %s confirmado! Painel calibrado.', v_panel ->> 'expectedX');
        if v_key.kind = 'medbay_scan' and coalesce((p_payload ->> 'scanIndex')::int, 0) < 2 then
          v_completed := false;
          update public.player_task_progress set current_stage = 'panel_setup', updated_at = now()
          where room_id = p_room_id and player_id = v_me.id and task_id = p_task_id;
        else
          v_completed := true;
        end if;
      else
        v_err_cat := 'divisao';
        v_msg := format('Confira a divisão: pegue %s e divida pelo termo isolado na diagonal do x (%s).', v_panel ->> 'crossProduct', v_panel ->> 'divisor');
      end if;
    end if;

  elsif v_key.kind = 'medbay_scan' and p_step = 'medbay_scan1' then
    v_scan := (v_key.answer_spec -> 'scans') -> 0;
    begin
      v_num1 := (replace(p_payload ->> 'valA', ',', '.'))::numeric;
      v_num2 := (replace(p_payload ->> 'valB', ',', '.'))::numeric;
    exception when others then
      v_num1 := null;
    end;
    if v_num1 is not null and v_num2 is not null
       and abs(v_num1 - (v_scan ->> 'expectedA')::numeric) < 0.0001
       and abs(v_num2 - (v_scan ->> 'expectedB')::numeric) < 0.0001 then
      v_ok := true;
      v_msg := 'Scan 1 aprovado!';
      update public.player_task_progress set current_stage = 'panel_setup', updated_at = now()
      where room_id = p_room_id and player_id = v_me.id and task_id = p_task_id;
    else
      v_err_cat := 'multiplicacao';
      v_msg := 'Cada cápsula tem 4 cristais de O₂. Multiplique pela quantidade de cápsulas.';
    end if;
  else
    return jsonb_build_object('ok', false, 'completed', false, 'message', 'Etapa de tarefa não reconhecida.');
  end if;

  -- Registra tentativa pedagógica quando há erro OU na conclusão final
  if (not v_ok) or v_completed then
    insert into public.task_attempt_logs (
      room_id, player_id, task_id, task_title, math_topic,
      is_correct, error_category, short_circuit_detected, as_impostor_disguise
    )
    values (
      p_room_id, v_me.id, p_task_id, p_task_id, v_key.kind,
      v_ok, v_err_cat, v_short, (v_sec.role = 'impostor')
    );
  end if;

  -- Se concluiu a tarefa completa: atualiza progresso (disfarce para impostor; barra real para tripulante)
  if v_completed then
    delete from public.player_task_progress
    where room_id = p_room_id and player_id = v_me.id and task_id = p_task_id;

    if v_sec.role = 'impostor' then
      update public.player_secrets
      set fake_task_ids = case when p_task_id = any(fake_task_ids) then fake_task_ids else array_append(fake_task_ids, p_task_id) end
      where player_id = v_me.id;
    else
      -- Único ponto que trava a sala: recontagem da barra coletiva no instante da CONCLUSÃO.
      -- Ordem de travas rooms -> player_secrets, igual às demais RPCs (evita deadlock).
      select * into v_room from public.rooms where id = p_room_id for update;

      update public.player_secrets
      set completed_task_ids = case when p_task_id = any(completed_task_ids) then completed_task_ids else array_append(completed_task_ids, p_task_id) end
      where player_id = v_me.id;

      insert into public.credited_player_tasks (room_id, player_id, task_id)
      values (p_room_id, v_me.id, p_task_id)
      on conflict (room_id, player_id, task_id) do nothing;

      select count(*)::int into v_crew_count
      from public.player_secrets where room_id = p_room_id and role = 'crewmate';

      select count(*)::int into v_credited_count
      from public.credited_player_tasks where room_id = p_room_id;

      v_new_blocks := least(
        v_room.total_task_blocks,
        floor(
          (v_credited_count::numeric / greatest(1, v_crew_count * coalesce(array_length(v_room.assigned_task_ids, 1), 1))::numeric)
          * v_room.total_task_blocks + 0.000001
        )::int
      );

      -- Monotônico e só quando muda: evita eventos postgres_changes inúteis (cascata de snapshots).
      if v_room.phase = 'playing' and v_new_blocks > v_room.completed_task_blocks then
        update public.rooms
        set completed_task_blocks = v_new_blocks, updated_at = now()
        where id = p_room_id;

        perform public._evaluate_match_victory(p_room_id, false);
      end if;
    end if;
  end if;

  v_res := jsonb_build_object(
    'ok', v_ok,
    'completed', v_completed,
    'message', v_msg,
    'errorCategory', v_err_cat,
    'shortCircuitDetected', v_short
  ) || v_extra;

  if p_idempotency_key is not null and v_ok then
    insert into public.idempotency_keys (key, user_id, action, response)
    values (p_idempotency_key, v_uid, 'validate_task_step', v_res)
    on conflict (key) do nothing;
  end if;

  return v_res;
end;
$$;

create or replace function public.tick_room_phase(p_room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_room public.rooms%rowtype;
  v_sab public.sabotages%rowtype;
  v_meeting public.meetings%rowtype;
  v_due boolean := false;
begin
  if not public.is_room_member(p_room_id) then
    return jsonb_build_object('ok', false);
  end if;

  -- Pré-checagem SEM trava: na imensa maioria dos ticks nada venceu, então não toca na fila da sala.
  select * into v_room from public.rooms where id = p_room_id;
  if not found then
    return jsonb_build_object('ok', false);
  end if;

  if v_room.phase = 'role_reveal' then
    v_due := v_room.started_at is not null and clock_timestamp() >= v_room.started_at + interval '6 seconds';
  elsif v_room.phase = 'playing' then
    v_due := coalesce((v_room.config ->> 'sabotageCanWin')::boolean, true) and exists (
      select 1 from public.sabotages
      where room_id = p_room_id and resolved = false and clock_timestamp() >= expires_at
    );
  elsif v_room.phase = 'meeting_discussion' then
    v_due := exists (
      select 1 from public.meetings
      where room_id = p_room_id and closed = false and clock_timestamp() >= discussion_ends_at
    );
  elsif v_room.phase = 'meeting_voting' then
    v_due := exists (
      select 1 from public.meetings
      where room_id = p_room_id and closed = false and clock_timestamp() >= voting_ends_at
    );
  end if;

  if not v_due then
    return jsonb_build_object('ok', true, 'changed', false);
  end if;

  -- Há transição vencida: agora sim trava e reavalia (outro cliente pode ter avançado antes).
  select * into v_room from public.rooms where id = p_room_id for update;
  if not found then
    return jsonb_build_object('ok', false);
  end if;

  if v_room.phase = 'role_reveal' and v_room.started_at is not null and clock_timestamp() >= v_room.started_at + interval '6 seconds' then
    update public.rooms set phase = 'playing', updated_at = now() where id = p_room_id;
  elsif v_room.phase = 'playing' and coalesce((v_room.config ->> 'sabotageCanWin')::boolean, true) then
    select * into v_sab from public.sabotages where room_id = p_room_id and resolved = false order by created_at desc limit 1;
    if found and clock_timestamp() >= v_sab.expires_at then
      perform public._evaluate_match_victory(p_room_id, true);
    end if;
  elsif v_room.phase = 'meeting_discussion' then
    select * into v_meeting from public.meetings where room_id = p_room_id and closed = false order by started_at desc limit 1;
    if found and clock_timestamp() >= v_meeting.discussion_ends_at then
      update public.rooms set phase = 'meeting_voting', updated_at = now() where id = p_room_id;
    end if;
  elsif v_room.phase = 'meeting_voting' then
    select * into v_meeting from public.meetings where room_id = p_room_id and closed = false order by started_at desc limit 1;
    if found and clock_timestamp() >= v_meeting.voting_ends_at then
      perform public.finalize_voting(p_room_id);
    end if;
  end if;

  return jsonb_build_object('ok', true);
end;
$$;

-- Keep-alive com ESCRITA real (o GitHub Actions chama via REST com a chave anon).
-- Throttle de 1 minuto: no máximo 1 UPDATE/min, mesmo se alguém abusar da chamada.
create or replace function public.keepalive_ping()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_at timestamptz;
begin
  update public.healthcheck
  set updated_at = now()
  where id = 1 and updated_at < now() - interval '1 minute';

  select updated_at into v_at from public.healthcheck where id = 1;
  return jsonb_build_object('ok', v_at is not null, 'updatedAt', v_at);
end;
$$;

revoke all on function public.keepalive_ping() from public;
grant execute on function public.keepalive_ping() to anon, authenticated;

-- Reaplica permissões estritas das RPCs redefinidas acima
revoke all on function public.move_sector(uuid, public.sector_id_t) from public;
revoke all on function public.validate_task_step(uuid, text, text, jsonb, text) from public;
revoke all on function public.tick_room_phase(uuid) from public;
grant execute on function public.move_sector(uuid, public.sector_id_t) to authenticated;
grant execute on function public.validate_task_step(uuid, text, text, jsonb, text) to authenticated;
grant execute on function public.tick_room_phase(uuid) to authenticated;

-- >>> SEÇÃO 7/10: 0007_impostor_charges_quick_challenges.sql <<<
-- =============================================================================
-- 0007 — Regras do Impostor condicionadas a conhecimento + Desafios Rápidos
-- 1. Cargas de eliminação: 1ª eliminação liberada; da 2ª em diante o Impostor precisa
--    acertar 1 desafio rápido (teto: 1 carga acumulada; cooldown padrão mantido).
-- 2. Sabotagem exige 1 desafio rápido ACERTADO (substitui o antigo "faça errado de propósito").
-- 3. Anti-chute educativo: pausa de 4s (1º erro) / 6s (erros seguidos) validada no servidor,
--    com dica curta e troca de variante a cada erro nos desafios rápidos.
-- 4. Sigilo: cargas, desbloqueio e gabaritos vivem só em player_secrets / tabelas privadas;
--    expostos apenas no mySecret do próprio Impostor e na resposta privada das RPCs.
-- Gabaritos reais do banco de perguntas: supabase/seed_private/ (gitignored).
-- =============================================================================

do $$
begin
  create type public.math_topic_t as enum ('potenciacao', 'radiciacao', 'proporcao', 'tales');
exception when duplicate_object then null;
end $$;

do $$
begin
  create type public.quick_purpose_t as enum ('task', 'kill_recharge', 'sabotage_unlock');
exception when duplicate_object then null;
end $$;

alter table public.player_secrets
  add column if not exists kill_charges smallint not null default 1,
  add column if not exists sabotage_unlocked boolean not null default false,
  add column if not exists answer_locked_until timestamptz,
  add column if not exists wrong_streak smallint not null default 0;

do $$
begin
  alter table public.player_secrets
    add constraint player_secrets_kill_charges_range check (kill_charges between 0 and 1);
exception when duplicate_object then null;
end $$;

alter table public.task_attempt_logs
  add column if not exists topic public.math_topic_t;

-- Banco de perguntas rápidas (SOMENTE SERVIDOR: prompt público + gabarito/dica privados)
create table if not exists public.quick_question_bank (
  id text primary key,
  topic public.math_topic_t not null,
  format text not null check (format in ('pick_card', 'fill_number', 'eject_false', 'compare', 'match_pairs', 'square_side')),
  tier text not null default 'normal' check (tier in ('relampago', 'normal')),
  prompt jsonb not null,
  answer_spec jsonb not null,
  hint text not null,
  active boolean not null default true
);

-- Desafios emitidos (1 aberto por jogador/propósito; troca de variante a cada erro)
create table if not exists public.player_quick_challenges (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms(id) on delete cascade,
  player_id uuid not null references public.match_players(id) on delete cascade,
  question_id text not null references public.quick_question_bank(id) on delete cascade,
  purpose public.quick_purpose_t not null,
  task_id text,
  status text not null default 'open' check (status in ('open', 'correct', 'wrong', 'expired')),
  issued_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null
);

create index if not exists player_quick_challenges_open_idx
  on public.player_quick_challenges (player_id, purpose)
  where status = 'open';

alter table public.quick_question_bank enable row level security;
alter table public.player_quick_challenges enable row level security;
revoke all on public.quick_question_bank from anon, authenticated;
revoke all on public.player_quick_challenges from anon, authenticated;

-- Duração da pausa após erro: 4s no 1º erro seguido, 6s a partir do 2º.
create or replace function public._wrong_answer_lock_seconds(p_prev_streak int)
returns int
language sql
immutable
as $$
  select case when coalesce(p_prev_streak, 0) >= 1 then 6 else 4 end;
$$;

-- Tópicos permitidos por módulo da sala (perguntas do "módulo ativo").
create or replace function public._module_quick_topics(p_module text)
returns public.math_topic_t[]
language sql
immutable
as $$
  select case p_module
    when 'potenciacao' then array['potenciacao']::public.math_topic_t[]
    when 'radiciacao' then array['radiciacao']::public.math_topic_t[]
    when 'pot_rad' then array['potenciacao', 'radiciacao']::public.math_topic_t[]
    when 'aula1' then array['proporcao']::public.math_topic_t[]
    when 'aula2' then array['tales']::public.math_topic_t[]
    else array['proporcao', 'tales']::public.math_topic_t[]
  end;
$$;

-- Normaliza respostas curtas: "1,5" = "1.5", espaços e caixa ignorados.
create or replace function public._normalize_quick_value(p_value text)
returns text
language sql
immutable
as $$
  select lower(regexp_replace(replace(coalesce(p_value, ''), ',', '.'), '\s+', '', 'g'));
$$;

create or replace function public._check_quick_answer(p_format text, p_spec jsonb, p_answer jsonb)
returns boolean
language plpgsql
immutable
as $$
declare
  v_given text;
  v_expected text;
begin
  if p_answer is null or p_spec is null then
    return false;
  end if;

  if p_format = 'match_pairs' then
    -- Igualdade de objetos jsonb independe da ordem das chaves.
    return jsonb_typeof(p_answer -> 'pairs') = 'object' and (p_answer -> 'pairs') = (p_spec -> 'pairs');
  end if;

  v_given := public._normalize_quick_value(p_answer ->> 'value');
  v_expected := public._normalize_quick_value(p_spec ->> 'correct');
  if v_given = '' or v_expected = '' then
    return false;
  end if;
  if v_given = v_expected then
    return true;
  end if;

  -- Comparação numérica tolerante ("8" = "8.0")
  if v_given ~ '^-?[0-9]+(\.[0-9]+)?$' and v_expected ~ '^-?[0-9]+(\.[0-9]+)?$' then
    return abs(v_given::numeric - v_expected::numeric) < 0.0001;
  end if;
  return false;
end;
$$;

-- Emite (ou reaproveita) um desafio rápido para o PRÓPRIO jogador.
-- Nunca devolve gabarito nem dica; alternativas vêm embaralhadas.
create or replace function public.request_quick_challenge(
  p_room_id uuid,
  p_purpose public.quick_purpose_t,
  p_task_id text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_room public.rooms%rowtype;
  v_me public.match_players%rowtype;
  v_sec public.player_secrets%rowtype;
  v_ch public.player_quick_challenges%rowtype;
  v_q public.quick_question_bank%rowtype;
  v_topics public.math_topic_t[];
  v_prompt jsonb;
begin
  select * into v_room from public.rooms where id = p_room_id;
  if not found or v_room.phase <> 'playing' then
    return jsonb_build_object('ok', false, 'error', 'Desafios só durante a exploração.');
  end if;

  select * into v_me from public.match_players where room_id = p_room_id and user_id = v_uid;
  if not found or v_me.status <> 'alive' then
    return jsonb_build_object('ok', false, 'error', 'Ação indisponível.');
  end if;

  -- Trava a linha do próprio jogador (evita 2 desafios simultâneos por clique duplo)
  select * into v_sec from public.player_secrets where player_id = v_me.id for update;

  if p_purpose = 'task' then
    return jsonb_build_object('ok', false, 'error', 'Tipo de desafio ainda não habilitado nesta sala.');
  end if;

  -- Propósitos do Impostor: resposta genérica para qualquer outro papel (sem confirmar nada)
  if v_sec.role <> 'impostor' then
    return jsonb_build_object('ok', false, 'error', 'Ação indisponível.');
  end if;
  if p_purpose = 'kill_recharge' and v_sec.kill_charges >= 1 then
    return jsonb_build_object('ok', false, 'error', 'Sua eliminação já está carregada.', 'killCharges', v_sec.kill_charges);
  end if;
  if p_purpose = 'sabotage_unlock' and v_sec.sabotage_unlocked then
    return jsonb_build_object('ok', false, 'error', 'Sabotagem já liberada.', 'sabotageUnlocked', true);
  end if;

  if v_sec.answer_locked_until is not null and clock_timestamp() < v_sec.answer_locked_until then
    return jsonb_build_object(
      'ok', false, 'locked', true,
      'lockedUntil', (extract(epoch from v_sec.answer_locked_until) * 1000)::bigint,
      'error', 'Releia a dica: o próximo desafio libera em instantes.'
    );
  end if;

  -- Expira desafios vencidos e reaproveita o aberto (impede "rolar" até achar pergunta fácil)
  update public.player_quick_challenges
  set status = 'expired'
  where player_id = v_me.id and status = 'open' and expires_at <= clock_timestamp();

  select * into v_ch
  from public.player_quick_challenges
  where player_id = v_me.id and purpose = p_purpose and status = 'open'
  order by issued_at desc
  limit 1;

  if found then
    select * into v_q from public.quick_question_bank where id = v_ch.question_id;
  else
    v_topics := public._module_quick_topics(v_room.config ->> 'missionModule');

    -- 1º: tópico do módulo, nível relâmpago, pergunta inédita para este jogador nesta sala
    select * into v_q from public.quick_question_bank q
    where q.active and q.tier = 'relampago' and q.topic = any(v_topics)
      and not exists (
        select 1 from public.player_quick_challenges c
        where c.player_id = v_me.id and c.question_id = q.id
      )
    order by random() limit 1;

    -- 2º: tópico do módulo (permite repetir)
    if not found then
      select * into v_q from public.quick_question_bank q
      where q.active and q.tier = 'relampago' and q.topic = any(v_topics)
      order by random() limit 1;
    end if;

    -- 3º: qualquer pergunta relâmpago ativa
    if not found then
      select * into v_q from public.quick_question_bank q
      where q.active and q.tier = 'relampago'
      order by random() limit 1;
    end if;

    if not found then
      return jsonb_build_object('ok', false, 'error', 'Banco de desafios vazio: peça ao professor para carregar o seed privado.');
    end if;

    insert into public.player_quick_challenges (room_id, player_id, question_id, purpose, task_id, expires_at)
    values (p_room_id, v_me.id, v_q.id, p_purpose, p_task_id, clock_timestamp() + interval '90 seconds')
    returning * into v_ch;
  end if;

  v_prompt := v_q.prompt;
  if jsonb_typeof(v_prompt -> 'options') = 'array' then
    v_prompt := jsonb_set(v_prompt, '{options}', (
      select jsonb_agg(e order by random()) from jsonb_array_elements(v_q.prompt -> 'options') e
    ));
  end if;
  if jsonb_typeof(v_prompt -> 'right') = 'array' then
    v_prompt := jsonb_set(v_prompt, '{right}', (
      select jsonb_agg(e order by random()) from jsonb_array_elements(v_q.prompt -> 'right') e
    ));
  end if;

  return jsonb_build_object(
    'ok', true,
    'challengeId', v_ch.id,
    'purpose', v_ch.purpose,
    'topic', v_q.topic,
    'format', v_q.format,
    'prompt', v_prompt,
    'expiresAt', (extract(epoch from v_ch.expires_at) * 1000)::bigint
  );
end;
$$;

-- Corrige o desafio no servidor e aplica o efeito (carga de eliminação / sabotagem liberada).
create or replace function public.answer_quick_challenge(
  p_challenge_id uuid,
  p_answer jsonb,
  p_idempotency_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_ch public.player_quick_challenges%rowtype;
  v_me public.match_players%rowtype;
  v_room public.rooms%rowtype;
  v_sec public.player_secrets%rowtype;
  v_q public.quick_question_bank%rowtype;
  v_correct boolean;
  v_lock_secs int;
  v_locked_until timestamptz;
  v_res jsonb;
  v_cached jsonb;
begin
  if p_idempotency_key is not null then
    select response into v_cached from public.idempotency_keys where key = p_idempotency_key and user_id = v_uid;
    if found then return v_cached; end if;
  end if;

  select c.* into v_ch
  from public.player_quick_challenges c
  join public.match_players mp on mp.id = c.player_id
  where c.id = p_challenge_id and mp.user_id = v_uid
  for update of c;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'Desafio não encontrado.');
  end if;
  if v_ch.status <> 'open' then
    return jsonb_build_object('ok', false, 'error', 'Este desafio já foi respondido. Peça um novo.');
  end if;
  if clock_timestamp() >= v_ch.expires_at then
    update public.player_quick_challenges set status = 'expired' where id = v_ch.id;
    return jsonb_build_object('ok', false, 'expired', true, 'error', 'Tempo do desafio esgotado. Peça um novo.');
  end if;

  select * into v_room from public.rooms where id = v_ch.room_id;
  if not found or v_room.phase <> 'playing' then
    return jsonb_build_object('ok', false, 'error', 'Desafios só durante a exploração.');
  end if;
  select * into v_me from public.match_players where id = v_ch.player_id;
  if v_me.status <> 'alive' then
    return jsonb_build_object('ok', false, 'error', 'Ação indisponível.');
  end if;

  select * into v_sec from public.player_secrets where player_id = v_me.id for update;
  if v_sec.answer_locked_until is not null and clock_timestamp() < v_sec.answer_locked_until then
    return jsonb_build_object(
      'ok', false, 'locked', true,
      'lockedUntil', (extract(epoch from v_sec.answer_locked_until) * 1000)::bigint,
      'error', 'Aguarde a pausa terminar para responder.'
    );
  end if;

  select * into v_q from public.quick_question_bank where id = v_ch.question_id;
  v_correct := public._check_quick_answer(v_q.format, v_q.answer_spec, p_answer);

  if v_correct then
    update public.player_quick_challenges set status = 'correct' where id = v_ch.id;
    update public.player_secrets
    set wrong_streak = 0,
        kill_charges = case when v_ch.purpose = 'kill_recharge' then least(1, kill_charges + 1) else kill_charges end,
        sabotage_unlocked = case when v_ch.purpose = 'sabotage_unlock' then true else sabotage_unlocked end
    where player_id = v_me.id
    returning * into v_sec;
  else
    v_lock_secs := public._wrong_answer_lock_seconds(v_sec.wrong_streak);
    -- Fecha o desafio: o próximo pedido sorteia OUTRA variante (sem eliminar alternativas no chute)
    update public.player_quick_challenges set status = 'wrong' where id = v_ch.id;
    update public.player_secrets
    set wrong_streak = least(wrong_streak + 1, 10),
        answer_locked_until = clock_timestamp() + make_interval(secs => v_lock_secs)
    where player_id = v_me.id
    returning * into v_sec;
    v_locked_until := v_sec.answer_locked_until;
  end if;

  -- Relatório do professor (recargas do Impostor ficam fora do Telão até o fim da partida)
  insert into public.task_attempt_logs (
    room_id, player_id, task_id, task_title, math_topic, topic,
    is_correct, error_category, short_circuit_detected, as_impostor_disguise
  )
  values (
    v_ch.room_id, v_me.id,
    case when v_ch.purpose = 'task' then 'quick:task:' else 'quick:imp:' end || v_q.id,
    v_q.format, v_q.topic::text, v_q.topic,
    v_correct, case when v_correct then null else 'conceito'::public.error_category_t end,
    false, (v_sec.role = 'impostor')
  );

  v_res := jsonb_build_object(
    'ok', true,
    'correct', v_correct,
    'purpose', v_ch.purpose,
    'message', case
      when not v_correct then 'Quase! Leia a dica e tente um novo desafio.'
      when v_ch.purpose = 'kill_recharge' then 'Carga de eliminação recarregada!'
      when v_ch.purpose = 'sabotage_unlock' then 'Sabotagem liberada!'
      else 'Resposta certa!'
    end
  );
  if not v_correct then
    v_res := v_res || jsonb_build_object(
      'hint', v_q.hint,
      'lockSeconds', v_lock_secs,
      'lockedUntil', (extract(epoch from v_locked_until) * 1000)::bigint
    );
  end if;
  if v_sec.role = 'impostor' then
    v_res := v_res || jsonb_build_object(
      'killCharges', v_sec.kill_charges,
      'sabotageUnlocked', v_sec.sabotage_unlocked
    );
  end if;

  if p_idempotency_key is not null then
    insert into public.idempotency_keys (key, user_id, action, response)
    values (p_idempotency_key, v_uid, 'answer_quick_challenge', v_res)
    on conflict (key) do nothing;
  end if;
  return v_res;
end;
$$;

create or replace function public.validate_task_step(
  p_room_id uuid,
  p_task_id text,
  p_step text,
  p_payload jsonb,
  p_idempotency_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_room public.rooms%rowtype;
  v_me public.match_players%rowtype;
  v_sec public.player_secrets%rowtype;
  v_key public.task_answer_keys%rowtype;
  v_prog public.player_task_progress%rowtype;
  v_scan jsonb;
  v_panel jsonb;
  v_res jsonb;
  v_ok boolean := false;
  v_completed boolean := false;
  v_msg text := '';
  v_err_cat public.error_category_t := null;
  v_short boolean := false;
  v_num1 numeric;
  v_num2 numeric;
  v_crew_count int;
  v_credited_count int;
  v_new_blocks int;
  v_cached jsonb;
  v_extra jsonb := '{}'::jsonb;
  v_locked_until timestamptz;
begin
  if p_idempotency_key is not null then
    select response into v_cached
    from public.idempotency_keys
    where key = p_idempotency_key and user_id = v_uid;
    if found then
      return v_cached;
    end if;
  end if;

  -- Hot path sem trava da sala: tentativas (certas ou erradas) não serializam a turma.
  select * into v_room from public.rooms where id = p_room_id;
  if not found or v_room.phase <> 'playing' then
    return jsonb_build_object('ok', false, 'completed', false, 'message', 'Tarefas só podem ser entregues durante a exploração.');
  end if;

  select * into v_me from public.match_players where room_id = p_room_id and user_id = v_uid;
  if not found or v_me.status = 'ejected' then
    return jsonb_build_object('ok', false, 'completed', false, 'message', 'Jogador inválido ou ejetado.');
  end if;

  select * into v_sec from public.player_secrets where player_id = v_me.id;
  select * into v_key from public.task_answer_keys where task_id = p_task_id;
  if not found then
    return jsonb_build_object('ok', false, 'completed', false, 'message', 'Tarefa desconhecida no catálogo do servidor.');
  end if;

  if not (p_task_id = any(v_room.assigned_task_ids)) then
    return jsonb_build_object('ok', false, 'completed', false, 'message', 'Esta tarefa não faz parte da missão atual.');
  end if;

  if v_me.sector_id <> v_key.sector_id then
    return jsonb_build_object('ok', false, 'completed', false, 'message', 'Você precisa estar no setor da tarefa para validá-la.');
  end if;

  -- Anti-chute educativo: durante a pausa curta após um erro, nenhuma tentativa é avaliada.
  if v_sec.answer_locked_until is not null and clock_timestamp() < v_sec.answer_locked_until then
    return jsonb_build_object(
      'ok', false, 'completed', false, 'locked', true,
      'lockedUntil', (extract(epoch from v_sec.answer_locked_until) * 1000)::bigint,
      'message', 'Respire e releia a dica: o painel libera em instantes.'
    );
  end if;

  insert into public.player_task_progress (room_id, player_id, task_id, current_stage, step_state)
  values (p_room_id, v_me.id, p_task_id, 'start', '{}'::jsonb)
  on conflict (room_id, player_id, task_id) do nothing;

  select * into v_prog
  from public.player_task_progress
  where room_id = p_room_id and player_id = v_me.id and task_id = p_task_id;

  -- Dispatch por formato + etapa (exigindo ordem sequencial nas tarefas multi-etapas)
  if v_key.kind = 'fuel_ratio' and p_step = 'fuel_submit' then
    begin
      v_num1 := (replace(p_payload ->> 'waterA', ',', '.'))::numeric;
      v_num2 := (replace(p_payload ->> 'waterB', ',', '.'))::numeric;
    exception when others then
      v_num1 := null;
    end;
    if v_num1 is not null and v_num2 is not null
       and abs(v_num1 - (v_key.answer_spec ->> 'expectedWaterA')::numeric) < 0.0001
       and abs(v_num2 - (v_key.answer_spec ->> 'expectedWaterB')::numeric) < 0.0001 then
      v_ok := true; v_completed := true;
      v_msg := 'Combustível misturado na proporção exata (1:3)!';
    else
      v_err_cat := 'multiplicacao';
      v_msg := 'Lembre-se da proporção: se o cristal multiplica por um fator, a água pura multiplica pelo mesmo fator.';
    end if;

  elsif v_key.kind = 'false_proportion_triage' and p_step = 'triage_submit' then
    if (p_payload ->> 'verdict') = (v_key.answer_spec ->> 'correctVerdict')
       and (p_payload ->> 'justificationId') = (v_key.answer_spec ->> 'correctJustificationId') then
      v_ok := true; v_completed := true;
      v_msg := 'Falsa proporção identificada e ejetada!';
    else
      v_err_cat := 'conceito';
      v_msg := 'Avalie se idade e número da bota crescem na mesma proporção e escolha a justificativa certa.';
    end if;

  elsif v_key.kind = 'warehouse_two_stage' and p_step = 'warehouse_stage_a' then
    begin
      v_num1 := (replace(p_payload ->> 'factor', ',', '.'))::numeric;
      v_num2 := (replace(p_payload ->> 'pilhas', ',', '.'))::numeric;
    exception when others then
      v_num1 := null;
    end;
    if v_num1 is not null and v_num2 is not null
       and abs(v_num1 - (v_key.answer_spec ->> 'expectedFactor')::numeric) < 0.0001
       and abs(v_num2 - (v_key.answer_spec ->> 'expectedBottomRight')::numeric) < 0.0001 then
      v_ok := true;
      v_msg := 'Painel A calibrado! Agora ative o Painel 2×2 (Regra da Cruz).';
      update public.player_task_progress set current_stage = 'panel_setup', updated_at = now()
      where room_id = p_room_id and player_id = v_me.id and task_id = p_task_id;
    else
      v_err_cat := 'multiplicacao';
      v_msg := 'De 2 para 6 caixas, multiplicamos por quanto? Aplique o mesmo fator em 14 pilhas.';
    end if;

  elsif p_step in ('panel_setup', 'panel_multiply', 'panel_divide')
        and v_key.kind in ('warehouse_two_stage', 'panel_2x2', 'tales_panel_2x2', 'shadows_panel_2x2', 'medbay_scan') then

    if v_key.kind = 'warehouse_two_stage' and v_prog.current_stage = 'start' then
      return jsonb_build_object('ok', false, 'completed', false, 'message', 'Conclua a Fase 1 do Armazém primeiro.');
    end if;

    if v_key.kind = 'medbay_scan' then
      v_scan := (v_key.answer_spec -> 'scans') -> coalesce((p_payload ->> 'scanIndex')::int, -1);
      if v_scan is null or (v_scan ->> 'kind') <> 'panel_2x2' then
        return jsonb_build_object('ok', false, 'completed', false, 'message', 'Etapa inválida do Scan Médico.');
      end if;
      v_panel := v_scan;
    else
      v_panel := v_key.answer_spec;
    end if;

    if p_step = 'panel_setup' then
      v_res := public._validate_panel2x2_setup(p_payload -> 'grid', v_panel);
      v_ok := (v_res ->> 'ok')::boolean;
      v_msg := v_res ->> 'message';
      v_short := coalesce((v_res ->> 'shortCircuitDetected')::boolean, false);
      if not v_ok then
        v_err_cat := 'montagem';
      else
        update public.player_task_progress set current_stage = 'panel_multiply', updated_at = now()
        where room_id = p_room_id and player_id = v_me.id and task_id = p_task_id;
      end if;

    elsif p_step = 'panel_multiply' then
      if v_prog.current_stage not in ('panel_multiply', 'panel_divide') then
        return jsonb_build_object('ok', false, 'completed', false, 'message', 'Monte o Painel 2×2 antes de multiplicar.');
      end if;
      begin
        v_num1 := (replace(p_payload ->> 'value', ',', '.'))::numeric;
      exception when others then
        v_num1 := null;
      end;
      if v_num1 is not null and abs(v_num1 - (v_panel ->> 'crossProduct')::numeric) < 0.0001 then
        v_ok := true;
        v_msg := format('Produto correto (%s)! Agora divida pelo termo isolado (%s).', v_panel ->> 'crossProduct', v_panel ->> 'divisor');
        v_extra := jsonb_build_object(
          'crossProduct', (v_panel ->> 'crossProduct')::numeric,
          'divisor', (v_panel ->> 'divisor')::numeric
        );
        update public.player_task_progress set current_stage = 'panel_divide', updated_at = now()
        where room_id = p_room_id and player_id = v_me.id and task_id = p_task_id;
      else
        v_err_cat := 'multiplicacao';
        v_msg := 'Confira a multiplicação: cruze apenas os dois números da diagonal que não tem o x.';
      end if;

    elsif p_step = 'panel_divide' then
      if v_prog.current_stage <> 'panel_divide' then
        return jsonb_build_object('ok', false, 'completed', false, 'message', 'Confirme a multiplicação antes de dividir.');
      end if;
      begin
        v_num1 := (replace(p_payload ->> 'value', ',', '.'))::numeric;
      exception when others then
        v_num1 := null;
      end;
      if v_num1 is not null and abs(v_num1 - (v_panel ->> 'expectedX')::numeric) < 0.0001 then
        v_ok := true;
        v_msg := format('Código %s confirmado! Painel calibrado.', v_panel ->> 'expectedX');
        if v_key.kind = 'medbay_scan' and coalesce((p_payload ->> 'scanIndex')::int, 0) < 2 then
          v_completed := false;
          update public.player_task_progress set current_stage = 'panel_setup', updated_at = now()
          where room_id = p_room_id and player_id = v_me.id and task_id = p_task_id;
        else
          v_completed := true;
        end if;
      else
        v_err_cat := 'divisao';
        v_msg := format('Confira a divisão: pegue %s e divida pelo termo isolado na diagonal do x (%s).', v_panel ->> 'crossProduct', v_panel ->> 'divisor');
      end if;
    end if;

  elsif v_key.kind = 'medbay_scan' and p_step = 'medbay_scan1' then
    v_scan := (v_key.answer_spec -> 'scans') -> 0;
    begin
      v_num1 := (replace(p_payload ->> 'valA', ',', '.'))::numeric;
      v_num2 := (replace(p_payload ->> 'valB', ',', '.'))::numeric;
    exception when others then
      v_num1 := null;
    end;
    if v_num1 is not null and v_num2 is not null
       and abs(v_num1 - (v_scan ->> 'expectedA')::numeric) < 0.0001
       and abs(v_num2 - (v_scan ->> 'expectedB')::numeric) < 0.0001 then
      v_ok := true;
      v_msg := 'Scan 1 aprovado!';
      update public.player_task_progress set current_stage = 'panel_setup', updated_at = now()
      where room_id = p_room_id and player_id = v_me.id and task_id = p_task_id;
    else
      v_err_cat := 'multiplicacao';
      v_msg := 'Cada cápsula tem 4 cristais de O₂. Multiplique pela quantidade de cápsulas.';
    end if;
  else
    return jsonb_build_object('ok', false, 'completed', false, 'message', 'Etapa de tarefa não reconhecida.');
  end if;

  -- Pausa curta após erro (4s no 1º erro seguido, 6s a partir do 2º); acerto zera a sequência.
  if not v_ok then
    update public.player_secrets
    set answer_locked_until = clock_timestamp() + make_interval(secs => public._wrong_answer_lock_seconds(wrong_streak)),
        wrong_streak = least(wrong_streak + 1, 10)
    where player_id = v_me.id
    returning answer_locked_until into v_locked_until;
    v_extra := v_extra || jsonb_build_object(
      'lockedUntil', (extract(epoch from v_locked_until) * 1000)::bigint,
      'lockSeconds', public._wrong_answer_lock_seconds(coalesce(v_sec.wrong_streak, 0))
    );
  elsif coalesce(v_sec.wrong_streak, 0) > 0 then
    update public.player_secrets set wrong_streak = 0 where player_id = v_me.id;
  end if;

  -- Registra tentativa pedagógica quando há erro OU na conclusão final
  if (not v_ok) or v_completed then
    insert into public.task_attempt_logs (
      room_id, player_id, task_id, task_title, math_topic,
      is_correct, error_category, short_circuit_detected, as_impostor_disguise
    )
    values (
      p_room_id, v_me.id, p_task_id, p_task_id, v_key.kind,
      v_ok, v_err_cat, v_short, (v_sec.role = 'impostor')
    );
  end if;

  -- Se concluiu a tarefa completa: atualiza progresso (disfarce para impostor; barra real para tripulante)
  if v_completed then
    delete from public.player_task_progress
    where room_id = p_room_id and player_id = v_me.id and task_id = p_task_id;

    if v_sec.role = 'impostor' then
      update public.player_secrets
      set fake_task_ids = case when p_task_id = any(fake_task_ids) then fake_task_ids else array_append(fake_task_ids, p_task_id) end
      where player_id = v_me.id;
    else
      -- Único ponto que trava a sala: recontagem da barra coletiva no instante da CONCLUSÃO.
      -- Ordem de travas rooms -> player_secrets, igual às demais RPCs (evita deadlock).
      select * into v_room from public.rooms where id = p_room_id for update;

      update public.player_secrets
      set completed_task_ids = case when p_task_id = any(completed_task_ids) then completed_task_ids else array_append(completed_task_ids, p_task_id) end
      where player_id = v_me.id;

      insert into public.credited_player_tasks (room_id, player_id, task_id)
      values (p_room_id, v_me.id, p_task_id)
      on conflict (room_id, player_id, task_id) do nothing;

      select count(*)::int into v_crew_count
      from public.player_secrets where room_id = p_room_id and role = 'crewmate';

      select count(*)::int into v_credited_count
      from public.credited_player_tasks where room_id = p_room_id;

      v_new_blocks := least(
        v_room.total_task_blocks,
        floor(
          (v_credited_count::numeric / greatest(1, v_crew_count * coalesce(array_length(v_room.assigned_task_ids, 1), 1))::numeric)
          * v_room.total_task_blocks + 0.000001
        )::int
      );

      -- Monotônico e só quando muda: evita eventos postgres_changes inúteis (cascata de snapshots).
      if v_room.phase = 'playing' and v_new_blocks > v_room.completed_task_blocks then
        update public.rooms
        set completed_task_blocks = v_new_blocks, updated_at = now()
        where id = p_room_id;

        perform public._evaluate_match_victory(p_room_id, false);
      end if;
    end if;
  end if;

  v_res := jsonb_build_object(
    'ok', v_ok,
    'completed', v_completed,
    'message', v_msg,
    'errorCategory', v_err_cat,
    'shortCircuitDetected', v_short
  ) || v_extra;

  if p_idempotency_key is not null and v_ok then
    insert into public.idempotency_keys (key, user_id, action, response)
    values (p_idempotency_key, v_uid, 'validate_task_step', v_res)
    on conflict (key) do nothing;
  end if;

  return v_res;
end;
$$;

create or replace function public.attempt_elimination(
  p_room_id uuid,
  p_target_player_id uuid,
  p_idempotency_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_room public.rooms%rowtype;
  v_imp public.match_players%rowtype;
  v_imp_sec public.player_secrets%rowtype;
  v_target public.match_players%rowtype;
  v_target_sec public.player_secrets%rowtype;
  v_cd int;
  v_res jsonb;
  v_cached jsonb;
begin
  if p_idempotency_key is not null then
    select response into v_cached from public.idempotency_keys where key = p_idempotency_key and user_id = v_uid;
    if found then return v_cached; end if;
  end if;

  select * into v_room from public.rooms where id = p_room_id for update;
  if not found or v_room.phase <> 'playing' then
    return jsonb_build_object('ok', false, 'error', 'Eliminações só ocorrem durante a exploração.');
  end if;

  select * into v_imp from public.match_players where room_id = p_room_id and user_id = v_uid;
  if not found or v_imp.status <> 'alive' then
    return jsonb_build_object('ok', false, 'error', 'Apenas um Impostor vivo pode eliminar.');
  end if;
  select * into v_imp_sec from public.player_secrets where player_id = v_imp.id;
  if v_imp_sec.role <> 'impostor' then
    return jsonb_build_object('ok', false, 'error', 'Apenas um Impostor vivo pode eliminar.');
  end if;

  select * into v_target from public.match_players where id = p_target_player_id and room_id = p_room_id;
  if not found or v_target.status <> 'alive' then
    return jsonb_build_object('ok', false, 'error', 'Alvo inválido ou já eliminado.');
  end if;
  select * into v_target_sec from public.player_secrets where player_id = v_target.id;
  if v_target_sec.role = 'impostor' then
    return jsonb_build_object('ok', false, 'error', 'Não é possível eliminar outro Impostor.');
  end if;

  if v_imp.sector_id <> v_target.sector_id then
    return jsonb_build_object('ok', false, 'error', 'Você precisa estar no mesmo setor que o alvo.');
  end if;

  if v_room.immunity_ends_at is not null and clock_timestamp() < v_room.immunity_ends_at then
    return jsonb_build_object('ok', false, 'error', 'Imunidade inicial ativa!');
  end if;

  v_cd := coalesce((v_room.config ->> 'killCooldownSeconds')::int, 35);
  if v_imp_sec.last_kill_at is not null and clock_timestamp() < v_imp_sec.last_kill_at + make_interval(secs => v_cd) then
    return jsonb_build_object('ok', false, 'error', 'Recarga de eliminação ainda ativa.');
  end if;

  -- 1ª eliminação liberada (carga inicial = 1); da 2ª em diante exige 1 desafio rápido acertado.
  if coalesce(v_imp_sec.kill_charges, 0) < 1 then
    return jsonb_build_object(
      'ok', false,
      'needsRecharge', true,
      'error', 'Responda 1 desafio rápido para recarregar eliminação.'
    );
  end if;

  update public.match_players set status = 'ghost' where id = v_target.id;
  update public.player_secrets
  set last_kill_at = clock_timestamp(), kill_charges = kill_charges - 1
  where player_id = v_imp.id;

  insert into public.bodies (room_id, victim_id, victim_name, victim_suit_color_id, sector_id)
  values (p_room_id, v_target.id, v_target.name, v_target.suit_color_id, v_target.sector_id);

  perform public._evaluate_match_victory(p_room_id, false);

  -- Resposta PRIVADA ao próprio Impostor (nunca vai para Presence/Broadcast/Telão).
  v_res := jsonb_build_object('ok', true, 'killCharges', greatest(0, v_imp_sec.kill_charges - 1));
  if p_idempotency_key is not null then
    insert into public.idempotency_keys (key, user_id, action, response)
    values (p_idempotency_key, v_uid, 'attempt_elimination', v_res)
    on conflict (key) do nothing;
  end if;
  return v_res;
end;
$$;

create or replace function public.trigger_sabotage(
  p_room_id uuid,
  p_sabotage_id public.sabotage_id_t,
  p_payload jsonb default '{}'::jsonb,
  p_idempotency_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_room public.rooms%rowtype;
  v_imp public.match_players%rowtype;
  v_imp_sec public.player_secrets%rowtype;
  v_skey public.sabotage_answer_keys%rowtype;
  v_cd int;
  v_dur int;
  v_sab_row_id uuid;
  v_res jsonb;
begin
  select * into v_room from public.rooms where id = p_room_id for update;
  if not found or v_room.phase <> 'playing' then
    return jsonb_build_object('ok', false, 'error', 'Sabotagens só podem ser acionadas em exploração.');
  end if;

  if exists (select 1 from public.sabotages where room_id = p_room_id and resolved = false) then
    return jsonb_build_object('ok', false, 'error', 'Já existe uma sabotagem ativa na nave.');
  end if;

  select * into v_imp from public.match_players where room_id = p_room_id and user_id = v_uid;
  if not found or v_imp.status <> 'alive' then
    return jsonb_build_object('ok', false, 'error', 'Apenas um Impostor vivo pode sabotar.');
  end if;
  select * into v_imp_sec from public.player_secrets where player_id = v_imp.id;
  if v_imp_sec.role <> 'impostor' then
    return jsonb_build_object('ok', false, 'error', 'Apenas um Impostor vivo pode sabotar.');
  end if;

  v_cd := coalesce((v_room.config ->> 'sabotageCooldownSeconds')::int, 60);
  if v_imp_sec.last_sabotage_at is not null and clock_timestamp() < v_imp_sec.last_sabotage_at + make_interval(secs => v_cd) then
    return jsonb_build_object('ok', false, 'error', 'Recarga de sabotagem ainda ativa.');
  end if;

  select * into v_skey from public.sabotage_answer_keys where sabotage_id = p_sabotage_id;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'Sabotagem não configurada no servidor.');
  end if;

  -- Sabotar exige domínio do conteúdo: 1 desafio rápido ACERTADO (sabotage_unlock), consumido no uso.
  -- O antigo microdesafio "faça errado de propósito" foi removido (nunca premiar erro).
  if not coalesce(v_imp_sec.sabotage_unlocked, false) then
    return jsonb_build_object(
      'ok', false,
      'needsUnlock', true,
      'error', 'Acerte 1 desafio rápido para liberar a sabotagem.'
    );
  end if;

  v_dur := coalesce((v_skey.answer_spec ->> 'durationSeconds')::int, 45);
  insert into public.sabotages (room_id, sabotage_id, sector_id, title, expires_at)
  values (
    p_room_id,
    p_sabotage_id,
    v_skey.sector_id,
    case when p_sabotage_id = 'sabotage_cafeteria' then 'Falsa Proporção na Cafeteria' else 'Curto-Circuito na Elétrica' end,
    clock_timestamp() + make_interval(secs => v_dur)
  )
  returning id into v_sab_row_id;

  insert into public.sabotage_audit (sabotage_row_id, room_id, triggered_by_player_id)
  values (v_sab_row_id, p_room_id, v_imp.id);

  update public.player_secrets
  set last_sabotage_at = clock_timestamp(), sabotage_unlocked = false
  where player_id = v_imp.id;

  v_res := jsonb_build_object('ok', true);
  if p_idempotency_key is not null then
    insert into public.idempotency_keys (key, user_id, action, response)
    values (p_idempotency_key, v_uid, 'trigger_sabotage', v_res)
    on conflict (key) do nothing;
  end if;
  return v_res;
end;
$$;

create or replace function public.get_telao_public_snapshot(p_hub_id uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_hub public.hubs%rowtype;
  v_rooms jsonb;
  v_topics jsonb;
  v_events jsonb;
  v_broadcast jsonb := null;
begin
  if not public.is_authenticated_teacher() then
    raise exception 'Apenas o professor autenticado pode consultar o Telão da turma.';
  end if;

  if p_hub_id is not null then
    select * into v_hub from public.hubs where id = p_hub_id and teacher_id = v_uid;
  else
    select * into v_hub from public.hubs where teacher_id = v_uid order by created_at asc limit 1;
  end if;

  if not found then
    insert into public.hubs (teacher_id, title)
    values (v_uid, 'Turma Operação Nave Skeld')
    returning * into v_hub;
  end if;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'roomId', r.id,
        'label', r.label,
        'code', case when r.code_hidden then 'OCULTO' else r.code end,
        'codeHidden', r.code_hidden,
        'phase', r.phase,
        'isPaused', r.is_paused,
        'missionModule', coalesce(r.config ->> 'missionModule', 'completa'),
        'completedTaskBlocks', r.completed_task_blocks,
        'totalTaskBlocks', r.total_task_blocks,
        'playerCount', (select count(*)::int from public.match_players mp where mp.room_id = r.id),
        'livingCrewCount', (
          select count(*)::int
          from public.match_players mp
          join public.player_secrets ps on ps.player_id = mp.id
          where mp.room_id = r.id and mp.status = 'alive' and ps.role = 'crewmate'
        ),
        'impostorsRemaining', (
          select count(*)::int
          from public.match_players mp
          join public.player_secrets ps on ps.player_id = mp.id
          where mp.room_id = r.id and mp.status = 'alive' and ps.role = 'impostor'
        ),
        'eliminatedCount', (
          select count(*)::int from public.match_players mp
          where mp.room_id = r.id and mp.status = 'ghost'
        ),
        'ejectedCount', (
          select count(*)::int from public.match_players mp
          where mp.room_id = r.id and mp.status = 'ejected'
        ),
        'meetingsHeld', (
          select count(*)::int from public.meetings m where m.room_id = r.id
        ),
        'winner', r.winner,
        'victoryReason', r.victory_reason,
        'startedAt', case when r.started_at is null then null else (extract(epoch from r.started_at) * 1000)::bigint end,
        'activeSabotage', (
          select jsonb_build_object(
            'id', s.sabotage_id,
            'sectorId', s.sector_id,
            'title', s.title,
            'expiresAt', (extract(epoch from s.expires_at) * 1000)::bigint
          )
          from public.sabotages s
          where s.room_id = r.id and s.resolved = false
          order by s.created_at desc
          limit 1
        )
      )
      order by r.label asc, r.id asc
    ),
    '[]'::jsonb
  )
  into v_rooms
  from public.rooms r
  where r.hub_id = v_hub.id;

  -- Acurácia agregada por conteúdo matemático da turma INTEIRA (zero nomes individuais)
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'mathTopic', t.math_topic,
        'attempts', t.attempts,
        'correct', t.correct,
        'accuracyPct', case when t.attempts > 0 then round((t.correct::numeric / t.attempts) * 100)::int else 0 end
      )
      order by t.attempts desc, t.math_topic asc
    ),
    '[]'::jsonb
  )
  into v_topics
  from (
    select
      l.math_topic,
      count(*)::int as attempts,
      count(*) filter (where l.is_correct)::int as correct
    from public.task_attempt_logs l
    join public.rooms r on r.id = l.room_id
    where r.hub_id = v_hub.id
      -- Recargas do Impostor (quick:imp:*) só entram na estatística pública após o fim da partida
      and (r.phase = 'ended' or l.task_id not like 'quick:imp:%')
    group by l.math_topic
  ) t;

  -- Faixa de eventos agregados SEM spoilers (sem nome de autor de kill ou papel secreto oculto)
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', ev.id,
        'roomId', ev.room_id,
        'roomLabel', ev.room_label,
        'tone', ev.tone,
        'text', ev.text,
        'timestamp', ev.ts
      )
      order by ev.ts desc
    ),
    '[]'::jsonb
  )
  into v_events
  from (
    select
      m.id,
      r.id as room_id,
      r.label as room_label,
      'warning'::text as tone,
      case
        when m.reason = 'body_report' then format('Corpo reportado em %s!', r.label)
        else format('Reunião de emergência na %s!', r.label)
      end as text,
      (extract(epoch from m.started_at) * 1000)::bigint as ts
    from public.meetings m
    join public.rooms r on r.id = m.room_id
    where r.hub_id = v_hub.id
    union all
    select
      s.id,
      r.id as room_id,
      r.label as room_label,
      case when s.resolved then 'success' else 'danger' end as tone,
      case
        when s.resolved then format('%s conteve %s!', r.label, s.title)
        else format('Sabotagem em %s: %s!', r.label, s.title)
      end as text,
      (extract(epoch from s.created_at) * 1000)::bigint as ts
    from public.sabotages s
    join public.rooms r on r.id = s.room_id
    where r.hub_id = v_hub.id
    order by ts desc
    limit 16
  ) ev;

  select jsonb_build_object(
    'text', r.broadcast_message,
    'sentAt', (extract(epoch from r.broadcast_sent_at) * 1000)::bigint
  )
  into v_broadcast
  from public.rooms r
  where r.hub_id = v_hub.id
    and r.broadcast_show_on_telao = true
    and r.broadcast_message is not null
    and char_length(trim(r.broadcast_message)) > 0
  order by r.broadcast_sent_at desc nulls last
  limit 1;

  return jsonb_build_object(
    'ok', true,
    'serverNow', (extract(epoch from clock_timestamp()) * 1000)::bigint,
    'hubId', v_hub.id,
    'title', v_hub.title,
    'broadcast', v_broadcast,
    'rooms', v_rooms,
    'topics', v_topics,
    'events', v_events
  );
end;
$$;

create or replace function public.fetch_room_snapshot(p_room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_room public.rooms%rowtype;
  v_me public.match_players%rowtype;
  v_my_secret public.player_secrets%rowtype;
  v_is_teacher boolean := false;
  v_players jsonb;
  v_bodies jsonb;
  v_sabotage jsonb;
  v_meeting jsonb;
  v_my_logs jsonb;
  v_events jsonb := '[]'::jsonb;
  v_fellow_impostors jsonb := '[]'::jsonb;
  v_revealed_roles jsonb := null;
  v_my_vote text := null;
begin
  if v_uid is null then
    raise exception 'Sessão autenticada obrigatória.';
  end if;

  select * into v_room from public.rooms where id = p_room_id;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'Sala não encontrada.');
  end if;

  v_is_teacher := (v_room.teacher_id = v_uid) and public.is_authenticated_teacher();

  select * into v_me
  from public.match_players
  where room_id = p_room_id and user_id = v_uid;

  if not v_is_teacher and v_me.id is null then
    return jsonb_build_object('ok', false, 'error', 'Você não faz parte desta equipe.');
  end if;

  if v_me.id is not null then
    select * into v_my_secret
    from public.player_secrets
    where player_id = v_me.id and room_id = p_room_id;

    if v_my_secret.role = 'impostor' then
      select coalesce(jsonb_agg(mp.id order by mp.joined_at), '[]'::jsonb)
      into v_fellow_impostors
      from public.player_secrets ps
      join public.match_players mp on mp.id = ps.player_id
      where ps.room_id = p_room_id
        and ps.role = 'impostor'
        and ps.player_id <> v_me.id;
    end if;
  end if;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', mp.id,
        'name', mp.name,
        'suitColorId', mp.suit_color_id,
        'sectorId', mp.sector_id,
        'status', mp.status,
        'connectionStatus', mp.connection_status,
        'isAbsent', mp.is_absent,
        'hasReportedBody', mp.has_reported_body,
        'hasVotedCurrentMeeting', mp.has_voted_current_meeting,
        'emergencyCallsUsed', mp.emergency_calls_used,
        'completedTaskIds', case when mp.id = v_me.id then to_jsonb(coalesce(v_my_secret.completed_task_ids, '{}'::text[])) else '[]'::jsonb end,
        'fakeTaskIds', case when mp.id = v_me.id then to_jsonb(coalesce(v_my_secret.fake_task_ids, '{}'::text[])) else '[]'::jsonb end
      )
      order by mp.joined_at asc
    ),
    '[]'::jsonb
  )
  into v_players
  from public.match_players mp
  where mp.room_id = p_room_id;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', b.id,
        'victimId', b.victim_id,
        'victimName', b.victim_name,
        'victimSuitColorId', b.victim_suit_color_id,
        'sectorId', b.sector_id,
        'createdAt', (extract(epoch from b.created_at) * 1000)::bigint
      )
      order by b.created_at asc
    ),
    '[]'::jsonb
  )
  into v_bodies
  from public.bodies b
  where b.room_id = p_room_id and b.reported = false;

  select jsonb_build_object(
    'id', s.sabotage_id,
    'sectorId', s.sector_id,
    'title', s.title,
    'triggeredByPlayerId', '',
    'expiresAt', (extract(epoch from s.expires_at) * 1000)::bigint,
    'resolved', s.resolved
  )
  into v_sabotage
  from public.sabotages s
  where s.room_id = p_room_id and s.resolved = false
  order by s.created_at desc
  limit 1;

  select (
    select case when mv.is_skip then 'skip' else mv.target_player_id::text end
    from public.meeting_votes mv
    where mv.meeting_id = m.id and mv.voter_id = v_me.id
    limit 1
  )
  into v_my_vote
  from public.meetings m
  where m.room_id = p_room_id and m.closed = false
  order by m.started_at desc
  limit 1;

  select jsonb_build_object(
    'id', m.id,
    'reason', m.reason,
    'calledByPlayerId', m.called_by_player_id,
    'calledByName', m.called_by_name,
    'victimName', m.victim_name,
    'sectorId', m.sector_id,
    'startedAt', (extract(epoch from m.started_at) * 1000)::bigint,
    'discussionEndsAt', (extract(epoch from m.discussion_ends_at) * 1000)::bigint,
    'votingEndsAt', (extract(epoch from m.voting_ends_at) * 1000)::bigint,
    'ejectionResult', m.ejection_result,
    'votes', case
      when v_room.phase in ('ejection', 'ended') then (
        select coalesce(jsonb_object_agg(mv.voter_id::text, case when mv.is_skip then 'skip' else mv.target_player_id::text end), '{}'::jsonb)
        from public.meeting_votes mv where mv.meeting_id = m.id
      )
      when v_me.id is not null and v_my_vote is not null then jsonb_build_object(v_me.id::text, v_my_vote)
      else '{}'::jsonb
    end,
    'chatMessages', (
      select coalesce(
        jsonb_agg(
          jsonb_build_object(
            'id', msg.id,
            'senderId', msg.sender_id,
            'senderName', msg.sender_name,
            'suitColorId', msg.suit_color_id,
            'channel', msg.channel,
            'text', msg.body,
            'timestamp', (extract(epoch from msg.created_at) * 1000)::bigint
          )
          order by msg.created_at asc
        ),
        '[]'::jsonb
      )
      from public.meeting_messages msg
      where msg.meeting_id = m.id
        and (
          msg.channel = 'meeting_alive'
          or (msg.channel = 'ghost' and v_me.id is not null and v_me.status in ('ghost', 'ejected'))
        )
    )
  )
  into v_meeting
  from public.meetings m
  where m.room_id = p_room_id and m.closed = false
  order by m.started_at desc
  limit 1;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', l.id,
        'playerId', l.player_id,
        'playerName', mp.name,
        'taskId', l.task_id,
        'taskTitle', l.task_title,
        'mathTopic', l.math_topic,
        'isCorrect', l.is_correct,
        'errorCategory', l.error_category,
        'shortCircuitDetected', l.short_circuit_detected,
        'timestamp', (extract(epoch from l.created_at) * 1000)::bigint,
        'asImpostorDisguise', case when v_room.phase = 'ended' then l.as_impostor_disguise else null end
      )
      order by l.created_at desc
    ),
    '[]'::jsonb
  )
  into v_my_logs
  from public.task_attempt_logs l
  join public.match_players mp on mp.id = l.player_id
  where l.room_id = p_room_id and (v_is_teacher or l.player_id = v_me.id);

  if v_room.phase = 'ended' then
    select coalesce(jsonb_object_agg(ps.player_id::text, ps.role), '{}'::jsonb)
    into v_revealed_roles
    from public.player_secrets ps where ps.room_id = p_room_id;
  end if;

  return jsonb_build_object(
    'ok', true,
    'serverNow', (extract(epoch from clock_timestamp()) * 1000)::bigint,
    'isTeacher', v_is_teacher,
    'myPlayerId', v_me.id,
    'mySecret', case
      when v_me.id is not null and v_my_secret.player_id is not null then jsonb_build_object(
        'role', v_my_secret.role,
        'fellowImpostorIds', v_fellow_impostors,
        'lastKillAt', case when v_my_secret.last_kill_at is null then null else (extract(epoch from v_my_secret.last_kill_at) * 1000)::bigint end,
        'lastSabotageAt', case when v_my_secret.last_sabotage_at is null then null else (extract(epoch from v_my_secret.last_sabotage_at) * 1000)::bigint end,
        'lastChatAt', case when v_my_secret.last_chat_at is null then null else (extract(epoch from v_my_secret.last_chat_at) * 1000)::bigint end,
        'answerLockedUntil', case
          when v_my_secret.answer_locked_until is null or v_my_secret.answer_locked_until <= clock_timestamp() then null
          else (extract(epoch from v_my_secret.answer_locked_until) * 1000)::bigint
        end
      ) || case
        when v_my_secret.role = 'impostor' then jsonb_build_object(
          'killCharges', v_my_secret.kill_charges,
          'sabotageUnlocked', v_my_secret.sabotage_unlocked
        )
        else '{}'::jsonb
      end
      else null
    end,
    'revealedRoles', v_revealed_roles,
    'room', jsonb_build_object(
      'roomId', v_room.id,
      'hubId', v_room.hub_id,
      'code', v_room.code,
      'label', v_room.label,
      'phase', v_room.phase,
      'isPaused', v_room.is_paused,
      'joinLocked', v_room.join_locked,
      'codeHidden', v_room.code_hidden,
      'broadcastMessage', v_room.broadcast_message,
      'config', v_room.config,
      'assignedTaskIds', to_jsonb(v_room.assigned_task_ids),
      'completedTaskBlocks', v_room.completed_task_blocks,
      'totalTaskBlocks', v_room.total_task_blocks,
      'players', v_players,
      'bodies', v_bodies,
      'activeSabotage', v_sabotage,
      'meeting', v_meeting,
      'winner', v_room.winner,
      'victoryReason', v_room.victory_reason,
      'startedAt', case when v_room.started_at is null then null else (extract(epoch from v_room.started_at) * 1000)::bigint end,
      'immunityEndsAt', case when v_room.immunity_ends_at is null then null else (extract(epoch from v_room.immunity_ends_at) * 1000)::bigint end,
      'attemptLogs', v_my_logs,
      'events', v_events
    )
  );
end;
$$;

-- Permissões estritas
revoke all on function public._wrong_answer_lock_seconds(int) from public;
revoke all on function public._module_quick_topics(text) from public;
revoke all on function public._normalize_quick_value(text) from public;
revoke all on function public._check_quick_answer(text, jsonb, jsonb) from public;
revoke all on function public.request_quick_challenge(uuid, public.quick_purpose_t, text) from public;
revoke all on function public.answer_quick_challenge(uuid, jsonb, text) from public;
revoke all on function public.validate_task_step(uuid, text, text, jsonb, text) from public;
revoke all on function public.attempt_elimination(uuid, uuid, text) from public;
revoke all on function public.trigger_sabotage(uuid, public.sabotage_id_t, jsonb, text) from public;
revoke all on function public.fetch_room_snapshot(uuid) from public;

grant execute on function public.request_quick_challenge(uuid, public.quick_purpose_t, text) to authenticated;
grant execute on function public.answer_quick_challenge(uuid, jsonb, text) to authenticated;
grant execute on function public.validate_task_step(uuid, text, text, jsonb, text) to authenticated;
grant execute on function public.attempt_elimination(uuid, uuid, text) to authenticated;
grant execute on function public.trigger_sabotage(uuid, public.sabotage_id_t, jsonb, text) to authenticated;
grant execute on function public.fetch_room_snapshot(uuid) to authenticated;

-- >>> SEÇÃO 8/10: 0008_quick_modules_potenciacao_radiciacao.sql <<<
-- =============================================================================
-- 0008 — Módulos rápidos de Potenciação e Radiciação (8º/9º ano)
-- 1. Novos módulos selecionáveis: 'potenciacao' (6 estações), 'radiciacao' (5) e 'pot_rad' (6).
-- 2. Tasks-estação (kind = 'quick_station'): cada estação = 1 desafio rápido (10–40 s,
--    1–2 interações). Cada aluno recebe uma VARIANTE sorteada (anti-cola entre vizinhos).
-- 3. request/answer_quick_challenge passam a creditar estações (barra coletiva + disfarce do
--    Impostor), com a mesma pausa anti-chute e dica curta após erro.
-- As estações abaixo NÃO contêm gabarito (só setor, tópico e famílias de pergunta);
-- perguntas e respostas ficam no seed privado (supabase/seed_private/, gitignored).
-- =============================================================================

alter type public.mission_module_t add value if not exists 'potenciacao';
alter type public.mission_module_t add value if not exists 'radiciacao';
alter type public.mission_module_t add value if not exists 'pot_rad';

alter table public.quick_question_bank add column if not exists family text;
create index if not exists quick_question_bank_family_idx on public.quick_question_bank (family) where active;

-- Estações (sem gabarito): setor + tópico + famílias de pergunta aceitas
insert into public.task_answer_keys (task_id, sector_id, kind, answer_spec) values
  ('pot_cartas_energia',    'reator',       'quick_station', '{"topic":"potenciacao","families":["P1"]}'),
  ('pot_expoente_perdido',  'eletrica',     'quick_station', '{"topic":"potenciacao","families":["P2"]}'),
  ('pot_fusao_reatores',    'motores',      'quick_station', '{"topic":"potenciacao","families":["P3"]}'),
  ('pot_ejetar_erro',       'cafeteria',    'quick_station', '{"topic":"potenciacao","families":["P4"]}'),
  ('pot_distancia_estelar', 'navegacao',    'quick_station', '{"topic":"potenciacao","families":["P5"]}'),
  ('pot_comparador',        'comunicacoes', 'quick_station', '{"topic":"potenciacao","families":["P6"]}'),
  ('rad_raiz_exata',        'medbay',       'quick_station', '{"topic":"radiciacao","families":["R1"]}'),
  ('rad_nucleo_reator',     'reator',       'quick_station', '{"topic":"radiciacao","families":["R1F"]}'),
  ('rad_painel_quadrado',   'armazem',      'quick_station', '{"topic":"radiciacao","families":["R2"]}'),
  ('rad_pareamento',        'hangares',     'quick_station', '{"topic":"radiciacao","families":["R3"]}'),
  ('rad_ejetar_erro',       'cafeteria',    'quick_station', '{"topic":"radiciacao","families":["R4"]}')
on conflict (task_id) do update set
  sector_id = excluded.sector_id,
  kind = excluded.kind,
  answer_spec = excluded.answer_spec;

-- Crédito de conclusão de task (estações rápidas). Ordem de travas: rooms -> player_secrets.
create or replace function public._credit_task_completion(
  p_room_id uuid,
  p_player_id uuid,
  p_task_id text
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_room public.rooms%rowtype;
  v_sec public.player_secrets%rowtype;
  v_crew_count int;
  v_credited_count int;
  v_new_blocks int;
begin
  select * into v_room from public.rooms where id = p_room_id for update;
  select * into v_sec from public.player_secrets where player_id = p_player_id;

  if v_sec.role = 'impostor' then
    -- Disfarce: conta como "feita" só para o próprio Impostor; não move a barra real
    update public.player_secrets
    set fake_task_ids = case when p_task_id = any(fake_task_ids) then fake_task_ids else array_append(fake_task_ids, p_task_id) end
    where player_id = p_player_id;
    return true;
  end if;

  update public.player_secrets
  set completed_task_ids = case when p_task_id = any(completed_task_ids) then completed_task_ids else array_append(completed_task_ids, p_task_id) end
  where player_id = p_player_id;

  insert into public.credited_player_tasks (room_id, player_id, task_id)
  values (p_room_id, p_player_id, p_task_id)
  on conflict (room_id, player_id, task_id) do nothing;

  select count(*)::int into v_crew_count
  from public.player_secrets where room_id = p_room_id and role = 'crewmate';
  select count(*)::int into v_credited_count
  from public.credited_player_tasks where room_id = p_room_id;

  v_new_blocks := least(
    v_room.total_task_blocks,
    floor(
      (v_credited_count::numeric / greatest(1, v_crew_count * coalesce(array_length(v_room.assigned_task_ids, 1), 1))::numeric)
      * v_room.total_task_blocks + 0.000001
    )::int
  );

  if v_room.phase = 'playing' and v_new_blocks > v_room.completed_task_blocks then
    update public.rooms
    set completed_task_blocks = v_new_blocks, updated_at = now()
    where id = p_room_id;
    perform public._evaluate_match_victory(p_room_id, false);
  end if;
  return true;
end;
$$;

create or replace function public._module_meta(p_module text)
returns jsonb
language plpgsql
immutable
as $$
begin
  case p_module
    when 'aula1' then
      return jsonb_build_object(
        'totalBlocks', 5,
        'taskIds', jsonb_build_array('cafeteria_combustivel','cafeteria_falsa_proporcao','armazem_calibracao','motores_abastecer','navegacao_asteroides')
      );
    when 'aula2' then
      return jsonb_build_object(
        'totalBlocks', 4,
        'taskIds', jsonb_build_array('eletrica_aquecimento','eletrica_nivel1','reator_nivel2','hangares_nivel3')
      );
    when 'aula3' then
      return jsonb_build_object(
        'totalBlocks', 4,
        'taskIds', jsonb_build_array('comunicacoes_sombras','medbay_scan')
      );
    when 'turbo' then
      return jsonb_build_object(
        'totalBlocks', 5,
        'taskIds', jsonb_build_array('cafeteria_combustivel','cafeteria_falsa_proporcao','armazem_calibracao','motores_abastecer','eletrica_nivel1','hangares_nivel3','comunicacoes_sombras','medbay_scan')
      );
    when 'potenciacao' then
      return jsonb_build_object(
        'totalBlocks', 6,
        'taskIds', jsonb_build_array('pot_cartas_energia','pot_expoente_perdido','pot_fusao_reatores','pot_ejetar_erro','pot_distancia_estelar','pot_comparador')
      );
    when 'radiciacao' then
      return jsonb_build_object(
        'totalBlocks', 5,
        'taskIds', jsonb_build_array('rad_raiz_exata','rad_nucleo_reator','rad_painel_quadrado','rad_pareamento','rad_ejetar_erro')
      );
    when 'pot_rad' then
      return jsonb_build_object(
        'totalBlocks', 6,
        'taskIds', jsonb_build_array('pot_cartas_energia','pot_fusao_reatores','pot_ejetar_erro','rad_raiz_exata','rad_painel_quadrado','rad_pareamento')
      );
    else
      return jsonb_build_object(
        'totalBlocks', 7,
        'taskIds', jsonb_build_array('cafeteria_combustivel','cafeteria_falsa_proporcao','armazem_calibracao','motores_abastecer','navegacao_asteroides','eletrica_aquecimento','eletrica_nivel1','reator_nivel2','hangares_nivel3','comunicacoes_sombras','medbay_scan')
      );
  end case;
end;
$$;

create or replace function public.request_quick_challenge(
  p_room_id uuid,
  p_purpose public.quick_purpose_t,
  p_task_id text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_room public.rooms%rowtype;
  v_me public.match_players%rowtype;
  v_sec public.player_secrets%rowtype;
  v_ch public.player_quick_challenges%rowtype;
  v_q public.quick_question_bank%rowtype;
  v_topics public.math_topic_t[];
  v_prompt jsonb;
  v_key public.task_answer_keys%rowtype;
  v_families text[];
begin
  select * into v_room from public.rooms where id = p_room_id;
  if not found or v_room.phase <> 'playing' then
    return jsonb_build_object('ok', false, 'error', 'Desafios só durante a exploração.');
  end if;

  select * into v_me from public.match_players where room_id = p_room_id and user_id = v_uid;
  -- Tasks: vivos e fantasmas (como nas tasks atuais). Poderes do Impostor: só vivos.
  if not found or v_me.status = 'ejected' or (p_purpose <> 'task' and v_me.status <> 'alive') then
    return jsonb_build_object('ok', false, 'error', 'Ação indisponível.');
  end if;

  -- Trava a linha do próprio jogador (evita 2 desafios simultâneos por clique duplo)
  select * into v_sec from public.player_secrets where player_id = v_me.id for update;

  if p_purpose = 'task' then
    select * into v_key from public.task_answer_keys where task_id = p_task_id;
    if not found or v_key.kind <> 'quick_station' then
      return jsonb_build_object('ok', false, 'error', 'Esta estação não usa desafio rápido.');
    end if;
    if not (p_task_id = any(v_room.assigned_task_ids)) then
      return jsonb_build_object('ok', false, 'error', 'Esta tarefa não faz parte da missão atual.');
    end if;
    if v_me.sector_id <> v_key.sector_id then
      return jsonb_build_object('ok', false, 'error', 'Você precisa estar no setor da tarefa.');
    end if;
    if (v_sec.role = 'crewmate' and p_task_id = any(v_sec.completed_task_ids))
       or (v_sec.role = 'impostor' and p_task_id = any(v_sec.fake_task_ids)) then
      return jsonb_build_object('ok', false, 'error', 'Estação já concluída por você.');
    end if;
    select array_agg(f) into v_families from jsonb_array_elements_text(v_key.answer_spec -> 'families') as t(f);
  -- Propósitos do Impostor: resposta genérica para qualquer outro papel (sem confirmar nada)
  elsif v_sec.role <> 'impostor' then
    return jsonb_build_object('ok', false, 'error', 'Ação indisponível.');
  end if;
  if p_purpose = 'kill_recharge' and v_sec.kill_charges >= 1 then
    return jsonb_build_object('ok', false, 'error', 'Sua eliminação já está carregada.', 'killCharges', v_sec.kill_charges);
  end if;
  if p_purpose = 'sabotage_unlock' and v_sec.sabotage_unlocked then
    return jsonb_build_object('ok', false, 'error', 'Sabotagem já liberada.', 'sabotageUnlocked', true);
  end if;

  if v_sec.answer_locked_until is not null and clock_timestamp() < v_sec.answer_locked_until then
    return jsonb_build_object(
      'ok', false, 'locked', true,
      'lockedUntil', (extract(epoch from v_sec.answer_locked_until) * 1000)::bigint,
      'error', 'Releia a dica: o próximo desafio libera em instantes.'
    );
  end if;

  -- Expira desafios vencidos e reaproveita o aberto (impede "rolar" até achar pergunta fácil)
  update public.player_quick_challenges
  set status = 'expired'
  where player_id = v_me.id and status = 'open' and expires_at <= clock_timestamp();

  select * into v_ch
  from public.player_quick_challenges
  where player_id = v_me.id and purpose = p_purpose and status = 'open'
    and (p_purpose <> 'task' or task_id = p_task_id)
  order by issued_at desc
  limit 1;

  if found then
    select * into v_q from public.quick_question_bank where id = v_ch.question_id;
  elsif p_purpose = 'task' then
    -- Estação: sorteia variante inédita da(s) família(s) da estação (anti-cola entre vizinhos)
    select * into v_q from public.quick_question_bank q
    where q.active and q.family = any(v_families)
      and not exists (
        select 1 from public.player_quick_challenges c
        where c.player_id = v_me.id and c.question_id = q.id
      )
    order by random() limit 1;
    if not found then
      select * into v_q from public.quick_question_bank q
      where q.active and q.family = any(v_families)
      order by random() limit 1;
    end if;
    if not found then
      return jsonb_build_object('ok', false, 'error', 'Banco de desafios vazio: peça ao professor para carregar o seed privado.');
    end if;
    insert into public.player_quick_challenges (room_id, player_id, question_id, purpose, task_id, expires_at)
    values (p_room_id, v_me.id, v_q.id, p_purpose, p_task_id, clock_timestamp() + interval '90 seconds')
    returning * into v_ch;
  else
    v_topics := public._module_quick_topics(v_room.config ->> 'missionModule');

    -- 1º: tópico do módulo, nível relâmpago, pergunta inédita para este jogador nesta sala
    select * into v_q from public.quick_question_bank q
    where q.active and q.tier = 'relampago' and q.topic = any(v_topics)
      and not exists (
        select 1 from public.player_quick_challenges c
        where c.player_id = v_me.id and c.question_id = q.id
      )
    order by random() limit 1;

    -- 2º: tópico do módulo (permite repetir)
    if not found then
      select * into v_q from public.quick_question_bank q
      where q.active and q.tier = 'relampago' and q.topic = any(v_topics)
      order by random() limit 1;
    end if;

    -- 3º: qualquer pergunta relâmpago ativa
    if not found then
      select * into v_q from public.quick_question_bank q
      where q.active and q.tier = 'relampago'
      order by random() limit 1;
    end if;

    if not found then
      return jsonb_build_object('ok', false, 'error', 'Banco de desafios vazio: peça ao professor para carregar o seed privado.');
    end if;

    insert into public.player_quick_challenges (room_id, player_id, question_id, purpose, task_id, expires_at)
    values (p_room_id, v_me.id, v_q.id, p_purpose, p_task_id, clock_timestamp() + interval '90 seconds')
    returning * into v_ch;
  end if;

  v_prompt := v_q.prompt;
  if jsonb_typeof(v_prompt -> 'options') = 'array' then
    v_prompt := jsonb_set(v_prompt, '{options}', (
      select jsonb_agg(e order by random()) from jsonb_array_elements(v_q.prompt -> 'options') e
    ));
  end if;
  if jsonb_typeof(v_prompt -> 'right') = 'array' then
    v_prompt := jsonb_set(v_prompt, '{right}', (
      select jsonb_agg(e order by random()) from jsonb_array_elements(v_q.prompt -> 'right') e
    ));
  end if;

  return jsonb_build_object(
    'ok', true,
    'challengeId', v_ch.id,
    'purpose', v_ch.purpose,
    'taskId', v_ch.task_id,
    'topic', v_q.topic,
    'format', v_q.format,
    'prompt', v_prompt,
    'expiresAt', (extract(epoch from v_ch.expires_at) * 1000)::bigint
  );
end;
$$;

create or replace function public.answer_quick_challenge(
  p_challenge_id uuid,
  p_answer jsonb,
  p_idempotency_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_ch public.player_quick_challenges%rowtype;
  v_me public.match_players%rowtype;
  v_room public.rooms%rowtype;
  v_sec public.player_secrets%rowtype;
  v_q public.quick_question_bank%rowtype;
  v_correct boolean;
  v_lock_secs int;
  v_locked_until timestamptz;
  v_res jsonb;
  v_cached jsonb;
  v_completed boolean := false;
begin
  if p_idempotency_key is not null then
    select response into v_cached from public.idempotency_keys where key = p_idempotency_key and user_id = v_uid;
    if found then return v_cached; end if;
  end if;

  select c.* into v_ch
  from public.player_quick_challenges c
  join public.match_players mp on mp.id = c.player_id
  where c.id = p_challenge_id and mp.user_id = v_uid
  for update of c;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'Desafio não encontrado.');
  end if;
  if v_ch.status <> 'open' then
    return jsonb_build_object('ok', false, 'error', 'Este desafio já foi respondido. Peça um novo.');
  end if;
  if clock_timestamp() >= v_ch.expires_at then
    update public.player_quick_challenges set status = 'expired' where id = v_ch.id;
    return jsonb_build_object('ok', false, 'expired', true, 'error', 'Tempo do desafio esgotado. Peça um novo.');
  end if;

  select * into v_room from public.rooms where id = v_ch.room_id;
  if not found or v_room.phase <> 'playing' then
    return jsonb_build_object('ok', false, 'error', 'Desafios só durante a exploração.');
  end if;
  select * into v_me from public.match_players where id = v_ch.player_id;
  if v_me.status = 'ejected' or (v_ch.purpose <> 'task' and v_me.status <> 'alive') then
    return jsonb_build_object('ok', false, 'error', 'Ação indisponível.');
  end if;

  -- Estações: sem trava antecipada (a conclusão trava rooms -> player_secrets, como nas tasks).
  -- Poderes do Impostor: trava a própria linha (cargas consistentes).
  if v_ch.purpose = 'task' then
    select * into v_sec from public.player_secrets where player_id = v_me.id;
  else
    select * into v_sec from public.player_secrets where player_id = v_me.id for update;
  end if;
  if v_sec.answer_locked_until is not null and clock_timestamp() < v_sec.answer_locked_until then
    return jsonb_build_object(
      'ok', false, 'locked', true,
      'lockedUntil', (extract(epoch from v_sec.answer_locked_until) * 1000)::bigint,
      'error', 'Aguarde a pausa terminar para responder.'
    );
  end if;

  select * into v_q from public.quick_question_bank where id = v_ch.question_id;
  v_correct := public._check_quick_answer(v_q.format, v_q.answer_spec, p_answer);

  if v_correct then
    update public.player_quick_challenges set status = 'correct' where id = v_ch.id;
    if v_ch.purpose = 'task' then
      v_completed := public._credit_task_completion(v_ch.room_id, v_me.id, v_ch.task_id);
    end if;
    update public.player_secrets
    set wrong_streak = 0,
        kill_charges = case when v_ch.purpose = 'kill_recharge' then least(1, kill_charges + 1) else kill_charges end,
        sabotage_unlocked = case when v_ch.purpose = 'sabotage_unlock' then true else sabotage_unlocked end
    where player_id = v_me.id
    returning * into v_sec;
  else
    v_lock_secs := public._wrong_answer_lock_seconds(v_sec.wrong_streak);
    -- Fecha o desafio: o próximo pedido sorteia OUTRA variante (sem eliminar alternativas no chute)
    update public.player_quick_challenges set status = 'wrong' where id = v_ch.id;
    update public.player_secrets
    set wrong_streak = least(wrong_streak + 1, 10),
        answer_locked_until = clock_timestamp() + make_interval(secs => v_lock_secs)
    where player_id = v_me.id
    returning * into v_sec;
    v_locked_until := v_sec.answer_locked_until;
  end if;

  -- Relatório do professor (recargas do Impostor ficam fora do Telão até o fim da partida)
  insert into public.task_attempt_logs (
    room_id, player_id, task_id, task_title, math_topic, topic,
    is_correct, error_category, short_circuit_detected, as_impostor_disguise
  )
  values (
    v_ch.room_id, v_me.id,
    case when v_ch.purpose = 'task' then v_ch.task_id else 'quick:imp:' || v_q.id end,
    case when v_ch.purpose = 'task' then v_ch.task_id else v_q.format end,
    v_q.topic::text, v_q.topic,
    v_correct, case when v_correct then null else 'conceito'::public.error_category_t end,
    false, (v_sec.role = 'impostor')
  );

  v_res := jsonb_build_object(
    'ok', true,
    'correct', v_correct,
    'purpose', v_ch.purpose,
    'message', case
      when not v_correct then 'Quase! Leia a dica e tente um novo desafio.'
      when v_ch.purpose = 'kill_recharge' then 'Carga de eliminação recarregada!'
      when v_ch.purpose = 'sabotage_unlock' then 'Sabotagem liberada!'
      else 'Estação concluída! Seu crédito entrou na barra da tripulação.'
    end,
    'completed', v_completed,
    'taskId', v_ch.task_id
  );
  if not v_correct then
    v_res := v_res || jsonb_build_object(
      'hint', v_q.hint,
      'lockSeconds', v_lock_secs,
      'lockedUntil', (extract(epoch from v_locked_until) * 1000)::bigint
    );
  end if;
  if v_sec.role = 'impostor' then
    v_res := v_res || jsonb_build_object(
      'killCharges', v_sec.kill_charges,
      'sabotageUnlocked', v_sec.sabotage_unlocked
    );
  end if;

  if p_idempotency_key is not null then
    insert into public.idempotency_keys (key, user_id, action, response)
    values (p_idempotency_key, v_uid, 'answer_quick_challenge', v_res)
    on conflict (key) do nothing;
  end if;
  return v_res;
end;
$$;

revoke all on function public._credit_task_completion(uuid, uuid, text) from public;
revoke all on function public._module_meta(text) from public;
revoke all on function public.request_quick_challenge(uuid, public.quick_purpose_t, text) from public;
revoke all on function public.answer_quick_challenge(uuid, jsonb, text) from public;
grant execute on function public.request_quick_challenge(uuid, public.quick_purpose_t, text) to authenticated;
grant execute on function public.answer_quick_challenge(uuid, jsonb, text) to authenticated;

-- >>> SEÇÃO 9/10: 0009_unified_topics_telao.sql <<<
-- =============================================================================
-- 0009 — Tema unificado no Cantinho Pedagógico (Telão) e no relatório docente
-- -----------------------------------------------------------------------------
-- Antes: tentativas eram agrupadas por `math_topic`, que nas tasks antigas guarda o
-- TIPO do painel (panel_2x2, tales_panel_2x2...) e nas estações guarda o tópico.
-- Agora: tudo converge para 5 temas estáveis — Potenciação, Radiciação,
-- Proporção e Regra de Três, Teorema de Tales e Revisão Integrada — sem nomes de
-- alunos e mantendo o filtro anti-spoiler das recargas do Impostor (quick:imp:*).
-- Espelho no cliente: src/game/topics.ts (paridade testada no Vitest).
-- =============================================================================

create or replace function public._unified_topic_key(
  p_math_topic text,
  p_topic text,
  p_task_id text
)
returns text
language sql
immutable
set search_path = public, pg_temp
as $$
  select case
    when p_topic in ('potenciacao', 'radiciacao', 'proporcao', 'tales') then p_topic
    when p_math_topic in ('potenciacao', 'radiciacao', 'proporcao', 'tales') then p_math_topic
    when p_task_id like 'pot\_%' then 'potenciacao'
    when p_task_id like 'rad\_%' then 'radiciacao'
    when p_math_topic in ('tales_panel_2x2') then 'tales'
    when p_math_topic in ('shadows_panel_2x2', 'medbay_scan') then 'integrada'
    when p_math_topic in ('fuel_ratio', 'false_proportion_triage', 'warehouse_two_stage', 'panel_2x2', 'double_ratio') then 'proporcao'
    when lower(coalesce(p_math_topic, '')) like '%integra%' then 'integrada'
    when lower(coalesce(p_math_topic, '')) like '%tales%' then 'tales'
    when lower(coalesce(p_math_topic, '')) like '%potenc%' then 'potenciacao'
    when lower(coalesce(p_math_topic, '')) like '%radic%' or lower(coalesce(p_math_topic, '')) like '%raiz%' then 'radiciacao'
    when lower(coalesce(p_math_topic, '')) like '%propor%' or lower(coalesce(p_math_topic, '')) like '%regra de tr%' then 'proporcao'
    else 'outros'
  end;
$$;

create or replace function public._unified_topic_label(p_key text)
returns text
language sql
immutable
set search_path = public, pg_temp
as $$
  select case p_key
    when 'potenciacao' then 'Potenciação'
    when 'radiciacao' then 'Radiciação'
    when 'proporcao' then 'Proporção e Regra de Três'
    when 'tales' then 'Teorema de Tales'
    when 'integrada' then 'Revisão Integrada'
    else 'Outros desafios'
  end;
$$;

revoke all on function public._unified_topic_key(text, text, text) from public;
revoke all on function public._unified_topic_label(text) from public;

create or replace function public.get_teacher_room_report(p_room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_room public.rooms%rowtype;
  v_topics jsonb;
  v_players jsonb;
  v_events jsonb;
  v_total_attempts int := 0;
  v_total_correct int := 0;
  v_short_circuits int := 0;
begin
  if not public.is_authenticated_teacher() then
    raise exception 'Apenas o professor autenticado pode consultar o relatório pedagógico.';
  end if;

  select * into v_room from public.rooms where id = p_room_id;
  if not found or v_room.teacher_id <> auth.uid() then
    return jsonb_build_object('ok', false, 'error', 'Sala não encontrada ou acesso negado.');
  end if;

  select
    count(*)::int,
    count(*) filter (where l.is_correct)::int,
    count(*) filter (where l.short_circuit_detected)::int
  into v_total_attempts, v_total_correct, v_short_circuits
  from public.task_attempt_logs l
  where l.room_id = p_room_id;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'mathTopic', public._unified_topic_label(t.topic_key),
        'topicKey', t.topic_key,
        'attempts', t.attempts,
        'correct', t.correct,
        'errors', t.errors,
        'shortCircuits', t.short_circuits,
        'errorCategories', t.error_categories
      )
      order by t.errors desc, t.topic_key asc
    ),
    '[]'::jsonb
  )
  into v_topics
  from (
    select
      public._unified_topic_key(l.math_topic, l.topic::text, l.task_id) as topic_key,
      count(*)::int as attempts,
      count(*) filter (where l.is_correct)::int as correct,
      count(*) filter (where not l.is_correct)::int as errors,
      count(*) filter (where l.short_circuit_detected)::int as short_circuits,
      jsonb_build_object(
        'montagem', count(*) filter (where l.error_category = 'montagem')::int,
        'multiplicacao', count(*) filter (where l.error_category = 'multiplicacao')::int,
        'divisao', count(*) filter (where l.error_category = 'divisao')::int,
        'conceito', count(*) filter (where l.error_category = 'conceito')::int
      ) as error_categories
    from public.task_attempt_logs l
    where l.room_id = p_room_id
    group by 1
  ) t;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', mp.id,
        'name', mp.name,
        'suitColorId', mp.suit_color_id,
        'sectorId', mp.sector_id,
        'status', mp.status,
        'connectionStatus', mp.connection_status,
        'attempts', coalesce(s.attempts, 0),
        'correct', coalesce(s.correct, 0),
        'creditedTasks', coalesce((
          select count(*)::int from public.credited_player_tasks cpt
          where cpt.room_id = p_room_id and cpt.player_id = mp.id
        ), 0),
        'role', case when v_room.phase = 'ended' then ps.role else null end
      )
      order by mp.joined_at asc
    ),
    '[]'::jsonb
  )
  into v_players
  from public.match_players mp
  left join public.player_secrets ps on ps.player_id = mp.id
  left join (
    select
      l.player_id,
      count(*)::int as attempts,
      count(*) filter (where l.is_correct)::int as correct
    from public.task_attempt_logs l
    where l.room_id = p_room_id
    group by l.player_id
  ) s on s.player_id = mp.id
  where mp.room_id = p_room_id;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', ev.id,
        'tone', ev.tone,
        'text', ev.text,
        'timestamp', ev.ts
      )
      order by ev.ts desc
    ),
    '[]'::jsonb
  )
  into v_events
  from (
    select
      m.id,
      'warning'::text as tone,
      format('Reunião convocada por %s (%s).', m.called_by_name, m.reason) as text,
      (extract(epoch from m.started_at) * 1000)::bigint as ts
    from public.meetings m
    where m.room_id = p_room_id
    union all
    select
      s.id,
      case when s.resolved then 'success' else 'danger' end as tone,
      format('Sabotagem: %s (%s).', s.title, case when s.resolved then 'desarmada' else 'ativa' end) as text,
      (extract(epoch from s.created_at) * 1000)::bigint as ts
    from public.sabotages s
    where s.room_id = p_room_id
    order by ts desc
    limit 20
  ) ev;

  return jsonb_build_object(
    'ok', true,
    'roomId', v_room.id,
    'code', v_room.code,
    'label', v_room.label,
    'phase', v_room.phase,
    'completedTaskBlocks', v_room.completed_task_blocks,
    'totalTaskBlocks', v_room.total_task_blocks,
    'winner', v_room.winner,
    'victoryReason', v_room.victory_reason,
    'summary', jsonb_build_object(
      'totalAttempts', v_total_attempts,
      'totalCorrect', v_total_correct,
      'totalErrors', v_total_attempts - v_total_correct,
      'shortCircuits', v_short_circuits
    ),
    'topics', v_topics,
    'players', v_players,
    'events', v_events
  );
end;
$$;

create or replace function public.get_telao_public_snapshot(p_hub_id uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_hub public.hubs%rowtype;
  v_rooms jsonb;
  v_topics jsonb;
  v_events jsonb;
  v_broadcast jsonb := null;
begin
  if not public.is_authenticated_teacher() then
    raise exception 'Apenas o professor autenticado pode consultar o Telão da turma.';
  end if;

  if p_hub_id is not null then
    select * into v_hub from public.hubs where id = p_hub_id and teacher_id = v_uid;
  else
    select * into v_hub from public.hubs where teacher_id = v_uid order by created_at asc limit 1;
  end if;

  if not found then
    insert into public.hubs (teacher_id, title)
    values (v_uid, 'Turma Operação Nave Skeld')
    returning * into v_hub;
  end if;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'roomId', r.id,
        'label', r.label,
        'code', case when r.code_hidden then 'OCULTO' else r.code end,
        'codeHidden', r.code_hidden,
        'phase', r.phase,
        'isPaused', r.is_paused,
        'missionModule', coalesce(r.config ->> 'missionModule', 'completa'),
        'completedTaskBlocks', r.completed_task_blocks,
        'totalTaskBlocks', r.total_task_blocks,
        'playerCount', (select count(*)::int from public.match_players mp where mp.room_id = r.id),
        'livingCrewCount', (
          select count(*)::int
          from public.match_players mp
          join public.player_secrets ps on ps.player_id = mp.id
          where mp.room_id = r.id and mp.status = 'alive' and ps.role = 'crewmate'
        ),
        'impostorsRemaining', (
          select count(*)::int
          from public.match_players mp
          join public.player_secrets ps on ps.player_id = mp.id
          where mp.room_id = r.id and mp.status = 'alive' and ps.role = 'impostor'
        ),
        'eliminatedCount', (
          select count(*)::int from public.match_players mp
          where mp.room_id = r.id and mp.status = 'ghost'
        ),
        'ejectedCount', (
          select count(*)::int from public.match_players mp
          where mp.room_id = r.id and mp.status = 'ejected'
        ),
        'meetingsHeld', (
          select count(*)::int from public.meetings m where m.room_id = r.id
        ),
        'winner', r.winner,
        'victoryReason', r.victory_reason,
        'startedAt', case when r.started_at is null then null else (extract(epoch from r.started_at) * 1000)::bigint end,
        'activeSabotage', (
          select jsonb_build_object(
            'id', s.sabotage_id,
            'sectorId', s.sector_id,
            'title', s.title,
            'expiresAt', (extract(epoch from s.expires_at) * 1000)::bigint
          )
          from public.sabotages s
          where s.room_id = r.id and s.resolved = false
          order by s.created_at desc
          limit 1
        )
      )
      order by r.label asc, r.id asc
    ),
    '[]'::jsonb
  )
  into v_rooms
  from public.rooms r
  where r.hub_id = v_hub.id;

  -- Acurácia agregada por conteúdo matemático da turma INTEIRA (zero nomes individuais)
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'mathTopic', public._unified_topic_label(t.topic_key),
        'topicKey', t.topic_key,
        'attempts', t.attempts,
        'correct', t.correct,
        'accuracyPct', case when t.attempts > 0 then round((t.correct::numeric / t.attempts) * 100)::int else 0 end
      )
      order by t.attempts desc, t.topic_key asc
    ),
    '[]'::jsonb
  )
  into v_topics
  from (
    select
      public._unified_topic_key(l.math_topic, l.topic::text, l.task_id) as topic_key,
      count(*)::int as attempts,
      count(*) filter (where l.is_correct)::int as correct
    from public.task_attempt_logs l
    join public.rooms r on r.id = l.room_id
    where r.hub_id = v_hub.id
      -- Recargas do Impostor (quick:imp:*) só entram na estatística pública após o fim da partida
      and (r.phase = 'ended' or l.task_id not like 'quick:imp:%')
    group by 1
  ) t;

  -- Faixa de eventos agregados SEM spoilers (sem nome de autor de kill ou papel secreto oculto)
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', ev.id,
        'roomId', ev.room_id,
        'roomLabel', ev.room_label,
        'tone', ev.tone,
        'text', ev.text,
        'timestamp', ev.ts
      )
      order by ev.ts desc
    ),
    '[]'::jsonb
  )
  into v_events
  from (
    select
      m.id,
      r.id as room_id,
      r.label as room_label,
      'warning'::text as tone,
      case
        when m.reason = 'body_report' then format('Corpo reportado em %s!', r.label)
        else format('Reunião de emergência na %s!', r.label)
      end as text,
      (extract(epoch from m.started_at) * 1000)::bigint as ts
    from public.meetings m
    join public.rooms r on r.id = m.room_id
    where r.hub_id = v_hub.id
    union all
    select
      s.id,
      r.id as room_id,
      r.label as room_label,
      case when s.resolved then 'success' else 'danger' end as tone,
      case
        when s.resolved then format('%s conteve %s!', r.label, s.title)
        else format('Sabotagem em %s: %s!', r.label, s.title)
      end as text,
      (extract(epoch from s.created_at) * 1000)::bigint as ts
    from public.sabotages s
    join public.rooms r on r.id = s.room_id
    where r.hub_id = v_hub.id
    order by ts desc
    limit 16
  ) ev;

  select jsonb_build_object(
    'text', r.broadcast_message,
    'sentAt', (extract(epoch from r.broadcast_sent_at) * 1000)::bigint
  )
  into v_broadcast
  from public.rooms r
  where r.hub_id = v_hub.id
    and r.broadcast_show_on_telao = true
    and r.broadcast_message is not null
    and char_length(trim(r.broadcast_message)) > 0
  order by r.broadcast_sent_at desc nulls last
  limit 1;

  return jsonb_build_object(
    'ok', true,
    'serverNow', (extract(epoch from clock_timestamp()) * 1000)::bigint,
    'hubId', v_hub.id,
    'title', v_hub.title,
    'broadcast', v_broadcast,
    'rooms', v_rooms,
    'topics', v_topics,
    'events', v_events
  );
end;
$$;

revoke all on function public.get_teacher_room_report(uuid) from public;
grant execute on function public.get_teacher_room_report(uuid) to authenticated;

-- >>> SEÇÃO 10/10: 0010_emergency_reflex_repairs.sql <<<
-- =============================================================================
-- 0010 — MODO EMERGÊNCIA: reparo-relâmpago em 2 painéis
-- -----------------------------------------------------------------------------
-- Uma sabotagem crítica agora dispara um alarme geral: a tripulação tem o tempo
-- da sabotagem (45 s, ajustável pelo professor) para reparar DOIS painéis em
-- setores diferentes. Os reparos são minijogos de reflexo (religar fios e
-- sequência 1→6), sem conta — a pressão do tempo já é o desafio.
--   * sabotages.repairs (jsonb): {"a": <match_player_id>, "b": ...} — sem papel/role.
--   * fetch_room_snapshot devolve só booleanos: activeSabotage.repairs = {a, b}.
--   * resolve_sabotage aceita p_step 'reflex_a' | 'reflex_b' (os passos antigos
--     de Proporção/Tales continuam válidos para compatibilidade).
-- Nenhum gabarito novo: o minijogo não tem resposta secreta.
-- =============================================================================

alter table public.sabotages add column if not exists repairs jsonb not null default '{}'::jsonb;

create or replace function public._emergency_partner_sector(p_sabotage_id public.sabotage_id_t)
returns text
language sql
immutable
set search_path = public, pg_temp
as $$
  select case p_sabotage_id
    when 'sabotage_cafeteria' then 'navegacao'
    when 'sabotage_eletrica' then 'reator'
    else 'cafeteria'
  end;
$$;

revoke all on function public._emergency_partner_sector(public.sabotage_id_t) from public;

create or replace function public.fetch_room_snapshot(p_room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_room public.rooms%rowtype;
  v_me public.match_players%rowtype;
  v_my_secret public.player_secrets%rowtype;
  v_is_teacher boolean := false;
  v_players jsonb;
  v_bodies jsonb;
  v_sabotage jsonb;
  v_meeting jsonb;
  v_my_logs jsonb;
  v_events jsonb := '[]'::jsonb;
  v_fellow_impostors jsonb := '[]'::jsonb;
  v_revealed_roles jsonb := null;
  v_my_vote text := null;
begin
  if v_uid is null then
    raise exception 'Sessão autenticada obrigatória.';
  end if;

  select * into v_room from public.rooms where id = p_room_id;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'Sala não encontrada.');
  end if;

  v_is_teacher := (v_room.teacher_id = v_uid) and public.is_authenticated_teacher();

  select * into v_me
  from public.match_players
  where room_id = p_room_id and user_id = v_uid;

  if not v_is_teacher and v_me.id is null then
    return jsonb_build_object('ok', false, 'error', 'Você não faz parte desta equipe.');
  end if;

  if v_me.id is not null then
    select * into v_my_secret
    from public.player_secrets
    where player_id = v_me.id and room_id = p_room_id;

    if v_my_secret.role = 'impostor' then
      select coalesce(jsonb_agg(mp.id order by mp.joined_at), '[]'::jsonb)
      into v_fellow_impostors
      from public.player_secrets ps
      join public.match_players mp on mp.id = ps.player_id
      where ps.room_id = p_room_id
        and ps.role = 'impostor'
        and ps.player_id <> v_me.id;
    end if;
  end if;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', mp.id,
        'name', mp.name,
        'suitColorId', mp.suit_color_id,
        'sectorId', mp.sector_id,
        'status', mp.status,
        'connectionStatus', mp.connection_status,
        'isAbsent', mp.is_absent,
        'hasReportedBody', mp.has_reported_body,
        'hasVotedCurrentMeeting', mp.has_voted_current_meeting,
        'emergencyCallsUsed', mp.emergency_calls_used,
        'completedTaskIds', case when mp.id = v_me.id then to_jsonb(coalesce(v_my_secret.completed_task_ids, '{}'::text[])) else '[]'::jsonb end,
        'fakeTaskIds', case when mp.id = v_me.id then to_jsonb(coalesce(v_my_secret.fake_task_ids, '{}'::text[])) else '[]'::jsonb end
      )
      order by mp.joined_at asc
    ),
    '[]'::jsonb
  )
  into v_players
  from public.match_players mp
  where mp.room_id = p_room_id;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', b.id,
        'victimId', b.victim_id,
        'victimName', b.victim_name,
        'victimSuitColorId', b.victim_suit_color_id,
        'sectorId', b.sector_id,
        'createdAt', (extract(epoch from b.created_at) * 1000)::bigint
      )
      order by b.created_at asc
    ),
    '[]'::jsonb
  )
  into v_bodies
  from public.bodies b
  where b.room_id = p_room_id and b.reported = false;

  select jsonb_build_object(
    'id', s.sabotage_id,
    'sectorId', s.sector_id,
    'title', s.title,
    'triggeredByPlayerId', '',
    'expiresAt', (extract(epoch from s.expires_at) * 1000)::bigint,
    'resolved', s.resolved,
    'repairs', jsonb_build_object('a', coalesce(s.repairs ? 'a', false), 'b', coalesce(s.repairs ? 'b', false))
  )
  into v_sabotage
  from public.sabotages s
  where s.room_id = p_room_id and s.resolved = false
  order by s.created_at desc
  limit 1;

  select (
    select case when mv.is_skip then 'skip' else mv.target_player_id::text end
    from public.meeting_votes mv
    where mv.meeting_id = m.id and mv.voter_id = v_me.id
    limit 1
  )
  into v_my_vote
  from public.meetings m
  where m.room_id = p_room_id and m.closed = false
  order by m.started_at desc
  limit 1;

  select jsonb_build_object(
    'id', m.id,
    'reason', m.reason,
    'calledByPlayerId', m.called_by_player_id,
    'calledByName', m.called_by_name,
    'victimName', m.victim_name,
    'sectorId', m.sector_id,
    'startedAt', (extract(epoch from m.started_at) * 1000)::bigint,
    'discussionEndsAt', (extract(epoch from m.discussion_ends_at) * 1000)::bigint,
    'votingEndsAt', (extract(epoch from m.voting_ends_at) * 1000)::bigint,
    'ejectionResult', m.ejection_result,
    'votes', case
      when v_room.phase in ('ejection', 'ended') then (
        select coalesce(jsonb_object_agg(mv.voter_id::text, case when mv.is_skip then 'skip' else mv.target_player_id::text end), '{}'::jsonb)
        from public.meeting_votes mv where mv.meeting_id = m.id
      )
      when v_me.id is not null and v_my_vote is not null then jsonb_build_object(v_me.id::text, v_my_vote)
      else '{}'::jsonb
    end,
    'chatMessages', (
      select coalesce(
        jsonb_agg(
          jsonb_build_object(
            'id', msg.id,
            'senderId', msg.sender_id,
            'senderName', msg.sender_name,
            'suitColorId', msg.suit_color_id,
            'channel', msg.channel,
            'text', msg.body,
            'timestamp', (extract(epoch from msg.created_at) * 1000)::bigint
          )
          order by msg.created_at asc
        ),
        '[]'::jsonb
      )
      from public.meeting_messages msg
      where msg.meeting_id = m.id
        and (
          msg.channel = 'meeting_alive'
          or (msg.channel = 'ghost' and v_me.id is not null and v_me.status in ('ghost', 'ejected'))
        )
    )
  )
  into v_meeting
  from public.meetings m
  where m.room_id = p_room_id and m.closed = false
  order by m.started_at desc
  limit 1;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', l.id,
        'playerId', l.player_id,
        'playerName', mp.name,
        'taskId', l.task_id,
        'taskTitle', l.task_title,
        'mathTopic', l.math_topic,
        'isCorrect', l.is_correct,
        'errorCategory', l.error_category,
        'shortCircuitDetected', l.short_circuit_detected,
        'timestamp', (extract(epoch from l.created_at) * 1000)::bigint,
        'asImpostorDisguise', case when v_room.phase = 'ended' then l.as_impostor_disguise else null end
      )
      order by l.created_at desc
    ),
    '[]'::jsonb
  )
  into v_my_logs
  from public.task_attempt_logs l
  join public.match_players mp on mp.id = l.player_id
  where l.room_id = p_room_id and (v_is_teacher or l.player_id = v_me.id);

  if v_room.phase = 'ended' then
    select coalesce(jsonb_object_agg(ps.player_id::text, ps.role), '{}'::jsonb)
    into v_revealed_roles
    from public.player_secrets ps where ps.room_id = p_room_id;
  end if;

  return jsonb_build_object(
    'ok', true,
    'serverNow', (extract(epoch from clock_timestamp()) * 1000)::bigint,
    'isTeacher', v_is_teacher,
    'myPlayerId', v_me.id,
    'mySecret', case
      when v_me.id is not null and v_my_secret.player_id is not null then jsonb_build_object(
        'role', v_my_secret.role,
        'fellowImpostorIds', v_fellow_impostors,
        'lastKillAt', case when v_my_secret.last_kill_at is null then null else (extract(epoch from v_my_secret.last_kill_at) * 1000)::bigint end,
        'lastSabotageAt', case when v_my_secret.last_sabotage_at is null then null else (extract(epoch from v_my_secret.last_sabotage_at) * 1000)::bigint end,
        'lastChatAt', case when v_my_secret.last_chat_at is null then null else (extract(epoch from v_my_secret.last_chat_at) * 1000)::bigint end,
        'answerLockedUntil', case
          when v_my_secret.answer_locked_until is null or v_my_secret.answer_locked_until <= clock_timestamp() then null
          else (extract(epoch from v_my_secret.answer_locked_until) * 1000)::bigint
        end
      ) || case
        when v_my_secret.role = 'impostor' then jsonb_build_object(
          'killCharges', v_my_secret.kill_charges,
          'sabotageUnlocked', v_my_secret.sabotage_unlocked
        )
        else '{}'::jsonb
      end
      else null
    end,
    'revealedRoles', v_revealed_roles,
    'room', jsonb_build_object(
      'roomId', v_room.id,
      'hubId', v_room.hub_id,
      'code', v_room.code,
      'label', v_room.label,
      'phase', v_room.phase,
      'isPaused', v_room.is_paused,
      'joinLocked', v_room.join_locked,
      'codeHidden', v_room.code_hidden,
      'broadcastMessage', v_room.broadcast_message,
      'config', v_room.config,
      'assignedTaskIds', to_jsonb(v_room.assigned_task_ids),
      'completedTaskBlocks', v_room.completed_task_blocks,
      'totalTaskBlocks', v_room.total_task_blocks,
      'players', v_players,
      'bodies', v_bodies,
      'activeSabotage', v_sabotage,
      'meeting', v_meeting,
      'winner', v_room.winner,
      'victoryReason', v_room.victory_reason,
      'startedAt', case when v_room.started_at is null then null else (extract(epoch from v_room.started_at) * 1000)::bigint end,
      'immunityEndsAt', case when v_room.immunity_ends_at is null then null else (extract(epoch from v_room.immunity_ends_at) * 1000)::bigint end,
      'attemptLogs', v_my_logs,
      'events', v_events
    )
  );
end;
$$;

create or replace function public.resolve_sabotage(
  p_room_id uuid,
  p_step text,
  p_payload jsonb,
  p_idempotency_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_room public.rooms%rowtype;
  v_me public.match_players%rowtype;
  v_sab public.sabotages%rowtype;
  v_skey public.sabotage_answer_keys%rowtype;
  v_res jsonb;
  v_num numeric;
  v_panel text;
  v_other text;
  v_partner text;
  v_valid boolean;
  v_ok_count int;
  v_alive int;
  v_done boolean;
begin
  select * into v_room from public.rooms where id = p_room_id for update;
  if not found or v_room.phase <> 'playing' then
    return jsonb_build_object('ok', false, 'completed', false, 'message', 'Partida fora de exploração.');
  end if;

  select * into v_me from public.match_players where room_id = p_room_id and user_id = v_uid;
  if not found or v_me.status <> 'alive' then
    return jsonb_build_object('ok', false, 'completed', false, 'message', 'Apenas jogadores vivos podem desarmar sabotagens.');
  end if;

  select * into v_sab from public.sabotages where room_id = p_room_id and resolved = false order by created_at desc limit 1;
  if not found then
    return jsonb_build_object('ok', false, 'completed', false, 'message', 'Nenhuma sabotagem ativa para desarmar.');
  end if;

  -- MODO EMERGÊNCIA (0010): reparo-relâmpago em 2 painéis, em setores diferentes.
  -- Sem conta: é corrida contra o tempo. Painel A = setor sabotado (religar fios);
  -- Painel B = setor parceiro (sequência 1→6). Com 2+ vivos, cada painel exige um jogador diferente.
  if p_step in ('reflex_a', 'reflex_b') then
    v_panel := right(p_step, 1);
    v_other := case v_panel when 'a' then 'b' else 'a' end;
    v_partner := public._emergency_partner_sector(v_sab.sabotage_id);
    if (v_panel = 'a' and v_me.sector_id::text <> v_sab.sector_id::text)
       or (v_panel = 'b' and v_me.sector_id::text <> v_partner) then
      return jsonb_build_object('ok', false, 'completed', false, 'message', 'Vá até o painel de emergência deste setor.');
    end if;
    if clock_timestamp() >= v_sab.expires_at then
      return jsonb_build_object('ok', false, 'completed', false, 'message', 'Tempo esgotado!');
    end if;
    if v_sab.repairs ? v_panel then
      return jsonb_build_object('ok', true, 'completed', false, 'panelDone', true,
        'message', 'Este painel já foi reparado. Corra para o outro!');
    end if;

    if v_panel = 'a' then
      select count(distinct w ->> 'from')
        into v_ok_count
      from jsonb_array_elements(
        case when jsonb_typeof(p_payload -> 'wires') = 'array' then p_payload -> 'wires' else '[]'::jsonb end
      ) w
      where (w ->> 'from') = (w ->> 'to')
        and (w ->> 'from') in ('vermelho', 'azul', 'amarelo', 'verde');
      v_valid := v_ok_count = 4 and jsonb_array_length(p_payload -> 'wires') = 4;
    else
      v_valid := (p_payload -> 'sequence') = '[1, 2, 3, 4, 5, 6]'::jsonb;
    end if;

    if not coalesce(v_valid, false) then
      return jsonb_build_object('ok', false, 'completed', false, 'message', 'Reparo incompleto — tente de novo, rápido!');
    end if;

    select count(*) into v_alive from public.match_players where room_id = p_room_id and status = 'alive';
    if (v_sab.repairs ->> v_other) = v_me.id::text and v_alive >= 2 then
      return jsonb_build_object('ok', false, 'completed', false,
        'message', 'Você já consertou o outro painel — outro tripulante precisa fazer este!');
    end if;

    update public.sabotages
       set repairs = repairs || jsonb_build_object(v_panel, v_me.id::text),
           resolved = (repairs ? v_other)
     where id = v_sab.id
    returning resolved into v_done;

    return jsonb_build_object(
      'ok', true,
      'completed', v_done,
      'panelDone', true,
      'message', case when v_done then 'Emergência contida! Os dois painéis foram reparados.'
                      else 'Painel reparado! Falta o outro painel — avise a equipe!' end
    );
  end if;

  if v_me.sector_id <> v_sab.sector_id then
    return jsonb_build_object('ok', false, 'completed', false, 'message', 'Vá até o setor sabotado para realizar o reparo.');
  end if;

  select * into v_skey from public.sabotage_answer_keys where sabotage_id = v_sab.sabotage_id;

  if v_sab.sabotage_id = 'sabotage_cafeteria' then
    if (p_payload ->> 'verdict') = (v_skey.answer_spec ->> 'correctVerdict')
       and (p_payload ->> 'justificationId') = (v_skey.answer_spec ->> 'correctJustificationId') then
      update public.sabotages set resolved = true where id = v_sab.id;
      return jsonb_build_object('ok', true, 'completed', true, 'message', 'Sabotagem na Cafeteria desarmada!');
    end if;
    return jsonb_build_object('ok', false, 'completed', false, 'errorCategory', 'conceito', 'message', 'Identifique o erro como Impostor e escolha a justificativa matemática correta.');
  end if;

  -- sabotage_eletrica (3 etapas no Painel 2x2)
  if p_step = 'panel_setup' then
    return public._validate_panel2x2_setup(p_payload -> 'grid', v_skey.answer_spec) || jsonb_build_object('completed', false);
  elsif p_step = 'panel_multiply' then
    begin v_num := (replace(p_payload ->> 'value', ',', '.'))::numeric; exception when others then v_num := null; end;
    if v_num is not null and abs(v_num - (v_skey.answer_spec ->> 'crossProduct')::numeric) < 0.0001 then
      return jsonb_build_object(
        'ok', true, 'completed', false,
        'crossProduct', (v_skey.answer_spec ->> 'crossProduct')::numeric,
        'divisor', (v_skey.answer_spec ->> 'divisor')::numeric,
        'message', 'Produto correto! Agora divida pelo termo isolado.'
      );
    end if;
    return jsonb_build_object('ok', false, 'completed', false, 'errorCategory', 'multiplicacao', 'message', 'Confira a multiplicação da diagonal cheia.');
  elsif p_step = 'panel_divide' then
    begin v_num := (replace(p_payload ->> 'value', ',', '.'))::numeric; exception when others then v_num := null; end;
    if v_num is not null and abs(v_num - (v_skey.answer_spec ->> 'expectedX')::numeric) < 0.0001 then
      update public.sabotages set resolved = true where id = v_sab.id;
      v_res := jsonb_build_object('ok', true, 'completed', true, 'message', 'Fiação paralela restaurada! Sabotagem desarmada.');
      if p_idempotency_key is not null then
        insert into public.idempotency_keys (key, user_id, action, response)
        values (p_idempotency_key, v_uid, 'resolve_sabotage', v_res)
        on conflict (key) do nothing;
      end if;
      return v_res;
    end if;
    return jsonb_build_object('ok', false, 'completed', false, 'errorCategory', 'divisao', 'message', 'Confira a divisão pelo termo isolado.');
  end if;

  return jsonb_build_object('ok', false, 'completed', false, 'message', 'Etapa inválida.');
end;
$$;

revoke all on function public.resolve_sabotage(uuid, text, jsonb, text) from public;
grant execute on function public.resolve_sabotage(uuid, text, jsonb, text) to authenticated;

-- ============================================================================
-- VERIFICAÇÃO FINAL AUTOMÁTICA (confira os resultados na aba Results)
-- ============================================================================
select
  tablename,
  rowsecurity as rls_habilitado
from pg_tables
where schemaname = 'public'
order by tablename;

select
  count(*)::int as total_tabelas_publicas,
  count(*) filter (where rowsecurity)::int as tabelas_com_rls
from pg_tables
where schemaname = 'public';

select
  routine_name as funcao_rpc
from information_schema.routines
where routine_schema = 'public'
  and routine_type = 'FUNCTION'
order by routine_name;

select
  count(*)::int as total_arestas_skeld
from public.sector_edges;

select id, updated_at from public.healthcheck where id = 1;
