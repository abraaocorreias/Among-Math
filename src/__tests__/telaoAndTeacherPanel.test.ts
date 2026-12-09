import { describe, expect, it } from 'vitest';
import {
  autoDistributeLocal,
  createInitialHubState,
  createRoom,
  createSimulatedFourRoomDemo,
  joinRoom,
  manageStudentLocal,
  moveStudentLocal,
  populateDemoPlayers,
  roomControlLocal,
  startMatch,
  swapStudentsLocal,
} from '../engine/localMatchEngine';
import {
  buildGradebookCsv,
  buildLocalTelaoSnapshot,
  computeCrewWinScore,
  computeImpostorThreat,
  rankTelaoRooms,
  TelaoRoomCardData,
} from '../engine/telaoScoring';

function makeCard(overrides: Partial<TelaoRoomCardData>): TelaoRoomCardData {
  return {
    roomId: 'r1',
    label: 'Equipe Teste',
    code: 'SKD-0001',
    codeHidden: false,
    phase: 'playing',
    isPaused: false,
    missionModule: 'completa',
    completedTaskBlocks: 3,
    totalTaskBlocks: 7,
    playerCount: 10,
    livingCrewCount: 8,
    impostorsRemaining: 2,
    eliminatedCount: 0,
    ejectedCount: 0,
    meetingsHeld: 0,
    winner: null,
    victoryReason: null,
    startedAt: 1_000_000,
    activeSabotage: null,
    ...overrides,
  };
}

describe('Telão — Fórmula de Vitória, Ameaça e Zero Spoilers', () => {
  it('ordena ranking por % de tasks e desempata por tripulantes vivos e estabilidade', () => {
    const now = 1_120_000;
    const alta = makeCard({ roomId: 'alta', label: 'Alta', completedTaskBlocks: 5 });
    const sabotada = makeCard({
      roomId: 'sab',
      label: 'Sabotada',
      completedTaskBlocks: 5,
      activeSabotage: {
        id: 'sabotage_eletrica',
        sectorId: 'eletrica',
        title: 'Curto-circuito',
        expiresAt: now + 40_000,
      },
    });
    const venceu = makeCard({
      roomId: 'win',
      label: 'Venceu',
      phase: 'ended',
      winner: 'crewmate',
      completedTaskBlocks: 7,
    });
    const perdeu = makeCard({
      roomId: 'lose',
      label: 'Perdeu',
      phase: 'ended',
      winner: 'impostor',
    });

    expect(computeCrewWinScore(venceu, now)).toBe(200_000);
    expect(computeCrewWinScore(perdeu, now)).toBe(-1);
    expect(computeCrewWinScore(alta, now)).toBeGreaterThan(computeCrewWinScore(sabotada, now));

    const ranked = rankTelaoRooms([sabotada, perdeu, alta, venceu], now);
    expect(ranked.map((r) => r.room.roomId)).toEqual(['win', 'alta', 'sab', 'lose']);
  });

  it('calcula medidor de Ameaça dos Impostores corretamente', () => {
    const tranquila = makeCard({ livingCrewCount: 8, impostorsRemaining: 1 });
    const critica = makeCard({
      livingCrewCount: 2,
      impostorsRemaining: 2,
      activeSabotage: {
        id: 'sabotage_cafeteria',
        sectorId: 'cafeteria',
        title: 'Pane',
        expiresAt: 2_000_000,
      },
    });
    const impWin = makeCard({ phase: 'ended', winner: 'impostor' });
    const crewWin = makeCard({ phase: 'ended', winner: 'crewmate' });

    expect(computeImpostorThreat(critica)).toBe(100);
    expect(computeImpostorThreat(tranquila)).toBeLessThan(20);
    expect(computeImpostorThreat(impWin)).toBe(100);
    expect(computeImpostorThreat(crewWin)).toBe(0);
  });

  it('constrói snapshot de 4 equipes simuladas sem qualquer vazamento de papel, assassino ou erro individual', () => {
    const demo = createSimulatedFourRoomDemo(5_000_000);
    const snap = buildLocalTelaoSnapshot(demo, 5_000_000);

    expect(snap.rooms).toHaveLength(4);
    expect(snap.rooms[0].completedTaskBlocks).toBeGreaterThanOrEqual(5);
    expect(snap.rooms[3].phase).toBe('ended');
    expect(snap.rooms[3].winner).toBe('crewmate');
    expect(snap.topics.length).toBeGreaterThan(0);
    expect(snap.events.length).toBeGreaterThan(0);

    const rawJson = JSON.stringify(snap);
    expect(rawJson).not.toContain('rolesByPlayer');
    expect(rawJson).not.toContain('"secrets"');
    expect(rawJson).not.toContain('"role"');
    expect(rawJson).not.toContain('"impostor"');
    expect(rawJson).not.toContain('triggeredByPlayerId');
    expect(rawJson).not.toContain('killer');
    // Verifica que nenhuma lista de jogadores ou erros individuais foi vazada para topics/events
    for (const r of Object.values(demo.rooms)) {
      for (const p of r.players) {
        expect(JSON.stringify(snap.topics)).not.toContain(p.name);
        expect(JSON.stringify(snap.events)).not.toContain(p.name);
      }
    }

    const csv = buildGradebookCsv(demo.roomOrder.map((id) => demo.rooms[id]));
    const lines = csv.trim().split('\n');
    expect(lines).toHaveLength(39); // cabeçalho + 38 alunos
    expect(csv.toLowerCase()).not.toContain('impostor');
  });
});

