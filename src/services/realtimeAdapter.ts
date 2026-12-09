import { RealtimeChannel } from '@supabase/supabase-js';
import { getSupabaseClient } from './supabaseClient';
import {
  SectorPositionPacket,
  buildQuantizedPositionPacket,
  isRealtimePressureError,
  sanitizePositionPayload,
} from '../game/positionSync';
import { ConnectionStatus, RoomSectorId } from '../types/game';

export const MOVE_DEBOUNCE_MS = 600;
export const TELAO_THROTTLE_MS = 3000;
export const TELAO_THROTTLE_ECONOMY_MS = 5000;

/**
 * Sincronizador de relógio com o Postgres para evitar drift/clock skew nos Chromebooks.
 */
export class ClockSync {
  private offsetMs = 0;

  sync(serverNowMs: number): void {
    if (Number.isFinite(serverNowMs) && serverNowMs > 0) {
      this.offsetMs = serverNowMs - Date.now();
    }
  }

  now(): number {
    return Date.now() + this.offsetMs;
  }

  remainingSeconds(endsAtMs: number | null | undefined): number {
    if (!endsAtMs) return 0;
    return Math.max(0, Math.ceil((endsAtMs - this.now()) / 1000));
  }
}

export interface RoomBroadcastMove {
  playerId: string;
  sectorId: RoomSectorId;
}

export interface RoomBroadcastVotePing {
  playerId: string;
}

export interface RoomRealtimeHandlers {
  onStatusChange: (status: ConnectionStatus) => void;
  onOnlinePlayerIdsChange: (onlineIds: string[]) => void;
  onMoveBroadcast: (payload: RoomBroadcastMove) => void;
  onVotePingBroadcast: (payload: RoomBroadcastVotePing) => void;
  onChatBroadcast: () => void;
  onCriticalChange: () => void;
  onPressureFallback?: (reason: string) => void;
}

/**
 * Assina canal privado `room:<roomId>` (autorizado por RLS em `realtime.messages`):
 * - Presence enxuto: apenas `{ playerId, onlineAt }`
 * - Broadcast `{ self: false }`: movimento discreto, chat e ping de voto
 * - postgres_changes seletivo: apenas `rooms`, `bodies`, `sabotages`, `meetings`
 */
