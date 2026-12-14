import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowLeftRight,
  BarChart3,
  Download,
  Eye,
  EyeOff,
  Lock,
  Megaphone,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Shield,
  ShieldAlert,
  Shuffle,
  Sparkles,
  Timer,
  Trash2,
  Unlock,
  UserCheck,
  UserMinus,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { AstronautAvatar } from '../components/AstronautAvatar';
import { FreeTierUsageCard } from '../components/FreeTierUsageCard';
import { SUIT_COLORS } from '../data/suitColors';
import { MODULE_METADATA } from '../data/tasksCatalog';
import { getAllowedImpostorCounts, MIN_PLAYERS_HARD } from '../engine/rules';
import { buildGradebookCsv } from '../engine/telaoScoring';
import {
  TeacherCommandPlayer,
  TeacherCommandRoom,
  TeacherCommandSnapshot,
  TeacherRoomReport,
  fetchTeacherRoomReport,
} from '../services/remoteMatchService';
import { MatchRoomState, RoomConfig } from '../types/game';
import { UNIFIED_TOPIC_LABEL, unifiedTopicForLog } from '../game/topics';

export interface TeacherCommandPanelProps {
  isRemoteMode: boolean;
  isTeacherAuthorized: boolean;
  snapshot: TeacherCommandSnapshot | null;
  localRooms?: MatchRoomState[];
  onBackHome: () => void;
  onRefresh: () => Promise<void> | void;
  onCreateRoom: () => Promise<void> | void;
  onOpenRoom: (roomId: string) => void;
  onStartMatch: (roomId: string) => Promise<{ ok: boolean; error?: string }> | void;
  onResetToLobby: (roomId: string) => Promise<void> | void;
  onDeleteRoom: (roomId: string) => Promise<void> | void;
  onUpdateConfig: (roomId: string, config: Partial<RoomConfig>) => Promise<void> | void;
  onMoveStudent: (
    playerId: string,
    targetRoomId: string,
    confirmInMatch: boolean,
  ) => Promise<{ ok: boolean; error?: string }>;
  onSwapStudents: (
    playerAId: string,
    playerBId: string,
    confirmInMatch: boolean,
  ) => Promise<{ ok: boolean; error?: string }>;
  onManageStudent: (
    playerId: string,
    action: 'rename' | 'kick' | 'set_absent' | 'set_suit' | 'replace',
    payload: Record<string, unknown>,
  ) => Promise<{ ok: boolean; error?: string }>;
  onRoomControl: (
    roomId: string,
    action:
      | 'pause'
      | 'resume'
      | 'end_match'
      | 'lock_join'
      | 'unlock_join'
      | 'hide_code'
      | 'show_code'
      | 'resolve_sabotage'
      | 'force_meeting'
      | 'skip_vote'
      | 'extend_timer',
  ) => Promise<{ ok: boolean; error?: string }>;
  onAutoDistribute: () => Promise<{ ok: boolean; error?: string; playersDistributed?: number }>;
  onBroadcastMessage: (
    roomId: string | null,
    message: string,
    showOnTelao: boolean,
  ) => Promise<{ ok: boolean; error?: string }>;
  onSimulateFourRoomsDemo?: () => void;
  economyMode?: boolean;
  onToggleEconomyMode?: (next: boolean) => Promise<void> | void;
}

const PHASE_LABEL: Record<MatchRoomState['phase'], string> = {
  lobby: 'Lobby',
  role_reveal: 'Revelação',
  playing: 'Jogando',
  meeting_discussion: 'Reunião',
  meeting_voting: 'Votação',
  ejection: 'Ejeção',
  ended: 'Encerrada',
};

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
    const topic = UNIFIED_TOPIC_LABEL[unifiedTopicForLog(log.taskId, log.mathTopic)];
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
    else current.errors += 1;
    if (log.shortCircuitDetected) current.shortCircuits += 1;
    if (!log.isCorrect && log.errorCategory) {
      current.errorCategories[log.errorCategory] += 1;
    }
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
    topics: [...topicsMap.values()],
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
      role: room.secrets[p.id]?.role ?? null,
    })),
    events: room.events.slice(-20),
  };
}

