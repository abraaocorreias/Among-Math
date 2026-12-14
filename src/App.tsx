import {
  CoalescedRunner,
  computeBackoffMs,
  createCoalescedRunner,
  createLatestOnlyGate,
  tickIntervalMs,
} from './services/syncResilience';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Accessibility, Activity, Lock, Monitor, RefreshCw, RotateCcw, SlidersHorizontal, Volume2, VolumeX, Wifi, WifiOff } from 'lucide-react';
import { TeacherAuthModal } from './components/TeacherAuthModal';
import { GAME_ASSETS } from './data/assets';
import { MODULE_METADATA } from './data/tasksCatalog';
import { buildLocalTelaoSnapshot, TelaoPublicSnapshot } from './engine/telaoScoring';
import { DiagnosticsView } from './pages/DiagnosticsView';
import { HomeHub, HubRoomOverview } from './pages/HomeHub';
import { LobbyView } from './pages/LobbyView';
import { MatchView } from './pages/MatchView';
import { TeacherCommandPanel } from './pages/TeacherCommandPanel';
import { TelaoView } from './pages/TelaoView';
import {
  ClockSync,
  MOVE_DEBOUNCE_MS,
  subscribePrivateRoomChannel,
  subscribeTeacherTelaoChannel,
} from './services/realtimeAdapter';
import {
  TeacherCommandSnapshot,
  TeacherHubRoomCard,
  advanceRemoteMeetingToVoting,
  answerQuickChallenge,
  attemptRemoteElimination,
  callRemoteMeeting,
  castRemoteVote,
  createRemoteRoom,
  deleteRemoteRoom,
  fetchRoomSnapshot,
  fetchTeacherCommandSnapshot,
  fetchTelaoPublicSnapshot,
  finalizeRemoteVoting,
  findRoomPublicByCode,
  finishRemoteRoleReveal,
  getTeacherHubSummary,
  joinRoomByCode,
  moveRemoteSector,
  resetRemoteRoomToLobby,
  resolveRemoteSabotageStep,
  resumeRemoteAfterEjection,
  sendRemoteMeetingChat,
  startRemoteMatch,
  teacherAutoDistribute,
  teacherBroadcastMessage,
  teacherManageStudent,
  teacherMoveStudent,
  teacherRoomControl,
  teacherSwapStudents,
  tickRemoteRoomPhase,
  requestQuickChallenge,
  triggerRemoteSabotage,
  updateRemoteRoomConfig,
  validateRemoteTaskStep,
} from './services/remoteMatchService';
import { soundEngine } from './services/soundEngine';
import {
  TeacherAuthStatus,
  ensureAnonymousSession,
  getSupabaseClient,
  getTeacherAuthStatus,
  isSupabaseConfigured,
} from './services/supabaseClient';
import { ConnectionStatus, MatchRoomState, QuickChallengePurpose, SabotageId } from './types/game';
import { isAnswerLocked, wrongAnswerLockSeconds } from './engine/rules';
import { TASKS_CATALOG } from './data/tasksCatalog';

const STORAGE_KEY = 'skeld_proto_hub_v1';
const REMOTE_ROOM_STORAGE_KEY = 'skeld_remote_room_id';

type LocalEngineModule = typeof import('./engine/localMatchEngine');
type LocalKeysModule = typeof import('./dev/localAnswerKeys');
type LocalQuickModule = typeof import('./dev/localQuickQuestions');

