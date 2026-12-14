import { describe, expect, it } from 'vitest';
import {
  MAX_KILL_CHARGES,
  MAX_PLAYERS_HARD,
  MIN_PLAYERS_HARD,
  checkVictory,
  getAllowedImpostorCounts,
  getDefaultImpostorCount,
  getPlayerCountStatus,
  tallyVotes,
  applyQuickChallengeOutcome,
  isAnswerLocked,
  wrongAnswerLockSeconds,
  type QuickOutcomeSecret,
} from '../engine/rules';
import { PlayerPublic, PlayerSecret } from '../types/game';

function makePlayers(
  count: number,
  impostorIndices: number[],
  deadIndices: number[] = [],
): { players: PlayerPublic[]; secrets: Record<string, PlayerSecret> } {
  const players: PlayerPublic[] = [];
  const secrets: Record<string, PlayerSecret> = {};
  for (let i = 0; i < count; i++) {
    const id = `p${i}`;
    players.push({
      id,
      name: `Jogador ${i}`,
      suitColorId: 'terracota',
      sectorId: 'cafeteria',
      status: deadIndices.includes(i) ? 'ghost' : 'alive',
      hasReportedBody: false,
      emergencyCallsUsed: 0,
      completedTaskIds: [],
      fakeTaskIds: [],
    });
    secrets[id] = {
      role: impostorIndices.includes(i) ? 'impostor' : 'crewmate',
      lastKillAt: null,
      lastSabotageAt: null,
      lastChatAt: null,
    };
  }
  return { players, secrets };
}

describe('Regras de equilíbrio, capacidade e vitória', () => {
  it('bloqueia início abaixo de 4 jogadores e destaca faixa ideal 7-12', () => {
    expect(getPlayerCountStatus(MIN_PLAYERS_HARD - 1).canStart).toBe(false);
    expect(getPlayerCountStatus(MIN_PLAYERS_HARD).canStart).toBe(true);
    expect(getPlayerCountStatus(6).severity).toBe('below_ideal');
    expect(getPlayerCountStatus(7).severity).toBe('ideal');
    expect(getPlayerCountStatus(12).severity).toBe('ideal');
    expect(getPlayerCountStatus(13).severity).toBe('above_ideal');
    expect(getPlayerCountStatus(MAX_PLAYERS_HARD).severity).toBe('full');
  });

  it('calcula faixas seguras de impostores respeitando crewmates >= 2*imp + 1', () => {
    expect(getAllowedImpostorCounts(4)).toEqual([1]);
    expect(getAllowedImpostorCounts(7)).toEqual([1, 2]);
    expect(getDefaultImpostorCount(7)).toBe(1);
    expect(getDefaultImpostorCount(8)).toBe(2);
    expect(getAllowedImpostorCounts(12)).toEqual([1, 2, 3]);
    expect(getDefaultImpostorCount(15)).toBe(3);
  });

  it('detecta vitória dos Tripulantes por Barra de Tasks 100% ou ejeção dos Impostores', () => {
    const { players, secrets } = makePlayers(8, [0, 1]);
    expect(checkVictory(players, secrets, 7, 7, false)?.winner).toBe('crewmate');

    const { players: pNoImp, secrets: sNoImp } = makePlayers(8, [0], [0]);
    expect(checkVictory(pNoImp, sNoImp, 2, 7, false)?.winner).toBe('crewmate');
  });

  it('detecta vitória dos Impostores por superioridade numérica ou sabotagem expirada', () => {
    // 4 vivos: 2 impostores e 2 tripulantes
    const { players, secrets } = makePlayers(6, [0, 1], [2, 3]);
    expect(checkVictory(players, secrets, 3, 7, false)?.winner).toBe('impostor');

    const { players: pAlive, secrets: sAlive } = makePlayers(8, [0, 1]);
    expect(checkVictory(pAlive, sAlive, 1, 7, true)?.winner).toBe('impostor');
  });

  it('apura votos corretamente com maioria simples, empate e pular voto', () => {
    const alive = ['p1', 'p2', 'p3', 'p4', 'p5'];
    expect(
      tallyVotes({ p1: 'p2', p2: 'p3', p3: 'p2', p4: 'skip', p5: 'p2' }, alive)
        .ejectedPlayerId,
    ).toBe('p2');

    // Empate não ejeta ninguém
    const tie = tallyVotes({ p1: 'p2', p2: 'p3', p3: 'p2', p4: 'p3' }, alive);
    expect(tie.ejectedPlayerId).toBeNull();
    expect(tie.isTie).toBe(true);

    // Maioria em pular não ejeta ninguém
    const skipped = tallyVotes({ p1: 'skip', p2: 'skip', p3: 'skip', p4: 'p1' }, alive);
    expect(skipped.ejectedPlayerId).toBeNull();
    expect(skipped.isSkipMajority).toBe(true);
  });
});

describe('Regras do Impostor e anti-chute (espelho da 0007)', () => {
  it('pausa após erro: 4s no 1º erro seguido, 6s a partir do 2º', () => {
    expect(wrongAnswerLockSeconds(0)).toBe(4);
    expect(wrongAnswerLockSeconds(1)).toBe(6);
    expect(wrongAnswerLockSeconds(5)).toBe(6);
  });

  it('acerto recarrega 1 carga com teto 1; erro trava e acumula sequência', () => {
    const now = 1_000_000;
    let s: QuickOutcomeSecret = applyQuickChallengeOutcome<QuickOutcomeSecret>({ killCharges: 0, wrongStreak: 0 }, 'kill_recharge', false, now);
    expect(s.killCharges).toBe(0);
    expect(s.wrongStreak).toBe(1);
    expect(s.answerLockedUntil).toBe(now + 4000);
    expect(isAnswerLocked(s, now + 3999)).toBe(true);
    expect(isAnswerLocked(s, now + 4000)).toBe(false);
    s = applyQuickChallengeOutcome(s, 'kill_recharge', false, now + 5000);
    expect(s.answerLockedUntil).toBe(now + 5000 + 6000);
    s = applyQuickChallengeOutcome(s, 'kill_recharge', true, now + 20_000);
    expect(s.killCharges).toBe(1);
    expect(s.wrongStreak).toBe(0);
    s = applyQuickChallengeOutcome(s, 'kill_recharge', true, now + 30_000);
    expect(s.killCharges).toBe(MAX_KILL_CHARGES);
  });

  it('desafio de sabotagem libera a sabotagem sem mexer nas cargas', () => {
    const s = applyQuickChallengeOutcome({ killCharges: 0, sabotageUnlocked: false }, 'sabotage_unlock', true, 0);
    expect(s.sabotageUnlocked).toBe(true);
    expect(s.killCharges).toBe(0);
  });
});
