import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Lightbulb, ShieldAlert, X } from 'lucide-react';
import { GAME_ASSETS } from '../data/assets';
import {
  ErrorCategory,
  PlayerRole,
  SabotageDefinition,
  StepValidationResult,
  TaskDefinition,
} from '../types/game';
import { CalibrationPanel2x2 } from './CalibrationPanel2x2';
import { ShadowsDiagramSvg } from './ShadowsDiagramSvg';
import { TalesDiagramSvg } from './TalesDiagramSvg';

interface TaskModalProps {
  task?: TaskDefinition;
  sabotage?: SabotageDefinition;
  role: PlayerRole;
  isImpostorSabotageTrigger?: boolean;
  onValidateTaskStep: (
    taskId: string,
    step: string,
    payload: Record<string, unknown>,
  ) => Promise<StepValidationResult>;
  onValidateSabotageStep?: (
    sabotageId: SabotageDefinition['id'],
    mode: 'trigger' | 'resolve',
    step: string,
    payload: Record<string, unknown>,
  ) => Promise<StepValidationResult>;
  onAttemptError: (
    taskId: string,
    errorCategory: ErrorCategory,
    shortCircuit?: boolean,
  ) => void;
  onComplete: (finalPayload?: Record<string, unknown>) => void;
  onClose: () => void;
  /** Relógio (ms) usado para a pausa anti-chute; padrão Date.now. */
  getNowMs?: () => number;
}

