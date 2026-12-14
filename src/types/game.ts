export type MissionModule =
  | 'aula1'
  | 'aula2'
  | 'aula3'
  | 'turbo'
  | 'completa'
  | 'potenciacao'
  | 'radiciacao'
  | 'pot_rad';

export type RoomSectorId =
  | 'cafeteria'
  | 'armazem'
  | 'motores'
  | 'navegacao'
  | 'eletrica'
  | 'reator'
  | 'hangares'
  | 'comunicacoes'
  | 'medbay';

export type PlayerRole = 'crewmate' | 'impostor';

export type PlayerStatus = 'alive' | 'ghost' | 'ejected';

export type ConnectionStatus = 'online' | 'reconnecting' | 'offline';

export type ErrorCategory = 'montagem' | 'multiplicacao' | 'divisao' | 'conceito';

export type MatchPhase =
  | 'lobby'
  | 'role_reveal'
  | 'playing'
  | 'meeting_discussion'
  | 'meeting_voting'
  | 'ejection'
  | 'ended';

export type TaskKind =
  | 'fuel_ratio'
  | 'false_proportion_triage'
  | 'warehouse_two_stage'
  | 'panel_2x2'
  | 'tales_panel_2x2'
  | 'shadows_panel_2x2'
  | 'medbay_scan'
  | 'quick_station';

export type SabotageId = 'sabotage_cafeteria' | 'sabotage_eletrica';

export interface StepValidationResult {
  ok: boolean;
  completed?: boolean;
  message: string;
  errorCategory?: ErrorCategory;
  shortCircuitDetected?: boolean;
  crossProduct?: number;
  divisor?: number;
  /** Pausa anti-chute (0007): tentativa recusada porque a pausa após erro ainda está ativa. */
  locked?: boolean;
  /** Fim da pausa anti-chute (epoch ms do servidor). */
  lockedUntil?: number;
  /** Duração da pausa aplicada por este erro (4s ou 6s). */
  lockSeconds?: number;
}

export interface Panel2x2Spec {
  leftColHeader: string;
  rightColHeader: string;
  leftUnit?: string;
  rightUnit?: string;
  /** Fichas disponíveis para encaixe no Painel 2x2 (sem revelar posição nem gabarito). */
  availableTokens: Array<number | 'x'>;
  /** Se true (Teorema de Tales), ativa rótulos de andares e checagem de curto-circuito no servidor. */
  isTalesParallelFloors?: boolean;
  /** Rótulos de linha para Tales/Sombras (ex.: ['Andar Superior', 'Andar Inferior']). */
  rowLabels?: [string, string];
}

export interface TalesDiagramSpec {
  parallelBarsLabel: string;
  leftLineLabel: string;
  rightLineLabel: string;
  leftTop: number | 'x';
  leftBottom: number | 'x';
  rightTop: number | 'x';
  rightBottom: number | 'x';
  unit?: string;
}

export interface ShadowsDiagramSpec {
  smallObjectLabel: string;
  smallHeight: number;
  smallShadow: number;
  tallObjectLabel: string;
  tallHeight: 'x';
  tallShadow: number;
  unit: string;
}

export interface TaskDefinition {
  id: string;
  sectorId: RoomSectorId;
  title: string;
  subtitle: string;
  description: string;
  instructions: string;
  mathTopic: string;
  difficulty: 1 | 2 | 3 | 4;
  estimatedSeconds: number;
  progressWeight: number;
  kind: TaskKind;
  fuelConfig?: {
    crystalBase: number;
    waterBase: number;
    targetCrystalsA: number;
    targetCrystalsB: number;
  };
  triageConfig?: {
    statement: string;
    justifications: Array<{ id: string; text: string }>;
  };
  warehouseStageAConfig?: {
    leftHeader: string;
    rightHeader: string;
    topLeft: number;
    topRight: number;
    bottomLeft: number;
  };
  panelSpec?: Panel2x2Spec;
  talesDiagram?: TalesDiagramSpec;
  shadowsDiagram?: ShadowsDiagramSpec;
  /** Estação de desafio rápido (0008): o servidor sorteia uma variante por aluno. */
  quickStation?: {
    topic: QuickMathTopic;
    families: string[];
    /** Como o aluno interage (exibido no cartão da estação). */
    interaction: string;
  };
  medbayScans?: Array<{
    id: string;
    title: string;
    mathTopic: string;
    prompt: string;
    kind: 'double_ratio' | 'panel_2x2';
    doubleRatio?: {
      unitLabel: string;
      basePerUnit: number;
      qtyA: number;
      qtyB: number;
    };
    panelSpec?: Panel2x2Spec;
    talesDiagram?: TalesDiagramSpec;
  }>;
}

export interface SabotageDefinition {
  id: SabotageId;
  sectorId: RoomSectorId;
  title: string;
  impostorPrompt: string;
  crewmatePrompt: string;
  durationSeconds: number;
  /** Setor do 2º painel do Modo Emergência (espelho de _emergency_partner_sector na 0010). */
  partnerSectorId: RoomSectorId;
  panelSpec?: Panel2x2Spec;
  talesDiagram?: TalesDiagramSpec;
  triageConfig?: {
    statement: string;
    justifications: Array<{ id: string; text: string }>;
  };
}

export interface SuitColor {
  id: string;
  name: string;
  hex: string;
  visorHex: string;
}

export interface RoomConfig {
  missionModule: MissionModule;
  impostorCount: number;
  killCooldownSeconds: number;
  sabotageCooldownSeconds: number;
  discussionSeconds: number;
  votingSeconds: number;
  chatEnabledInMeetings: boolean;
  revealRoleOnEject: boolean;
  sabotageCanWin: boolean;
}