export function subscribePrivateRoomChannel(
  roomId: string,
  playerId: string | null,
  handlers: RoomRealtimeHandlers,
): () => void {
  const client = getSupabaseClient();
  const topic = `room:${roomId}`;

  const channel: RealtimeChannel = client.channel(topic, {
    config: {
      private: true,
      broadcast: { self: false },
      presence: { key: playerId ?? 'observer' },
    },
  });

  channel
    .on('presence', { event: 'sync' }, () => {
      const state = channel.presenceState<{ playerId?: string }>();
      const onlineIds: string[] = [];
      for (const entries of Object.values(state)) {
        for (const entry of entries) {
          if (entry.playerId) onlineIds.push(entry.playerId);
        }
      }
      handlers.onOnlinePlayerIdsChange(onlineIds);
    })
    .on('broadcast', { event: 'move_sector' }, ({ payload }) => {
      if (payload && typeof payload.playerId === 'string' && typeof payload.sectorId === 'string') {
        handlers.onMoveBroadcast(payload as RoomBroadcastMove);
      }
    })
    .on('broadcast', { event: 'vote_cast' }, ({ payload }) => {
      if (payload && typeof payload.playerId === 'string') {
        handlers.onVotePingBroadcast(payload as RoomBroadcastVotePing);
      }
    })
    .on('broadcast', { event: 'chat_ping' }, () => {
      handlers.onChatBroadcast();
    })
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'rooms', filter: `id=eq.${roomId}` },
      () => handlers.onCriticalChange(),
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'bodies', filter: `room_id=eq.${roomId}` },
      () => handlers.onCriticalChange(),
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'sabotages', filter: `room_id=eq.${roomId}` },
      () => handlers.onCriticalChange(),
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'meetings', filter: `room_id=eq.${roomId}` },
      () => handlers.onCriticalChange(),
    );

  let disposed = false;
  let pressureHits = 0;
  let pressureWindowStart = 0;

  channel.subscribe(async (status, err) => {
    if (disposed) return;
    if (status === 'SUBSCRIBED') {
      pressureHits = 0;
      handlers.onStatusChange('online');
      if (playerId) {
        await channel.track({ playerId, onlineAt: new Date().toISOString() });
      }
    } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
      handlers.onStatusChange('reconnecting');
      const now = Date.now();
      if (now - pressureWindowStart > 30_000) {
        pressureWindowStart = now;
        pressureHits = 0;
      }
      pressureHits += 1;
      const explicitQuotaErr = Boolean(err) && isRealtimePressureError(status, err);
      if (explicitQuotaErr || pressureHits >= 2) {
        handlers.onPressureFallback?.(
          'Oscilação ou limite de mensagens no Realtime detectado; alternando para Modo Grafo econômico.',
        );
      }
    } else if (status === 'CLOSED') {
      handlers.onStatusChange(navigator.onLine ? 'reconnecting' : 'offline');
    }
  });

  const handleResume = () => {
    if (document.visibilityState === 'visible' && navigator.onLine) {
      handlers.onCriticalChange();
    }
  };
  const handleOffline = () => handlers.onStatusChange('offline');
  const handleOnline = () => {
    handlers.onStatusChange('reconnecting');
    handlers.onCriticalChange();
  };

  document.addEventListener('visibilitychange', handleResume);
  window.addEventListener('online', handleOnline);
  window.addEventListener('offline', handleOffline);

  return () => {
    disposed = true;
    document.removeEventListener('visibilitychange', handleResume);
    window.removeEventListener('online', handleOnline);
    window.removeEventListener('offline', handleOffline);
    void client.removeChannel(channel);
  };
}

/**
 * Emite Broadcast efêmero na sala já assinada (sem passar pelo WAL do Postgres).
 */
export async function emitRoomBroadcast(
  roomId: string,
  event: 'move_sector' | 'vote_cast' | 'chat_ping',
  payload: Record<string, unknown>,
): Promise<void> {
  const client = getSupabaseClient();
  const topic = `room:${roomId}`;
  const existing = client.getChannels().find((c) => c.topic === `realtime:${topic}`);
  if (existing) {
    await existing.send({ type: 'broadcast', event, payload });
  }
}

/**
 * Canal único agregado do Telão do professor (`telao:<hubId>`, 1 WebSocket para até 4 salas).
 * Aplica throttle de no máximo 1 atualização agregada a cada 2s (TELAO_THROTTLE_MS),
 * disparando imediatamente em eventos críticos (reunião, sabotagem, vitória).
 */