export function TaskModal({
  task,
  sabotage,
  role,
  isImpostorSabotageTrigger = false,
  onValidateTaskStep,
  onValidateSabotageStep,
  onAttemptError,
  onComplete,
  onClose,
  getNowMs = Date.now,
}: TaskModalProps) {
  const [fuelA, setFuelA] = useState('');
  const [fuelB, setFuelB] = useState('');
  const [verdict, setVerdict] = useState<'impostor' | 'crewmate' | null>(null);
  const [justId, setJustId] = useState('');
  const [warehouseFactor, setWarehouseFactor] = useState('');
  const [warehousePilhas, setWarehousePilhas] = useState('');
  const [warehouseStageAOk, setWarehouseStageAOk] = useState(false);

  const [medbayStep, setMedbayStep] = useState(0);
  const [scan1A, setScan1A] = useState('');
  const [scan1B, setScan1B] = useState('');

  const [isVerifying, setIsVerifying] = useState(false);
  const [localMsg, setLocalMsg] = useState<{
    tone: 'warning' | 'danger' | 'success';
    text: string;
  } | null>(null);

  // Pausa anti-chute (4–6 s) após erro, com dica construtiva — espelha o servidor (0007)
  const [lock, setLock] = useState<{ until: number; total: number; hint: string } | null>(null);
  const [lockNow, setLockNow] = useState(() => getNowMs());
  useEffect(() => {
    if (!lock) return;
    const id = window.setInterval(() => {
      const n = getNowMs();
      setLockNow(n);
      if (n >= lock.until) setLock(null);
    }, 200);
    return () => window.clearInterval(id);
  }, [lock, getNowMs]);
  const lockRemaining = lock ? Math.max(0, Math.ceil((lock.until - lockNow) / 1000)) : 0;

  async function validateTask(
    taskId: string,
    step: string,
    payload: Record<string, unknown>,
  ): Promise<StepValidationResult> {
    if (lock && getNowMs() < lock.until) {
      return { ok: false, locked: true, message: 'Leia a dica: o painel libera em instantes.' };
    }
    const res = await onValidateTaskStep(taskId, step, payload);
    if (!res.ok && (res.lockSeconds || res.locked)) {
      const now = getNowMs();
      const until = res.lockedUntil ?? now + (res.lockSeconds ?? 4) * 1000;
      setLockNow(now);
      setLock({
        until,
        total: res.lockSeconds ?? Math.max(1, Math.ceil((until - now) / 1000)),
        hint: res.locked ? lock?.hint ?? res.message : res.message,
      });
    }
    return res;
  }

  if (sabotage) {
    const mode = isImpostorSabotageTrigger ? 'trigger' : 'resolve';

    return (
      <div className="modal-backdrop" role="dialog" aria-modal="true">
        <div className="modal-panel" style={{ borderColor: '#FF2E54' }}>
          <img
            src={GAME_ASSETS.effects.sabotage}
            alt="Alerta de sabotagem na nave"
            className="modal-banner-img"
            style={{ maxHeight: 110, borderColor: '#FF2E54' }}
          />
          <div className="card-header">
            <h2 className="card-title">
              <ShieldAlert size={18} color="#FF2E54" />
              {isImpostorSabotageTrigger
                ? `Armar Sabotagem: ${sabotage.title}`
                : `Desarmar Sabotagem: ${sabotage.title}`}
            </h2>
            <button type="button" className="btn btn-sm" onClick={onClose}>
              <X size={16} /> Fechar
            </button>
          </div>

          <p style={{ marginTop: 0, color: '#A5B4D4' }}>
            {isImpostorSabotageTrigger
              ? sabotage.impostorPrompt
              : sabotage.crewmatePrompt}
          </p>

          {sabotage.talesDiagram && <TalesDiagramSvg spec={sabotage.talesDiagram} />}

          {sabotage.panelSpec && (
            <CalibrationPanel2x2
              spec={sabotage.panelSpec}
              impostorShortCircuitMode={isImpostorSabotageTrigger}
              onValidateStep={(step, payload) =>
                onValidateSabotageStep
                  ? onValidateSabotageStep(sabotage.id, mode, step, payload)
                  : Promise.resolve({ ok: false, message: 'Validador indisponível.' })
              }
              onAttemptError={(cat, sc) =>
                onAttemptError(sabotage.id, cat, sc)
              }
              onSolved={() => onComplete()}
            />
          )}

          {sabotage.triageConfig && (
            <TriageChallenge
              statement={sabotage.triageConfig.statement}
              justifications={sabotage.triageConfig.justifications}
              impostorMode={isImpostorSabotageTrigger}
              verdict={verdict}
              setVerdict={setVerdict}
              justId={justId}
              setJustId={setJustId}
              isVerifying={isVerifying}
              localMsg={localMsg}
              onSubmit={async () => {
                if (!onValidateSabotageStep) return;
                setIsVerifying(true);
                try {
                  const res = await onValidateSabotageStep(
                    sabotage.id,
                    mode,
                    'triage_submit',
                    { verdict, justificationId: justId },
                  );
                  if (!res.ok) {
                    setLocalMsg({ tone: 'warning', text: res.message });
                    return;
                  }
                  onComplete({ verdict, justificationId: justId });
                } finally {
                  setIsVerifying(false);
                }
              }}
            />
          )}
        </div>
      </div>
    );
  }

  if (!task) return null;

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true">
      <div className="modal-panel">
        <div className="card-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <img
              src={GAME_ASSETS.sectors[task.sectorId]}
              alt=""
              width={44}
              height={44}
              style={{
                objectFit: 'contain',
                background: '#0B1122',
                borderRadius: 10,
                padding: 4,
                border: '2px solid #445D9C',
                flexShrink: 0,
              }}
            />
            <div>
              <div style={{ fontSize: '0.8rem', color: '#FFD60A', fontWeight: 800 }}>
                {task.subtitle} · {task.mathTopic} · Nível {task.difficulty}
              </div>
              <h2 className="card-title" style={{ marginTop: 2 }}>
                {task.title}
              </h2>
            </div>
          </div>
          <button type="button" className="btn btn-sm" onClick={onClose}>
            <X size={16} /> Fechar
          </button>
        </div>

        {role === 'impostor' && (
          <div className="alert-banner warning" style={{ marginBottom: 12 }}>
            <AlertTriangle size={18} style={{ flexShrink: 0 }} />
            <span style={{ fontSize: '0.84rem' }}>
              <strong>Modo Disfarce (Impostor):</strong> você pode resolver esta tarefa para manter seu álibi e treinar Matemática, mas ela não enche a barra real da Tripulação.
            </span>
          </div>
        )}

        <p style={{ margin: '0 0 8px' }}>{task.description}</p>
        <p style={{ margin: '0 0 14px', fontSize: '0.88rem', color: '#A5B4D4' }}>
          {task.instructions}
        </p>

        {task.kind === 'fuel_ratio' && task.fuelConfig && (
          <form
            style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
            onSubmit={async (e) => {
              e.preventDefault();
              setIsVerifying(true);
              try {
                const res = await validateTask(task.id, 'fuel_submit', {
                  waterA: fuelA,
                  waterB: fuelB,
                });
                if (!res.ok) {
                  onAttemptError(task.id, res.errorCategory ?? 'multiplicacao');
                  setLocalMsg({ tone: 'warning', text: res.message });
                  return;
                }
                onComplete();
              } finally {
                setIsVerifying(false);
              }
            }}
          >
            <div className="alert-banner info">
              <span>
                Receita padrão: <strong>{task.fuelConfig.crystalBase} galão de cristal</strong> para{' '}
                <strong>{task.fuelConfig.waterBase} galões de água pura</strong>.
              </span>
            </div>
            <div className="grid-2">
              <div className="field">
                <label htmlFor="fuel-a">
                  Para {task.fuelConfig.targetCrystalsA} galões de cristal → quantos de água?
                </label>
                <input
                  id="fuel-a"
                  className="input tabular"
                  inputMode="decimal"
                  placeholder="Ex.: água em galões"
                  value={fuelA}
                  onChange={(e) => setFuelA(e.target.value)}
                  disabled={isVerifying || lockRemaining > 0}
                />
              </div>
              <div className="field">
                <label htmlFor="fuel-b">
                  Para {task.fuelConfig.targetCrystalsB} galões de cristal → quantos de água?
                </label>
                <input
                  id="fuel-b"
                  className="input tabular"
                  inputMode="decimal"
                  placeholder="Ex.: água em galões"
                  value={fuelB}
                  onChange={(e) => setFuelB(e.target.value)}
                  disabled={isVerifying || lockRemaining > 0}
                />
              </div>
            </div>
            <button type="submit" className="btn btn-success" disabled={isVerifying || lockRemaining > 0}>
              <CheckCircle2 size={16} /> {isVerifying ? 'Verificando...' : 'Misturar Combustível'}
            </button>
          </form>
        )}

        {task.kind === 'false_proportion_triage' && task.triageConfig && (
          <TriageChallenge
            statement={task.triageConfig.statement}
            justifications={task.triageConfig.justifications}
            impostorMode={false}
            verdict={verdict}
            setVerdict={setVerdict}
            justId={justId}
            setJustId={setJustId}
            isVerifying={isVerifying}
            localMsg={localMsg}
            onSubmit={async () => {
              setIsVerifying(true);
              try {
                const res = await validateTask(task.id, 'triage_submit', {
                  verdict,
                  justificationId: justId,
                });
                if (!res.ok) {
                  onAttemptError(task.id, res.errorCategory ?? 'conceito');
                  setLocalMsg({ tone: 'warning', text: res.message });
                  return;
                }
                onComplete();
              } finally {
                setIsVerifying(false);
              }
            }}
          />
        )}

        {task.kind === 'warehouse_two_stage' &&
          task.warehouseStageAConfig &&
          task.panelSpec && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              {!warehouseStageAOk ? (
                <form
                  style={{ display: 'flex', flexDirection: 'column', gap: 10 }}
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setIsVerifying(true);
                    try {
                      const res = await validateTask(task.id, 'warehouse_stage_a', {
                        factor: warehouseFactor,
                        pilhas: warehousePilhas,
                      });
                      if (!res.ok) {
                        onAttemptError(task.id, res.errorCategory ?? 'multiplicacao');
                        setLocalMsg({ tone: 'warning', text: res.message });
                        return;
                      }
                      setWarehouseStageAOk(true);
                      setLocalMsg(null);
                    } finally {
                      setIsVerifying(false);
                    }
                  }}
                >
                  <strong style={{ color: '#00E5FF' }}>Fase 1 — Painel A (Pilhas · dá de cabeça):</strong>
                  <table className="panel2x2-table">
                    <thead>
                      <tr>
                        <th>{task.warehouseStageAConfig.leftHeader}</th>
                        <th>{task.warehouseStageAConfig.rightHeader}</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        <td className="tabular">{task.warehouseStageAConfig.topLeft}</td>
                        <td className="tabular">{task.warehouseStageAConfig.topRight}</td>
                      </tr>
                      <tr>
                        <td className="tabular">{task.warehouseStageAConfig.bottomLeft}</td>
                        <td className="tabular">?</td>
                      </tr>
                    </tbody>
                  </table>
                  <div className="grid-2">
                    <div className="field">
                      <label htmlFor="wh-factor">Multiplicamos as caixas por quanto?</label>
                      <input
                        id="wh-factor"
                        className="input tabular"
                        inputMode="decimal"
                        placeholder="Fator (ex.: 3)"
                        value={warehouseFactor}
                        onChange={(e) => setWarehouseFactor(e.target.value)}
                        disabled={isVerifying || lockRemaining > 0}
                      />
                    </div>
                    <div className="field">
                      <label htmlFor="wh-pilhas">Total de pilhas em 6 caixas:</label>
                      <input
                        id="wh-pilhas"
                        className="input tabular"
                        inputMode="decimal"
                        placeholder="Resultado"
                        value={warehousePilhas}
                        onChange={(e) => setWarehousePilhas(e.target.value)}
                        disabled={isVerifying || lockRemaining > 0}
                      />
                    </div>
                  </div>
                  <button type="submit" className="btn btn-primary" disabled={isVerifying || lockRemaining > 0}>
                    {isVerifying ? 'Verificando...' : 'Concluir Fase 1 e Abrir Painel 2×2'}
                  </button>
                </form>
              ) : (
                <div>
                  <div className="alert-banner success" style={{ marginBottom: 12 }}>
                    <CheckCircle2 size={16} />
                    <span>Fase 1 concluída! Agora faça o Painel B:</span>
                  </div>
                  <CalibrationPanel2x2
                    spec={task.panelSpec}
                    onValidateStep={(step, payload) =>
                      validateTask(task.id, step, payload)
                    }
                    onAttemptError={(cat, sc) => onAttemptError(task.id, cat, sc)}
                    onSolved={() => onComplete()}
                  />
                </div>
              )}
            </div>
          )}

        {task.kind === 'panel_2x2' && task.panelSpec && (
          <CalibrationPanel2x2
            spec={task.panelSpec}
            onValidateStep={(step, payload) =>
              validateTask(task.id, step, payload)
            }
            onAttemptError={(cat, sc) => onAttemptError(task.id, cat, sc)}
            onSolved={() => onComplete()}
          />
        )}

        {task.kind === 'tales_panel_2x2' && task.talesDiagram && task.panelSpec && (
          <div>
            <TalesDiagramSvg spec={task.talesDiagram} />
            <CalibrationPanel2x2
              spec={task.panelSpec}
              onValidateStep={(step, payload) =>
                validateTask(task.id, step, payload)
              }
              onAttemptError={(cat, sc) => onAttemptError(task.id, cat, sc)}
              onSolved={() => onComplete()}
            />
          </div>
        )}

        {task.kind === 'shadows_panel_2x2' &&
          task.shadowsDiagram &&
          task.panelSpec && (
            <div>
              <ShadowsDiagramSvg spec={task.shadowsDiagram} />
              <CalibrationPanel2x2
                spec={task.panelSpec}
                onValidateStep={(step, payload) =>
                  validateTask(task.id, step, payload)
                }
                onAttemptError={(cat, sc) => onAttemptError(task.id, cat, sc)}
                onSolved={() => onComplete()}
              />
            </div>
          )}

        {task.kind === 'medbay_scan' && task.medbayScans && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'flex', gap: 8 }}>
              {task.medbayScans.map((sc, idx) => (
                <span
                  key={sc.id}
                  className={`badge ${idx < medbayStep ? 'badge-success' : idx === medbayStep ? 'badge-info' : ''}`}
                >
                  Nível {idx + 1}/3
                </span>
              ))}
            </div>

            {(() => {
              const currentScan = task.medbayScans![medbayStep];
              return (
                <div className="card" style={{ background: '#0B1122' }}>
                  <div style={{ fontSize: '0.82rem', color: '#00E5FF', fontWeight: 800 }}>
                    {currentScan.mathTopic}
                  </div>
                  <h3 style={{ margin: '4px 0 8px', fontSize: '1.05rem', fontFamily: 'var(--font-display)' }}>
                    {currentScan.title}
                  </h3>
                  <p style={{ margin: '0 0 12px' }}>{currentScan.prompt}</p>

                  {currentScan.kind === 'double_ratio' && currentScan.doubleRatio && (
                    <form
                      style={{ display: 'flex', flexDirection: 'column', gap: 10 }}
                      onSubmit={async (e) => {
                        e.preventDefault();
                        setIsVerifying(true);
                        try {
                          const res = await validateTask(task.id, 'medbay_scan1', {
                            valA: scan1A,
                            valB: scan1B,
                          });
                          if (!res.ok) {
                            onAttemptError(task.id, res.errorCategory ?? 'multiplicacao');
                            setLocalMsg({ tone: 'warning', text: res.message });
                            return;
                          }
                          setLocalMsg(null);
                          setMedbayStep(1);
                        } finally {
                          setIsVerifying(false);
                        }
                      }}
                    >
                      <div className="grid-2">
                        <div className="field">
                          <label htmlFor="scan1-a">
                            Em {currentScan.doubleRatio.qtyA} cápsulas:
                          </label>
                          <input
                            id="scan1-a"
                            className="input tabular"
                            inputMode="decimal"
                            placeholder="Cristais de O₂"
                            value={scan1A}
                            onChange={(e) => setScan1A(e.target.value)}
                            disabled={isVerifying || lockRemaining > 0}
                          />
                        </div>
                        <div className="field">
                          <label htmlFor="scan1-b">
                            Em {currentScan.doubleRatio.qtyB} cápsulas:
                          </label>
                          <input
                            id="scan1-b"
                            className="input tabular"
                            inputMode="decimal"
                            placeholder="Cristais de O₂"
                            value={scan1B}
                            onChange={(e) => setScan1B(e.target.value)}
                            disabled={isVerifying || lockRemaining > 0}
                          />
                        </div>
                      </div>
                      <button type="submit" className="btn btn-primary" disabled={isVerifying || lockRemaining > 0}>
                        {isVerifying ? 'Verificando...' : 'Validar Scan 1 e Avançar'}
                      </button>
                    </form>
                  )}

                  {currentScan.kind === 'panel_2x2' && currentScan.panelSpec && (
                    <div key={currentScan.id}>
                      {currentScan.talesDiagram && (
                        <TalesDiagramSvg spec={currentScan.talesDiagram} />
                      )}
                      <CalibrationPanel2x2
                        spec={currentScan.panelSpec}
                        onValidateStep={(step, payload) =>
                          validateTask(task.id, step, {
                            ...payload,
                            scanIndex: medbayStep,
                          })
                        }
                        onAttemptError={(cat, sc) => onAttemptError(task.id, cat, sc)}
                        onSolved={() => {
                          setLocalMsg(null);
                          if (medbayStep + 1 < task.medbayScans!.length) {
                            setMedbayStep(medbayStep + 1);
                          } else {
                            onComplete();
                          }
                        }}
                      />
                    </div>
                  )}
                </div>
              );
            })()}
          </div>
        )}

        {lock && lockRemaining > 0 && (
          <div className="task-lock-overlay" role="status" aria-live="polite">
            <svg className="qc-ring" viewBox="0 0 64 64" aria-hidden="true">
              <circle cx="32" cy="32" r="27" className="qc-ring-track" />
              <circle
                cx="32"
                cy="32"
                r="27"
                className="qc-ring-progress"
                strokeDasharray={2 * Math.PI * 27}
                strokeDashoffset={2 * Math.PI * 27 * (1 - lockRemaining / Math.max(1, lock.total))}
              />
              <text x="32" y="38" textAnchor="middle" className="qc-ring-text">{lockRemaining}</text>
            </svg>
            <p className="qc-hint" style={{ flex: 1 }}>
              <Lightbulb size={16} aria-hidden="true" /> {lock.hint}
            </p>
          </div>
        )}

        {localMsg && !(lock && lockRemaining > 0) && (
          <div className={`alert-banner ${localMsg.tone}`} style={{ marginTop: 12 }}>
            <AlertTriangle size={18} style={{ flexShrink: 0 }} />
            <span>{localMsg.text}</span>
          </div>
        )}
      </div>
    </div>
  );
}

