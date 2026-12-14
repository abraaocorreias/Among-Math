import { areSectorsAdjacent } from '../data/skeldMap';
import { SUIT_COLORS } from '../data/suitColors';
import {
  MODULE_METADATA,
  SABOTAGES_CATALOG,
  TASKS_CATALOG,
} from '../data/tasksCatalog';
import {
  ErrorCategory,
  MatchEventLog,
  MatchRoomState,
  PlayerPublic,
  PlayerSecret,
  QuickChallengePurpose,
  RoomConfig,
  RoomSectorId,
  SabotageId,
  TaskAttemptLog,
} from '../types/game';
import {
  CHAT_RATE_LIMIT_MS,
  INITIAL_KILL_CHARGES,
  INITIAL_KILL_IMMUNITY_MS,
  RECHARGE_PROMPT_TEXT,
  applyQuickChallengeOutcome,
  isAnswerLocked,
  MAX_PLAYERS_HARD,
  MAX_ROOMS,
  MIN_PLAYERS_HARD,
  checkVictory,
  getAllowedImpostorCounts,
  getDefaultImpostorCount,
  tallyVotes,
} from './rules';
import { EmergencyPanelId, getEmergencyPanels, isValidReflexPayload } from '../game/emergency';

export interface EngineResult<T = MatchRoomState> {
  ok: boolean;
  error?: string;
  state?: T;
}

export interface LocalHubState {
  rooms: Record<string, MatchRoomState>;
  roomOrder: string[];
}

const DEMO_NAMES = [
  'Ana Clara',
  'Bruno',
  'Camila',
  'Diego',
  'Eduarda',
  'Felipe',
  'Gabriela',
  'Henrique',
  'Isabela',
  'João Pedro',
  'Larissa',
  'Mateus',
];

