import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertOctagon, CheckCircle2, X } from 'lucide-react';
import { EmergencyPanelId, SEQUENCE_LENGTH, WIRE_COLORS, WireColor } from '../game/emergency';
import { soundEngine } from '../services/soundEngine';

/**
 * Minijogos do MODO EMERGÊNCIA (sem conta, arte própria):
 *  - Painel A "Religar os fios": toque um borne à esquerda e o da MESMA cor à direita.
 *  - Painel B "Sequência de estabilização": toque 1 → 6 na ordem; errou, recomeça.
 * Cores têm também um símbolo (■ ▲ ● ◆) para quem não distingue cores.
 */

const WIRE_HEX: Record<WireColor, string> = {
  vermelho: '#FF2E54',
  azul: '#3B82F6',
  amarelo: '#FFD60A',
  verde: '#22FF88',
};
const WIRE_SYMBOL: Record<WireColor, string> = {
  vermelho: '■',
  azul: '▲',
  amarelo: '●',
  verde: '◆',
};

function shuffled<T>(arr: readonly T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export interface ReflexRepairModalProps {
  panel: EmergencyPanelId;
  sectorName: string;
  expiresAt: number;
  getNowMs: () => number;
  reduceMotion?: boolean;
  submit: (
    payload: Record<string, unknown>,
  ) => Promise<{ ok: boolean; error?: string; message?: string }>;
  onClose: () => void;
}

export function ReflexRepairModal({
  panel,
  sectorName,
  expiresAt,
  getNowMs,
  reduceMotion = false,
  submit,
  onClose,
}: ReflexRepairModalProps) {
  const [remaining, setRemaining] = useState(() => Math.max(0, Math.ceil((expiresAt - getNowMs()) / 1000)));
  const [status, setStatus] = useState<'play' | 'sending' | 'done' | 'error'>('play');
  const [message, setMessage] = useState<string | null>(null);
  const [shake, setShake] = useState(false);

  useEffect(() => {
    const id = window.setInterval(() => {
      setRemaining(Math.max(0, Math.ceil((expiresAt - getNowMs()) / 1000)));
    }, 250);
    return () => window.clearInterval(id);
  }, [expiresAt, getNowMs]);

  const flashError = (msg: string) => {
    setMessage(msg);
    soundEngine.playTaskFail();
    if (!reduceMotion) {
      setShake(true);
      window.setTimeout(() => setShake(false), 380);
    }
  };

  const send = async (payload: Record<string, unknown>) => {
    setStatus('sending');
    const res = await submit(payload);
    if (res.ok) {
      setStatus('done');
      setMessage(res.message ?? 'Painel reparado!');
      soundEngine.playTaskSuccess();
      window.setTimeout(onClose, 1400);
    } else {
      setStatus('error');
      flashError(res.error ?? 'Reparo não aceito. Tente de novo!');
    }
  };

  const urgent = remaining <= 10;

  return (
    <div className="modal-backdrop emergency-backdrop" role="dialog" aria-modal="true" aria-label="Reparo de emergência">
      <div className={`modal-panel reflex-card ${shake ? 'reflex-shake' : ''}`}>
        <header className="reflex-head">
          <AlertOctagon size={20} />
          <div style={{ flex: 1 }}>
            <strong>EMERGÊNCIA · {sectorName}</strong>
            <div className="reflex-sub">
              {panel === 'a' ? 'Religue cada fio à cor igual do outro lado.' : `Toque de 1 até ${SEQUENCE_LENGTH} na ordem.`}
            </div>
          </div>
          <span className={`reflex-timer tabular ${urgent ? 'is-urgent' : ''}`} aria-live="polite">
            {remaining}s
          </span>
          <button type="button" className="btn btn-sm btn-ghost" onClick={onClose} aria-label="Fechar">
            <X size={16} />
          </button>
        </header>

        {status === 'done' ? (
          <div className="reflex-done">
            <CheckCircle2 size={46} />
            <p>{message}</p>
          </div>
        ) : panel === 'a' ? (
          <WiresGame
            disabled={status === 'sending'}
            onWrong={() => flashError('Cor errada! Ligue no borne da mesma cor.')}
            onComplete={(wires) => void send({ wires })}
          />
        ) : (
          <SequenceGame
            disabled={status === 'sending'}
            onWrong={() => flashError('Fora de ordem! Recomece do 1.')}
            onComplete={(sequence) => void send({ sequence })}
          />
        )}

        {message && status !== 'done' && <p className="reflex-msg" role="alert">{message}</p>}
      </div>
    </div>
  );
}

function WiresGame({
  disabled,
  onWrong,
  onComplete,
}: {
  disabled: boolean;
  onWrong: () => void;
  onComplete: (wires: Array<{ from: WireColor; to: WireColor }>) => void;
}) {
  const left = useMemo(() => shuffled(WIRE_COLORS), []);
  const right = useMemo(() => shuffled(WIRE_COLORS), []);
  const [picked, setPicked] = useState<WireColor | null>(null);
  const [links, setLinks] = useState<Partial<Record<WireColor, WireColor>>>({});
  const sentRef = useRef(false);

  const H = 260;
  const rowY = (i: number) => 40 + i * 60;

  const tapRight = (c: WireColor) => {
    if (disabled || !picked) return;
    if (c !== picked) {
      setPicked(null);
      onWrong();
      return;
    }
    const next = { ...links, [picked]: c };
    setLinks(next);
    setPicked(null);
    if (Object.keys(next).length === WIRE_COLORS.length && !sentRef.current) {
      sentRef.current = true;
      onComplete(WIRE_COLORS.map((from) => ({ from, to: next[from]! })));
    }
  };

  return (
    <div className="reflex-wires">
      <svg viewBox={`0 0 320 ${H}`} className="reflex-wires-svg" aria-hidden="true">
        <rect x={4} y={4} width={312} height={H - 8} rx={16} fill="#0E1630" stroke="#3A4E86" strokeWidth={3} />
        {(Object.entries(links) as Array<[WireColor, WireColor]>).map(([from, to]) => (
          <path
            key={from}
            d={`M 62 ${rowY(left.indexOf(from))} C 160 ${rowY(left.indexOf(from))}, 160 ${rowY(right.indexOf(to))}, 258 ${rowY(right.indexOf(to))}`}
            stroke={WIRE_HEX[from]}
            strokeWidth={10}
            strokeLinecap="round"
            fill="none"
          />
        ))}
      </svg>
      <div className="reflex-col left">
        {left.map((c, i) => (
          <button
            key={c}
            type="button"
            className={`wire-node ${picked === c ? 'is-picked' : ''} ${links[c] ? 'is-linked' : ''}`}
            style={{ top: `${(rowY(i) / H) * 100}%`, ['--wire' as string]: WIRE_HEX[c] }}
            disabled={disabled || Boolean(links[c])}
            onClick={() => setPicked(c)}
            aria-label={`Fio ${c} (esquerda)`}
          >
            {WIRE_SYMBOL[c]}
          </button>
        ))}
      </div>
      <div className="reflex-col right">
        {right.map((c, i) => (
          <button
            key={c}
            type="button"
            className={`wire-node ${Object.values(links).includes(c) ? 'is-linked' : ''}`}
            style={{ top: `${(rowY(i) / H) * 100}%`, ['--wire' as string]: WIRE_HEX[c] }}
            disabled={disabled || Object.values(links).includes(c)}
            onClick={() => tapRight(c)}
            aria-label={`Borne ${c} (direita)`}
          >
            {WIRE_SYMBOL[c]}
          </button>
        ))}
      </div>
    </div>
  );
}

function SequenceGame({
  disabled,
  onWrong,
  onComplete,
}: {
  disabled: boolean;
  onWrong: () => void;
  onComplete: (sequence: number[]) => void;
}) {
  const [layout, setLayout] = useState(() => shuffled(Array.from({ length: SEQUENCE_LENGTH }, (_, i) => i + 1)));
  const [pressed, setPressed] = useState<number[]>([]);

  const tap = (n: number) => {
    if (disabled) return;
    const expected = pressed.length + 1;
    if (n !== expected) {
      setPressed([]);
      setLayout(shuffled(layout));
      onWrong();
      return;
    }
    const next = [...pressed, n];
    setPressed(next);
    if (next.length === SEQUENCE_LENGTH) onComplete(next);
  };

  return (
    <div className="reflex-seq" role="group" aria-label="Sequência de estabilização">
      {layout.map((n) => (
        <button
          key={n}
          type="button"
          className={`seq-btn ${pressed.includes(n) ? 'is-on' : ''}`}
          disabled={disabled || pressed.includes(n)}
          onClick={() => tap(n)}
        >
          {n}
        </button>
      ))}
    </div>
  );
}
