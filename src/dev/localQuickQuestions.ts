/**
 * MOCK DEV de desafios rápidos (carregado APENAS em import.meta.env.DEV pelo protótipo local).
 * Conjunto pequeno de demonstração (ids `dev_*`), separado do banco real que vive no seed
 * privado do servidor (supabase/seed_private/, gitignored). Nunca é importado no bundle de produção.
 */
import type { QuickChallenge, QuickChallengePurpose, QuickMathTopic } from '../types/game';

export interface DevQuickQuestion {
  id: string;
  topic: QuickMathTopic;
  family: string;
  format: QuickChallenge['format'];
  tier: 'relampago' | 'normal';
  prompt: QuickChallenge['prompt'];
  answer: { correct?: string; pairs?: Record<string, string> };
  hint: string;
}

// Valores de DEMONSTRAÇÃO escolhidos de propósito FORA do banco real (verificado no Etapa 6):
// nenhuma pergunta abaixo existe em supabase/seed_private/.
export const DEV_QUICK_QUESTIONS: DevQuickQuestion[] = [
  { id: 'dev_p1_a', topic: 'potenciacao', family: 'P1', format: 'pick_card', tier: 'relampago', prompt: { text: '[DEV] Carta de Energia: quanto vale 11³?', options: ['1331', '33', '121', '1111'] }, answer: { correct: '1331' }, hint: '11³ = 11 × 11 × 11 = 1331 (não é 11 × 3 = 33).' },
  { id: 'dev_p1_b', topic: 'potenciacao', family: 'P1', format: 'pick_card', tier: 'relampago', prompt: { text: '[DEV] Carta de Energia: quanto vale 6⁴?', options: ['1296', '24', '216', '10'] }, answer: { correct: '1296' }, hint: '6⁴ = 6 × 6 × 6 × 6 = 1296 (não é 6 × 4 = 24).' },
  { id: 'dev_p2_a', topic: 'potenciacao', family: 'P2', format: 'fill_number', tier: 'normal', prompt: { text: '[DEV] Expoente Perdido: 3^? = 729. Qual é o expoente?', placeholder: '?' }, answer: { correct: '6' }, hint: '3 × 3 × 3 × 3 × 3 × 3 = 729 → 6 fatores.' },
  { id: 'dev_p3_a', topic: 'potenciacao', family: 'P3', format: 'pick_card', tier: 'normal', prompt: { text: '[DEV] Fusão de Reatores: 9⁴ · 9³ = 9^?', options: ['7', '12', '1', '81'] }, answer: { correct: '7' }, hint: 'Mesma base na multiplicação: SOMA os expoentes (4 + 3 = 7).' },
  { id: 'dev_p3_b', topic: 'potenciacao', family: 'P3', format: 'pick_card', tier: 'normal', prompt: { text: '[DEV] Fusão de Reatores: quanto vale 123⁰?', options: ['1', '0', '123', '1230'] }, answer: { correct: '1' }, hint: 'Todo número (≠ 0) elevado a 0 vale 1.' },
  { id: 'dev_p4_a', topic: 'potenciacao', family: 'P4', format: 'eject_false', tier: 'relampago', prompt: { text: '[DEV] Ejetar o Erro: toque na igualdade FALSA.', options: ['11² = 121', '4⁰ = 1', '6² = 12', '10³ = 1 000'] }, answer: { correct: '6² = 12' }, hint: '6² = 6 × 6 = 36, não 6 × 2.' },
  { id: 'dev_p5_a', topic: 'potenciacao', family: 'P5', format: 'pick_card', tier: 'relampago', prompt: { text: '[DEV] Distância Estelar: 10¹¹ km é igual a…', options: ['100 000 000 000', '110', '10 000 000 000', '1 000 000 000 000'] }, answer: { correct: '100 000 000 000' }, hint: '10¹¹ é 1 seguido de 11 zeros: 100 000 000 000.' },
  { id: 'dev_p6_a', topic: 'potenciacao', family: 'P6', format: 'compare', tier: 'normal', prompt: { text: '[DEV] Comparador de Escudos: qual sinal completa?', lhs: '2⁸', rhs: '4⁴', options: ['>', '<', '='] }, answer: { correct: '=' }, hint: '2⁸ = 256 e 4⁴ = 256, então são iguais.' },
  { id: 'dev_r1_a', topic: 'radiciacao', family: 'R1', format: 'pick_card', tier: 'relampago', prompt: { text: '[DEV] Raiz Exata: quanto vale √1024?', options: ['32', '512', '31', '34'] }, answer: { correct: '32' }, hint: '√1024 = 32, porque 32 × 32 = 1024 (não é 1024 ÷ 2).' },
  { id: 'dev_r1f_a', topic: 'radiciacao', family: 'R1F', format: 'fill_number', tier: 'normal', prompt: { text: '[DEV] Núcleo do Reator: digite √900.', placeholder: '?' }, answer: { correct: '30' }, hint: '30 × 30 = 900.' },
  { id: 'dev_r2_a', topic: 'radiciacao', family: 'R2', format: 'square_side', tier: 'normal', prompt: { text: '[DEV] Painel Quadrado: a área é 1600 m². Quanto mede o lado?', area: 1600, unit: 'm' }, answer: { correct: '40' }, hint: 'Área = lado × lado. 40 × 40 = 1600.' },
  { id: 'dev_r3_a', topic: 'radiciacao', family: 'R3', format: 'match_pairs', tier: 'normal', prompt: { text: '[DEV] Pareamento: ligue cada área à sua raiz.', left: ['676', '784', '961'], right: ['26', '28', '31'] }, answer: { pairs: { '676': '26', '784': '28', '961': '31' } }, hint: '√676 = 26 · √784 = 28 · √961 = 31' },
  { id: 'dev_r4_a', topic: 'radiciacao', family: 'R4', format: 'eject_false', tier: 'normal', prompt: { text: '[DEV] Ejetar o Erro: toque na raiz FALSA.', options: ['√900 = 30', '√1600 = 80', '√2500 = 50', '√3600 = 60'] }, answer: { correct: '√1600 = 80' }, hint: '√1600 = 40, porque 40 × 40 = 1600.' },
  { id: 'dev_q1_a', topic: 'proporcao', family: 'Q1', format: 'pick_card', tier: 'relampago', prompt: { text: '[DEV] Proporção relâmpago: 7 está para 21 assim como 13 está para…', options: ['39', '27', '26', '91'] }, answer: { correct: '39' }, hint: 'De 7 para 21 multiplicamos por 3; 13 × 3 = 39.' },
  { id: 'dev_t1_a', topic: 'tales', family: 'T1', format: 'pick_card', tier: 'relampago', prompt: { text: '[DEV] Tales relâmpago: se 7/21 = 9/x, quanto vale x?', options: ['27', '23', '63', '30'] }, answer: { correct: '27' }, hint: 'Mesma razão: 21 ÷ 7 = 3, então x = 9 × 3 = 27.' },
];

