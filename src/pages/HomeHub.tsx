import { useState } from 'react';
import { Activity, ArrowRight, Lock, Monitor, Plus, Rocket, SlidersHorizontal, Trash2, Users } from 'lucide-react';
import { GAME_ASSETS } from '../data/assets';
import { MAX_PLAYERS_HARD, MAX_ROOMS } from '../engine/rules';
import { MODULE_METADATA } from '../data/tasksCatalog';
import { MatchPhase, MissionModule } from '../types/game';

export interface HubRoomOverview {
  roomId: string;
  code: string;
  label: string;
  phase: MatchPhase;
  playerCount: number;
  missionModule: MissionModule;
  completedTaskBlocks?: number;
  totalTaskBlocks?: number;
  hasActiveSabotage?: boolean;
  codeHidden?: boolean;
}

interface HomeHubProps {
  isRemoteMode: boolean;
  isTeacherAuthenticated: boolean;
  joinStatusHint?: string | null;
  rooms: HubRoomOverview[];
  onOpenTeacherAuth: () => void;
  onOpenCommandPanel?: () => void;
  onOpenTelao: () => void;
  onOpenDiagnostics: () => void;
  onCreateRoom: (label?: string) => Promise<void> | void;
  onDeleteRoom: (roomId: string) => Promise<void> | void;
  onOpenRoom: (roomId: string) => void;
  onJoinByCode: (code: string) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
}