function uid(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 9)}_${Date.now().toString(36)}`;
}

function generateRoomCode(existingCodes: Set<string>): string {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (let attempt = 0; attempt < 40; attempt++) {
    let suffix = '';
    for (let i = 0; i < 4; i++) {
      suffix += letters[Math.floor(Math.random() * letters.length)];
    }
    const code = `SKD-${suffix}`;
    if (!existingCodes.has(code)) return code;
  }
  return `SKD-${Date.now().toString(36).toUpperCase().slice(-4)}`;
}

function appendEvent(
  room: MatchRoomState,
  text: string,
  tone: MatchEventLog['tone'],
  now: number,
): MatchEventLog[] {
  const entry: MatchEventLog = {
    id: uid('evt'),
    timestamp: now,
    text,
    tone,
  };
  return [entry, ...room.events].slice(0, 30);
}

export function createInitialHubState(): LocalHubState {
  const hub: LocalHubState = { rooms: {}, roomOrder: [] };
  const created = createRoom(hub, 'Equipe Alfa (Sala 1)');
  if (created.ok && created.hub) {
    return created.hub;
  }
  return hub;
}

export function createRoom(
  hub: LocalHubState,
  label?: string,
): { ok: boolean; error?: string; hub?: LocalHubState; roomId?: string } {
  if (hub.roomOrder.length >= MAX_ROOMS) {
    return {
      ok: false,
      error: `Limite máximo de ${MAX_ROOMS} equipes simultâneas atingido.`,
    };
  }
  const existingCodes = new Set(
    Object.values(hub.rooms).map((r) => r.code.toUpperCase()),
  );
  const code = generateRoomCode(existingCodes);
  const roomId = uid('room');
  const teamIndex = hub.roomOrder.length + 1;
  const defaultConfig: RoomConfig = {
    missionModule: 'completa',
    impostorCount: 1,
    killCooldownSeconds: 35,
    sabotageCooldownSeconds: 60,
    discussionSeconds: 45,
    votingSeconds: 30,
    chatEnabledInMeetings: true,
    revealRoleOnEject: true,
    sabotageCanWin: true,
  };

  const room: MatchRoomState = {
    roomId,
    code,
    label: label?.trim() || `Equipe ${teamIndex}`,
    phase: 'lobby',
    config: defaultConfig,
    players: [],
    secrets: {},
    assignedTaskIds: [...MODULE_METADATA.completa.taskIds],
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
    events: [
      {
        id: uid('evt'),
        timestamp: Date.now(),
        text: `Sala ${code} criada e pronta no Lobby.`,
        tone: 'info',
      },
    ],
  };

  return {
    ok: true,
    roomId,
    hub: {
      rooms: { ...hub.rooms, [roomId]: room },
      roomOrder: [...hub.roomOrder, roomId],
    },
  };
}

export function deleteRoom(hub: LocalHubState, roomId: string): LocalHubState {
  const nextRooms = { ...hub.rooms };
  delete nextRooms[roomId];
  return {
    rooms: nextRooms,
    roomOrder: hub.roomOrder.filter((id) => id !== roomId),
  };
}

export function findRoomByCode(
  hub: LocalHubState,
  rawCode: string,
): MatchRoomState | null {
  const normalized = rawCode.trim().toUpperCase();
  return (
    Object.values(hub.rooms).find((r) => r.code.toUpperCase() === normalized) ??
    null
  );
}

export function joinRoom(
  room: MatchRoomState,
  name: string,
  preferredColorId?: string,
): { ok: boolean; error?: string; state?: MatchRoomState; playerId?: string } {
  const cleanName = name.trim();
  if (cleanName.length < 2) {
    return { ok: false, error: 'Informe um nome com pelo menos 2 letras.' };
  }
  if (room.phase !== 'lobby') {
    return {
      ok: false,
      error: 'Esta sala já está em partida. Aguarde a próxima rodada.',
    };
  }
  if (room.players.length >= MAX_PLAYERS_HARD) {
    return {
      ok: false,
      error: `Sala lotada (${MAX_PLAYERS_HARD}/${MAX_PLAYERS_HARD} jogadores).`,
    };
  }
  if (
    room.players.some(
      (p) => p.name.toLowerCase() === cleanName.toLowerCase(),
    )
  ) {
    return {
      ok: false,
      error: 'Já existe um jogador com esse nome nesta sala.',
    };
  }

  const usedColors = new Set(room.players.map((p) => p.suitColorId));
  const chosenColor =
    preferredColorId && !usedColors.has(preferredColorId)
      ? preferredColorId
      : (SUIT_COLORS.find((c) => !usedColors.has(c.id))?.id ??
        SUIT_COLORS[room.players.length % SUIT_COLORS.length].id);

  const playerId = uid('plr');
  const newPlayer: PlayerPublic = {
    id: playerId,
    name: cleanName.slice(0, 22),
    suitColorId: chosenColor,
    sectorId: 'cafeteria',
    status: 'alive',
    hasReportedBody: false,
    emergencyCallsUsed: 0,
    completedTaskIds: [],
    fakeTaskIds: [],
  };

  const nextPlayers = [...room.players, newPlayer];
  const recommendedImpostors = getDefaultImpostorCount(nextPlayers.length);

  return {
    ok: true,
    playerId,
    state: {
      ...room,
      players: nextPlayers,
      config: {
        ...room.config,
        impostorCount: recommendedImpostors,
      },
      events: appendEvent(
        room,
        `${newPlayer.name} entrou na equipe.`,
        'info',
        Date.now(),
      ),
    },
  };
}

export function populateDemoPlayers(
  room: MatchRoomState,
  targetCount = 8,
): EngineResult {
  if (room.phase !== 'lobby') {
    return { ok: false, error: 'Só é possível preencher jogadores no Lobby.' };
  }
  let current = room;
  const clampedTarget = Math.min(MAX_PLAYERS_HARD, Math.max(MIN_PLAYERS_HARD, targetCount));
  for (const demoName of DEMO_NAMES) {
    if (current.players.length >= clampedTarget) break;
    const res = joinRoom(current, demoName);
    if (res.ok && res.state) {
      current = res.state;
    }
  }
  return { ok: true, state: current };
}

export function updateRoomConfig(
  room: MatchRoomState,
  patch: Partial<RoomConfig>,
): EngineResult {
  if (room.phase !== 'lobby') {
    return {
      ok: false,
      error: 'Configurações só podem ser alteradas antes de iniciar a partida.',
    };
  }
  const nextConfig: RoomConfig = { ...room.config, ...patch };
  const allowedImpostors = getAllowedImpostorCounts(room.players.length);
  if (!allowedImpostors.includes(nextConfig.impostorCount)) {
    nextConfig.impostorCount = getDefaultImpostorCount(room.players.length);
  }
  const moduleMeta = MODULE_METADATA[nextConfig.missionModule];

  return {
    ok: true,
    state: {
      ...room,
      config: nextConfig,
      assignedTaskIds: [...moduleMeta.taskIds],
      totalTaskBlocks: moduleMeta.totalBlocks,
    },
  };
}

function shuffleArray<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export function startMatch(
  room: MatchRoomState,
  now = Date.now(),
): EngineResult {
  if (room.phase !== 'lobby') {
    return { ok: false, error: 'A partida já foi iniciada.' };
  }
  if (room.players.length < MIN_PLAYERS_HARD) {
    return {
      ok: false,
      error: `Mínimo de ${MIN_PLAYERS_HARD} jogadores exigido para iniciar (atual: ${room.players.length}).`,
    };
  }

  const allowedImpostors = getAllowedImpostorCounts(room.players.length);
  const impostorCount = allowedImpostors.includes(room.config.impostorCount)
    ? room.config.impostorCount
    : getDefaultImpostorCount(room.players.length);

  const shuffledIds = shuffleArray(room.players.map((p) => p.id));
  const impostorSet = new Set(shuffledIds.slice(0, impostorCount));

  const secrets: Record<string, PlayerSecret> = {};
  const resetPlayers: PlayerPublic[] = room.players.map((p) => {
    const isImp = impostorSet.has(p.id);
    secrets[p.id] = {
      role: isImp ? 'impostor' : 'crewmate',
      lastKillAt: null,
      lastSabotageAt: null,
      lastChatAt: null,
      killCharges: INITIAL_KILL_CHARGES,
      sabotageUnlocked: false,
      answerLockedUntil: null,
      wrongStreak: 0,
    };
    return {
      ...p,
      sectorId: 'cafeteria',
      status: 'alive',
      hasReportedBody: false,
      emergencyCallsUsed: 0,
      completedTaskIds: [],
      fakeTaskIds: [],
    };
  });

  const moduleMeta = MODULE_METADATA[room.config.missionModule];
  return {
    ok: true,
    state: {
      ...room,
      phase: 'role_reveal',
      config: { ...room.config, impostorCount },
      players: resetPlayers,
      secrets,
      assignedTaskIds: [...moduleMeta.taskIds],
      completedTaskBlocks: 0,
      totalTaskBlocks: moduleMeta.totalBlocks,
      creditedPlayerTasks: [],
      bodies: [],
      activeSabotage: null,
      meeting: null,
      winner: null,
      victoryReason: null,
      startedAt: now,
      immunityEndsAt: now + INITIAL_KILL_IMMUNITY_MS,
      attemptLogs: [],
      events: appendEvent(
        room,
        `Partida iniciada (${moduleMeta.label}) com ${resetPlayers.length} jogadores.`,
        'info',
        now,
      ),
    },
  };
}

export function finishRoleReveal(room: MatchRoomState): MatchRoomState {
  if (room.phase !== 'role_reveal') return room;
  return {
    ...room,
    phase: 'playing',
  };
}

export function movePlayerToSector(
  room: MatchRoomState,
  playerId: string,
  targetSector: RoomSectorId,
): EngineResult {
  if (room.phase !== 'playing') {
    return { ok: false, error: 'Movimentação disponível apenas durante a exploração.' };
  }
  const player = room.players.find((p) => p.id === playerId);
  if (!player) return { ok: false, error: 'Jogador não encontrado.' };
  if (player.status === 'ejected') {
    return { ok: false, error: 'Jogador ejetado.' };
  }
  if (!areSectorsAdjacent(player.sectorId, targetSector)) {
    return {
      ok: false,
      error: 'Mova-se apenas para setores conectados por corredor.',
    };
  }
  if (player.sectorId === targetSector) return { ok: true, state: room };

  return {
    ok: true,
    state: {
      ...room,
      players: room.players.map((p) =>
        p.id === playerId ? { ...p, sectorId: targetSector } : p,
      ),
    },
  };
}

export function recordTaskAttempt(
  room: MatchRoomState,
  params: {
    playerId: string;
    taskId: string;
    isCorrect: boolean;
    errorCategory?: ErrorCategory;
    shortCircuitDetected?: boolean;
  },
  now = Date.now(),
): MatchRoomState {
  const player = room.players.find((p) => p.id === params.playerId);
  const task = TASKS_CATALOG[params.taskId];
  const secret = room.secrets[params.playerId];
  if (!player || !task || !secret) return room;

  const log: TaskAttemptLog = {
    id: uid('att'),
    playerId: player.id,
    playerName: player.name,
    taskId: task.id,
    taskTitle: task.title,
    mathTopic: task.mathTopic,
    isCorrect: params.isCorrect,
    errorCategory: params.errorCategory,
    shortCircuitDetected: params.shortCircuitDetected,
    timestamp: now,
    asImpostorDisguise: secret.role === 'impostor',
  };

  return {
    ...room,
    attemptLogs: [log, ...room.attemptLogs],
  };
}

export function completeTask(
  room: MatchRoomState,
  playerId: string,
  taskId: string,
  now = Date.now(),
): EngineResult {
  if (room.phase !== 'playing') {
    return { ok: false, error: 'Tarefas só podem ser entregues durante a exploração.' };
  }
  const player = room.players.find((p) => p.id === playerId);
  const secret = room.secrets[playerId];
  const task = TASKS_CATALOG[taskId];
  if (!player || !secret || !task) {
    return { ok: false, error: 'Jogador ou tarefa inválida.' };
  }
  if (!room.assignedTaskIds.includes(taskId)) {
    return { ok: false, error: 'Esta tarefa não faz parte da missão atual.' };
  }
  if (player.sectorId !== task.sectorId) {
    return { ok: false, error: 'Você precisa estar no setor da tarefa para concluí-la.' };
  }

  let nextState = recordTaskAttempt(
    room,
    { playerId, taskId, isCorrect: true },
    now,
  );

  // Se for Impostor em modo disfarce: marca visualmente como "disfarce concluído",
  // mas NUNCA incrementa a Barra de Tasks real da tripulação.
  if (secret.role === 'impostor') {
    nextState = {
      ...nextState,
      players: nextState.players.map((p) =>
        p.id === playerId && !p.fakeTaskIds.includes(taskId)
          ? { ...p, fakeTaskIds: [...p.fakeTaskIds, taskId] }
          : p,
      ),
    };
    return { ok: true, state: nextState };
  }

  const alreadyCompletedByPlayer = player.completedTaskIds.includes(taskId);
  const nextPlayers = nextState.players.map((p) =>
    p.id === playerId && !alreadyCompletedByPlayer
      ? { ...p, completedTaskIds: [...p.completedTaskIds, taskId] }
      : p,
  );

  // Calcula blocos preenchidos proporcionalmente ao total de tarefas dos tripulantes
  const crewmateIds = nextPlayers
    .filter((p) => nextState.secrets[p.id]?.role === 'crewmate')
    .map((p) => p.id);

  const key = `${playerId}:${taskId}`;
  const credited = nextState.creditedPlayerTasks.includes(key)
    ? nextState.creditedPlayerTasks
    : [...nextState.creditedPlayerTasks, key];

  const totalCrewTasksPossible = Math.max(
    1,
    crewmateIds.length * nextState.assignedTaskIds.length,
  );
  const ratio = credited.length / totalCrewTasksPossible;
  const nextCompletedBlocks = Math.min(
    nextState.totalTaskBlocks,
    Math.floor(ratio * nextState.totalTaskBlocks + 1e-6),
  );

  const blockAdvanced = nextCompletedBlocks > nextState.completedTaskBlocks;
  let events = nextState.events;
  if (blockAdvanced) {
    events = appendEvent(
      nextState,
      `Barra de Tasks avançou (${nextCompletedBlocks}/${nextState.totalTaskBlocks} blocos verdes)!`,
      'success',
      now,
    );
  }

  const victory = checkVictory(
    nextPlayers,
    nextState.secrets,
    nextCompletedBlocks,
    nextState.totalTaskBlocks,
    false,
  );

  return {
    ok: true,
    state: {
      ...nextState,
      players: nextPlayers,
      creditedPlayerTasks: credited,
      completedTaskBlocks: nextCompletedBlocks,
      events,
      phase: victory ? 'ended' : nextState.phase,
      winner: victory ? victory.winner : nextState.winner,
      victoryReason: victory ? victory.reason : nextState.victoryReason,
    },
  };
}

export function attemptElimination(
  room: MatchRoomState,
  impostorId: string,
  targetId: string,
  now = Date.now(),
): EngineResult {
  if (room.phase !== 'playing') {
    return { ok: false, error: 'Eliminações só ocorrem durante a exploração.' };
  }
  const imp = room.players.find((p) => p.id === impostorId);
  const impSecret = room.secrets[impostorId];
  const target = room.players.find((p) => p.id === targetId);
  const targetSecret = room.secrets[targetId];

  if (!imp || !impSecret || impSecret.role !== 'impostor' || imp.status !== 'alive') {
    return { ok: false, error: 'Apenas um Impostor vivo pode eliminar.' };
  }
  if (!target || !targetSecret || target.status !== 'alive') {
    return { ok: false, error: 'Alvo inválido ou já eliminado.' };
  }
  if (targetSecret.role === 'impostor') {
    return { ok: false, error: 'Não é possível eliminar outro Impostor.' };
  }
  if (imp.sectorId !== target.sectorId) {
    return { ok: false, error: 'Você precisa estar no mesmo setor que o alvo.' };
  }
  if (room.immunityEndsAt && now < room.immunityEndsAt) {
    const secs = Math.ceil((room.immunityEndsAt - now) / 1000);
    return {
      ok: false,
      error: `Imunidade inicial ativa! Aguarde ${secs}s antes da primeira eliminação.`,
    };
  }
  if (impSecret.lastKillAt !== null) {
    const elapsed = (now - impSecret.lastKillAt) / 1000;
    if (elapsed < room.config.killCooldownSeconds) {
      const wait = Math.ceil(room.config.killCooldownSeconds - elapsed);
      return {
        ok: false,
        error: `Recarga de eliminação: aguarde ${wait}s.`,
      };
    }
  }
  // 1ª eliminação liberada; da 2ª em diante exige 1 desafio rápido acertado (espelho da 0007)
  if ((impSecret.killCharges ?? INITIAL_KILL_CHARGES) < 1) {
    return { ok: false, error: `${RECHARGE_PROMPT_TEXT}.` };
  }

  const nextPlayers = room.players.map((p) =>
    p.id === targetId ? { ...p, status: 'ghost' as const } : p,
  );
  const nextSecrets: Record<string, PlayerSecret> = {
    ...room.secrets,
    [impostorId]: {
      ...impSecret,
      lastKillAt: now,
      killCharges: Math.max(0, (impSecret.killCharges ?? INITIAL_KILL_CHARGES) - 1),
    },
  };
  const body = {
    id: uid('body'),
    victimId: target.id,
    victimName: target.name,
    victimSuitColorId: target.suitColorId,
    sectorId: target.sectorId,
    createdAt: now,
  };

  const victory = checkVictory(
    nextPlayers,
    nextSecrets,
    room.completedTaskBlocks,
    room.totalTaskBlocks,
    false,
  );

  return {
    ok: true,
    state: {
      ...room,
      players: nextPlayers,
      secrets: nextSecrets,
      bodies: [...room.bodies, body],
      events: appendEvent(
        room,
        `Um alerta foi disparado perto de um setor...`,
        'warning',
        now,
      ),
      phase: victory ? 'ended' : room.phase,
      winner: victory ? victory.winner : room.winner,
      victoryReason: victory ? victory.reason : room.victoryReason,
    },
  };
}

/**
 * Aplica no motor DEV o resultado de um desafio rápido já corrigido (espelho de answer_quick_challenge).
 * Regras de elegibilidade idênticas ao servidor: Impostor vivo, em exploração, fora da pausa.
 */
export function applyQuickChallengeResultLocal(
  room: MatchRoomState,
  playerId: string,
  purpose: QuickChallengePurpose,
  correct: boolean,
  now = Date.now(),
): EngineResult {
  if (room.phase !== 'playing') {
    return { ok: false, error: 'Desafios só durante a exploração.' };
  }
  const player = room.players.find((p) => p.id === playerId);
  const secret = room.secrets[playerId];
  if (!player || !secret || player.status !== 'alive') {
    return { ok: false, error: 'Ação indisponível.' };
  }
  if (purpose !== 'task' && secret.role !== 'impostor') {
    return { ok: false, error: 'Ação indisponível.' };
  }
  if (isAnswerLocked(secret, now)) {
    return { ok: false, error: 'Aguarde a pausa terminar para responder.' };
  }
  return {
    ok: true,
    state: {
      ...room,
      secrets: {
        ...room.secrets,
        [playerId]: applyQuickChallengeOutcome(secret, purpose, correct, now),
      },
    },
  };
}

export function triggerSabotage(
  room: MatchRoomState,
  impostorId: string,
  sabotageId: SabotageId,
  now = Date.now(),
): EngineResult {
  if (room.phase !== 'playing') {
    return { ok: false, error: 'Sabotagens só podem ser acionadas em exploração.' };
  }
  if (room.activeSabotage && !room.activeSabotage.resolved) {
    return { ok: false, error: 'Já existe uma sabotagem ativa na nave.' };
  }
  const imp = room.players.find((p) => p.id === impostorId);
  const impSecret = room.secrets[impostorId];
  if (!imp || !impSecret || impSecret.role !== 'impostor' || imp.status !== 'alive') {
    return { ok: false, error: 'Apenas um Impostor vivo pode sabotar.' };
  }
  if (impSecret.lastSabotageAt !== null) {
    const elapsed = (now - impSecret.lastSabotageAt) / 1000;
    if (elapsed < room.config.sabotageCooldownSeconds) {
      const wait = Math.ceil(room.config.sabotageCooldownSeconds - elapsed);
      return { ok: false, error: `Recarga de sabotagem: aguarde ${wait}s.` };
    }
  }
  // Sabotar exige 1 desafio rápido ACERTADO, consumido no uso (espelho da 0007)
  if (!impSecret.sabotageUnlocked) {
    return { ok: false, error: 'Acerte 1 desafio rápido para liberar a sabotagem.' };
  }

  const def = SABOTAGES_CATALOG[sabotageId];
  return {
    ok: true,
    state: {
      ...room,
      secrets: {
        ...room.secrets,
        [impostorId]: { ...impSecret, lastSabotageAt: now, sabotageUnlocked: false },
      },
      activeSabotage: {
        id: sabotageId,
        sectorId: def.sectorId,
        title: def.title,
        triggeredByPlayerId: impostorId,
        expiresAt: now + def.durationSeconds * 1000,
        resolved: false,
        repairs: { a: false, b: false },
      },
      events: appendEvent(
        room,
        `ALERTA DE SABOTAGEM: ${def.title}! Tripulantes devem reparar em ${def.durationSeconds}s.`,
        'danger',
        now,
      ),
    },
  };
}

export function resolveSabotage(
  room: MatchRoomState,
  playerId: string,
  panel: EmergencyPanelId,
  payload: Record<string, unknown>,
  now = Date.now(),
): EngineResult & { completed?: boolean; message?: string } {
  const sab = room.activeSabotage;
  if (!sab || sab.resolved) {
    return { ok: false, error: 'Nenhuma sabotagem ativa para desarmar.' };
  }
  const player = room.players.find((p) => p.id === playerId);
  if (!player || player.status !== 'alive') {
    return { ok: false, error: 'Apenas jogadores vivos podem reparar a emergência.' };
  }
  const target = getEmergencyPanels(sab).find((p) => p.panel === panel);
  if (!target || player.sectorId !== target.sectorId) {
    return { ok: false, error: 'Vá até o painel de emergência deste setor.' };
  }
  if (now >= sab.expiresAt) return { ok: false, error: 'Tempo esgotado!' };
  if (target.done) return { ok: true, completed: false, message: 'Este painel já foi reparado. Corra para o outro!' };
  if (!isValidReflexPayload(panel, payload)) {
    return { ok: false, error: 'Reparo incompleto — tente de novo, rápido!' };
  }
  const other: EmergencyPanelId = panel === 'a' ? 'b' : 'a';
  const alive = room.players.filter((p) => p.status === 'alive').length;
  if (sab.repairedBy?.[other] === playerId && alive >= 2) {
    return { ok: false, error: 'Você já consertou o outro painel — outro tripulante precisa fazer este!' };
  }
  const repairs = { a: Boolean(sab.repairs?.a), b: Boolean(sab.repairs?.b), [panel]: true };
  const completed = repairs.a && repairs.b;
  const message = completed
    ? 'Emergência contida! Os dois painéis foram reparados.'
    : 'Painel reparado! Falta o outro painel — avise a equipe!';
  return {
    ok: true,
    completed,
    message,
    state: {
      ...room,
      activeSabotage: completed
        ? null
        : { ...sab, repairs, repairedBy: { ...sab.repairedBy, [panel]: playerId } },
      events: appendEvent(
        room,
        completed ? `${player.name} fechou o último painel: emergência contida!` : `${player.name} reparou um painel de emergência!`,
        'success',
        now,
      ),
    },
  };
}

export function expireSabotageIfNeeded(
  room: MatchRoomState,
  now = Date.now(),
): MatchRoomState {
  if (
    room.phase !== 'playing' ||
    !room.activeSabotage ||
    room.activeSabotage.resolved ||
    !room.config.sabotageCanWin ||
    now < room.activeSabotage.expiresAt
  ) {
    return room;
  }

  const victory = checkVictory(
    room.players,
    room.secrets,
    room.completedTaskBlocks,
    room.totalTaskBlocks,
    true,
  );
  if (!victory) return room;

  return {
    ...room,
    phase: 'ended',
    winner: victory.winner,
    victoryReason: victory.reason,
    events: appendEvent(room, victory.reason, 'danger', now),
  };
}

export function startMeeting(
  room: MatchRoomState,
  callerId: string,
  reason: 'body_report' | 'emergency_button',
  bodyId?: string,
  now = Date.now(),
): EngineResult {
  if (room.phase !== 'playing') {
    return { ok: false, error: 'Reunião só pode ser convocada durante a partida.' };
  }
  const caller = room.players.find((p) => p.id === callerId);
  if (!caller || caller.status !== 'alive') {
    return { ok: false, error: 'Fantasmas não podem convocar reuniões.' };
  }

  let victimName: string | undefined;
  if (reason === 'emergency_button') {
    if (caller.sectorId !== 'cafeteria') {
      return {
        ok: false,
        error: 'O botão de emergência fica na Cafeteria.',
      };
    }
    if (caller.emergencyCallsUsed >= 1) {
      return {
        ok: false,
        error: 'Você já utilizou sua Reunião de Emergência nesta partida.',
      };
    }
    if (room.activeSabotage && !room.activeSabotage.resolved) {
      return {
        ok: false,
        error: 'Não é possível apertar o botão durante uma sabotagem ativa. Desarme primeiro!',
      };
    }
  } else {
    const body = room.bodies.find((b) => b.id === bodyId);
    if (!body || body.sectorId !== caller.sectorId) {
      return {
        ok: false,
        error: 'Nenhum colega caído encontrado neste setor para reportar.',
      };
    }
    victimName = body.victimName;
  }

  const discussionMs = room.config.discussionSeconds * 1000;
  const votingMs = room.config.votingSeconds * 1000;

  return {
    ok: true,
    state: {
      ...room,
      phase: 'meeting_discussion',
      bodies: [],
      activeSabotage: null,
      players: room.players.map((p) =>
        p.id === callerId && reason === 'emergency_button'
          ? { ...p, emergencyCallsUsed: p.emergencyCallsUsed + 1, sectorId: 'cafeteria' }
          : p.status === 'alive'
            ? { ...p, sectorId: 'cafeteria' }
            : p,
      ),
      meeting: {
        reason,
        calledByPlayerId: caller.id,
        calledByName: caller.name,
        victimName,
        sectorId: caller.sectorId,
        startedAt: now,
        discussionEndsAt: now + discussionMs,
        votingEndsAt: now + discussionMs + votingMs,
        votes: {},
        chatMessages: [],
      },
      events: appendEvent(
        room,
        reason === 'body_report'
          ? `${caller.name} reportou ${victimName ?? 'um tripulante'}!`
          : `${caller.name} convocou Reunião de Emergência!`,
        'warning',
        now,
      ),
    },
  };
}

export function advanceMeetingToVoting(room: MatchRoomState): MatchRoomState {
  if (room.phase !== 'meeting_discussion' || !room.meeting) return room;
  return {
    ...room,
    phase: 'meeting_voting',
  };
}

export function sendMeetingChat(
  room: MatchRoomState,
  senderId: string,
  text: string,
  now = Date.now(),
): EngineResult {
  if (
    (room.phase !== 'meeting_discussion' && room.phase !== 'meeting_voting') ||
    !room.meeting
  ) {
    return { ok: false, error: 'O chat só é liberado durante reuniões.' };
  }
  if (!room.config.chatEnabledInMeetings) {
    return {
      ok: false,
      error: 'O professor ativou o Modo Discussão Oral (chat desativado).',
    };
  }
  const sender = room.players.find((p) => p.id === senderId);
  const secret = room.secrets[senderId];
  if (!sender || !secret || sender.status !== 'alive') {
    return { ok: false, error: 'Apenas jogadores vivos podem enviar mensagens na reunião.' };
  }
  const clean = text.trim();
  if (!clean) return { ok: false, error: 'Mensagem vazia.' };

  if (secret.lastChatAt !== null && now - secret.lastChatAt < CHAT_RATE_LIMIT_MS) {
    const wait = Math.ceil((CHAT_RATE_LIMIT_MS - (now - secret.lastChatAt)) / 1000);
    return { ok: false, error: `Aguarde ${wait}s antes de enviar outra mensagem.` };
  }

  return {
    ok: true,
    state: {
      ...room,
      secrets: {
        ...room.secrets,
        [senderId]: { ...secret, lastChatAt: now },
      },
      meeting: {
        ...room.meeting,
        chatMessages: [
          ...room.meeting.chatMessages,
          {
            id: uid('msg'),
            senderId: sender.id,
            senderName: sender.name,
            suitColorId: sender.suitColorId,
            text: clean.slice(0, 180),
            timestamp: now,
          },
        ],
      },
    },
  };
}

export function castVote(
  room: MatchRoomState,
  voterId: string,
  target: string | 'skip',
): EngineResult {
  if (room.phase !== 'meeting_voting' || !room.meeting) {
    return { ok: false, error: 'A votação ainda não está aberta.' };
  }
  const voter = room.players.find((p) => p.id === voterId);
  if (!voter || voter.status !== 'alive') {
    return { ok: false, error: 'Apenas jogadores vivos podem votar.' };
  }
  if (target !== 'skip') {
    const targetPlayer = room.players.find((p) => p.id === target);
    if (!targetPlayer || targetPlayer.status !== 'alive') {
      return { ok: false, error: 'Só é possível votar em jogadores vivos.' };
    }
  }

  return {
    ok: true,
    state: {
      ...room,
      meeting: {
        ...room.meeting,
        votes: {
          ...room.meeting.votes,
          [voterId]: target,
        },
      },
    },
  };
}

export function finalizeVoting(
  room: MatchRoomState,
  now = Date.now(),
): EngineResult {
  if (room.phase !== 'meeting_voting' || !room.meeting) {
    return { ok: false, error: 'Nenhuma votação ativa.' };
  }

  const aliveIds = room.players
    .filter((p) => p.status === 'alive')
    .map((p) => p.id);

  const result = tallyVotes(room.meeting.votes, aliveIds);

  let nextPlayers = room.players;
  let ejectionReason = 'Ninguém foi ejetado (empate).';
  let ejectedName: string | null = null;
  let revealedRole = null;

  if (result.isSkipMajority) {
    ejectionReason = 'A tripulação decidiu pular a votação. Ninguém foi ejetado.';
  } else if (result.ejectedPlayerId) {
    const ejected = room.players.find((p) => p.id === result.ejectedPlayerId);
    if (ejected) {
      ejectedName = ejected.name;
      revealedRole = room.config.revealRoleOnEject
        ? room.secrets[ejected.id]?.role ?? null
        : null;
      nextPlayers = room.players.map((p) =>
        p.id === ejected.id ? { ...p, status: 'ejected' as const } : p,
      );
      ejectionReason = revealedRole
        ? `${ejected.name} foi ejetado! Papel revelado: ${revealedRole === 'impostor' ? 'IMPOSTOR' : 'TRIPULANTE'}.`
        : `${ejected.name} foi ejetado! (Papéis ocultos até o fim.)`;
    }
  }

  return {
    ok: true,
    state: {
      ...room,
      phase: 'ejection',
      players: nextPlayers,
      meeting: {
        ...room.meeting,
        ejectionResult: {
          ejectedPlayerId: result.ejectedPlayerId,
          ejectedPlayerName: ejectedName,
          revealedRole,
          reasonText: ejectionReason,
        },
      },
      events: appendEvent(room, ejectionReason, 'info', now),
    },
  };
}

export function resumeAfterEjection(
  room: MatchRoomState,
  now = Date.now(),
): MatchRoomState {
  if (room.phase !== 'ejection') return room;

  const victory = checkVictory(
    room.players,
    room.secrets,
    room.completedTaskBlocks,
    room.totalTaskBlocks,
    false,
  );

  if (victory) {
    return {
      ...room,
      phase: 'ended',
      meeting: null,
      winner: victory.winner,
      victoryReason: victory.reason,
      events: appendEvent(room, victory.reason, 'info', now),
    };
  }

  return {
    ...room,
    phase: 'playing',
    meeting: null,
  };
}

export function resetRoomToLobby(room: MatchRoomState): MatchRoomState {
  const moduleMeta = MODULE_METADATA[room.config.missionModule];
  return {
    ...room,
    phase: 'lobby',
    isPaused: false,
    players: room.players.map((p) => ({
      ...p,
      sectorId: 'cafeteria',
      status: 'alive',
      hasReportedBody: false,
      isAbsent: false,
      emergencyCallsUsed: 0,
      completedTaskIds: [],
      fakeTaskIds: [],
    })),
    secrets: {},
    assignedTaskIds: [...moduleMeta.taskIds],
    completedTaskBlocks: 0,
    totalTaskBlocks: moduleMeta.totalBlocks,
    creditedPlayerTasks: [],
    bodies: [],
    activeSabotage: null,
    meeting: null,
    winner: null,
    victoryReason: null,
    startedAt: null,
    immunityEndsAt: null,
    events: appendEvent(
      room,
      'Sala reiniciada para o Lobby.',
      'info',
      Date.now(),
    ),
  };
}

function pickFreeSuitLocal(room: MatchRoomState, preferred: string): string {
  const used = new Set(room.players.map((p) => p.suitColorId));
  if (!used.has(preferred)) return preferred;
  return SUIT_COLORS.find((c) => !used.has(c.id))?.id ?? preferred;
}

export function moveStudentLocal(
  hub: LocalHubState,
  playerId: string,
  targetRoomId: string,
  confirmInMatch = false,
): { ok: boolean; error?: string; hub?: LocalHubState } {
  const srcRoom = Object.values(hub.rooms).find((r) =>
    r.players.some((p) => p.id === playerId),
  );
  const dstRoom = hub.rooms[targetRoomId];
  if (!srcRoom || !dstRoom) {
    return { ok: false, error: 'Sala de origem ou destino não encontrada.' };
  }
  if (srcRoom.roomId === dstRoom.roomId) return { ok: true, hub };
  if (dstRoom.players.length >= MAX_PLAYERS_HARD) {
    return { ok: false, error: 'Sala de destino está lotada (15/15).' };
  }

  const player = srcRoom.players.find((p) => p.id === playerId)!;
  if (srcRoom.phase !== 'lobby' || dstRoom.phase !== 'lobby') {
    if (!confirmInMatch) {
      return { ok: false, error: 'Confirme a movimentação em partida em andamento.' };
    }
    if (
      ['meeting_discussion', 'meeting_voting', 'meeting_result'].includes(srcRoom.phase) ||
      ['meeting_discussion', 'meeting_voting', 'meeting_result'].includes(dstRoom.phase)
    ) {
      return { ok: false, error: 'Não é permitido mover durante reunião ou votação.' };
    }
    const role = srcRoom.secrets[player.id]?.role;
    if (role === 'impostor' && player.status === 'alive') {
      const remImp = srcRoom.players.filter(
        (p) => p.id !== player.id && p.status === 'alive' && srcRoom.secrets[p.id]?.role === 'impostor',
      ).length;
      if (remImp < 1) {
        return { ok: false, error: 'Mover o último impostor vivo encerraria a sala de origem.' };
      }
    }
  }

  const nextSuit = pickFreeSuitLocal(dstRoom, player.suitColorId);
  const movedPlayer: PlayerPublic = {
    ...player,
    suitColorId: nextSuit,
    sectorId: 'cafeteria',
    hasVotedCurrentMeeting: false,
  };

  const nextSrcSecrets = { ...srcRoom.secrets };
  const secretEntry = nextSrcSecrets[player.id];
  delete nextSrcSecrets[player.id];

  const nextDstSecrets = { ...dstRoom.secrets };
  if (secretEntry) nextDstSecrets[player.id] = secretEntry;

  return {
    ok: true,
    hub: {
      ...hub,
      rooms: {
        ...hub.rooms,
        [srcRoom.roomId]: {
          ...srcRoom,
          players: srcRoom.players.filter((p) => p.id !== player.id),
          secrets: nextSrcSecrets,
        },
        [dstRoom.roomId]: {
          ...dstRoom,
          players: [...dstRoom.players, movedPlayer],
          secrets: nextDstSecrets,
        },
      },
    },
  };
}

export function swapStudentsLocal(
  hub: LocalHubState,
  playerAId: string,
  playerBId: string,
  confirmInMatch = false,
): { ok: boolean; error?: string; hub?: LocalHubState } {
  const roomA = Object.values(hub.rooms).find((r) => r.players.some((p) => p.id === playerAId));
  const roomB = Object.values(hub.rooms).find((r) => r.players.some((p) => p.id === playerBId));
  if (!roomA || !roomB) return { ok: false, error: 'Aluno não encontrado.' };
  if (roomA.roomId === roomB.roomId) return { ok: false, error: 'Ambos já estão na mesma sala.' };

  const pA = roomA.players.find((p) => p.id === playerAId)!;
  const pB = roomB.players.find((p) => p.id === playerBId)!;

  if (roomA.phase !== 'lobby' || roomB.phase !== 'lobby') {
    if (!confirmInMatch) return { ok: false, error: 'Confirme a troca durante a partida.' };
    if (
      ['meeting_discussion', 'meeting_voting', 'ejection'].includes(roomA.phase) ||
      ['meeting_discussion', 'meeting_voting', 'ejection'].includes(roomB.phase)
    ) {
      return { ok: false, error: 'Troca bloqueada durante reunião/votação.' };
    }
    if (roomA.secrets[pA.id]?.role !== roomB.secrets[pB.id]?.role) {
      return { ok: false, error: 'Em partida, só troque alunos com o mesmo papel.' };
    }
  }

  const nextSecretsA = { ...roomA.secrets };
  const nextSecretsB = { ...roomB.secrets };
  const secA = nextSecretsA[pA.id];
  const secB = nextSecretsB[pB.id];
  delete nextSecretsA[pA.id];
  delete nextSecretsB[pB.id];
  if (secB) nextSecretsA[pB.id] = secB;
  if (secA) nextSecretsB[pA.id] = secA;

  return {
    ok: true,
    hub: {
      ...hub,
      rooms: {
        ...hub.rooms,
        [roomA.roomId]: {
          ...roomA,
          players: roomA.players.map((p) =>
            p.id === pA.id ? { ...pB, suitColorId: pA.suitColorId, sectorId: 'cafeteria' } : p,
          ),
          secrets: nextSecretsA,
        },
        [roomB.roomId]: {
          ...roomB,
          players: roomB.players.map((p) =>
            p.id === pB.id ? { ...pA, suitColorId: pB.suitColorId, sectorId: 'cafeteria' } : p,
          ),
          secrets: nextSecretsB,
        },
      },
    },
  };
}

export function manageStudentLocal(
  hub: LocalHubState,
  playerId: string,
  action: 'rename' | 'kick' | 'set_absent' | 'set_suit' | 'replace',
  payload: Record<string, unknown> = {},
): { ok: boolean; error?: string; hub?: LocalHubState } {
  const room = Object.values(hub.rooms).find((r) => r.players.some((p) => p.id === playerId));
  if (!room) return { ok: false, error: 'Aluno não encontrado.' };

  let nextPlayers = [...room.players];
  const nextSecrets = { ...room.secrets };

  if (action === 'rename') {
    const newName = String(payload.name ?? '').trim().slice(0, 22);
    if (newName.length < 2) return { ok: false, error: 'Nome inválido (mín. 2 letras).' };
    nextPlayers = nextPlayers.map((p) => (p.id === playerId ? { ...p, name: newName } : p));
  } else if (action === 'kick') {
    nextPlayers = nextPlayers.filter((p) => p.id !== playerId);
    delete nextSecrets[playerId];
  } else if (action === 'set_absent') {
    const abs = Boolean(payload.isAbsent ?? true);
    nextPlayers = nextPlayers.map((p) =>
      p.id === playerId
        ? { ...p, isAbsent: abs, connectionStatus: abs ? 'offline' : 'online' }
        : p,
    );
  } else if (action === 'set_suit') {
    const suit = String(payload.suitColorId ?? '');
    if (nextPlayers.some((p) => p.id !== playerId && p.suitColorId === suit)) {
      return { ok: false, error: 'Cor já em uso nesta equipe.' };
    }
    nextPlayers = nextPlayers.map((p) => (p.id === playerId ? { ...p, suitColorId: suit } : p));
  } else if (action === 'replace') {
    const newName = String(payload.newName ?? '').trim().slice(0, 22);
    const mode = payload.mode === 'restart' ? 'restart' : 'inherit';
    if (newName.length < 2) return { ok: false, error: 'Informe o nome do substituto.' };
    nextPlayers = nextPlayers.map((p) => {
      if (p.id !== playerId) return p;
      if (mode === 'restart') {
        return {
          ...p,
          name: newName,
          isAbsent: false,
          connectionStatus: 'reconnecting',
          status: 'alive',
          sectorId: 'cafeteria',
          completedTaskIds: [],
          fakeTaskIds: [],
        };
      }
      return { ...p, name: newName, isAbsent: false, connectionStatus: 'reconnecting' };
    });
  }

  return {
    ok: true,
    hub: {
      ...hub,
      rooms: {
        ...hub.rooms,
        [room.roomId]: { ...room, players: nextPlayers, secrets: nextSecrets },
      },
    },
  };
}

export function roomControlLocal(
  hub: LocalHubState,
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
  now = Date.now(),
): { ok: boolean; error?: string; hub?: LocalHubState } {
  const room = hub.rooms[roomId];
  if (!room) return { ok: false, error: 'Sala não encontrada.' };

  let next = { ...room };
  if (action === 'pause') next.isPaused = true;
  else if (action === 'resume') next.isPaused = false;
  else if (action === 'end_match') {
    next.phase = 'ended';
    next.winner = 'crewmate';
    next.victoryReason = 'Partida encerrada pelo professor.';
    next.isPaused = false;
  } else if (action === 'lock_join') next.joinLocked = true;
  else if (action === 'unlock_join') next.joinLocked = false;
  else if (action === 'hide_code') next.codeHidden = true;
  else if (action === 'show_code') next.codeHidden = false;
  else if (action === 'resolve_sabotage' && next.activeSabotage) {
    next.activeSabotage = { ...next.activeSabotage, resolved: true };
  } else if (action === 'force_meeting' && next.players[0]) {
    const res = startMeeting(next, next.players[0].id, 'emergency_button', undefined, now);
    if (res.ok && res.state) next = res.state;
  } else if (action === 'skip_vote') {
    next.phase = 'playing';
    next.meeting = null;
  } else if (action === 'extend_timer') {
    if (next.meeting) {
      next.meeting = {
        ...next.meeting,
        discussionEndsAt: next.meeting.discussionEndsAt + 30_000,
        votingEndsAt: next.meeting.votingEndsAt + 30_000,
      };
    }
    if (next.activeSabotage && !next.activeSabotage.resolved) {
      next.activeSabotage = {
        ...next.activeSabotage,
        expiresAt: next.activeSabotage.expiresAt + 30_000,
      };
    }
  }

  return {
    ok: true,
    hub: { ...hub, rooms: { ...hub.rooms, [roomId]: next } },
  };
}

export function autoDistributeLocal(hub: LocalHubState): {
  ok: boolean;
  error?: string;
  hub?: LocalHubState;
} {
  const lobbyIds = hub.roomOrder.filter((id) => hub.rooms[id]?.phase === 'lobby');
  if (lobbyIds.length < 2) {
    return { ok: false, error: 'Precisa de pelo menos 2 salas no Lobby para distribuir.' };
  }

  const allPlayers = lobbyIds.flatMap((id) => hub.rooms[id].players);
  const shuffled = [...allPlayers].sort(() => Math.random() - 0.5);
  const buckets: Record<string, PlayerPublic[]> = Object.fromEntries(
    lobbyIds.map((id) => [id, []]),
  );

  shuffled.forEach((p, i) => {
    const targetId = lobbyIds[i % lobbyIds.length];
    const used = new Set(buckets[targetId].map((x) => x.suitColorId));
    const suit = used.has(p.suitColorId)
      ? SUIT_COLORS.find((c) => !used.has(c.id))?.id ?? p.suitColorId
      : p.suitColorId;
    buckets[targetId].push({ ...p, suitColorId: suit, sectorId: 'cafeteria' });
  });

  const nextRooms = { ...hub.rooms };
  for (const id of lobbyIds) {
    const r = nextRooms[id];
    const pls = buckets[id];
    nextRooms[id] = {
      ...r,
      players: pls,
      config: { ...r.config, impostorCount: getDefaultImpostorCount(pls.length) },
    };
  }

  return { ok: true, hub: { ...hub, rooms: nextRooms } };
}

export function broadcastMessageLocal(
  hub: LocalHubState,
  roomId: string | null,
  message: string,
  showOnTelao = true,
): LocalHubState {
  const clean = message.trim().slice(0, 180) || null;
  const nextRooms = { ...hub.rooms };
  for (const id of hub.roomOrder) {
    if (!roomId || id === roomId) {
      nextRooms[id] = {
        ...nextRooms[id],
        broadcastMessage: clean,
        broadcastShowOnTelao: showOnTelao,
      };
    }
  }
  return { ...hub, rooms: nextRooms };
}

/**
 * Simulador rápido de 4 equipes (~38 alunos) em estados diferentes para testar Painel e Telão.
 */
export function createSimulatedFourRoomDemo(now = Date.now()): LocalHubState {
  let hub = createInitialHubState();
  hub = createRoom(hub, 'Equipe Beta (Sala 2)').hub!;
  hub = createRoom(hub, 'Equipe Gama (Sala 3)').hub!;
  hub = createRoom(hub, 'Equipe Delta (Sala 4)').hub!;

  const counts = [10, 9, 10, 9]; // 38 alunos
  const rooms = { ...hub.rooms };

  const placeAtSector = (room: MatchRoomState, playerId: string, sectorId: RoomSectorId): MatchRoomState => ({
    ...room,
    players: room.players.map((p) => (p.id === playerId ? { ...p, sectorId } : p)),
  });

  const demoSolve = (room: MatchRoomState, playerId: string, taskId: string, ts: number): MatchRoomState => {
    const task = TASKS_CATALOG[taskId];
    if (!task) return room;
    const positioned = placeAtSector(room, playerId, task.sectorId);
    return completeTask(positioned, playerId, taskId, ts).state ?? positioned;
  };

  const solveFraction = (
    room: MatchRoomState,
    crewList: PlayerPublic[],
    fraction: number,
    baseTs: number,
  ): MatchRoomState => {
    const pairs: Array<{ pid: string; tid: string }> = [];
    for (const c of crewList) {
      for (const tid of room.assignedTaskIds) {
        pairs.push({ pid: c.id, tid });
      }
    }
    const targetCount =
      fraction >= 1 ? pairs.length : Math.min(pairs.length, Math.ceil(pairs.length * fraction));
    let cur = room;
    for (let i = 0; i < targetCount; i++) {
      if (cur.phase !== 'playing') break;
      cur = demoSolve(cur, pairs[i].pid, pairs[i].tid, baseTs + i * 1000);
    }
    return cur;
  };

  hub.roomOrder.forEach((rid, idx) => {
    let r = populateDemoPlayers(rooms[rid], counts[idx]).state!;
    r = startMatch(r, now - 240_000).state!;
    r = finishRoleReveal(r);

    const crew = r.players.filter((p) => r.secrets[p.id]?.role === 'crewmate');
    const imp = r.players.filter((p) => r.secrets[p.id]?.role === 'impostor');

    if (idx === 0) {
      // Equipe Alfa: Jogando, ~71% (5/7 blocos) + logs pedagógicos
      r = solveFraction(r, crew, 0.74, now - 180_000);
      r = recordTaskAttempt(r, {
        playerId: crew[1].id,
        taskId: 'motores_abastecer',
        isCorrect: false,
        errorCategory: 'multiplicacao',
      });
      r = recordTaskAttempt(r, {
        playerId: crew[3].id,
        taskId: 'eletrica_nivel1',
        isCorrect: false,
        errorCategory: 'montagem',
        shortCircuitDetected: true,
      });
    } else if (idx === 1) {
      // Equipe Beta: ~28% (2/7 blocos), Sabotagem ativa na Elétrica + 1 aluno offline
      r = solveFraction(r, crew, 0.32, now - 160_000);
      r = recordTaskAttempt(r, {
        playerId: crew[2].id,
        taskId: 'comunicacoes_sombras',
        isCorrect: false,
        errorCategory: 'divisao',
      });
      r = applyQuickChallengeResultLocal(r, imp[0].id, 'sabotage_unlock', true, now - 12_000).state ?? r;
      r = triggerSabotage(r, imp[0].id, 'sabotage_eletrica', now - 10_000).state ?? r;
      r.players[3] = { ...r.players[3], connectionStatus: 'reconnecting' };
    } else if (idx === 2) {
      // Equipe Gama: ~43% (3/7 blocos), Em reunião de votação após eliminação
      r = solveFraction(r, crew, 0.45, now - 170_000);
      r = recordTaskAttempt(r, {
        playerId: crew[2].id,
        taskId: 'hangares_nivel3',
        isCorrect: false,
        errorCategory: 'montagem',
        shortCircuitDetected: true,
      });
      r = placeAtSector(r, imp[0].id, 'medbay');
      r = placeAtSector(r, crew[0].id, 'medbay');
      r = attemptElimination(r, imp[0].id, crew[0].id, now - 40_000).state ?? r;
      r = placeAtSector(r, crew[1].id, 'medbay');
      if (r.bodies[0]) {
        r = startMeeting(r, crew[1].id, 'body_report', r.bodies[0].id, now - 30_000).state ?? r;
        r = advanceMeetingToVoting(r);
      }
    } else if (idx === 3) {
      // Equipe Delta: 100% (7/7 blocos) — Vitória da Tripulação!
      r = solveFraction(r, crew, 1, now - 190_000);
      r = recordTaskAttempt(r, {
        playerId: crew[0].id,
        taskId: 'cafeteria_falsa_proporcao',
        isCorrect: false,
        errorCategory: 'conceito',
      });
    }

    r.broadcastMessage = 'Foco na coluna correta do Painel 2×2!';
    r.broadcastShowOnTelao = true;
    rooms[rid] = r;
  });

  return { rooms, roomOrder: hub.roomOrder };
}
