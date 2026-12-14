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
  console.log('[PASSOU] Migrations 0001–0006 + seed falso aplicadas sem erros SQL.');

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
  console.log('[PASSOU] Imunidade inicial, eliminação válida sem killer_id e cooldown.');

  // 11. Sabotagem (acionar + desarmar com seed falso)
  await runAs(db, 'authenticated', impUserId, () =>
    db.query(`select public.move_sector($1, 'cafeteria')`, [roomId]),
  );
  const sabTrig = await runAs(db, 'authenticated', impUserId, async () => {
    const r = await db.query(
      `select public.trigger_sabotage($1, 'sabotage_cafeteria', '{"verdict":"impostor","justificationId":"fake_sab_trigger"}'::jsonb, 'sab-1') as res`,
      [roomId],
    );
    return r.rows[0].res;
  });
  assert.equal(sabTrig.ok, true, 'Impostor deve conseguir armar sabotagem na Cafeteria');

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
  assert.equal(sabResolve.ok, true);
  assert.equal(sabResolve.completed, true);
  console.log('[PASSOU] trigger_sabotage + resolve_sabotage.');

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
  console.log('\n=== TODAS AS MIGRATIONS E RPCS PASSARAM NO POSTGRES REAL (PGLITE) ===');
}

main().catch((err) => {
  console.error('\n[FALHOU PGLITE]:', err);
  process.exit(1);
});
