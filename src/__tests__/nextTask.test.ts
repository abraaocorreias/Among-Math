import { describe, expect, it } from 'vitest';
import { TASKS_CATALOG } from '../data/tasksCatalog';
import { pickNextTask, routeFrom } from '../game/nextTask';
import { SKELD_SECTORS } from '../data/skeldMap';
import { RoomSectorId } from '../types/game';

describe('indicador de próxima task', () => {
  it('BFS alcança todos os setores e o primeiro passo é vizinho', () => {
    const route = routeFrom('reator');
    expect(route.size).toBe(Object.keys(SKELD_SECTORS).length);
    for (const [sector, info] of route) {
      if (sector === 'reator') {
        expect(info).toEqual({ distance: 0, firstStep: null });
      } else {
        expect(SKELD_SECTORS.reator.neighbors).toContain(info.firstStep as RoomSectorId);
        expect(info.distance).toBeGreaterThan(0);
      }
    }
  });

  it('escolhe a pendente mais próxima e ignora as concluídas', () => {
    const tasks = Object.values(TASKS_CATALOG).filter((t) => t.quickStation);
    const here = tasks.find((t) => t.sectorId === 'cafeteria')!;
    const first = pickNextTask(tasks, new Set(), 'cafeteria');
    expect(first?.distance).toBe(0);
    expect(first?.task.sectorId).toBe('cafeteria');

    const doneHere = new Set(tasks.filter((t) => t.sectorId === 'cafeteria').map((t) => t.id));
    const next = pickNextTask(tasks, doneHere, 'cafeteria');
    expect(next?.task.id).not.toBe(here.id);
    expect(next?.distance).toBe(1);
    expect(SKELD_SECTORS.cafeteria.neighbors).toContain(next?.nextStepSectorId as RoomSectorId);
  });

  it('retorna null quando tudo está feito', () => {
    const tasks = Object.values(TASKS_CATALOG).slice(0, 3);
    expect(pickNextTask(tasks, new Set(tasks.map((t) => t.id)), 'reator')).toBeNull();
  });
});
