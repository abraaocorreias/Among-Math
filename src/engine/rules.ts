import { PlayerPublic, PlayerRole, PlayerSecret } from '../types/game';

export const MIN_PLAYERS_HARD = 4;
export const MAX_PLAYERS_HARD = 15;
export const IDEAL_MIN_PLAYERS = 7;
export const IDEAL_MAX_PLAYERS = 12;
export const MAX_ROOMS = 4;
export const INITIAL_KILL_IMMUNITY_MS = 20_000;
export const CHAT_RATE_LIMIT_MS = 3_000;

/** Teto de cargas de eliminação acumuladas (1ª eliminação começa carregada). */
export const MAX_KILL_CHARGES = 1;
export const INITIAL_KILL_CHARGES = 1;
export const RECHARGE_PROMPT_TEXT = 'Responda 1 desafio rápido para recarregar eliminação';

export type PlayerCountSeverity =
  | 'too_few'
  | 'below_ideal'
  | 'ideal'
  | 'above_ideal'
  | 'full';

export interface PlayerCountFeedback {
  severity: PlayerCountSeverity;
  canStart: boolean;
  badgeLabel: string;
  message: string;
}

export function getPlayerCountStatus(count: number): PlayerCountFeedback {
  if (count < MIN_PLAYERS_HARD) {
    return {
      severity: 'too_few',
      canStart: false,
      badgeLabel: `Mínimo ${MIN_PLAYERS_HARD}`,
      message: `Faltam ${MIN_PLAYERS_HARD - count} jogador(es) para liberar a partida (trava mínima: ${MIN_PLAYERS_HARD}; ideal em sala: ${IDEAL_MIN_PLAYERS}–${IDEAL_MAX_PLAYERS}).`,
    };
  }
  if (count < IDEAL_MIN_PLAYERS) {
    return {
      severity: 'below_ideal',
      canStart: true,
      badgeLabel: 'Abaixo do ideal (7–12)',
      message: `Partida liberada, mas abaixo da faixa ideal (${IDEAL_MIN_PLAYERS}–${IDEAL_MAX_PLAYERS}). Um erro na 1ª votação pesa bastante.`,
    };
  }
  if (count <= IDEAL_MAX_PLAYERS) {
    return {
      severity: 'ideal',
      canStart: true,
      badgeLabel: 'Faixa ideal (7–12)',
      message: `Quantidade ideal (${count} jogadores): discussões rápidas e bom equilíbrio entre tarefas e suspeita.`,
    };
  }
  if (count < MAX_PLAYERS_HARD) {
    return {
      severity: 'above_ideal',
      canStart: true,
      badgeLabel: 'Acima do ideal (7–12)',
      message: `Sala cheia (${count}/${MAX_PLAYERS_HARD}). Funciona bem, mas as discussões podem exigir controle de tempo.`,
    };
  }
  return {
    severity: 'full',
    canStart: true,
    badgeLabel: `Lotação máxima (${MAX_PLAYERS_HARD}/${MAX_PLAYERS_HARD})`,
    message: `Sala no limite máximo (${MAX_PLAYERS_HARD} jogadores). Novos alunos precisam entrar em outra equipe.`,
  };
}

/**
 * Garante a invariante de equilíbrio: crewmates >= 2 * impostors + 1.
 */
export function getAllowedImpostorCounts(playerCount: number): number[] {
  if (playerCount < MIN_PLAYERS_HARD) return [1];
  const allowed: number[] = [];
  for (let imp = 1; imp <= 3; imp++) {
    const crew = playerCount - imp;
    if (crew >= 2 * imp + 1) {
      allowed.push(imp);
    }
  }
  return allowed.length > 0 ? allowed : [1];
}

export function getDefaultImpostorCount(playerCount: number): number {
  const allowed = getAllowedImpostorCounts(playerCount);
  if (playerCount >= 13 && allowed.includes(3)) return 3;
  if (playerCount >= 8 && allowed.includes(2)) return 2;
  return allowed[0];
}

export interface VictoryEvaluation {
  winner: PlayerRole;
  reason: string;
}

