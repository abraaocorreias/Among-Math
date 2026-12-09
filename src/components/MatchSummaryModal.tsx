import { Award, Bug, RotateCcw } from 'lucide-react';
import { GAME_ASSETS } from '../data/assets';
import { MatchRoomState } from '../types/game';
import { AstronautAvatar } from './AstronautAvatar';

interface MatchSummaryModalProps {
  room: MatchRoomState;
  activePlayerId: string;
  onBackToLobby: () => void;
}

export function MatchSummaryModal({
  room,
  activePlayerId,
  onBackToLobby,
}: MatchSummaryModalProps) {
  if (room.phase !== 'ended' || !room.winner) return null;

  const isCrewWin = room.winner === 'crewmate';
  const myLogs = room.attemptLogs.filter((l) => l.playerId === activePlayerId);
  const bugsByCategory = {
    montagem: myLogs.filter((l) => !l.isCorrect && l.errorCategory === 'montagem').length,
    multiplicacao: myLogs.filter((l) => !l.isCorrect && l.errorCategory === 'multiplicacao').length,
    divisao: myLogs.filter((l) => !l.isCorrect && l.errorCategory === 'divisao').length,
    conceito: myLogs.filter((l) => !l.isCorrect && l.errorCategory === 'conceito').length,
  };
  const myCorrect = myLogs.filter((l) => l.isCorrect).length;

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true">
      <div
        className="modal-panel"
        style={{
          maxWidth: 740,
          borderColor: isCrewWin ? '#22FF88' : '#FF2E54',
        }}
      >
        <div
          className={`alert-banner ${isCrewWin ? 'success' : 'danger'}`}
          style={{ marginBottom: 14, alignItems: 'center' }}
        >
          <img
            src={isCrewWin ? GAME_ASSETS.roles.crewmate : GAME_ASSETS.roles.impostor}
            alt={isCrewWin ? 'Vitória da Tripulação' : 'Vitória dos Impostores'}
            width={64}
            height={64}
            style={{ borderRadius: 12, objectFit: 'cover', flexShrink: 0 }}
          />
          <div>
            <div
              style={{
                fontFamily: 'var(--font-display)',
                fontSize: '1.25rem',
                fontWeight: 700,
                display: 'flex',
                alignItems: 'center',
                gap: 8,
              }}
            >
              <Award size={20} />
              {isCrewWin ? 'VITÓRIA DA TRIPULAÇÃO!' : 'VITÓRIA DOS IMPOSTORES!'}
            </div>
            <div style={{ fontSize: '0.92rem' }}>{room.victoryReason}</div>
          </div>
        </div>

        <div className="grid-2" style={{ marginBottom: 14 }}>
          <div className="card" style={{ background: '#0B1122' }}>
            <h3 style={{ margin: '0 0 10px', fontSize: '0.98rem', fontFamily: 'var(--font-display)' }}>
              Papéis Revelados da Equipe
            </h3>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 220, overflowY: 'auto' }}>
              {room.players.map((pl) => {
                const role = room.secrets[pl.id]?.role ?? 'crewmate';
                return (
                  <div
                    key={pl.id}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      fontSize: '0.86rem',
                    }}
                  >
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                      <AstronautAvatar suitColorId={pl.suitColorId} status={pl.status} size={28} />
                      {pl.name}
                    </span>
                    <span className={`badge ${role === 'impostor' ? 'badge-danger' : 'badge-success'}`}>
                      {role === 'impostor' ? 'Impostor' : 'Tripulante'}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="card" style={{ background: '#0B1122' }}>
            <h3 style={{ margin: '0 0 10px', fontSize: '0.98rem', fontFamily: 'var(--font-display)', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <Bug size={16} color="#FFD60A" />
              Debriefing do seu Scan Individual
            </h3>
            <p style={{ margin: '0 0 10px', fontSize: '0.85rem', color: '#A5B4D4' }}>
              Acertos registrados: <strong className="tabular" style={{ color: '#22FF88' }}>{myCorrect}</strong> · Confira se houve "bug" em alguma etapa do Painel 2×2:
            </p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: '0.86rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span>Montar o Painel 2×2 (Slots/Andares):</span>
                <strong className="tabular">{bugsByCategory.montagem} erro(s)</strong>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span>Multiplicar a diagonal cheia:</span>
                <strong className="tabular">{bugsByCategory.multiplicacao} erro(s)</strong>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span>Dividir pelo termo isolado:</span>
                <strong className="tabular">{bugsByCategory.divisao} erro(s)</strong>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span>Identificar proporção vs. não-proporção:</span>
                <strong className="tabular">{bugsByCategory.conceito} erro(s)</strong>
              </div>
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn-primary" onClick={onBackToLobby}>
            <RotateCcw size={16} /> Reiniciar Sala para Nova Rodada
          </button>
        </div>
      </div>
    </div>
  );
}