export function App() {
  const [reduceMotion, setReduceMotion] = useState<boolean>(() => {
    if (typeof window !== 'undefined' && window.matchMedia) {
      return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    }
    return false;
  });
  const [soundSettings, setSoundSettings] = useState(() => soundEngine.getSettings());
  const [screen, setScreen] = useState<'hub' | 'comando' | 'telao' | 'diagnostico'>(() => {
    if (typeof window !== 'undefined') {
      if (
        window.location.hash.includes('diagnostico') ||
        window.location.pathname.endsWith('/diagnostico')
      ) {
        return 'diagnostico';
      }
      if (window.location.hash.includes('comando')) return 'comando';
      if (window.location.hash.includes('telao')) return 'telao';
    }
    return 'hub';
  });
  const [supabaseUnreachable, setSupabaseUnreachable] = useState<string | null>(null);

  // Estado remoto (Supabase Free)
  const [teacherStatus, setTeacherStatus] = useState<TeacherAuthStatus>({
    user: null,
    isTeacher: false,
    aal: null,
    needsMfaChallenge: false,
    verifiedTotpFactorId: null,
  });
  const [showTeacherModal, setShowTeacherModal] = useState(false);
  const [hubId, setHubId] = useState<string | null>(null);
  const [remoteHubRooms, setRemoteHubRooms] = useState<TeacherHubRoomCard[]>([]);
  const [teacherCommandSnap, setTeacherCommandSnap] = useState<TeacherCommandSnapshot | null>(null);
  const [telaoPublicSnap, setTelaoPublicSnap] = useState<TelaoPublicSnapshot | null>(null);
  const [telaoLastUpdatedAt, setTelaoLastUpdatedAt] = useState<number>(() => Date.now());
  const [remoteRoomId, setRemoteRoomId] = useState<string | null>(() => {
    try {
      return sessionStorage.getItem(REMOTE_ROOM_STORAGE_KEY);
    } catch {
      return null;
    }
  });
  const [remoteRoomState, setRemoteRoomState] = useState<MatchRoomState | null>(null);
  const [remoteMyPlayerId, setRemoteMyPlayerId] = useState<string | null>(null);
  const [remoteCanManage, setRemoteCanManage] = useState(false);
  const [remotePendingJoin, setRemotePendingJoin] = useState(false);
  const [connStatus, setConnStatus] = useState<ConnectionStatus>('online');
  const [joinStatusHint, setJoinStatusHint] = useState<string | null>(null);
  const [economyMode, setEconomyMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem('skeld_economy_mode_v1') === '1';
    } catch {
      return false;
    }
  });
  const [realtimeFallbackReason, setRealtimeFallbackReason] = useState<string | null>(null);
  const clockRef = useRef(new ClockSync());
  const lastMoveAtRef = useRef(0);
  // Resiliência de sincronização (Etapa 4): snapshots em ordem, sem rajadas e com backoff
  const snapshotGateRef = useRef(createLatestOnlyGate());
  const snapshotFailuresRef = useRef(0);
  const remoteRefreshRunnerRef = useRef<CoalescedRunner | null>(null);
  const remoteOnlineIdsRef = useRef<string[]>([]);

  // Estado do protótipo local (carregado dinamicamente APENAS em import.meta.env.DEV)
  const [localEngine, setLocalEngine] = useState<LocalEngineModule | null>(null);
  const [localKeys, setLocalKeys] = useState<LocalKeysModule | null>(null);
  const [localQuick, setLocalQuick] = useState<LocalQuickModule | null>(null);
  // Desafios DEV emitidos (id -> pergunta) e perguntas já vistas por jogador
  const localChallengesRef = useRef(
    new Map<string, { question: import('./dev/localQuickQuestions').DevQuickQuestion; purpose: QuickChallengePurpose; taskId: string | null }>(),
  );
  const localSeenRef = useRef(new Map<string, Set<string>>());
  const [localHub, setLocalHub] = useState<import('./engine/localMatchEngine').LocalHubState | null>(null);
  const [localRoomId, setLocalRoomId] = useState<string | null>(null);
  const [activePlayerByRoom, setActivePlayerByRoom] = useState<Record<string, string>>({});

  // Carrega motor local SOMENTE em DEV quando Supabase não está configurado
  useEffect(() => {
    if (isSupabaseConfigured || !import.meta.env.DEV) return;
    let cancelled = false;
    Promise.all([
      import('./engine/localMatchEngine'),
      import('./dev/localAnswerKeys'),
      import('./dev/localQuickQuestions'),
    ]).then(
      ([eng, keys, quick]) => {
        if (cancelled) return;
        setLocalEngine(eng);
        setLocalKeys(keys);
        setLocalQuick(quick);
        try {
          const raw = sessionStorage.getItem(STORAGE_KEY);
          if (raw) {
            const parsed = JSON.parse(raw);
            if (parsed?.rooms && Array.isArray(parsed.roomOrder) && parsed.roomOrder.length > 0) {
              setLocalHub(parsed);
              return;
            }
          }
        } catch {
          // ignora erro de storage
        }
        setLocalHub(eng.createInitialHubState());
      },
    );
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!localHub) return;
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(localHub));
    } catch {
      // ignora limite
    }
  }, [localHub]);

  useEffect(() => {
    return soundEngine.subscribe(() => setSoundSettings(soundEngine.getSettings()));
  }, []);

  const checkSupabaseReachability = useCallback(async () => {
    if (!isSupabaseConfigured) return;
    try {
      const { error } = await getSupabaseClient()
        .from('healthcheck')
        .select('id')
        .eq('id', 1)
        .maybeSingle();
      if (error) {
        setSupabaseUnreachable(error.message);
      } else {
        setSupabaseUnreachable(null);
        setConnStatus('online');
      }
    } catch (err) {
      setSupabaseUnreachable(err instanceof Error ? err.message : 'Sem resposta do servidor.');
    }
  }, []);

  useEffect(() => {
    if (!isSupabaseConfigured) return;
    void checkSupabaseReachability();
  }, [checkSupabaseReachability]);

  // Verifica expiração de sabotagens no modo DEV local
  useEffect(() => {
    if (isSupabaseConfigured || !localRoomId || !localEngine) return;
    const timer = window.setInterval(() => {
      setLocalHub((prev) => {
        if (!prev) return prev;
        const room = prev.rooms[localRoomId];
        if (!room || !room.activeSabotage || room.phase !== 'playing') return prev;
        const updated = localEngine.expireSabotageIfNeeded(room, Date.now());
        if (updated === room) return prev;
        return { ...prev, rooms: { ...prev.rooms, [localRoomId]: updated } };
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [localRoomId, localEngine]);

  // Hidrata sessão docente + Painel de Comando + resumo do Telão quando Supabase está ativo
  const refreshTeacherHub = useCallback(async () => {
    if (!isSupabaseConfigured) return;
    const status = await getTeacherAuthStatus();
    setTeacherStatus(status);
    if (status.isTeacher && !status.needsMfaChallenge) {
      const [summary, cmdSnap, telaoSnap] = await Promise.all([
        getTeacherHubSummary(),
        fetchTeacherCommandSnapshot().catch(() => null),
        fetchTelaoPublicSnapshot(null).catch(() => null),
      ]);
      clockRef.current.sync(summary.serverNow);
      setHubId(summary.hubId);
      setRemoteHubRooms(summary.rooms);
      if (cmdSnap?.ok) setTeacherCommandSnap(cmdSnap);
      if (telaoSnap?.ok) {
        setTelaoPublicSnap(telaoSnap);
        setTelaoLastUpdatedAt(Date.now());
      }
    } else {
      setHubId(null);
      setRemoteHubRooms([]);
      setTeacherCommandSnap(null);
    }
  }, []);

  useEffect(() => {
    if (!isSupabaseConfigured) return;
    void refreshTeacherHub();
  }, [refreshTeacherHub]);

  useEffect(() => {
    if (!isSupabaseConfigured || !hubId) return;
    return subscribeTeacherTelaoChannel(
      hubId,
      () => {
        void refreshTeacherHub();
      },
      setConnStatus,
      economyMode,
    );
  }, [hubId, refreshTeacherHub, economyMode]);

  const refreshRemoteRoom = useCallback(async (targetRoomId: string) => {
    if (!isSupabaseConfigured) return;
    const ticket = snapshotGateRef.current.begin();
    let snap: Awaited<ReturnType<typeof fetchRoomSnapshot>>;
    try {
      snap = await fetchRoomSnapshot(targetRoomId);
    } catch {
      // Falha de rede/servidor (Wi-Fi oscilando, 522): mantém a tela atual e tenta de novo
      // com backoff. NUNCA expulsa o aluno da sala por erro transitório.
      snapshotFailuresRef.current += 1;
      setConnStatus(navigator.onLine ? 'reconnecting' : 'offline');
      remoteRefreshRunnerRef.current?.retryAfter(computeBackoffMs(snapshotFailuresRef.current - 1));
      return;
    }
    if (!snapshotGateRef.current.tryApply(ticket)) return; // resposta antiga: já há uma mais nova
    if (snapshotFailuresRef.current > 0) {
      snapshotFailuresRef.current = 0;
      if (navigator.onLine) setConnStatus('online');
    }
    if (!snap.ok) {
      setRemoteRoomId(null);
      setRemoteRoomState(null);
      try {
        sessionStorage.removeItem(REMOTE_ROOM_STORAGE_KEY);
      } catch {
        // ignora
      }
      return;
    }
    clockRef.current.sync(snap.serverNow);
    setRemoteCanManage(snap.isTeacher);
    setRemoteMyPlayerId(snap.myPlayerId);
    const hydrated: MatchRoomState = {
      ...snap.room,
      secrets: {},
    };
    if (snap.myPlayerId && snap.mySecret) {
      hydrated.secrets[snap.myPlayerId] = snap.mySecret;
    }
    if (snap.revealedRoles) {
      for (const [pid, r] of Object.entries(snap.revealedRoles)) {
        hydrated.secrets[pid] = {
          ...(hydrated.secrets[pid] ?? {
            lastKillAt: null,
            lastSabotageAt: null,
            lastChatAt: null,
          }),
          role: r,
        };
      }
    }
    setRemoteRoomState(hydrated);
  }, []);

  useEffect(() => {
    if (!isSupabaseConfigured || !remoteRoomId || remotePendingJoin) return;
    try {
      sessionStorage.setItem(REMOTE_ROOM_STORAGE_KEY, remoteRoomId);
    } catch {
      // ignora
    }
    const roomIdForRunner = remoteRoomId;
    const runner = createCoalescedRunner(() => refreshRemoteRoom(roomIdForRunner), {
      debounceMs: 250,
      jitterMs: 600,
    });
    remoteRefreshRunnerRef.current = runner;
    runner.request(true);
    const unsub = subscribePrivateRoomChannel(remoteRoomId, remoteMyPlayerId, {
      onStatusChange: setConnStatus,
      onOnlinePlayerIdsChange: (onlineIds) => {
        remoteOnlineIdsRef.current = onlineIds;
        const onlineSet = new Set(onlineIds);
        setRemoteRoomState((prev) =>
          prev
            ? {
                ...prev,
                players: prev.players.map((p) => ({
                  ...p,
                  connectionStatus: onlineSet.has(p.id) ? 'online' : 'reconnecting',
                })),
              }
            : prev,
        );
      },
      onMoveBroadcast: ({ playerId, sectorId }) => {
        setRemoteRoomState((prev) =>
          prev
            ? {
                ...prev,
                players: prev.players.map((p) =>
                  p.id === playerId ? { ...p, sectorId } : p,
                ),
              }
            : prev,
        );
      },
      onVotePingBroadcast: ({ playerId }) => {
        setRemoteRoomState((prev) =>
          prev
            ? {
                ...prev,
                players: prev.players.map((p) =>
                  p.id === playerId ? { ...p, hasVotedCurrentMeeting: true } : p,
                ),
              }
            : prev,
        );
      },
      // Rajadas (12 alunos concluindo tasks, chat, retomada de aba) viram 1 snapshot por cliente
      onChatBroadcast: () => runner.request(),
      onCriticalChange: () => runner.request(),
      onPressureFallback: (reason) => setRealtimeFallbackReason(reason),
    });

    return () => {
      unsub();
      runner.dispose();
      if (remoteRefreshRunnerRef.current === runner) remoteRefreshRunnerRef.current = null;
    };
  }, [remoteRoomId, remoteMyPlayerId, remotePendingJoin, refreshRemoteRoom]);

  // Só agenda tick_room_phase quando há cronômetro ativo no servidor (evita contenção no Postgres Free Nano)
  const remotePhase = remoteRoomState?.phase;
  const hasActiveRemoteSabotage = Boolean(
    remoteRoomState?.activeSabotage && !remoteRoomState.activeSabotage.resolved,
  );
  useEffect(() => {
    if (!isSupabaseConfigured || !remoteRoomId || remotePendingJoin) return;
    const needsTick =
      remotePhase === 'meeting_discussion' ||
      remotePhase === 'meeting_voting' ||
      (remotePhase === 'playing' && hasActiveRemoteSabotage);
    if (!needsTick) return;

    // Só o líder (menor playerId online) chama a cada 15–20s; os demais a cada 90–120s
    // como rede de segurança. Com 12 alunos, ~4× menos chamadas de tick por sala.
    // A liderança é reavaliada a cada verificação (Presence pode mudar sem reiniciar o timer).
    let lastTickAt = Date.now();
    const timer = window.setInterval(() => {
      const dueMs = tickIntervalMs(remoteMyPlayerId, remoteOnlineIdsRef.current, () => 0.5);
      if (Date.now() - lastTickAt < dueMs) return;
      lastTickAt = Date.now();
      void tickRemoteRoomPhase(remoteRoomId).catch(() => undefined);
    }, 2_500 + Math.floor(Math.random() * 1_000));

    return () => {
      window.clearInterval(timer);
    };
  }, [
    remoteRoomId,
    remotePendingJoin,
    remotePhase,
    hasActiveRemoteSabotage,
    remoteMyPlayerId,
  ]);

  const getServerNowMs = useCallback(() => clockRef.current.now(), []);

  // Lista de salas para o HomeHub
  const hubRoomsOverview: HubRoomOverview[] = useMemo(() => {
    if (isSupabaseConfigured) {
      return remoteHubRooms.map((r) => ({
        roomId: r.roomId,
        code: r.code,
        label: r.label,
        phase: r.phase,
        playerCount: r.playerCount,
        missionModule: r.config.missionModule,
        completedTaskBlocks: r.completedTaskBlocks,
        totalTaskBlocks: r.totalTaskBlocks,
        hasActiveSabotage: r.hasActiveSabotage,
      }));
    }
    if (!localHub) return [];
    return localHub.roomOrder
      .map((id) => localHub.rooms[id])
      .filter((r): r is MatchRoomState => Boolean(r))
      .map((r) => ({
        roomId: r.roomId,
        code: r.code,
        label: r.label,
        phase: r.phase,
        playerCount: r.players.length,
        missionModule: r.config.missionModule,
        completedTaskBlocks: r.completedTaskBlocks,
        totalTaskBlocks: r.totalTaskBlocks,
        codeHidden: r.codeHidden,
      }));
  }, [remoteHubRooms, localHub]);

  const activeLocalRoom =
    !isSupabaseConfigured && localRoomId && localHub
      ? localHub.rooms[localRoomId] ?? null
      : null;

  const currentRoom = isSupabaseConfigured ? remoteRoomState : activeLocalRoom;
  const activePlayerId = isSupabaseConfigured
    ? remoteMyPlayerId
    : currentRoom
      ? activePlayerByRoom[currentRoom.roomId] ?? currentRoom.players[0]?.id ?? null
      : null;

  function updateLocalRoom(
    roomId: string,
    updater: (room: MatchRoomState) => MatchRoomState,
  ) {
    setLocalHub((prev) => {
      if (!prev || !prev.rooms[roomId]) return prev;
      return { ...prev, rooms: { ...prev.rooms, [roomId]: updater(prev.rooms[roomId]) } };
    });
  }

  const localTelaoSnapshot: TelaoPublicSnapshot | null = useMemo(() => {
    if (isSupabaseConfigured || !localHub) return null;
    return buildLocalTelaoSnapshot(localHub);
  }, [localHub]);

  const handleToggleEconomyMode = useCallback(
    async (next: boolean) => {
      setEconomyMode(next);
      try {
        localStorage.setItem('skeld_economy_mode_v1', next ? '1' : '0');
      } catch {
        // ignora
      }
      if (!next) return;
      // Quando ligado, desativa o chat escrito (Modo Oral) nas salas que estão em lobby
      if (isSupabaseConfigured) {
        const lobbyRooms = (teacherCommandSnap?.rooms ?? []).filter((r) => r.phase === 'lobby');
        await Promise.all(
          lobbyRooms.map((r) =>
            updateRemoteRoomConfig(r.roomId, { chatEnabledInMeetings: false }).catch(() => {}),
          ),
        );
        await refreshTeacherHub();
      } else if (import.meta.env.DEV && localEngine && localHub) {
        let nextHub = localHub;
        for (const id of localHub.roomOrder) {
          const r = localHub.rooms[id];
          if (r && r.phase === 'lobby') {
            const res = localEngine.updateRoomConfig(r, { chatEnabledInMeetings: false });
            if (res.ok && res.state) {
              nextHub = { ...nextHub, rooms: { ...nextHub.rooms, [id]: res.state } };
            }
          }
        }
        setLocalHub(nextHub);
      }
    },
    [teacherCommandSnap, refreshTeacherHub, localEngine, localHub],
  );

  const activeRoomsCountForQuota = isSupabaseConfigured
    ? (teacherCommandSnap?.rooms.length ?? remoteHubRooms.length)
    : (localHub?.roomOrder.length ?? 0);
  const activePlayersCountForQuota = isSupabaseConfigured
    ? (teacherCommandSnap?.rooms ?? []).reduce((acc, r) => acc + r.players.length, 0) ||
      remoteHubRooms.reduce((acc, r) => acc + r.playerCount, 0)
    : Object.values(localHub?.rooms ?? {}).reduce((acc, r) => acc + r.players.length, 0);

  return (
    <div
      className={`app-shell ${reduceMotion ? 'reduce-motion' : ''}`}
      style={{
        backgroundImage: `linear-gradient(180deg, rgba(7, 11, 24, 0.72) 0%, rgba(7, 11, 24, 0.9) 100%), url('${GAME_ASSETS.spaceBg}')`,
      }}
    >
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand">
            <img
              src={GAME_ASSETS.logo}
              alt="Logo Operação Nave Skeld"
              className="brand-logo-img"
            />
            <div>
              <h1 className="brand-title">Operação Nave Skeld</h1>
              <p className="brand-sub">
                Missão Matemática · Proporção, Regra de Três e Teorema de Tales
              </p>
            </div>
          </div>

          <div className="topbar-actions">
            {isSupabaseConfigured && (
              <>
                <span
                  className={`badge ${
                    connStatus === 'online'
                      ? 'badge-success'
                      : connStatus === 'reconnecting'
                        ? 'badge-warning'
                        : 'badge-danger'
                  }`}
                >
                  {connStatus === 'online' ? <Wifi size={13} /> : <WifiOff size={13} />}
                  {connStatus === 'online'
                    ? 'Online'
                    : connStatus === 'reconnecting'
                      ? 'Reconectando...'
                      : 'Offline'}
                </span>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setShowTeacherModal(true)}
                >
                  <Lock size={14} />{' '}
                  {teacherStatus.isTeacher ? 'Professor (Ativo)' : 'Área do Professor'}
                </button>
              </>
            )}

            {(!isSupabaseConfigured || teacherStatus.isTeacher) && (
              <>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setScreen((s) => (s === 'comando' ? 'hub' : 'comando'))}
                >
                  <SlidersHorizontal size={14} /> {screen === 'comando' ? 'Hub' : 'Painel Professor'}
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setScreen((s) => (s === 'telao' ? 'hub' : 'telao'))}
                >
                  <Monitor size={14} /> {screen === 'telao' ? 'Hub' : 'Telão'}
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setScreen((s) => (s === 'diagnostico' ? 'hub' : 'diagnostico'))}
                >
                  <Activity size={14} /> Diagnóstico
                </button>
              </>
            )}

            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <button
                type="button"
                className="btn btn-sm"
                aria-pressed={soundSettings.muted}
                title={soundSettings.muted ? 'Ativar som' : 'Silenciar som'}
                onClick={() => {
                  soundEngine.unlockAudio();
                  soundEngine.toggleMuted();
                }}
              >
                {soundSettings.muted ? <VolumeX size={14} /> : <Volume2 size={14} />}
                {soundSettings.muted ? 'Som: OFF' : 'Som: ON'}
              </button>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                aria-label="Volume do áudio"
                value={soundSettings.muted ? 0 : soundSettings.volume}
                onChange={(e) => {
                  soundEngine.unlockAudio();
                  const v = Number(e.target.value);
                  if (v > 0 && soundSettings.muted) soundEngine.setMuted(false);
                  soundEngine.setVolume(v);
                }}
                style={{ width: 64, accentColor: '#00E5FF', cursor: 'pointer' }}
              />
            </div>

            <button
              type="button"
              className="btn btn-sm"
              aria-pressed={reduceMotion}
              onClick={() => setReduceMotion((v) => !v)}
            >
              <Accessibility size={14} />
              {reduceMotion ? 'Movimento Reduzido: ON' : 'Sem movimento'}
            </button>

            {import.meta.env.DEV && !isSupabaseConfigured && localEngine && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  sessionStorage.removeItem(STORAGE_KEY);
                  setLocalHub(localEngine.createInitialHubState());
                  setLocalRoomId(null);
                  setActivePlayerByRoom({});
                }}
              >
                <RotateCcw size={14} /> Resetar Protótipo
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="main-container">
        {screen === 'diagnostico' && (!isSupabaseConfigured || teacherStatus.isTeacher) ? (
          <DiagnosticsView
            onBack={() => setScreen('hub')}
            economyMode={economyMode}
            onToggleEconomyMode={handleToggleEconomyMode}
            activeRoomsCount={activeRoomsCountForQuota}
            activePlayersCount={activePlayersCountForQuota}
          />
        ) : (!isSupabaseConfigured && !import.meta.env.DEV) ||
          (!import.meta.env.DEV && supabaseUnreachable && !currentRoom) ? (
          <div className="card">
            <div className="card-header">
              <h2 className="card-title">
                {!isSupabaseConfigured
                  ? 'Configuração do Supabase Necessária'
                  : 'Projeto Supabase Temporariamente Inacessível'}
              </h2>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12, color: '#A5B4D4' }}>
              {!isSupabaseConfigured ? (
                <p style={{ margin: 0 }}>
                  Esta publicação estática no GitHub Pages precisa dos dois secrets{' '}
                  <code>VITE_SUPABASE_URL</code> e <code>VITE_SUPABASE_ANON_KEY</code> configurados no repositório.
                  Consulte <code>docs/CHECKLIST-USUARIO.md</code> para ativar sem custo.
                </p>
              ) : (
                <p style={{ margin: 0 }}>
                  Não foi possível alcançar o projeto Supabase agora ({supabaseUnreachable}). Ele pode estar pausado após 7 dias sem uso (clique em <strong>Restore project</strong> no painel Supabase) ou a escola bloqueou a rede.
                </p>
              )}
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {isSupabaseConfigured && (
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => void checkSupabaseReachability()}
                  >
                    <RefreshCw size={15} /> Tentar novamente
                  </button>
                )}
                <button
                  type="button"
                  className="btn"
                  onClick={() => setShowTeacherModal(true)}
                >
                  <Lock size={15} /> Área do Professor
                </button>
              </div>
            </div>
          </div>
        ) : screen === 'comando' && !currentRoom ? (
          <TeacherCommandPanel
            isRemoteMode={isSupabaseConfigured}
            isTeacherAuthorized={!isSupabaseConfigured || (teacherStatus.isTeacher && !teacherStatus.needsMfaChallenge)}
            snapshot={isSupabaseConfigured ? teacherCommandSnap : null}
            localRooms={
              !isSupabaseConfigured && localHub
                ? localHub.roomOrder
                    .map((id) => localHub.rooms[id])
                    .filter((r): r is MatchRoomState => Boolean(r))
                : undefined
            }
            onBackHome={() => setScreen('hub')}
            onRefresh={() =>
              isSupabaseConfigured ? refreshTeacherHub() : Promise.resolve()
            }
            onCreateRoom={async () => {
              if (isSupabaseConfigured) {
                const res = await createRemoteRoom();
                if (res.ok) await refreshTeacherHub();
              } else if (import.meta.env.DEV && localEngine && localHub) {
                const res = localEngine.createRoom(localHub);
                if (res.ok && res.hub) setLocalHub(res.hub);
              }
            }}
            onOpenRoom={(roomId) => {
              setScreen('hub');
              if (isSupabaseConfigured) {
                setRemotePendingJoin(false);
                if (navigator.onLine) setConnStatus('online');
                setRemoteRoomId(roomId);
              } else {
                setLocalRoomId(roomId);
              }
            }}
            onStartMatch={async (roomId) => {
              if (isSupabaseConfigured) {
                const res = await startRemoteMatch(roomId);
                if (res.ok) await refreshTeacherHub();
                return res;
              }
              if (import.meta.env.DEV && localEngine && localHub?.rooms[roomId]) {
                const res = localEngine.startMatch(localHub.rooms[roomId]);
                if (res.ok && res.state) updateLocalRoom(roomId, () => res.state!);
                return { ok: res.ok, error: res.error };
              }
              return { ok: false, error: 'Sala indisponível.' };
            }}
            onResetToLobby={async (roomId) => {
              if (isSupabaseConfigured) {
                await resetRemoteRoomToLobby(roomId);
                await refreshTeacherHub();
              } else if (import.meta.env.DEV && localEngine && localHub?.rooms[roomId]) {
                updateLocalRoom(roomId, (r) => localEngine.resetRoomToLobby(r));
              }
            }}
            onDeleteRoom={async (roomId) => {
              if (isSupabaseConfigured) {
                await deleteRemoteRoom(roomId);
                await refreshTeacherHub();
              } else if (import.meta.env.DEV && localEngine) {
                setLocalHub((prev) => (prev ? localEngine.deleteRoom(prev, roomId) : prev));
              }
            }}
            onUpdateConfig={async (roomId, partial) => {
              if (isSupabaseConfigured) {
                await updateRemoteRoomConfig(roomId, partial);
                await refreshTeacherHub();
              } else if (import.meta.env.DEV && localEngine && localHub?.rooms[roomId]) {
                updateLocalRoom(
                  roomId,
                  (r) => localEngine.updateRoomConfig(r, partial).state ?? r,
                );
              }
            }}
            onMoveStudent={async (playerId, targetRoomId, confirmInMatch) => {
              if (isSupabaseConfigured) {
                const res = await teacherMoveStudent(playerId, targetRoomId, confirmInMatch);
                if (res.ok) await refreshTeacherHub();
                return res;
              }
              if (import.meta.env.DEV && localEngine && localHub) {
                const res = localEngine.moveStudentLocal(localHub, playerId, targetRoomId, confirmInMatch);
                if (res.ok && res.hub) {
                  setLocalHub(res.hub);
                  setTelaoLastUpdatedAt(Date.now());
                }
                return { ok: res.ok, error: res.error };
              }
              return { ok: false, error: 'Motor indisponível.' };
            }}
            onSwapStudents={async (playerAId, playerBId, confirmInMatch) => {
              if (isSupabaseConfigured) {
                const res = await teacherSwapStudents(playerAId, playerBId, confirmInMatch);
                if (res.ok) await refreshTeacherHub();
                return res;
              }
              if (import.meta.env.DEV && localEngine && localHub) {
                const res = localEngine.swapStudentsLocal(localHub, playerAId, playerBId, confirmInMatch);
                if (res.ok && res.hub) {
                  setLocalHub(res.hub);
                  setTelaoLastUpdatedAt(Date.now());
                }
                return { ok: res.ok, error: res.error };
              }
              return { ok: false, error: 'Motor indisponível.' };
            }}
            onManageStudent={async (playerId, action, payload) => {
              if (isSupabaseConfigured) {
                const res = await teacherManageStudent(playerId, action, payload);
                if (res.ok) await refreshTeacherHub();
                return res;
              }
              if (import.meta.env.DEV && localEngine && localHub) {
                const res = localEngine.manageStudentLocal(localHub, playerId, action, payload);
                if (res.ok && res.hub) {
                  setLocalHub(res.hub);
                  setTelaoLastUpdatedAt(Date.now());
                }
                return { ok: res.ok, error: res.error };
              }
              return { ok: false, error: 'Motor indisponível.' };
            }}
            onRoomControl={async (roomId, action) => {
              if (isSupabaseConfigured) {
                const res = await teacherRoomControl(roomId, action);
                if (res.ok) await refreshTeacherHub();
                return res;
              }
              if (import.meta.env.DEV && localEngine && localHub) {
                const res = localEngine.roomControlLocal(localHub, roomId, action);
                if (res.ok && res.hub) {
                  setLocalHub(res.hub);
                  setTelaoLastUpdatedAt(Date.now());
                }
                return { ok: res.ok, error: res.error };
              }
              return { ok: false, error: 'Motor indisponível.' };
            }}
            onAutoDistribute={async () => {
              if (isSupabaseConfigured) {
                const res = await teacherAutoDistribute();
                if (res.ok) await refreshTeacherHub();
                return res;
              }
              if (import.meta.env.DEV && localEngine && localHub) {
                const res = localEngine.autoDistributeLocal(localHub);
                if (res.ok && res.hub) {
                  setLocalHub(res.hub);
                  setTelaoLastUpdatedAt(Date.now());
                }
                return { ok: res.ok, error: res.error };
              }
              return { ok: false, error: 'Motor indisponível.' };
            }}
            onBroadcastMessage={async (roomId, message, showOnTelao) => {
              if (isSupabaseConfigured) {
                const res = await teacherBroadcastMessage(roomId, message, showOnTelao);
                if (res.ok) await refreshTeacherHub();
                return res;
              }
              if (import.meta.env.DEV && localEngine && localHub) {
                setLocalHub(localEngine.broadcastMessageLocal(localHub, roomId, message, showOnTelao));
                setTelaoLastUpdatedAt(Date.now());
                return { ok: true };
              }
              return { ok: false, error: 'Motor indisponível.' };
            }}
            onSimulateFourRoomsDemo={
              import.meta.env.DEV && localEngine
                ? () => {
                    setLocalHub(localEngine.createSimulatedFourRoomDemo());
                    setTelaoLastUpdatedAt(Date.now());
                  }
                : undefined
            }
            economyMode={economyMode}
            onToggleEconomyMode={handleToggleEconomyMode}
          />
        ) : screen === 'telao' && !currentRoom ? (
          <TelaoView
            snapshot={isSupabaseConfigured ? telaoPublicSnap : localTelaoSnapshot}
            connStatus={connStatus}
            lastUpdatedAt={telaoLastUpdatedAt}
            reduceMotion={reduceMotion}
            onBackHome={() => setScreen('hub')}
            onRefresh={async () => {
              if (isSupabaseConfigured) {
                const telaoSnap = await fetchTelaoPublicSnapshot(hubId);
                if (telaoSnap.ok) {
                  setTelaoPublicSnap(telaoSnap);
                  setTelaoLastUpdatedAt(Date.now());
                }
              } else {
                setTelaoLastUpdatedAt(Date.now());
              }
            }}
          />
        ) : !currentRoom ? (
          <HomeHub
            isRemoteMode={isSupabaseConfigured}
            isTeacherAuthenticated={
              teacherStatus.isTeacher && !teacherStatus.needsMfaChallenge
            }
            joinStatusHint={joinStatusHint}
            rooms={hubRoomsOverview}
            onOpenTeacherAuth={() => setShowTeacherModal(true)}
            onOpenCommandPanel={() => setScreen('comando')}
            onOpenTelao={() => setScreen('telao')}
            onOpenDiagnostics={() => setScreen('diagnostico')}
            onCreateRoom={async (label) => {
              if (isSupabaseConfigured) {
                const res = await createRemoteRoom(label);
                if (res.ok) await refreshTeacherHub();
              } else if (import.meta.env.DEV && localEngine && localHub) {
                const res = localEngine.createRoom(localHub, label);
                if (res.ok && res.hub) setLocalHub(res.hub);
              }
            }}
            onDeleteRoom={async (roomId) => {
              if (isSupabaseConfigured) {
                await deleteRemoteRoom(roomId);
                await refreshTeacherHub();
              } else if (import.meta.env.DEV && localEngine) {
                setLocalHub((prev) => (prev ? localEngine.deleteRoom(prev, roomId) : prev));
                if (localRoomId === roomId) setLocalRoomId(null);
              }
            }}
            onOpenRoom={(roomId) => {
              if (isSupabaseConfigured) {
                setRemotePendingJoin(false);
                if (navigator.onLine) setConnStatus('online');
                setRemoteRoomId(roomId);
              } else {
                setLocalRoomId(roomId);
              }
            }}
            onJoinByCode={async (code) => {
              if (isSupabaseConfigured) {
                setJoinStatusHint(null);
                try {
                  await ensureAnonymousSession((attempt, waitMs) => {
                    const sec = (waitMs / 1000).toFixed(1);
                    setJoinStatusHint(
                      `Muitos alunos conectando no mesmo Wi-Fi. Aguardando fila (tentativa ${attempt}/3 em ${sec}s)...`,
                    );
                  });
                  setJoinStatusHint(null);
                  const res = await findRoomPublicByCode(code);
                  if (!res.ok || !res.room) {
                    return { ok: false, error: res.error ?? 'Sala não encontrada.' };
                  }
                  const existingSnap = await fetchRoomSnapshot(res.room.roomId).catch(() => null);
                  if (existingSnap?.ok) {
                    setRemotePendingJoin(false);
                    setConnStatus('online');
                    setRemoteRoomId(res.room.roomId);
                    await refreshRemoteRoom(res.room.roomId);
                    return { ok: true };
                  }
                  setRemotePendingJoin(true);
                  setConnStatus('online');
                  setRemoteMyPlayerId(null);
                  setRemoteCanManage(false);
                  setRemoteRoomState({
                    roomId: res.room.roomId,
                    code: res.room.code,
                    label: res.room.label,
                    phase: 'lobby',
                    config: {
                      missionModule: 'completa',
                      impostorCount: 1,
                      killCooldownSeconds: 35,
                      sabotageCooldownSeconds: 60,
                      discussionSeconds: 45,
                      votingSeconds: 30,
                      chatEnabledInMeetings: true,
                      revealRoleOnEject: true,
                      sabotageCanWin: true,
                    },
                    players: [],
                    secrets: {},
                    assignedTaskIds: MODULE_METADATA.completa.taskIds,
                    completedTaskBlocks: 0,
                    totalTaskBlocks: MODULE_METADATA.completa.totalBlocks,
                    creditedPlayerTasks: [],
                    bodies: [],
                    activeSabotage: null,
                    meeting: null,
                    winner: null,
                    victoryReason: null,
                    startedAt: null,
                    immunityEndsAt: null,
                    attemptLogs: [],
                    events: [],
                  });
                  setRemoteRoomId(res.room.roomId);
                  return { ok: true };
                } catch (err) {
                  setJoinStatusHint(null);
                  return {
                    ok: false,
                    error: err instanceof Error ? err.message : 'Erro ao conectar.',
                  };
                }
              }

              if (!import.meta.env.DEV || !localEngine || !localHub) {
                return { ok: false, error: 'Carregando motor local...' };
              }
              const found = localEngine.findRoomByCode(localHub, code);
              if (!found) {
                return { ok: false, error: 'Nenhuma sala encontrada com este código.' };
              }
              setLocalRoomId(found.roomId);
              return { ok: true };
            }}
          />
        ) : currentRoom.phase === 'lobby' ? (
          <LobbyView
            room={currentRoom}
            activePlayerId={activePlayerId}
            isRemoteMode={isSupabaseConfigured}
            canManageRoom={!isSupabaseConfigured || remoteCanManage}
            onBackToHub={() => {
              if (isSupabaseConfigured) {
                setRemotePendingJoin(false);
                if (navigator.onLine) setConnStatus('online');
                setRemoteRoomId(null);
                setRemoteRoomState(null);
                try {
                  sessionStorage.removeItem(REMOTE_ROOM_STORAGE_KEY);
                } catch {
                  // ignora
                }
              } else {
                setLocalRoomId(null);
              }
            }}
            onSelectActivePlayer={(pid) =>
              setActivePlayerByRoom((prev) => ({ ...prev, [currentRoom.roomId]: pid }))
            }
            onJoinPlayer={async (name, suitId) => {
              if (isSupabaseConfigured) {
                try {
                  await ensureAnonymousSession();
                  const res = await joinRoomByCode(currentRoom.code, name, suitId);
                  if (res.ok && res.roomId) {
                    setRemotePendingJoin(false);
                    setConnStatus('online');
                    setRemoteMyPlayerId(res.playerId ?? null);
                    setRemoteRoomId(res.roomId);
                    await refreshRemoteRoom(res.roomId);
                  }
                  return { ok: res.ok, error: res.error };
                } catch (err) {
                  return {
                    ok: false,
                    error: err instanceof Error ? err.message : 'Erro ao entrar.',
                  };
                }
              }
              if (!import.meta.env.DEV || !localEngine) return { ok: false, error: 'Motor indisponível.' };
              const res = localEngine.joinRoom(currentRoom, name, suitId);
              if (res.ok && res.state && res.playerId) {
                updateLocalRoom(currentRoom.roomId, () => res.state!);
                setActivePlayerByRoom((prev) => ({
                  ...prev,
                  [currentRoom.roomId]: res.playerId!,
                }));
              }
              return { ok: res.ok, error: res.error };
            }}
            onPopulateDemo={
              import.meta.env.DEV && !isSupabaseConfigured && localEngine
                ? (count) => {
                    const res = localEngine.populateDemoPlayers(currentRoom, count);
                    if (res.ok && res.state) {
                      updateLocalRoom(currentRoom.roomId, () => res.state!);
                      if (!activePlayerId && res.state.players[0]) {
                        setActivePlayerByRoom((prev) => ({
                          ...prev,
                          [currentRoom.roomId]: res.state!.players[0].id,
                        }));
                      }
                    }
                  }
                : undefined
            }
            onUpdateConfig={async (patch) => {
              if (isSupabaseConfigured) {
                await updateRemoteRoomConfig(currentRoom.roomId, patch);
                await refreshRemoteRoom(currentRoom.roomId);
              } else if (import.meta.env.DEV && localEngine) {
                const res = localEngine.updateRoomConfig(currentRoom, patch);
                if (res.ok && res.state) updateLocalRoom(currentRoom.roomId, () => res.state!);
              }
            }}
            onStartMatch={async () => {
              if (isSupabaseConfigured) {
                const res = await startRemoteMatch(currentRoom.roomId);
                if (res.ok) await refreshRemoteRoom(currentRoom.roomId);
                return res;
              }
              if (!import.meta.env.DEV || !localEngine) return { ok: false, error: 'Motor indisponível.' };
              const res = localEngine.startMatch(currentRoom);
              if (res.ok && res.state) updateLocalRoom(currentRoom.roomId, () => res.state!);
              return { ok: res.ok, error: res.error };
            }}
          />
        ) : (
          <MatchView
            room={currentRoom}
            activePlayerId={activePlayerId ?? currentRoom.players[0]?.id ?? ''}
            isRemoteMode={isSupabaseConfigured}
            canManageRoom={!isSupabaseConfigured || remoteCanManage}
            connStatus={connStatus}
            reduceMotion={reduceMotion}
            economyMode={economyMode}
            autoFallbackReason={realtimeFallbackReason}
            onClearFallbackNotice={() => setRealtimeFallbackReason(null)}
            getServerNowMs={isSupabaseConfigured ? getServerNowMs : () => Date.now()}
            onReconnect={() => {
              if (isSupabaseConfigured && currentRoom) {
                void refreshRemoteRoom(currentRoom.roomId);
              }
            }}
            onSelectActivePlayer={(pid) =>
              setActivePlayerByRoom((prev) => ({ ...prev, [currentRoom.roomId]: pid }))
            }
            onBackToHub={() => {
              if (isSupabaseConfigured) {
                setRemotePendingJoin(false);
                if (navigator.onLine) setConnStatus('online');
                setRemoteRoomId(null);
                setRemoteRoomState(null);
              } else {
                setLocalRoomId(null);
              }
            }}
            onFinishRoleReveal={async () => {
              if (isSupabaseConfigured) {
                await finishRemoteRoleReveal(currentRoom.roomId);
                await refreshRemoteRoom(currentRoom.roomId);
              } else if (import.meta.env.DEV && localEngine) {
                updateLocalRoom(currentRoom.roomId, (r) => localEngine.finishRoleReveal(r));
              }
            }}
            onMoveToSector={async (pid, sec) => {
              if (isSupabaseConfigured) {
                const now = Date.now();
                if (now - lastMoveAtRef.current < MOVE_DEBOUNCE_MS) {
                  return { ok: false, error: 'Aguarde um instante antes de mover novamente.' };
                }
                lastMoveAtRef.current = now;
                const res = await moveRemoteSector(currentRoom.roomId, pid, sec);
                if (res.ok) {
                  setRemoteRoomState((prev) =>
                    prev
                      ? {
                          ...prev,
                          players: prev.players.map((p) =>
                            p.id === pid ? { ...p, sectorId: sec } : p,
                          ),
                        }
                      : prev,
                  );
                }
                return res;
              }
              if (!import.meta.env.DEV || !localEngine) return { ok: false, error: 'Motor indisponível.' };
              const res = localEngine.movePlayerToSector(currentRoom, pid, sec);
              if (res.ok && res.state) updateLocalRoom(currentRoom.roomId, () => res.state!);
              return { ok: res.ok, error: res.error };
            }}
            onValidateTaskStep={async (_pid, taskId, step, payload) => {
              if (isSupabaseConfigured) {
                const res = await validateRemoteTaskStep(
                  currentRoom.roomId,
                  taskId,
                  step,
                  payload,
                );
                if (res.completed) {
                  await refreshRemoteRoom(currentRoom.roomId);
                }
                return res;
              }
              if (!import.meta.env.DEV || !localKeys || !localEngine) {
                return { ok: false, message: 'Validador local indisponível.' };
              }
              // Espelho DEV da pausa anti-chute do servidor (0007)
              const mySecret = currentRoom.secrets[_pid];
              const nowMs = Date.now();
              if (isAnswerLocked(mySecret, nowMs)) {
                return {
                  ok: false,
                  locked: true,
                  lockedUntil: mySecret?.answerLockedUntil ?? nowMs,
                  message: 'Respire e releia a dica: o painel libera em instantes.',
                };
              }
              const localRes = localKeys.validateLocalTaskStep(taskId, step, payload);
              if (!localRes.ok && localRes.errorCategory) {
                const lockSeconds = wrongAnswerLockSeconds(mySecret?.wrongStreak ?? 0);
                const locked = localEngine.applyQuickChallengeResultLocal(currentRoom, _pid, 'task', false, nowMs);
                if (locked.ok && locked.state) updateLocalRoom(currentRoom.roomId, () => locked.state!);
                return { ...localRes, lockSeconds, lockedUntil: nowMs + lockSeconds * 1000 };
              }
              return localRes;
            }}
            onValidateSabotageStep={async (sabotageId, mode, step, payload) => {
              if (isSupabaseConfigured) {
                if (mode === 'trigger') {
                  if (step === 'panel_setup' || step === 'triage_submit') {
                    // O disparo real envia o payload completo na RPC trigger_sabotage
                    return { ok: true, completed: true, message: 'Sabotagem pronta!' };
                  }
                }
                const res = await resolveRemoteSabotageStep(
                  currentRoom.roomId,
                  step,
                  payload,
                );
                if (res.completed) await refreshRemoteRoom(currentRoom.roomId);
                return res;
              }
              if (!import.meta.env.DEV || !localKeys) {
                return { ok: false, message: 'Validador local indisponível.' };
              }
              return localKeys.validateLocalSabotageStep(sabotageId, mode, step, payload);
            }}
            onTaskAttemptError={(pid, taskId, errorCategory, shortCircuit) => {
              if (import.meta.env.DEV && !isSupabaseConfigured && localEngine) {
                updateLocalRoom(currentRoom.roomId, (r) =>
                  localEngine.recordTaskAttempt(r, {
                    playerId: pid,
                    taskId,
                    isCorrect: false,
                    errorCategory,
                    shortCircuitDetected: shortCircuit,
                  }),
                );
              }
            }}
            onCompleteTask={async (pid, taskId) => {
              if (isSupabaseConfigured) {
                await refreshRemoteRoom(currentRoom.roomId);
                return { ok: true };
              }
              if (!import.meta.env.DEV || !localEngine) return { ok: false, error: 'Motor indisponível.' };
              const res = localEngine.completeTask(currentRoom, pid, taskId);
              if (res.ok && res.state) updateLocalRoom(currentRoom.roomId, () => res.state!);
              return { ok: res.ok, error: res.error };
            }}
            onEliminate={async (impId, targetId) => {
              if (isSupabaseConfigured) {
                const res = await attemptRemoteElimination(currentRoom.roomId, targetId);
                if (res.ok) await refreshRemoteRoom(currentRoom.roomId);
                return res;
              }
              if (!import.meta.env.DEV || !localEngine) return { ok: false, error: 'Motor indisponível.' };
              const res = localEngine.attemptElimination(currentRoom, impId, targetId);
              if (res.ok && res.state) updateLocalRoom(currentRoom.roomId, () => res.state!);
              return { ok: res.ok, error: res.error };
            }}
            onTriggerSabotage={async (impId, sabId: SabotageId, payload) => {
              if (isSupabaseConfigured) {
                // 0007: sabotagem é liberada por desafio rápido; o payload não carrega mais grade
                const res = await triggerRemoteSabotage(currentRoom.roomId, sabId, payload);
                if (res.ok) await refreshRemoteRoom(currentRoom.roomId);
                return res;
              }
              if (!import.meta.env.DEV || !localEngine) return { ok: false, error: 'Motor indisponível.' };
              const res = localEngine.triggerSabotage(currentRoom, impId, sabId);
              if (res.ok && res.state) updateLocalRoom(currentRoom.roomId, () => res.state!);
              return { ok: res.ok, error: res.error };
            }}
            onResolveSabotage={async (pid, panel, payload) => {
              if (isSupabaseConfigured) {
                const res = await resolveRemoteSabotageStep(currentRoom.roomId, `reflex_${panel}`, payload);
                if (res.ok) await refreshRemoteRoom(currentRoom.roomId);
                return res.ok
                  ? { ok: true, message: res.message, completed: res.completed }
                  : { ok: false, error: res.message ?? 'Reparo não aceito.' };
              }
              if (!import.meta.env.DEV || !localEngine) return { ok: false, error: 'Motor indisponível.' };
              const res = localEngine.resolveSabotage(currentRoom, pid, panel, payload);
              if (res.ok && res.state) updateLocalRoom(currentRoom.roomId, () => res.state!);
              return { ok: res.ok, error: res.error, message: res.message, completed: res.completed };
            }}
            onStartMeeting={async (callerId, reason, bodyId) => {
              if (isSupabaseConfigured) {
                const res = await callRemoteMeeting(currentRoom.roomId, reason, bodyId);
                if (res.ok) await refreshRemoteRoom(currentRoom.roomId);
                return res;
              }
              if (!import.meta.env.DEV || !localEngine) return { ok: false, error: 'Motor indisponível.' };
              const res = localEngine.startMeeting(currentRoom, callerId, reason, bodyId);
              if (res.ok && res.state) updateLocalRoom(currentRoom.roomId, () => res.state!);
              return { ok: res.ok, error: res.error };
            }}
            onAdvanceToVoting={async () => {
              if (isSupabaseConfigured) {
                await advanceRemoteMeetingToVoting(currentRoom.roomId);
                await refreshRemoteRoom(currentRoom.roomId);
              } else if (import.meta.env.DEV && localEngine) {
                updateLocalRoom(currentRoom.roomId, (r) =>
                  localEngine.advanceMeetingToVoting(r),
                );
              }
            }}
            onSendChat={async (pid, text, channel = 'meeting_alive') => {
              if (isSupabaseConfigured) {
                const res = await sendRemoteMeetingChat(currentRoom.roomId, text, channel);
                if (res.ok) await refreshRemoteRoom(currentRoom.roomId);
                return res;
              }
              if (!import.meta.env.DEV || !localEngine) return { ok: false, error: 'Motor indisponível.' };
              const res = localEngine.sendMeetingChat(currentRoom, pid, text);
              if (res.ok && res.state) updateLocalRoom(currentRoom.roomId, () => res.state!);
              return { ok: res.ok, error: res.error };
            }}
            onCastVote={async (voterId, target) => {
              if (isSupabaseConfigured) {
                await castRemoteVote(currentRoom.roomId, voterId, target);
                await refreshRemoteRoom(currentRoom.roomId);
              } else if (import.meta.env.DEV && localEngine) {
                const res = localEngine.castVote(currentRoom, voterId, target);
                if (res.ok && res.state) updateLocalRoom(currentRoom.roomId, () => res.state!);
              }
            }}
            onFinalizeVoting={async () => {
              if (isSupabaseConfigured) {
                await finalizeRemoteVoting(currentRoom.roomId);
                await refreshRemoteRoom(currentRoom.roomId);
              } else if (import.meta.env.DEV && localEngine) {
                const res = localEngine.finalizeVoting(currentRoom);
                if (res.ok && res.state) updateLocalRoom(currentRoom.roomId, () => res.state!);
              }
            }}
            onResumeAfterEjection={async () => {
              if (isSupabaseConfigured) {
                await resumeRemoteAfterEjection(currentRoom.roomId);
                await refreshRemoteRoom(currentRoom.roomId);
              } else if (import.meta.env.DEV && localEngine) {
                updateLocalRoom(currentRoom.roomId, (r) =>
                  localEngine.resumeAfterEjection(r),
                );
              }
            }}
            onResetToLobby={async () => {
              if (isSupabaseConfigured) {
                await resetRemoteRoomToLobby(currentRoom.roomId);
                await refreshRemoteRoom(currentRoom.roomId);
              } else if (import.meta.env.DEV && localEngine) {
                updateLocalRoom(currentRoom.roomId, (r) =>
                  localEngine.resetRoomToLobby(r),
                );
              }
            }}
            onRequestQuickChallenge={async (pid, purpose, taskId) => {
              if (isSupabaseConfigured) {
                return requestQuickChallenge(currentRoom.roomId, purpose, taskId);
              }
              if (!import.meta.env.DEV || !localQuick) return { ok: false, error: 'Motor indisponível.' };
              const me = currentRoom.players.find((p) => p.id === pid);
              const sec = currentRoom.secrets[pid];
              const nowMs = Date.now();
              if (currentRoom.phase !== 'playing' || !me || !sec) return { ok: false, error: 'Desafios só durante a exploração.' };
              if (isAnswerLocked(sec, nowMs)) {
                return { ok: false, error: 'Releia a dica: o próximo desafio libera em instantes.', locked: true, lockedUntil: sec.answerLockedUntil ?? nowMs };
              }
              let families: string[] | undefined;
              if (purpose === 'task') {
                const task = taskId ? TASKS_CATALOG[taskId] : undefined;
                if (!task?.quickStation) return { ok: false, error: 'Esta estação não usa desafio rápido.' };
                if (me.sectorId !== task.sectorId) return { ok: false, error: 'Você precisa estar no setor da tarefa.' };
                families = task.quickStation.families;
              } else if (sec.role !== 'impostor' || me.status !== 'alive') {
                return { ok: false, error: 'Ação indisponível.' };
              } else if (purpose === 'kill_recharge' && (sec.killCharges ?? 1) >= 1) {
                return { ok: false, error: 'Sua eliminação já está carregada.' };
              } else if (purpose === 'sabotage_unlock' && sec.sabotageUnlocked) {
                return { ok: false, error: 'Sabotagem já liberada.' };
              }
              const seen = localSeenRef.current.get(pid) ?? new Set<string>();
              const drawn = localQuick.drawDevQuickChallenge({
                purpose,
                missionModule: currentRoom.config.missionModule,
                families,
                taskId,
                excludeIds: seen,
              });
              if (!drawn) return { ok: false, error: 'Banco de desafios DEV vazio para esta estação.' };
              seen.add(drawn.question.id);
              localSeenRef.current.set(pid, seen);
              localChallengesRef.current.set(drawn.challenge.challengeId, { question: drawn.question, purpose, taskId });
              return { ok: true, challenge: drawn.challenge };
            }}
            onAnswerQuickChallenge={async (pid, challengeId, ans, ctx) => {
              if (isSupabaseConfigured) {
                const res = await answerQuickChallenge(challengeId, ans);
                if (res.ok && res.correct) await refreshRemoteRoom(currentRoom.roomId);
                return res;
              }
              if (!import.meta.env.DEV || !localEngine || !localQuick) return { ok: false, error: 'Motor indisponível.' };
              const issued = localChallengesRef.current.get(challengeId);
              if (!issued) return { ok: false, expired: true, error: 'Desafio expirou. Peça um novo.' };
              localChallengesRef.current.delete(challengeId);
              const q = issued.question;
              const correct = localQuick.checkQuickAnswer(q.format, q.answer, ans);
              const prevStreak = currentRoom.secrets[pid]?.wrongStreak ?? 0;
              const applied = localEngine.applyQuickChallengeResultLocal(currentRoom, pid, ctx.purpose, correct);
              if (!applied.ok || !applied.state) return { ok: false, error: applied.error };
              let next = applied.state;
              let completed = false;
              if (correct && ctx.purpose === 'task' && ctx.taskId) {
                // completeTask já registra a tentativa certa (1 log por resposta, como no servidor)
                const done = localEngine.completeTask(next, pid, ctx.taskId);
                if (done.ok && done.state) {
                  next = done.state;
                  completed = true;
                }
              }
              if (ctx.taskId && !completed) {
                next = localEngine.recordTaskAttempt(next, {
                  playerId: pid,
                  taskId: ctx.taskId,
                  isCorrect: correct,
                  errorCategory: correct ? undefined : 'conceito',
                });
              }
              updateLocalRoom(currentRoom.roomId, () => next);
              const nextSecret = next.secrets[pid];
              return {
                ok: true,
                correct,
                purpose: ctx.purpose,
                completed,
                message: !correct
                  ? 'Quase! Leia a dica e tente um novo desafio.'
                  : ctx.purpose === 'kill_recharge'
                    ? 'Carga de eliminação recarregada!'
                    : ctx.purpose === 'sabotage_unlock'
                      ? 'Sabotagem liberada!'
                      : 'Estação concluída! Seu crédito entrou na barra da tripulação.',
                hint: correct ? undefined : q.hint,
                lockSeconds: correct ? undefined : wrongAnswerLockSeconds(prevStreak),
                killCharges: nextSecret?.role === 'impostor' ? nextSecret.killCharges : undefined,
                sabotageUnlocked: nextSecret?.role === 'impostor' ? nextSecret.sabotageUnlocked : undefined,
              };
            }}
          />
        )}
      </main>

      {showTeacherModal && (
        <TeacherAuthModal
          status={teacherStatus}
          onStatusChange={(next) => {
            setTeacherStatus(next);
            void refreshTeacherHub();
          }}
          onClose={() => setShowTeacherModal(false)}
        />
      )}
    </div>
  );
}

export default App;
