import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  BarChart3,
  CheckCircle2,
  Music,
  Play,
  RefreshCw,
  RotateCcw,
  Trash2,
  Users,
  VolumeX,
  WifiOff,
  X,
} from 'lucide-react';
import { soundEngine } from '../services/soundEngine';
import { AstronautAvatar } from '../components/AstronautAvatar';
import { SKELD_SECTORS } from '../data/skeldMap';
import { MODULE_METADATA, TASKS_CATALOG } from '../data/tasksCatalog';
import { MAX_PLAYERS_HARD } from '../engine/rules';
import {
  TeacherHubRoomCard,
  TeacherRoomReport,
  fetchTeacherRoomReport,
} from '../services/remoteMatchService';
import { ConnectionStatus, MatchRoomState } from '../types/game';

interface TelaoViewProps {
  isRemoteMode: boolean;
  connStatus: ConnectionStatus;
  rooms: TeacherHubRoomCard[];
  localRooms?: MatchRoomState[];
  onBackHome: () => void;
  onRefresh: () => Promise<void> | void;
  onOpenRoom: (roomId: string) => void;
  onStartMatch: (roomId: string) => Promise<{ ok: boolean; error?: string }> | void;
  onResetToLobby: (roomId: string) => Promise<void> | void;
  onDeleteRoom: (roomId: string) => Promise<void> | void;
}

function buildLocalReportFromRoom(room: MatchRoomState): TeacherRoomReport {
  const topicsMap = new Map<
    string,
    {
      mathTopic: string;
      attempts: number;
      correct: number;
      errors: number;
      shortCircuits: number;
      errorCategories: { montagem: number; multiplicacao: number; divisao: number; conceito: number };
    }
  >();

  let totalAttempts = 0;
  let totalCorrect = 0;
  let shortCircuits = 0;

  for (const log of room.attemptLogs) {
    totalAttempts += 1;
    if (log.isCorrect) totalCorrect += 1;
    if (log.shortCircuitDetected) shortCircuits += 1;
    const topic = TASKS_CATALOG[log.taskId]?.mathTopic ?? log.mathTopic;
    const current = topicsMap.get(topic) ?? {
      mathTopic: topic,
      attempts: 0,
      correct: 0,
      errors: 0,
      shortCircuits: 0,
      errorCategories: { montagem: 0, multiplicacao: 0, divisao: 0, conceito: 0 },
    };
    current.attempts += 1;
    if (log.isCorrect) current.correct += 1;
    else {
      current.errors += 1;
      if (log.errorCategory) {
        current.errorCategories[log.errorCategory] += 1;
      }
    }
    if (log.shortCircuitDetected) current.shortCircuits += 1;
    topicsMap.set(topic, current);
  }

  return {
    ok: true,
    roomId: room.roomId,
    code: room.code,
    label: room.label,
    phase: room.phase,
    completedTaskBlocks: room.completedTaskBlocks,
    totalTaskBlocks: room.totalTaskBlocks,
    winner: room.winner,
    victoryReason: room.victoryReason,
    summary: {
      totalAttempts,
      totalCorrect,
      totalErrors: totalAttempts - totalCorrect,
      shortCircuits,
    },
    topics: [...topicsMap.values()].sort((a, b) => b.errors - a.errors),
    players: room.players.map((p) => ({
      id: p.id,
      name: p.name,
      suitColorId: p.suitColorId,
      sectorId: p.sectorId,
      status: p.status,
      connectionStatus: p.connectionStatus,
      attempts: room.attemptLogs.filter((l) => l.playerId === p.id).length,
      correct: room.attemptLogs.filter((l) => l.playerId === p.id && l.isCorrect).length,
      creditedTasks: p.completedTaskIds.length,
      role: room.phase === 'ended' ? room.secrets[p.id]?.role ?? null : null,
    })),
    events: room.events.slice(0, 20),
  };
}

