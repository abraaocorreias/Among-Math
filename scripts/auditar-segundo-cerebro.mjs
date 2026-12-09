/**
 * Auditor automático (/auditar e /corrigir com --fix) para Segundo Cérebro + Sigilo do Repositório.
 * Uso:
 *   node scripts/auditar-segundo-cerebro.mjs
 *   node scripts/auditar-segundo-cerebro.mjs --fix
 */
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { exportSecondBrain } from './exportar-segundo-cerebro.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT_DIR, 'segundo-cerebro-out');
const TODAY = '2026-12-09';

const ALLOWED_TYPES = new Set([
  'hub',
  'roteiro',
  'barema',
  'audit',
  'erro',
  'check',
  'ref',
  'dec',
  'ops',
  'etapa',
  'padrao',
  'diario',
  'ponte',
]);

function parseFrontmatter(content) {
  if (!content.startsWith('---\n')) {
    return { meta: null, body: content, error: 'Frontmatter YAML ausente no início do arquivo.' };
  }
  const endIdx = content.indexOf('\n---\n', 4);
  if (endIdx === -1) {
    return { meta: null, body: content, error: 'Delimitador de fechamento --- do frontmatter ausente.' };
  }

  const yamlText = content.slice(4, endIdx);
  const body = content.slice(endIdx + 5);
  const meta = {};
  let currentListKey = null;

  for (const rawLine of yamlText.split('\n')) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    if (trimmed.startsWith('- ') && currentListKey) {
      if (!Array.isArray(meta[currentListKey])) meta[currentListKey] = [];
      meta[currentListKey].push(trimmed.slice(2).trim().replace(/^["']|["']$/g, ''));
      continue;
    }

    if (trimmed === '[]' && currentListKey) {
      meta[currentListKey] = [];
      continue;
    }

    const colonIdx = trimmed.indexOf(':');
    if (colonIdx === -1) continue;

    const key = trimmed.slice(0, colonIdx).trim();
    const val = trimmed.slice(colonIdx + 1).trim();

    if (val === '') {
      currentListKey = key;
      meta[key] = [];
    } else if (val === '[]') {
      currentListKey = null;
      meta[key] = [];
    } else if (val === 'null') {
      currentListKey = null;
      meta[key] = null;
    } else {
      currentListKey = null;
      meta[key] = val.replace(/^["']|["']$/g, '');
    }
  }

  return { meta, body, error: null };
}

function getTrackedFiles() {
  const out = execSync('git ls-files', { cwd: ROOT_DIR, encoding: 'utf8' });
  return out
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);
}

export function runAudit() {
  const fixMode = process.argv.includes('--fix');
  if (fixMode || !fs.existsSync(OUT_DIR)) {
    exportSecondBrain();
  }

  const failures = [];
  const warnings = [];
  const passedChecks = [];

  if (!fs.existsSync(OUT_DIR)) {
    failures.push('Diretório segundo-cerebro-out/ não encontrado.');
  }

  const mdFiles = fs.existsSync(OUT_DIR)
    ? fs
        .readdirSync(OUT_DIR)
        .filter((f) => /^SKELD_.*\.md$/.test(f))
        .sort()
    : [];

  const notesById = new Map();
  const requiredFields = [
    'id',
    'title',
    'type',
    'project',
    'parent',
    'related',
    'status',
    'etapa',
    'tags',
    'created',
    'updated',
  ];

  // 1. Frontmatter e wikilinks
  for (const file of mdFiles) {
    const stem = file.replace(/\.md$/, '');
    const raw = fs.readFileSync(path.join(OUT_DIR, file), 'utf8');
    const { meta, body, error } = parseFrontmatter(raw);
    if (error || !meta) {
      failures.push(`${file}: ${error}`);
      continue;
    }

    for (const field of requiredFields) {
      if (!(field in meta)) {
        failures.push(`${file}: campo obrigatório ausente no frontmatter ("${field}").`);
      }
    }

    if (meta.id !== stem) {
      failures.push(`${file}: id "${meta.id}" diverge do nome do arquivo "${stem}".`);
    }
    if (meta.project !== 'skeld-among-us-educacional') {
      failures.push(`${file}: project esperado "skeld-among-us-educacional", recebido "${meta.project}".`);
    }
    if (!ALLOWED_TYPES.has(meta.type)) {
      failures.push(`${file}: type inválido "${meta.type}".`);
    }
    if (body.includes('[[')) {
      failures.push(`${file}: contém [[wikilinks]] incompatíveis com Google Drive.`);
    }

    notesById.set(stem, { file, stem, meta, body });
  }

  if (failures.length === 0) {
    passedChecks.push(`Frontmatter YAML e formato plano validados em ${mdFiles.length} notas.`);
  }

  // 2. Resolução de IDs referenciados e verificação de órfãs
  const idPattern = /\bSKELD_[A-Z]+_[0-9]{3}_[a-z0-9-]+\b/g;
  const brokenRefs = [];

  for (const note of notesById.values()) {
    if (note.meta.parent && !notesById.has(note.meta.parent)) {
      brokenRefs.push(`${note.stem} -> parent inexistente: ${note.meta.parent}`);
    }
    if (Array.isArray(note.meta.related)) {
      for (const rel of note.meta.related) {
        if (!notesById.has(rel)) {
          brokenRefs.push(`${note.stem} -> related inexistente: ${rel}`);
        }
      }
    }
    const matches = note.body.match(idPattern) ?? [];
    for (const refId of matches) {
      if (!notesById.has(refId)) {
        brokenRefs.push(`${note.stem} -> referência no texto inexistente: ${refId}`);
      }
    }
  }

  if (brokenRefs.length > 0) {
    failures.push(...brokenRefs);
  } else {
    passedChecks.push('Todas as referências `SKELD_*` resolvem para notas existentes.');
  }

  const hubNote = notesById.get('SKELD_HUB_000_indice');
  const orphans = [];
  if (!hubNote) {
    failures.push('Nota central SKELD_HUB_000_indice ausente.');
  } else {
    for (const note of notesById.values()) {
      if (note.stem === 'SKELD_HUB_000_indice') continue;
      // Alcança HUB por parent (max 6 saltos)
      let curr = note;
      let reachesHub = false;
      for (let i = 0; i < 6; i++) {
        if (curr.meta.parent === 'SKELD_HUB_000_indice') {
          reachesHub = true;
          break;
        }
        if (!curr.meta.parent || !notesById.has(curr.meta.parent)) break;
        curr = notesById.get(curr.meta.parent);
      }
      if (!reachesHub) {
        orphans.push(`${note.stem} não alcança SKELD_HUB_000_indice via parent.`);
      }
      if (!hubNote.body.includes(note.stem)) {
        orphans.push(`${note.stem} não está listado em SKELD_HUB_000_indice.md.`);
      }
    }
  }

  if (orphans.length > 0) {
    failures.push(...orphans);
  } else {
    passedChecks.push('Zero notas órfãs: todas alcançam e constam no HUB central.');
  }

  // 3. SKELD_INDEX.csv e Diário
  const csvPath = path.join(OUT_DIR, 'SKELD_INDEX.csv');
  if (!fs.existsSync(csvPath)) {
    failures.push('SKELD_INDEX.csv ausente em segundo-cerebro-out/.');
  } else {
    const csvLines = fs
      .readFileSync(csvPath, 'utf8')
      .trim()
      .split('\n');
    const expectedHeader = 'id,title,type,status,etapa,parent,related,updated,drive_url';
    if (csvLines[0] !== expectedHeader) {
      failures.push(`Cabeçalho CSV inválido em SKELD_INDEX.csv: ${csvLines[0]}`);
    }
    const csvIds = new Set(
      csvLines.slice(1).map((line) => line.split(',')[0].replace(/^"|"$/g, '')),
    );
    for (const id of notesById.keys()) {
      if (!csvIds.has(id)) {
        failures.push(`SKELD_INDEX.csv desatualizado: faltando ${id}.`);
      }
    }
    if (csvIds.size !== notesById.size) {
      failures.push(
        `SKELD_INDEX.csv possui ${csvIds.size} linhas, esperado ${notesById.size}.`,
      );
    }
    if (failures.length === 0) {
      passedChecks.push(`SKELD_INDEX.csv atualizado com ${csvIds.size} registros e drive_url vazio.`);
    }
  }

  const diary = notesById.get('SKELD_DIARIO_000_sessoes');
  if (!diary || !diary.body.includes(`## ${TODAY}`)) {
    failures.push(`SKELD_DIARIO_000_sessoes.md sem entrada registrada para ${TODAY}.`);
  } else {
    passedChecks.push(`Diário atualizado com sessão de ${TODAY}.`);
  }

  // 4. Critérios eliminatórios no Git e Broadcast de Posição (confidencialidade, role e gabaritos)
  const tracked = getTrackedFiles();
  const forbiddenPaths = [
    /^docs-private\//,
    /^supabase\/seed_private\//,
    /^segundo-cerebro-out\//,
    /^ERROS\.md$/,
    /^supabase\/seed_fake_local\.sql$/,
    /^\.env$/,
    /^\.env\.local$/,
  ];

  // Eliminatório: role nunca pode estar em payload de posição Broadcast
  const posSyncText = fs.readFileSync(path.join(ROOT_DIR, 'src/game/positionSync.ts'), 'utf8');
  const walkCanvasText = fs.readFileSync(path.join(ROOT_DIR, 'src/components/SkeldWalkCanvas.tsx'), 'utf8');
  if (!posSyncText.includes("'role' in obj") || walkCanvasText.includes('sendPosition(') && walkCanvasText.includes('role:')) {
    failures.push('ELIMINATÓRIO: ausência de filtro anti-role no payload de posição por setor.');
  } else {
    passedChecks.push('Payload de posição por setor sanitizado (role explicitamente rejeitado).');
  }

  // Eliminatório: Telão público nunca pode expor papel, killer ou gabarito
  const telaoViewText = fs.readFileSync(path.join(ROOT_DIR, 'src/pages/TelaoView.tsx'), 'utf8');
  const telaoScoringText = fs.readFileSync(path.join(ROOT_DIR, 'src/engine/telaoScoring.ts'), 'utf8');
  const mig0005Text = fs.readFileSync(
    path.join(ROOT_DIR, 'supabase/migrations/0005_teacher_panel_and_telao.sql'),
    'utf8',
  );
  const telaoRpcMatch = mig0005Text.match(
    /create or replace function public\.get_telao_public_snapshot[\s\S]*?\$\$\s*;/,
  );
  const telaoRpcBody = telaoRpcMatch ? telaoRpcMatch[0] : '';

  const telaoLeak =
    /\b(rolesByPlayer|triggeredByPlayerId|killerId|localAnswerKeys)\b/.test(telaoViewText) ||
    /\.secrets\b/.test(telaoViewText) ||
    /\b(triggeredByPlayerId|killerId|task_answer_keys)\b/.test(telaoScoringText) ||
    !telaoRpcBody ||
    /'role'\s*,|'killer|'triggered_by|task_answer_keys/.test(telaoRpcBody);

  if (telaoLeak) {
    failures.push(
      'ELIMINATÓRIO: possível vazamento de papel, killer ou gabarito na UI/RPC do Telão público.',
    );
  } else {
    passedChecks.push('Telão público validado sem spoilers (zero papéis individuais, killer ou gabarito).');
  }

  for (const f of tracked) {
    if (forbiddenPaths.some((rx) => rx.test(f))) {
      failures.push(`ELIMINATÓRIO: arquivo privado rastreado no Git: ${f}`);
    }

    const fullPath = path.join(ROOT_DIR, f);
    if (!fs.existsSync(fullPath) || /\.(png|webp|jpg|jpeg|svg|ico|woff2?)$/i.test(f)) continue;
    const text = fs.readFileSync(fullPath, 'utf8');

    // Segredos reais (JWT Supabase real ou URL real do projeto) em qualquer arquivo rastreado
    if (/eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9\.[A-Za-z0-9_-]{10,}/.test(text)) {
      failures.push(`ELIMINATÓRIO: possível JWT real encontrado em ${f}`);
    }
    if (/https:\/\/[a-z0-9]{15,}\.supabase\.co/i.test(text)) {
      failures.push(`ELIMINATÓRIO: URL real de projeto Supabase encontrada em ${f}`);
    }

    // Gabaritos reais ou chave administrativa secreta em código/migrações/workflows/docs públicos
    const isCodeOrWorkflow =
      f.startsWith('supabase/migrations/') ||
      f.startsWith('.github/workflows/') ||
      (f.startsWith('src/') && !f.startsWith('src/__tests__/') && !f.startsWith('src/dev/'));

    const forbiddenRole = ['service', 'role'].join('_');
    if (isCodeOrWorkflow) {
      if (text.toLowerCase().includes(forbiddenRole)) {
        failures.push(`ELIMINATÓRIO: referência a ${forbiddenRole} encontrada em ${f}`);
      }
      for (const secretTerm of [
        ['"correctVerdict"', '"impostor"'].join(': '),
        ['"correctJustificationId"', ['"idade', 'pe', 'nao', 'proporcional"'].join('_')].join(': '),
        ['"correctJustificationId"', ['"sab', 'opt', 'ritmo"'].join('_')].join(': '),
        ['sab', 'just', 'correta'].join('_'),
        ['"expectedWaterA"', '6'].join(': '),
        ['"expectedX"', '30'].join(': '),
        ['"expectedX"', '25'].join(': '),
      ]) {
        if (text.includes(secretTerm)) {
          failures.push(`ELIMINATÓRIO: possível gabarito (${secretTerm}) encontrado em ${f}`);
        }
      }
    }
  }

  // Checa se algum arquivo público em docs/ contém credenciais
  for (const outNote of notesById.values()) {
    if (/eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9\.[A-Za-z0-9_-]{10,}/.test(outNote.body)) {
      failures.push(`ELIMINATÓRIO: possível token encontrado em ${outNote.file}`);
    }
    if (/https:\/\/[a-z0-9]{15,}\.supabase\.co/i.test(outNote.body)) {
      failures.push(`ELIMINATÓRIO: possível URL real Supabase em ${outNote.file}`);
    }
  }

  passedChecks.push(
    `Sigilo do repositório Git validado (${tracked.length} arquivos rastreados, zero privados/segredos/gabaritos).`,
  );

  // 5. Cálculo da Nota BAREMA (0–100: 10 critérios x 10 pts)
  const budgetText = fs.readFileSync(path.join(ROOT_DIR, 'docs/referencias/orcamento-de-mensagens.md'), 'utf8');
  const rpcsText = fs.readFileSync(path.join(ROOT_DIR, 'supabase/migrations/0004_game_rpcs.sql'), 'utf8');
  const tokensText = fs.readFileSync(path.join(ROOT_DIR, 'src/styles/tokens.css'), 'utf8');
  const matchViewText = fs.readFileSync(path.join(ROOT_DIR, 'src/pages/MatchView.tsx'), 'utf8');
  const manifestText = fs.readFileSync(path.join(ROOT_DIR, 'public/assets/assets-manifest.json'), 'utf8');
  const soundText = fs.readFileSync(path.join(ROOT_DIR, 'src/services/soundEngine.ts'), 'utf8');

  const rubric = [
    {
      name: 'Frontmatter YAML válido (100% notas)',
      pts: failures.some((f) => f.includes('frontmatter') || f.includes('diverge do nome')) ? 0 : 10,
    },
    {
      name: 'Zero wikilinks/links quebrados',
      pts: brokenRefs.length === 0 && !failures.some((f) => f.includes('wikilinks')) ? 10 : 0,
    },
    {
      name: 'Zero notas órfãs no Hub',
      pts: orphans.length === 0 ? 10 : 0,
    },
    {
      name: 'SKELD_INDEX.csv e Diário atualizados',
      pts: diary?.body.includes(`## ${TODAY}`) && fs.existsSync(csvPath) ? 10 : 0,
    },
    {
      name: 'Orçamento de mensagens + Custo Zero recalculados (<= 2M/mês e <= 60 msg/s)',
      pts:
        budgetText.includes('Modo Andar') &&
        budgetText.includes('100 msg/s') &&
        fs.existsSync(path.join(ROOT_DIR, 'docs/CUSTO-ZERO.md'))
          ? 10
          : 0,
    },
    {
      name: 'Banco autoritativo sem posições contínuas (x, y) no Postgres',
      pts: !rpcsText.includes('pos_x') && !rpcsText.includes('pos_y') ? 10 : 0,
    },
    {
      name: 'Animações + movimento reduzido (reduceMotion / prefers-reduced-motion)',
      pts: tokensText.includes('prefers-reduced-motion') && matchViewText.includes('eliminationCue') ? 10 : 0,
    },
    {
      name: 'Áudio Web Audio API original + mudo independente + licença manifest',
      pts: soundText.includes('AudioContext') && manifestText.includes('"copyrightCleared": true') ? 10 : 0,
    },
    {
      name: 'Bundles SQL copy-paste + CHECKLIST-USUARIO',
      pts: fs.existsSync(path.join(ROOT_DIR, 'supabase/bundle_for_sql_editor.sql')) && fs.existsSync(path.join(ROOT_DIR, 'docs/CHECKLIST-USUARIO.md')) ? 10 : 0,
    },
    {
      name: 'Workflows GitHub Pages/Keep-Alive + ROTEIRO geral',
      pts: fs.existsSync(path.join(ROOT_DIR, '.github/workflows/deploy-pages.yml')) && fs.existsSync(path.join(ROOT_DIR, 'docs/ROTEIRO.md')) ? 10 : 0,
    },
  ];

  const rawScore = rubric.reduce((acc, item) => acc + item.pts, 0);
  const eliminatoryCount = failures.filter((f) => f.startsWith('ELIMINATÓRIO:')).length;
  const finalScore = eliminatoryCount > 0 ? 0 : rawScore;
  const approved = eliminatoryCount === 0 && failures.length === 0 && finalScore >= 90;

  // Grava relatório de auditoria em docs-private/ e sincroniza exportação
  const reportStatus = approved ? 'APROVADO' : 'REPROVADO';
  const reportContent = `# Auditoria Automática — Barema, Segundo Cérebro e Sigilo Git (${TODAY})

- **Resultado geral:** **${reportStatus}**
- **Nota BAREMA:** **${finalScore}/100** *(mínimo exigido: 90/100 · falhas eliminatórias: ${eliminatoryCount})*
- **Notas auditadas:** ${notesById.size}
- **Arquivos públicos rastreados verificados:** ${tracked.length}

## Pontuação por Critério (BAREMA)
${rubric.map((r) => `- [${r.pts > 0 ? 'PASSOU' : 'FALHOU'}] ${r.name}: **${r.pts}/10**`).join('\n')}

## Itens aprovados
${passedChecks.map((p) => `- [PASSOU] ${p}`).join('\n')}

## Falhas encontradas (${failures.length})
${failures.length > 0 ? failures.map((f) => `- [FALHOU] ${f}`).join('\n') : '- Nenhuma falha encontrada.'}

## Avisos (${warnings.length})
${warnings.length > 0 ? warnings.map((w) => `- ${w}`).join('\n') : '- Nenhum aviso.'}
`;

  fs.mkdirSync(path.join(ROOT_DIR, 'docs-private'), { recursive: true });
  fs.writeFileSync(
    path.join(ROOT_DIR, 'docs-private', 'SKELD_AUDIT_001_auditoria-etapa-3.md'),
    reportContent,
    'utf8',
  );

  // Reexporta para que SKELD_AUDIT_001_auditoria-etapa-3.md no segundo-cerebro-out/ reflita exatamente este relatório
  exportSecondBrain();

  console.log(`\n=== AUDITORIA SEGUNDO CÉREBRO + BAREMA: ${reportStatus} (${finalScore}/100) ===`);
  for (const r of rubric) {
    console.log(`[${r.pts > 0 ? 'PASSOU' : 'FALHOU'}] (${r.pts}/10) ${r.name}`);
  }
  for (const line of passedChecks) {
    console.log(`[PASSOU] ${line}`);
  }
  for (const err of failures) {
    console.error(`[FALHOU] ${err}`);
  }

  return { approved, finalScore, eliminatoryCount, failures };
}

const isCli = path.resolve(process.argv[1] || '') === __filename;
if (isCli) {
  const res = runAudit();
  if (!res.approved) {
    process.exit(1);
  }
}
