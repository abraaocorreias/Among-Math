import { describe, expect, it } from 'vitest';
import unifiedSql from '../../supabase/migrations/0009_unified_topics_telao.sql?raw';
import { TASKS_CATALOG } from '../data/tasksCatalog';
import { UNIFIED_TOPIC_LABEL, unifiedTopicForLog, unifiedTopicKey } from '../game/topics';

// Mesma tabela do bloco 17 do test:sql (PGlite) — garante paridade cliente × servidor
const CASES: Array<[string, string | null, string, string]> = [
  ['fuel_ratio', null, 'cafeteria_combustivel', 'proporcao'],
  ['false_proportion_triage', null, 'cafeteria_falsa_proporcao', 'proporcao'],
  ['warehouse_two_stage', null, 'armazem_calibracao', 'proporcao'],
  ['panel_2x2', null, 'motores_abastecer', 'proporcao'],
  ['tales_panel_2x2', null, 'eletrica_nivel1', 'tales'],
  ['shadows_panel_2x2', null, 'comunicacoes_sombras', 'integrada'],
  ['medbay_scan', null, 'medbay_scan', 'integrada'],
  ['pick_card', 'potenciacao', 'quick:imp:p1_001', 'potenciacao'],
  ['pot_cartas_energia', 'potenciacao', 'pot_cartas_energia', 'potenciacao'],
  ['rad_raiz_exata', null, 'rad_raiz_exata', 'radiciacao'],
  ['Teorema de Tales', null, 'x', 'tales'],
  ['Integração: Tales + Proporção', null, 'x', 'integrada'],
  ['algo_novo', null, 'x', 'outros'],
];

describe('tema unificado do Cantinho Pedagógico (0009)', () => {
  it('cliente segue a mesma tabela do SQL', () => {
    for (const [mt, tp, tid, expected] of CASES) {
      expect(unifiedTopicKey(mt, tp, tid)).toBe(expected);
    }
  });

  it('rótulos do cliente são os mesmos do servidor', () => {
    for (const label of Object.values(UNIFIED_TOPIC_LABEL)) {
      expect(unifiedSql).toContain(`'${label}'`);
    }
  });

  it('toda task do catálogo cai num dos 5 temas (nunca "outros")', () => {
    for (const task of Object.values(TASKS_CATALOG)) {
      expect(unifiedTopicForLog(task.id, task.mathTopic)).not.toBe('outros');
    }
  });
});
