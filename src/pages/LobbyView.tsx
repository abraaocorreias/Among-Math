import { useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Play,
  Sliders,
  UserPlus,
  Users,
} from 'lucide-react';
import { AstronautAvatar } from '../components/AstronautAvatar';
import { SUIT_COLORS } from '../data/suitColors';
import { MODULE_METADATA } from '../data/tasksCatalog';
import {
  MAX_PLAYERS_HARD,
  getAllowedImpostorCounts,
  getPlayerCountStatus,
} from '../engine/rules';
import { MatchRoomState, MissionModule, RoomConfig } from '../types/game';

interface LobbyViewProps {
  room: MatchRoomState;
  activePlayerId: string | null;
  isRemoteMode: boolean;
  canManageRoom: boolean;
  onBackToHub: () => void;
  onSelectActivePlayer: (playerId: string) => void;
  onJoinPlayer: (
    name: string,
    suitColorId: string,
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onPopulateDemo?: (count: number) => void;
  onUpdateConfig: (patch: Partial<RoomConfig>) => Promise<void> | void;
  onStartMatch: () => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
}

export function LobbyView({
  room,
  activePlayerId,
  isRemoteMode,
  canManageRoom,
  onBackToHub,
  onSelectActivePlayer,
  onJoinPlayer,
  onPopulateDemo,
  onUpdateConfig,
  onStartMatch,
}: LobbyViewProps) {
  const [nameInput, setNameInput] = useState('');
  const [chosenSuit, setChosenSuit] = useState(SUIT_COLORS[0].id);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const countStatus = getPlayerCountStatus(room.players.length);
  const allowedImpostors = getAllowedImpostorCounts(room.players.length);
  const usedColors = new Set(room.players.map((p) => p.suitColorId));
  const alreadyJoinedRemote =
    isRemoteMode && Boolean(activePlayerId && room.players.some((p) => p.id === activePlayerId));

  async function handleJoin(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await onJoinPlayer(nameInput, chosenSuit);
      if (!res.ok) {
        setErrorMsg(res.error ?? 'Erro ao entrar na sala.');
        return;
      }
      setNameInput('');
      setErrorMsg(null);
    } finally {
      setBusy(false);
    }
  }

  async function handleStart() {
    setBusy(true);
    try {
      const res = await onStartMatch();
      if (!res.ok) {
        setErrorMsg(res.error ?? 'Não foi possível iniciar a partida.');
      }
    } finally {
      setBusy(false);
    }
  }

  const badgeClass =
    countStatus.severity === 'ideal'
      ? 'badge-success'
      : countStatus.severity === 'too_few'
        ? 'badge-danger'
        : 'badge-warning';

