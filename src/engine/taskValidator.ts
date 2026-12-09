import { ErrorCategory, Panel2x2Spec } from '../types/game';

export type CellToken = number | 'x' | null;

export interface Panel2x2Grid {
  topLeft: CellToken;
  topRight: CellToken;
  bottomLeft: CellToken;
  bottomRight: CellToken;
}

export interface Panel2x2AnswerKey {
  rowA: [number | 'x', number | 'x'];
  rowB: [number | 'x', number | 'x'];
  crossProduct: number;
  divisor: number;
  expectedX: number;
}

export interface ValidationFeedback {
  ok: boolean;
  message: string;
  errorCategory?: ErrorCategory;
  shortCircuitDetected?: boolean;
  crossProduct?: number;
  divisor?: number;
}

function sameToken(a: CellToken, b: number | 'x'): boolean {
  return a === b;
}

/**
 * Valida a montagem do Painel de Calibração 2x2 contra o gabarito recebido pelo servidor/DEV.
 * - Aceita [rowA; rowB] e [rowB; rowA].
 * - Em Teorema de Tales (`isTalesParallelFloors`), detecta inversão de andares sinalizando curto-circuito.
 */
export function validatePanel2x2Setup(
  grid: Panel2x2Grid,
  spec: Pick<Panel2x2Spec, 'leftColHeader' | 'rightColHeader' | 'isTalesParallelFloors'>,
  key: Pick<Panel2x2AnswerKey, 'rowA' | 'rowB'>,
): ValidationFeedback {
  const { topLeft, topRight, bottomLeft, bottomRight } = grid;
  if (
    topLeft === null ||
    topRight === null ||
    bottomLeft === null ||
    bottomRight === null
  ) {
    return {
      ok: false,
      errorCategory: 'montagem',
      message: 'Preencha todas as 4 células do Painel 2×2 antes de avançar.',
    };
  }

  const orderNormal =
    sameToken(topLeft, key.rowA[0]) &&
    sameToken(topRight, key.rowA[1]) &&
    sameToken(bottomLeft, key.rowB[0]) &&
    sameToken(bottomRight, key.rowB[1]);

  const orderSwappedRows =
    sameToken(topLeft, key.rowB[0]) &&
    sameToken(topRight, key.rowB[1]) &&
    sameToken(bottomLeft, key.rowA[0]) &&
    sameToken(bottomRight, key.rowA[1]);

  if (orderNormal || orderSwappedRows) {
    return {
      ok: true,
      message: 'Painel 2×2 montado corretamente! Agora cruze a diagonal cheia.',
    };
  }

  if (spec.isTalesParallelFloors) {
    const leftColumnMatches =
      (sameToken(topLeft, key.rowA[0]) && sameToken(bottomLeft, key.rowB[0])) ||
      (sameToken(topLeft, key.rowB[0]) && sameToken(bottomLeft, key.rowA[0]));
    const rightColumnMatches =
      (sameToken(topRight, key.rowA[1]) && sameToken(bottomRight, key.rowB[1])) ||
      (sameToken(topRight, key.rowB[1]) && sameToken(bottomRight, key.rowA[1]));

    if (leftColumnMatches && rightColumnMatches) {
      return {
        ok: false,
        errorCategory: 'montagem',
        shortCircuitDetected: true,
        message:
          'Curto-circuito! Você ligou o andar de cima de um fio com o andar de baixo do outro. Os números da mesma faixa paralela precisam ficar na mesma linha!',
      };
    }

    return {
      ok: false,
      errorCategory: 'montagem',
      shortCircuitDetected: true,
      message: `Curto-circuito na montagem: mantenha "${spec.leftColHeader}" na coluna esquerda, "${spec.rightColHeader}" na coluna direita e cada andar paralelo na mesma linha.`,
    };
  }

  return {
    ok: false,
    errorCategory: 'montagem',
    message: `Confira os slots: "${spec.leftColHeader}" embaixo de "${spec.leftColHeader}" na coluna esquerda; "${spec.rightColHeader}" na coluna direita, com pares correspondentes na mesma linha.`,
  };
}

export function validateImpostorShortCircuitSabotage(
  grid: Panel2x2Grid,
  spec: Pick<Panel2x2Spec, 'leftColHeader' | 'rightColHeader' | 'isTalesParallelFloors'>,
  key: Pick<Panel2x2AnswerKey, 'rowA' | 'rowB'>,
): ValidationFeedback {
  const { topLeft, topRight, bottomLeft, bottomRight } = grid;
  if (
    topLeft === null ||
    topRight === null ||
    bottomLeft === null ||
    bottomRight === null
  ) {
    return {
      ok: false,
      errorCategory: 'montagem',
      message: 'Preencha as 4 células para provocar o curto-circuito.',
    };
  }
  const setupCheck = validatePanel2x2Setup(grid, spec, key);
  if (setupCheck.ok) {
    return {
      ok: false,
      errorCategory: 'conceito',
      message:
        'Assim você consertou o painel! Para sabotar como Impostor, misture os andares (ex.: deixe a coluna direita invertida).',
    };
  }
  return {
    ok: true,
    shortCircuitDetected: true,
    message: 'Curto-circuito armado! Sabotagem pronta para disparar na Elétrica.',
  };
}