/** Mesma normalização do servidor (_normalize_quick_value). */
export function normalizeQuickValue(value: string | null | undefined): string {
  return String(value ?? '')
    .replace(/,/g, '.')
    .replace(/\s+/g, '')
    .toLowerCase();
}

/** Mesmo corretor do servidor (_check_quick_answer). */
export function checkQuickAnswer(
  format: QuickChallenge['format'],
  answer: DevQuickQuestion['answer'],
  given: { value?: string; pairs?: Record<string, string> },
): boolean {
  if (format === 'match_pairs') {
    const expected = answer.pairs ?? {};
    const got = given.pairs ?? {};
    const keys = Object.keys(expected);
    return keys.length === Object.keys(got).length && keys.every((k) => got[k] === expected[k]);
  }
  const g = normalizeQuickValue(given.value);
  const e = normalizeQuickValue(answer.correct);
  if (!g || !e) return false;
  if (g === e) return true;
  const num = /^-?\d+(\.\d+)?$/;
  return num.test(g) && num.test(e) && Math.abs(Number(g) - Number(e)) < 0.0001;
}

const MODULE_TOPICS: Record<string, QuickMathTopic[]> = {
  potenciacao: ['potenciacao'],
  radiciacao: ['radiciacao'],
  pot_rad: ['potenciacao', 'radiciacao'],
  aula1: ['proporcao'],
  aula2: ['tales'],
};

function shuffled<T>(arr: T[], random: () => number): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/**
 * Sorteia um desafio DEV com as mesmas regras do servidor:
 * - estação (purpose 'task'): famílias da estação;
 * - poderes do Impostor: nível relâmpago do tópico do módulo (com fallback).
 */
export function drawDevQuickChallenge(params: {
  purpose: QuickChallengePurpose;
  missionModule: string;
  families?: string[];
  taskId?: string | null;
  excludeIds?: Set<string>;
  now?: number;
  random?: () => number;
}): { challenge: QuickChallenge; question: DevQuickQuestion } | null {
  const random = params.random ?? Math.random;
  const exclude = params.excludeIds ?? new Set<string>();
  let pool: DevQuickQuestion[];
  if (params.purpose === 'task') {
    pool = DEV_QUICK_QUESTIONS.filter((q) => params.families?.includes(q.family));
  } else {
    const topics = MODULE_TOPICS[params.missionModule] ?? ['proporcao', 'tales'];
    pool = DEV_QUICK_QUESTIONS.filter((q) => q.tier === 'relampago' && topics.includes(q.topic));
    if (pool.length === 0) pool = DEV_QUICK_QUESTIONS.filter((q) => q.tier === 'relampago');
  }
  const fresh = pool.filter((q) => !exclude.has(q.id));
  const source = fresh.length > 0 ? fresh : pool;
  if (source.length === 0) return null;
  const question = source[Math.floor(random() * source.length)];
  const prompt = { ...question.prompt };
  if (Array.isArray(prompt.options)) prompt.options = shuffled(prompt.options, random);
  if (Array.isArray(prompt.right)) prompt.right = shuffled(prompt.right, random);
  return {
    question,
    challenge: {
      challengeId: `dev_ch_${question.id}_${Math.floor(random() * 1e9).toString(36)}`,
      purpose: params.purpose,
      taskId: params.taskId ?? null,
      topic: question.topic,
      format: question.format,
      prompt,
      expiresAt: (params.now ?? Date.now()) + 90_000,
    },
  };
}
