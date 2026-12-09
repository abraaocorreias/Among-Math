import { useEffect, useState } from 'react';
import {
  AlertOctagon,
  ArrowLeft,
  CheckCircle2,
  Compass,
  Eye,
  Grid,
  Megaphone,
  RotateCcw,
  Skull,
  WifiOff,
  Wrench,
  Zap,
} from 'lucide-react';
import { AstronautAvatar } from '../components/AstronautAvatar';
import { MatchSummaryModal } from '../components/MatchSummaryModal';
import { MeetingModal } from '../components/MeetingModal';
import { RoleRevealModal } from '../components/RoleRevealModal';
import { SkeldMap } from '../components/SkeldMap';
import { SkeldWalkCanvas } from '../components/SkeldWalkCanvas';
import { TaskModal } from '../components/TaskModal';
import { TaskProgressBar } from '../components/TaskProgressBar';
import { GAME_ASSETS } from '../data/assets';
import { SKELD_SECTORS } from '../data/skeldMap';
import {
  MODULE_METADATA,
  SABOTAGES_CATALOG,
  TASKS_CATALOG,
} from '../data/tasksCatalog';
import { soundEngine } from '../services/soundEngine';
import {
  ConnectionStatus,
  ErrorCategory,
  MatchRoomState,
  RoomSectorId,
  SabotageId,
  StepValidationResult,
  TaskDefinition,
} from '../types/game';

