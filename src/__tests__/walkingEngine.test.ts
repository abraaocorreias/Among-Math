import { describe, expect, it } from 'vitest';
import {
  MAX_EXTRAPOLATION_MS,
  buildQuantizedPositionPacket,
  computeBroadcastIntervalMs,
  estimatePeakRealtimeMsgPerSec,
  interpolateRemotePosition,
  isRealtimePressureError,
  sanitizePositionPayload,
} from '../game/positionSync';
import {
  WORLD_OBSTACLES,
  WORLD_SECTORS,
  getSectorAtPoint,
  moveWithCollision,
  resolveCircleRectCollision,
} from '../game/skeldWorld';
import { soundEngine } from '../services/soundEngine';

describe('Modo Andar 2D: Colisão, Setores, Sincronização e Áudio', () => {
  it('bloqueia atravessar parede/vazio quando vivo e permite quando fantasma', () => {
    const startX = WORLD_SECTORS.reator.x + 12;
    const startY = WORLD_SECTORS.reator.cy;
    const obs = WORLD_OBSTACLES.find((o) => o.sectorId === 'cafeteria')!;

    // Vivo colide com mesa central da Cafeteria
    const hit = resolveCircleRectCollision(obs.x + 2, obs.y + obs.height / 2, 18, obs);
    expect(hit.collided).toBe(true);
    expect(hit.x).toBeLessThanOrEqual(obs.x);

    // Vivo tentando sair pela borda esquerda do Reator é bloqueado na parede
    const blockedWall = moveWithCollision(startX, startY, -50, 0, 18, false);
    expect(blockedWall.x).toBeGreaterThanOrEqual(WORLD_SECTORS.reator.x);

    // Fantasma atravessa livremente para o vazio externo respeitando apenas borda do mundo
    const ghostMove = moveWithCollision(startX, startY, -50, 0, 18, true);
    expect(ghostMove.x).toBeLessThan(WORLD_SECTORS.reator.x);
  });

  it('detecta transição de portal apenas ao entrar na área interna de outro setor', () => {
    const inCafeteria = getSectorAtPoint(
      WORLD_SECTORS.cafeteria.cx,
      WORLD_SECTORS.cafeteria.cy,
      'cafeteria',
    );
    expect(inCafeteria).toBe('cafeteria');

    const movedToMotores = getSectorAtPoint(
      WORLD_SECTORS.motores.cx,
      WORLD_SECTORS.motores.cy,
      'cafeteria',
    );
    expect(movedToMotores).toBe('motores');
  });

  it('aplica taxa adaptativa anti-pico por ocupação/economia e teto de extrapolação na interpolação', () => {
    expect(computeBroadcastIntervalMs(1)).toBe(Number.POSITIVE_INFINITY);
    expect(computeBroadcastIntervalMs(2)).toBe(800);
    expect(computeBroadcastIntervalMs(5)).toBe(1500);
    expect(computeBroadcastIntervalMs(6)).toBe(Number.POSITIVE_INFINITY);
    // Modo Economia
    expect(computeBroadcastIntervalMs(2, true)).toBe(1500);
    expect(computeBroadcastIntervalMs(4, true)).toBe(Number.POSITIVE_INFINITY);

    const p1 = buildQuantizedPositionPacket('p1', 100, 100, 1, true, 1000);
    const p2 = buildQuantizedPositionPacket('p1', 200, 100, 1, true, 1200);
    const interpMid = interpolateRemotePosition(
      { prev: p1, curr: p2, receivedAt: 1000 },
      1100,
    );
    expect(interpMid.x).toBeGreaterThan(100);
    expect(interpMid.x).toBeLessThan(200);

    // Após muito tempo sem pacote novo, congela no teto MAX_EXTRAPOLATION_MS e evita teleporte infinito
    const interpCapped = interpolateRemotePosition(
      { prev: p1, curr: p2, receivedAt: 1000 },
      1000 + 200 + MAX_EXTRAPOLATION_MS + 5000,
    );
    const maxExpectedX = 100 + (200 - 100) * ((200 + MAX_EXTRAPOLATION_MS) / 200);
    expect(interpCapped.x).toBeLessThanOrEqual(maxExpectedX + 0.01);
    expect(interpCapped.moving).toBe(false);
  });

  it('rejeita payloads de posição que tentem transportar role ou dados secretos', () => {
    const clean = sanitizePositionPayload({ p: 'abc', x: 123.4, y: 456.8, f: -1, m: 1, t: 9999 });
    expect(clean).toEqual({ p: 'abc', x: 123, y: 457, f: -1, m: 1, t: 9999 });
    expect('role' in clean!).toBe(false);

    const tainted = sanitizePositionPayload({
      p: 'abc',
      x: 100,
      y: 100,
      f: 1,
      m: 1,
      t: 9999,
      role: 'impostor',
    });
    expect(tainted).toBeNull();
  });

  it('mantém controle independente de mudo e volume no motor Web Audio', () => {
    soundEngine.setVolume(0.4);
    expect(soundEngine.getSettings().volume).toBe(0.4);
    soundEngine.setMuted(true);
    expect(soundEngine.getSettings().muted).toBe(true);
    soundEngine.setMuted(false);
    expect(soundEngine.getSettings().muted).toBe(false);
  });

  it('mantém pico Realtime <= 60% do limite de 100 msg/s e detecta erros de pressão para fallback', () => {
    const padrao = estimatePeakRealtimeMsgPerSec({
      rooms: 4,
      playersPerRoom: 12,
      economyMode: false,
      graphMode: false,
    });
    const economia = estimatePeakRealtimeMsgPerSec({
      rooms: 4,
      playersPerRoom: 12,
      economyMode: true,
      graphMode: false,
    });
    const grafo = estimatePeakRealtimeMsgPerSec({
      rooms: 4,
      playersPerRoom: 12,
      economyMode: false,
      graphMode: true,
    });

    expect(padrao.totalPeakMsgSec).toBeLessThanOrEqual(60);
    expect(padrao.pctOf100Limit).toBeLessThanOrEqual(60);
    expect(economia.totalPeakMsgSec).toBeLessThanOrEqual(25);
    expect(grafo.totalPeakMsgSec).toBeLessThanOrEqual(15);

    expect(isRealtimePressureError('CHANNEL_ERROR')).toBe(true);
    expect(isRealtimePressureError('TIMED_OUT')).toBe(true);
    expect(isRealtimePressureError('CLOSED', new Error('tenant_events: too_many_messages'))).toBe(true);
    expect(isRealtimePressureError('SUBSCRIBED')).toBe(false);
  });
});
