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
 * - Modo Padrão:
 *   - <= 1: Infinity (silêncio sozinho)
 *   - 2–3: 800 ms (1,25 Hz)
 *   - 4–5: 1500 ms (0,67 Hz)
 *   - >= 6: Infinity (pausa automática anti-pico em setores lotados como a Cafeteria inicial)
 * - Modo Economia:
 *   - <= 1: Infinity
 *   - 2–3: 1500 ms (0,67 Hz)
 *   - >= 4: Infinity
 */
export function computeBroadcastIntervalMs(
  sectorOccupancy: number,
  economyMode = false,
): number {
  if (sectorOccupancy <= 1) return Number.POSITIVE_INFINITY;
  if (economyMode) {
    return sectorOccupancy <= 3 ? 1500 : Number.POSITIVE_INFINITY;
  }
  if (sectorOccupancy <= 3) return 800;
  if (sectorOccupancy <= 5) return 1500;
  return Number.POSITIVE_INFINITY;
}

export function isRealtimePressureError(status: string, err?: unknown): boolean {
  const errStr = err instanceof Error ? err.message : String(err ?? '');
  if (
    /too_many_messages|too_many_connections|too_many_joins|tenant_events|rate.?limit|429|RealtimeDisabledForTenant/i.test(
      errStr,
    )
  ) {
    return true;
  }
  return status === 'CHANNEL_ERROR' || status === 'TIMED_OUT';
}

export interface PeakRealtimeEstimate {
  positionPeakMsgSec: number;
  roomEventsPeakMsgSec: number;
  telaoPeakMsgSec: number;
  totalPeakMsgSec: number;
  pctOf100Limit: number;
}

/**
 * Estima o PICO de mensagens/segundo (entregas/fan-out, regra oficial Supabase Realtime: 100 msg/s).
 * Considera a pausa automática em aglomerações (>= 6 no padrão, >= 4 no economia) e 50% em movimento ativo.
 */
export function estimatePeakRealtimeMsgPerSec(opts: {
  rooms: number;
  playersPerRoom: number;
  economyMode: boolean;
  graphMode: boolean;
}): PeakRealtimeEstimate {
  const rooms = Math.max(0, opts.rooms);
  const players = Math.max(0, opts.playersPerRoom);
  if (rooms === 0 || players === 0) {
    return {
      positionPeakMsgSec: 0,
      roomEventsPeakMsgSec: 0,
      telaoPeakMsgSec: 0,
      totalPeakMsgSec: 0,
      pctOf100Limit: 0,
    };
  }

  let positionPeakMsgSec = 0;
  if (!opts.graphMode && players >= 2) {
    // Em 1 sala de 12 jogadores espalhados por 9 setores, ~50% movem ao mesmo tempo em 1–2 subgrupos de 2–3
    const activeFactor = Math.min(1, players / 12);
    if (opts.economyMode) {
      // 0,67 Hz, pausa >= 4 -> ~4 entregas/s por sala ativa
      positionPeakMsgSec = Math.round(rooms * 4 * activeFactor);
    } else {
      // 1,25 Hz em 2–3 jogadores, 0,67 Hz em 4–5, pausa >= 6 -> ~9,5 entregas/s por sala ativa
      positionPeakMsgSec = Math.round(rooms * 9.5 * activeFactor);
    }
  }

  const roomEventsPeakMsgSec = Number(
    (rooms * (opts.economyMode ? 1.0 : 2.5) * Math.min(1, players / 12)).toFixed(1),
  );
  const telaoPeakMsgSec = opts.economyMode ? 0.2 : 0.35;
  const totalPeakMsgSec = Number(
    (positionPeakMsgSec + roomEventsPeakMsgSec + telaoPeakMsgSec).toFixed(1),
  );

  return {
    positionPeakMsgSec,
    roomEventsPeakMsgSec,
    telaoPeakMsgSec,
    totalPeakMsgSec,
    pctOf100Limit: Math.round((totalPeakMsgSec / 100) * 100),
  };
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