interface MatchViewProps {
  room: MatchRoomState;
  activePlayerId: string;
  isRemoteMode: boolean;
  canManageRoom: boolean;
  connStatus?: ConnectionStatus;
  reduceMotion?: boolean;
  economyMode?: boolean;
  autoFallbackReason?: string | null;
  onClearFallbackNotice?: () => void;
  getServerNowMs: () => number;
  onReconnect?: () => void;
  onSelectActivePlayer: (playerId: string) => void;
  onBackToHub: () => void;
  onFinishRoleReveal: () => Promise<void> | void;
  onMoveToSector: (
    playerId: string,
    sectorId: RoomSectorId,
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onValidateTaskStep: (
    playerId: string,
    taskId: string,
    step: string,
    payload: Record<string, unknown>,
  ) => Promise<StepValidationResult>;
  onValidateSabotageStep: (
    sabotageId: SabotageId,
    mode: 'trigger' | 'resolve',
    step: string,
    payload: Record<string, unknown>,
  ) => Promise<StepValidationResult>;
  onTaskAttemptError: (
    playerId: string,
    taskId: string,
    errorCategory: ErrorCategory,
    shortCircuit?: boolean,
  ) => void;
  onCompleteTask: (
    playerId: string,
    taskId: string,
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onEliminate: (
    impostorId: string,
    targetId: string,
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onTriggerSabotage: (
    impostorId: string,
    sabotageId: SabotageId,
    payload: Record<string, unknown>,
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onResolveSabotage: (
    playerId: string,
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onStartMeeting: (
    callerId: string,
    reason: 'body_report' | 'emergency_button',
    bodyId?: string,
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onAdvanceToVoting: () => Promise<void> | void;
  onSendChat: (
    senderId: string,
    text: string,
    channel?: 'meeting_alive' | 'ghost',
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onCastVote: (voterId: string, target: string | 'skip') => Promise<void> | void;
  onFinalizeVoting: () => Promise<void> | void;
  onResumeAfterEjection: () => Promise<void> | void;
  onResetToLobby: () => Promise<void> | void;
}

export function MatchView({
  room,
  activePlayerId,
  isRemoteMode,
  canManageRoom,
  connStatus = 'online',
  reduceMotion = false,
  economyMode = false,
  autoFallbackReason = null,
  onClearFallbackNotice,
  getServerNowMs,
  onReconnect,
  onSelectActivePlayer,
  onBackToHub,
  onFinishRoleReveal,
  onMoveToSector,
  onValidateTaskStep,
  onValidateSabotageStep,
  onTaskAttemptError,
  onCompleteTask,
  onEliminate,
  onTriggerSabotage,
  onResolveSabotage,
  onStartMeeting,
  onAdvanceToVoting,
  onSendChat,
  onCastVote,
  onFinalizeVoting,
  onResumeAfterEjection,
  onResetToLobby,
}: MatchViewProps) {
  const [openTask, setOpenTask] = useState<TaskDefinition | null>(null);
  const [openDisarmSabotage, setOpenDisarmSabotage] = useState(false);
  const [openImpostorSabotage, setOpenImpostorSabotage] = useState<SabotageId | null>(null);
  const [holdPeekRole, setHoldPeekRole] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [nowTick, setNowTick] = useState(() => getServerNowMs());
  const [mapMode, setMapMode] = useState<'walk' | 'graph'>(() => {
    try {
      const saved = localStorage.getItem('skeld_control_mode_v1');
      if (saved === 'graph' || saved === 'walk') return saved;
    } catch {
      // ignora
    }
    return 'walk';
  });
  const [eliminationCue, setEliminationCue] = useState<string | null>(null);
  const [localFallbackNotice, setLocalFallbackNotice] = useState<string | null>(null);

  useEffect(() => {
    if (autoFallbackReason) {
      setMapMode('graph');
      setLocalFallbackNotice(autoFallbackReason);
    }
  }, [autoFallbackReason]);

  const handleAutoFallbackGraph = (reason: string) => {
    setMapMode('graph');
    try {
      localStorage.setItem('skeld_control_mode_v1', 'graph');
    } catch {
      // ignora
    }
    setLocalFallbackNotice(reason);
  };

  useEffect(() => {
    const interval = window.setInterval(() => setNowTick(getServerNowMs()), 1000);
    return () => window.clearInterval(interval);
  }, [getServerNowMs]);

  useEffect(() => {
    if (room.activeSabotage && !room.activeSabotage.resolved) {
      soundEngine.playSabotageAlarm();
    }
  }, [room.activeSabotage?.id, room.activeSabotage?.resolved]);

  useEffect(() => {
    if (room.phase === 'ended' && room.winner) {
      const activeIsImp = room.secrets[activePlayerId]?.role === 'impostor';
      const won =
        (room.winner === 'impostor' && activeIsImp) ||
        (room.winner === 'crewmate' && !activeIsImp);
      if (won) soundEngine.playVictorySting();
      else soundEngine.playDefeatSting();
    }
  }, [room.phase, room.winner, room.secrets, activePlayerId]);

  const activePlayer =
    room.players.find((p) => p.id === activePlayerId) ?? room.players[0];
  if (!activePlayer) return null;

  const secret = room.secrets[activePlayer.id];
  const role = secret?.role ?? 'crewmate';
  const isImpostor = role === 'impostor';
  const isGhost = activePlayer.status === 'ghost';
  const isEjected = activePlayer.status === 'ejected';
  const isAlive = activePlayer.status === 'alive';

  const fellowImpostors = isImpostor
    ? room.players.filter(
        (p) =>
          p.id !== activePlayer.id &&
          (secret?.fellowImpostorIds?.includes(p.id) ||
            room.secrets[p.id]?.role === 'impostor'),
      )
    : [];

  const assignedTasks = room.assignedTaskIds
    .map((id) => TASKS_CATALOG[id])
    .filter((t): t is TaskDefinition => Boolean(t));

  const doneSet = new Set(
    isImpostor ? activePlayer.fakeTaskIds : activePlayer.completedTaskIds,
  );

  const pendingTaskSectors = new Set<RoomSectorId>();
  const tasksInSectorMap = {} as Record<RoomSectorId, TaskDefinition[]>;
  for (const t of assignedTasks) {
    if (!tasksInSectorMap[t.sectorId]) tasksInSectorMap[t.sectorId] = [];
    tasksInSectorMap[t.sectorId].push(t);
    if (!doneSet.has(t.id)) {
      pendingTaskSectors.add(t.sectorId);
    }
  }

  const sectorTasks = tasksInSectorMap[activePlayer.sectorId] ?? [];
  const sectorPlayers = room.players.filter(
    (p) =>
      p.id !== activePlayer.id &&
      p.sectorId === activePlayer.sectorId &&
      p.status === 'alive',
  );
  const sectorBodies = room.bodies.filter(
    (b) => b.sectorId === activePlayer.sectorId,
  );
  const killTargets = isImpostor
    ? sectorPlayers.filter(
        (p) =>
          !secret?.fellowImpostorIds?.includes(p.id) &&
          room.secrets[p.id]?.role !== 'impostor',
      )
    : [];

  const immunityRemaining =
    room.immunityEndsAt && nowTick < room.immunityEndsAt
      ? Math.ceil((room.immunityEndsAt - nowTick) / 1000)
      : 0;

  const killCooldownRemaining =
    secret?.lastKillAt !== null && secret?.lastKillAt !== undefined
      ? Math.max(
          0,
          Math.ceil(
            room.config.killCooldownSeconds - (nowTick - secret.lastKillAt) / 1000,
          ),
        )
      : 0;

  const sabotageRemaining =
    room.activeSabotage && !room.activeSabotage.resolved
      ? Math.max(0, Math.ceil((room.activeSabotage.expiresAt - nowTick) / 1000))
      : 0;

  async function runWithFeedback(
    fn: () => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string },
  ) {
    const res = await fn();
    if (!res.ok) {
      setActionError(res.error ?? 'Ação indisponível.');
    } else {
      setActionError(null);
    }
    return res;
  }

  function toggleMapMode() {
    const next = mapMode === 'walk' ? 'graph' : 'walk';
    setMapMode(next);
    try {
      localStorage.setItem('skeld_control_mode_v1', next);
    } catch {
      // ignora
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 8,
        }}
      >
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <button type="button" className="btn btn-sm" onClick={onBackToHub}>
            <ArrowLeft size={14} /> Salas
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={toggleMapMode}
          >
            {mapMode === 'walk' ? <Grid size={14} /> : <Compass size={14} />}
            {mapMode === 'walk' ? 'Usar Modo Grafo' : 'Usar Modo Andar'}
          </button>
          {canManageRoom && (
            <button type="button" className="btn btn-sm" onClick={() => onResetToLobby()}>
              <RotateCcw size={14} /> Reiniciar Sala
            </button>
          )}
        </div>

        <button
          type="button"
          className="btn btn-sm"
          onPointerDown={() => setHoldPeekRole(true)}
          onPointerUp={() => setHoldPeekRole(false)}
          onPointerLeave={() => setHoldPeekRole(false)}
          onClick={() => setHoldPeekRole((v) => !v)}
        >
          <Eye size={14} />
          {holdPeekRole
            ? isImpostor
              ? 'PAPEL: IMPOSTOR'
              : 'PAPEL: TRIPULANTE'
            : 'Segurar para ver meu papel'}
        </button>
      </div>

      {!isRemoteMode && (
        <div className="proto-switcher">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <AstronautAvatar
              suitColorId={activePlayer.suitColorId}
              status={activePlayer.status}
              size={36}
            />
            <div style={{ fontSize: '0.86rem' }}>
              <strong>Controlando agora:</strong> {activePlayer.name}{' '}
              {isGhost && <span className="badge badge-info">Fantasma (fazendo tasks)</span>}
              {isEjected && <span className="badge badge-danger">Ejetado</span>}
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <label htmlFor="proto-player-switch" style={{ fontSize: '0.8rem', color: '#A5B4D4' }}>
              Simular dispositivo de:
            </label>
            <select
              id="proto-player-switch"
              className="select"
              style={{ width: 'auto', minHeight: 36, padding: '4px 10px' }}
              value={activePlayer.id}
              onChange={(e) => {
                onSelectActivePlayer(e.target.value);
                setHoldPeekRole(false);
                setActionError(null);
              }}
            >
              {room.players.map((p) => {
                const pRole = room.secrets[p.id]?.role === 'impostor' ? 'IMP' : 'TRIP';
                return (
                  <option key={p.id} value={p.id}>
                    {p.name} ({pRole} · {p.status})
                  </option>
                );
              })}
            </select>
          </div>
        </div>
      )}

      {localFallbackNotice && (
        <div className="alert-banner info" role="status" style={{ justifyContent: 'space-between' }}>
          <span>
            <strong>Modo Grafo ativado automaticamente:</strong> {localFallbackNotice}
          </span>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              setLocalFallbackNotice(null);
              onClearFallbackNotice?.();
            }}
          >
            Entendi
          </button>
        </div>
      )}

      {room.isPaused && (
        <div className="alert-banner warning" role="status">
          <span>
            <strong>Partida pausada pelo professor.</strong> Aguarde a orientação na sala antes de
            continuar as tasks ou reuniões.
          </span>
        </div>
      )}

      {room.broadcastMessage && (
        <div className="alert-banner info" role="status">
          <span>
            <strong>Aviso do Professor:</strong> {room.broadcastMessage}
          </span>
        </div>
      )}

      <TaskProgressBar
        completedBlocks={room.completedTaskBlocks}
        totalBlocks={room.totalTaskBlocks}
        moduleLabel={MODULE_METADATA[room.config.missionModule].label}
      />

      {room.activeSabotage && !room.activeSabotage.resolved && (
        <div className="alert-banner danger neon-pulse" style={{ alignItems: 'center' }}>
          <img
            src={GAME_ASSETS.effects.sabotage}
            alt=""
            width={68}
            height={42}
            style={{ borderRadius: 8, objectFit: 'cover', flexShrink: 0 }}
          />
          <div style={{ flex: 1 }}>
            <strong style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <AlertOctagon size={18} /> SABOTAGEM ATIVA: {room.activeSabotage.title}
            </strong>{' '}
            — Tempo restante: <span className="tabular">{sabotageRemaining}s</span>. Vá até{' '}
            <strong>{SKELD_SECTORS[room.activeSabotage.sectorId].name}</strong> para desarmar!
          </div>
          {isAlive && activePlayer.sectorId === room.activeSabotage.sectorId && (
            <button
              type="button"
              className="btn btn-sm btn-warning"
              onClick={() => setOpenDisarmSabotage(true)}
            >
              <Wrench size={14} /> Desarmar Agora
            </button>
          )}
        </div>
      )}

      {actionError && (
        <div className="alert-banner warning">
          <span>{actionError}</span>
        </div>
      )}

      {isRemoteMode && connStatus !== 'online' && (
        <div className="alert-banner warning">
          <WifiOff size={16} />
          <span style={{ flex: 1 }}>
            Conexão oscilando ({connStatus}). Tentando recuperar seu estado da partida automaticamente...
          </span>
          {onReconnect && (
            <button type="button" className="btn btn-sm" onClick={onReconnect}>
              Reconectar agora
            </button>
          )}
        </div>
      )}

      {eliminationCue && (
        <div className={`alert-banner danger ${reduceMotion ? '' : 'neon-pulse'}`} style={{ alignItems: 'center' }}>
          <img
            src={GAME_ASSETS.effects.elimination}
            alt=""
            width={62}
            height={42}
            style={{ borderRadius: 8, objectFit: 'cover', flexShrink: 0 }}
          />
          <strong>{eliminationCue}</strong>
        </div>
      )}

      <div className="match-layout">
        {mapMode === 'walk' ? (
          <SkeldWalkCanvas
            roomId={room.roomId}
            isRemoteMode={isRemoteMode}
            activePlayer={activePlayer}
            isImpostor={isImpostor}
            players={room.players}
            bodies={room.bodies}
            activeSabotage={room.activeSabotage}
            assignedTaskIds={room.assignedTaskIds}
            doneTaskIds={doneSet}
            canEliminateNow={immunityRemaining === 0 && killCooldownRemaining === 0}
            reduceMotion={reduceMotion}
            economyMode={economyMode}
            onAutoFallbackGraph={handleAutoFallbackGraph}
            onMoveToSector={(sec) => runWithFeedback(() => onMoveToSector(activePlayer.id, sec))}
            onOpenTask={(tid) => {
              const t = TASKS_CATALOG[tid];
              if (t) setOpenTask(t);
            }}
            onOpenSabotageDisarm={() => setOpenDisarmSabotage(true)}
            onCallEmergency={() => {
              soundEngine.playMeetingCall();
              void runWithFeedback(() => onStartMeeting(activePlayer.id, 'emergency_button'));
            }}
            onReportBody={(bid) => {
              soundEngine.playBodyReported();
              void runWithFeedback(() => onStartMeeting(activePlayer.id, 'body_report', bid));
            }}
            onEliminatePlayer={(tid) => {
              soundEngine.playElimination();
              setEliminationCue('Eliminação executada! Afaste-se do setor.');
              window.setTimeout(() => setEliminationCue(null), reduceMotion ? 2200 : 1800);
              void runWithFeedback(() => onEliminate(activePlayer.id, tid));
            }}
          />
        ) : (
          <SkeldMap
            currentSectorId={activePlayer.sectorId}
            players={room.players}
            bodies={room.bodies}
            activeSabotage={room.activeSabotage}
            pendingTaskSectors={pendingTaskSectors}
            tasksInSectorMap={tasksInSectorMap}
            onMoveToSector={(sec) =>
              void runWithFeedback(() => onMoveToSector(activePlayer.id, sec))
            }
          />
        )}

        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <section className="card">
            <div className="card-header">
              <h2 className="card-title">
                <img
                  src={GAME_ASSETS.sectors[activePlayer.sectorId]}
                  alt=""
                  width={26}
                  height={26}
                  style={{ objectFit: 'contain' }}
                />
                Setor: {SKELD_SECTORS[activePlayer.sectorId].name}
              </h2>
            </div>

            <p style={{ margin: '0 0 12px', fontSize: '0.86rem', color: '#A5B4D4' }}>
              {SKELD_SECTORS[activePlayer.sectorId].description}
            </p>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 12 }}>
              <strong style={{ fontSize: '0.88rem' }}>
                Tarefas neste setor {isImpostor ? '(Modo Disfarce)' : ''}:
              </strong>
              {sectorTasks.length === 0 ? (
                <div style={{ fontSize: '0.85rem', color: '#A5B4D4' }}>
                  Nenhuma tarefa atribuída neste setor para este módulo.
                </div>
              ) : (
                sectorTasks.map((t) => {
                  const done = doneSet.has(t.id);
                  return (
                    <button
                      key={t.id}
                      type="button"
                      disabled={isEjected || done}
                      className={`btn ${done ? 'btn-success' : 'btn-primary'}`}
                      style={{ justifyContent: 'space-between' }}
                      onClick={() => setOpenTask(t)}
                    >
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, textAlign: 'left' }}>
                        {done ? <CheckCircle2 size={16} /> : <Wrench size={16} />}
                        {t.title}
                      </span>
                      <span className="tabular" style={{ fontSize: '0.78rem' }}>
                        {done ? 'Concluída' : `Nível ${t.difficulty}`}
                      </span>
                    </button>
                  );
                })
              )}
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {isAlive && sectorBodies.length > 0 && (
                <button
                  type="button"
                  className="btn btn-warning"
                  onClick={() => {
                    soundEngine.playBodyReported();
                    void runWithFeedback(() =>
                      onStartMeeting(activePlayer.id, 'body_report', sectorBodies[0].id),
                    );
                  }}
                >
                  <Megaphone size={16} /> Reportar {sectorBodies[0].victimName}
                </button>
              )}

