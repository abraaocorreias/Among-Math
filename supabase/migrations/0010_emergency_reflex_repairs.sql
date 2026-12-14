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