interface TriageChallengeProps {
  statement: string;
  justifications: Array<{ id: string; text: string }>;
  impostorMode: boolean;
  verdict: 'impostor' | 'crewmate' | null;
  setVerdict: (v: 'impostor' | 'crewmate') => void;
  justId: string;
  setJustId: (id: string) => void;
  isVerifying: boolean;
  localMsg: { tone: 'warning' | 'danger' | 'success'; text: string } | null;
  onSubmit: () => void;
}

function TriageChallenge({
  statement,
  justifications,
  impostorMode,
  verdict,
  setVerdict,
  justId,
  setJustId,
  isVerifying,
  localMsg,
  onSubmit,
}: TriageChallengeProps) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <blockquote
        style={{
          margin: 0,
          padding: 12,
          borderRadius: 10,
          background: '#0B1122',
          borderLeft: '5px solid #FF7A00',
          fontStyle: 'italic',
        }}
      >
        {statement}
      </blockquote>

      <div>
        <div style={{ fontSize: '0.86rem', fontWeight: 700, marginBottom: 6 }}>
          1. Essa afirmação é de Tripulante ou Impostor?
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <button
            type="button"
            disabled={isVerifying}
            className={`btn ${verdict === 'crewmate' ? 'btn-primary' : ''}`}
            onClick={() => setVerdict('crewmate')}
          >
            Tripulante (Proporção real)
          </button>
          <button
            type="button"
            disabled={isVerifying}
            className={`btn ${verdict === 'impostor' ? 'btn-danger' : ''}`}
            onClick={() => setVerdict('impostor')}
          >
            Impostor (Ejetar erro!)
          </button>
        </div>
      </div>

      <div>
        <div style={{ fontSize: '0.86rem', fontWeight: 700, marginBottom: 6 }}>
          2. Escolha a justificativa:
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {justifications.map((j) => (
            <label
              key={j.id}
              style={{
                display: 'flex',
                alignItems: 'flex-start',
                gap: 8,
                padding: 10,
                borderRadius: 10,
                background: justId === j.id ? '#192340' : '#0B1122',
                border: `2px solid ${justId === j.id ? '#00E5FF' : '#2A3B66'}`,
                cursor: 'pointer',
              }}
            >
              <input
                type="radio"
                name="triage-just"
                disabled={isVerifying}
                checked={justId === j.id}
                onChange={() => setJustId(j.id)}
              />
              <span style={{ fontSize: '0.9rem' }}>{j.text}</span>
            </label>
          ))}
        </div>
      </div>

      <button
        type="button"
        disabled={isVerifying}
        className={`btn ${impostorMode ? 'btn-danger' : 'btn-success'}`}
        onClick={onSubmit}
      >
        {isVerifying
          ? 'Verificando...'
          : impostorMode
            ? 'Espalhar Sabotagem'
            : 'Confirmar Voto Técnico'}
      </button>

      {localMsg && (
        <div className={`alert-banner ${localMsg.tone}`}>
          <AlertTriangle size={16} />
          <span>{localMsg.text}</span>
        </div>
      )}
    </div>
  );
}
