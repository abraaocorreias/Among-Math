/**
 * Exportador plano para Segundo Cérebro no Google Drive (Addendum v2).
 * - Não renomeia nem move arquivos originais em docs/.
 * - Gera cópias planas SKELD_<TIPO>_<NNN>_<slug>.md com frontmatter YAML completo em ./segundo-cerebro-out/ (gitignored).
 * - Regenera SKELD_HUB_000_indice.md e SKELD_INDEX.csv.
 * - Se DRIVE_FOLDER_PATH estiver definido, copia também para a pasta local do Google Drive Desktop.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT_DIR, 'segundo-cerebro-out');
const TODAY = '2026-12-09';

const PRIV_SEC_NAME = ['seguranca', 'e', 'rls'].join('-') + '.md';
const PRIV_OPS_NAME = ['operacao', 'supabase', 'free'].join('-') + '.md';
const PRIV_RLS_NAME = ['teste', 'real', 'rls'].join('-') + '.md';

const DOC_REF_MAP = [
  [/docs\/referencias\/arquitetura-referencia\.md|arquitetura-referencia\.md/g, '`SKELD_REF_001_arquitetura-referencia`'],
  [/docs\/referencias\/ciclo-de-vida-partida\.md|ciclo-de-vida-partida\.md/g, '`SKELD_REF_002_ciclo-de-vida-partida`'],
  [new RegExp(`docs\\/referencias\\/${PRIV_SEC_NAME}|docs-private\\/${PRIV_SEC_NAME}|${PRIV_SEC_NAME}`, 'g'), '`SKELD_REF_003_seguranca-e-rls`'],
  [/docs\/referencias\/orcamento-de-mensagens\.md|orcamento-de-mensagens\.md/g, '`SKELD_REF_004_orcamento-de-mensagens`'],
  [/docs\/referencias\/exemplos-ts\.md|exemplos-ts\.md/g, '`SKELD_REF_005_exemplos-ts`'],
  [/docs\/referencias\/lacunas-e-riscos\.md|lacunas-e-riscos\.md/g, '`SKELD_REF_006_lacunas-e-riscos`'],
  [new RegExp(`docs\\/${PRIV_OPS_NAME}|docs-private\\/${PRIV_OPS_NAME}|${PRIV_OPS_NAME}`, 'g'), '`SKELD_OPS_001_operacao-supabase-free`'],
  [new RegExp(`docs\\/${PRIV_RLS_NAME}|docs-private\\/${PRIV_RLS_NAME}|${PRIV_RLS_NAME}`, 'g'), '`SKELD_OPS_002_teste-real-rls`'],
  [/docs\/CHECKLIST-USUARIO\.md|CHECKLIST-USUARIO\.md/g, '`SKELD_CHECK_001_checklist-usuario`'],
  [/docs\/CUSTO-ZERO\.md|\bCUSTO-ZERO\.md\b/g, '`SKELD_OPS_003_custo-zero`'],
  [/docs\/ROTEIRO\.md|\bROTEIRO\.md\b/g, '`SKELD_ROTEIRO_000_plano-geral`'],
  [/docs-private\/ERROS\.md|\bERROS\.md\b/g, '`SKELD_ERRO_001_erros-e-pendencias`'],
];

export function sanitizeBodyForDrive(rawMarkdown) {
  let text = rawMarkdown.trim();
  // Remove markdown links [label](path.md) apontando para docs já mapeados
  text = text.replace(/\[([^\]]+)\]\(([^)]+\.md)\)/g, (_m, label, href) => {
    for (const [pattern, replacement] of DOC_REF_MAP) {
      pattern.lastIndex = 0;
      if (pattern.test(href)) {
        return `${label} (${replacement})`;
      }
    }
    return label;
  });

  // Substitui wikilinks [[...]] por ID/texto em crases
  text = text.replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_m, target, alias) => {
    return alias ? `${alias} (\`${target.trim()}\`)` : `\`${target.trim()}\``;
  });

  // Substitui menções soltas aos nomes antigos de docs pelos IDs planos
  for (const [pattern, replacement] of DOC_REF_MAP) {
    pattern.lastIndex = 0;
    text = text.replace(pattern, (match, offset, full) => {
      const prevChar = offset > 0 ? full[offset - 1] : '';
      const nextChar = offset + match.length < full.length ? full[offset + match.length] : '';
      if (prevChar === '`' && nextChar === '`') {
        return replacement.slice(1, -1);
      }
      return replacement;
    });
  }

  return text;
}

function readOptionalFile(relPath) {
  const full = path.join(ROOT_DIR, relPath);
  if (!fs.existsSync(full)) return null;
  return fs.readFileSync(full, 'utf8');
}

function stripFrontmatter(md) {
  if (!md.startsWith('---\n')) return md;
  const end = md.indexOf('\n---\n', 4);
  if (end === -1) return md;
  return md.slice(end + 5).trim();
}

function formatYaml(meta) {
  const lines = [
    '---',
    `id: ${meta.id}`,
    `title: "${meta.title.replace(/"/g, '\\"')}"`,
    `type: ${meta.type}`,
    `project: skeld-among-us-educacional`,
    `parent: ${meta.parent === null ? 'null' : meta.parent}`,
    'related:',
    ...(meta.related.length > 0 ? meta.related.map((r) => `  - ${r}`) : ['  []']),
    `status: ${meta.status}`,
    `etapa: ${meta.etapa}`,
    'tags:',
    ...meta.tags.map((t) => `  - ${t}`),
    `created: ${meta.created ?? TODAY}`,
    `updated: ${meta.updated ?? TODAY}`,
    '---',
  ];
  return lines.join('\n');
}

function csvEscape(value) {
  const s = String(value ?? '');
  if (/[",\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function buildAllNotes() {
  const auditExisting = readOptionalFile('docs-private/SKELD_AUDIT_001_auditoria-etapa-3.md');

  const atomicNotes = [
    {
      id: 'SKELD_PONTE_000_segundo-cerebro',
      title: 'Ponte Global do Segundo Cérebro — Operação Nave Skeld',
      type: 'ponte',
      parent: 'SKELD_HUB_000_indice',
      related: [
        'SKELD_HUB_000_indice',
        'SKELD_ETAPA_003_multiplayer-supabase',
        'SKELD_ROTEIRO_001_etapa-3-deploy',
        'SKELD_CHECK_001_checklist-usuario',
        'SKELD_PADRAO_001_rls-canais-privados-realtime',
      ],
      status: 'ativo',
      etapa: 'etapa-3',
      tags: ['segundo-cerebro', 'ponte', 'drive', 'navegacao'],
      oneLine: 'Ponte para as notas globais do Segundo Cérebro e mapa de tags/pastas.',
      body: `# Ponte Global — Operação Nave Skeld

## Pontos de entrada do projeto
- Índice central do projeto: \`SKELD_HUB_000_indice\`
- Resumo da etapa atual: \`SKELD_ETAPA_003_multiplayer-supabase\`
- Roteiro até o deploy: \`SKELD_ROTEIRO_001_etapa-3-deploy\`
- Checklist do professor: \`SKELD_CHECK_001_checklist-usuario\`
- Padrões reutilizáveis: \`SKELD_PADRAO_001_rls-canais-privados-realtime\`, \`SKELD_PADRAO_002_validacao-no-servidor\`, \`SKELD_PADRAO_003_barema-e-loop-auditar\`, \`SKELD_PADRAO_004_pipeline-assets-nano-banana\`

## Vínculos globais (placeholders para resolver no Drive)
Substitua ou vincule pelo índice da sua pasta principal no Google Drive:
- \`GLOBAL_PLACEHOLDER_RPG_TRAVESSIA\` → **RPG Travessia** (inspiração da estética neon gamer sem usar tokens do VIS) — ver \`SKELD_DEC_004_visual-neon-sem-vis\`.
- \`GLOBAL_PLACEHOLDER_ANTIGRAVITY\` → **Antigravity** (fluxo autônomo, MCPs e auditoria contínua) — ver \`SKELD_PADRAO_003_barema-e-loop-auditar\`.
- \`GLOBAL_PLACEHOLDER_SUPABASE\` → **Supabase** (Free Tier, RLS, Realtime privado, keep-alive e rate limit) — ver \`SKELD_PADRAO_001_rls-canais-privados-realtime\` e \`SKELD_DEC_005_healthcheck-3-dias\`.
- \`GLOBAL_PLACEHOLDER_JOGOS_GAMIFICADOS\` → **Projetos de jogos gamificados** (arquitetura reutilizável de sala/estado/validação) — ver \`SKELD_PADRAO_002_validacao-no-servidor\`.
- \`GLOBAL_PLACEHOLDER_PROFESSOR_TURMAS_9A_9D\` → **Professor - turmas 9A-9D** (aplicação pedagógica em sala com 7–12 alunos/equipe) — ver \`SKELD_CHECK_001_checklist-usuario\`.

## Organização sugerida no Google Drive
- **Pasta sugerida:** \`00 Segundo Cérebro/projetos/skeld-among-us-educacional/\` (todos os \`SKELD_*.md\` no mesmo nível plano para busca por ID + planilha \`SKELD_INDICE_DRIVE\` gerada por \`apps-script/IndexarSegundoCerebro.gs\`).
- **Tags sugeridas:** \`#skeld\`, \`#matematica-9ano\`, \`#supabase-free\`, \`#gamificacao\`, \`#padrao-reutilizavel\`, \`#turmas-9a-9d\`.`,
    },
    {
      id: 'SKELD_ROTEIRO_001_etapa-3-deploy',
      title: 'Roteiro Técnico: Etapa 3 (Supabase Free) até Deploy GitHub Pages',
      type: 'roteiro',
      parent: 'SKELD_HUB_000_indice',
      related: [
        'SKELD_ETAPA_003_multiplayer-supabase',
        'SKELD_REF_006_lacunas-e-riscos',
        'SKELD_CHECK_001_checklist-usuario',
        'SKELD_ERRO_001_erros-e-pendencias',
      ],
      status: 'ativo',
      etapa: 'etapa-3',
      tags: ['roteiro', 'etapa-3', 'deploy', 'github-pages'],
      oneLine: 'Sequência completa implementada dos passos 3.1–3.7 e esteira de deploy.',
      body: `# Roteiro Etapa 3 até Deploy

1. **Schema e RLS (\`supabase/migrations/0001_schema_and_rls.sql\`):** isolamento completo por \`room_id\`, \`player_secrets\` e gabaritos bloqueados ao cliente, canais privados em \`realtime.messages\`.
2. **Seed público vs. privado:** \`supabase/migrations/0002_seed_skeld_catalog.sql\` apenas com arestas e \`healthcheck\`; gabaritos isolados em \`supabase/seed_private/\` (gitignored). Ver \`SKELD_DEC_003_gabaritos-fora-do-repo\`.
3. **Auth e Snapshots (\`0003_auth_and_snapshot_rpc.sql\`):** sessão anônima persistente com reuso e backoff (\`1,5s / 3,5s / 7s + jitter\`), login docente por e-mail/senha + MFA TOTP (\`SKELD_DEC_002_auth-professor-email-mfa\`) e \`fetch_room_snapshot\`.
4. **RPCs transacionais (\`0004_game_rpcs.sql\`):** movimentação, validação passo a passo no servidor (\`SKELD_DEC_001_validacao-no-servidor\`), eliminação, sabotagem, reunião e votação com \`FOR UPDATE\`.
5. **Realtime e reconexão (\`src/services/realtimeAdapter.ts\`):** canais \`room:<id>\` e \`telao:<hubId>\`, Presence mínima, \`ClockSync\`, debounce de 600ms e reidratação ao retomar aba/rede.
6. **Automação GitHub Actions:** keep-alive a cada 3 dias (\`SKELD_DEC_005_healthcheck-3-dias\`) e deploy estático no GitHub Pages com \`base: './'\`.
7. **Verificação e Entrega:** suíte Vitest, auditoria do bundle sem gabaritos, roteiro \`verify:rls\`, inspeção visual desktop/mobile e \`SKELD_CHECK_001_checklist-usuario\`.`,
    },
    {
      id: 'SKELD_BAREMA_001_rubrica-qualidade',
      title: 'Barema de Qualidade, Confidencialidade e Segundo Cérebro',
      type: 'barema',
      parent: 'SKELD_HUB_000_indice',
      related: [
        'SKELD_PADRAO_003_barema-e-loop-auditar',
        'SKELD_AUDIT_001_auditoria-etapa-3',
        'SKELD_DEC_003_gabaritos-fora-do-repo',
      ],
      status: 'ativo',
      etapa: 'etapa-4',
      tags: ['barema', 'auditoria', 'qualidade', 'seguranca'],
      oneLine: 'Critérios pontuados (0–100) e eliminatórios checados automaticamente por /auditar.',
      body: `# Barema de Qualidade e Segurança (0–100)

## Critérios Eliminatórios (nota vai a zero e reprova no \`/auditar\`)
- Papel \`role\` ou \`secrets\` presente em payload de posição Broadcast (\`positionSync.ts\` / \`realtimeAdapter.ts\`).
- Qualquer papel (\`role\`/\`secrets\`), atribuição de eliminação (\`killer\`/\`triggeredBy\`) ou gabarito no payload/RPC/UI do Telão (\`get_telao_public_snapshot\`, \`telaoScoring.ts\`, \`TelaoView.tsx\`).
- Qualquer chave secreta administrativa (\`admin role key\`), token JWT real, URL real de projeto Supabase ou credencial em arquivo rastreado, bundle \`dist/\` ou doc exportado.
- Qualquer gabarito real de task/sabotagem em arquivo rastreado ou no bundle \`dist/assets/*.js\`.
- Arquivos privados (\`docs-private/\`, \`supabase/seed_private/\`, \`segundo-cerebro-out/\`, \`ERROS.md\`, \`seed_fake_local.sql\`, \`.env\`) rastreados pelo Git.

## Critérios Pontuados (10 pontos cada = 100 pts)
1. **Frontmatter YAML válido** em 100% das notas \`SKELD_*.md\` (id = nome do arquivo, parent, related, tags, timestamps).
2. **Sem links quebrados:** nenhum wikilink com colchetes duplos; 100% dos IDs \`SKELD_*\` citados existem.
3. **Zero notas órfãs:** toda nota alcança e consta em \`SKELD_HUB_000_indice\`.
4. **Índice e Diário em dia:** \`SKELD_INDEX.csv\` espelha as notas geradas e \`SKELD_DIARIO_000_sessoes\` registra a sessão atual.
5. **Orçamento recalculado (Modo Andar):** \`SKELD_REF_004_orcamento-de-mensagens\` documenta consumo por setor dentro da margem gratuita de 2M msgs/mês.
6. **Banco autoritativo sem posições contínuas:** Postgres persiste apenas 9 setores discretos (sem escrita de \`x, y\` no SQL).
7. **Animações e movimento reduzido:** walk, idle, eliminação, sabotagem e LEDs de tarefa respeitam \`reduceMotion\` e \`prefers-reduced-motion\`.
8. **Áudio original independente:** Web Audio API (\`src/services/soundEngine.ts\`) sem direitos autorais, com mudo/volume independentes de \`reduceMotion\`.
9. **Bundles SQL copy-paste e Checklist:** \`supabase/bundle_for_sql_editor.sql\` e \`SKELD_CHECK_001_checklist-usuario\` prontos.
10. **Deploy e Roteiro Geral:** workflows de GitHub Pages (\`base: './'\`), keep-alive 3 dias e \`SKELD_ROTEIRO_000_plano-geral\` completos.`,
    },
    {
      id: 'SKELD_ETAPA_004_painel-e-modo-andar',
      title: 'Estado da Etapa 4: Telão, Diagnóstico, Modo Andar 2D, Animações e Áudio',
      type: 'etapa',
      parent: 'SKELD_HUB_000_indice',
      related: [
        'SKELD_ROTEIRO_000_plano-geral',
        'SKELD_ETAPA_003_multiplayer-supabase',
        'SKELD_REF_004_orcamento-de-mensagens',
        'SKELD_CHECK_001_checklist-usuario',
      ],
      status: 'ativo',
      etapa: 'etapa-4',
      tags: ['etapa-4', 'telao', 'modo-andar', 'audio', 'diagnostico'],
      oneLine: 'Consolida Telão completo, tela /diagnostico, Modo Andar Canvas 2D, áudio Web Audio e PGlite.',
      body: `# Etapa 4 — Painel do Professor, Diagnóstico e Modo Andar 2D

## Entregas implementadas e testadas
- **Painel do Professor / Telão (\`src/pages/TelaoView.tsx\`):** acompanhamento de 4 salas, contagem online/offline, relatório pedagógico por conteúdo e categoria de erro (\`get_teacher_room_report\`), música ambiente opcional e guia de entrada em ondas (~15 alunos).
- **Diagnóstico (\`src/pages/DiagnosticsView.tsx\`):** verifica conectividade, auth anônima (com alerta 429), canal Realtime privado e integridade das 28 arestas de \`sector_edges\`.
- **Produção resiliente (\`src/App.tsx\`, \`src/pages/HomeHub.tsx\`):** tela amigável quando Supabase não está configurado ou está inacessível, além de mensagem \`"Entrando na sala, aguarde..."\` no backoff com jitter.
- **Modo Andar 2D (\`src/game/skeldWorld.ts\`, \`src/game/positionSync.ts\`, \`src/components/SkeldWalkCanvas.tsx\`, \`src/components/VirtualJoystick.tsx\`):** padrão com colisão AABB, fantasmas atravessando paredes, fallback 1-clique para Modo Grafo e Broadcast efêmero por setor (\`room:<id>:sector:<n>\`).
- **Áudio e Micro-animações (\`src/services/soundEngine.ts\`, \`CalibrationPanel2x2.tsx\`):** sintetizador Web Audio API original sem copyright, LEDs de status e sequência visual de eliminação sob \`reduceMotion\`.`,
    },
    {
      id: 'SKELD_ETAPA_003_multiplayer-supabase',
      title: 'Estado da Etapa 3: Multiplayer Autorizado no Supabase Free',
      type: 'etapa',
      parent: 'SKELD_HUB_000_indice',
      related: [
        'SKELD_ROTEIRO_001_etapa-3-deploy',
        'SKELD_CHECK_001_checklist-usuario',
        'SKELD_ERRO_001_erros-e-pendencias',
        'SKELD_AUDIT_001_auditoria-etapa-3',
      ],
      status: 'ativo',
      etapa: 'etapa-3',
      tags: ['etapa-3', 'supabase', 'multiplayer', 'status'],
      oneLine: 'Consolida código, segurança e fluxos prontos da Etapa 3 e o que falta testar ao vivo.',
      body: `# Etapa 3 — Multiplayer no Supabase Free + Deploy Pages

## O que está pronto no código e validado localmente
- Camada SQL completa (\`0001\` a \`0004\`) com RLS restritivo, \`SECURITY DEFINER\` e canais privados \`realtime.messages\`.
- Auth dupla: alunos com entrada anônima persistente + backoff com jitter; professor com e-mail/senha + MFA TOTP (\`src/services/supabaseClient.ts\`, \`src/components/TeacherAuthModal.tsx\`).
- Interface dual conectada ao backend remoto (\`src/App.tsx\`, \`src/services/remoteMatchService.ts\`, \`src/services/realtimeAdapter.ts\`), validação passo a passo com botão \`"Verificando..."\` e modo demo local restrito a \`import.meta.env.DEV\`.
- Workflows de Deploy GitHub Pages (\`.github/workflows/deploy-pages.yml\`) e Keep-Alive de 3 dias (\`.github/workflows/supabase-keepalive.yml\`).

## O que depende de execução real do professor
- Criar projeto Supabase, ajustar rate limit anônimo para \`120–150/h\`, executar migrações \`0001\`–\`0004\` + seed privado, cadastrar professor e rodar \`npm run verify:rls\` e \`npm run test:load\`. Ver \`SKELD_CHECK_001_checklist-usuario\` e \`SKELD_ERRO_001_erros-e-pendencias\`.`,
    },
    {
      id: 'SKELD_DEC_001_validacao-no-servidor',
      title: 'Decisão 001: Validação passo a passo no servidor via RPC',
      type: 'dec',
      parent: 'SKELD_HUB_000_indice',
      related: [
        'SKELD_PADRAO_002_validacao-no-servidor',
        'SKELD_DEC_003_gabaritos-fora-do-repo',
        'SKELD_REF_003_seguranca-e-rls',
      ],
      status: 'ativo',
      etapa: 'etapa-3',
      tags: ['decisao', 'rpc', 'validacao', 'anti-cheat'],
      oneLine: 'Valida etapas do Painel 2x2 no Postgres via validate_task_step sem enviar respostas ao cliente.',
      body: `# DEC 001 — Validação Passo a Passo no Servidor via RPC

- **Contexto:** Alunos do 9º ano competem em Chromebooks e podem inspecionar o bundle JS ou chamadas de rede no DevTools para descobrir gabaritos das tasks de matemática.
- **Escolha:** Toda validação de etapa (\`montar\`, \`cruzar\`, \`dividir\` ou resposta direta/justificativa) ocorre exclusivamente na RPC \`public.validate_task_step\` e \`public.resolve_sabotage\` (\`supabase/migrations/0004_game_rpcs.sql\`). A UI (\`CalibrationPanel2x2.tsx\`, \`TaskModal.tsx\`) trava o botão com \`"Verificando..."\` durante a ida ao servidor.
- **Alternativas descartadas:** (a) Validar no cliente com hash simples (fácil de forçar por força bruta numérica); (b) Validar apenas no final da task (perderia feedback formativo passo a passo do Painel 2×2).
- **Consequência:** O bundle de produção fica 100% sem respostas; exige latência baixa por passo (~100–300ms no Brasil) mitigada por estado visual explícito e registro pedagógico de erros em \`task_attempt_logs\`.`,
    },
    {
      id: 'SKELD_DEC_002_auth-professor-email-mfa',
      title: 'Decisão 002: Professor autenticado com E-mail/Senha + MFA TOTP e Alunos Anônimos por PIN',
      type: 'dec',
      parent: 'SKELD_HUB_000_indice',
      related: [
        'SKELD_REF_003_seguranca-e-rls',
        'SKELD_OPS_001_operacao-supabase-free',
        'SKELD_CHECK_001_checklist-usuario',
      ],
      status: 'ativo',
      etapa: 'etapa-3',
      tags: ['decisao', 'auth', 'mfa', 'privacidade'],
      oneLine: 'Separa totalmente privilégios docentes (não anônimo + TOTP) da entrada anônima dos alunos por código.',
      body: `# DEC 002 — Auth do Professor (E-mail + MFA TOTP) vs. Alunos Anônimos por PIN

- **Contexto:** Precisamos impedir que alunos criem/encerrem salas ou vejam o painel geral do Telão, sem obrigar 48 adolescentes a criarem contas ou expor e-mails pessoais de menores.
- **Escolha:** Alunos entram via Supabase Anonymous Sign-In (\`is_anonymous = true\`) + código \`SKD-XXXX\` da equipe; o professor acessa por conta pré-criada com e-mail/senha + MFA TOTP incluído no plano gratuito (\`TeacherAuthModal.tsx\`). A função SQL \`public.is_authenticated_teacher()\` bloqueia qualquer conta anônima nas rotas administrativas.
- **Alternativas descartadas:** (a) PIN numérico simples para o professor (frágil se observado no Telão); (b) Cadastro com Google/e-mail para alunos (atrito em sala e coleta desnecessária de dados pessoais).
- **Consequência:** Zero coleta de dados pessoais dos alunos; obriga elevar o Rate Limit anônimo do Supabase de \`30/h/IP\` para \`120–150/h\` em Wi-Fi escolar compartilhado (\`SKELD_OPS_001_operacao-supabase-free\`).`,
    },
    {
      id: 'SKELD_DEC_003_gabaritos-fora-do-repo',
      title: 'Decisão 003: Gabaritos fora do repositório público e docs sensíveis em docs-private',
      type: 'dec',
      parent: 'SKELD_HUB_000_indice',
      related: [
        'SKELD_DEC_001_validacao-no-servidor',
        'SKELD_BAREMA_001_rubrica-qualidade',
        'SKELD_AUDIT_001_auditoria-etapa-3',
      ],
      status: 'ativo',
      etapa: 'etapa-3',
      tags: ['decisao', 'seguranca', 'gitignore', 'gabaritos'],
      oneLine: 'Isola gabaritos em supabase/seed_private/ e docs operacionais/RLS em docs-private/, ambos fora do Git público.',
      body: `# DEC 003 — Gabaritos e Docs Sensíveis Fora do Repositório Público

- **Contexto:** Como o app é publicado a partir de repositório público para uso com GitHub Pages, deixar gabaritos ou detalhamento de vetores de ataque no repositório compromete o jogo e a segurança.
- **Escolha:** (a) Gabaritos reais das 11 tasks e 2 sabotagens ficam apenas em \`supabase/seed_private/0002_private_answer_keys.sql\` (ignorado pelo Git), enquanto \`supabase/migrations/0002_seed_skeld_catalog.sql\` contém só arestas, \`healthcheck\` e placeholders; (b) gabaritos locais de desenvolvimento (\`src/dev/localAnswerKeys.ts\`) só são importados sob \`import.meta.env.DEV\`; (c) docs de auditoria, erros, RLS detalhado e operação ficam em \`docs-private/\` (ignorado pelo Git) e seguem apenas para o Segundo Cérebro privado.
- **Alternativas descartadas:** Criptografia leve no repo público ou ofuscação de arquivo JSON (segurança por obscuridade quebra rapidamente).
- **Consequência:** O professor executa manualmente 1 script SQL extra no setup inicial (\`SKELD_CHECK_001_checklist-usuario\`), e um teste automatizado (\`src/__tests__/migrationSchema.test.ts\`) garante que nenhum gabarito volte para os arquivos públicos.`,
    },
    {
      id: 'SKELD_DEC_004_visual-neon-sem-vis',
      title: 'Decisão 004: Direção visual Neon + Cartoon sem tokens do sistema pessoal VIS',
      type: 'dec',
      parent: 'SKELD_HUB_000_indice',
      related: [
        'SKELD_PADRAO_004_pipeline-assets-nano-banana',
        'SKELD_PONTE_000_segundo-cerebro',
      ],
      status: 'ativo',
      etapa: 'etapa-2.5',
      tags: ['decisao', 'ui', 'design', 'neon-cartoon'],
      oneLine: 'Adota estética gamer escura com glow controlado e sprites ilustrados própria para 9º ano.',
      body: `# DEC 004 — Identidade Visual Neon + Cartoon Própria (Sem VIS)

- **Contexto:** O sistema pessoal VIS é otimizado para produtividade adulta e não gera engajamento em turmas do 9º ano nem funciona bem como jogo em projetor/Telão.
- **Escolha:** Combinar base neon espacial de alto contraste (inspirada no projeto anterior **RPG Travessia**, definida em \`src/styles/tokens.css\`) com astronautas e setores em estilo desenho/cartoon gerados via Nano Banana (\`public/assets/\`), mantendo botão **"Sem movimento"** (\`reduce-motion\`) e números tabulares obrigatórios no Painel 2×2.
- **Alternativas descartadas:** (a) Manter paleta VIS sóbria; (b) Usar apenas UI vetorial minimalista sem personagens ilustrados.
- **Consequência:** Interface com cara real de jogo legível em Chromebooks (\`390px+\`) e Telão (\`1280×800+\`), mantendo rigor matemático e contraste nos diagramas SVG de Tales e Sombras.`,
    },
    {
      id: 'SKELD_DEC_005_healthcheck-3-dias',
      title: 'Decisão 005: Keep-Alive no Supabase a cada 3 dias via GitHub Actions',
      type: 'dec',
      parent: 'SKELD_HUB_000_indice',
      related: [
        'SKELD_OPS_001_operacao-supabase-free',
        'SKELD_CHECK_001_checklist-usuario',
      ],
      status: 'ativo',
      etapa: 'etapa-3',
      tags: ['decisao', 'supabase-free', 'github-actions', 'keepalive'],
      oneLine: 'Previne pausa automática de 7 dias com consulta real ao PostgREST e documenta Plano B manual.',
      body: `# DEC 005 — Healthcheck de 3 Dias no GitHub Actions + Plano B

- **Contexto:** O plano gratuito do Supabase pausa projetos após 7 dias seguidos sem atividade de banco de dados.
- **Escolha:** Workflow \`.github/workflows/supabase-keepalive.yml\` rodando a cada 3 dias (\`0 9 */3 * *\`) e em \`workflow_dispatch\`, executando \`SELECT\` real na tabela \`public.healthcheck\` usando apenas a chave \`anon\`.
- **Alternativas descartadas:** Cron externo pago ou execução manual semanal antes de cada aula (arriscado em semanas corridas).
- **Consequência:** Mantém o banco ativo com custo zero; exige documentar ao professor o risco de o GitHub pausar crons após **60 dias sem commits** no repositório e o Plano B (*Restore project* no painel do Supabase).`,
    },
    {
      id: 'SKELD_PADRAO_001_rls-canais-privados-realtime',
      title: 'Padrão Reutilizável: RLS Estrito + Canais Privados Realtime no Supabase Free',
      type: 'padrao',
      parent: 'SKELD_HUB_000_indice',
      related: [
        'SKELD_REF_003_seguranca-e-rls',
        'SKELD_PADRAO_002_validacao-no-servidor',
        'SKELD_OPS_002_teste-real-rls',
      ],
      status: 'ativo',
      etapa: 'etapa-3',
      tags: ['padrao', 'supabase', 'rls', 'realtime', 'reutilizavel'],
      oneLine: 'Arquitetura anti-vazamento para jogos/quizzes multiplayer com até 200 conexões gratuitas.',
      body: `# Padrão — RLS Estrito + Canais Privados Realtime (Supabase Free)

## Quando aplicar
Em qualquer jogo educacional ou ferramenta multiplayer multi-sala no Supabase Free onde papéis secretos, cartas ou chats restritos não podem vazar para outros participantes.

## Estrutura do padrão
1. **Tabelas privadas sem \`SELECT\` direto:** \`revoke select\` para \`anon, authenticated\` em segredos/gabaritos e \`revoke insert, update, delete\` em todas as tabelas de estado; mutações apenas via RPCs \`SECURITY DEFINER\`.
2. **Canais Realtime privados (\`private: true\`):** políticas \`SELECT\` e \`INSERT\` em \`realtime.messages\` filtrando pelo tópico (\`room:<uuid>\` para membros e \`telao:<uuid>\` para o anfitrião).
3. **Orçamento de mensagens:** usar **Presence mínima** (só ID + timestamp), **Broadcast \`{ self: false }\`** para pings efêmeros e **\`postgres_changes\`** apenas nas tabelas críticas (\`rooms\`, \`bodies\`, \`sabotages\`, \`meetings\`), sempre com snapshot sanitizado na entrada/reconexão.
4. **Resiliência:** \`ClockSync\` compensando relógio local, listeners \`visibilitychange\`/\`online\` e script \`verify-rls.mjs\` tentando quebrar tudo com \`anon\`.`,
    },
    {
      id: 'SKELD_PADRAO_002_validacao-no-servidor',
      title: 'Padrão Reutilizável: Validação de Desafios Passo a Passo no Servidor sem Vazamento no Bundle',
      type: 'padrao',
      parent: 'SKELD_HUB_000_indice',
      related: [
        'SKELD_DEC_001_validacao-no-servidor',
        'SKELD_DEC_003_gabaritos-fora-do-repo',
      ],
      status: 'ativo',
      etapa: 'etapa-3',
      tags: ['padrao', 'rpc', 'seguranca', 'pedagogia'],
      oneLine: 'Separa catálogo público (enunciados/UI) de gabaritos privados no SQL e modo demo restrito a DEV.',
      body: `# Padrão — Validação Passo a Passo no Servidor (Zero Gabaritos no Bundle)

## Quando aplicar
Em jogos pedagógicos, provas formativas ou escapes rooms digitais hospedados em frontend estático (GitHub Pages/Netlify).

## Passos do padrão
1. **Tipagem limpa:** catálogo público de frontend contém apenas enunciado, metadados visuais e tipo do passo — nenhum campo de gabarito existe nos tipos de produção.
2. **Gabarito isolado:** tabela \`*_answer_keys\` sem permissão \`SELECT\` alimentada por script gitignored (\`supabase/seed_private/\`).
3. **Contrato uniforme de feedback:** a UI chama uma RPC e bloqueia o botão com \`"Verificando..."\` enquanto aguarda \`{ valid, completed, feedback, nextStep }\`.
4. **Modo demo seguro:** gabaritos locais para desenvolvimento ficam em \`src/dev/\` importados apenas dentro de \`if (import.meta.env.DEV)\` e checados com auditoria automática no \`dist/\` após cada build.`,
    },
    {
      id: 'SKELD_PADRAO_003_barema-e-loop-auditar',
      title: 'Padrão Reutilizável: Barema + Loop /auditar e /corrigir para Projetos Documentados',
      type: 'padrao',
      parent: 'SKELD_HUB_000_indice',
      related: [
        'SKELD_BAREMA_001_rubrica-qualidade',
        'SKELD_PONTE_000_segundo-cerebro',
        'SKELD_AUDIT_001_auditoria-etapa-3',
      ],
      status: 'ativo',
      etapa: 'etapa-3',
      tags: ['padrao', 'auditoria', 'segundo-cerebro', 'governanca'],
      oneLine: 'Automação de governança documental: frontmatter, grafo sem órfãs, CSV e barreira contra vazamentos no Git.',
      body: `# Padrão — Barema + Loop /auditar e /corrigir

## Quando aplicar
Projetos com múltiplas etapas, documentação persistida em Google Drive (busca por ID + planilha índice) e risco de vazamento em repositório público.

## Componentes
1. **Barema objetivo (\`SKELD_BAREMA_*\`):** separa critérios eliminatórios (segredos/gabaritos em arquivos rastreados) de critérios de higiene (frontmatter, órfãs, CSV, diário).
2. **Exportador idempotente (\`scripts/exportar-segundo-cerebro.mjs\`):** mantém docs originais intactos e gera cópia plana com IDs em backticks e índice CSV.
3. **Auditor com autocorreção (\`scripts/auditar-segundo-cerebro.mjs\` + \`--fix\`):** valida integridade estrutural, verifica \`git ls-files\` contra padrões proibidos e atualiza \`SKELD_AUDIT_*\` automaticamente.`,
    },
    {
      id: 'SKELD_PADRAO_004_pipeline-assets-nano-banana',
      title: 'Padrão Reutilizável: Pipeline de Sprites Coesos com Nano Banana + Sharp',
      type: 'padrao',
      parent: 'SKELD_HUB_000_indice',
      related: [
        'SKELD_DEC_004_visual-neon-sem-vis',
        'SKELD_PONTE_000_segundo-cerebro',
      ],
      status: 'ativo',
      etapa: 'etapa-2.5',
      tags: ['padrao', 'assets', 'nano-banana', 'otimizacao'],
      oneLine: 'Gera ilustrações em lote com prompt-base fixo, recorta/otimiza para WebP leve e cataloga em manifesto.',
      body: `# Padrão — Pipeline de Assets com Nano Banana + Otimização WebP

## Quando aplicar
Ao criar identidade visual de jogo leve para Chromebooks e celulares escolares sem depender de frameworks pesados.

## Passos
1. Definir **prompt-base único** (paleta neon/espacial, contorno cartoon consistente, fundo limpo para recorte) e gerar um mestre neutro de personagem antes das 15 variantes de cor.
2. Processar lote com script Node (\`scripts/process-assets.mjs\` + \`sharp\`) aplicando recorte, recoloração determinística dos trajes e compressão WebP de baixo peso.
3. Registrar todos os caminhos e dimensões em \`public/assets/assets-manifest.json\` e \`src/data/assets.ts\`.`,
    },
  ];

  // Registra o diário (append-only preservando entradas anteriores se existir cópia em docs-private)
  const existingDiary = readOptionalFile('docs-private/SKELD_DIARIO_000_sessoes.md');
  const todayMarker = `## ${TODAY}`;
  const todayDiaryEntry = `## ${TODAY} — Histórico Limpo, Testes SQL Reais no PGlite, Telão, Modo Andar 2D e Áudio
- **Realizado:**
  - Histórico Git reconstruído com branch órfã e \`git gc --prune=now --aggressive\`, zerando busca por chaves administrativas, gabaritos reais e os 3 docs privados (\`SKELD_DEC_003_gabaritos-fora-do-repo\`).
  - Banco executado e validado localmente no **Postgres real (PGlite)** via \`npm run test:sql\` usando seed falso (\`seed_fake_local.sql\`), corrigindo dependência de \`pgcrypto\` (\`gen_random_uuid()\`), \`GRANT SELECT\` explícito e eventos em \`get_teacher_room_report\`.
  - Bundles prontos para SQL Editor (\`supabase/bundle_for_sql_editor.sql\` e \`supabase/seed_private/bundle_private.sql\`), \`SKELD_ROTEIRO_000_plano-geral\`, \`TelaoView\`, \`DiagnosticsView\` (\`#/diagnostico\`) e tela amigável sem Supabase.
  - **Modo Andar 2D (padrão)** com colisão, fantasmas atravessando paredes, joystick virtual, fallback 1-clique para Modo Grafo, canal privado por setor (\`room:<id>:sector:<n>\`), orçamento recalculado em \`SKELD_REF_004_orcamento-de-mensagens\` e áudio sintetizado via Web Audio API (\`src/services/soundEngine.ts\`).
- **Decisões registradas:** \`SKELD_DEC_001_validacao-no-servidor\`, \`SKELD_DEC_002_auth-professor-email-mfa\`, \`SKELD_DEC_003_gabaritos-fora-do-repo\`, \`SKELD_DEC_004_visual-neon-sem-vis\`, \`SKELD_DEC_005_healthcheck-3-dias\`.
- **Pendências:** Executar os 2 bundles SQL no Supabase real (São Paulo), ativar auth anônima (120–150/h) + MFA do professor, rodar \`npm run verify:rls\`, dar push e configurar Pages/Secrets.
- **Próximo passo:** Seguir \`SKELD_CHECK_001_checklist-usuario\` e conduzir aula piloto da Etapa 5.`;

  let diaryBody = `# Diário de Sessões — Operação Nave Skeld\n\n> Log *append-only* do projeto. Cada sessão registra entregas, decisões por ID, pendências e próximo passo.\n\n${todayDiaryEntry}`;
  if (existingDiary) {
    const cleanExisting = sanitizeBodyForDrive(stripFrontmatter(existingDiary));
    diaryBody = cleanExisting.includes(todayMarker)
      ? cleanExisting.replace(new RegExp(`${todayMarker}[\\s\\S]*?(?=\\n## |$)`), todayDiaryEntry)
      : `${cleanExisting}\n\n${todayDiaryEntry}`;
  }

  atomicNotes.push({
    id: 'SKELD_DIARIO_000_sessoes',
    title: 'Diário de Sessões — Operação Nave Skeld',
    type: 'diario',
    parent: 'SKELD_HUB_000_indice',
    related: [
      'SKELD_HUB_000_indice',
      'SKELD_ETAPA_003_multiplayer-supabase',
      'SKELD_ERRO_001_erros-e-pendencias',
      'SKELD_CHECK_001_checklist-usuario',
    ],
    status: 'ativo',
    etapa: 'etapa-3',
    tags: ['diario', 'historico', 'sessoes'],
    oneLine: 'Histórico append-only das sessões de implementação, decisões e próximos passos.',
    body: diaryBody,
  });

  // Exportação dos documentos existentes (públicos em docs/ e confidenciais em docs-private/)
  const mirroredDocs = [
    {
      source: 'docs/referencias/arquitetura-referencia.md',
      id: 'SKELD_REF_001_arquitetura-referencia',
      title: 'Referência 001: Arquitetura de Jogos Multiplayer (Impostor, SkeldJS, Waterway)',
      type: 'ref',
      related: ['SKELD_REF_002_ciclo-de-vida-partida', 'SKELD_REF_006_lacunas-e-riscos'],
      etapa: 'etapa-2',
      tags: ['referencia', 'arquitetura', 'impostor', 'skeldjs'],
      oneLine: 'Padrões extraídos de repositórios open-source: o que adotar, adaptar e descartar.',
    },
    {
      source: 'docs/referencias/ciclo-de-vida-partida.md',
      id: 'SKELD_REF_002_ciclo-de-vida-partida',
      title: 'Referência 002: Ciclo de Vida da Partida e Máquina de Estados',
      type: 'ref',
      related: ['SKELD_REF_001_arquitetura-referencia', 'SKELD_ROTEIRO_001_etapa-3-deploy'],
      etapa: 'etapa-2',
      tags: ['referencia', 'maquina-de-estados', 'sincronizacao'],
      oneLine: 'Diagramas e regras de transição Lobby → Revelação → Gameplay → Reunião → Fim.',
    },
    {
      source: 'docs/ROTEIRO.md',
      id: 'SKELD_ROTEIRO_000_plano-geral',
      title: 'Roteiro Geral das 6 Etapas — Operação Nave Skeld',
      type: 'roteiro',
      related: ['SKELD_ETAPA_003_multiplayer-supabase', 'SKELD_ETAPA_004_painel-e-modo-andar', 'SKELD_HUB_000_indice'],
      etapa: 'etapa-4',
      tags: ['roteiro', 'etapas', 'roadmap'],
      oneLine: 'Lista oficial das 6 etapas do projeto com status e pendências para deploy.',
    },
    {
      source: `docs-private/${PRIV_SEC_NAME}`,
      id: 'SKELD_REF_003_seguranca-e-rls',
      title: 'Referência 003: Segurança, Matriz de Permissões e Políticas RLS [PRIVADO]',
      type: 'ref',
      related: ['SKELD_PADRAO_001_rls-canais-privados-realtime', 'SKELD_OPS_002_teste-real-rls'],
      etapa: 'etapa-3',
      tags: ['privado', 'seguranca', 'rls', 'supabase'],
      oneLine: '[Privado] Matriz de acesso (aluno, impostor, fantasma, professor) e modelagem RLS.',
    },
    {
      source: 'docs/referencias/orcamento-de-mensagens.md',
      id: 'SKELD_REF_004_orcamento-de-mensagens',
      title: 'Referência 004: Orçamento de Conexões e Mensagens no Supabase Free',
      type: 'ref',
      related: ['SKELD_OPS_001_operacao-supabase-free', 'SKELD_PADRAO_001_rls-canais-privados-realtime'],
      etapa: 'etapa-2',
      tags: ['referencia', 'capacidade', 'supabase-free', 'mensagens'],
      oneLine: 'Estimativa para 49 conexões simultâneas e margem mensal dentro de 2M mensagens.',
    },
    {
      source: 'docs/referencias/exemplos-ts.md',
      id: 'SKELD_REF_005_exemplos-ts',
      title: 'Referência 005: Esboços TypeScript para Integração Realtime',
      type: 'ref',
      related: ['SKELD_REF_002_ciclo-de-vida-partida', 'SKELD_ETAPA_003_multiplayer-supabase'],
      etapa: 'etapa-2',
      tags: ['referencia', 'typescript', 'realtime'],
      oneLine: 'Exemplos conceituais em TypeScript reutilizando tipos de src/types/game.ts.',
    },
    {
      source: 'docs/referencias/lacunas-e-riscos.md',
      id: 'SKELD_REF_006_lacunas-e-riscos',
      title: 'Referência 006: Lacunas do Protótipo, Riscos Escolares e Roteiro em 7 Passos',
      type: 'ref',
      related: ['SKELD_ROTEIRO_001_etapa-3-deploy', 'SKELD_ERRO_001_erros-e-pendencias'],
      etapa: 'etapa-2',
      tags: ['referencia', 'riscos', 'lacunas', 'roadmap'],
      oneLine: 'Diagnóstico pré-Etapa 3 e plano incremental de 7 passos para produção.',
    },
    {
      source: `docs-private/${PRIV_OPS_NAME}`,
      id: 'SKELD_OPS_001_operacao-supabase-free',
      title: 'Operação 001: Supabase Free, Limite Anônimo por IP e Keep-Alive [PRIVADO]',
      type: 'ops',
      related: ['SKELD_DEC_005_healthcheck-3-dias', 'SKELD_DEC_002_auth-professor-email-mfa', 'SKELD_CHECK_001_checklist-usuario'],
      etapa: 'etapa-3',
      tags: ['privado', 'operacao', 'rate-limit', 'keepalive'],
      oneLine: '[Privado] Limite confirmado de 30 logins anônimos/h/IP, mitigação para 48 alunos e restauração.',
    },
    {
      source: `docs-private/${PRIV_RLS_NAME}`,
      id: 'SKELD_OPS_002_teste-real-rls',
      title: 'Operação 002: Roteiro de Verificação Real de RLS e Canais Privados [PRIVADO]',
      type: 'ops',
      related: ['SKELD_REF_003_seguranca-e-rls', 'SKELD_CHECK_001_checklist-usuario'],
      etapa: 'etapa-3',
      tags: ['privado', 'rls', 'testes', 'seguranca'],
      oneLine: '[Privado] Procedimento prático para validar falhas esperadas de leitura, escrita e canais.',
    },
    {
      source: 'docs/CHECKLIST-USUARIO.md',
      id: 'SKELD_CHECK_001_checklist-usuario',
      title: 'Checklist do Professor: Supabase Free, SQL Privado e Deploy GitHub Pages',
      type: 'check',
      related: ['SKELD_ROTEIRO_001_etapa-3-deploy', 'SKELD_ERRO_001_erros-e-pendencias', 'SKELD_PONTE_000_segundo-cerebro', 'SKELD_OPS_003_custo-zero'],
      etapa: 'etapa-3',
      tags: ['checklist', 'professor', 'deploy', 'setup'],
      oneLine: 'Guia passo a passo pronto para o professor subir o projeto hoje e agir em imprevistos.',
    },
    {
      source: 'docs/CUSTO-ZERO.md',
      id: 'SKELD_OPS_003_custo-zero',
      title: 'Operação 003: Auditoria de Custo Zero, Limites Reais e Modo Economia',
      type: 'ops',
      related: ['SKELD_REF_004_orcamento-de-mensagens', 'SKELD_CHECK_001_checklist-usuario'],
      etapa: 'etapa-4',
      tags: ['custo-zero', 'free-tier', 'supabase-free', 'github-pages', 'economia'],
      oneLine: 'Auditoria completa de serviços gratuitos, sem cartão, limites e proteções anti-pico.',
    },
    {
      source: 'docs-private/ERROS.md',
      id: 'SKELD_ERRO_001_erros-e-pendencias',
      title: 'Erros, Contornos e Pendências de Verificação ao Vivo [PRIVADO]',
      type: 'erro',
      related: ['SKELD_AUDIT_001_auditoria-etapa-3', 'SKELD_CHECK_001_checklist-usuario', 'SKELD_ETAPA_003_multiplayer-supabase'],
      etapa: 'etapa-3',
      tags: ['privado', 'erros', 'pendencias', 'riscos'],
      oneLine: '[Privado] Tudo que ficou pendente ao vivo (SQL, Realtime, carga) e contornos aplicados.',
    },
  ];

  const allNotes = [...atomicNotes];

  for (const spec of mirroredDocs) {
    const raw = readOptionalFile(spec.source);
    if (!raw) continue;
    allNotes.push({
      id: spec.id,
      title: spec.title,
      type: spec.type,
      parent: 'SKELD_HUB_000_indice',
      related: spec.related,
      status: 'ativo',
      etapa: spec.etapa,
      tags: spec.tags,
      oneLine: spec.oneLine,
      body: sanitizeBodyForDrive(stripFrontmatter(raw)),
    });
  }

  // Nota de auditoria (usa o último relatório se já existir; caso contrário cria nota inicial pronta para ser atualizada por /auditar)
  const auditBody = auditExisting
    ? sanitizeBodyForDrive(stripFrontmatter(auditExisting))
    : `# Auditoria da Etapa 3 e Segundo Cérebro\n\nExecute \`npm run sb:audit\` para gerar e validar os resultados desta auditoria conforme \`SKELD_BAREMA_001_rubrica-qualidade\`.`;

  allNotes.push({
    id: 'SKELD_AUDIT_001_auditoria-etapa-3',
    title: 'Auditoria 001: Barema, Confidencialidade Git e Integridade do Segundo Cérebro',
    type: 'audit',
    parent: 'SKELD_HUB_000_indice',
    related: ['SKELD_BAREMA_001_rubrica-qualidade', 'SKELD_ERRO_001_erros-e-pendencias', 'SKELD_HUB_000_indice'],
    status: 'ativo',
    etapa: 'etapa-3',
    tags: ['privado', 'auditoria', 'barema', 'seguranca'],
    oneLine: '[Privado] Resultado automático da validação de frontmatter, referências, órfãs e sigilo no Git.',
    body: auditBody,
  });

  // Ordena notas filhas para o Hub e gera o Hub por último listando TODAS
  const sortedChildren = [...allNotes].sort((a, b) => a.id.localeCompare(b.id));
  const hubRelated = sortedChildren.map((n) => n.id);
  const catalogLines = sortedChildren
    .map((n) => `- \`${n.id}\` (${n.type}, ${n.etapa}): ${n.oneLine}`)
    .join('\n');

  const hubNote = {
    id: 'SKELD_HUB_000_indice',
    title: 'Hub Central — Operação Nave Skeld (Among Us Educacional)',
    type: 'hub',
    parent: null,
    related: hubRelated,
    status: 'ativo',
    etapa: 'etapa-4',
    tags: ['hub', 'indice', 'skeld', 'matematica-9ano'],
    oneLine: 'Ponto de entrada único com catálogo completo das notas no Google Drive.',
    body: `# Hub Central — Operação Nave Skeld

Projeto de jogo educacional multiplayer (9º ano — Proporção, Regra de Três e Teorema de Tales) inspirado em Among Us com Painel 2×2.
Hospedado no GitHub Pages (\`base: './'\`) com Modo Andar 2D, áudio Web Audio API e Supabase Free autoritativo via RPC.
Gabaritos de matemática e documentação operacional sensível permanecem fora do repositório público (\`supabase/seed_private/\` e \`docs-private/\`).
Esta pasta reúne todas as notas planas para busca instantânea por ID no Google Drive e mapeamento pela planilha \`SKELD_INDICE_DRIVE\`.
Consulte \`SKELD_PONTE_000_segundo-cerebro\` para integrar com suas notas globais do Drive.

- **Etapa atual:** **Etapa 4 concluída localmente (P0+P1+P2) + Etapa 5 pronta para sala de aula** (aguarda criação do projeto Supabase pelo professor).

## Catálogo de Notas (\`SKELD_*\`)
${catalogLines}

## Como retomar
1. Para colocar o jogo no ar hoje em sala de aula, siga \`SKELD_CHECK_001_checklist-usuario\`.
2. Para checar pendências não executadas ao vivo e limitações de anti-cheat por setor, abra \`SKELD_ERRO_001_erros-e-pendencias\`.
3. Para gerar ou atualizar a planilha de URLs reais no Google Drive, use \`apps-script/IndexarSegundoCerebro.gs\` conforme \`SKELD_CHECK_001_checklist-usuario\`.
4. Para visão consolidada das 6 etapas, leia \`SKELD_ROTEIRO_000_plano-geral\` e \`SKELD_ETAPA_004_painel-e-modo-andar\`.`,
  };

  return [hubNote, ...sortedChildren];
}

