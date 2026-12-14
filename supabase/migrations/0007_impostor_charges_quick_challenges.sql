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