              {isAlive && activePlayer.sectorId === 'cafeteria' && (
                <button
                  type="button"
                  className="btn btn-warning"
                  disabled={activePlayer.emergencyCallsUsed >= 1}
                  onClick={() => {
                    soundEngine.playMeetingCall();
                    void runWithFeedback(() =>
                      onStartMeeting(activePlayer.id, 'emergency_button'),
                    );
                  }}
                >
                  <Megaphone size={16} />
                  {activePlayer.emergencyCallsUsed >= 1
                    ? 'Botão de Emergência já usado'
                    : 'Convocar Reunião de Emergência'}
                </button>
              )}
            </div>

            {isImpostor && isAlive && (
              <div
                style={{
                  marginTop: 14,
                  paddingTop: 12,
                  borderTop: '2px solid #2A3B66',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                }}
              >
                <strong style={{ fontSize: '0.88rem', color: '#FF8098' }}>
                  Ações Secretas de Impostor
                </strong>

                {immunityRemaining > 0 && (
                  <div className="tabular" style={{ fontSize: '0.82rem', color: '#FFD60A' }}>
                    Imunidade inicial da rodada: {immunityRemaining}s
                  </div>
                )}

                {killTargets.length === 0 ? (
                  <div style={{ fontSize: '0.84rem', color: '#A5B4D4' }}>
                    Nenhum tripulante vivo neste setor para eliminar.
                  </div>
                ) : (
                  killTargets.map((target) => (
                    <button
                      key={target.id}
                      type="button"
                      className="btn btn-danger btn-sm"
                      disabled={immunityRemaining > 0 || killCooldownRemaining > 0}
                      onClick={() => {
                        soundEngine.playElimination();
                        setEliminationCue(`Eliminação executada em ${target.name}!`);
                        window.setTimeout(() => setEliminationCue(null), 1800);
                        void runWithFeedback(() => onEliminate(activePlayer.id, target.id));
                      }}
                    >
                      <Skull size={14} />
                      {killCooldownRemaining > 0
                        ? `Recarga (${killCooldownRemaining}s)`
                        : `Eliminar ${target.name}`}
                    </button>
                  ))
                )}

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 4 }}>
                  {(Object.keys(SABOTAGES_CATALOG) as SabotageId[]).map((sabId) => (
                    <button
                      key={sabId}
                      type="button"
                      className="btn btn-sm"
                      disabled={Boolean(room.activeSabotage && !room.activeSabotage.resolved)}
                      onClick={() => setOpenImpostorSabotage(sabId)}
                    >
                      <Zap size={13} color="#FF7A00" /> Sabotar:{' '}
                      {SABOTAGES_CATALOG[sabId].sectorId === 'cafeteria'
                        ? 'Cafeteria'
                        : 'Elétrica'}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </section>

          <section className="card">
            <div className="card-header">
              <h2 className="card-title">Diário de Bordo ({doneSet.size}/{assignedTasks.length})</h2>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 190, overflowY: 'auto' }}>
              {assignedTasks.map((t) => {
                const done = doneSet.has(t.id);
                return (
                  <div
                    key={t.id}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      gap: 8,
                      fontSize: '0.84rem',
                      color: done ? '#22FF88' : '#F8FAFC',
                      textDecoration: done ? 'line-through' : 'none',
                    }}
                  >
                    <span>
                      {done ? '[ ✓ ]' : '[   ]'} {t.title}
                    </span>
                    <span style={{ color: '#A5B4D4' }}>{SKELD_SECTORS[t.sectorId].shortName}</span>
                  </div>
                );
              })}
            </div>
          </section>

          <section className="card">
            <div className="card-header">
              <h2 className="card-title">Registro da Nave</h2>
            </div>
            <div className="event-feed">
              {room.events.map((ev) => (
                <div key={ev.id} className={`event-item ${ev.tone}`}>
                  {ev.text}
                </div>
              ))}
            </div>
          </section>
        </div>
      </div>

      {room.phase === 'role_reveal' && (
        <RoleRevealModal
          player={activePlayer}
          role={role}
          fellowImpostors={fellowImpostors}
          onContinue={() => void onFinishRoleReveal()}
        />
      )}

      {openTask && (
        <TaskModal
          task={openTask}
          role={role}
          onValidateTaskStep={(taskId, step, payload) =>
            onValidateTaskStep(activePlayer.id, taskId, step, payload)
          }
          onAttemptError={(taskId, cat, sc) => {
            soundEngine.playTaskFail();
            onTaskAttemptError(activePlayer.id, taskId, cat, sc);
          }}
          onComplete={() => {
            soundEngine.playTaskSuccess();
            void onCompleteTask(activePlayer.id, openTask.id);
            setOpenTask(null);
          }}
          onClose={() => setOpenTask(null)}
        />
      )}

      {openDisarmSabotage && room.activeSabotage && (
        <TaskModal
          sabotage={SABOTAGES_CATALOG[room.activeSabotage.id]}
          role={role}
          onValidateTaskStep={(taskId, step, payload) =>
            onValidateTaskStep(activePlayer.id, taskId, step, payload)
          }
          onValidateSabotageStep={onValidateSabotageStep}
          onAttemptError={(taskId, cat, sc) =>
            onTaskAttemptError(activePlayer.id, taskId, cat, sc)
          }
          onComplete={() => {
            void runWithFeedback(() => onResolveSabotage(activePlayer.id));
            setOpenDisarmSabotage(false);
          }}
          onClose={() => setOpenDisarmSabotage(false)}
        />
      )}

      {openImpostorSabotage && (
        <TaskModal
          sabotage={SABOTAGES_CATALOG[openImpostorSabotage]}
          role={role}
          isImpostorSabotageTrigger
          onValidateTaskStep={(taskId, step, payload) =>
            onValidateTaskStep(activePlayer.id, taskId, step, payload)
          }
          onValidateSabotageStep={onValidateSabotageStep}
          onAttemptError={() => {}}
          onComplete={(finalPayload) => {
            void runWithFeedback(() =>
              onTriggerSabotage(
                activePlayer.id,
                openImpostorSabotage,
                finalPayload ?? {},
              ),
            );
            setOpenImpostorSabotage(null);
          }}
          onClose={() => setOpenImpostorSabotage(null)}
        />
      )}

      {(room.phase === 'meeting_discussion' ||
        room.phase === 'meeting_voting' ||
        room.phase === 'ejection') && (
        <MeetingModal
          room={room}
          activePlayer={activePlayer}
          onAdvanceToVoting={onAdvanceToVoting}
          onSendChat={(text, ch) => onSendChat(activePlayer.id, text, ch)}
          onCastVote={(target) => {
            soundEngine.playVoteCast();
            return onCastVote(activePlayer.id, target);
          }}
          onFinalizeVoting={onFinalizeVoting}
          onResumeAfterEjection={onResumeAfterEjection}
        />
      )}

      {room.phase === 'ended' && (
        <MatchSummaryModal
          room={room}
          activePlayerId={activePlayer.id}
          onBackToLobby={() => void onResetToLobby()}
        />
      )}
    </div>
  );
}
