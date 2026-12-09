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
