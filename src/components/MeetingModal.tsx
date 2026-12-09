import { useState } from 'react';
import { MessageSquare, Send, ShieldAlert, SkipForward, Users } from 'lucide-react';
import { GAME_ASSETS } from '../data/assets';
import { MatchRoomState, PlayerPublic } from '../types/game';
import { AstronautAvatar } from './AstronautAvatar';

interface MeetingModalProps {
  room: MatchRoomState;
  activePlayer: PlayerPublic;
  onAdvanceToVoting: () => Promise<void> | void;
  onSendChat: (
    text: string,
    channel?: 'meeting_alive' | 'ghost',
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onCastVote: (target: string | 'skip') => Promise<void> | void;
  onFinalizeVoting: () => Promise<void> | void;
  onResumeAfterEjection: () => Promise<void> | void;
}

export function MeetingModal({
  room,
  activePlayer,
  onAdvanceToVoting,
  onSendChat,
  onCastVote,
  onFinalizeVoting,
  onResumeAfterEjection,
}: MeetingModalProps) {
  const [chatDraft, setChatDraft] = useState('');
  const [chatError, setChatError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  const meeting = room.meeting;
  if (!meeting) return null;

  const isDiscussion = room.phase === 'meeting_discussion';
  const isVoting = room.phase === 'meeting_voting';
  const isEjection = room.phase === 'ejection';
  const isAlive = activePlayer.status === 'alive';

  const alivePlayers = room.players.filter((p) => p.status === 'alive');
  const totalVoters = alivePlayers.length;
  const votesCastCount = room.players.filter(
    (p) => p.status === 'alive' && (p.hasVotedCurrentMeeting || Boolean(meeting.votes[p.id])),
  ).length;
  const myVote = meeting.votes[activePlayer.id];

  const bannerSrc =
    meeting.reason === 'body_report'
      ? GAME_ASSETS.effects.elimination
      : GAME_ASSETS.effects.emergencyMeeting;

  async function handleSend(e: React.FormEvent) {
    e.preventDefault();
    setSending(true);
    try {
      const channel = isAlive ? 'meeting_alive' : 'ghost';
      const res = await onSendChat(chatDraft, channel);
      if (!res.ok) {
        setChatError(res.error ?? 'Não foi possível enviar.');
        return;
      }
      setChatDraft('');
      setChatError(null);
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true">
      <div className="modal-panel" style={{ maxWidth: 790, borderColor: '#FFD60A' }}>
        <img
          src={bannerSrc}
          alt={
            meeting.reason === 'body_report'
              ? 'Alerta de tripulante caído'
              : 'Reunião de Emergência'
          }
          className="modal-banner-img"
        />

        <div className="card-header">
          <div>
            <div style={{ fontSize: '0.8rem', color: '#FF8098', fontWeight: 800 }}>
              {meeting.reason === 'body_report'
                ? `TRIPULANTE CAÍDO REPORTADO (${meeting.victimName ?? 'Colega'})`
                : 'REUNIÃO DE EMERGÊNCIA CONVOCADA'}
            </div>
            <h2 className="card-title">
              <ShieldAlert size={18} color="#FFD60A" />
              Convocada por {meeting.calledByName}
            </h2>
          </div>
          <span className="badge badge-warning">
            {isDiscussion
              ? 'Fase: Discussão'
              : isVoting
                ? `Votação (${votesCastCount}/${totalVoters})`
                : 'Resultado da Ejeção'}
          </span>
        </div>

        {isEjection && meeting.ejectionResult ? (
          <div style={{ padding: '16px 0', textAlign: 'center' }}>
            <div
              className={`alert-banner ${meeting.ejectionResult.ejectedPlayerId ? 'warning' : 'info'}`}
              style={{ justifyContent: 'center', marginBottom: 16 }}
            >
              <strong>{meeting.ejectionResult.reasonText}</strong>
            </div>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => onResumeAfterEjection()}
            >
              Continuar Operação
            </button>
          </div>
        ) : (
          <div className="grid-2">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <strong style={{ fontSize: '0.92rem', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <Users size={15} color="#00E5FF" /> Tripulação ({alivePlayers.length} vivos)
                </strong>
                {isDiscussion && (
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    onClick={() => onAdvanceToVoting()}
                  >
                    Abrir Votação Agora
                  </button>
                )}
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 280, overflowY: 'auto' }}>
                {room.players.map((pl) => {
                  const playerAlive = pl.status === 'alive';
                  const hasVoted = Boolean(pl.hasVotedCurrentMeeting || meeting.votes[pl.id]);
                  const isMyTarget = myVote === pl.id;
                  return (
                    <div
                      key={pl.id}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                        padding: '7px 10px',
                        borderRadius: 10,
                        background: isMyTarget ? '#300A16' : '#0B1122',
                        border: `2px solid ${isMyTarget ? '#FF2E54' : '#2A3B66'}`,
                        opacity: playerAlive ? 1 : 0.55,
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <AstronautAvatar suitColorId={pl.suitColorId} status={pl.status} size={32} />
                        <div>
                          <div style={{ fontWeight: 800, fontSize: '0.9rem' }}>
                            {pl.name} {pl.id === activePlayer.id ? '(Você)' : ''}
                          </div>
                          <div style={{ fontSize: '0.76rem', color: '#A5B4D4' }}>
                            {playerAlive ? (hasVoted ? 'Já votou' : 'Aguardando voto') : 'Fora da votação'}
                          </div>
                        </div>
                      </div>

                      {isVoting && isAlive && playerAlive && (
                        <button
                          type="button"
                          className={`btn btn-sm ${isMyTarget ? 'btn-danger' : ''}`}
                          onClick={() => onCastVote(pl.id)}
                        >
                          {isMyTarget ? 'Votado' : 'Votar'}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>

              {isVoting && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 4 }}>
                  {isAlive && (
                    <button
                      type="button"
                      className={`btn btn-sm ${myVote === 'skip' ? 'btn-warning' : ''}`}
                      onClick={() => onCastVote('skip')}
                    >
                      <SkipForward size={14} /> {myVote === 'skip' ? 'Pulou Voto' : 'Pular Voto'}
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-sm btn-success"
                    onClick={() => onFinalizeVoting()}
                  >
                    Apurar Votos ({votesCastCount}/{totalVoters})
                  </button>
                </div>
              )}
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <strong style={{ fontSize: '0.92rem', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <MessageSquare size={15} color="#00E5FF" /> Discussão da Equipe
              </strong>

              {!room.config.chatEnabledInMeetings && isAlive ? (
                <div className="alert-banner info">
                  <span>
                    <strong>Modo Discussão Oral Ativo:</strong> o professor desativou o chat de texto para esta sala. Conversem em voz na sala e registrem o voto ao lado.
                  </span>
                </div>
              ) : (
                <>
                  <div className="chat-box">
                    {meeting.chatMessages.length === 0 ? (
                      <div style={{ color: '#A5B4D4', fontSize: '0.85rem' }}>
                        Nenhuma mensagem ainda. Compartilhem onde estavam e qual tarefa resolveram!
                      </div>
                    ) : (
                      meeting.chatMessages.map((m) => (
                        <div key={m.id} className="chat-msg">
                          <strong style={{ color: m.channel === 'ghost' ? '#D946EF' : '#00E5FF' }}>
                            {m.channel === 'ghost' ? `[Fantasma] ${m.senderName}` : m.senderName}:
                          </strong>{' '}
                          <span>{m.text}</span>
                        </div>
                      ))
                    )}
                  </div>
                  {isAlive || !isAlive ? (
                    <form onSubmit={handleSend} style={{ display: 'flex', gap: 6 }}>
                      <input
                        className="input"
                        disabled={sending}
                        placeholder={
                          isAlive
                            ? 'Escreva sua pista (intervalo 3s)...'
                            : 'Chat secreto dos fantasmas (vivos não leem)...'
                        }
                        value={chatDraft}
                        onChange={(e) => setChatDraft(e.target.value)}
                      />
                      <button type="submit" className="btn btn-primary" disabled={sending} aria-label="Enviar mensagem">
                        <Send size={16} />
                      </button>
                    </form>
                  ) : null}
                  {chatError && (
                    <div style={{ fontSize: '0.8rem', color: '#FFD60A' }}>{chatError}</div>
                  )}
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