export function HomeHub({
  isRemoteMode,
  isTeacherAuthenticated,
  joinStatusHint,
  rooms,
  onOpenTeacherAuth,
  onOpenCommandPanel,
  onOpenTelao,
  onOpenDiagnostics,
  onCreateRoom,
  onDeleteRoom,
  onOpenRoom,
  onJoinByCode,
}: HomeHubProps) {
  const [newRoomLabel, setNewRoomLabel] = useState('');
  const [joinCode, setJoinCode] = useState('');
  const [joinError, setJoinError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleJoinSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await onJoinByCode(joinCode);
      if (!res.ok) {
        setJoinError(res.error ?? 'Código não encontrado.');
        return;
      }
      setJoinError(null);
      setJoinCode('');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="alert-banner info" style={{ alignItems: 'center' }}>
        <img
          src={GAME_ASSETS.logo}
          alt=""
          width={52}
          height={52}
          style={{ objectFit: 'contain', flexShrink: 0 }}
        />
        <div style={{ flex: 1 }}>
          <strong style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Rocket size={16} /> Operação Nave Skeld — Missão Matemática
          </strong>
          <div style={{ fontSize: '0.9rem', marginTop: 2 }}>
            Até <strong>4 equipes independentes</strong> jogando juntas (faixa ideal:{' '}
            <strong>7–12 jogadores/sala</strong>; trava de segurança: 4–15). Resolva o Painel 2×2 e descubra os Impostores!
          </div>
        </div>
      </div>

      <div className="grid-2">
        <section className="card">
          <div className="card-header">
            <h2 className="card-title">Entrar em uma Equipe por Código</h2>
          </div>
          <form onSubmit={handleJoinSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div className="field">
              <label htmlFor="join-room-code">Código da sala (ex.: SKD-XXXX)</label>
              <input
                id="join-room-code"
                className="input tabular"
                placeholder="Digite o código da equipe"
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                disabled={busy}
              />
            </div>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              <ArrowRight size={16} /> {busy ? 'Entrando na sala, aguarde...' : 'Acessar Sala da Equipe'}
            </button>
            {busy && !joinStatusHint && (
              <div className="alert-banner info">
                <span>Entrando na sala, aguarde alguns segundos...</span>
              </div>
            )}
            {joinStatusHint && (
              <div className="alert-banner warning">
                <span>{joinStatusHint}</span>
              </div>
            )}
            {joinError && (
              <div className="alert-banner warning">
                <span>{joinError}</span>
              </div>
            )}
          </form>
        </section>

        <section className="card">
          <div className="card-header">
            <h2 className="card-title">Gerenciar Salas das Equipes</h2>
            <span className="badge badge-info tabular">
              {rooms.length}/{MAX_ROOMS} salas ativas
            </span>
          </div>

          {isRemoteMode && !isTeacherAuthenticated ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <p style={{ margin: 0, fontSize: '0.88rem', color: '#A5B4D4' }}>
                Apenas o professor autenticado pode criar ou administrar as 4 salas e abrir o Telão da turma.
              </p>
              <button type="button" className="btn btn-warning" onClick={onOpenTeacherAuth}>
                <Lock size={16} /> Entrar como Professor
              </button>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div className="field">
                <label htmlFor="new-room-label">Nome da nova equipe (opcional)</label>
                <input
                  id="new-room-label"
                  className="input"
                  placeholder={`Ex.: Equipe ${rooms.length + 1} (9º Ano A)`}
                  value={newRoomLabel}
                  onChange={(e) => setNewRoomLabel(e.target.value)}
                  disabled={rooms.length >= MAX_ROOMS || busy}
                />
              </div>
              <button
                type="button"
                className="btn btn-success"
                disabled={rooms.length >= MAX_ROOMS || busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    await onCreateRoom(newRoomLabel);
                    setNewRoomLabel('');
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                <Plus size={16} />
                {rooms.length >= MAX_ROOMS
                  ? `Limite de ${MAX_ROOMS} salas atingido`
                  : 'Criar Nova Sala de Equipe'}
              </button>
            </div>
          )}
        </section>
      </div>

      {(!isRemoteMode || isTeacherAuthenticated) && (
        <section className="card">
          <div className="card-header">
            <h2 className="card-title">
              <Users size={18} color="#00E5FF" />{' '}
              {isRemoteMode ? 'Telão do Professor — Salas da Turma' : 'Salas Independentes Disponíveis'}
            </h2>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {onOpenCommandPanel && (
                <button type="button" className="btn btn-primary btn-sm" onClick={onOpenCommandPanel}>
                  <SlidersHorizontal size={14} /> Painel de Comando
                </button>
              )}
              <button type="button" className="btn btn-sm" onClick={onOpenTelao}>
                <Monitor size={14} /> Abrir Telão (Projetor)
              </button>
              <button type="button" className="btn btn-sm" onClick={onOpenDiagnostics}>
                <Activity size={14} /> Diagnóstico
              </button>
            </div>
          </div>

          {rooms.length === 0 ? (
            <p style={{ margin: 0, color: '#A5B4D4', fontSize: '0.9rem' }}>
              Nenhuma sala criada ainda. Use o painel acima para criar até 4 equipes independentes.
            </p>
          ) : (
            <div className="grid-2">
              {rooms.map((room) => {
                const mod = MODULE_METADATA[room.missionModule];
                const phaseLabel =
                  room.phase === 'lobby'
                    ? 'Lobby (Aguardando)'
                    : room.phase === 'ended'
                      ? 'Encerrada'
                      : 'Em Partida';
                return (
                  <div
                    key={room.roomId}
                    className="card"
                    style={{
                      background: '#0B1122',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 10,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                      <div>
                        <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: '1.08rem' }}>
                          {room.label}
                        </div>
                        <div className="tabular" style={{ fontSize: '0.86rem', color: '#FFD60A', fontWeight: 700 }}>
                          Código: {room.codeHidden ? 'OCULTO' : room.code}
                        </div>
                      </div>
                      <span
                        className={`badge ${room.phase === 'lobby' ? 'badge-info' : room.phase === 'ended' ? 'badge-success' : 'badge-warning'}`}
                      >
                        {phaseLabel}
                      </span>
                    </div>

                    <div style={{ fontSize: '0.86rem', color: '#A5B4D4' }}>
                      <div>
                        Jogadores:{' '}
                        <strong className="tabular" style={{ color: '#F8FAFC' }}>
                          {room.playerCount}/{MAX_PLAYERS_HARD}
                        </strong>{' '}
                        (ideal: 7–12)
                      </div>
                      <div>Missão: {mod.label}</div>
                      {typeof room.completedTaskBlocks === 'number' && typeof room.totalTaskBlocks === 'number' && (
                        <div>
                          Barra de Tasks:{' '}
                          <strong className="tabular" style={{ color: '#22FF88' }}>
                            {room.completedTaskBlocks}/{room.totalTaskBlocks} blocos
                          </strong>
                        </div>
                      )}
                    </div>

                    <div style={{ display: 'flex', gap: 8, marginTop: 'auto' }}>
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        style={{ flex: 1 }}
                        onClick={() => onOpenRoom(room.roomId)}
                      >
                        Abrir Sala
                      </button>
                      {(rooms.length > 1 || isRemoteMode) && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          aria-label={`Remover ${room.label}`}
                          onClick={() => onDeleteRoom(room.roomId)}
                        >
                          <Trash2 size={14} />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
