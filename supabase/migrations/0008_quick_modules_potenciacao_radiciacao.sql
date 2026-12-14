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
