/// <reference types="vite/client" />
import { describe, expect, it } from 'vitest';
import gitignoreRaw from '../../.gitignore?raw';
import schemaSql from '../../supabase/migrations/0001_schema_and_rls.sql?raw';
import seedPublicSql from '../../supabase/migrations/0002_seed_skeld_catalog.sql?raw';
import authSnapSql from '../../supabase/migrations/0003_auth_and_snapshot_rpc.sql?raw';
import rpcsSql from '../../supabase/migrations/0004_game_rpcs.sql?raw';
import teacherTelaoSql from '../../supabase/migrations/0005_teacher_panel_and_telao.sql?raw';
import stabilitySql from '../../supabase/migrations/0006_stability_hot_path.sql?raw';
import impostorSql from '../../supabase/migrations/0007_impostor_charges_quick_challenges.sql?raw';
import quickModulesSql from '../../supabase/migrations/0008_quick_modules_potenciacao_radiciacao.sql?raw';
import unifiedTopicsSql from '../../supabase/migrations/0009_unified_topics_telao.sql?raw';
import emergencySql from '../../supabase/migrations/0010_emergency_reflex_repairs.sql?raw';
import { SKELD_CORRIDORS } from '../data/skeldMap';
import { SABOTAGES_CATALOG, TASKS_CATALOG } from '../data/tasksCatalog';

function extractPublicTables(sql: string): string[] {
  const matches = sql.matchAll(/create table if not exists public\.([a-z0-9_]+)/g);
  return [...matches].map((m) => m[1]);
}