export function TelaoView({
  isRemoteMode,
  connStatus,
  rooms,
  localRooms,
  onBackHome,
  onRefresh,
  onOpenRoom,
  onStartMatch,
  onResetToLobby,
  onDeleteRoom,
}: TelaoViewProps) {
  const [selectedReport, setSelectedReport] = useState<TeacherRoomReport | null>(null);
  const [loadingReport, setLoadingReport] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [ambientOn, setAmbientOn] = useState(() => soundEngine.isTelaoAmbientActive());

  useEffect(() => {
    return () => {
      soundEngine.stopTelaoAmbient();
    };
  }, []);

  useEffect(() => {
    if (!isRemoteMode) return;
    const t = window.setInterval(() => void onRefresh(), 8000);
    return () => window.clearInterval(t);
  }, [isRemoteMode, onRefresh]);

  const totalStudents = useMemo(
    () => rooms.reduce((acc, r) => acc + r.playerCount, 0),
    [rooms],
  );

  async function openReport(roomId: string) {
    setLoadingReport(true);
    setFeedback(null);
    try {
      if (isRemoteMode) {
        const rep = await fetchTeacherRoomReport(roomId);
        if (!rep.ok) {
          setFeedback(rep.error ?? 'Não foi possível carregar o relatório.');
          return;
        }
        setSelectedReport(rep);
      } else {
        const found = localRooms?.find((r) => r.roomId === roomId);
        if (found) setSelectedReport(buildLocalReportFromRoom(found));
      }
    } finally {
      setLoadingReport(false);
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">
              <Activity size={18} color="#00E5FF" /> Telão do Professor — Acompanhamento das Equipes
            </h2>
            <p style={{ margin: '4px 0 0', color: '#A5B4D4', fontSize: '0.88rem' }}>
              Monitore até 4 salas simultâneas sem revelar papéis secretos no projetor.
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <span className="badge badge-info tabular">
              <Users size={13} /> {totalStudents} alunos conectados
            </span>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                soundEngine.unlockAudio();
                if (soundEngine.isTelaoAmbientActive()) {
                  soundEngine.stopTelaoAmbient();
                  setAmbientOn(false);
                } else {
                  soundEngine.startTelaoAmbient();
                  setAmbientOn(soundEngine.isTelaoAmbientActive());
                }
              }}
            >
              {ambientOn ? <Music size={14} /> : <VolumeX size={14} />}
              {ambientOn ? 'Música Telão: ON' : 'Música Telão: OFF'}
            </button>
            <button type="button" className="btn btn-sm" onClick={() => void onRefresh()}>
              <RefreshCw size={14} /> Atualizar agora
            </button>
            <button type="button" className="btn btn-sm" onClick={onBackHome}>
              <ArrowLeft size={14} /> Hub Inicial
            </button>
          </div>
        </div>

        {connStatus !== 'online' && isRemoteMode && (
          <div className="alert-banner warning" style={{ marginBottom: 12 }}>
            <WifiOff size={16} />
            <span style={{ flex: 1 }}>
              Conexão instável com o Realtime ({connStatus}). As salas dos alunos continuam seguras no servidor.
            </span>
            <button type="button" className="btn btn-sm" onClick={() => void onRefresh()}>
              Reconectar agora
            </button>
          </div>
        )}

        <div className="alert-banner info">
          <span>
            <strong>Dica para Wi-Fi escolar:</strong> libere os códigos em{' '}
            <strong>ondas de ~15 alunos por vez</strong> (ex.: Equipe 1 + 2 primeiro, depois Equipe 3 + 4 após 10s) se a escola usar IP único.
          </span>
        </div>

        {feedback && (
          <div className="alert-banner warning" style={{ marginTop: 10 }}>
            <span>{feedback}</span>
          </div>
        )}
      </div>

      {rooms.length === 0 ? (
        <div className="card">
          <p style={{ margin: 0, color: '#A5B4D4' }}>
            Nenhuma sala ativa. Volte ao Hub Inicial para criar até 4 equipes.
          </p>
        </div>
      ) : (
        <div className="grid-2">
          {rooms.map((room) => {
            const pct =
              room.totalTaskBlocks > 0
                ? Math.round((room.completedTaskBlocks / room.totalTaskBlocks) * 100)
                : 0;
            const mod = MODULE_METADATA[room.config.missionModule];
            const phaseLabel =
              room.phase === 'lobby'
                ? 'Lobby'
                : room.phase === 'ended'
                  ? `Encerrada (${room.winner === 'crewmate' ? 'Tripulação' : 'Impostores'})`
                  : room.phase.startsWith('meeting') || room.phase === 'ejection'
                    ? 'Em Reunião'
                    : 'Em Missão';

            return (
              <section key={room.roomId} className="card" style={{ background: '#0B1122' }}>
                <div className="card-header">
                  <div>
                    <h3 className="card-title">{room.label}</h3>
                    <div
                      className="tabular"
                      style={{
                        fontSize: '1.15rem',
                        fontWeight: 800,
                        color: '#FFD60A',
                        letterSpacing: '0.06em',
                      }}
                    >
                      {room.code}
                    </div>
                  </div>
                  <span
                    className={`badge ${
                      room.hasActiveSabotage
                        ? 'badge-danger'
                        : room.phase === 'ended'
                          ? 'badge-success'
                          : room.phase === 'lobby'
                            ? 'badge-info'
                            : 'badge-warning'
                    }`}
                  >
                    {room.hasActiveSabotage ? 'SABOTAGEM ATIVA' : phaseLabel}
                  </span>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <div style={{ fontSize: '0.88rem', color: '#A5B4D4' }}>
                    <div>Missão: {mod.label}</div>
                    <div>
                      Participantes:{' '}
                      <strong className="tabular" style={{ color: '#F8FAFC' }}>
                        {room.playerCount}/{MAX_PLAYERS_HARD}
                      </strong>{' '}
                      · Vivos:{' '}
                      <strong className="tabular" style={{ color: '#22FF88' }}>
                        {room.aliveCount}
                      </strong>
                      {room.activeBodiesCount > 0 && (
                        <>
                          {' '}
                          · Alertas:{' '}
                          <strong className="tabular" style={{ color: '#FF2E54' }}>
                            {room.activeBodiesCount}
                          </strong>
                        </>
                      )}
                    </div>
                  </div>

                  <div>
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        fontSize: '0.8rem',
                        marginBottom: 4,
                      }}
                    >
                      <span>Barra de Tasks</span>
                      <span className="tabular" style={{ color: '#22FF88', fontWeight: 700 }}>
                        {room.completedTaskBlocks}/{room.totalTaskBlocks} ({pct}%)
                      </span>
                    </div>
                    <div
                      style={{
                        height: 10,
                        borderRadius: 999,
                        background: '#18223E',
                        overflow: 'hidden',
                        border: '1px solid #2D4173',
                      }}
                    >
                      <div
                        style={{
                          width: `${pct}%`,
                          height: '100%',
                          background: 'linear-gradient(90deg, #00E5FF, #22FF88)',
                        }}
                      />
                    </div>
                  </div>

                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => onOpenRoom(room.roomId)}
                    >
                      Administrar Sala
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={loadingReport}
                      onClick={() => void openReport(room.roomId)}
                    >
                      <BarChart3 size={14} /> Relatório Pedagógico
                    </button>
                    {room.phase === 'lobby' && (
                      <button
                        type="button"
                        className="btn btn-success btn-sm"
                        onClick={async () => {
                          const res = await onStartMatch(room.roomId);
                          if (res && !res.ok && res.error) setFeedback(res.error);
                        }}
                      >
                        <Play size={14} /> Iniciar
                      </button>
                    )}
                    {room.phase !== 'lobby' && (
                      <button
                        type="button"
                        className="btn btn-warning btn-sm"
                        onClick={() => void onResetToLobby(room.roomId)}
                      >
                        <RotateCcw size={14} /> Reiniciar
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-sm"
                      aria-label={`Remover ${room.label}`}
                      onClick={() => void onDeleteRoom(room.roomId)}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              </section>
            );
          })}
        </div>
      )}

      {selectedReport && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={`Relatório Pedagógico ${selectedReport.label}`}
        >
          <div className="modal-card">
            <div className="modal-header">
              <div>
                <h2 className="modal-title">
                  <BarChart3 size={18} color="#00E5FF" /> Relatório — {selectedReport.label} ({selectedReport.code})
                </h2>
                <p style={{ margin: '4px 0 0', fontSize: '0.84rem', color: '#A5B4D4' }}>
                  Tasks: {selectedReport.completedTaskBlocks}/{selectedReport.totalTaskBlocks} blocos ·{' '}
                  {selectedReport.phase === 'ended'
                    ? `Vencedor: ${selectedReport.winner === 'crewmate' ? 'Tripulação' : 'Impostores'}`
                    : 'Papéis ocultos durante a partida'}
                </p>
              </div>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setSelectedReport(null)}
              >
                <X size={15} /> Fechar
              </button>
            </div>

            <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div className="grid-2">
                <div className="card" style={{ background: '#0B1122', padding: 12 }}>
                  <div style={{ fontSize: '0.8rem', color: '#A5B4D4' }}>Acertos / Tentativas</div>
                  <div className="tabular" style={{ fontSize: '1.35rem', fontWeight: 800, color: '#22FF88' }}>
                    {selectedReport.summary.totalCorrect}/{selectedReport.summary.totalAttempts}
                  </div>
                </div>
                <div className="card" style={{ background: '#0B1122', padding: 12 }}>
                  <div style={{ fontSize: '0.8rem', color: '#A5B4D4' }}>Erros / Curtos-circuitos (Tales)</div>
                  <div className="tabular" style={{ fontSize: '1.35rem', fontWeight: 800, color: '#FFD60A' }}>
                    {selectedReport.summary.totalErrors} erros ({selectedReport.summary.shortCircuits} curtos)
                  </div>
                </div>
              </div>

              <div>
                <h3 style={{ margin: '0 0 8px', fontSize: '0.96rem' }}>Desempenho por Conteúdo Matemático</h3>
                {selectedReport.topics.length === 0 ? (
                  <p style={{ margin: 0, color: '#A5B4D4', fontSize: '0.88rem' }}>
                    Nenhuma tentativa registrada ainda nesta equipe.
                  </p>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {selectedReport.topics.map((t) => (
                      <div
                        key={t.mathTopic}
                        style={{
                          background: '#0B1122',
                          border: '1px solid #2A3A68',
                          borderRadius: 10,
                          padding: 10,
                          fontSize: '0.86rem',
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 700 }}>
                          <span>{t.mathTopic}</span>
                          <span className="tabular" style={{ color: t.errors > 0 ? '#FFD60A' : '#22FF88' }}>
                            {t.correct}/{t.attempts} acertos · {t.errors} erros
                          </span>
                        </div>
                        <div style={{ color: '#A5B4D4', fontSize: '0.78rem', marginTop: 4 }}>
                          Montagem: {t.errorCategories.montagem} · Multiplicação:{' '}
                          {t.errorCategories.multiplicacao} · Divisão: {t.errorCategories.divisao} · Conceito:{' '}
                          {t.errorCategories.conceito}
                          {t.shortCircuits > 0 ? ` · Curto-circuito Tales: ${t.shortCircuits}` : ''}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <h3 style={{ margin: '0 0 8px', fontSize: '0.96rem' }}>Participação e Conexão dos Alunos</h3>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {selectedReport.players.map((p) => (
                    <div
                      key={p.id}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        background: '#0B1122',
                        borderRadius: 10,
                        padding: '6px 10px',
                        gap: 8,
                        flexWrap: 'wrap',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <AstronautAvatar
                          suitColorId={p.suitColorId}
                          size={28}
                          status={p.status}
                        />
                        <span>
                          <strong>{p.name}</strong>{' '}
                          <span style={{ color: '#A5B4D4', fontSize: '0.8rem' }}>
                            ({SKELD_SECTORS[p.sectorId]?.shortName ?? p.sectorId})
                          </span>
                        </span>
                      </div>
                      <div style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: '0.78rem' }}>
                        <span className="badge badge-info tabular">
                          {p.creditedTasks} tasks · {p.correct}/{p.attempts}
                        </span>
                        <span
                          className={`badge ${
                            p.connectionStatus === 'online'
                              ? 'badge-success'
                              : p.connectionStatus === 'reconnecting'
                                ? 'badge-warning'
                                : 'badge-danger'
                          }`}
                        >
                          {p.connectionStatus === 'online' ? (
                            <>
                              <CheckCircle2 size={11} /> online
                            </>
                          ) : (
                            <>
                              <AlertTriangle size={11} /> {p.connectionStatus}
                            </>
                          )}
                        </span>
                        {p.role && (
                          <span className={`badge ${p.role === 'impostor' ? 'badge-danger' : 'badge-success'}`}>
                            {p.role === 'impostor' ? 'Impostor' : 'Tripulante'}
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
