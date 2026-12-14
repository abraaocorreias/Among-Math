import { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, Lightbulb, Rocket, Skull, X, Zap } from 'lucide-react';
import {
  QuickChallenge,
  QuickChallengeAnswerResult,
  QuickChallengePurpose,
} from '../types/game';

export type QuickChallengeRequestResult =
  | { ok: true; challenge: QuickChallenge }
  | { ok: false; error: string; locked?: boolean; lockedUntil?: number };

export type QuickAnswer = { value: string } | { pairs: Record<string, string> };

interface QuickChallengeModalProps {
  purpose: QuickChallengePurpose;
  title: string;
  subtitle?: string;
  /** Agora do servidor (ms) — para pausas calculadas a partir de `lockedUntil`. */
  getNowMs: () => number;
  request: () => Promise<QuickChallengeRequestResult>;
  answer: (challengeId: string, answer: QuickAnswer) => Promise<QuickChallengeAnswerResult>;
  onSuccess: (result: QuickChallengeAnswerResult) => void;
  onWrong?: () => void;
  onClose: () => void;
}

type Phase =
  | { kind: 'loading' }
  | { kind: 'question'; challenge: QuickChallenge }
  | { kind: 'checking'; challenge: QuickChallenge }
  | { kind: 'locked'; until: number; total: number; hint?: string; message?: string }
  | { kind: 'success'; message: string }
  | { kind: 'error'; message: string };

const PURPOSE_META: Record<QuickChallengePurpose, { icon: JSX.Element; accent: string; cta: string }> = {
  task: { icon: <Rocket size={18} />, accent: 'qc-accent-task', cta: 'Estação' },
  kill_recharge: { icon: <Skull size={18} />, accent: 'qc-accent-impostor', cta: 'Recarga' },
  sabotage_unlock: { icon: <Zap size={18} />, accent: 'qc-accent-impostor', cta: 'Sabotagem' },
};

/**
 * Desafio rápido (10–40 s, 1–2 interações). O gabarito NUNCA chega ao cliente:
 * o componente só exibe o enunciado e envia a resposta para correção.
 * Erro => pausa curta com dica construtiva e, em seguida, uma NOVA variante.
 */
