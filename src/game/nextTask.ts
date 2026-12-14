import { SKELD_SECTORS } from '../data/skeldMap';
import { RoomSectorId, TaskDefinition } from '../types/game';

export interface NextTaskHint {
  task: TaskDefinition;
  /** Corredores até o setor da task (0 = você já está lá). */
  distance: number;
  /** Primeiro setor vizinho no caminho mais curto (null se já está no setor). */
  nextStepSectorId: RoomSectorId | null;
}

/** BFS no grafo de corredores: distância e primeiro passo para cada setor. */
export function routeFrom(
  from: RoomSectorId,
): Map<RoomSectorId, { distance: number; firstStep: RoomSectorId | null }> {
  const out = new Map<RoomSectorId, { distance: number; firstStep: RoomSectorId | null }>();
  out.set(from, { distance: 0, firstStep: null });
  const queue: RoomSectorId[] = [from];
  while (queue.length) {
    const cur = queue.shift()!;
    const curInfo = out.get(cur)!;
    for (const nb of SKELD_SECTORS[cur].neighbors) {
      if (out.has(nb)) continue;
      out.set(nb, { distance: curInfo.distance + 1, firstStep: curInfo.firstStep ?? nb });
      queue.push(nb);
    }
  }
  return out;
}

/**
 * Próxima task sugerida: a pendente mais próxima pelo grafo de corredores
 * (empate: ordem da missão). Usada no indicador visual do mapa e do HUD.
 */
export function pickNextTask(
  tasks: TaskDefinition[],
  done: Set<string>,
  currentSectorId: RoomSectorId,
): NextTaskHint | null {
  const route = routeFrom(currentSectorId);
  let best: NextTaskHint | null = null;
  for (const task of tasks) {
    if (done.has(task.id)) continue;
    const info = route.get(task.sectorId);
    if (!info) continue;
    if (!best || info.distance < best.distance) {
      best = { task, distance: info.distance, nextStepSectorId: info.firstStep };
    }
  }
  return best;
}