export function checkVictory(
  players: PlayerPublic[],
  secrets: Record<string, PlayerSecret>,
  completedTaskBlocks: number,
  totalTaskBlocks: number,
  sabotageExpired: boolean,
): VictoryEvaluation | null {
  if (sabotageExpired) {
    return {
      winner: 'impostor',
      reason: 'Uma sabotagem crítica não foi desarmada a tempo.',
    };
  }

  let aliveCrewmates = 0;
  let aliveImpostors = 0;

  for (const player of players) {
    if (player.status !== 'alive') continue;
    const secret = secrets[player.id];
    if (!secret) continue;
    if (secret.role === 'impostor') {
      aliveImpostors += 1;
    } else {
      aliveCrewmates += 1;
    }
  }

  if (aliveImpostors === 0 && players.length >= MIN_PLAYERS_HARD) {
    return {
      winner: 'crewmate',
      reason: 'Todos os Impostores foram identificados e ejetados!',
    };
  }

  if (totalTaskBlocks > 0 && completedTaskBlocks >= totalTaskBlocks) {
    return {
      winner: 'crewmate',
      reason: 'A Barra de Tasks fechou em 100%! A Nave Skeld decolou em segurança.',
    };
  }

  if (aliveImpostors > 0 && aliveImpostors >= aliveCrewmates) {
    return {
      winner: 'impostor',
      reason: `Os Impostores atingiram superioridade numérica (${aliveImpostors} vs ${aliveCrewmates}).`,
    };
  }

  return null;
}

export interface VoteTallyResult {
  ejectedPlayerId: string | null;
  isTie: boolean;
  isSkipMajority: boolean;
  counts: Record<string, number>;
}

export function tallyVotes(
  votes: Record<string, string | 'skip'>,
  alivePlayerIds: string[],
): VoteTallyResult {
  const counts: Record<string, number> = { skip: 0 };
  for (const id of alivePlayerIds) {
    counts[id] = 0;
  }

  for (const voterId of alivePlayerIds) {
    const choice = votes[voterId];
    if (!choice) continue;
    if (choice === 'skip' || alivePlayerIds.includes(choice)) {
      counts[choice] = (counts[choice] ?? 0) + 1;
    }
  }

  let topKey: string | null = null;
  let topVotes = 0;
  let tie = false;

  for (const [candidate, count] of Object.entries(counts)) {
    if (count === 0) continue;
    if (count > topVotes) {
      topVotes = count;
      topKey = candidate;
      tie = false;
    } else if (count === topVotes) {
      tie = true;
    }
  }

  if (topVotes === 0 || tie || topKey === 'skip' || !topKey) {
    return {
      ejectedPlayerId: null,
      isTie: tie && topVotes > 0,
      isSkipMajority: topKey === 'skip' && !tie && topVotes > 0,
      counts,
    };
  }

  return {
    ejectedPlayerId: topKey,
    isTie: false,
    isSkipMajority: false,
    counts,
  };
}

/** Pausa anti-chute após erro: 4s no 1º erro seguido, 6s a partir do 2º (igual ao servidor). */
export function wrongAnswerLockSeconds(previousWrongStreak: number): number {
  return previousWrongStreak >= 1 ? 6 : 4;
}

export interface QuickOutcomeSecret {
  killCharges?: number;
  sabotageUnlocked?: boolean;
  answerLockedUntil?: number | null;
  wrongStreak?: number;
}

/**
 * Espelho puro de `answer_quick_challenge` (0007): acerto concede +1 carga (teto 1)
 * ou libera a sabotagem; erro aplica pausa curta e incrementa a sequência de erros.
 */
export function applyQuickChallengeOutcome<T extends QuickOutcomeSecret>(
  secret: T,
  purpose: 'task' | 'kill_recharge' | 'sabotage_unlock',
  correct: boolean,
  now: number,
): T {
  const streak = secret.wrongStreak ?? 0;
  if (!correct) {
    return {
      ...secret,
      wrongStreak: Math.min(streak + 1, 10),
      answerLockedUntil: now + wrongAnswerLockSeconds(streak) * 1000,
    };
  }
  return {
    ...secret,
    wrongStreak: 0,
    killCharges:
      purpose === 'kill_recharge'
        ? Math.min(MAX_KILL_CHARGES, (secret.killCharges ?? 0) + 1)
        : secret.killCharges,
    sabotageUnlocked: purpose === 'sabotage_unlock' ? true : secret.sabotageUnlocked,
  };
}

export function isAnswerLocked(secret: QuickOutcomeSecret | undefined, now: number): boolean {
  return Boolean(secret?.answerLockedUntil && now < secret.answerLockedUntil);
}
