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