function downloadTextFile(filename: string, content: string, mime = 'text/csv;charset=utf-8'): void {
  const blob = new Blob(['\ufeff' + content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function TeacherCommandPanel({
  isRemoteMode,
  isTeacherAuthorized,
  snapshot,
  localRooms,
  onBackHome,
  onRefresh,
  onCreateRoom,
  onOpenRoom,
  onStartMatch,
  onResetToLobby,
  onDeleteRoom,
  onUpdateConfig,
  onMoveStudent,
  onSwapStudents,
  onManageStudent,
  onRoomControl,
  onAutoDistribute,
  onBroadcastMessage,
  onSimulateFourRoomsDemo,
  economyMode = false,
  onToggleEconomyMode,
}: TeacherCommandPanelProps) {
  // Modo Apresentação Seguro: sempre ligado por padrão para impedir vazamento acidental ao abrir o painel
  const [safePresentationMode, setSafePresentationMode] = useState<boolean>(true);
  const [feedback, setFeedback] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);
  const [dragPlayerId, setDragPlayerId] = useState<string | null>(null);
  const [dropTargetRoomId, setDropTargetRoomId] = useState<string | null>(null);
  const [swapAnchorPlayer, setSwapAnchorPlayer] = useState<TeacherCommandPlayer | null>(null);
  const [pendingInMatchTransfer, setPendingInMatchTransfer] = useState<{
    kind: 'move' | 'swap';
    playerAId: string;
    playerAName: string;
    targetRoomId?: string;
    targetRoomLabel?: string;
    playerBId?: string;
    playerBName?: string;
  } | null>(null);
  const [editingPlayer, setEditingPlayer] = useState<TeacherCommandPlayer | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [replaceNameDraft, setReplaceNameDraft] = useState('');
  const [replaceInheritRole, setReplaceInheritRole] = useState(true);
  const [broadcastTargetRoomId, setBroadcastTargetRoomId] = useState<string>('ALL');
  const [broadcastDraft, setBroadcastDraft] = useState('');
  const [broadcastShowOnTelao, setBroadcastShowOnTelao] = useState(true);
  const [selectedReport, setSelectedReport] = useState<TeacherRoomReport | null>(null);
  const [reportLoading, setReportLoading] = useState(false);
  const [showAuditLog, setShowAuditLog] = useState(false);
  const [nowTick, setNowTick] = useState(() => Date.now());

  useEffect(() => {
    const t = window.setInterval(() => setNowTick(Date.now()), 5000);
    return () => window.clearInterval(t);
  }, []);

  const rooms: TeacherCommandRoom[] = useMemo(() => {
    if (snapshot) return snapshot.rooms;
    if (!localRooms) return [];
    return localRooms.map((r) => ({
      roomId: r.roomId,
      code: r.code,
      label: r.label,
      phase: r.phase,
      isPaused: Boolean(r.isPaused),
      joinLocked: Boolean(r.joinLocked),
      codeHidden: Boolean(r.codeHidden),
      broadcastMessage: r.broadcastMessage ?? null,
      config: r.config,
      completedTaskBlocks: r.completedTaskBlocks,
      totalTaskBlocks: r.totalTaskBlocks,
      winner: r.winner,
      victoryReason: r.victoryReason,
      startedAt: r.startedAt,
      activeSabotage: r.activeSabotage
        ? {
            id: r.activeSabotage.id,
            sectorId: r.activeSabotage.sectorId,
            title: r.activeSabotage.title,
            expiresAt: r.activeSabotage.expiresAt,
          }
        : null,
      players: r.players.map((p) => ({
        id: p.id,
        name: p.name,
        suitColorId: p.suitColorId,
        sectorId: p.sectorId,
        status: p.status,
        connectionStatus: p.connectionStatus,
        isAbsent: Boolean(p.isAbsent),
        replaceable: false,
        role: r.secrets[p.id]?.role ?? null,
        creditedTasks: p.completedTaskIds.length,
      })),
    }));
  }, [snapshot, localRooms]);

  const totalStudents = useMemo(
    () => rooms.reduce((acc, r) => acc + r.players.length, 0),
    [rooms],
  );
  const onlineStudents = useMemo(
    () =>
      rooms.reduce(
        (acc, r) => acc + r.players.filter((p) => p.connectionStatus === 'online' && !p.isAbsent).length,
        0,
      ),
    [rooms],
  );

  const showMsg = (res: { ok: boolean; error?: string }, okText: string) => {
    if (res.ok) {
      setFeedback({ tone: 'ok', text: okText });
    } else {
      setFeedback({ tone: 'err', text: res.error ?? 'Ação recusada pelas regras de segurança.' });
    }
  };

  const handleMoveRequest = async (
    player: TeacherCommandPlayer,
    sourceRoom: TeacherCommandRoom,
    targetRoomId: string,
  ) => {
    if (sourceRoom.roomId === targetRoomId) return;
    const targetRoom = rooms.find((r) => r.roomId === targetRoomId);
    if (!targetRoom) return;

    if (sourceRoom.phase === 'lobby' && targetRoom.phase === 'lobby') {
      const res = await onMoveStudent(player.id, targetRoomId, false);
      showMsg(res, `${player.name} movido para ${targetRoom.label}.`);
      return;
    }

    setPendingInMatchTransfer({
      kind: 'move',
      playerAId: player.id,
      playerAName: player.name,
      targetRoomId,
      targetRoomLabel: targetRoom.label,
    });
  };

  const handleSwapClick = async (player: TeacherCommandPlayer, sourceRoom: TeacherCommandRoom) => {
    if (!swapAnchorPlayer) {
      setSwapAnchorPlayer(player);
      setFeedback({
        tone: 'ok',
        text: `Selecionado "${player.name}" para troca. Clique em "Trocar" em outro aluno de outra sala.`,
      });
      return;
    }
    if (swapAnchorPlayer.id === player.id) {
      setSwapAnchorPlayer(null);
      return;
    }
    const anchorRoom = rooms.find((r) => r.players.some((p) => p.id === swapAnchorPlayer.id));
    if (anchorRoom && anchorRoom.phase === 'lobby' && sourceRoom.phase === 'lobby') {
      const res = await onSwapStudents(swapAnchorPlayer.id, player.id, false);
      setSwapAnchorPlayer(null);
      showMsg(res, `Troca realizada entre ${swapAnchorPlayer.name} e ${player.name}.`);
      return;
    }

    setPendingInMatchTransfer({
      kind: 'swap',
      playerAId: swapAnchorPlayer.id,
      playerAName: swapAnchorPlayer.name,
      playerBId: player.id,
      playerBName: player.name,
    });
    setSwapAnchorPlayer(null);
  };

  const handleOpenReport = async (roomId: string) => {
    if (isRemoteMode) {
      setReportLoading(true);
      const rep = await fetchTeacherRoomReport(roomId);
      setReportLoading(false);
      setSelectedReport(rep);
    } else if (localRooms) {
      const target = localRooms.find((r) => r.roomId === roomId);
      if (target) setSelectedReport(buildLocalReportFromRoom(target));
    }
  };

  const handleExportGradebook = () => {
    if (localRooms && !isRemoteMode) {
      const csv = buildGradebookCsv(localRooms);
      downloadTextFile(`skeld-caderno-notas-${new Date().toISOString().slice(0, 10)}.csv`, csv);
      setFeedback({ tone: 'ok', text: 'CSV de notas baixado para o Caderno / Planilha.' });
      return;
    }
    const header = 'Equipe,Codigo,Aluno,Status,Conexao,Ausente,TasksCreditadas';
    const lines = [header];
    for (const room of rooms) {
      for (const p of room.players) {
        lines.push(
          [
            `"${room.label.replace(/"/g, '""')}"`,
            room.codeHidden ? 'OCULTO' : room.code,
            `"${p.name.replace(/"/g, '""')}"`,
            p.status,
            p.connectionStatus,
            p.isAbsent ? 'sim' : 'nao',
            String(p.creditedTasks),
          ].join(','),
        );
      }
    }
    downloadTextFile(`skeld-caderno-notas-${new Date().toISOString().slice(0, 10)}.csv`, lines.join('\n'));
    setFeedback({ tone: 'ok', text: 'CSV de acompanhamento baixado (sem papéis secretos).' });
  };

  const handleExportSecondBrainReport = () => {
    const today = new Date().toISOString().slice(0, 10);
    const mdLines = [
      `# Registro de Aula — Operação Nave Skeld (${today})`,
      '',
      `- Salas ativas: ${rooms.length}`,
      `- Alunos totais: ${totalStudents} (${onlineStudents} online)`,
      '',
      '## Desempenho por Equipe',
      ...rooms.map((r) => {
        const pct = r.totalTaskBlocks > 0 ? Math.round((r.completedTaskBlocks / r.totalTaskBlocks) * 100) : 0;
        return `- **${r.label}** (${PHASE_LABEL[r.phase]}): ${pct}% das tasks (${r.completedTaskBlocks}/${r.totalTaskBlocks}), ${r.players.length} alunos.`;
      }),
    ];
    downloadTextFile(`SKELD_DIARIO_AULA_${today}.md`, mdLines.join('\n'), 'text/markdown;charset=utf-8');
    setFeedback({ tone: 'ok', text: 'Resumo Markdown gerado para enviar ao Google Drive (Segundo Cérebro).' });
  };

  if (isRemoteMode && !isTeacherAuthorized) {
    return (
      <div className="main-container" style={{ maxWidth: 680 }}>
        <div className="card" style={{ borderColor: '#FF4D6D' }}>
          <h2 style={{ marginTop: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
            <Lock size={18} color="#FF4D6D" /> Painel de Comando Restrito ao Professor
          </h2>
          <p className="muted-text">
            Apenas a conta autorizada do professor (`teacher_allowlist` + MFA TOTP) pode acessar este painel, visualizar papéis e operar salas.
          </p>
          <button type="button" className="btn btn-primary" onClick={onBackHome}>
            <ArrowLeft size={15} /> Voltar ao Hub
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="main-container" style={{ maxWidth: 1360 }}>
      {/* Barra superior do Painel de Comando */}
      <div className="card" style={{ marginBottom: 14 }}>
        <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <div className="row" style={{ gap: 8 }}>
              <button type="button" className="btn btn-sm" onClick={onBackHome}>
                <ArrowLeft size={14} /> Hub
              </button>
              <h1 style={{ margin: 0, fontSize: '1.2rem' }}>
                Painel de Comando do Professor (Privado)
              </h1>
            </div>
            <p className="muted-text" style={{ margin: '6px 0 0', fontSize: '0.84rem' }}>
              {rooms.length}/4 salas · {onlineStudents}/{totalStudents} alunos online · Papéis protegidos só aqui (nunca no Telão)
            </p>
          </div>

          <div className="command-actions-wrap">
            <button
              type="button"
              className={`btn btn-sm ${safePresentationMode ? 'btn-success' : 'btn-danger'}`}
              aria-pressed={safePresentationMode}
              onClick={() => {
                if (safePresentationMode) {
                  const ok = window.confirm(
                    'Desativar Modo Apresentação Seguro? Isso exibirá quem é Impostor nesta tela. Certifique-se de NÃO estar projetando este computador.',
                  );
                  if (!ok) return;
                }
                setSafePresentationMode((v) => !v);
              }}
            >
              {safePresentationMode ? <Shield size={14} /> : <ShieldAlert size={14} />}
              {safePresentationMode ? 'Apresentação Segura: ON' : 'Papéis Visíveis (Privado)'}
            </button>

            <button
              type="button"
              className="btn btn-sm btn-primary"
              disabled={rooms.length >= 4}
              onClick={() => void onCreateRoom()}
            >
              + Nova Sala
            </button>

            <button
              type="button"
              className="btn btn-sm"
              onClick={async () => {
                const res = await onAutoDistribute();
                showMsg(
                  res,
                  `Distribuição equilibrada concluída (${res.playersDistributed ?? totalStudents} alunos).`,
                );
              }}
            >
              <Shuffle size={14} /> Redistribuir (7–12)
            </button>

            {import.meta.env.DEV && onSimulateFourRoomsDemo && (
              <button
                type="button"
                className="btn btn-sm btn-warning"
                onClick={onSimulateFourRoomsDemo}
              >
                <Sparkles size={14} /> Simular 4 Equipes (38 alunos)
              </button>
            )}

            <button type="button" className="btn btn-sm" onClick={handleExportGradebook}>
              <Download size={14} /> CSV Notas
            </button>
            <button type="button" className="btn btn-sm" onClick={handleExportSecondBrainReport}>
              <Download size={14} /> Drive (.md)
            </button>
            <button type="button" className="btn btn-sm" onClick={() => void onRefresh()}>
              <RefreshCw size={14} /> Atualizar
            </button>
          </div>
        </div>

        {/* Composer de Broadcast / Comunicado Geral */}
        <div
          style={{
            marginTop: 12,
            paddingTop: 12,
            borderTop: '1px solid var(--border-subtle)',
            display: 'flex',
            flexWrap: 'wrap',
            gap: 8,
            alignItems: 'center',
          }}
        >
          <span className="badge badge-info">
            <Megaphone size={13} /> Comunicado
          </span>
          <select
            className="input"
            aria-label="Destino do comunicado"
            value={broadcastTargetRoomId}
            onChange={(e) => setBroadcastTargetRoomId(e.target.value)}
            style={{ maxWidth: 210 }}
          >
            <option value="ALL">Todas as salas (1–4)</option>
            {rooms.map((r) => (
              <option key={r.roomId} value={r.roomId}>
                Apenas {r.label}
              </option>
            ))}
          </select>
          <input
            className="input"
            placeholder="Aviso curto para os Chromebooks e Telão (ex.: Últimos 5 minutos!)"
            value={broadcastDraft}
            maxLength={140}
            onChange={(e) => setBroadcastDraft(e.target.value)}
            style={{ flex: '1 1 240px' }}
          />
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: '0.84rem' }}>
            <input
              type="checkbox"
              checked={broadcastShowOnTelao}
              onChange={(e) => setBroadcastShowOnTelao(e.target.checked)}
            />
            Mostrar no Telão
          </label>
          <button
            type="button"
            className="btn btn-sm btn-primary"
            onClick={async () => {
              const res = await onBroadcastMessage(
                broadcastTargetRoomId === 'ALL' ? null : broadcastTargetRoomId,
                broadcastDraft,
                broadcastShowOnTelao,
              );
              if (res.ok) setBroadcastDraft('');
              showMsg(res, broadcastDraft.trim() ? 'Comunicado enviado às salas.' : 'Comunicado limpo.');
            }}
          >
            Enviar Aviso
          </button>
        </div>

        {feedback && (
          <div
            role="status"
            style={{
              marginTop: 10,
              padding: '8px 12px',
              borderRadius: 10,
              fontSize: '0.86rem',
              border: `1px solid ${feedback.tone === 'ok' ? '#A3FF4F' : '#FF4D6D'}`,
              background:
                feedback.tone === 'ok' ? 'rgba(163, 255, 79, 0.12)' : 'rgba(255, 77, 109, 0.14)',
            }}
          >
            {feedback.text}
          </div>
        )}
      </div>

      {/* Grade das 4 salas */}
      <div className="command-grid">
        {rooms.map((room) => {
          const pct =
            room.totalTaskBlocks > 0
              ? Math.round((room.completedTaskBlocks / room.totalTaskBlocks) * 100)
              : 0;
          const aliveCrew = room.players.filter(
            (p) => p.status === 'alive' && !p.isAbsent && p.role !== 'impostor',
          ).length;
          const impostorsAlive = room.players.filter(
            (p) => p.status === 'alive' && !p.isAbsent && p.role === 'impostor',
          ).length;
          const onlineInRoom = room.players.filter(
            (p) => p.connectionStatus === 'online' && !p.isAbsent,
          ).length;
          const allowedImps = getAllowedImpostorCounts(
            Math.max(MIN_PLAYERS_HARD, room.players.length),
          );
          const elapsedMin = room.startedAt ? Math.floor((nowTick - room.startedAt) / 60000) : 0;

          return (
            <section
              key={room.roomId}
              className={`command-room-card ${dropTargetRoomId === room.roomId ? 'drop-target' : ''}`}
              onDragOver={(e) => {
                e.preventDefault();
                setDropTargetRoomId(room.roomId);
              }}
              onDragLeave={() => {
                if (dropTargetRoomId === room.roomId) setDropTargetRoomId(null);
              }}
              onDrop={(e) => {
                e.preventDefault();
                setDropTargetRoomId(null);
                if (!dragPlayerId) return;
                const originRoom = rooms.find((r) => r.players.some((p) => p.id === dragPlayerId));
                const dragged = originRoom?.players.find((p) => p.id === dragPlayerId);
                setDragPlayerId(null);
                if (originRoom && dragged) {
                  void handleMoveRequest(dragged, originRoom, room.roomId);
                }
              }}
            >
              {/* Cabeçalho da sala */}
              <div className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
                <div>
                  <div className="row" style={{ gap: 8 }}>
                    <h2 style={{ margin: 0, fontSize: '1.06rem' }}>{room.label}</h2>
                    <span className="badge badge-info">
                      Código: {room.codeHidden ? '••••••' : room.code}
                    </span>
                    <span
                      className={`badge ${
                        room.phase === 'ended'
                          ? 'badge-success'
                          : room.isPaused
                            ? 'badge-warning'
                            : 'badge-info'
                      }`}
                    >
                      {room.isPaused ? 'Pausada' : PHASE_LABEL[room.phase]}
                    </span>
                  </div>
                  <div className="muted-text" style={{ fontSize: '0.8rem', marginTop: 4 }}>
                    Online: {onlineInRoom}/{room.players.length} · Tasks: {room.completedTaskBlocks}/
                    {room.totalTaskBlocks} ({pct}%) · Vivos:{' '}
                    {safePresentationMode
                      ? `${room.players.filter((p) => p.status === 'alive').length} ativos`
                      : `${aliveCrew} tripulantes / ${impostorsAlive} impostores`}
                    {room.startedAt ? ` · Tempo: ${elapsedMin} min` : ''}
                  </div>
                </div>

                <div className="command-actions-wrap">
                  <button type="button" className="btn btn-sm" onClick={() => onOpenRoom(room.roomId)}>
                    Abrir Sala
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => void handleOpenReport(room.roomId)}
                  >
                    <BarChart3 size={14} /> Relatório
                  </button>
                </div>
              </div>

              {room.activeSabotage && (
                <div
                  style={{
                    padding: '6px 10px',
                    borderRadius: 10,
                    background: 'rgba(255, 77, 109, 0.16)',
                    border: '1px solid #FF4D6D',
                    fontSize: '0.82rem',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 8,
                  }}
                >
                  <span>
                    <AlertTriangle size={14} style={{ verticalAlign: 'middle' }} /> Sabotagem:{' '}
                    <strong>{room.activeSabotage.title}</strong>
                  </span>
                  <button
                    type="button"
                    className="btn btn-sm btn-warning"
                    onClick={async () => {
                      const res = await onRoomControl(room.roomId, 'resolve_sabotage');
                      showMsg(res, `Sabotagem resolvida em ${room.label}.`);
                    }}
                  >
                    Resolver Agora
                  </button>
                </div>
              )}

              {/* Controles operacionais da sala */}
              <div className="command-actions-wrap">
                {room.phase === 'lobby' && (
                  <button
                    type="button"
                    className="btn btn-sm btn-success"
                    disabled={room.players.length < MIN_PLAYERS_HARD}
                    onClick={async () => {
                      const res = await onStartMatch(room.roomId);
                      if (res) showMsg(res, `Partida iniciada em ${room.label}.`);
                    }}
                  >
                    <Play size={13} /> Iniciar
                  </button>
                )}

                {room.phase !== 'lobby' && room.phase !== 'ended' && (
                  <button
                    type="button"
                    className="btn btn-sm btn-warning"
                    onClick={async () => {
                      const act = room.isPaused ? 'resume' : 'pause';
                      const res = await onRoomControl(room.roomId, act);
                      showMsg(res, room.isPaused ? 'Partida retomada.' : 'Partida pausada.');
                    }}
                  >
                    {room.isPaused ? <Play size={13} /> : <Pause size={13} />}
                    {room.isPaused ? 'Retomar' : 'Pausar'}
                  </button>
                )}

                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={async () => {
                    const res = await onRoomControl(
                      room.roomId,
                      room.joinLocked ? 'unlock_join' : 'lock_join',
                    );
                    showMsg(
                      res,
                      room.joinLocked ? 'Entrada destravada.' : 'Entrada travada para novos alunos.',
                    );
                  }}
                >
                  {room.joinLocked ? <Unlock size={13} /> : <Lock size={13} />}
                  {room.joinLocked ? 'Destravar' : 'Travar'}
                </button>

                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={async () => {
                    const res = await onRoomControl(
                      room.roomId,
                      room.codeHidden ? 'show_code' : 'hide_code',
                    );
                    showMsg(res, room.codeHidden ? 'Código visível.' : 'Código ocultado.');
                  }}
                >
                  {room.codeHidden ? <Eye size={13} /> : <EyeOff size={13} />}
                  {room.codeHidden ? 'Mostrar Cód.' : 'Ocultar Cód.'}
                </button>

                {room.phase === 'playing' && (
                  <button
                    type="button"
                    className="btn btn-sm btn-danger"
                    onClick={async () => {
                      const res = await onRoomControl(room.roomId, 'force_meeting');
                      showMsg(res, `Reunião forçada em ${room.label}.`);
                    }}
                  >
                    Reunião
                  </button>
                )}

                {(room.phase === 'meeting_discussion' || room.phase === 'meeting_voting') && (
                  <>
                    <button
                      type="button"
                      className="btn btn-sm btn-warning"
                      onClick={async () => {
                        const res = await onRoomControl(room.roomId, 'skip_vote');
                        showMsg(res, `Votação pulada em ${room.label}.`);
                      }}
                    >
                      Pular Voto
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={async () => {
                        const res = await onRoomControl(room.roomId, 'extend_timer');
                        showMsg(res, '+30s adicionados ao cronômetro.');
                      }}
                    >
                      <Timer size={13} /> +30s
                    </button>
                  </>
                )}

                {room.phase !== 'lobby' && room.phase !== 'ended' && (
                  <button
                    type="button"
                    className="btn btn-sm btn-danger"
                    onClick={async () => {
                      const res = await onRoomControl(room.roomId, 'end_match');
                      showMsg(res, `Partida encerrada em ${room.label}.`);
                    }}
                  >
                    Encerrar
                  </button>
                )}

                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => void onResetToLobby(room.roomId)}
                >
                  <RotateCcw size={13} /> Lobby
                </button>

                {rooms.length > 1 && (
                  <button
                    type="button"
                    className="btn btn-sm btn-danger"
                    aria-label={`Remover ${room.label}`}
                    onClick={() => void onDeleteRoom(room.roomId)}
                  >
                    <Trash2 size={13} />
                  </button>
                )}
              </div>

              {/* Configurações rápidas por sala */}
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))',
                  gap: 6,
                  fontSize: '0.78rem',
                }}
              >
                <label>
                  Impostores
                  <select
                    className="input"
                    disabled={room.phase !== 'lobby'}
                    value={room.config.impostorCount}
                    onChange={(e) =>
                      void onUpdateConfig(room.roomId, { impostorCount: Number(e.target.value) })
                    }
                  >
                    {allowedImps.map((cnt) => (
                      <option key={cnt} value={cnt}>
                        {cnt}
                      </option>
                    ))}
                  </select>
                </label>

                <label>
                  Módulo
                  <select
                    className="input"
                    disabled={room.phase !== 'lobby'}
                    value={room.config.missionModule}
                    onChange={(e) =>
                      void onUpdateConfig(room.roomId, {
                        missionModule: e.target.value as RoomConfig['missionModule'],
                      })
                    }
                  >
                    {Object.entries(MODULE_METADATA).map(([k, meta]) => (
                      <option key={k} value={k}>
                        {meta.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label>
                  Cooldown (s)
                  <input
                    className="input"
                    type="number"
                    min={15}
                    max={60}
                    value={room.config.killCooldownSeconds}
                    onChange={(e) =>
                      void onUpdateConfig(room.roomId, {
                        killCooldownSeconds: Number(e.target.value),
                      })
                    }
                  />
                </label>

                <label>
                  Modo Oral
                  <select
                    className="input"
                    value={room.config.chatEnabledInMeetings ? 'nao' : 'sim'}
                    onChange={(e) =>
                      void onUpdateConfig(room.roomId, {
                        chatEnabledInMeetings: e.target.value !== 'sim',
                      })
                    }
                  >
                    <option value="nao">Chat ativo</option>
                    <option value="sim">Oral (chat off)</option>
                  </select>
                </label>
              </div>

              {/* Lista de alunos (arrastar + mover + trocar + gerenciar) */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 330, overflowY: 'auto' }}>
                {room.players.length === 0 ? (
                  <div className="muted-text" style={{ fontSize: '0.84rem', padding: 8 }}>
                    Nenhum aluno nesta sala. Arraste um aluno para cá ou use o código acima.
                  </div>
                ) : (
                  room.players.map((p) => (
                    <div
                      key={p.id}
                      className="command-player-row"
                      draggable
                      onDragStart={() => setDragPlayerId(p.id)}
                      onDragEnd={() => {
                        setDragPlayerId(null);
                        setDropTargetRoomId(null);
                      }}
                    >
                      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
                        <div className="row" style={{ gap: 8 }}>
                          <AstronautAvatar
                            suitColorId={p.suitColorId}
                            status={p.status}
                            size={26}
                            label={p.name}
                          />
                          <div>
                            <strong style={{ fontSize: '0.88rem' }}>{p.name}</strong>
                            <div className="muted-text" style={{ fontSize: '0.75rem' }}>
                              {p.connectionStatus === 'online' ? (
                                <Wifi size={11} color="#A3FF4F" style={{ verticalAlign: 'middle' }} />
                              ) : (
                                <WifiOff size={11} color="#FF4D6D" style={{ verticalAlign: 'middle' }} />
                              )}{' '}
                              {p.status === 'alive' ? 'Vivo' : p.status === 'ghost' ? 'Fantasma' : 'Ejetado'}
                              {p.isAbsent ? ' · Ausente' : ''}
                              {p.replaceable ? ' · Vaga aberta' : ''}
                              {' · '}
                              {p.creditedTasks} tasks
                            </div>
                          </div>
                        </div>

                        <div className="row" style={{ gap: 6 }}>
                          {!safePresentationMode && p.role && (
                            <span
                              className={`badge ${p.role === 'impostor' ? 'badge-danger' : 'badge-success'}`}
                            >
                              {p.role === 'impostor' ? 'IMPOSTOR' : 'Tripulante'}
                            </span>
                          )}
                          {safePresentationMode && (
                            <span className="badge" title="Modo Apresentação Seguro ativo">
                              Papel oculto
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="command-actions-wrap">
                        <select
                          className="input"
                          aria-label={`Mover ${p.name} para outra sala`}
                          value={room.roomId}
                          onChange={(e) => void handleMoveRequest(p, room, e.target.value)}
                          style={{ maxWidth: 145, padding: '4px 6px', fontSize: '0.76rem' }}
                        >
                          <option value={room.roomId}>Mover para...</option>
                          {rooms
                            .filter((target) => target.roomId !== room.roomId)
                            .map((target) => (
                              <option key={target.roomId} value={target.roomId}>
                                → {target.label}
                              </option>
                            ))}
                        </select>

                        <button
                          type="button"
                          className={`btn btn-sm ${swapAnchorPlayer?.id === p.id ? 'btn-warning' : ''}`}
                          onClick={() => void handleSwapClick(p, room)}
                        >
                          <ArrowLeftRight size={12} />
                          {swapAnchorPlayer?.id === p.id ? 'Cancelar troca' : 'Trocar'}
                        </button>

                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => {
                            setEditingPlayer(p);
                            setRenameDraft(p.name);
                            setReplaceNameDraft('');
                            setReplaceInheritRole(true);
                          }}
                        >
                          Gerenciar
                        </button>

                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={async () => {
                            const res = await onManageStudent(p.id, 'set_absent', {
                              isAbsent: !p.isAbsent,
                            });
                            showMsg(
                              res,
                              p.isAbsent ? `${p.name} marcado presente.` : `${p.name} marcado ausente.`,
                            );
                          }}
                        >
                          {p.isAbsent ? <UserCheck size={12} /> : <UserMinus size={12} />}
                          {p.isAbsent ? 'Presente' : 'Ausente'}
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </section>
          );
        })}
      </div>

      {/* Uso do Plano Gratuito + Modo Economia */}
      {onToggleEconomyMode && (
        <div style={{ marginTop: 14 }}>
          <FreeTierUsageCard
            economyMode={economyMode}
            onToggleEconomyMode={onToggleEconomyMode}
            activeRoomsCount={rooms.length}
            activePlayersCount={totalStudents}
            compact
          />
        </div>
      )}

      {/* Trilha de auditoria do professor */}
      <div className="card" style={{ marginTop: 14 }}>
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => setShowAuditLog((v) => !v)}
        >
          {showAuditLog ? 'Ocultar Log de Auditoria Docente' : 'Ver Log de Auditoria Docente'} (
          {snapshot?.auditLogs.length ?? 0})
        </button>
        {showAuditLog && (
          <div style={{ marginTop: 10, maxHeight: 220, overflowY: 'auto', fontSize: '0.8rem' }}>
            {(snapshot?.auditLogs ?? []).length === 0 ? (
              <p className="muted-text">
                Em modo local não há banco remoto; no Supabase cada comando fica gravado em{' '}
                <code>teacher_audit_logs</code>.
              </p>
            ) : (
              snapshot?.auditLogs.map((log) => (
                <div
                  key={log.id}
                  style={{ padding: '4px 0', borderBottom: '1px solid rgba(255,255,255,0.06)' }}
                >
                  <strong>{log.action}</strong> · {new Date(log.timestamp).toLocaleTimeString('pt-BR')} ·{' '}
                  <code>{JSON.stringify(log.details)}</code>
                </div>
              ))
            )}
          </div>
        )}
      </div>

      {/* Modal de confirmação de movimentação/troca durante a partida */}
      {pendingInMatchTransfer && (
        <div className="modal-backdrop" role="dialog" aria-modal="true">
          <div className="modal-panel" style={{ maxWidth: 480 }}>
            <h3 style={{ marginTop: 0 }}>Confirmar movimentação durante a partida</h3>
            <p className="muted-text" style={{ fontSize: '0.88rem' }}>
              {pendingInMatchTransfer.kind === 'move'
                ? `Mover "${pendingInMatchTransfer.playerAName}" para ${pendingInMatchTransfer.targetRoomLabel} com a partida em andamento.`
                : `Trocar "${pendingInMatchTransfer.playerAName}" de sala com "${pendingInMatchTransfer.playerBName}".`}
            </p>
            <div
              style={{
                padding: 10,
                borderRadius: 10,
                background: 'rgba(255, 212, 59, 0.1)',
                border: '1px solid #FFD43B',
                fontSize: '0.82rem',
                marginBottom: 14,
              }}
            >
              <strong>Regra de segurança automática:</strong> não é permitido mover durante reunião/votação, nem deixar a sala de origem sem impostores ou vazia abaixo do equilíbrio.
            </div>
            <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setPendingInMatchTransfer(null)}
              >
                Cancelar
              </button>
              <button
                type="button"
                className="btn btn-sm btn-warning"
                onClick={async () => {
                  const req = pendingInMatchTransfer;
                  setPendingInMatchTransfer(null);
                  if (req.kind === 'move' && req.targetRoomId) {
                    const res = await onMoveStudent(req.playerAId, req.targetRoomId, true);
                    showMsg(res, `${req.playerAName} movido para ${req.targetRoomLabel}.`);
                  } else if (req.kind === 'swap' && req.playerBId) {
                    const res = await onSwapStudents(req.playerAId, req.playerBId, true);
                    showMsg(res, `Troca concluída entre ${req.playerAName} e ${req.playerBName}.`);
                  }
                }}
              >
                Confirmar Regra e Executar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal de Gerenciamento Individual de Aluno */}
      {editingPlayer && (
        <div className="modal-backdrop" role="dialog" aria-modal="true">
          <div className="modal-panel" style={{ maxWidth: 500 }}>
            <div className="row" style={{ justifyContent: 'space-between', marginBottom: 10 }}>
              <h3 style={{ margin: 0 }}>Gerenciar Aluno: {editingPlayer.name}</h3>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setEditingPlayer(null)}
                aria-label="Fechar gerenciamento"
              >
                <X size={14} />
              </button>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div>
                <label style={{ fontSize: '0.82rem', fontWeight: 700 }}>Renomear</label>
                <div className="row" style={{ gap: 8, marginTop: 4 }}>
                  <input
                    className="input"
                    value={renameDraft}
                    maxLength={24}
                    onChange={(e) => setRenameDraft(e.target.value)}
                  />
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    onClick={async () => {
                      const res = await onManageStudent(editingPlayer.id, 'rename', {
                        name: renameDraft,
                      });
                      showMsg(res, `Aluno renomeado para ${renameDraft}.`);
                      if (res.ok) setEditingPlayer(null);
                    }}
                  >
                    Salvar Nome
                  </button>
                </div>
              </div>

              <div>
                <label style={{ fontSize: '0.82rem', fontWeight: 700 }}>Cor do Traje</label>
                <div className="row" style={{ gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
                  {SUIT_COLORS.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      title={c.name}
                      aria-label={`Cor ${c.name}`}
                      onClick={async () => {
                        const res = await onManageStudent(editingPlayer.id, 'set_suit', {
                          suitColorId: c.id,
                        });
                        showMsg(res, `Traje alterado para ${c.name}.`);
                        if (res.ok) setEditingPlayer(null);
                      }}
                      style={{
                        width: 24,
                        height: 24,
                        borderRadius: 999,
                        border:
                          editingPlayer.suitColorId === c.id
                            ? '2px solid #FFFFFF'
                            : '1px solid rgba(255,255,255,0.25)',
                        background: c.hex,
                        cursor: 'pointer',
                      }}
                    />
                  ))}
                </div>
              </div>

              <div
                style={{
                  padding: 10,
                  borderRadius: 10,
                  background: 'rgba(0, 229, 255, 0.08)',
                  border: '1px solid rgba(0, 229, 255, 0.35)',
                }}
              >
                <div style={{ fontSize: '0.84rem', fontWeight: 700, marginBottom: 6 }}>
                  Substituir aluno desconectado / liberar vaga
                </div>
                <input
                  className="input"
                  placeholder="Nome do novo aluno (ou vazio para handoff ao entrar)"
                  value={replaceNameDraft}
                  maxLength={24}
                  onChange={(e) => setReplaceNameDraft(e.target.value)}
                />
                <label
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                    fontSize: '0.8rem',
                    marginTop: 6,
                  }}
                >
                  <input
                    type="checkbox"
                    checked={replaceInheritRole}
                    onChange={(e) => setReplaceInheritRole(e.target.checked)}
                  />
                  Herdar papel e progresso (desmarque para reiniciar vaga como Tripulante)
                </label>
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  style={{ marginTop: 8 }}
                  onClick={async () => {
                    const res = await onManageStudent(editingPlayer.id, 'replace', {
                      newName: replaceNameDraft.trim() || undefined,
                      inheritRole: replaceInheritRole,
                      mode: replaceInheritRole ? 'inherit' : 'restart',
                    });
                    showMsg(res, 'Vaga preparada / aluno substituído.');
                    if (res.ok) setEditingPlayer(null);
                  }}
                >
                  Aplicar Substituição
                </button>
              </div>

              <div
                style={{
                  padding: 10,
                  borderRadius: 10,
                  background: 'rgba(255, 255, 255, 0.04)',
                  fontSize: '0.8rem',
                }}
              >
                <strong>Ajuda para reconectar:</strong> peça para o aluno abrir o mesmo link no
                Chromebook e entrar com o mesmo código da sala e o mesmo nome.
              </div>

              <div className="row" style={{ justifyContent: 'space-between' }}>
                <button
                  type="button"
                  className="btn btn-sm btn-danger"
                  onClick={async () => {
                    const res = await onManageStudent(editingPlayer.id, 'kick', {});
                    showMsg(res, `${editingPlayer.name} removido da sala.`);
                    if (res.ok) setEditingPlayer(null);
                  }}
                >
                  <Trash2 size={13} /> Remover / Expulsar Aluno
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setEditingPlayer(null)}
                >
                  Fechar
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal de Relatório Pedagógico da Sala */}
      {(reportLoading || selectedReport) && (
        <div className="modal-backdrop" role="dialog" aria-modal="true">
          <div className="modal-panel" style={{ maxWidth: 820 }}>
            <div className="row" style={{ justifyContent: 'space-between', marginBottom: 10 }}>
              <h3 style={{ margin: 0 }}>
                <BarChart3 size={18} style={{ verticalAlign: 'middle' }} /> Relatório Pedagógico:{' '}
                {selectedReport?.label ?? 'Carregando...'}
              </h3>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setSelectedReport(null)}
                aria-label="Fechar relatório"
              >
                <X size={14} />
              </button>
            </div>

            {reportLoading || !selectedReport ? (
              <p className="muted-text">Consultando tentativas e categorias de erro...</p>
            ) : !selectedReport.ok ? (
              <p className="muted-text" style={{ color: '#FF98AD' }}>
                {selectedReport.error ?? 'Falha ao carregar relatório.'}
              </p>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div className="kpi-grid">
                  <div className="kpi-box">
                    <span className="kpi-label">Tentativas</span>
                    <span className="kpi-val">{selectedReport.summary.totalAttempts}</span>
                  </div>
                  <div className="kpi-box">
                    <span className="kpi-label">Acertos</span>
                    <span className="kpi-val" style={{ color: '#A3FF4F' }}>
                      {selectedReport.summary.totalCorrect}
                    </span>
                  </div>
                  <div className="kpi-box">
                    <span className="kpi-label">Erros</span>
                    <span className="kpi-val" style={{ color: '#FF98AD' }}>
                      {selectedReport.summary.totalErrors}
                    </span>
                  </div>
                  <div className="kpi-box">
                    <span className="kpi-label">Curto-circuitos</span>
                    <span className="kpi-val" style={{ color: '#FFD43B' }}>
                      {selectedReport.summary.shortCircuits}
                    </span>
                  </div>
                </div>

                <div>
                  <h4 style={{ margin: '0 0 6px' }}>Dificuldades por Conteúdo</h4>
                  {selectedReport.topics.length === 0 ? (
                    <p className="muted-text">Nenhuma tentativa registrada ainda.</p>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      {selectedReport.topics.map((t) => (
                        <div
                          key={t.mathTopic}
                          style={{
                            padding: 8,
                            borderRadius: 10,
                            background: 'rgba(20, 31, 61, 0.72)',
                            border: '1px solid var(--border-subtle)',
                            fontSize: '0.82rem',
                          }}
                        >
                          <div className="row" style={{ justifyContent: 'space-between' }}>
                            <strong>{t.mathTopic}</strong>
                            <span>
                              {t.correct}/{t.attempts} acertos
                            </span>
                          </div>
                          <div className="muted-text">
                            Erros — Montagem: {t.errorCategories.montagem} · Multiplicação:{' '}
                            {t.errorCategories.multiplicacao} · Divisão: {t.errorCategories.divisao} ·
                            Conceito: {t.errorCategories.conceito}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div>
                  <h4 style={{ margin: '0 0 6px' }}>Participação Individual</h4>
                  <div style={{ overflowX: 'auto' }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.82rem' }}>
                      <thead>
                        <tr style={{ textAlign: 'left', borderBottom: '1px solid var(--border-subtle)' }}>
                          <th style={{ padding: 6 }}>Aluno</th>
                          <th style={{ padding: 6 }}>Papel</th>
                          <th style={{ padding: 6 }}>Tasks</th>
                          <th style={{ padding: 6 }}>Acertos/Tent.</th>
                        </tr>
                      </thead>
                      <tbody>
                        {selectedReport.players.map((pl) => (
                          <tr
                            key={pl.id}
                            style={{ borderBottom: '1px solid rgba(255,255,255,0.06)' }}
                          >
                            <td style={{ padding: 6 }}>{pl.name}</td>
                            <td style={{ padding: 6 }}>
                              {safePresentationMode
                                ? 'Oculto (Apresentação)'
                                : pl.role === 'impostor'
                                  ? 'Impostor'
                                  : 'Tripulante'}
                            </td>
                            <td style={{ padding: 6 }}>{pl.creditedTasks}</td>
                            <td style={{ padding: 6 }}>
                              {pl.correct}/{pl.attempts}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
