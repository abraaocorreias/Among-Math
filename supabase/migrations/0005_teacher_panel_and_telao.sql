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
