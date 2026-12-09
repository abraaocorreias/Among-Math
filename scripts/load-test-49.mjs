/**
 * Simulação de carga escolar: 4 salas × 12 alunos + 1 Telão (49 conexões simultâneas).
 * Uso (após aplicar migrações e criar 4 salas no painel):
 *   VITE_SUPABASE_URL="https://..." VITE_SUPABASE_ANON_KEY="..." \
 *   TEACHER_EMAIL="..." TEACHER_PASSWORD="..." \
 *   ROOM_CODES="SKD-AAAA,SKD-BBBB,SKD-CCCC,SKD-DDDD" \
 *   npm run test:load
 */
import { createClient } from '@supabase/supabase-js';

const url = process.env.VITE_SUPABASE_URL;
const anonKey = process.env.VITE_SUPABASE_ANON_KEY;
const teacherEmail = process.env.TEACHER_EMAIL;
const teacherPassword = process.env.TEACHER_PASSWORD;
const roomCodes = (process.env.ROOM_CODES || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

if (!url || !anonKey || !teacherEmail || !teacherPassword || roomCodes.length === 0) {
  console.error(
    'Informe VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY, TEACHER_EMAIL, TEACHER_PASSWORD e ROOM_CODES.',
  );
  process.exit(1);
}

const stats = {
  connected: 0,
  broadcastsSent: 0,
  broadcastsReceived: 0,
  reconnects: 0,
  errors: 0,
};

function makeClient() {
  return createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    realtime: { params: { eventsPerSecond: 10 } },
  });
}

async function main() {
  const teacherClient = makeClient();
  const { error: tErr } = await teacherClient.auth.signInWithPassword({
    email: teacherEmail,
    password: teacherPassword,
  });
  if (tErr) throw new Error(`Login docente falhou: ${tErr.message}`);

  const { data: hubSummary } = await teacherClient.rpc('get_teacher_hub_summary');
  const telaoChannel = teacherClient
    .channel(`telao:${hubSummary.hubId}`, { config: { private: true } })
    .subscribe((status) => {
      if (status === 'SUBSCRIBED') stats.connected += 1;
    });

  const bots = [];
  for (const code of roomCodes.slice(0, 4)) {
    for (let i = 1; i <= 12; i++) {
      const bot = makeClient();
      const { data: anonData, error: aErr } = await bot.auth.signInAnonymously();
      if (aErr || !anonData.user) {
        stats.errors += 1;
        console.error(`Bot ${code}#${i} auth erro:`, aErr?.message);
        continue;
      }
      const { data: joinRes } = await bot.rpc('join_room_by_code', {
        p_code: code,
        p_name: `Bot_${code.slice(-2)}_${i}`,
        p_suit_color_id: 'terracota',
      });
      if (!joinRes?.ok) {
        stats.errors += 1;
        console.error(`Bot ${code}#${i} join erro:`, joinRes?.error);
        continue;
      }

      const ch = bot
        .channel(`room:${joinRes.roomId}`, {
          config: { private: true, broadcast: { self: false } },
        })
        .on('broadcast', { event: 'move_sector' }, () => {
          stats.broadcastsReceived += 1;
        })
        .subscribe((status) => {
          if (status === 'SUBSCRIBED') stats.connected += 1;
        });

      bots.push({ bot, ch, roomId: joinRes.roomId, playerId: joinRes.playerId });
    }
  }

  console.log(`Conectados (${stats.connected}/49 alvo). Simulando tráfego por 15s...`);
  const startMs = Date.now();
  const sectors = ['cafeteria', 'armazem', 'motores', 'medbay'];

  // 5 ondas de movimentos discretos + 10% de reconexão simulada
  for (let round = 0; round < 5; round++) {
    await Promise.all(
      bots.map(async (b, idx) => {
        if (round === 2 && idx % 10 === 0) {
          await b.bot.removeChannel(b.ch);
          stats.reconnects += 1;
          b.ch = b.bot
            .channel(`room:${b.roomId}`, {
              config: { private: true, broadcast: { self: false } },
            })
            .subscribe();
          return;
        }
        await b.ch.send({
          type: 'broadcast',
          event: 'move_sector',
          payload: {
            playerId: b.playerId,
            sectorId: sectors[(idx + round) % sectors.length],
          },
        });
        stats.broadcastsSent += 1;
      }),
    );
    await new Promise((r) => setTimeout(r, 2500));
  }

  const elapsedSec = Math.max(1, (Date.now() - startMs) / 1000);
  const deliveriesPerSec = (stats.broadcastsSent + stats.broadcastsReceived) / elapsedSec;

  console.log('=== Resultado do Teste de Carga (49 conexões) ===');
  console.log({
    ...stats,
    elapsedSec: Number(elapsedSec.toFixed(1)),
    deliveriesPerSec: Number(deliveriesPerSec.toFixed(1)),
    within100MsgPerSecCap: deliveriesPerSec < 100,
  });

  for (const b of bots) {
    await b.bot.removeChannel(b.ch);
    await b.bot.auth.signOut();
  }
  await teacherClient.removeChannel(telaoChannel);
  await teacherClient.auth.signOut();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
