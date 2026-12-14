import { SKELD_CORRIDORS, SKELD_SECTORS } from '../data/skeldMap';
import { TASKS_CATALOG } from '../data/tasksCatalog';
import { BodyAlert, PlayerPublic, RoomSectorId } from '../types/game';

export const WORLD_WIDTH = 1600;
export const WORLD_HEIGHT = 960;
export const PLAYER_RADIUS = 18;
export const INTERACT_RANGE = 76;
export const ELIMINATE_RANGE = 92;

export interface WorldRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface WorldSectorBox extends WorldRect {
  id: RoomSectorId;
  name: string;
  shortName: string;
  cx: number;
  cy: number;
}

export interface WorldObstacle extends WorldRect {
  sectorId: RoomSectorId;
  label: string;
}

export interface WorldInteractable {
  id: string;
  kind: 'task' | 'emergency_button' | 'sabotage_panel';
  sectorId: RoomSectorId;
  label: string;
  x: number;
  y: number;
  taskId?: string;
}

const SCALE_X = WORLD_WIDTH / 960;
const SCALE_Y = WORLD_HEIGHT / 540;

export const WORLD_SECTORS: Record<RoomSectorId, WorldSectorBox> = Object.fromEntries(
  Object.values(SKELD_SECTORS).map((s) => {
    const x = Math.round(s.x * SCALE_X);
    const y = Math.round(s.y * SCALE_Y);
    const width = Math.round(s.width * SCALE_X);
    const height = Math.round(s.height * SCALE_Y);
    return [
      s.id,
      {
        id: s.id,
        name: s.name,
        shortName: s.shortName,
        x,
        y,
        width,
        height,
        cx: Math.round(x + width / 2),
        cy: Math.round(y + height / 2),
      },
    ];
  }),
) as Record<RoomSectorId, WorldSectorBox>;

const CORRIDOR_WIDTH = 74;

/**
 * Conecta centros de setores adjacentes com corredores ortogonais em L (sem frestas),
 * garantindo 100% de aderência ao grafo SKELD_CORRIDORS e deslize suave em colisão AABB.
 */
export const WORLD_CORRIDOR_RECTS: Array<{
  from: RoomSectorId;
  to: RoomSectorId;
  rects: WorldRect[];
}> = SKELD_CORRIDORS.map(([fromId, toId]) => {
  const a = WORLD_SECTORS[fromId];
  const b = WORLD_SECTORS[toId];
  const half = CORRIDOR_WIDTH / 2;

  const hX = Math.min(a.cx, b.cx) - half;
  const hW = Math.abs(b.cx - a.cx) + CORRIDOR_WIDTH;
  const hY = a.cy - half;

  const vX = b.cx - half;
  const vY = Math.min(a.cy, b.cy) - half;
  const vH = Math.abs(b.cy - a.cy) + CORRIDOR_WIDTH;

  return {
    from: fromId,
    to: toId,
    rects: [
      { x: hX, y: hY, width: hW, height: CORRIDOR_WIDTH },
      { x: vX, y: vY, width: CORRIDOR_WIDTH, height: vH },
    ],
  };
});

export const WALKABLE_RECTS: WorldRect[] = [
  ...Object.values(WORLD_SECTORS).map((s) => ({
    x: s.x,
    y: s.y,
    width: s.width,
    height: s.height,
  })),
  ...WORLD_CORRIDOR_RECTS.flatMap((c) => c.rects),
];

/** Obstáculos internos sólidos para jogadores vivos (fantasmas atravessam) */
export const WORLD_OBSTACLES: WorldObstacle[] = [
  {
    sectorId: 'cafeteria',
    label: 'Mesa Central',
    x: WORLD_SECTORS.cafeteria.cx - 48,
    y: WORLD_SECTORS.cafeteria.cy - 28,
    width: 96,
    height: 56,
  },
  {
    sectorId: 'armazem',
    label: 'Caixote de Pilhas',
    x: WORLD_SECTORS.armazem.cx - 32,
    y: WORLD_SECTORS.armazem.cy - 24,
    width: 64,
    height: 48,
  },
  {
    sectorId: 'reator',
    label: 'Núcleo Paralelo',
    x: WORLD_SECTORS.reator.cx - 26,
    y: WORLD_SECTORS.reator.cy - 34,
    width: 52,
    height: 68,
  },
];

