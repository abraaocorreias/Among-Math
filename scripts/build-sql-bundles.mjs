/**
 * Gera os dois bundles prontos para copiar e colar no SQL Editor do Supabase:
 * 1. supabase/bundle_for_sql_editor.sql (público: 0001..0010 concatenadas + queries de verificação)
 * 2. supabase/seed_private/bundle_private.sql (gitignored: gabaritos reais idempotentes + contagem)
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

function read(relPath) {
  return fs.readFileSync(path.join(ROOT_DIR, relPath), 'utf8').trim();
}

export function buildSqlBundles() {
  const m1 = read('supabase/migrations/0001_schema_and_rls.sql');
  const m2 = read('supabase/migrations/0002_seed_skeld_catalog.sql');
  const m3 = read('supabase/migrations/0003_auth_and_snapshot_rpc.sql');
  const m4 = read('supabase/migrations/0004_game_rpcs.sql');
  const m5 = read('supabase/migrations/0005_teacher_panel_and_telao.sql');
  const m6 = read('supabase/migrations/0006_stability_hot_path.sql');
  const m7 = read('supabase/migrations/0007_impostor_charges_quick_challenges.sql');
  const m8 = read('supabase/migrations/0008_quick_modules_potenciacao_radiciacao.sql');
  const m9 = read('supabase/migrations/0009_unified_topics_telao.sql');
  const m10 = read('supabase/migrations/0010_emergency_reflex_repairs.sql');

  const publicBundle = `-- ============================================================================
-- BUNDLE ÚNICO PARA O SQL EDITOR DO SUPABASE (PÚBLICO / SEM GABARITOS)
-- Projeto: Operação Nave Skeld (Among Us Educacional)
-- Execute este arquivo ANTES de colar supabase/seed_private/bundle_private.sql.
-- ============================================================================

-- >>> SEÇÃO 1/10: 0001_schema_and_rls.sql <<<
${m1}

-- >>> SEÇÃO 2/10: 0002_seed_skeld_catalog.sql <<<
${m2}

-- >>> SEÇÃO 3/10: 0003_auth_and_snapshot_rpc.sql <<<
${m3}

-- >>> SEÇÃO 4/10: 0004_game_rpcs.sql <<<
${m4}

-- >>> SEÇÃO 5/10: 0005_teacher_panel_and_telao.sql <<<
${m5}

-- >>> SEÇÃO 6/10: 0006_stability_hot_path.sql <<<
${m6}

-- >>> SEÇÃO 7/10: 0007_impostor_charges_quick_challenges.sql <<<
${m7}

-- >>> SEÇÃO 8/10: 0008_quick_modules_potenciacao_radiciacao.sql <<<
${m8}

-- >>> SEÇÃO 9/10: 0009_unified_topics_telao.sql <<<
${m9}

-- >>> SEÇÃO 10/10: 0010_emergency_reflex_repairs.sql <<<
${m10}

-- ============================================================================
-- VERIFICAÇÃO FINAL AUTOMÁTICA (confira os resultados na aba Results)
-- ============================================================================
select
  tablename,
  rowsecurity as rls_habilitado
from pg_tables
where schemaname = 'public'
order by tablename;

select
  count(*)::int as total_tabelas_publicas,
  count(*) filter (where rowsecurity)::int as tabelas_com_rls
from pg_tables
where schemaname = 'public';

select
  routine_name as funcao_rpc
from information_schema.routines
where routine_schema = 'public'
  and routine_type = 'FUNCTION'
order by routine_name;

select
  count(*)::int as total_arestas_skeld
from public.sector_edges;

select id, updated_at from public.healthcheck where id = 1;
`;

  fs.writeFileSync(
    path.join(ROOT_DIR, 'supabase/bundle_for_sql_editor.sql'),
    publicBundle,
    'utf8',
  );

  const privateSeedPath = path.join(ROOT_DIR, 'supabase/seed_private/0002_private_answer_keys.sql');
  const allowlistSeedPath = path.join(ROOT_DIR, 'supabase/seed_private/0003_private_teacher_allowlist.sql');
  let privateGenerated = false;
  if (fs.existsSync(privateSeedPath)) {
    const privRaw = fs.readFileSync(privateSeedPath, 'utf8').trim();
    const allowlistRaw = fs.existsSync(allowlistSeedPath)
      ? fs.readFileSync(allowlistSeedPath, 'utf8').trim()
      : `-- Substitua pelo SEU e-mail real de professor:\ninsert into public.teacher_allowlist (email)\nvalues (lower(trim('SEU_EMAIL_DE_PROFESSOR@ESCOLA.COM')))\non conflict (email) do nothing;`;
    // Banco privado de desafios rápidos (gerado e VALIDADO pelo gerador gitignored)
    const quickGenPath = path.join(ROOT_DIR, 'supabase/seed_private/gerar_banco_perguntas.mjs');
    let quickRaw = '-- (gerador do banco de desafios ausente: supabase/seed_private/gerar_banco_perguntas.mjs)';
    if (fs.existsSync(quickGenPath)) {
      quickRaw = execFileSync(process.execPath, [quickGenPath, '--sql'], { encoding: 'utf8' }).trim();
      fs.writeFileSync(
        path.join(ROOT_DIR, 'supabase/seed_private/0004_private_quick_questions.sql'),
        `${quickRaw}\n`,
        'utf8',
      );
    }
    const privateBundle = `-- ============================================================================
-- BUNDLE PRIVADO (GITIGNORED): GABARITOS REAIS + ALLOWLIST DO PROFESSOR
-- NUNCA versionar este arquivo no GitHub público.
-- Cole no SQL Editor do Supabase APÓS executar supabase/bundle_for_sql_editor.sql.
-- IMPORTANTE: antes de clicar em Run, troque 'SEU_EMAIL_DE_PROFESSOR@ESCOLA.COM'
-- pelo seu e-mail real de professor cadastrado em Authentication -> Users.
-- ============================================================================

${privRaw}

-- Banco privado de desafios rápidos (Potenciação, Radiciação, Proporção e Tales relâmpago):
${quickRaw}

-- Allowlist privada do professor:
${allowlistRaw}

-- Verificação dos gabaritos e professor autorizados:
select count(*)::int as total_tasks_com_gabarito from public.task_answer_keys;
select count(*)::int as total_sabotagens_com_gabarito from public.sabotage_answer_keys;
select family, count(*)::int as perguntas from public.quick_question_bank group by family order by family;
select count(*)::int as total_professores_allowlist from public.teacher_allowlist;
`;
    fs.writeFileSync(
      path.join(ROOT_DIR, 'supabase/seed_private/bundle_private.sql'),
      privateBundle,
      'utf8',
    );
    privateGenerated = true;
  }

  return { publicGenerated: true, privateGenerated };
}

const isCli = path.resolve(process.argv[1] || '') === __filename;
if (isCli) {
  const res = buildSqlBundles();
  console.log('Bundles SQL gerados:', res);
}
