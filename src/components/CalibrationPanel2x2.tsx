import { useState } from 'react';
import { AlertTriangle, CheckCircle2, Loader2, RotateCcw, Zap } from 'lucide-react';
import { GAME_ASSETS } from '../data/assets';
import { CellToken, Panel2x2Grid } from '../engine/taskValidator';
import { ErrorCategory, Panel2x2Spec, StepValidationResult } from '../types/game';

interface CalibrationPanel2x2Props {
  spec: Panel2x2Spec;
  impostorShortCircuitMode?: boolean;
  onValidateStep: (
    step: 'panel_setup' | 'panel_multiply' | 'panel_divide',
    payload: Record<string, unknown>,
  ) => Promise<StepValidationResult>;
  onAttemptError?: (errorCategory: ErrorCategory, shortCircuit?: boolean) => void;
  onSolved: () => void;
}

type StepStage = 'montagem' | 'multiplicacao' | 'divisao' | 'concluido';

export function CalibrationPanel2x2({
  spec,
  impostorShortCircuitMode = false,
  onValidateStep,
  onAttemptError,
  onSolved,
}: CalibrationPanel2x2Props) {
  const [grid, setGrid] = useState<Panel2x2Grid>({
    topLeft: null,
    topRight: null,
    bottomLeft: null,
    bottomRight: null,
  });
  const [selectedTokenIndex, setSelectedTokenIndex] = useState<number | null>(null);
  const [stage, setStage] = useState<StepStage>('montagem');
  const [multiplyInput, setMultiplyInput] = useState('');
  const [divisionInput, setDivisionInput] = useState('');
  const [verifiedCrossProduct, setVerifiedCrossProduct] = useState<number | null>(null);
  const [verifiedDivisor, setVerifiedDivisor] = useState<number | null>(null);
  const [isVerifying, setIsVerifying] = useState(false);
  const [feedback, setFeedback] = useState<{
    tone: 'info' | 'warning' | 'danger' | 'success';
    text: string;
  } | null>(null);

  const [cellTokenIdx, setCellTokenIdx] = useState<
    Record<keyof Panel2x2Grid, number | null>
  >({
    topLeft: null,
    topRight: null,
    bottomLeft: null,
    bottomRight: null,
  });

  const usedIndices = new Set(
    Object.values(cellTokenIdx).filter((v): v is number => v !== null),
  );

  function handleCellClick(cell: keyof Panel2x2Grid) {
    if (stage !== 'montagem' || isVerifying) return;

    if (selectedTokenIndex === null) {
      if (grid[cell] !== null) {
        setGrid((prev) => ({ ...prev, [cell]: null }));
        setCellTokenIdx((prev) => ({ ...prev, [cell]: null }));
      }
      return;
    }

    const token = spec.availableTokens[selectedTokenIndex];
    const nextIdxMap = { ...cellTokenIdx };
    const nextGrid = { ...grid };
    (Object.keys(nextIdxMap) as Array<keyof Panel2x2Grid>).forEach((k) => {
      if (nextIdxMap[k] === selectedTokenIndex) {
        nextIdxMap[k] = null;
        nextGrid[k] = null;
      }
    });

    nextIdxMap[cell] = selectedTokenIndex;
    nextGrid[cell] = token;
    setCellTokenIdx(nextIdxMap);
    setGrid(nextGrid);
    setSelectedTokenIndex(null);
    setFeedback(null);
  }

  function handleClearGrid() {
    if (stage !== 'montagem' || isVerifying) return;
    setGrid({ topLeft: null, topRight: null, bottomLeft: null, bottomRight: null });
    setCellTokenIdx({
      topLeft: null,
      topRight: null,
      bottomLeft: null,
      bottomRight: null,
    });
    setSelectedTokenIndex(null);
    setFeedback(null);
  }

  async function handleVerifySetup() {
    setIsVerifying(true);
    try {
      const res = await onValidateStep('panel_setup', { grid });
      if (!res.ok) {
        onAttemptError?.(res.errorCategory ?? 'montagem', res.shortCircuitDetected);
        setFeedback({
          tone: res.shortCircuitDetected ? 'danger' : 'warning',
          text: res.message,
        });
        return;
      }

      if (impostorShortCircuitMode) {
        setStage('concluido');
        setFeedback({ tone: 'success', text: res.message });
        onSolved();
        return;
      }

      setStage('multiplicacao');
      setFeedback({ tone: 'info', text: res.message });
    } finally {
      setIsVerifying(false);
    }
  }

  async function handleVerifyMultiply(e: React.FormEvent) {
    e.preventDefault();
    setIsVerifying(true);
    try {
      const res = await onValidateStep('panel_multiply', { value: multiplyInput });
      if (!res.ok) {
        onAttemptError?.(res.errorCategory ?? 'multiplicacao');
        setFeedback({ tone: 'warning', text: res.message });
        return;
      }
      setVerifiedCrossProduct(res.crossProduct ?? null);
      setVerifiedDivisor(res.divisor ?? null);
      setStage('divisao');
      setFeedback({ tone: 'info', text: res.message });
    } finally {
      setIsVerifying(false);
    }
  }

  async function handleVerifyDivision(e: React.FormEvent) {
    e.preventDefault();
    setIsVerifying(true);
    try {
      const res = await onValidateStep('panel_divide', { value: divisionInput });
      if (!res.ok) {
        onAttemptError?.(res.errorCategory ?? 'divisao');
        setFeedback({ tone: 'warning', text: res.message });
        return;
      }
      setStage('concluido');
      setFeedback({ tone: 'success', text: res.message });
      onSolved();
    } finally {
      setIsVerifying(false);
    }
  }

  const fmtCell = (val: CellToken) => (val === null ? '?' : String(val));

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 8,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <strong style={{ fontSize: '0.96rem', color: '#00E5FF' }}>
            Painel de Calibração 2×2{' '}
            {impostorShortCircuitMode ? '(Modo Sabotagem: provocar curto-circuito)' : ''}
          </strong>
          <div className="task-led-bar" aria-label="Status das etapas do painel">
            <span
              className={`task-led ${
                feedback?.tone === 'danger' && stage === 'montagem'
                  ? 'error'
                  : stage === 'montagem'
                    ? 'active'
                    : 'done'
              }`}
              title="Etapa 1: Montagem"
            />
            <span
              className={`task-led ${
                feedback?.tone === 'danger' && stage === 'multiplicacao'
                  ? 'error'
                  : stage === 'multiplicacao'
                    ? 'active'
                    : stage === 'divisao' || stage === 'concluido'
                      ? 'done'
                      : ''
              }`}
              title="Etapa 2: Cruz"
            />
            <span
              className={`task-led ${
                feedback?.tone === 'danger' && stage === 'divisao'
                  ? 'error'
                  : stage === 'divisao'
                    ? 'active'
                    : stage === 'concluido'
                      ? 'done'
                      : ''
              }`}
              title="Etapa 3: Divisão"
            />
          </div>
        </div>
        {stage === 'montagem' && (
          <button type="button" className="btn btn-sm" onClick={handleClearGrid} disabled={isVerifying}>
            <RotateCcw size={14} /> Limpar slots
          </button>
        )}
      </div>

      {stage === 'montagem' && (
        <div>
          <p style={{ margin: '0 0 8px', fontSize: '0.86rem', color: '#A5B4D4' }}>
            1) Toque em uma ficha abaixo e depois toque na célula do painel (toque em uma célula preenchida para remover):
          </p>
          <div className="panel2x2-tokens">
            {spec.availableTokens.map((tok, idx) => {
              const isSelected = selectedTokenIndex === idx;
              const isUsed = usedIndices.has(idx);
              return (
                <button
                  key={`${tok}_${idx}`}
                  type="button"
                  disabled={isVerifying}
                  className={`token-chip ${isSelected ? 'selected' : ''} ${isUsed ? 'used' : ''}`}
                  onClick={() => setSelectedTokenIndex(isSelected ? null : idx)}
                >
                  {String(tok)}
                </button>
              );
            })}
          </div>
        </div>
      )}

      <table className="panel2x2-table" aria-label="Tabela Painel 2 por 2">
        <thead>
          <tr>
            {spec.rowLabels && <th className="row-label-cell">Referência</th>}
            <th>{spec.leftColHeader}</th>
            <th>{spec.rightColHeader}</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            {spec.rowLabels && <td className="row-label-cell">{spec.rowLabels[0]}</td>}
            <td>
              <button
                type="button"
                className={`slot-cell-btn ${stage !== 'montagem' ? 'locked' : grid.topLeft !== null ? 'filled' : ''}`}
                onClick={() => handleCellClick('topLeft')}
                disabled={stage !== 'montagem' || isVerifying}
              >
                {fmtCell(grid.topLeft)}
              </button>
            </td>
            <td>
              <button
                type="button"
                className={`slot-cell-btn ${stage !== 'montagem' ? 'locked' : grid.topRight !== null ? 'filled' : ''}`}
                onClick={() => handleCellClick('topRight')}
                disabled={stage !== 'montagem' || isVerifying}
              >
                {fmtCell(grid.topRight)}
              </button>
            </td>
          </tr>
          <tr>
            {spec.rowLabels && <td className="row-label-cell">{spec.rowLabels[1]}</td>}
            <td>
              <button
                type="button"
                className={`slot-cell-btn ${stage !== 'montagem' ? 'locked' : grid.bottomLeft !== null ? 'filled' : ''}`}
                onClick={() => handleCellClick('bottomLeft')}
                disabled={stage !== 'montagem' || isVerifying}
              >
                {fmtCell(grid.bottomLeft)}
              </button>
            </td>
            <td>
              <button
                type="button"
                className={`slot-cell-btn ${stage !== 'montagem' ? 'locked' : grid.bottomRight !== null ? 'filled' : ''}`}
                onClick={() => handleCellClick('bottomRight')}
                disabled={stage !== 'montagem' || isVerifying}
              >
                {fmtCell(grid.bottomRight)}
              </button>
            </td>
          </tr>
        </tbody>
      </table>

      {stage === 'montagem' && (
        <button
          type="button"
          className={`btn ${impostorShortCircuitMode ? 'btn-danger' : 'btn-primary'}`}
          disabled={isVerifying}
          onClick={handleVerifySetup}
        >
          {isVerifying && <Loader2 size={16} />}
          {isVerifying
            ? 'Verificando...'
            : impostorShortCircuitMode
              ? 'Acionar Curto-Circuito nos Andares'
              : '1. Confirmar Montagem do Painel 2×2'}
        </button>
      )}

      {stage === 'multiplicacao' && (
        <form
          onSubmit={handleVerifyMultiply}
          style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
        >
          <div className="field">
            <label htmlFor="cross-mult-input">
              2. Cruzar a diagonal cheia (multiplique os dois números na diagonal sem o x):
            </label>
            <input
              id="cross-mult-input"
              className="input tabular"
              inputMode="decimal"
              placeholder="Resultado da multiplicação"
              value={multiplyInput}
              onChange={(e) => setMultiplyInput(e.target.value)}
              disabled={isVerifying}
              autoFocus
            />
          </div>
          <button type="submit" className="btn btn-primary" disabled={isVerifying}>
            {isVerifying ? 'Verificando...' : 'Confirmar Multiplicação'}
          </button>
        </form>
      )}

      {stage === 'divisao' && (
        <form
          onSubmit={handleVerifyDivision}
          style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
        >
          <div className="field">
            <label htmlFor="div-result-input">
              3. Divida{' '}
              <span className="tabular">{verifiedCrossProduct ?? multiplyInput}</span> pelo termo
              isolado na diagonal do x{' '}
              {verifiedDivisor !== null ? (
                <>
                  (<span className="tabular">{verifiedDivisor}</span>)
                </>
              ) : null}
              :
            </label>
            <input
              id="div-result-input"
              className="input tabular"
              inputMode="decimal"
              placeholder={`Código de liberação (${spec.rightUnit ?? spec.leftUnit ?? 'x'})`}
              value={divisionInput}
              onChange={(e) => setDivisionInput(e.target.value)}
              disabled={isVerifying}
              autoFocus
            />
          </div>
          <button type="submit" className="btn btn-success" disabled={isVerifying}>
            {isVerifying ? 'Verificando...' : 'Destravar Código de Liberação'}
          </button>
        </form>
      )}

      {feedback && (
        <div className={`alert-banner ${feedback.tone}`} role="status">
          {feedback.tone === 'danger' ? (
            <Zap size={18} style={{ flexShrink: 0 }} />
          ) : feedback.tone === 'success' ? (
            <CheckCircle2 size={18} style={{ flexShrink: 0 }} />
          ) : (
            <AlertTriangle size={18} style={{ flexShrink: 0 }} />
          )}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, flex: 1 }}>
            <span style={{ fontSize: '0.88rem' }}>{feedback.text}</span>
            {feedback.tone === 'danger' && (
              <img
                src={GAME_ASSETS.effects.sabotage}
                alt="Curto-circuito elétrico detectado"
                style={{
                  width: '100%',
                  maxHeight: 88,
                  objectFit: 'cover',
                  borderRadius: 8,
                  border: '2px solid #FF2E54',
                }}
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}