  const bannerTone =
    countStatus.severity === 'ideal'
      ? 'success'
      : countStatus.severity === 'too_few'
        ? 'danger'
        : 'warning';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
        }}
      >
        <button type="button" className="btn btn-sm" onClick={onBackToHub}>
          <ArrowLeft size={16} /> Voltar para Salas (4 Equipes)
        </button>

        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
          <span className="badge badge-info tabular">CÓDIGO: {room.code}</span>
          <span className={`badge ${badgeClass} tabular`}>
            {room.players.length}/{MAX_PLAYERS_HARD} jogadores · {countStatus.badgeLabel}
          </span>
        </div>
      </div>

      <div className={`alert-banner ${bannerTone}`}>
        {countStatus.severity === 'ideal' ? (
          <CheckCircle2 size={18} style={{ flexShrink: 0 }} />
        ) : (
          <AlertTriangle size={18} style={{ flexShrink: 0 }} />
        )}
        <div>
          <strong>{room.label}</strong> — {countStatus.message}
        </div>
      </div>

      {isRemoteMode && canManageRoom && (
        <div className="alert-banner info">
          <span>
            <strong>Entrada em ondas no Wi-Fi escolar:</strong> se houver muitos alunos entrando ao mesmo tempo,
            libere o código em ondas de <strong>~15 alunos</strong> por vez para evitar limite de IP.
          </span>
        </div>
      )}

      <div className="grid-2">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {!alreadyJoinedRemote && (
            <section className="card">
              <div className="card-header">
                <h2 className="card-title">
                  <UserPlus size={18} color="#00E5FF" /> Entrar como Aluno na Sala
                </h2>
              </div>

              <form onSubmit={handleJoin} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div className="field">
                  <label htmlFor="player-name-input">Nome ou apelido</label>
                  <input
                    id="player-name-input"
                    className="input"
                    placeholder="Ex.: Mariana S."
                    value={nameInput}
                    onChange={(e) => setNameInput(e.target.value)}
                    disabled={room.players.length >= MAX_PLAYERS_HARD || busy}
                  />
                </div>

                <div className="field">
                  <label>Escolha a cor do traje</label>
                  <div className="swatch-grid">
                    {SUIT_COLORS.map((c) => {
                      const taken = usedColors.has(c.id);
                      const active = chosenSuit === c.id;
                      return (
                        <button
                          key={c.id}
                          type="button"
                          disabled={taken || busy}
                          className={`swatch-btn ${active ? 'active' : ''}`}
                          onClick={() => setChosenSuit(c.id)}
                          style={{ opacity: taken ? 0.35 : 1 }}
                        >
                          <span className="swatch-dot" style={{ background: c.hex }} />
                          <span>{c.name}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  <button
                    type="submit"
                    className="btn btn-primary"
                    disabled={room.players.length >= MAX_PLAYERS_HARD || busy}
                  >
                    {busy ? 'Entrando...' : 'Entrar no Lobby'}
                  </button>
                  {!isRemoteMode && onPopulateDemo && (
                    <button
                      type="button"
                      className="btn"
                      onClick={() => onPopulateDemo(8)}
                      disabled={room.players.length >= 8}
                    >
                      Preencher 8 jogadores (teste rápido)
                    </button>
                  )}
                </div>
              </form>
            </section>
          )}

          <section className="card">
            <div className="card-header">
              <h2 className="card-title">
                <Users size={18} color="#22FF88" /> Jogadores Conectados ({room.players.length})
              </h2>
            </div>
            {room.players.length === 0 ? (
              <p style={{ margin: 0, color: '#A5B4D4', fontSize: '0.9rem' }}>
                Nenhum aluno conectado ainda. Compartilhe o código{' '}
                <strong className="tabular">{room.code}</strong> com a equipe.
              </p>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {room.players.map((pl) => {
                  const isActive = pl.id === activePlayerId;
                  return (
                    <div
                      key={pl.id}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                        padding: '8px 10px',
                        borderRadius: 10,
                        background: isActive ? '#082438' : '#0B1122',
                        border: `2px solid ${isActive ? '#00E5FF' : '#2A3B66'}`,
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                        <AstronautAvatar suitColorId={pl.suitColorId} size={36} />
                        <strong>{pl.name}</strong>
                      </div>
                      {!isRemoteMode ? (
                        <button
                          type="button"
                          className={`btn btn-sm ${isActive ? 'btn-primary' : ''}`}
                          onClick={() => onSelectActivePlayer(pl.id)}
                        >
                          {isActive ? 'Dispositivo Ativo' : 'Assumir Tela'}
                        </button>
                      ) : isActive ? (
                        <span className="badge badge-info">Você</span>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>

        <section className="card" style={{ height: 'fit-content' }}>
          <div className="card-header">
            <h2 className="card-title">
              <Sliders size={18} color="#FFD60A" /> Configurações da Missão (Professor)
            </h2>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className="field">
              <label htmlFor="mission-module-select">Módulo da Sequência Didática</label>
              <select
                id="mission-module-select"
                className="select"
                disabled={!canManageRoom}
                value={room.config.missionModule}
                onChange={(e) =>
                  onUpdateConfig({ missionModule: e.target.value as MissionModule })
                }
              >
                {(Object.keys(MODULE_METADATA) as MissionModule[]).map((modKey) => (
                  <option key={modKey} value={modKey}>
                    {MODULE_METADATA[modKey].label}
                  </option>
                ))}
              </select>
              <span style={{ fontSize: '0.82rem', color: '#A5B4D4' }}>
                {MODULE_METADATA[room.config.missionModule].subtitle} · Barra de{' '}
                <strong style={{ color: '#22FF88' }}>
                  {MODULE_METADATA[room.config.missionModule].totalBlocks} blocos
                </strong>
              </span>
            </div>

            <div className="grid-2">
              <div className="field">
                <label htmlFor="impostor-count-select">Quantidade de Impostores</label>
                <select
                  id="impostor-count-select"
                  className="select"
                  disabled={!canManageRoom}
                  value={room.config.impostorCount}
                  onChange={(e) =>
                    onUpdateConfig({ impostorCount: Number(e.target.value) })
                  }
                >
                  {allowedImpostors.map((n) => (
                    <option key={n} value={n}>
                      {n} Impostor{n > 1 ? 'es' : ''}
                    </option>
                  ))}
                </select>
              </div>

              <div className="field">
                <label htmlFor="kill-cd-select">Cooldown de Eliminação</label>
                <select
                  id="kill-cd-select"
                  className="select"
                  disabled={!canManageRoom}
                  value={room.config.killCooldownSeconds}
                  onChange={(e) =>
                    onUpdateConfig({ killCooldownSeconds: Number(e.target.value) })
                  }
                >
                  <option value={25}>25 segundos</option>
                  <option value={35}>35 segundos (Padrão)</option>
                  <option value={45}>45 segundos</option>
                  <option value={55}>55 segundos</option>
                </select>
              </div>
            </div>

            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                padding: 10,
                borderRadius: 10,
                background: '#0B1122',
                border: '2px solid #2A3B66',
                cursor: canManageRoom ? 'pointer' : 'not-allowed',
                opacity: canManageRoom ? 1 : 0.7,
              }}
            >
              <input
                type="checkbox"
                disabled={!canManageRoom}
                checked={room.config.chatEnabledInMeetings}
                onChange={(e) =>
                  onUpdateConfig({ chatEnabledInMeetings: e.target.checked })
                }
              />
              <span>
                Habilitar chat de texto nas Reuniões (desmarque para Discussão apenas Oral)
              </span>
            </label>

            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                padding: 10,
                borderRadius: 10,
                background: '#0B1122',
                border: '2px solid #2A3B66',
                cursor: canManageRoom ? 'pointer' : 'not-allowed',
                opacity: canManageRoom ? 1 : 0.7,
              }}
            >
              <input
                type="checkbox"
                disabled={!canManageRoom}
                checked={room.config.revealRoleOnEject}
                onChange={(e) =>
                  onUpdateConfig({ revealRoleOnEject: e.target.checked })
                }
              />
              <span>Revelar se o jogador ejetado era Tripulante ou Impostor</span>
            </label>

            {errorMsg && (
              <div className="alert-banner danger">
                <AlertTriangle size={18} />
                <span>{errorMsg}</span>
              </div>
            )}

            {canManageRoom ? (
              <button
                type="button"
                className="btn btn-success"
                disabled={!countStatus.canStart || busy}
                onClick={handleStart}
              >
                <Play size={16} />
                {busy
                  ? 'Iniciando partida...'
                  : countStatus.canStart
                    ? `Iniciar Partida (${room.players.length} jogadores)`
                    : 'Aguardando mínimo de 4 jogadores'}
              </button>
            ) : (
              <div className="alert-banner info">
                <span>Aguardando o professor iniciar a partida desta sala...</span>
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
