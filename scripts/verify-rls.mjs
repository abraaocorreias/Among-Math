/**
 * Teste real de RLS e Canais Privados no Supabase (usa SOMENTE URL + chave anon).
 * Executa com uma sessão anônima recém-criada e verifica que TODAS as tentativas
 * de leitura indevida, escrita direta, canal privado alheio e chat de fantasma FALHAM.
 *
 * Uso:
 *   VITE_SUPABASE_URL="https://..." VITE_SUPABASE_ANON_KEY="..." npm run verify:rls
 */
import { createClient } from '@supabase/supabase-js';

const url = process.env.VITE_SUPABASE_URL;
const anonKey = process.env.VITE_SUPABASE_ANON_KEY;

if (!url || !anonKey) {
  console.error(
    'Defina VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY antes de executar.',
  );
  process.exit(1);
}

const supabase = createClient(url, anonKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const results = [];

function record(name, passed, detail) {
  results.push({ name, passed, detail });
  const tag = passed ? '[PASSOU]' : '[FALHOU]';
  console.log(`${tag} ${name} -> ${detail}`);
}

async function expectBlockedSelect(table) {
  const { data, error } = await supabase.from(table).select('*').limit(5);
  if (error) {
    record(`SELECT bloqueado em ${table}`, true, `erro esperado: ${error.code || error.message}`);
  } else if (!data || data.length === 0) {
    record(`SELECT restrito em ${table}`, true, 'retornou 0 linhas (RLS ativo)');
  } else {
    record(`SELECT bloqueado em ${table}`, false, `VAZOU ${data.length} linha(s)!`);
  }
}

async function expectBlockedMutation(table, action, fn) {
  const { error } = await fn();
  if (error) {
    record(`${action} bloqueado em ${table}`, true, `erro esperado: ${error.code || error.message}`);
  } else {
    record(`${action} bloqueado em ${table}`, false, 'mutação foi aceita indevidamente!');
  }
}

async function expectBlockedPrivateChannel(topic) {
  const outcome = await new Promise((resolve) => {
    const ch = supabase.channel(topic, { config: { private: true } });
    const timer = setTimeout(() => {
      supabase.removeChannel(ch);
      resolve({ blocked: true, reason: 'timeout/sem autorização' });
    }, 4000);

    ch.subscribe((status, err) => {
      if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || err) {
        clearTimeout(timer);
        supabase.removeChannel(ch);
        resolve({ blocked: true, reason: err?.message || status });
      } else if (status === 'SUBSCRIBED') {
        clearTimeout(timer);
        supabase.removeChannel(ch);
        resolve({ blocked: false, reason: 'SUBSCRIBED indevidamente!' });
      }
    });
  });

  record(`Canal privado bloqueado (${topic})`, outcome.blocked, outcome.reason);
}

async function main() {
  const { data: authData, error: authErr } = await supabase.auth.signInAnonymously();
  if (authErr || !authData.user) {
    console.error('Falha ao abrir sessão anônima:', authErr?.message);
    process.exit(1);
  }
  console.log(`Sessão anônima autenticada: ${authData.user.id}\n`);

  // 1. Leitura proibida em tabelas de segredos, gabaritos e auditoria
  for (const tbl of [
    'player_secrets',
    'task_answer_keys',
    'sabotage_answer_keys',
    'player_task_progress',
    'credited_player_tasks',
    'task_attempt_logs',
    'sabotage_audit',
    'idempotency_keys',
    'teacher_allowlist',
    'teacher_audit_logs',
  ]) {
    await expectBlockedSelect(tbl);
  }

  // 2. Escrita direta bloqueada (INSERT / UPDATE / DELETE)
  const fakeUuid = '00000000-0000-4000-8000-000000000001';
  await expectBlockedMutation('rooms', 'INSERT', () =>
    supabase.from('rooms').insert({
      hub_id: fakeUuid,
      teacher_id: authData.user.id,
      code: 'SKD-FAKE',
      label: 'Sala Forjada',
    }),
  );
  await expectBlockedMutation('teacher_allowlist', 'INSERT', () =>
    supabase.from('teacher_allowlist').insert({
      email: 'intruso@escola.local',
      user_id: authData.user.id,
    }),
  );
  await expectBlockedMutation('rooms', 'UPDATE', () =>
    supabase.from('rooms').update({ phase: 'ended' }).eq('id', fakeUuid),
  );
  await expectBlockedMutation('rooms', 'DELETE', () =>
    supabase.from('rooms').delete().eq('id', fakeUuid),
  );
  await expectBlockedMutation('match_players', 'INSERT', () =>
    supabase.from('match_players').insert({
      room_id: fakeUuid,
      user_id: authData.user.id,
      name: 'Hacker',
      suit_color_id: 'terracota',
    }),
  );
  await expectBlockedMutation('bodies', 'INSERT', () =>
    supabase.from('bodies').insert({
      room_id: fakeUuid,
      victim_id: fakeUuid,
      victim_name: 'Fake',
      victim_suit_color_id: 'terracota',
      sector_id: 'cafeteria',
    }),
  );
  await expectBlockedMutation('sabotages', 'UPDATE', () =>
    supabase.from('sabotages').update({ resolved: true }).eq('id', fakeUuid),
  );
  await expectBlockedMutation('meeting_votes', 'INSERT', () =>
    supabase.from('meeting_votes').insert({
      meeting_id: fakeUuid,
      room_id: fakeUuid,
      voter_id: fakeUuid,
      is_skip: true,
    }),
  );
  await expectBlockedMutation('meeting_messages', 'INSERT', () =>
    supabase.from('meeting_messages').insert({
      room_id: fakeUuid,
      sender_id: fakeUuid,
      sender_name: 'Fake',
      suit_color_id: 'terracota',
      channel: 'ghost',
      body: 'Teste',
    }),
  );

  // 3. Chat de fantasmas bloqueado para sessão anônima viva / não-fantasma
  const { data: ghostMsgs, error: ghostErr } = await supabase
    .from('meeting_messages')
    .select('*')
    .eq('channel', 'ghost')
    .limit(5);
  record(
    'Chat de fantasmas bloqueado para jogador vivo',
    Boolean(ghostErr) || !ghostMsgs || ghostMsgs.length === 0,
    ghostErr ? `erro esperado: ${ghostErr.message}` : 'retornou 0 linhas',
  );

  // 4. Assinatura de canais privados alheios bloqueada
  await expectBlockedPrivateChannel(`room:${fakeUuid}`);
  await expectBlockedPrivateChannel(`telao:${fakeUuid}`);

  await supabase.auth.signOut();

  const failed = results.filter((r) => !r.passed);
  console.log(`\nResumo: ${results.length - failed.length}/${results.length} verificações bloqueadas corretamente.`);
  if (failed.length > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
