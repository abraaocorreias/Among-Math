import { describe, expect, it } from 'vitest';
import {
  advanceMeetingToVoting,
  attemptElimination,
  castVote,
  completeTask,
  createInitialHubState,
  createRoom,
  finalizeVoting,
  finishRoleReveal,
  movePlayerToSector,
  populateDemoPlayers,
  resumeAfterEjection,
  sendMeetingChat,
  startMatch,
  startMeeting,
  updateRoomConfig,
} from '../engine/localMatchEngine';

describe('Motor local de múltiplas salas e regras de partida', () => {
  it('mantém até 4 salas independentes e trava criação na 5ª', () => {
    let hub = createInitialHubState();
    expect(hub.roomOrder).toHaveLength(1);
    hub = createRoom(hub, 'Equipe 2').hub!;
    hub = createRoom(hub, 'Equipe 3').hub!;
    hub = createRoom(hub, 'Equipe 4').hub!;
    expect(hub.roomOrder).toHaveLength(4);
    const fifth = createRoom(hub, 'Equipe 5');
    expect(fifth.ok).toBe(false);
  });

  it('executa fluxo de partida: papéis secretos, disfarce do impostor, fantasma, eliminação e reunião', () => {
    let hub = createInitialHubState();
    const roomId = hub.roomOrder[0];
    let room = hub.rooms[roomId];

    room = populateDemoPlayers(room, 8).state!;
    room = updateRoomConfig(room, { missionModule: 'aula1', impostorCount: 2 }).state!;

    const baseTime = 1_700_000_000_000;
    room = startMatch(room, baseTime).state!;
    expect(room.phase).toBe('role_reveal');
    room = finishRoleReveal(room);
    expect(room.phase).toBe('playing');

    const impostors = room.players.filter((p) => room.secrets[p.id].role === 'impostor');
    const crewmates = room.players.filter((p) => room.secrets[p.id].role === 'crewmate');
    expect(impostors).toHaveLength(2);
    expect(crewmates).toHaveLength(6);

    // Impostor completa tarefa em modo disfarce: NÃO avança barra real
    const impDisguise = completeTask(
      room,
      impostors[0].id,
      'cafeteria_combustivel',
      baseTime + 5000,
    );
    expect(impDisguise.ok).toBe(true);
    room = impDisguise.state!;
    expect(room.completedTaskBlocks).toBe(0);

    // Imunidade inicial impede kill antes de 20s
    const earlyKill = attemptElimination(
      room,
      impostors[0].id,
      crewmates[0].id,
      baseTime + 10_000,
    );
    expect(earlyKill.ok).toBe(false);

    // Após 25s, move para Motores e elimina lá
    room = movePlayerToSector(room, impostors[0].id, 'motores').state!;
    room = movePlayerToSector(room, crewmates[0].id, 'motores').state!;
    const validKill = attemptElimination(
      room,
      impostors[0].id,
      crewmates[0].id,
      baseTime + 25_000,
    );
    expect(validKill.ok).toBe(true);
    room = validKill.state!;
    expect(room.bodies).toHaveLength(1);
    const ghostVictim = room.players.find((p) => p.id === crewmates[0].id)!;
    expect(ghostVictim.status).toBe('ghost');

    // Fantasma continua resolvendo tarefa e avançando a barra real
    const ghostTask = completeTask(
      room,
      ghostVictim.id,
      'motores_abastecer',
      baseTime + 26_000,
    );
    expect(ghostTask.ok).toBe(true);
    room = ghostTask.state!;
    expect(room.creditedPlayerTasks).toContain(`${ghostVictim.id}:motores_abastecer`);

    // Outro tripulante vai até Motores e reporta o corpo
    room = movePlayerToSector(room, crewmates[1].id, 'motores').state!;
    const report = startMeeting(
      room,
      crewmates[1].id,
      'body_report',
      room.bodies[0].id,
      baseTime + 27_000,
    );
    expect(report.ok).toBe(true);
    room = report.state!;
    expect(room.phase).toBe('meeting_discussion');

    // Rate-limit de chat (3s) e bloqueio de fantasma
    expect(sendMeetingChat(room, ghostVictim.id, 'Oi', baseTime + 27_500).ok).toBe(false);
    const msg1 = sendMeetingChat(room, crewmates[1].id, 'Vi na sala!', baseTime + 28_000);
    expect(msg1.ok).toBe(true);
    room = msg1.state!;
    expect(sendMeetingChat(room, crewmates[1].id, 'Spam!', baseTime + 29_000).ok).toBe(false);

    // Avança para votação e ejeta o impostor
    room = advanceMeetingToVoting(room);
    for (const c of crewmates.slice(1)) {
      room = castVote(room, c.id, impostors[0].id).state!;
    }
    room = finalizeVoting(room, baseTime + 35_000).state!;
    expect(room.phase).toBe('ejection');
    expect(room.meeting?.ejectionResult?.ejectedPlayerId).toBe(impostors[0].id);

    room = resumeAfterEjection(room, baseTime + 36_000);
    expect(room.phase).toBe('playing');
  });
});
