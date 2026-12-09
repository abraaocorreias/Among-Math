import { useEffect, useState } from 'react';
import { Eye, EyeOff, Shield } from 'lucide-react';
import { GAME_ASSETS } from '../data/assets';
import { PlayerPublic, PlayerRole } from '../types/game';
import { AstronautAvatar } from './AstronautAvatar';

interface RoleRevealModalProps {
  player: PlayerPublic;
  role: PlayerRole;
  fellowImpostors: PlayerPublic[];
  onContinue: () => void;
}

export function RoleRevealModal({
  player,
  role,
  fellowImpostors,
  onContinue,
}: RoleRevealModalProps) {
  const [secondsLeft, setSecondsLeft] = useState(4);
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    if (secondsLeft <= 0) {
      setHidden(true);
      return;
    }
    const timer = window.setTimeout(() => setSecondsLeft((s) => s - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [secondsLeft]);

  const isImpostor = role === 'impostor';

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true">
      <div
        className="modal-panel"
        style={{
          maxWidth: 520,
          textAlign: 'center',
          borderColor: hidden ? '#445D9C' : isImpostor ? '#FF2E54' : '#00E5FF',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 8 }}>
          <AstronautAvatar suitColorId={player.suitColorId} size={64} />
        </div>
        <div style={{ fontSize: '0.86rem', color: '#A5B4D4', fontWeight: 700 }}>
          Cartão Secreto de {player.name}
        </div>

        {!hidden ? (
          <div
            style={{
              margin: '12px 0',
              padding: 16,
              borderRadius: 14,
              border: `2px solid ${isImpostor ? '#FF2E54' : '#00E5FF'}`,
              background: isImpostor ? '#2D0A16' : '#082438',
            }}
          >
            {/* Anti-espiada: apenas a arte do próprio papel é renderizada */}
            <img
              src={isImpostor ? GAME_ASSETS.roles.impostor : GAME_ASSETS.roles.crewmate}
              alt={isImpostor ? 'Selo Impostor' : 'Selo Tripulante'}
              width={132}
              height={132}
              style={{
                borderRadius: 14,
                border: `2px solid ${isImpostor ? '#FF2E54' : '#22FF88'}`,
                marginBottom: 10,
                objectFit: 'cover',
              }}
            />
            <div
              style={{
                fontFamily: 'var(--font-display)',
                fontSize: '1.65rem',
                fontWeight: 700,
                color: isImpostor ? '#FF8098' : '#8DF3FF',
              }}
            >
              {isImpostor ? 'IMPOSTOR' : 'TRIPULANTE'}
            </div>
            <p style={{ margin: '8px 0 0', fontSize: '0.9rem' }}>
              {isImpostor
                ? 'Elimine tripulantes isolados, acione sabotagens matemáticas e disfarce-se nas tarefas.'
                : 'Complete as tarefas no Painel 2×2 para fechar a Barra de Tasks ou ejete os Impostores.'}
            </p>
            {isImpostor && fellowImpostors.length > 0 && (
              <p style={{ margin: '10px 0 0', fontSize: '0.86rem', color: '#FFD60A', fontWeight: 700 }}>
                Parceiro(s) Impostor(es):{' '}
                {fellowImpostors.map((f) => f.name).join(', ')}
              </p>
            )}
            <div className="tabular" style={{ marginTop: 10, fontSize: '0.8rem', color: '#A5B4D4' }}>
              Ocultação automática anti-espiada em {secondsLeft}s
            </div>
          </div>
        ) : (
          <div
            style={{
              margin: '14px 0',
              padding: 20,
              borderRadius: 14,
              border: '2px solid #445D9C',
              background: '#0B1122',
            }}
          >
            <Shield size={28} color="#00E5FF" />
            <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: '1.08rem', marginTop: 6 }}>
              Papel ocultado para proteger sua tela
            </div>
            <p style={{ margin: '4px 0 0', fontSize: '0.85rem', color: '#A5B4D4' }}>
              Segure o botão abaixo se precisar conferir novamente.
            </p>
          </div>
        )}

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, justifyContent: 'center' }}>
          <button
            type="button"
            className="btn"
            onPointerDown={() => setHidden(false)}
            onPointerUp={() => setHidden(true)}
            onPointerLeave={() => setHidden(true)}
            onClick={() => setHidden((h) => !h)}
          >
            {hidden ? <Eye size={16} /> : <EyeOff size={16} />}
            {hidden ? 'Segurar / Revelar Papel' : 'Ocultar Agora'}
          </button>
          <button type="button" className="btn btn-primary" onClick={onContinue}>
            Entrar na Nave Skeld
          </button>
        </div>
      </div>
    </div>
  );
}