export function subscribeTeacherTelaoChannel(
  hubId: string,
  onSummaryDirty: () => void,
  onStatusChange?: (status: ConnectionStatus) => void,
  economyMode = false,
): () => void {
  const client = getSupabaseClient();
  const throttleMs = economyMode ? TELAO_THROTTLE_ECONOMY_MS : TELAO_THROTTLE_MS;
  let disposed = false;
  let lastTriggerAt = 0;
  let pendingTimer: number | null = null;

  const scheduleUpdate = (immediate = false) => {
    const now = Date.now();
    if (immediate || now - lastTriggerAt >= throttleMs) {
      if (pendingTimer !== null) {
        window.clearTimeout(pendingTimer);
        pendingTimer = null;
      }
      lastTriggerAt = now;
      onSummaryDirty();
      return;
    }
    if (pendingTimer === null) {
      const waitMs = throttleMs - (now - lastTriggerAt);
      pendingTimer = window.setTimeout(() => {
        pendingTimer = null;
        lastTriggerAt = Date.now();
        onSummaryDirty();
      }, waitMs);
    }
  };

  const channel = client
    .channel(`telao:${hubId}`, { config: { private: true } })
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'rooms', filter: `hub_id=eq.${hubId}` },
      (payload) => {
        const nextRow = payload.new as { phase?: string; winner?: string | null } | undefined;
        const critical =
          nextRow?.phase === 'ended' ||
          nextRow?.phase === 'meeting_discussion' ||
          nextRow?.phase === 'meeting_voting' ||
          Boolean(nextRow?.winner);
        scheduleUpdate(critical);
      },
    )
    .subscribe((status) => {
      if (disposed) return;
      if (status === 'SUBSCRIBED') {
        onStatusChange?.('online');
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        onStatusChange?.('reconnecting');
      } else if (status === 'CLOSED') {
        onStatusChange?.(navigator.onLine ? 'reconnecting' : 'offline');
      }
    });

  const handleResume = () => {
    if (document.visibilityState === 'visible' && navigator.onLine) {
      scheduleUpdate(true);
    }
  };
  const handleOnline = () => {
    onStatusChange?.('reconnecting');
    scheduleUpdate(true);
  };
  const handleOffline = () => {
    onStatusChange?.('offline');
  };

  document.addEventListener('visibilitychange', handleResume);
  window.addEventListener('online', handleOnline);
  window.addEventListener('offline', handleOffline);

  return () => {
    disposed = true;
    if (pendingTimer !== null) window.clearTimeout(pendingTimer);
    document.removeEventListener('visibilitychange', handleResume);
    window.removeEventListener('online', handleOnline);
    window.removeEventListener('offline', handleOffline);
    void client.removeChannel(channel);
  };
}

/**
 * Canal efêmero de posição POR SETOR (`room:<roomId>:sector:<sectorId>`):
 * - Autorizado pela RLS de `realtime.messages` (`0001_schema_and_rls.sql`).
 * - Assina apenas o setor onde o jogador está (desinscreve ao sair do setor).
 * - Nunca transmite `role` nem dados secretos no payload.
 */
export function subscribeSectorPositionChannel(
  roomId: string,
  sectorId: RoomSectorId,
  myPlayerId: string,
  onPosition: (packet: SectorPositionPacket) => void,
  onPressureFallback?: (reason: string) => void,
): {
  sendPosition: (x: number, y: number, facing: -1 | 1, moving: boolean) => void;
  unsubscribe: () => void;
} {
  const client = getSupabaseClient();
  const topic = `room:${roomId}:sector:${sectorId}`;
  let subscribed = false;

  const channel = client
    .channel(topic, {
      config: {
        private: true,
        broadcast: { self: false },
      },
    })
    .on('broadcast', { event: 'pos' }, ({ payload }) => {
      const clean = sanitizePositionPayload(payload);
      if (clean && clean.p !== myPlayerId) {
        onPosition(clean);
      }
    })
    .subscribe((status, err) => {
      subscribed = status === 'SUBSCRIBED';
      if (isRealtimePressureError(status, err)) {
        subscribed = false;
        void client.removeChannel(channel);
        onPressureFallback?.(
          'Canal de posição do setor desconectou ou atingiu limite; Modo Grafo ativado automaticamente.',
        );
      }
    });

  return {
    sendPosition(x, y, facing, moving) {
      if (!subscribed) return;
      const pkt = buildQuantizedPositionPacket(myPlayerId, x, y, facing, moving);
      void channel
        .send({
          type: 'broadcast',
          event: 'pos',
          payload: pkt,
        })
        .catch((sendErr) => {
          if (isRealtimePressureError('CHANNEL_ERROR', sendErr)) {
            subscribed = false;
            void client.removeChannel(channel);
            onPressureFallback?.(
              'Falha ao enviar posição em tempo real; Modo Grafo ativado automaticamente.',
            );
          }
        });
    },
    unsubscribe() {
      subscribed = false;
      void client.removeChannel(channel);
    },
  };
}
