import { AlertTriangle, ExternalLink, Leaf, ShieldCheck } from 'lucide-react';
import { estimatePeakRealtimeMsgPerSec } from '../game/positionSync';

interface FreeTierUsageCardProps {
  economyMode: boolean;
  onToggleEconomyMode: (next: boolean) => Promise<void> | void;
  activeRoomsCount?: number;
  activePlayersCount?: number;
  compact?: boolean;
}

export function FreeTierUsageCard({
  economyMode,
  onToggleEconomyMode,
  activeRoomsCount = 4,
  activePlayersCount = 48,
  compact = false,
}: FreeTierUsageCardProps) {
  const roomsForEstimate = Math.max(1, Math.min(4, activeRoomsCount || 4));
  const perRoomEstimate = Math.max(
    4,
    Math.min(15, Math.ceil((activePlayersCount || 48) / roomsForEstimate)),
  );
  const peakWalk = estimatePeakRealtimeMsgPerSec({
    rooms: roomsForEstimate,
    playersPerRoom: perRoomEstimate,
    economyMode,
    graphMode: false,
  });
  const peakGraph = estimatePeakRealtimeMsgPerSec({
    rooms: roomsForEstimate,
    playersPerRoom: perRoomEstimate,
    economyMode,
    graphMode: true,
  });
  const totalConnections = (activePlayersCount || 48) + 1; // +1 Telão

  return (
    <section
      className="card"
      style={{
        borderColor: economyMode ? 'rgba(163, 255, 79, 0.55)' : 'var(--border-subtle)',
        padding: compact ? '12px 14px' : undefined,
      }}
      aria-label="Uso do Plano Gratuito e Modo Economia"
    >
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
        <div>
          <h3 style={{ margin: 0, fontSize: compact ? '1rem' : '1.1rem', display: 'flex', alignItems: 'center', gap: 8 }}>
            <ShieldCheck size={18} color="#22FF88" /> Uso do Plano Gratuito (Custo Zero — Sem Cartão)
          </h3>
          <p className="muted-text" style={{ margin: '4px 0 0', fontSize: '0.82rem' }}>
            Limites reais do Supabase Free + GitHub Pages/Actions para evitar cobrança ou quedas em turma.
          </p>
        </div>

        <button
          type="button"
          className={`btn btn-sm ${economyMode ? 'btn-success' : 'btn-warning'}`}
          aria-pressed={economyMode}
          onClick={() => void onToggleEconomyMode(!economyMode)}
        >
          <Leaf size={14} />
          {economyMode ? 'Modo Economia: ATIVO' : 'Ativar Modo Economia'}
        </button>
      </div>

      <div
        style={{
          marginTop: 10,
          padding: '8px 10px',
          borderRadius: 10,
          background: economyMode ? 'rgba(34, 255, 136, 0.1)' : 'rgba(0, 229, 255, 0.08)',
          border: `1px solid ${economyMode ? 'rgba(34, 255, 136, 0.4)' : 'rgba(0, 229, 255, 0.25)'}`,
          fontSize: '0.82rem',
        }}
      >
        <strong>O que o Modo Economia faz:</strong> reduz envio de posição para <code>0,67 Hz</code> (pausa automática em setores com <code>&ge; 4</code> alunos), aumenta o intervalo do Telão para <code>5s</code> e desliga o chat escrito nas salas em Lobby (<strong>Modo Oral</strong>).
      </div>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))',
          gap: 8,
          marginTop: 10,
          fontSize: '0.82rem',
        }}
      >
        <div className="kpi-box" style={{ padding: '8px 10px' }}>
          <span className="kpi-label">Conexões Simultâneas</span>
          <span className="kpi-val" style={{ fontSize: '1rem' }}>
            ~{totalConnections} / 200
          </span>
          <span className="muted-text" style={{ fontSize: '0.74rem' }}>
            ({roomsForEstimate} salas + Telão)
          </span>
        </div>

        <div className="kpi-box" style={{ padding: '8px 10px' }}>
          <span className="kpi-label">Pico Realtime (entregas/s)</span>
          <span
            className="kpi-val"
            style={{
              fontSize: '1rem',
              color: peakWalk.pctOf100Limit <= 60 ? '#22FF88' : '#FFD60A',
            }}
          >
            ~{peakWalk.totalPeakMsgSec} / 100 msg/s
          </span>
          <span className="muted-text" style={{ fontSize: '0.74rem' }}>
            Grafo fallback: ~{peakGraph.totalPeakMsgSec} msg/s
          </span>
        </div>

        <div className="kpi-box" style={{ padding: '8px 10px' }}>
          <span className="kpi-label">Cota Mensal Realtime</span>
          <span className="kpi-val" style={{ fontSize: '1rem' }}>
            2.000.000 msgs
          </span>
          <span className="muted-text" style={{ fontSize: '0.74rem' }}>
            {economyMode ? '~65+ aulas/mês' : '~41 aulas/mês'} (4×12)
          </span>
        </div>

        <div className="kpi-box" style={{ padding: '8px 10px' }}>
          <span className="kpi-label">Banco / Egress / Pausa</span>
          <span className="kpi-val" style={{ fontSize: '0.96rem' }}>
            500 MB · 5 GB
          </span>
          <span className="muted-text" style={{ fontSize: '0.74rem' }}>
            Pausa em 7 dias (keep-alive 3d)
          </span>
        </div>
      </div>

      <div
        style={{
          marginTop: 10,
          display: 'flex',
          flexDirection: 'column',
          gap: 6,
          fontSize: '0.8rem',
        }}
      >
        <div className="muted-text">
          <ExternalLink size={12} style={{ verticalAlign: 'middle' }} />{' '}
          <strong>Como conferir seu consumo real:</strong> no painel do Supabase acesse{' '}
          <code>Organization Settings → Usage</code> (ou <code>Project Settings → Billing / Usage</code>) para ver conexões, entregas Realtime, banco e egress do mês.
        </div>

        <div
          style={{
            padding: '7px 10px',
            borderRadius: 10,
            background: 'rgba(255, 46, 84, 0.12)',
            border: '1px solid rgba(255, 46, 84, 0.5)',
            color: '#FFD6DE',
          }}
        >
          <AlertTriangle size={13} style={{ verticalAlign: 'middle' }} />{' '}
          <strong>Regra Custo Zero:</strong> NUNCA clique em <em>Upgrade to Pro</em> nem cadastre cartão de crédito. Sem cartão, se algum limite for atingido o serviço apenas pausa ou limita temporariamente, sem gerar cobrança.
        </div>
      </div>
    </section>
  );
}
