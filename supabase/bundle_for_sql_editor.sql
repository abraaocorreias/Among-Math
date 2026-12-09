-- ============================================================================
-- BUNDLE ÚNICO PARA O SQL EDITOR DO SUPABASE (PÚBLICO / SEM GABARITOS)
-- Projeto: Operação Nave Skeld (Among Us Educacional)
-- Execute este arquivo ANTES de colar supabase/seed_private/bundle_private.sql.
-- ============================================================================

-- >>> SEÇÃO 1/4: 0001_schema_and_rls.sql <<<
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

-- >>> SEÇÃO 2/4: 0002_seed_skeld_catalog.sql <<<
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

-- >>> SEÇÃO 3/4: 0003_auth_and_snapshot_rpc.sql <<<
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

-- >>> SEÇÃO 4/4: 0004_game_rpcs.sql <<<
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