export function QuickChallengeModal({
  purpose,
  title,
  subtitle,
  getNowMs,
  request,
  answer,
  onSuccess,
  onWrong,
  onClose,
}: QuickChallengeModalProps) {
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });
  const [typed, setTyped] = useState('');
  const [pairs, setPairs] = useState<Record<string, string>>({});
  const [pickedLeft, setPickedLeft] = useState<string | null>(null);
  const [now, setNow] = useState(() => getNowMs());
  const mounted = useRef(true);
  const meta = PURPOSE_META[purpose];

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const load = useCallback(async () => {
    setPhase({ kind: 'loading' });
    setTyped('');
    setPairs({});
    setPickedLeft(null);
    const res = await request();
    if (!mounted.current) return;
    if (res.ok) {
      setPhase({ kind: 'question', challenge: res.challenge });
    } else if (res.locked && res.lockedUntil) {
      const total = Math.max(1, Math.ceil((res.lockedUntil - getNowMs()) / 1000));
      setPhase({ kind: 'locked', until: res.lockedUntil, total, message: res.error });
    } else {
      setPhase({ kind: 'error', message: res.error });
    }
  }, [request, getNowMs]);

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Relógio da pausa anti-chute
  useEffect(() => {
    if (phase.kind !== 'locked') return;
    const id = window.setInterval(() => setNow(getNowMs()), 200);
    return () => window.clearInterval(id);
  }, [phase.kind, getNowMs]);

  const lockRemaining =
    phase.kind === 'locked' ? Math.max(0, Math.ceil((phase.until - now) / 1000)) : 0;

  async function submit(challenge: QuickChallenge, ans: QuickAnswer) {
    setPhase({ kind: 'checking', challenge });
    const res = await answer(challenge.challengeId, ans);
    if (!mounted.current) return;
    if (res.ok && res.correct) {
      setPhase({ kind: 'success', message: res.message ?? 'Resposta certa!' });
      window.setTimeout(() => {
        if (mounted.current) onSuccess(res);
      }, 1100);
      return;
    }
    if (res.ok && res.correct === false) {
      onWrong?.();
      const secs = res.lockSeconds ?? 4;
      setNow(getNowMs());
      setPhase({
        kind: 'locked',
        until: res.lockedUntil ?? getNowMs() + secs * 1000,
        total: secs,
        hint: res.hint,
        message: res.message,
      });
      return;
    }
    if (res.expired) {
      void load();
      return;
    }
    if (res.locked && res.lockedUntil) {
      const total = Math.max(1, Math.ceil((res.lockedUntil - getNowMs()) / 1000));
      setPhase({ kind: 'locked', until: res.lockedUntil, total, message: res.error });
      return;
    }
    setPhase({ kind: 'error', message: res.error ?? 'Não foi possível corrigir agora. Tente de novo.' });
  }

  function renderQuestion(challenge: QuickChallenge, busy: boolean) {
    const { prompt, format } = challenge;
    const options = prompt.options ?? [];

    if (format === 'compare') {
      return (
        <div className="qc-body">
          <p className="qc-prompt">{prompt.text}</p>
          <div className="qc-compare" aria-label="Comparação">
            <span className="qc-compare-term">{String(prompt.lhs ?? '')}</span>
            <span className="qc-compare-slot">?</span>
            <span className="qc-compare-term">{String(prompt.rhs ?? '')}</span>
          </div>
          <div className="qc-options qc-options-3">
            {options.map((opt) => (
              <button key={opt} type="button" className="qc-card qc-card-symbol" disabled={busy} onClick={() => void submit(challenge, { value: opt })}>
                {opt}
              </button>
            ))}
          </div>
        </div>
      );
    }

    if (format === 'pick_card' || format === 'eject_false') {
      return (
        <div className="qc-body">
          <p className="qc-prompt">{prompt.text}</p>
          <div className={`qc-options ${format === 'eject_false' ? 'qc-options-statements' : ''}`}>
            {options.map((opt) => (
              <button
                key={opt}
                type="button"
                className={`qc-card ${format === 'eject_false' ? 'qc-card-statement' : ''}`}
                disabled={busy}
                onClick={() => void submit(challenge, { value: opt })}
              >
                {format === 'eject_false' && <span className="qc-eject-tag">EJETAR</span>}
                <span className="qc-card-value">{opt}</span>
              </button>
            ))}
          </div>
        </div>
      );
    }

    if (format === 'fill_number' || format === 'square_side') {
      const area = typeof prompt.area === 'number' ? prompt.area : null;
      return (
        <form
          className="qc-body"
          onSubmit={(e) => {
            e.preventDefault();
            if (typed.trim()) void submit(challenge, { value: typed.trim() });
          }}
        >
          <p className="qc-prompt">{prompt.text}</p>
          {format === 'square_side' && area !== null && (
            <svg className="qc-square" viewBox="0 0 160 160" role="img" aria-label={`Quadrado de área ${area} m²`}>
              <rect x="22" y="12" width="126" height="126" rx="6" className="qc-square-fill" />
              <text x="85" y="82" textAnchor="middle" className="qc-square-area">{area} m²</text>
              <text x="85" y="156" textAnchor="middle" className="qc-square-side">lado = ?</text>
              <text x="12" y="80" textAnchor="middle" className="qc-square-side" transform="rotate(-90 12 80)">lado = ?</text>
            </svg>
          )}
          <div className="qc-fill-row">
            <input
              className="qc-input tabular"
              inputMode="decimal"
              autoComplete="off"
              autoFocus
              aria-label="Sua resposta"
              placeholder={String(prompt.placeholder ?? '?')}
              value={typed}
              maxLength={8}
              disabled={busy}
              onChange={(e) => setTyped(e.target.value.replace(/[^\d.,-]/g, ''))}
            />
            {format === 'square_side' && <span className="qc-unit">{String(prompt.unit ?? '')}</span>}
            <button type="submit" className="btn btn-success qc-confirm" disabled={busy || !typed.trim()}>
              Confirmar
            </button>
          </div>
        </form>
      );
    }

    // match_pairs: toque numa área (esquerda) e depois na raiz (direita)
    const left = prompt.left ?? [];
    const right = prompt.right ?? [];
    const usedRight = new Set(Object.values(pairs));
    const allPaired = left.length > 0 && left.every((l) => pairs[l]);
    const pairIndex = (l: string) => left.indexOf(l);
    return (
      <div className="qc-body">
        <p className="qc-prompt">{prompt.text}</p>
        <div className="qc-pairs">
          <div className="qc-pairs-col">
            {left.map((l) => (
              <button
                key={l}
                type="button"
                className={`qc-chip ${pickedLeft === l ? 'is-picked' : ''} ${pairs[l] ? `is-paired pair-${pairIndex(l)}` : ''}`}
                disabled={busy}
                aria-pressed={pickedLeft === l}
                onClick={() => {
                  if (pairs[l]) {
                    const next = { ...pairs };
                    delete next[l];
                    setPairs(next);
                    setPickedLeft(l);
                  } else {
                    setPickedLeft(pickedLeft === l ? null : l);
                  }
                }}
              >
                <span className="tabular">{l}</span>
                {pairs[l] && <span className="qc-chip-link">→ {pairs[l]}</span>}
              </button>
            ))}
          </div>
          <div className="qc-pairs-col">
            {right.map((r) => {
              const owner = Object.keys(pairs).find((l) => pairs[l] === r);
              return (
                <button
                  key={r}
                  type="button"
                  className={`qc-chip ${owner ? `is-paired pair-${pairIndex(owner)}` : ''}`}
                  disabled={busy || !pickedLeft || (usedRight.has(r) && !owner)}
                  onClick={() => {
                    if (!pickedLeft) return;
                    const next = { ...pairs };
                    for (const k of Object.keys(next)) if (next[k] === r) delete next[k];
                    next[pickedLeft] = r;
                    setPairs(next);
                    setPickedLeft(null);
                  }}
                >
                  <span className="tabular">√ = {r}</span>
                </button>
              );
            })}
          </div>
        </div>
        <button
          type="button"
          className="btn btn-success qc-confirm"
          disabled={busy || !allPaired}
          onClick={() => void submit(challenge, { pairs })}
        >
          Confirmar pares ({Object.keys(pairs).length}/{left.length})
        </button>
      </div>
    );
  }

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="qc-title">
      <div className={`modal-panel qc-panel ${meta.accent}`}>
        <div className="qc-header">
          <div>
            <span className="qc-kicker">
              {meta.icon} Desafio rápido · {meta.cta}
            </span>
            <h2 id="qc-title" className="qc-title">{title}</h2>
            {subtitle && <p className="qc-subtitle">{subtitle}</p>}
          </div>
          <button type="button" className="btn btn-sm" aria-label="Fechar desafio" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        {phase.kind === 'loading' && <div className="qc-status">Sintonizando o painel…</div>}

        {(phase.kind === 'question' || phase.kind === 'checking') &&
          renderQuestion(phase.challenge, phase.kind === 'checking')}

        {phase.kind === 'locked' && (
          <div className="qc-locked" role="status" aria-live="polite">
            <svg className="qc-ring" viewBox="0 0 64 64" aria-hidden="true">
              <circle cx="32" cy="32" r="27" className="qc-ring-track" />
              <circle
                cx="32"
                cy="32"
                r="27"
                className="qc-ring-progress"
                strokeDasharray={2 * Math.PI * 27}
                strokeDashoffset={(2 * Math.PI * 27) * (1 - lockRemaining / Math.max(1, phase.total))}
              />
              <text x="32" y="38" textAnchor="middle" className="qc-ring-text">{lockRemaining}</text>
            </svg>
            <div className="qc-locked-text">
              <strong>{phase.hint ? 'Quase! Olhe a dica:' : 'Pausa rápida'}</strong>
              {phase.hint ? (
                <p className="qc-hint">
                  <Lightbulb size={16} aria-hidden="true" /> {phase.hint}
                </p>
              ) : (
                <p className="qc-hint">{phase.message ?? 'Respire e releia com calma.'}</p>
              )}
              <button type="button" className="btn btn-primary" disabled={lockRemaining > 0} onClick={() => void load()}>
                {lockRemaining > 0 ? `Novo desafio em ${lockRemaining}s` : 'Novo desafio'}
              </button>
            </div>
          </div>
        )}

        {phase.kind === 'success' && (
          <div className="qc-success" role="status" aria-live="polite">
            <CheckCircle2 size={44} aria-hidden="true" />
            <strong>{phase.message}</strong>
          </div>
        )}

        {phase.kind === 'error' && (
          <div className="qc-status qc-status-error" role="alert">
            <p>{phase.message}</p>
            <button type="button" className="btn" onClick={() => void load()}>
              Tentar de novo
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
