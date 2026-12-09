/**
 * Sincronização compacta de posição por setor via Broadcast privado.
 * Regra de ouro: NUNCA incluir `role` nem dados secretos no payload de posição.
 */

export const MAX_EXTRAPOLATION_MS = 180;

export interface SectorPositionPacket {
  p: string; // playerId
  x: number; // coordenada X inteira (quantizada)
  y: number; // coordenada Y inteira (quantizada)
  f: -1 | 1; // direção visual horizontal (-1 esquerda, 1 direita)
  m: 0 | 1; // em movimento (1) ou parado (0)
  t: number; // timestamp em ms
}

export function buildQuantizedPositionPacket(
  playerId: string,
  x: number,
  y: number,
  facing: -1 | 1,
  moving: boolean,
  nowMs = Date.now(),
): SectorPositionPacket {
  return {
    p: playerId,
    x: Math.round(x),
    y: Math.round(y),
    f: facing === -1 ? -1 : 1,
    m: moving ? 1 : 0,
    t: Math.round(nowMs),
  };
}

/**
 * Whitelist estrita: descarta qualquer propriedade inesperada (especialmente `role`, `secret`, etc.).
 */
export function sanitizePositionPayload(raw: unknown): SectorPositionPacket | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if ('role' in obj || 'secrets' in obj) {
    // Rejeita defensivamente qualquer pacote malformado que contenha campos secretos
    return null;
  }
  if (typeof obj.p !== 'string' || obj.p.length === 0 || obj.p.length > 64) return null;
  if (typeof obj.x !== 'number' || !Number.isFinite(obj.x)) return null;
  if (typeof obj.y !== 'number' || !Number.isFinite(obj.y)) return null;
  if (typeof obj.t !== 'number' || !Number.isFinite(obj.t)) return null;

  return {
    p: obj.p,
    x: Math.max(0, Math.min(2000, Math.round(obj.x))),
    y: Math.max(0, Math.min(1400, Math.round(obj.y))),
    f: obj.f === -1 ? -1 : 1,
    m: obj.m === 1 ? 1 : 0,
    t: Math.round(obj.t),
  };
}

/**
 * Taxa adaptativa por ocupação do setor para proteger o teto gratuito de 2M msgs/mês e 100 msg/s:
 * - Sozinho no setor (<=1): não transmite posição (Infinity)
 * - 2–3 jogadores no setor: ~3 Hz (333 ms)
 * - 4–6 jogadores no setor: ~1.5 Hz (667 ms)
 * - 7+ jogadores no setor: 1 Hz (1000 ms)
 */
export function computeBroadcastIntervalMs(sectorOccupancy: number): number {
  if (sectorOccupancy <= 1) return Number.POSITIVE_INFINITY;
  if (sectorOccupancy <= 3) return 333;
  if (sectorOccupancy <= 6) return 667;
  return 1000;
}

export interface RemoteMotionTrack {
  prev: SectorPositionPacket;
  curr: SectorPositionPacket;
  receivedAt: number;
}

export function interpolateRemotePosition(
  track: RemoteMotionTrack,
  nowMs: number,
): { x: number; y: number; facing: -1 | 1; moving: boolean } {
  const { prev, curr, receivedAt } = track;
  if (curr.m === 0) {
    return { x: curr.x, y: curr.y, facing: curr.f, moving: false };
  }

  const span = Math.max(80, Math.min(600, curr.t - prev.t || 250));
  const elapsed = Math.max(0, nowMs - receivedAt);
  const clampedElapsed = Math.min(elapsed, span + MAX_EXTRAPOLATION_MS);
  const alpha = Math.max(0, Math.min(1 + MAX_EXTRAPOLATION_MS / span, clampedElapsed / span));

  const ix = prev.x + (curr.x - prev.x) * alpha;
  const iy = prev.y + (curr.y - prev.y) * alpha;
  return {
    x: ix,
    y: iy,
    facing: curr.f,
    moving: elapsed <= span + MAX_EXTRAPOLATION_MS,
  };
}