/** Zonas de interação fixas de tasks e botão de emergência distribuídas dentro dos setores */
export const WORLD_TASK_ZONES: WorldInteractable[] = (() => {
  const perSectorIndex: Partial<Record<RoomSectorId, number>> = {};
  const list: WorldInteractable[] = [];

  for (const task of Object.values(TASKS_CATALOG)) {
    const sector = WORLD_SECTORS[task.sectorId];
    const slot = perSectorIndex[task.sectorId] ?? 0;
    perSectorIndex[task.sectorId] = slot + 1;

    const offsets = [
      { dx: -0.24, dy: -0.26 },
      { dx: 0.24, dy: -0.26 },
      { dx: -0.24, dy: 0.26 },
      { dx: 0.24, dy: 0.26 },
    ];
    const off = offsets[slot % offsets.length];

    list.push({
      id: `task:${task.id}`,
      kind: 'task',
      sectorId: task.sectorId,
      taskId: task.id,
      label: task.title,
      x: Math.round(sector.cx + sector.width * off.dx),
      y: Math.round(sector.cy + sector.height * off.dy),
    });
  }

  list.push({
    id: 'emergency_button',
    kind: 'emergency_button',
    sectorId: 'cafeteria',
    label: 'Botão de Reunião de Emergência',
    x: WORLD_SECTORS.cafeteria.cx,
    y: WORLD_SECTORS.cafeteria.cy - 68,
  });

  return list;
})();

export function isPointInsideRect(x: number, y: number, rect: WorldRect): boolean {
  return x >= rect.x && x <= rect.x + rect.width && y >= rect.y && y <= rect.y + rect.height;
}

export function isPointWalkable(x: number, y: number, isGhost: boolean): boolean {
  if (x < PLAYER_RADIUS || x > WORLD_WIDTH - PLAYER_RADIUS) return false;
  if (y < PLAYER_RADIUS || y > WORLD_HEIGHT - PLAYER_RADIUS) return false;
  if (isGhost) return true;

  return WALKABLE_RECTS.some((r) => isPointInsideRect(x, y, r));
}

export function resolveCircleRectCollision(
  cx: number,
  cy: number,
  radius: number,
  rect: WorldRect,
): { x: number; y: number; collided: boolean } {
  const nearestX = Math.max(rect.x, Math.min(cx, rect.x + rect.width));
  const nearestY = Math.max(rect.y, Math.min(cy, rect.y + rect.height));
  const dx = cx - nearestX;
  const dy = cy - nearestY;
  const distSq = dx * dx + dy * dy;

  if (distSq >= radius * radius) {
    return { x: cx, y: cy, collided: false };
  }

  const dist = Math.sqrt(distSq);
  if (dist > 0.0001) {
    const overlap = radius - dist;
    return {
      x: cx + (dx / dist) * overlap,
      y: cy + (dy / dist) * overlap,
      collided: true,
    };
  }

  // Centro exatamente dentro do retângulo: empurra pela menor saída
  const leftPen = cx - rect.x;
  const rightPen = rect.x + rect.width - cx;
  const topPen = cy - rect.y;
  const bottomPen = rect.y + rect.height - cy;
  const minPen = Math.min(leftPen, rightPen, topPen, bottomPen);
  if (minPen === leftPen) return { x: rect.x - radius, y: cy, collided: true };
  if (minPen === rightPen) return { x: rect.x + rect.width + radius, y: cy, collided: true };
  if (minPen === topPen) return { x: cx, y: rect.y - radius, collided: true };
  return { x: cx, y: rect.y + rect.height + radius, collided: true };
}

export function moveWithCollision(
  x: number,
  y: number,
  dx: number,
  dy: number,
  radius = PLAYER_RADIUS,
  isGhost = false,
): { x: number; y: number } {
  let nextX = Math.max(radius, Math.min(WORLD_WIDTH - radius, x + dx));
  let nextY = Math.max(radius, Math.min(WORLD_HEIGHT - radius, y + dy));

  if (isGhost) {
    return { x: nextX, y: nextY };
  }

  // Resolve separadamente X e Y para deslizar suavemente ao longo de portas e paredes
  if (!isPointWalkable(nextX, y, false)) {
    nextX = x;
  }
  if (!isPointWalkable(nextX, nextY, false)) {
    nextY = y;
  }

  for (const obs of WORLD_OBSTACLES) {
    const resolved = resolveCircleRectCollision(nextX, nextY, radius, obs);
    if (resolved.collided && isPointWalkable(resolved.x, resolved.y, false)) {
      nextX = resolved.x;
      nextY = resolved.y;
    }
  }

  return { x: nextX, y: nextY };
}

/**
 * Histerese de setor: só muda de setor quando o jogador entra na área interna de outro setor,
 * evitando oscilações na travessia dos corredores.
 */
export function getSectorAtPoint(
  x: number,
  y: number,
  fallbackSector: RoomSectorId,
): RoomSectorId {
  const currentRect = WORLD_SECTORS[fallbackSector];
  if (isPointInsideRect(x, y, currentRect)) {
    return fallbackSector;
  }
  for (const sector of Object.values(WORLD_SECTORS)) {
    if (isPointInsideRect(x, y, sector)) {
      return sector.id;
    }
  }
  return fallbackSector;
}

