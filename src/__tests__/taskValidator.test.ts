import { describe, expect, it } from 'vitest';
import { TASKS_CATALOG } from '../data/tasksCatalog';
import { validateLocalSabotageStep, validateLocalTaskStep } from '../dev/localAnswerKeys';
import {
  Panel2x2AnswerKey,
  validateCrossMultiply,
  validateDivisionResult,
  validateDoubleRatio,
  validateFuelRatio,
  validateImpostorShortCircuitSabotage,
  validatePanel2x2Setup,
  validateWarehouseStageA,
} from '../engine/taskValidator';

describe('Validação matemática dos painéis e motor de tarefas (com fixtures sintéticas)', () => {
  it('valida razão de combustível e rejeita proporção incorreta', () => {
    expect(validateFuelRatio('4', '16', 4, 16).ok).toBe(true);
    expect(validateFuelRatio('4', '12', 4, 16).ok).toBe(false);
    expect(validateDoubleRatio('15', '25', 15, 25).ok).toBe(true);
    expect(validateDoubleRatio('15', '30', 15, 25).ok).toBe(false);
  });

  it('valida fator de multiplicação mental no estágio A do Armazém', () => {
    expect(validateWarehouseStageA('4', '40', 4, 40).ok).toBe(true);
    expect(validateWarehouseStageA('5', '40', 4, 40).ok).toBe(false);
  });

  it('valida montagem do Painel 2×2 aceitando inversão de linhas, multiplicação cruzada e divisão', () => {
    const spec = TASKS_CATALOG.armazem_calibracao.panelSpec!;
    const key: Panel2x2AnswerKey = {
      rowA: [3, 15],
      rowB: [5, 'x'],
      crossProduct: 75,
      divisor: 3,
      expectedX: 25,
    };

    expect(
      validatePanel2x2Setup(
        { topLeft: 3, topRight: 15, bottomLeft: 5, bottomRight: 'x' },
        spec,
        key,
      ).ok,
    ).toBe(true);
    expect(
      validatePanel2x2Setup(
        { topLeft: 5, topRight: 'x', bottomLeft: 3, bottomRight: 15 },
        spec,
        key,
      ).ok,
    ).toBe(true);
    expect(validateCrossMultiply('75', key).ok).toBe(true);
    expect(validateDivisionResult('25', key).ok).toBe(true);
  });

  it('detecta curto-circuito no Teorema de Tales quando o aluno troca o andar dos fios', () => {
    const el1Spec = TASKS_CATALOG.eletrica_nivel1.panelSpec!;
    const syntheticTalesKey: Panel2x2AnswerKey = {
      rowA: [2, 3],
      rowB: [6, 'x'],
      crossProduct: 18,
      divisor: 2,
      expectedX: 9,
    };

    const curto = validatePanel2x2Setup(
      { topLeft: 2, topRight: 'x', bottomLeft: 6, bottomRight: 3 },
      el1Spec,
      syntheticTalesKey,
    );
    expect(curto.ok).toBe(false);
    expect(curto.shortCircuitDetected).toBe(true);
    expect(curto.errorCategory).toBe('montagem');

    expect(
      validateImpostorShortCircuitSabotage(
        { topLeft: 2, topRight: 'x', bottomLeft: 6, bottomRight: 3 },
        el1Spec,
        syntheticTalesKey,
      ).ok,
    ).toBe(true);
  });

  it('classifica erros de multiplicação e divisão para diagnóstico individual', () => {
    const syntheticKey: Panel2x2AnswerKey = {
      rowA: [7, 14],
      rowB: [3, 'x'],
      crossProduct: 42,
      divisor: 7,
      expectedX: 6,
    };
    expect(validateCrossMultiply('99', syntheticKey).errorCategory).toBe('multiplicacao');
    expect(validateDivisionResult('15', syntheticKey).errorCategory).toBe('divisao');
  });

  it('validação local em DEV conclui passos sem armazenar tabela estática de gabaritos', () => {
    const res = validateLocalTaskStep('motores_abastecer', 'panel_setup', {
      grid: { topLeft: 2, topRight: 12, bottomLeft: 5, bottomRight: 'x' },
    });
    expect(res.ok).toBe(true);
    expect(
      validateLocalSabotageStep('sabotage_cafeteria', 'trigger', 'triage_submit', {
        verdict: 'crewmate',
        justificationId: TASKS_CATALOG.cafeteria_falsa_proporcao.triageConfig ? 'sab_opt_dobro' : '',
      }).ok,
    ).toBe(true);
  });
});
