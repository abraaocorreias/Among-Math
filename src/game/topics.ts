import { TASKS_CATALOG } from '../data/tasksCatalog';

/** Temas estáveis do Cantinho Pedagógico (espelho de public._unified_topic_key — 0009). */
export type UnifiedTopicKey =
  | 'potenciacao'
  | 'radiciacao'
  | 'proporcao'
  | 'tales'
  | 'integrada'
  | 'outros';

export const UNIFIED_TOPIC_LABEL: Record<UnifiedTopicKey, string> = {
  potenciacao: 'Potenciação',
  radiciacao: 'Radiciação',
  proporcao: 'Proporção e Regra de Três',
  tales: 'Teorema de Tales',
  integrada: 'Revisão Integrada',
  outros: 'Outros desafios',
};

const QUICK_TOPICS = new Set(['potenciacao', 'radiciacao', 'proporcao', 'tales']);
const PROPORCAO_KINDS = new Set([
  'fuel_ratio',
  'false_proportion_triage',
  'warehouse_two_stage',
  'panel_2x2',
  'double_ratio',
]);

/** Mesma regra do SQL: tópico explícito > prefixo da estação > tipo do painel > texto livre. */
export function unifiedTopicKey(
  mathTopic: string | null | undefined,
  topic: string | null | undefined,
  taskId: string | null | undefined,
): UnifiedTopicKey {
  if (topic && QUICK_TOPICS.has(topic)) return topic as UnifiedTopicKey;
  if (mathTopic && QUICK_TOPICS.has(mathTopic)) return mathTopic as UnifiedTopicKey;
  if (taskId?.startsWith('pot_')) return 'potenciacao';
  if (taskId?.startsWith('rad_')) return 'radiciacao';
  if (mathTopic === 'tales_panel_2x2') return 'tales';
  if (mathTopic === 'shadows_panel_2x2' || mathTopic === 'medbay_scan') return 'integrada';
  if (mathTopic && PROPORCAO_KINDS.has(mathTopic)) return 'proporcao';
  const t = (mathTopic ?? '').toLowerCase();
  if (t.includes('integra')) return 'integrada';
  if (t.includes('tales')) return 'tales';
  if (t.includes('potenc')) return 'potenciacao';
  if (t.includes('radic') || t.includes('raiz')) return 'radiciacao';
  if (t.includes('propor') || t.includes('regra de tr')) return 'proporcao';
  return 'outros';
}

/** Tema de uma tentativa do motor local: usa o tipo do painel do catálogo (como o servidor). */
export function unifiedTopicForLog(taskId: string, mathTopic: string): UnifiedTopicKey {
  const task = TASKS_CATALOG[taskId];
  if (task?.quickStation) return task.quickStation.topic as UnifiedTopicKey;
  return unifiedTopicKey(task?.kind ?? mathTopic, null, taskId);
}