export function getSpawnPointForSector(
  sectorId: RoomSectorId,
  slotIndex = 0,
): { x: number; y: number } {
  const s = WORLD_SECTORS[sectorId];
  const angle = (slotIndex % 8) * (Math.PI / 4);
  const offsetR = sectorId === 'cafeteria' ? 76 : 46;
  const candidateX = Math.round(s.cx + Math.cos(angle) * offsetR);
  const candidateY = Math.round(s.cy + Math.sin(angle) * offsetR);

  if (isPointWalkable(candidateX, candidateY, false)) {
    return { x: candidateX, y: candidateY };
  }
  return { x: s.cx, y: s.cy };
}

/**
 * Posição do corpo no mapa: vários corpos no mesmo setor ficam espalhados
 * (slots ímpares do anel de spawn) em vez de empilhados no mesmo ponto.
 */
export function getBodyPoint(body: BodyAlert, bodies: BodyAlert[]): { x: number; y: number } {
  const sameSector = bodies.filter((b) => b.sectorId === body.sectorId);
  const idx = Math.max(0, sameSector.findIndex((b) => b.id === body.id));
  return getSpawnPointForSector(body.sectorId, 1 + idx * 3);
}

/** Onde fica o painel de emergência de um setor: ponto andável, longe das tasks. */
export function getEmergencyPanelPoint(sectorId: RoomSectorId): { x: number; y: number } {
  const s = WORLD_SECTORS[sectorId];
  const candidates = [
    { x: s.cx, y: s.y + 44 },
    { x: s.x + 44, y: s.cy },
    { x: s.x + s.width - 44, y: s.cy },
    { x: s.cx, y: s.y + s.height - 44 },
    { x: s.cx, y: s.cy },
  ];
  const farFromTasks = (p: { x: number; y: number }) =>
    WORLD_TASK_ZONES.every((z) => z.sectorId !== sectorId || Math.hypot(z.x - p.x, z.y - p.y) >= 56);
  return (
    candidates.find((p) => isPointWalkable(p.x, p.y, false) && farFromTasks(p)) ??
    candidates.find((p) => isPointWalkable(p.x, p.y, false)) ??
    { x: s.cx, y: s.cy }
  );
}

export function findNearbyInteractable(params: {
  x: number;
  y: number;
  sectorId: RoomSectorId;
  assignedTaskIds: string[];
  doneTaskIds: Set<string>;
  /** Setores com painel de emergência AINDA não reparado (Modo Emergência). */
  emergencySectorIds?: RoomSectorId[];
  canCallEmergency: boolean;
}): WorldInteractable | null {
  const { x, y, sectorId, assignedTaskIds, doneTaskIds, emergencySectorIds, canCallEmergency } = params;

  if (emergencySectorIds?.includes(sectorId)) {
    const p = getEmergencyPanelPoint(sectorId);
    if (Math.hypot(x - p.x, y - p.y) <= INTERACT_RANGE + 20) {
      return {
        id: 'sabotage_panel',
        kind: 'sabotage_panel',
        sectorId,
        label: 'Reparo de emergência!',
        x: p.x,
        y: p.y,
      };
    }
  }

  let best: WorldInteractable | null = null;
  let bestDist = INTERACT_RANGE;

  for (const zone of WORLD_TASK_ZONES) {
    if (zone.kind === 'task') {
      if (!zone.taskId) continue;
      if (!assignedTaskIds.includes(zone.taskId)) continue;
      if (doneTaskIds.has(zone.taskId)) continue;
    } else if (zone.kind === 'emergency_button' && !canCallEmergency) {
      continue;
    }

    const d = Math.hypot(x - zone.x, y - zone.y);
    if (d <= bestDist) {
      bestDist = d;
      best = zone;
    }
  }

  return best;
}

export function findNearbyBody(
  x: number,
  y: number,
  bodies: BodyAlert[],
  getBodyPos: (b: BodyAlert) => { x: number; y: number },
): BodyAlert | null {
  let closest: BodyAlert | null = null;
  let minD = INTERACT_RANGE + 14;
  for (const b of bodies) {
    const pos = getBodyPos(b);
    const d = Math.hypot(x - pos.x, y - pos.y);
    if (d <= minD) {
      minD = d;
      closest = b;
    }
  }
  return closest;
}

export function findNearbyKillTarget(
  x: number,
  y: number,
  sectorId: RoomSectorId,
  selfId: string,
  players: PlayerPublic[],
  getPlayerPos: (p: PlayerPublic, idx: number) => { x: number; y: number },
): PlayerPublic | null {
  let best: PlayerPublic | null = null;
  let minD = ELIMINATE_RANGE;
  players.forEach((p, idx) => {
    if (p.id === selfId || p.status !== 'alive' || p.sectorId !== sectorId) return;
    const pos = getPlayerPos(p, idx);
    const d = Math.hypot(x - pos.x, y - pos.y);
    if (d <= minD) {
      minD = d;
      best = p;
    }
  });
  return best;
}
