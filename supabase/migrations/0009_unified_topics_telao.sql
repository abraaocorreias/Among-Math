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
