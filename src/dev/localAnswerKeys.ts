/**
 * Motor de validação EXCLUSIVO do protótipo local (import.meta.env.DEV).
 * Calcula chaves dinamicamente a partir das especificações públicas apenas para permitir
 * testar o fluxo sem Supabase durante o desenvolvimento; NÃO é incluído no bundle de produção.
 */
import { SABOTAGES_CATALOG, TASKS_CATALOG } from '../data/tasksCatalog';
import {
  Panel2x2AnswerKey,
  Panel2x2Grid,
  validateCrossMultiply,
  validateDivisionResult,
  validateDoubleRatio,
  validateFuelRatio,
  validateImpostorShortCircuitSabotage,
  validatePanel2x2Setup,
  validateWarehouseStageA,
} from '../engine/taskValidator';
import { Panel2x2Spec, SabotageId, StepValidationResult, TalesDiagramSpec } from '../types/game';

function derivePanelKey(
  panelSpec: Panel2x2Spec,
  talesDiagram?: TalesDiagramSpec,
): Panel2x2AnswerKey {
  let rowA: [number | 'x', number | 'x'];
  let rowB: [number | 'x', number | 'x'];

  if (talesDiagram) {
    rowA = [talesDiagram.leftTop, talesDiagram.rightTop];
    rowB = [talesDiagram.leftBottom, talesDiagram.rightBottom];
  } else {
    const [t0, t1, t2, t3] = panelSpec.availableTokens;
    rowA = [t0, t1];
    rowB = [t2, t3];
  }

  const d1 = rowA[0] !== 'x' && rowB[1] !== 'x' ? Number(rowA[0]) * Number(rowB[1]) : null;
  const d2 = rowA[1] !== 'x' && rowB[0] !== 'x' ? Number(rowA[1]) * Number(rowB[0]) : null;
  const crossProduct = d1 ?? d2 ?? 0;

  let divisor = 1;
  if (rowA[0] === 'x') divisor = Number(rowB[1]);
  else if (rowA[1] === 'x') divisor = Number(rowB[0]);
  else if (rowB[0] === 'x') divisor = Number(rowA[1]);
  else divisor = Number(rowA[0]);

  return {
    rowA,
    rowB,
    crossProduct,
    divisor,
    expectedX: crossProduct / divisor,
  };
}

