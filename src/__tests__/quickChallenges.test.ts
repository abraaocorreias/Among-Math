import { describe, expect, it } from 'vitest';
import modulesSql from '../../supabase/migrations/0008_quick_modules_potenciacao_radiciacao.sql?raw';
import { MODULE_METADATA, TASKS_CATALOG } from '../data/tasksCatalog';
import {
  DEV_QUICK_QUESTIONS,
  checkQuickAnswer,
  drawDevQuickChallenge,
  normalizeQuickValue,
} from '../dev/localQuickQuestions';

const QUICK_MODULES = ['potenciacao', 'radiciacao', 'pot_rad'] as const;

describe('Corretor de desafios rápidos (espelho de _check_quick_answer)', () => {
  it('aceita a resposta certa e recusa TODAS as alternativas erradas do mock DEV', () => {
    for (const q of DEV_QUICK_QUESTIONS) {
      if (q.format === 'match_pairs') {
        expect(checkQuickAnswer(q.format, q.answer, { pairs: q.answer.pairs })).toBe(true);
        const swapped = { ...q.answer.pairs };
        const [k1, k2] = Object.keys(swapped);
        [swapped[k1], swapped[k2]] = [swapped[k2], swapped[k1]];
        expect(checkQuickAnswer(q.format, q.answer, { pairs: swapped })).toBe(false);
        continue;
      }
      expect(checkQuickAnswer(q.format, q.answer, { value: q.answer.correct })).toBe(true);
      for (const opt of q.prompt.options ?? []) {
        if (opt !== q.answer.correct) {
          expect(checkQuickAnswer(q.format, q.answer, { value: opt }), `${q.id}: ${opt}`).toBe(false);
        }
      }
    }
  });

  it('normaliza vírgula decimal, espaços de milhar e caixa', () => {
    expect(normalizeQuickValue(' 1,5 ')).toBe('1.5');
    expect(normalizeQuickValue('10 000')).toBe('10000');
    expect(checkQuickAnswer('fill_number', { correct: '14' }, { value: '14.0' })).toBe(true);
    expect(checkQuickAnswer('fill_number', { correct: '14' }, { value: '' })).toBe(false);
    expect(checkQuickAnswer('pick_card', { correct: '10 000' }, { value: '10000' })).toBe(true);
  });
});

describe('Sorteio de desafios (espelho de request_quick_challenge)', () => {
  it('toda estação dos módulos rápidos tem perguntas da sua família', () => {
    for (const mod of QUICK_MODULES) {
      for (const taskId of MODULE_METADATA[mod].taskIds) {
        const task = TASKS_CATALOG[taskId];
        expect(task.kind).toBe('quick_station');
        const drawn = drawDevQuickChallenge({
          purpose: 'task',
          missionModule: mod,
          families: task.quickStation!.families,
          taskId,
        });
        expect(drawn, taskId).not.toBeNull();
        expect(task.quickStation!.families).toContain(drawn!.question.family);
        expect(drawn!.challenge.taskId).toBe(taskId);
      }
    }
  });

  it('poderes do Impostor usam perguntas-relâmpago do tópico do módulo', () => {
    const pot = drawDevQuickChallenge({ purpose: 'kill_recharge', missionModule: 'potenciacao' })!;
    expect(pot.question.tier).toBe('relampago');
    expect(pot.question.topic).toBe('potenciacao');
    const legacy = drawDevQuickChallenge({ purpose: 'sabotage_unlock', missionModule: 'aula2' })!;
    expect(legacy.question.topic).toBe('tales');
  });

  it('evita repetir pergunta já vista e nunca envia gabarito/dica no desafio', () => {
    const first = drawDevQuickChallenge({ purpose: 'task', missionModule: 'potenciacao', families: ['P1'] })!;
    const second = drawDevQuickChallenge({
      purpose: 'task',
      missionModule: 'potenciacao',
      families: ['P1'],
      excludeIds: new Set([first.question.id]),
    })!;
    expect(second.question.id).not.toBe(first.question.id);
    const payload = JSON.stringify(second.challenge);
    expect(payload).not.toMatch(/correct|hint|pairs/);
  });
});

describe('Paridade catálogo do cliente × servidor (0008)', () => {
  it('módulos rápidos têm as mesmas estações e blocos no cliente e no SQL', () => {
    for (const mod of QUICK_MODULES) {
      const rx = new RegExp(
        `when '${mod}' then[\\s\\S]*?'totalBlocks', (\\d+),[\\s\\S]*?jsonb_build_array\\(([^)]*)\\)`,
      );
      const m = rx.exec(modulesSql);
      expect(m, mod).not.toBeNull();
      const sqlIds = m![2].split(',').map((s) => s.trim().replace(/'/g, ''));
      expect(sqlIds).toEqual(MODULE_METADATA[mod].taskIds);
      expect(Number(m![1])).toBe(MODULE_METADATA[mod].totalBlocks);
    }
  });

  it('cada estação fica no mesmo setor e família no cliente e no servidor, sem gabarito', () => {
    const rows = [...modulesSql.matchAll(/\('([a-z_]+)',\s*'([a-z]+)',\s*'quick_station',\s*'(\{[^']*\})'\)/g)];
    expect(rows.length).toBe(11);
    for (const [, taskId, sector, specJson] of rows) {
      const spec = JSON.parse(specJson) as { topic: string; families: string[] };
      const task = TASKS_CATALOG[taskId];
      expect(task.sectorId, taskId).toBe(sector);
      expect(task.quickStation!.topic).toBe(spec.topic);
      expect(task.quickStation!.families).toEqual(spec.families);
      expect(JSON.stringify(spec)).not.toMatch(/correct|pairs|answer/);
      expect(JSON.stringify(task)).not.toMatch(/"correct"|"pairs"|answer_spec/);
    }
  });

  it('módulo "completa" continua só com as tasks da sequência original', () => {
    expect(MODULE_METADATA.completa.taskIds.every((id) => TASKS_CATALOG[id].kind !== 'quick_station')).toBe(true);
    expect(MODULE_METADATA.completa.taskIds).toHaveLength(11);
  });
});