export interface PlayerPublic {
  id: string;
  name: string;
  suitColorId: string;
  sectorId: RoomSectorId;
  status: PlayerStatus;
  connectionStatus?: ConnectionStatus;
  hasReportedBody: boolean;
  hasVotedCurrentMeeting?: boolean;
  isAbsent?: boolean;
  emergencyCallsUsed: number;
  completedTaskIds: string[];
  fakeTaskIds: string[];
}

export interface PlayerSecret {
  role: PlayerRole;
  lastKillAt: number | null;
  lastSabotageAt: number | null;
  lastChatAt: number | null;
  fellowImpostorIds?: string[];
  /** Só presente para o PRÓPRIO Impostor (0 ou 1). Nunca em Presence/Broadcast/Telão. */
  killCharges?: number;
  /** Só presente para o PRÓPRIO Impostor: sabotagem liberada por desafio acertado. */
  sabotageUnlocked?: boolean;
  /** Fim da pausa anti-chute após erro (epoch ms), do próprio jogador. */
  answerLockedUntil?: number | null;
  /** Erros seguidos (motor DEV; no servidor fica só em player_secrets). */
  wrongStreak?: number;
}

export type QuickChallengePurpose = 'task' | 'kill_recharge' | 'sabotage_unlock';
export type QuickMathTopic = 'potenciacao' | 'radiciacao' | 'proporcao' | 'tales';
export type QuickChallengeFormat =
  | 'pick_card'
  | 'fill_number'
  | 'eject_false'
  | 'compare'
  | 'match_pairs'
  | 'square_side';

/** Desafio rápido como o cliente recebe: SEM gabarito e SEM dica. */
export interface QuickChallenge {
  challengeId: string;
  purpose: QuickChallengePurpose;
  /** Estação associada (purpose 'task'). */
  taskId?: string | null;
  topic: QuickMathTopic;
  format: QuickChallengeFormat;
  prompt: {
    text?: string;
    options?: string[];
    left?: string[];
    right?: string[];
    [key: string]: unknown;
  };
  expiresAt: number;
}

export interface QuickChallengeAnswerResult {
  ok: boolean;
  correct?: boolean;
  purpose?: QuickChallengePurpose;
  message?: string;
  error?: string;
  hint?: string;
  lockSeconds?: number;
  lockedUntil?: number;
  locked?: boolean;
  expired?: boolean;
  killCharges?: number;
  sabotageUnlocked?: boolean;
  /** Estação de task concluída com este acerto. */
  completed?: boolean;
  taskId?: string | null;
}

export interface TaskAttemptLog {
  id: string;
  playerId: string;
  playerName: string;
  taskId: string;
  taskTitle: string;
  mathTopic: string;
  isCorrect: boolean;
  errorCategory?: ErrorCategory;
  shortCircuitDetected?: boolean;
  timestamp: number;
  asImpostorDisguise?: boolean | null;
}

export interface BodyAlert {
  id: string;
  victimId: string;
  victimName: string;
  victimSuitColorId: string;
  sectorId: RoomSectorId;
  createdAt: number;
}

export interface SabotageState {
  id: SabotageId;
  sectorId: RoomSectorId;
  title: string;
  triggeredByPlayerId: string;
  expiresAt: number;
  resolved: boolean;
  /** Modo Emergência (0010): progresso dos 2 painéis — só booleanos, sem quem reparou. */
  repairs?: { a: boolean; b: boolean };
  /** Só no motor local DEV: quem reparou cada painel (o servidor guarda isso em sabotages.repairs). */
  repairedBy?: { a?: string; b?: string };
}

export interface ChatMessage {
  id: string;
  senderId: string;
  senderName: string;
  suitColorId: string;
  channel?: 'meeting_alive' | 'ghost';
  text: string;
  timestamp: number;
}

export interface MeetingState {
  reason: 'body_report' | 'emergency_button';
  calledByPlayerId: string;
  calledByName: string;
  victimName?: string;
  sectorId: RoomSectorId;
  startedAt: number;
  discussionEndsAt: number;
  votingEndsAt: number;
  votes: Record<string, string | 'skip'>;
  chatMessages: ChatMessage[];
  ejectionResult?: {
    ejectedPlayerId: string | null;
    ejectedPlayerName: string | null;
    revealedRole: PlayerRole | null;
    reasonText: string;
  };
}

export interface MatchEventLog {
  id: string;
  timestamp: number;
  text: string;
  tone: 'info' | 'warning' | 'danger' | 'success';
}

export interface MatchRoomState {
  roomId: string;
  hubId?: string;
  code: string;
  label: string;
  phase: MatchPhase;
  isPaused?: boolean;
  joinLocked?: boolean;
  codeHidden?: boolean;
  broadcastMessage?: string | null;
  broadcastShowOnTelao?: boolean;
  config: RoomConfig;
  players: PlayerPublic[];
  secrets: Record<string, PlayerSecret>;
  assignedTaskIds: string[];
  completedTaskBlocks: number;
  totalTaskBlocks: number;
  creditedPlayerTasks: string[];
  bodies: BodyAlert[];
  activeSabotage: SabotageState | null;
  meeting: MeetingState | null;
  winner: PlayerRole | null;
  victoryReason: string | null;
  startedAt: number | null;
  immunityEndsAt: number | null;
  attemptLogs: TaskAttemptLog[];
  events: MatchEventLog[];
}