describe('Painel de Comando Privado — Operações Locais e Regras Seguras', () => {
  it('move e troca alunos livremente no lobby e bloqueia durante reunião ou remoção do último impostor em partida', () => {
    let hub = createInitialHubState();
    hub = createRoom(hub, 'Equipe 2').hub!;
    const [r1Id, r2Id] = hub.roomOrder;

    hub.rooms[r1Id] = populateDemoPlayers(hub.rooms[r1Id], 8).state!;
    hub.rooms[r2Id] = populateDemoPlayers(hub.rooms[r2Id], 8).state!;

    const p1 = hub.rooms[r1Id].players[0];
    const p2 = hub.rooms[r2Id].players[0];

    const movedLobby = moveStudentLocal(hub, p1.id, r2Id, false);
    expect(movedLobby.ok).toBe(true);
    expect(movedLobby.hub!.rooms[r1Id].players).toHaveLength(7);
    expect(movedLobby.hub!.rooms[r2Id].players).toHaveLength(9);

    const swappedLobby = swapStudentsLocal(hub, p1.id, p2.id, false);
    expect(swappedLobby.ok).toBe(true);

    // Inicia partida em r1 com 1 impostor (config=1) e valida guarda de segurança
    let r1 = { ...hub.rooms[r1Id], config: { ...hub.rooms[r1Id].config, impostorCount: 1 } };
    r1 = startMatch(r1).state!;
    r1 = { ...r1, phase: 'playing' };
    const imp = r1.players.find((p) => r1.secrets[p.id]?.role === 'impostor')!;
    const crew = r1.players.find((p) => r1.secrets[p.id]?.role === 'crewmate')!;
    const hubMatch = { ...hub, rooms: { ...hub.rooms, [r1Id]: r1 } };

    // Sem confirmação explícita falha
    expect(moveStudentLocal(hubMatch, crew.id, r2Id, false).ok).toBe(false);
    // Tentar mover o único impostor vivo com confirmação deve falhar
    const impMove = moveStudentLocal(hubMatch, imp.id, r2Id, true);
    expect(impMove.ok).toBe(false);
    expect(impMove.error).toContain('último impostor');
    // Mover tripulante com confirmação funciona
    expect(moveStudentLocal(hubMatch, crew.id, r2Id, true).ok).toBe(true);
  });

  it('auto-distribui equilibradamente no lobby e gerencia aluno + controles de sala', () => {
    let hub = createInitialHubState();
    hub = createRoom(hub, 'Equipe 2').hub!;
    const [r1Id, r2Id] = hub.roomOrder;

    // Coloca 12 alunos em r1 e 4 em r2 (total 16 -> distribuídos em 8 e 8)
    hub.rooms[r1Id] = populateDemoPlayers(hub.rooms[r1Id], 12).state!;
    for (const nm of ['AlunoExtra1', 'AlunoExtra2', 'AlunoExtra3', 'AlunoExtra4']) {
      hub.rooms[r2Id] = joinRoom(hub.rooms[r2Id], nm).state!;
    }

    const dist = autoDistributeLocal(hub);
    expect(dist.ok).toBe(true);
    expect(dist.hub!.rooms[r1Id].players).toHaveLength(8);
    expect(dist.hub!.rooms[r2Id].players).toHaveLength(8);

    const targetPlayer = dist.hub!.rooms[r1Id].players[0];
    let nextHub = manageStudentLocal(dist.hub!, targetPlayer.id, 'rename', { name: 'Ana Renomeada' }).hub!;
    nextHub = manageStudentLocal(nextHub, targetPlayer.id, 'set_absent', { isAbsent: true }).hub!;
    expect(nextHub.rooms[r1Id].players[0].name).toBe('Ana Renomeada');
    expect(nextHub.rooms[r1Id].players[0].isAbsent).toBe(true);

    nextHub = manageStudentLocal(nextHub, targetPlayer.id, 'replace', {
      newName: 'Lucas Novo',
      mode: 'restart',
    }).hub!;
    expect(nextHub.rooms[r1Id].players[0].name).toBe('Lucas Novo');
    expect(nextHub.rooms[r1Id].players[0].isAbsent).toBe(false);

    nextHub = roomControlLocal(nextHub, r1Id, 'pause').hub!;
    nextHub = roomControlLocal(nextHub, r1Id, 'lock_join').hub!;
    nextHub = roomControlLocal(nextHub, r1Id, 'hide_code').hub!;
    expect(nextHub.rooms[r1Id].isPaused).toBe(true);
    expect(nextHub.rooms[r1Id].joinLocked).toBe(true);
    expect(nextHub.rooms[r1Id].codeHidden).toBe(true);
  });
});