export function validateCrossMultiply(
  rawValue: string,
  key: Pick<Panel2x2AnswerKey, 'crossProduct' | 'divisor'>,
): ValidationFeedback {
  const parsed = Number(rawValue.trim().replace(',', '.'));
  if (!Number.isFinite(parsed) || rawValue.trim() === '') {
    return {
      ok: false,
      errorCategory: 'multiplicacao',
      message: 'Digite um número válido para o produto da diagonal cheia.',
    };
  }
  if (Math.abs(parsed - key.crossProduct) < 1e-6) {
    return {
      ok: true,
      crossProduct: key.crossProduct,
      divisor: key.divisor,
      message: `Produto correto (${key.crossProduct})! Agora divida pelo termo isolado (${key.divisor}).`,
    };
  }
  return {
    ok: false,
    errorCategory: 'multiplicacao',
    message:
      'Confira a multiplicação: cruze apenas os dois números da diagonal que não tem o x.',
  };
}

export function validateDivisionResult(
  rawValue: string,
  key: Pick<Panel2x2AnswerKey, 'crossProduct' | 'divisor' | 'expectedX'>,
): ValidationFeedback {
  const parsed = Number(rawValue.trim().replace(',', '.'));
  if (!Number.isFinite(parsed) || rawValue.trim() === '') {
    return {
      ok: false,
      errorCategory: 'divisao',
      message: 'Digite o código numérico de liberação.',
    };
  }
  if (Math.abs(parsed - key.expectedX) < 1e-6) {
    return {
      ok: true,
      message: `Código ${key.expectedX} confirmado! Painel calibrado.`,
    };
  }
  return {
    ok: false,
    errorCategory: 'divisao',
    message: `Confira a divisão: pegue ${key.crossProduct} e divida pelo termo isolado na diagonal do x (${key.divisor}).`,
  };
}

export function validateFuelRatio(
  waterAStr: string,
  waterBStr: string,
  expectedA: number,
  expectedB: number,
): ValidationFeedback {
  const a = Number(waterAStr.trim().replace(',', '.'));
  const b = Number(waterBStr.trim().replace(',', '.'));
  if (
    !Number.isFinite(a) ||
    !Number.isFinite(b) ||
    waterAStr.trim() === '' ||
    waterBStr.trim() === ''
  ) {
    return {
      ok: false,
      errorCategory: 'multiplicacao',
      message: 'Preencha as duas quantidades de água pura em galões.',
    };
  }
  if (Math.abs(a - expectedA) < 1e-6 && Math.abs(b - expectedB) < 1e-6) {
    return {
      ok: true,
      message: 'Combustível misturado na proporção exata (1:3)!',
    };
  }
  return {
    ok: false,
    errorCategory: 'multiplicacao',
    message:
      'Lembre-se da proporção: se o cristal multiplica por um fator, a água pura multiplica pelo mesmo fator.',
  };
}

export function validateWarehouseStageA(
  factorStr: string,
  pilhasStr: string,
  expectedFactor: number,
  expectedPilhas: number,
): ValidationFeedback {
  const factor = Number(factorStr.trim().replace(',', '.'));
  const pilhas = Number(pilhasStr.trim().replace(',', '.'));
  if (
    !Number.isFinite(factor) ||
    !Number.isFinite(pilhas) ||
    factorStr.trim() === '' ||
    pilhasStr.trim() === ''
  ) {
    return {
      ok: false,
      errorCategory: 'multiplicacao',
      message: 'Informe o fator multiplicativo e o total de pilhas.',
    };
  }
  if (
    Math.abs(factor - expectedFactor) < 1e-6 &&
    Math.abs(pilhas - expectedPilhas) < 1e-6
  ) {
    return {
      ok: true,
      message: 'Painel A calibrado! Agora ative o Painel 2×2 (Regra da Cruz).',
    };
  }
  return {
    ok: false,
    errorCategory: 'multiplicacao',
    message:
      'De 2 para 6 caixas, multiplicamos por quanto? Aplique o mesmo fator em 14 pilhas.',
  };
}

export function validateDoubleRatio(
  valAStr: string,
  valBStr: string,
  expectedA: number,
  expectedB: number,
): ValidationFeedback {
  const a = Number(valAStr.trim().replace(',', '.'));
  const b = Number(valBStr.trim().replace(',', '.'));
  if (
    !Number.isFinite(a) ||
    !Number.isFinite(b) ||
    valAStr.trim() === '' ||
    valBStr.trim() === ''
  ) {
    return {
      ok: false,
      errorCategory: 'multiplicacao',
      message: 'Preencha os dois valores de cristais de O₂.',
    };
  }
  if (Math.abs(a - expectedA) < 1e-6 && Math.abs(b - expectedB) < 1e-6) {
    return {
      ok: true,
      message: 'Scan 1 aprovado!',
    };
  }
  return {
    ok: false,
    errorCategory: 'multiplicacao',
    message: 'Cada cápsula tem 4 cristais de O₂. Multiplique pela quantidade de cápsulas.',
  };
}
