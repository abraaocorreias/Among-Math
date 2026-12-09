export type MissionModule = 'aula1' | 'aula2' | 'aula3' | 'turbo' | 'completa';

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
  | 'medbay_scan';

export type SabotageId = 'sabotage_cafeteria' | 'sabotage_eletrica';

export interface StepValidationResult {
  ok: boolean;
  completed?: boolean;
  message: string;
  errorCategory?: ErrorCategory;
  shortCircuitDetected?: boolean;
  crossProduct?: number;
  divisor?: number;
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