export function validateLocalTaskStep(
  taskId: string,
  step: string,
  payload: Record<string, unknown>,
): StepValidationResult {
  const task = TASKS_CATALOG[taskId];
  if (!task) return { ok: false, message: 'Tarefa desconhecida.' };

  if (taskId === 'cafeteria_combustivel' && step === 'fuel_submit' && task.fuelConfig) {
    const { crystalBase, waterBase, targetCrystalsA, targetCrystalsB } = task.fuelConfig;
    const expectedA = (targetCrystalsA * waterBase) / crystalBase;
    const expectedB = (targetCrystalsB * waterBase) / crystalBase;
    const res = validateFuelRatio(
      String(payload.waterA ?? ''),
      String(payload.waterB ?? ''),
      expectedA,
      expectedB,
    );
    return { ...res, completed: res.ok };
  }

  if (taskId === 'cafeteria_falsa_proporcao' && step === 'triage_submit' && task.triageConfig) {
    const targetChoice = task.triageConfig.justifications[0]?.id;
    const ok =
      payload.verdict === 'impostor' &&
      payload.justificationId === targetChoice;
    return ok
      ? { ok: true, completed: true, message: 'Falsa proporção identificada!' }
      : {
          ok: false,
          completed: false,
          errorCategory: 'conceito',
          message: 'Avalie se idade e número da bota crescem na mesma proporção e escolha a justificativa certa.',
        };
  }

  if (
    taskId === 'armazem_calibracao' &&
    step === 'warehouse_stage_a' &&
    task.warehouseStageAConfig
  ) {
    const cfg = task.warehouseStageAConfig;
    const expectedFactor = cfg.bottomLeft / cfg.topLeft;
    const expectedBottomRight = cfg.topRight * expectedFactor;
    const res = validateWarehouseStageA(
      String(payload.factor ?? ''),
      String(payload.pilhas ?? ''),
      expectedFactor,
      expectedBottomRight,
    );
    return { ...res, completed: false };
  }

  if (taskId === 'medbay_scan' && step === 'medbay_scan1' && task.medbayScans?.[0]?.doubleRatio) {
    const dr = task.medbayScans[0].doubleRatio;
    const res = validateDoubleRatio(
      String(payload.valA ?? ''),
      String(payload.valB ?? ''),
      dr.basePerUnit * dr.qtyA,
      dr.basePerUnit * dr.qtyB,
    );
    return { ...res, completed: false };
  }

  let spec = task.panelSpec;
  let talesSpec = task.talesDiagram;
  let isFinalMedbay = false;

  if (taskId === 'medbay_scan') {
    const idx = Number(payload.scanIndex ?? -1);
    const scanDef = task.medbayScans?.[idx];
    spec = scanDef?.panelSpec;
    talesSpec = scanDef?.talesDiagram;
    isFinalMedbay = idx === 2;
  }

  if (!spec) return { ok: false, message: 'Etapa inválida.' };
  const key = derivePanelKey(spec, talesSpec);

  if (step === 'panel_setup') {
    return {
      ...validatePanel2x2Setup(payload.grid as Panel2x2Grid, spec, key),
      completed: false,
    };
  }
  if (step === 'panel_multiply') {
    return {
      ...validateCrossMultiply(String(payload.value ?? ''), key),
      completed: false,
    };
  }
  if (step === 'panel_divide') {
    const res = validateDivisionResult(String(payload.value ?? ''), key);
    return {
      ...res,
      completed: res.ok && (taskId !== 'medbay_scan' || isFinalMedbay),
    };
  }

  return { ok: false, message: 'Etapa não reconhecida.' };
}

export function validateLocalSabotageStep(
  sabotageId: SabotageId,
  mode: 'trigger' | 'resolve',
  step: string,
  payload: Record<string, unknown>,
): StepValidationResult {
  const sab = SABOTAGES_CATALOG[sabotageId];
  if (sabotageId === 'sabotage_cafeteria' && sab.triageConfig) {
    const firstId = sab.triageConfig.justifications[0]?.id;
    const secondId = sab.triageConfig.justifications[1]?.id;
    if (mode === 'trigger') {
      const ok = payload.verdict === 'crewmate' && payload.justificationId === secondId;
      return ok
        ? { ok: true, completed: true, message: 'Sabotagem armada!' }
        : {
            ok: false,
            errorCategory: 'conceito',
            message: 'Para sabotar como Impostor, aprove a afirmação falsa fingindo que é Tripulante.',
          };
    }
    const ok = payload.verdict === 'impostor' && payload.justificationId === firstId;
    return ok
      ? { ok: true, completed: true, message: 'Sabotagem desarmada!' }
      : {
          ok: false,
          errorCategory: 'conceito',
          message: 'Identifique o erro como Impostor e escolha a justificativa matemática correta.',
        };
  }

  if (!sab.panelSpec) return { ok: false, message: 'Sabotagem inválida.' };
  const key = derivePanelKey(sab.panelSpec, sab.talesDiagram);

  if (mode === 'trigger' && step === 'panel_setup') {
    const res = validateImpostorShortCircuitSabotage(
      payload.grid as Panel2x2Grid,
      sab.panelSpec,
      key,
    );
    return { ...res, completed: res.ok };
  }
  if (step === 'panel_setup') {
    return {
      ...validatePanel2x2Setup(payload.grid as Panel2x2Grid, sab.panelSpec, key),
      completed: false,
    };
  }
  if (step === 'panel_multiply') {
    return {
      ...validateCrossMultiply(String(payload.value ?? ''), key),
      completed: false,
    };
  }
  if (step === 'panel_divide') {
    const res = validateDivisionResult(String(payload.value ?? ''), key);
    return { ...res, completed: res.ok };
  }
  return { ok: false, message: 'Etapa inválida.' };
}