describe('Auditoria do Schema SQL, RLS e Gabaritos Fora do Repositório Público', () => {
  it('habilita RLS e revoga INSERT/UPDATE/DELETE direto em todas as tabelas public.*', () => {
    const tables = extractPublicTables(schemaSql);
    expect(tables.length).toBeGreaterThanOrEqual(19);

    for (const table of tables) {
      expect(schemaSql).toContain(
        `alter table public.${table} enable row level security;`,
      );
      expect(schemaSql).toMatch(
        new RegExp(`revoke insert, update, delete on[\\s\\S]*public\\.${table}[\\s\\S]*from anon, authenticated;`),
      );
    }
  });

  it('bloqueia SELECT direto nas tabelas de segredos, gabaritos e auditoria', () => {
    const serverOnlyTables = [
      'player_secrets',
      'task_answer_keys',
      'sabotage_answer_keys',
      'player_task_progress',
      'credited_player_tasks',
      'task_attempt_logs',
      'sabotage_audit',
      'idempotency_keys',
      'teacher_allowlist',
    ];

    for (const table of serverOnlyTables) {
      expect(schemaSql).toMatch(
        new RegExp(`revoke select on[\\s\\S]*public\\.${table}[\\s\\S]*from anon, authenticated;`),
      );
    }

    const sabotagesBlock = schemaSql.match(
      /create table if not exists public\.sabotages\s*\(([\s\S]*?)\);/,
    )?.[1];
    expect(sabotagesBlock).toBeTruthy();
    expect(sabotagesBlock).not.toContain('triggered_by_player_id');

    const bodiesBlock = schemaSql.match(
      /create table if not exists public\.bodies\s*\(([\s\S]*?)\);/,
    )?.[1];
    expect(bodiesBlock).toBeTruthy();
    expect(bodiesBlock).not.toContain('killer_id');
  });

  it('configura canais privados em realtime.messages com RLS sem alterar a tabela do sistema', () => {
    expect(schemaSql).not.toMatch(/alter table\s+realtime\.messages\s+enable row level security/i);
    expect(schemaSql).toContain('on realtime.messages');
    expect(schemaSql).toContain("realtime.topic() ~ '^room:");
    expect(schemaSql).toContain("realtime.topic() ~ '^telao:");
    expect(schemaSql).toContain('public.is_room_member');
    expect(schemaSql).toContain('public.is_hub_teacher');

    const pubBlock = schemaSql.match(
      /alter publication supabase_realtime add table([\s\S]*?);/,
    )?.[1];
    expect(pubBlock).toBeTruthy();
    expect(pubBlock).not.toContain('player_secrets');
    expect(pubBlock).not.toContain('task_answer_keys');
    expect(pubBlock).not.toContain('sabotage_audit');
    expect(pubBlock).not.toContain('credited_player_tasks');
  });

  it('mantém 0002_seed_skeld_catalog.sql público SEM gabaritos reais e ignora supabase/seed_private/ no git', () => {
    expect(gitignoreRaw).toContain('supabase/seed_private/');
    expect(gitignoreRaw).toContain('.env');

    for (const [a, b] of SKELD_CORRIDORS) {
      expect(seedPublicSql).toContain(`('${a}', '${b}')`);
      expect(seedPublicSql).toContain(`('${b}', '${a}')`);
    }

    // Garante que NENHUM gabarito real ficou na migração pública 0002
    const leakedKeys = [
      ['idade', 'pe', 'nao', 'proporcional'].join('_'),
      ['sab', 'just', 'correta'].join('_'),
      ['sab', 'opt', 'ritmo'].join('_'),
      ['"correctVerdict"', '"impostor"'].join(': '),
      ['"expectedWaterA"', '6'].join(': '),
      ['"expectedX"', '30'].join(': '),
      ['"expectedX"', '25'].join(': '),
    ];
    for (const key of leakedKeys) {
      expect(seedPublicSql).not.toContain(key);
    }
  });

  it('define RPCs de snapshot, auth docente e validação passo a passo com SECURITY DEFINER e FOR UPDATE', () => {
    expect(authSnapSql).toContain('public.is_authenticated_teacher()');
    expect(authSnapSql).toContain('public.fetch_room_snapshot(p_room_id uuid)');
    expect(authSnapSql).toContain('public.get_teacher_hub_summary()');
    expect(authSnapSql).toContain('public.find_room_public_by_code(p_code text)');

    const requiredRpcs = [
      'create_room',
      'start_match',
      'join_room_by_code',
      'move_sector',
      'validate_task_step',
      'attempt_elimination',
      'trigger_sabotage',
      'resolve_sabotage',
      'call_meeting',
      'send_meeting_chat',
      'cast_vote',
      'finalize_voting',
      'tick_room_phase',
    ];
    for (const fn of requiredRpcs) {
      expect(rpcsSql).toContain(`public.${fn}(`);
      expect(rpcsSql).toContain(`grant execute on function public.${fn}`);
    }
    expect(rpcsSql).toContain('for update');
    expect(rpcsSql).toContain('security definer');
  });

  it('nunca expõe ou referencia chave administrativa secreta nas migrações', () => {
    const combined = [
      schemaSql, seedPublicSql, authSnapSql, rpcsSql, teacherTelaoSql, stabilitySql, impostorSql, quickModulesSql, unifiedTopicsSql, emergencySql,
    ].join('\n').toLowerCase();
    // Migrações públicas nunca carregam linhas do banco de perguntas (gabaritos ficam no seed privado)
    expect(`${impostorSql}\n${quickModulesSql}\n${unifiedTopicsSql}\n${emergencySql}`).not.toMatch(/insert into public\.quick_question_bank/);
    const forbiddenRole = ['service', 'role'].join('_');
    expect(combined).not.toContain(forbiddenRole);
    expect(teacherTelaoSql).toContain('public.teacher_audit_logs');
    expect(teacherTelaoSql).toContain('public.get_telao_public_snapshot');
    expect(teacherTelaoSql).toContain('public.teacher_get_command_snapshot');
    // Catálogo público íntegro: 11 tasks originais + 11 estações rápidas (0008) e 2 sabotagens
    const tasks = Object.values(TASKS_CATALOG);
    expect(tasks.filter((t) => t.kind !== 'quick_station')).toHaveLength(11);
    expect(tasks.filter((t) => t.kind === 'quick_station')).toHaveLength(11);
    expect(Object.keys(SABOTAGES_CATALOG)).toHaveLength(2);
  });
});
