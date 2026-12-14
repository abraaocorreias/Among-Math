/**
 * Execução REAL local das migrações 0001–0004 e das 19+ RPCs no Postgres (PGlite).
 * Usa seed FALSO gitignored (supabase/seed_fake_local.sql), nunca os gabaritos reais.
 *
 * Emulações declaradas:
 *  - Roles `anon` / `authenticated`, schema `auth` (`auth.uid()`, `auth.users`),
 *    schema `realtime` (`realtime.messages`, `realtime.topic()`, publicação `supabase_realtime`).
 *  - Não emula: servidor WebSocket Elixir Realtime, Auth HTTP/MFA TOTP, PostgREST HTTP nem Rate Limit 429.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

function readSql(relPath) {
  return fs.readFileSync(path.join(ROOT_DIR, relPath), 'utf8');
}

const TEACHER_ID = '11111111-1111-4111-8111-111111111111';
const INTRUDER_NON_ANON_ID = '33333333-3333-4333-8333-333333333333';
const OUTSIDER_ID = '99999999-9999-4999-8999-999999999999';
const STUDENT_IDS = Array.from({ length: 8 }, (_, i) => {
  const n = String(i + 1).padStart(2, '0');
  return `22222222-2222-4222-8222-2222222222${n}`;
});

const SUITS = [
  'terracota',
  'oceano',
  'esmeralda',
  'ouro',
  'ameixa',
  'ciano',
  'coral',
  'grafite',
];

async function runAs(db, role, userId, fn) {
  await db.exec('BEGIN');
  try {
    await db.query(`select set_config('request.jwt.claim.sub', $1, true)`, [userId ?? '']);
    await db.exec(`SET LOCAL ROLE ${role}`);
    const out = await fn();
    await db.exec('COMMIT');
    return out;
  } catch (err) {
    await db.exec('ROLLBACK');
    throw err;
  }
}

// Executa como usuário e DESFAZ tudo ao final (testar um efeito sem alterar o restante do roteiro)
async function runAsRollback(db, role, userId, fn) {
  await db.exec('BEGIN');
  try {
    await db.query(`select set_config('request.jwt.claim.sub', $1, true)`, [userId ?? '']);
    await db.exec(`SET LOCAL ROLE ${role}`);
    return await fn();
  } finally {
    await db.exec('ROLLBACK');
  }
}

// Resposta correta de um desafio (lida como superusuário; o aluno nunca enxerga o gabarito)
async function correctAnswerFor(db, challengeId) {
  const r = await db.query(
    `select q.format, q.answer_spec from public.player_quick_challenges c
     join public.quick_question_bank q on q.id = c.question_id where c.id = $1`,
    [challengeId],
  );
  const { format, answer_spec: spec } = r.rows[0];
  return format === 'match_pairs' ? { pairs: spec.pairs } : { value: String(spec.correct) };
}

async function expectError(promise, label) {
  let failed = false;
  try {
    await promise;
  } catch {
    failed = true;
  }
  assert.equal(failed, true, `Esperava falha em: ${label}`);
}

async function main() {
  const db = new PGlite();

  // 1. Stubs mínimos de ambiente Supabase (auth, realtime, roles)
  await db.exec(`
    create role anon nologin;
    create role authenticated nologin;
    grant usage on schema public to anon, authenticated;

    create schema if not exists auth;
    grant usage on schema auth to anon, authenticated;

    create table auth.users (
      id uuid primary key,
      email text,
      is_anonymous boolean not null default false
    );

    create or replace function auth.uid()
    returns uuid
    language sql
    stable
    as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
    $$;

    create or replace function auth.jwt()
    returns jsonb
    language sql
    stable
    as $$
      select jsonb_build_object(
        'sub', current_setting('request.jwt.claim.sub', true),
        'email', (
          select u.email from auth.users u
          where u.id = nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
        ),
        'is_anonymous', exists(
          select 1 from auth.users u
          where u.id = nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
            and u.is_anonymous = true
        )
      );
    $$;

    grant select on auth.users to authenticated;
    grant execute on function auth.uid() to anon, authenticated;
    grant execute on function auth.jwt() to anon, authenticated;

    create schema if not exists realtime;
    grant usage on schema realtime to authenticated;

    create table realtime.messages (
      id uuid primary key default gen_random_uuid(),
      topic text not null
    );
    alter table realtime.messages enable row level security;
    grant select, insert on realtime.messages to authenticated;

    create or replace function realtime.topic()
    returns text
    language sql
    stable
    as $$
      select coalesce(current_setting('realtime.topic', true), '');
    $$;
    grant execute on function realtime.topic() to authenticated;

    create publication supabase_realtime;
  `);

  // Insere professor autorizado, usuário não-anônimo FORA da allowlist, 8 alunos anônimos e 1 outsider
  await db.query(
    `insert into auth.users (id, email, is_anonymous) values
      ($1, 'prof@escola.local', false),
      ($2, 'intruso@escola.local', false),
      ($3, null, true)`,
    [TEACHER_ID, INTRUDER_NON_ANON_ID, OUTSIDER_ID],
  );
  for (let i = 0; i < STUDENT_IDS.length; i++) {
    await db.query(
      `insert into auth.users (id, email, is_anonymous) values ($1, null, true)`,
      [STUDENT_IDS[i]],
    );
  }

  // 2. Aplica migrations públicas + seed FALSO (sem respostas reais)
  await db.exec(readSql('supabase/migrations/0001_schema_and_rls.sql'));
  await db.exec(readSql('supabase/migrations/0002_seed_skeld_catalog.sql'));
  await db.exec(readSql('supabase/seed_fake_local.sql'));
  await db.exec(readSql('supabase/migrations/0003_auth_and_snapshot_rpc.sql'));
  await db.exec(readSql('supabase/migrations/0004_game_rpcs.sql'));
  await db.exec(readSql('supabase/migrations/0005_teacher_panel_and_telao.sql'));
  await db.exec(readSql('supabase/migrations/0006_stability_hot_path.sql'));
  await db.exec(readSql('supabase/migrations/0007_impostor_charges_quick_challenges.sql'));
  await db.exec(readSql('supabase/migrations/0008_quick_modules_potenciacao_radiciacao.sql'));
  await db.exec(readSql('supabase/migrations/0009_unified_topics_telao.sql'));
  await db.exec(readSql('supabase/migrations/0010_emergency_reflex_repairs.sql'));
  // Banco FALSO de desafios rápidos (os reais ficam em supabase/seed_private/, fora do Git)
  await db.exec(`
    insert into public.quick_question_bank (id, topic, family, format, tier, prompt, answer_spec, hint) values
      ('fake_q1', 'proporcao', 'Q1', 'pick_card', 'relampago', '{"text":"Fake 1","options":["a","b","c","d"]}', '{"correct":"b"}', 'Dica fake 1'),
      ('fake_q2', 'proporcao', 'Q1', 'fill_number', 'relampago', '{"text":"Fake 2"}', '{"correct":"12"}', 'Dica fake 2'),
      ('fake_q3', 'tales', 'R3', 'match_pairs', 'relampago', '{"left":["x","y"],"right":["1","2"]}', '{"pairs":{"x":"1","y":"2"}}', 'Dica fake 3'),
      ('fake_q4', 'potenciacao', 'P4', 'eject_false', 'relampago', '{"options":["p","q","r","s"]}', '{"correct":"r"}', 'Dica fake 4'),
      ('fake_q5', 'potenciacao', 'P4', 'eject_false', 'relampago', '{"options":["k","l","m","n"]}', '{"correct":"m"}', 'Dica fake 5')
    on conflict (id) do nothing;
  `);
  console.log('[PASSOU] Migrations 0001–0010 + seed falso aplicadas sem erros SQL.');

  // 3. Professor autorizado cria sala; aluno anônimo E usuário não-anônimo fora da allowlist são bloqueados
  await expectError(
    runAs(db, 'authenticated', STUDENT_IDS[0], () =>
      db.query(`select public.create_room('Hack Sala')`),
    ),
    'Aluno anônimo não pode criar sala',
  );
  const nonAnonCheck = await runAs(db, 'authenticated', INTRUDER_NON_ANON_ID, async () => {
    const r = await db.query(`select public.is_authenticated_teacher() as res`);
    return r.rows[0].res;
  });
  assert.equal(
    nonAnonCheck,
    false,
    'Conta não-anônima fora da allowlist NÃO pode ser reconhecida como professor',
  );
  await expectError(
    runAs(db, 'authenticated', INTRUDER_NON_ANON_ID, () =>
      db.query(`select public.create_room('Sala Não-Anônimo Intruso')`),
    ),
    'Conta não-anônima fora da allowlist não pode criar sala',
  );
  await expectError(
    runAs(db, 'authenticated', INTRUDER_NON_ANON_ID, () =>
      db.query(`select public.get_teacher_hub_summary()`),
    ),
    'Conta não-anônima fora da allowlist não pode consultar resumo docente',
  );

  const createRes = await runAs(db, 'authenticated', TEACHER_ID, async () => {
    const r = await db.query(`select public.create_room('Equipe Teste SQL') as res`);
    return r.rows[0].res;
  });
  assert.equal(createRes.ok, true, 'Professor deve conseguir criar sala');
  const roomId = createRes.roomId;
  const hubId = createRes.hubId;
  const code = createRes.code;

  // Configura aula1 + 2 impostores
  await runAs(db, 'authenticated', TEACHER_ID, () =>
    db.query(
      `select public.update_room_config($1, '{"missionModule":"aula1","impostorCount":2}'::jsonb)`,
      [roomId],
    ),
  );

  // 4. 8 alunos entram na sala por código
  const playerIds = [];
  for (let i = 0; i < STUDENT_IDS.length; i++) {
    const join = await runAs(db, 'authenticated', STUDENT_IDS[i], async () => {
      const r = await db.query(
        `select public.join_room_by_code($1, $2, $3) as res`,
        [code, `Aluno ${i + 1}`, SUITS[i]],
      );
      return r.rows[0].res;
    });
    assert.equal(join.ok, true, `Aluno ${i + 1} deve entrar na sala`);
    playerIds.push(join.playerId);
  }
  console.log('[PASSOU] create_room + update_room_config + join_room_by_code x8.');

  // 5. Testes de bloqueio RLS para aluno autenticado (não lê segredos, gabaritos nem grava direto)
  for (const forbiddenTable of [
    'player_secrets',
    'task_answer_keys',
    'sabotage_answer_keys',
    'sabotage_audit',
    'player_task_progress',
    'credited_player_tasks',
    'task_attempt_logs',
    'teacher_allowlist',
  ]) {
    await expectError(
      runAs(db, 'authenticated', STUDENT_IDS[0], () =>
        db.query(`select * from public.${forbiddenTable} limit 1`),
      ),
      `SELECT bloqueado para aluno em ${forbiddenTable}`,
    );
  }
  await expectError(
    runAs(db, 'authenticated', INTRUDER_NON_ANON_ID, () =>
      db.query(`select * from public.teacher_allowlist limit 1`),
    ),
    'SELECT em teacher_allowlist bloqueado para conta não-anônima fora da allowlist',
  );
  await expectError(
    runAs(db, 'authenticated', INTRUDER_NON_ANON_ID, () =>
      db.query(
        `insert into public.teacher_allowlist (email) values ('intruso@escola.local')`,
      ),
    ),
    'INSERT direto em teacher_allowlist bloqueado',
  );
  await expectError(
    runAs(db, 'authenticated', STUDENT_IDS[0], () =>
      db.query(`update public.rooms set phase = 'ended' where id = $1`, [roomId]),
    ),
    'UPDATE direto em rooms bloqueado',
  );
  await expectError(
    runAs(db, 'authenticated', STUDENT_IDS[0], () =>
      db.query(`delete from public.match_players where room_id = $1`, [roomId]),
    ),
    'DELETE direto em match_players bloqueado',
  );
  console.log('[PASSOU] Bloqueio RLS de leitura em segredos/gabaritos e mutação direta.');

  // 6. Canais Realtime privados (sala, setor, telão)
  await runAs(db, 'authenticated', STUDENT_IDS[0], async () => {
    await db.query(`select set_config('realtime.topic', $1, true)`, [`room:${roomId}`]);
    await db.query(`insert into realtime.messages (topic) values ($1)`, [`room:${roomId}`]);
    await db.query(`select set_config('realtime.topic', $1, true)`, [
      `room:${roomId}:sector:cafeteria`,
    ]);
    await db.query(`insert into realtime.messages (topic) values ($1)`, [
      `room:${roomId}:sector:cafeteria`,
    ]);
  });
  await expectError(
    runAs(db, 'authenticated', OUTSIDER_ID, async () => {
      await db.query(`select set_config('realtime.topic', $1, true)`, [
        `room:${roomId}:sector:cafeteria`,
      ]);
      await db.query(`insert into realtime.messages (topic) values ($1)`, [
        `room:${roomId}:sector:cafeteria`,
      ]);
    }),
    'Outsider bloqueado no canal de setor',
  );
  await expectError(
    runAs(db, 'authenticated', STUDENT_IDS[0], async () => {
      await db.query(`select set_config('realtime.topic', $1, true)`, [`telao:${hubId}`]);
      await db.query(`insert into realtime.messages (topic) values ($1)`, [`telao:${hubId}`]);
    }),
    'Aluno bloqueado no canal telao:<hubId>',
  );
  await expectError(
    runAs(db, 'authenticated', INTRUDER_NON_ANON_ID, async () => {
      await db.query(`select set_config('realtime.topic', $1, true)`, [`telao:${hubId}`]);
      await db.query(`insert into realtime.messages (topic) values ($1)`, [`telao:${hubId}`]);
    }),
    'Conta não-anônima fora da allowlist bloqueada no canal telao:<hubId>',
  );
  await expectError(
    runAs(db, 'authenticated', INTRUDER_NON_ANON_ID, () =>
      db.query(`select public.get_teacher_room_report($1)`, [roomId]),
    ),
    'Conta não-anônima fora da allowlist não pode ler relatório pedagógico',
  );
  await runAs(db, 'authenticated', TEACHER_ID, async () => {
    await db.query(`select set_config('realtime.topic', $1, true)`, [`telao:${hubId}`]);
    await db.query(`insert into realtime.messages (topic) values ($1)`, [`telao:${hubId}`]);
  });
  console.log('[PASSOU] RLS em realtime.messages (room:<id>, room:<id>:sector:<n>, telao:<hubId>).');

  // 7. Iniciar partida e verificar que nenhum outro papel vaza em fetch_room_snapshot
  const startRes = await runAs(db, 'authenticated', TEACHER_ID, async () => {
    const r = await db.query(`select public.start_match($1) as res`, [roomId]);
    return r.rows[0].res;
  });
  assert.equal(startRes.ok, true);

  let impostorIndices = [];
  let crewmateIndices = [];
  for (let i = 0; i < STUDENT_IDS.length; i++) {
    const snap = await runAs(db, 'authenticated', STUDENT_IDS[i], async () => {
      const r = await db.query(`select public.fetch_room_snapshot($1) as res`, [roomId]);
      return r.rows[0].res;
    });
    assert.equal(snap.ok, true);
    assert.equal(snap.revealedRoles, null, 'revealedRoles deve ser null durante a partida');
    for (const p of snap.room.players) {
      assert.equal('role' in p, false, 'Jogador público nunca pode conter role');
    }
    if (snap.mySecret.role === 'impostor') impostorIndices.push(i);
    else crewmateIndices.push(i);
  }
  assert.equal(impostorIndices.length, 2, 'Devem existir 2 impostores');
  assert.equal(crewmateIndices.length, 6, 'Devem existir 6 tripulantes');

  const teacherSnap = await runAs(db, 'authenticated', TEACHER_ID, async () => {
    const r = await db.query(`select public.fetch_room_snapshot($1) as res`, [roomId]);
    return r.rows[0].res;
  });
  assert.equal(teacherSnap.revealedRoles, null);

  await runAs(db, 'authenticated', STUDENT_IDS[crewmateIndices[0]], () =>
    db.query(`select public.finish_role_reveal($1)`, [roomId]),
  );
  console.log('[PASSOU] start_match + fetch_room_snapshot sem vazamento de papéis + finish_role_reveal.');

  // 8. Movimento entre setores (não-adjacente rejeitado, adjacente aceito)
  const badMove = await runAs(db, 'authenticated', STUDENT_IDS[crewmateIndices[0]], async () => {
    const r = await db.query(`select public.move_sector($1, 'reator') as res`, [roomId]);
    return r.rows[0].res;
  });
  assert.equal(badMove.ok, false, 'Movimento não-adjacente cafeteria -> reator deve falhar');

  const okMoveCrew = await runAs(db, 'authenticated', STUDENT_IDS[crewmateIndices[0]], async () => {
    const r = await db.query(`select public.move_sector($1, 'motores') as res`, [roomId]);
    return r.rows[0].res;
  });
  assert.equal(okMoveCrew.ok, true, 'Movimento adjacente cafeteria -> motores deve passar');
  console.log('[PASSOU] move_sector bloqueia salto não-adjacente e aceita adjacente.');

  // 9. Validação de tarefa passo a passo com seed falso (motores_abastecer)
  const wrongStep = await runAs(db, 'authenticated', STUDENT_IDS[crewmateIndices[0]], async () => {
    const r = await db.query(
      `select public.validate_task_step($1, 'motores_abastecer', 'panel_setup', '{"grid":{"topLeft":1,"topRight":2,"bottomLeft":3,"bottomRight":4}}'::jsonb, 'k1') as res`,
      [roomId],
    );
    return r.rows[0].res;
  });
  assert.equal(wrongStep.ok, false);
  assert.equal(wrongStep.lockSeconds, 4, '1º erro aplica pausa anti-chute de 4s');
  assert.ok(wrongStep.lockedUntil > Date.now(), 'pausa deve vir com lockedUntil no futuro');

  const lockedStep = await runAs(db, 'authenticated', STUDENT_IDS[crewmateIndices[0]], async () => {
    const r = await db.query(
      `select public.validate_task_step($1, 'motores_abastecer', 'panel_setup', '{"grid":{"topLeft":11,"topRight":22,"bottomLeft":33,"bottomRight":"x"}}'::jsonb, 'k1b') as res`,
      [roomId],
    );
    return r.rows[0].res;
  });
  assert.equal(lockedStep.locked, true, 'Durante a pausa nenhuma tentativa é avaliada (nem a certa)');
  // Simula o fim da pausa de 4s
  await db.query(
    `update public.player_secrets set answer_locked_until = now() - interval '1 second' where player_id = $1`,
    [playerIds[crewmateIndices[0]]],
  );

  const step1 = await runAs(db, 'authenticated', STUDENT_IDS[crewmateIndices[0]], async () => {
    const r = await db.query(
      `select public.validate_task_step($1, 'motores_abastecer', 'panel_setup', '{"grid":{"topLeft":11,"topRight":22,"bottomLeft":33,"bottomRight":"x"}}'::jsonb, 'k2') as res`,
      [roomId],
    );
    return r.rows[0].res;
  });
  assert.equal(step1.ok, true);

  const step2 = await runAs(db, 'authenticated', STUDENT_IDS[crewmateIndices[0]], async () => {
    const r = await db.query(
      `select public.validate_task_step($1, 'motores_abastecer', 'panel_multiply', '{"value":"726"}'::jsonb, 'k3') as res`,
      [roomId],
    );
    return r.rows[0].res;
  });
  assert.equal(step2.ok, true);

  const step3 = await runAs(db, 'authenticated', STUDENT_IDS[crewmateIndices[0]], async () => {
    const r = await db.query(
      `select public.validate_task_step($1, 'motores_abastecer', 'panel_divide', '{"value":"66"}'::jsonb, 'k4') as res`,
      [roomId],
    );
    return r.rows[0].res;
  });
  assert.equal(step3.ok, true);
  assert.equal(step3.completed, true);
  console.log('[PASSOU] validate_task_step passo a passo no servidor com seed falso.');

  // 10. Imunidade inicial e eliminação
  const impUserId = STUDENT_IDS[impostorIndices[0]];
  const impPlayerId = playerIds[impostorIndices[0]];
  const victimUserId = STUDENT_IDS[crewmateIndices[0]];
  const victimPlayerId = playerIds[crewmateIndices[0]];

  await runAs(db, 'authenticated', impUserId, () =>
    db.query(`select public.move_sector($1, 'motores')`, [roomId]),
  );
  const blockedImmunity = await runAs(db, 'authenticated', impUserId, async () => {
    const r = await db.query(
      `select public.attempt_elimination($1, $2, 'kill-early') as res`,
      [roomId, victimPlayerId],
    );
    return r.rows[0].res;
  });
  assert.equal(blockedImmunity.ok, false, 'Imunidade inicial deve bloquear kill');

  // Avança relógio da imunidade no banco de teste
  await db.query(
    `update public.rooms set immunity_ends_at = now() - interval '5 seconds' where id = $1`,
    [roomId],
  );
  const killOk = await runAs(db, 'authenticated', impUserId, async () => {
    const r = await db.query(
      `select public.attempt_elimination($1, $2, 'kill-ok') as res`,
      [roomId, victimPlayerId],
    );
    return r.rows[0].res;
  });
  assert.equal(killOk.ok, true, 'Eliminação após imunidade no mesmo setor deve funcionar');

  // Tenta segunda eliminação imediatamente -> deve falhar por cooldown
  const secondVictimPlayerId = playerIds[crewmateIndices[1]];
  await runAs(db, 'authenticated', STUDENT_IDS[crewmateIndices[1]], () =>
    db.query(`select public.move_sector($1, 'motores')`, [roomId]),
  );
  const blockedCooldown = await runAs(db, 'authenticated', impUserId, async () => {
    const r = await db.query(
      `select public.attempt_elimination($1, $2, 'kill-cd') as res`,
      [roomId, secondVictimPlayerId],
    );
    return r.rows[0].res;
  });
  assert.equal(blockedCooldown.ok, false, 'Cooldown de kill deve bloquear 2ª eliminação');
  assert.equal(killOk.killCharges, 0, '1ª eliminação consome a carga inicial');
  console.log('[PASSOU] Imunidade inicial, eliminação válida sem killer_id e cooldown.');

  // 10b. 0007: 2ª eliminação TRAVADA até acertar 1 desafio rápido
  await db.query(
    `update public.player_secrets set last_kill_at = now() - interval '10 minutes' where player_id = $1`,
    [impPlayerId],
  );
  const needsRecharge = await runAs(db, 'authenticated', impUserId, async () => {
    const r = await db.query(`select public.attempt_elimination($1, $2, 'kill-2a') as res`, [roomId, secondVictimPlayerId]);
    return r.rows[0].res;
  });
  assert.equal(needsRecharge.ok, false);
  assert.equal(needsRecharge.needsRecharge, true, 'Sem carga, a 2ª eliminação exige desafio');
  assert.match(needsRecharge.error, /Responda 1 desafio rápido/);

  // Tripulante não consegue pedir recarga (resposta genérica, sem confirmar papel)
  const crewAsk = await runAs(db, 'authenticated', STUDENT_IDS[crewmateIndices[2]], async () => {
    const r = await db.query(`select public.request_quick_challenge($1, 'kill_recharge') as res`, [roomId]);
    return r.rows[0].res;
  });
  assert.equal(crewAsk.ok, false);
  assert.equal(crewAsk.error, 'Ação indisponível.');

  const recharge = await runAs(db, 'authenticated', impUserId, async () => {
    const r = await db.query(`select public.request_quick_challenge($1, 'kill_recharge') as res`, [roomId]);
    return r.rows[0].res;
  });
  assert.equal(recharge.ok, true);
  const rechargeText = JSON.stringify(recharge);
  assert.equal(/answer_spec|correct|hint|Dica fake/.test(rechargeText), false, 'Desafio nunca leva gabarito/dica');
  const rechargeAgain = await runAs(db, 'authenticated', impUserId, async () => {
    const r = await db.query(`select public.request_quick_challenge($1, 'kill_recharge') as res`, [roomId]);
    return r.rows[0].res;
  });
  assert.equal(rechargeAgain.challengeId, recharge.challengeId, 'Pedir de novo reaproveita o desafio aberto (sem rolar pergunta)');

  const rightAnswer = await correctAnswerFor(db, recharge.challengeId);
  const rechargeOk = await runAs(db, 'authenticated', impUserId, async () => {
    const r = await db.query(`select public.answer_quick_challenge($1, $2::jsonb, 'qa-1') as res`, [
      recharge.challengeId,
      JSON.stringify(rightAnswer),
    ]);
    return r.rows[0].res;
  });
  assert.equal(rechargeOk.correct, true);
  assert.equal(rechargeOk.killCharges, 1, 'Acerto concede +1 carga');

  const rechargeCap = await runAs(db, 'authenticated', impUserId, async () => {
    const r = await db.query(`select public.request_quick_challenge($1, 'kill_recharge') as res`, [roomId]);
    return r.rows[0].res;
  });
  assert.equal(rechargeCap.ok, false, 'Teto de 1 carga acumulada');

  const secondKill = await runAsRollback(db, 'authenticated', impUserId, async () => {
    const r = await db.query(`select public.attempt_elimination($1, $2, 'kill-2b') as res`, [roomId, secondVictimPlayerId]);
    return r.rows[0].res;
  });
  assert.equal(secondKill.ok, true, '2ª eliminação liberada após acertar o desafio');
  assert.equal(secondKill.killCharges, 0);

  // Sigilo: cargas só no mySecret do próprio Impostor
  const impSnap = await runAs(db, 'authenticated', impUserId, async () => {
    const r = await db.query(`select public.fetch_room_snapshot($1) as res`, [roomId]);
    return r.rows[0].res;
  });
  assert.equal(impSnap.mySecret.killCharges, 1);
  assert.equal(impSnap.mySecret.sabotageUnlocked, false);
  const crewSnap = await runAs(db, 'authenticated', STUDENT_IDS[crewmateIndices[2]], async () => {
    const r = await db.query(`select public.fetch_room_snapshot($1) as res`, [roomId]);
    return r.rows[0].res;
  });
  const crewSnapText = JSON.stringify(crewSnap);
  assert.equal(/killCharges|sabotageUnlocked|kill_charges/.test(crewSnapText), false, 'Tripulante nunca vê cargas do Impostor');
  await expectError(
    runAs(db, 'authenticated', impUserId, () => db.query(`select * from public.quick_question_bank`)),
    'Banco de perguntas é inacessível ao cliente',
  );
  await expectError(
    runAs(db, 'authenticated', impUserId, () => db.query(`select * from public.player_quick_challenges`)),
    'Desafios emitidos são inacessíveis ao cliente',
  );
  console.log('[PASSOU] 1ª eliminação livre → 2ª bloqueada → desafio acertado libera (teto 1, sem vazamento).');

  // 11. Sabotagem (acionar + desarmar com seed falso)
  await runAs(db, 'authenticated', impUserId, () =>
    db.query(`select public.move_sector($1, 'cafeteria')`, [roomId]),
  );
  // 0007: sabotar exige 1 desafio rápido ACERTADO (o antigo "faça errado de propósito" não vale mais)
  const sabLocked = await runAs(db, 'authenticated', impUserId, async () => {
    const r = await db.query(
      `select public.trigger_sabotage($1, 'sabotage_cafeteria', '{"verdict":"impostor","justificationId":"fake_sab_trigger"}'::jsonb, 'sab-0') as res`,
      [roomId],
    );
    return r.rows[0].res;
  });
  assert.equal(sabLocked.ok, false);
  assert.equal(sabLocked.needsUnlock, true, 'Sem desafio acertado não há sabotagem');

  const sabQ1 = await runAs(db, 'authenticated', impUserId, async () => {
    const r = await db.query(`select public.request_quick_challenge($1, 'sabotage_unlock') as res`, [roomId]);
    return r.rows[0].res;
  });
  assert.equal(sabQ1.ok, true);
  const sabWrong = await runAs(db, 'authenticated', impUserId, async () => {
    const r = await db.query(`select public.answer_quick_challenge($1, '{"value":"resposta-errada"}'::jsonb, 'qa-2') as res`, [sabQ1.challengeId]);
    return r.rows[0].res;
  });
  assert.equal(sabWrong.correct, false);
  assert.equal(sabWrong.lockSeconds, 4);
  assert.ok(typeof sabWrong.hint === 'string' && sabWrong.hint.length > 0, 'Erro devolve dica curta');
  assert.equal(sabWrong.sabotageUnlocked, false);
  const sabDuringLock = await runAs(db, 'authenticated', impUserId, async () => {
    const r = await db.query(`select public.request_quick_challenge($1, 'sabotage_unlock') as res`, [roomId]);
    return r.rows[0].res;
  });
  assert.equal(sabDuringLock.locked, true, 'Pausa anti-chute também vale para o Impostor');
  await db.query(
    `update public.player_secrets set answer_locked_until = now() - interval '1 second' where player_id = $1`,
    [impPlayerId],
  );
  const sabQ2 = await runAs(db, 'authenticated', impUserId, async () => {
    const r = await db.query(`select public.request_quick_challenge($1, 'sabotage_unlock') as res`, [roomId]);
    return r.rows[0].res;
  });
  assert.notEqual(sabQ2.challengeId, sabQ1.challengeId, 'Após erro, sorteia NOVO desafio');
  const sabAnswer = await correctAnswerFor(db, sabQ2.challengeId);
  const sabRight = await runAs(db, 'authenticated', impUserId, async () => {
    const r = await db.query(`select public.answer_quick_challenge($1, $2::jsonb, 'qa-3') as res`, [
      sabQ2.challengeId,
      JSON.stringify(sabAnswer),
    ]);
    return r.rows[0].res;
  });
  assert.equal(sabRight.correct, true);
  assert.equal(sabRight.sabotageUnlocked, true);

  const sabTrig = await runAs(db, 'authenticated', impUserId, async () => {
    const r = await db.query(`select public.trigger_sabotage($1, 'sabotage_cafeteria', '{}'::jsonb, 'sab-1') as res`, [roomId]);
    return r.rows[0].res;
  });
  assert.equal(sabTrig.ok, true, 'Impostor deve conseguir armar sabotagem após acertar o desafio');
  const unlockConsumed = await db.query(`select sabotage_unlocked from public.player_secrets where player_id = $1`, [impPlayerId]);
  assert.equal(unlockConsumed.rows[0].sabotage_unlocked, false, 'Desbloqueio é consumido no uso');

  // Telão: recargas do Impostor (quick:imp:*) fora da estatística pública durante a partida
  const impLogs = await db.query(`select count(*)::int as n from public.task_attempt_logs where task_id like 'quick:imp:%'`);
  assert.equal(impLogs.rows[0].n, 3, 'Tentativas do Impostor alimentam o relatório do professor');
  const telaoMid = await runAs(db, 'authenticated', TEACHER_ID, async () => {
    const r = await db.query(`select public.get_telao_public_snapshot(null) as res`);
    return r.rows[0].res;
  });
  const midTopics = (telaoMid.topics ?? []).map((t) => t.mathTopic);
  const midAttempts = (telaoMid.topics ?? []).reduce((acc, t) => acc + t.attempts, 0);
  const publicLogs = await db.query(
    `select count(*)::int as n from public.task_attempt_logs where task_id not like 'quick:imp:%'`,
  );
  assert.equal(
    midAttempts,
    publicLogs.rows[0].n,
    'Telão não pode contar recargas do Impostor durante a partida',
  );
  assert.ok(midTopics.length > 0, 'Telão continua mostrando as tasks reais');
  const allowedLabels = ['Potenciação', 'Radiciação', 'Proporção e Regra de Três', 'Teorema de Tales', 'Revisão Integrada', 'Outros desafios'];
  for (const t of telaoMid.topics) {
    assert.ok(allowedLabels.includes(t.mathTopic), `Tema do Telão fora do conjunto unificado: ${t.mathTopic}`);
  }

  // 0010: MODO EMERGÊNCIA — 2 painéis em setores diferentes, jogadores diferentes, sem conta
  const emA = STUDENT_IDS[crewmateIndices[2]];
  const emB = STUDENT_IDS[crewmateIndices[3] ?? crewmateIndices[0]];
  const emCall = (uid, sql, params) =>
    runAs(db, 'authenticated', uid, async () => (await db.query(sql, params)).rows[0].res);
  await emCall(emA, `select public.move_sector($1, 'cafeteria') as res`, [roomId]);
  const snapEmergency = await emCall(emA, `select public.fetch_room_snapshot($1) as res`, [roomId]);
  assert.deepEqual(snapEmergency.room.activeSabotage.repairs, { a: false, b: false }, 'Snapshot traz progresso dos 2 painéis (só booleanos)');
  const wrongWires = await emCall(
    emA,
    `select public.resolve_sabotage($1, 'reflex_a', '{"wires":[{"from":"vermelho","to":"azul"},{"from":"azul","to":"vermelho"},{"from":"amarelo","to":"amarelo"},{"from":"verde","to":"verde"}]}'::jsonb) as res`,
    [roomId],
  );
  assert.equal(wrongWires.ok, false, 'Fios trocados não reparam');
  const wrongSector = await emCall(emA, `select public.resolve_sabotage($1, 'reflex_b', '{"sequence":[1,2,3,4,5,6]}'::jsonb) as res`, [roomId]);
  assert.equal(wrongSector.ok, false, 'Painel B só funciona no setor parceiro');
  const goodWires = `{"wires":[{"from":"vermelho","to":"vermelho"},{"from":"azul","to":"azul"},{"from":"amarelo","to":"amarelo"},{"from":"verde","to":"verde"}]}`;
  const panelA = await emCall(emA, `select public.resolve_sabotage($1, 'reflex_a', $2::jsonb) as res`, [roomId, goodWires]);
  assert.equal(panelA.ok, true);
  assert.equal(panelA.completed, false, 'Um painel só não encerra a emergência');
  const sabRow = await db.query(`select resolved, repairs from public.sabotages where room_id = $1 order by created_at desc limit 1`, [roomId]);
  assert.equal(sabRow.rows[0].resolved, false);
  // O mesmo aluno não pode fazer os dois painéis
  await emCall(emA, `select public.move_sector($1, 'navegacao') as res`, [roomId]);
  const samePlayer = await emCall(emA, `select public.resolve_sabotage($1, 'reflex_b', '{"sequence":[1,2,3,4,5,6]}'::jsonb) as res`, [roomId]);
  assert.equal(samePlayer.ok, false, 'Outro tripulante precisa fazer o 2º painel');
  assert.match(samePlayer.message, /outro tripulante/i, `Recusa deve ser por jogador repetido: ${samePlayer.message}`);
  await emCall(emB, `select public.move_sector($1, 'cafeteria') as res`, [roomId]);
  await emCall(emB, `select public.move_sector($1, 'navegacao') as res`, [roomId]);
  const badSeq = await emCall(emB, `select public.resolve_sabotage($1, 'reflex_b', '{"sequence":[1,2,4,3,5,6]}'::jsonb) as res`, [roomId]);
  assert.equal(badSeq.ok, false, 'Sequência fora de ordem não repara');
  const panelB = await emCall(emB, `select public.resolve_sabotage($1, 'reflex_b', '{"sequence":[1,2,3,4,5,6]}'::jsonb) as res`, [roomId]);
  assert.equal(panelB.ok, true);
  assert.equal(panelB.completed, true, 'Dois painéis por jogadores diferentes encerram a emergência');
  // Volta os dois para a Cafeteria (ajuste direto: move_sector tem limite de frequência)
  await db.query(`update public.match_players set sector_id = 'cafeteria' where room_id = $1 and user_id = any($2::uuid[])`, [roomId, [emA, emB]]);
  console.log('[PASSOU] Modo Emergência (0010): 2 painéis, setores e jogadores diferentes, sem gabarito e progresso só em booleanos.');

  // Compatibilidade: o desarme antigo (triagem) continua aceito pelo servidor
  await db.query(
    `insert into public.sabotages (room_id, sabotage_id, sector_id, title, expires_at) values ($1, 'sabotage_cafeteria', 'cafeteria', 'Teste compat', now() + interval '45 seconds')`,
    [roomId],
  );
  const sabResolve = await runAs(
    db,
    'authenticated',
    STUDENT_IDS[crewmateIndices[2]],
    async () => {
      const r = await db.query(
        `select public.resolve_sabotage($1, 'triage_submit', '{"verdict":"crewmate","justificationId":"fake_sab_ok"}'::jsonb, 'sab-res-1') as res`,
        [roomId],
      );
      return r.rows[0].res;
    },
  );
  assert.equal(sabResolve.ok, true, JSON.stringify(sabResolve));
  assert.equal(sabResolve.completed, true);
  console.log('[PASSOU] Sabotagem exige desafio acertado (erro = pausa + dica + nova variante), Telão sem recargas + resolve_sabotage.');

  // 12. Reunião, chat isolado de fantasmas, votação, ejeção, retomada e fim de jogo
  const callRes = await runAs(
    db,
    'authenticated',
    STUDENT_IDS[crewmateIndices[2]],
    async () => {
      const r = await db.query(
        `select public.call_meeting($1, 'emergency_button', null, 'meet-1') as res`,
        [roomId],
      );
      return r.rows[0].res;
    },
  );
  assert.equal(callRes.ok, true);

  await runAs(db, 'authenticated', victimUserId, () =>
    db.query(`select public.send_meeting_chat($1, 'Sou fantasma!', 'ghost')`, [roomId]),
  );
  const aliveChat = await runAs(db, 'authenticated', STUDENT_IDS[crewmateIndices[2]], () =>
    db.query(`select public.send_meeting_chat($1, 'Vi suspeito!', 'meeting_alive')`, [roomId]),
  );
  assert.equal(aliveChat.rows[0].send_meeting_chat.ok, true);

  // Jogador vivo NÃO lê mensagem de fantasma pelo RLS
  const aliveReadGhost = await runAs(
    db,
    'authenticated',
    STUDENT_IDS[crewmateIndices[2]],
    () => db.query(`select * from public.meeting_messages where room_id = $1 and channel = 'ghost'`, [roomId]),
  );
  assert.equal(aliveReadGhost.rows.length, 0, 'Jogador vivo não pode ler chat de fantasmas');

  await runAs(db, 'authenticated', TEACHER_ID, () =>
    db.query(`select public.advance_meeting_to_voting($1)`, [roomId]),
  );

  // Todos os vivos votam no Impostor 1
  for (const idx of [...crewmateIndices.slice(1), impostorIndices[1]]) {
    await runAs(db, 'authenticated', STUDENT_IDS[idx], () =>
      db.query(`select public.cast_vote($1, $2, false)`, [roomId, impPlayerId]),
    );
  }
  const finRes = await runAs(db, 'authenticated', TEACHER_ID, async () => {
    const r = await db.query(`select public.finalize_voting($1) as res`, [roomId]);
    return r.rows[0].res;
  });
  assert.equal(finRes.ok, true);

  const resumeRes = await runAs(db, 'authenticated', TEACHER_ID, async () => {
    const r = await db.query(`select public.resume_after_ejection($1) as res`, [roomId]);
    return r.rows[0].res;
  });
  assert.equal(resumeRes.ok, true);

  // Testa tick_room_phase e ejeta o 2º impostor para concluir até 'ended'
  await runAs(db, 'authenticated', TEACHER_ID, () =>
    db.query(`select public.tick_room_phase($1)`, [roomId]),
  );
  await runAs(db, 'authenticated', STUDENT_IDS[crewmateIndices[1]], () =>
    db.query(`select public.move_sector($1, 'cafeteria')`, [roomId]),
  );
  await runAs(db, 'authenticated', STUDENT_IDS[crewmateIndices[1]], () =>
    db.query(`select public.call_meeting($1, 'emergency_button', null, 'meet-2')`, [roomId]),
  );
  // 0006: tick sem transição vencida é no-op (não trava a sala); com prazo vencido avança a fase
  const tickNoop = await runAs(db, 'authenticated', STUDENT_IDS[crewmateIndices[1]], async () => {
    const r = await db.query(`select public.tick_room_phase($1) as res`, [roomId]);
    return r.rows[0].res;
  });
  assert.equal(tickNoop.changed, false, 'tick sem prazo vencido deve ser no-op');
  await db.query(
    `update public.meetings set discussion_ends_at = now() - interval '1 second' where room_id = $1 and closed = false`,
    [roomId],
  );
  await runAs(db, 'authenticated', STUDENT_IDS[crewmateIndices[1]], () =>
    db.query(`select public.tick_room_phase($1)`, [roomId]),
  );
  const phaseAfterTick = await db.query(`select phase from public.rooms where id = $1`, [roomId]);
  assert.equal(phaseAfterTick.rows[0].phase, 'meeting_voting', 'tick com prazo vencido deve abrir a votação');
  const secondImpId = playerIds[impostorIndices[1]];
  for (const idx of crewmateIndices.slice(1)) {
    await runAs(db, 'authenticated', STUDENT_IDS[idx], () =>
      db.query(`select public.cast_vote($1, $2, false)`, [roomId, secondImpId]),
    );
  }
  await runAs(db, 'authenticated', TEACHER_ID, () =>
    db.query(`select public.finalize_voting($1)`, [roomId]),
  );
  await runAs(db, 'authenticated', TEACHER_ID, () =>
    db.query(`select public.resume_after_ejection($1)`, [roomId]),
  );

  const endSnap = await runAs(db, 'authenticated', STUDENT_IDS[crewmateIndices[1]], async () => {
    const r = await db.query(`select public.fetch_room_snapshot($1) as res`, [roomId]);
    return r.rows[0].res;
  });
  assert.equal(endSnap.room.phase, 'ended', 'Partida deve encerrar ao ejetar todos os impostores');
  assert.equal(endSnap.room.winner, 'crewmate');

  const reportRes = await runAs(db, 'authenticated', TEACHER_ID, async () => {
    const r = await db.query(`select public.get_teacher_room_report($1) as res`, [roomId]);
    return r.rows[0].res;
  });
  assert.equal(reportRes.ok, true);
  assert.ok(reportRes.summary.totalAttempts >= 2);
  console.log('[PASSOU] Reunião, isolamento de chat fantasma, votação, tick_room_phase, vitória e get_teacher_room_report.');

  // 13. Painel de Comando do Professor (0005), Telão Público sem spoilers e Audit Log
  // Bloqueio estrito contra intruso autenticado não-professor
  await expectError(
    runAs(db, 'authenticated', INTRUDER_NON_ANON_ID, () =>
      db.query(`select public.teacher_get_command_snapshot()`),
    ),
    'Intruso não-anônimo não pode abrir Painel de Comando',
  );
  await expectError(
    runAs(db, 'authenticated', INTRUDER_NON_ANON_ID, () =>
      db.query(`select public.get_telao_public_snapshot(null)`),
    ),
    'Intruso não-anônimo não pode chamar get_telao_public_snapshot',
  );
  await expectError(
    runAs(db, 'authenticated', STUDENT_IDS[0], () =>
      db.query(`select * from public.teacher_audit_logs limit 1`),
    ),
    'SELECT em teacher_audit_logs bloqueado para aluno',
  );

  // Cria uma 2ª sala no lobby e valida controles + movimentação + distribuição + broadcast + Telão
  const room2Res = await runAs(db, 'authenticated', TEACHER_ID, async () => {
    const r = await db.query(`select public.create_room('Equipe Beta') as res`);
    return r.rows[0].res;
  });
  const room2Id = room2Res.roomId;

  // Reseta sala 1 para lobby e distribui + testa controles em jogo
  await runAs(db, 'authenticated', TEACHER_ID, () =>
    db.query(`select public.reset_room_to_lobby($1)`, [roomId]),
  );
  const autoRes = await runAs(db, 'authenticated', TEACHER_ID, async () => {
    const r = await db.query(`select public.teacher_auto_distribute() as res`);
    return r.rows[0].res;
  });
  assert.equal(autoRes.ok, true);
  assert.equal(autoRes.playersDistributed, 8);

  // Prepara 8 jogadores em sala 1 novamente movendo de sala 2 de volta e iniciando sala 1
  const cmdSnap1 = await runAs(db, 'authenticated', TEACHER_ID, async () => {
    const r = await db.query(`select public.teacher_get_command_snapshot() as res`);
    return r.rows[0].res;
  });
  const r2Players = cmdSnap1.rooms.find((r) => r.roomId === room2Id)?.players ?? [];
  for (const p of r2Players) {
    const mv = await runAs(db, 'authenticated', TEACHER_ID, async () => {
      const r = await db.query(
        `select public.teacher_move_student($1, $2, false) as res`,
        [p.id, roomId],
      );
      return r.rows[0].res;
    });
    assert.equal(mv.ok, true);
  }

  // Inicia sala 1 com 8 jogadores e testa move em partida (bloqueio sem confirmação e bloqueio por impostor único)
  await runAs(db, 'authenticated', TEACHER_ID, () =>
    db.query(`select public.update_room_config($1, '{"impostorCount":1}'::jsonb)`, [roomId]),
  );
  await runAs(db, 'authenticated', TEACHER_ID, () =>
    db.query(`select public.start_match($1)`, [roomId]),
  );
  const cmdRunning = await runAs(db, 'authenticated', TEACHER_ID, async () => {
    const r = await db.query(`select public.teacher_get_command_snapshot() as res`);
    return r.rows[0].res;
  });
  const r1Live = cmdRunning.rooms.find((r) => r.roomId === roomId);
  const onlyImp = r1Live.players.find((p) => p.role === 'impostor');
  const oneCrew = r1Live.players.find((p) => p.role === 'crewmate');
  assert.ok(onlyImp && oneCrew);

  const moveNoConfirm = await runAs(db, 'authenticated', TEACHER_ID, async () => {
    const r = await db.query(`select public.teacher_move_student($1, $2, false) as res`, [oneCrew.id, room2Id]);
    return r.rows[0].res;
  });
  assert.equal(moveNoConfirm.ok, false, 'Movimento em partida sem confirmação deve falhar');

  const moveLastImp = await runAs(db, 'authenticated', TEACHER_ID, async () => {
    const r = await db.query(`select public.teacher_move_student($1, $2, true) as res`, [onlyImp.id, room2Id]);
    return r.rows[0].res;
  });
  assert.equal(moveLastImp.ok, false, 'Mover único impostor vivo deve ser bloqueado');

  const moveCrewOk = await runAs(db, 'authenticated', TEACHER_ID, async () => {
    const r = await db.query(`select public.teacher_move_student($1, $2, true) as res`, [oneCrew.id, room2Id]);
    return r.rows[0].res;
  });
  assert.equal(moveCrewOk.ok, true, 'Mover tripulante com confirmação deve passar');

  // Gestão de aluno + controle de sala + broadcast
  const renameRes = await runAs(db, 'authenticated', TEACHER_ID, async () => {
    const r = await db.query(
      `select public.teacher_manage_student($1, 'rename', '{"name":"Ana Substituta"}'::jsonb) as res`,
      [oneCrew.id],
    );
    return r.rows[0].res;
  });
  assert.equal(renameRes.ok, true);

  const lockRes = await runAs(db, 'authenticated', TEACHER_ID, async () => {
    const r = await db.query(`select public.teacher_room_control($1, 'lock_join') as res`, [roomId]);
    return r.rows[0].res;
  });
  assert.equal(lockRes.ok, true);

  const bcRes = await runAs(db, 'authenticated', TEACHER_ID, async () => {
    const r = await db.query(
      `select public.teacher_broadcast_message(null, 'Atenção: 5 minutos finais!', true) as res`,
    );
    return r.rows[0].res;
  });
  assert.equal(bcRes.ok, true);

  // Telão Público: zero spoilers (zero role, zero nomes em topics)
  const telao = await runAs(db, 'authenticated', TEACHER_ID, async () => {
    const r = await db.query(`select public.get_telao_public_snapshot(null) as res`);
    return r.rows[0].res;
  });
  assert.equal(telao.ok, true);
  assert.equal(telao.rooms.length, 2);
  const serializedTelao = JSON.stringify(telao);
  assert.equal(serializedTelao.includes('"role"'), false, 'Telão nunca pode conter campo role');
  assert.equal(serializedTelao.includes('killer'), false, 'Telão nunca pode atribuir kill');
  assert.equal(serializedTelao.includes('Ana Substituta'), false, 'Telão nunca pode expor nome em erro individual');
  assert.equal(telao.broadcast?.text, 'Atenção: 5 minutos finais!');

  // Verifica gravação de teacher_audit_logs
  const cmdAfter = await runAs(db, 'authenticated', TEACHER_ID, async () => {
    const r = await db.query(`select public.teacher_get_command_snapshot() as res`);
    return r.rows[0].res;
  });
  assert.ok(cmdAfter.auditLogs.length >= 4, 'teacher_audit_logs deve registrar ações do professor');

  console.log('[PASSOU] Painel de Comando (0005), Telão sem spoilers e auditoria docente.');

  // 14. Estabilidade 0006: hot path sem trava da sala + keep-alive com escrita
  const defs = await db.query(
    `select p.proname, pg_get_functiondef(p.oid) as def
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname in ('move_sector', 'validate_task_step', 'tick_room_phase')`,
  );
  const roomLockRx = /from public\.rooms where id = p_room_id for update/g;
  const lockCount = Object.fromEntries(
    defs.rows.map((row) => [row.proname, (row.def.match(roomLockRx) ?? []).length]),
  );
  assert.equal(lockCount.move_sector, 0, 'move_sector não pode travar a sala');
  assert.equal(lockCount.validate_task_step, 1, 'validate_task_step só trava a sala na conclusão');
  assert.equal(lockCount.tick_room_phase, 1, 'tick_room_phase só trava após pré-checagem');

  await db.query(`update public.healthcheck set updated_at = now() - interval '10 minutes' where id = 1`);
  const ping1 = await runAs(db, 'anon', null, async () => {
    const r = await db.query(`select public.keepalive_ping() as res`);
    return r.rows[0].res;
  });
  const ping2 = await runAs(db, 'anon', null, async () => {
    const r = await db.query(`select public.keepalive_ping() as res`);
    return r.rows[0].res;
  });
  assert.equal(ping1.ok, true, 'keepalive_ping deve funcionar com a chave anon');
  assert.ok(Date.now() - new Date(ping1.updatedAt).getTime() < 60_000, 'keepalive_ping deve gravar now()');
  assert.equal(ping2.updatedAt, ping1.updatedAt, 'keepalive_ping deve ter throttle de 1 minuto');
  await expectError(
    runAs(db, 'anon', null, () => db.query(`update public.healthcheck set updated_at = now() where id = 1`)),
    'anon não pode escrever diretamente em healthcheck',
  );
  console.log('[PASSOU] Estabilidade 0006: hot path sem trava da sala, tick no-op barato e keep-alive com escrita.');

  // 15. 0008: módulo rápido Potência & Raiz com tasks-estação (desafio por aluno, crédito, vitória)
  await runAs(db, 'authenticated', TEACHER_ID, () => db.query(`select public.reset_room_to_lobby($1)`, [roomId]));
  const cfgPot = await runAs(db, 'authenticated', TEACHER_ID, async () => {
    const r = await db.query(`select public.update_room_config($1, '{"missionModule":"pot_rad"}'::jsonb) as res`, [roomId]);
    return r.rows[0].res;
  });
  assert.equal(cfgPot.ok, true);
  const potRoom = await db.query(`select assigned_task_ids, total_task_blocks from public.rooms where id = $1`, [roomId]);
  assert.equal(potRoom.rows[0].total_task_blocks, 6);
  assert.deepEqual(potRoom.rows[0].assigned_task_ids, [
    'pot_cartas_energia', 'pot_fusao_reatores', 'pot_ejetar_erro', 'rad_raiz_exata', 'rad_painel_quadrado', 'rad_pareamento',
  ]);
  await runAs(db, 'authenticated', TEACHER_ID, () => db.query(`select public.start_match($1)`, [roomId]));
  await db.query(`update public.rooms set phase = 'playing' where id = $1`, [roomId]);
  const roles = await db.query(
    `select ps.player_id, ps.role, mp.user_id from public.player_secrets ps
     join public.match_players mp on mp.id = ps.player_id where ps.room_id = $1 order by mp.joined_at`,
    [roomId],
  );
  const crewRows = roles.rows.filter((r) => r.role === 'crewmate');
  const impRow = roles.rows.find((r) => r.role === 'impostor');
  const crewA = crewRows[0];
  const crewB = crewRows[1];
  const askStation = (userId, taskId) =>
    runAs(db, 'authenticated', userId, async () => {
      const r = await db.query(`select public.request_quick_challenge($1, 'task', $2) as res`, [roomId, taskId]);
      return r.rows[0].res;
    });
  const answer = (userId, challengeId, ans, key) =>
    runAs(db, 'authenticated', userId, async () => {
      const r = await db.query(`select public.answer_quick_challenge($1, $2::jsonb, $3) as res`, [challengeId, JSON.stringify(ans), key]);
      return r.rows[0].res;
    });

  assert.equal((await askStation(crewA.user_id, 'rad_raiz_exata')).ok, false, 'Estação de outro setor é recusada');
  assert.match((await askStation(crewA.user_id, 'motores_abastecer')).error, /não usa desafio rápido/);

  const st1 = await askStation(crewA.user_id, 'pot_ejetar_erro');
  assert.equal(st1.ok, true);
  assert.equal(st1.format, 'eject_false');
  assert.equal(st1.taskId, 'pot_ejetar_erro');
  assert.equal(/correct|hint|Dica fake/.test(JSON.stringify(st1)), false, 'Estação não leva gabarito/dica');
  const st1Wrong = await answer(crewA.user_id, st1.challengeId, { value: 'resposta-errada' }, 'st-1');
  assert.equal(st1Wrong.correct, false);
  assert.equal(st1Wrong.lockSeconds, 4);
  assert.ok(st1Wrong.hint, 'Erro na estação mostra dica curta');
  await db.query(`update public.player_secrets set answer_locked_until = now() - interval '1 second' where player_id = $1`, [crewA.player_id]);
  const st2 = await askStation(crewA.user_id, 'pot_ejetar_erro');
  assert.notEqual(st2.challengeId, st1.challengeId);
  const st2Ans = await correctAnswerFor(db, st2.challengeId);
  const st2Ok = await answer(crewA.user_id, st2.challengeId, st2Ans, 'st-2');
  assert.equal(st2Ok.correct, true);
  assert.equal(st2Ok.completed, true);
  const credA = await db.query(`select count(*)::int as n from public.credited_player_tasks where room_id = $1 and player_id = $2`, [roomId, crewA.player_id]);
  assert.equal(credA.rows[0].n, 1, 'Estação concluída credita a barra coletiva');
  assert.match((await askStation(crewA.user_id, 'pot_ejetar_erro')).error, /já concluída/);

  // Impostor faz a estação como disfarce: não move a barra real
  const impSt = await askStation(impRow.user_id, 'pot_ejetar_erro');
  const impStAns = await correctAnswerFor(db, impSt.challengeId);
  const impStOk = await answer(impRow.user_id, impSt.challengeId, impStAns, 'st-imp');
  assert.equal(impStOk.correct, true);
  const credTotal = await db.query(`select count(*)::int as n from public.credited_player_tasks where room_id = $1`, [roomId]);
  assert.equal(credTotal.rows[0].n, 1, 'Disfarce do Impostor não credita a barra');
  const impLogRow = await db.query(
    `select as_impostor_disguise, topic from public.task_attempt_logs where room_id = $1 and player_id = $2 and task_id = 'pot_ejetar_erro'`,
    [roomId, impRow.player_id],
  );
  assert.equal(impLogRow.rows[0].as_impostor_disguise, true);
  assert.equal(impLogRow.rows[0].topic, 'potenciacao');

  // Última estação do último tripulante fecha a barra em 100% => vitória da tripulação
  const stations = potRoom.rows[0].assigned_task_ids;
  for (const c of crewRows) {
    for (const t of stations) {
      if (c.player_id === crewB.player_id && t === 'pot_ejetar_erro') continue;
      await db.query(
        `insert into public.credited_player_tasks (room_id, player_id, task_id) values ($1, $2, $3) on conflict do nothing`,
        [roomId, c.player_id, t],
      );
    }
  }
  const lastSt = await askStation(crewB.user_id, 'pot_ejetar_erro');
  const lastAns = await correctAnswerFor(db, lastSt.challengeId);
  const lastOk = await answer(crewB.user_id, lastSt.challengeId, lastAns, 'st-last');
  assert.equal(lastOk.completed, true);
  const endPot = await db.query(`select phase, winner, completed_task_blocks from public.rooms where id = $1`, [roomId]);
  assert.equal(endPot.rows[0].completed_task_blocks, 6);
  assert.equal(endPot.rows[0].phase, 'ended');
  assert.equal(endPot.rows[0].winner, 'crewmate');
  console.log('[PASSOU] Módulo Potência & Raiz (0008): estações por setor, variante por aluno, pausa+dica, disfarce e vitória por barra.');
  // 16. (Opcional, local) Banco REAL de desafios: SQL válido, resposta certa aceita, nenhuma
  // alternativa errada aceita por engano (ex.: "1.000" vs "1"). Arquivo gitignored.
  const realBankPath = path.join(ROOT_DIR, 'supabase/seed_private/0004_private_quick_questions.sql');
  if (fs.existsSync(realBankPath)) {
    await db.exec(fs.readFileSync(realBankPath, 'utf8'));
    const bankCheck = await db.query(`
      with q as (
        select id, format, answer_spec, prompt from public.quick_question_bank where id not like 'fake_%'
      )
      select
        (select count(*)::int from q) as total,
        (select count(*)::int from q where not public._check_quick_answer(
          format, answer_spec,
          case when format = 'match_pairs' then jsonb_build_object('pairs', answer_spec -> 'pairs')
               else jsonb_build_object('value', answer_spec ->> 'correct') end)) as certas_recusadas,
        (select count(*)::int from q, jsonb_array_elements_text(coalesce(q.prompt -> 'options', '[]'::jsonb)) o(opt)
          where opt <> q.answer_spec ->> 'correct'
            and public._check_quick_answer(q.format, q.answer_spec, jsonb_build_object('value', opt))) as erradas_aceitas
    `);
    const bc = bankCheck.rows[0];
    assert.ok(bc.total >= 150, `Banco real deveria ter >= 150 perguntas (tem ${bc.total})`);
    assert.equal(bc.certas_recusadas, 0, 'Toda resposta certa do banco real deve ser aceita');
    assert.equal(bc.erradas_aceitas, 0, 'Nenhuma alternativa errada pode ser aceita');
    console.log(`[PASSOU] Banco privado real: ${bc.total} perguntas válidas no corretor do servidor.`);
  } else {
    console.log('[AVISO] Banco privado real ausente (seed_private): validação do corretor pulada.');
  }

  // 17. 0009: tema unificado (paridade com src/game/topics.ts — mesma tabela no Vitest)
  const topicCases = [
    ['fuel_ratio', null, 'cafeteria_combustivel', 'proporcao'],
    ['false_proportion_triage', null, 'cafeteria_falsa_proporcao', 'proporcao'],
    ['warehouse_two_stage', null, 'armazem_calibracao', 'proporcao'],
    ['panel_2x2', null, 'motores_abastecer', 'proporcao'],
    ['tales_panel_2x2', null, 'eletrica_nivel1', 'tales'],
    ['shadows_panel_2x2', null, 'comunicacoes_sombras', 'integrada'],
    ['medbay_scan', null, 'medbay_scan', 'integrada'],
    ['pick_card', 'potenciacao', 'quick:imp:p1_001', 'potenciacao'],
    ['pot_cartas_energia', 'potenciacao', 'pot_cartas_energia', 'potenciacao'],
    ['rad_raiz_exata', null, 'rad_raiz_exata', 'radiciacao'],
    ['Teorema de Tales', null, 'x', 'tales'],
    ['Integração: Tales + Proporção', null, 'x', 'integrada'],
    ['algo_novo', null, 'x', 'outros'],
  ];
  for (const [mt, tp, tid, expected] of topicCases) {
    const r = await db.query(`select public._unified_topic_key($1, $2, $3) as k`, [mt, tp, tid]);
    assert.equal(r.rows[0].k, expected, `_unified_topic_key(${mt}, ${tp}, ${tid})`);
  }
  const report = await runAs(db, 'authenticated', TEACHER_ID, async () => {
    const r = await db.query(`select public.get_teacher_room_report($1) as res`, [roomId]);
    return r.rows[0].res;
  });
  assert.ok((report.topics ?? []).length > 0, 'Relatório do professor traz temas');
  for (const t of report.topics) {
    assert.ok(allowedLabels.includes(t.mathTopic), `Tema do relatório fora do conjunto: ${t.mathTopic}`);
    assert.ok(typeof t.topicKey === 'string', 'Relatório traz a chave do tema');
  }
  console.log('[PASSOU] Tema unificado (0009): Telão e relatório agrupados em Potenciação, Radiciação, Proporção, Tales e Revisão Integrada.');

  console.log('\n=== TODAS AS MIGRATIONS E RPCS PASSARAM NO POSTGRES REAL (PGLITE) ===');
}

main().catch((err) => {
  console.error('\n[FALHOU PGLITE]:', err);
  process.exit(1);
});
