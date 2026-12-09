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