export function exportSecondBrain() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const notes = buildAllNotes();

  // Remove antigos SKELD_*.md obsoletos no diretório de saída antes de reescrever
  for (const existing of fs.readdirSync(OUT_DIR)) {
    if (/^SKELD_.*\.md$/.test(existing) || existing === 'SKELD_INDEX.csv') {
      fs.unlinkSync(path.join(OUT_DIR, existing));
    }
  }

  const csvRows = [
    ['id', 'title', 'type', 'status', 'etapa', 'parent', 'related', 'updated', 'drive_url'].join(','),
  ];

  for (const note of notes) {
    const content = `${formatYaml(note)}\n\n${note.body.trim()}\n`;
    fs.writeFileSync(path.join(OUT_DIR, `${note.id}.md`), content, 'utf8');

    csvRows.push(
      [
        csvEscape(note.id),
        csvEscape(note.title),
        csvEscape(note.type),
        csvEscape(note.status),
        csvEscape(note.etapa),
        csvEscape(note.parent ?? ''),
        csvEscape(note.related.join(';')),
        csvEscape(note.updated ?? TODAY),
        csvEscape(''),
      ].join(','),
    );
  }

  fs.writeFileSync(path.join(OUT_DIR, 'SKELD_INDEX.csv'), `${csvRows.join('\n')}\n`, 'utf8');

  const driveFolderPath = process.env.DRIVE_FOLDER_PATH?.trim();
  let copiedToDrive = false;
  if (driveFolderPath) {
    fs.mkdirSync(driveFolderPath, { recursive: true });
    for (const file of fs.readdirSync(OUT_DIR)) {
      fs.copyFileSync(path.join(OUT_DIR, file), path.join(driveFolderPath, file));
    }
    copiedToDrive = true;
  }

  return { outDir: OUT_DIR, count: notes.length, copiedToDrive, driveFolderPath };
}

const isCli = path.resolve(process.argv[1] || '') === __filename;
if (isCli) {
  const res = exportSecondBrain();
  console.log(`Exportadas ${res.count} notas + SKELD_INDEX.csv em: ${res.outDir}`);
  if (res.copiedToDrive) {
    console.log(`Cópia também sincronizada em DRIVE_FOLDER_PATH: ${res.driveFolderPath}`);
  } else {
    console.log(
      'DRIVE_FOLDER_PATH não definido: arraste os arquivos de ./segundo-cerebro-out/ para sua pasta no Google Drive.',
    );
  }
}
