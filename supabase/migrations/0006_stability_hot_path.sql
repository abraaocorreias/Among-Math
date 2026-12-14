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
