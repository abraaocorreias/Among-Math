import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  computeBackoffMs,
  createCoalescedRunner,
  createLatestOnlyGate,
  pickTickLeader,
  tickIntervalMs,
} from '../services/syncResilience';

describe('createCoalescedRunner (anti-cascata de snapshots)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('agrupa uma rajada de 12 eventos em 1 única chamada', async () => {
    const task = vi.fn(async () => undefined);
    const runner = createCoalescedRunner(task, { debounceMs: 250, jitterMs: 600, random: () => 0.5 });
    for (let i = 0; i < 12; i++) runner.request();
    await vi.advanceTimersByTimeAsync(249 + 300);
    expect(task).toHaveBeenCalledTimes(0);
    await vi.advanceTimersByTimeAsync(2);
    expect(task).toHaveBeenCalledTimes(1);
  });

  it('nunca roda em paralelo e reexecuta uma vez se ficou "sujo" durante a chamada', async () => {
    let release: () => void = () => undefined;
    let inFlight = 0;
    let maxInFlight = 0;
    const task = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          inFlight += 1;
          maxInFlight = Math.max(maxInFlight, inFlight);
          release = () => {
            inFlight -= 1;
            resolve();
          };
        }),
    );
    const runner = createCoalescedRunner(task, { debounceMs: 100, jitterMs: 0 });
    runner.request(true);
    expect(task).toHaveBeenCalledTimes(1);
    runner.request();
    runner.request(true);
    runner.request();
    release();
    await vi.advanceTimersByTimeAsync(101);
    expect(task).toHaveBeenCalledTimes(2);
    release();
    await vi.advanceTimersByTimeAsync(500);
    expect(task).toHaveBeenCalledTimes(2);
    expect(maxInFlight).toBe(1);
  });

  it('retryAfter agenda nova tentativa e dispose cancela tudo', async () => {
    const task = vi.fn(async () => undefined);
    const runner = createCoalescedRunner(task, { debounceMs: 0, jitterMs: 0 });
    runner.retryAfter(2000);
    await vi.advanceTimersByTimeAsync(1999);
    expect(task).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(task).toHaveBeenCalledTimes(1);
    runner.retryAfter(1000);
    runner.dispose();
    await vi.advanceTimersByTimeAsync(5000);
    expect(task).toHaveBeenCalledTimes(1);
  });

  it('continua vivo mesmo se a tarefa lançar erro', async () => {
    const task = vi.fn(async () => {
      throw new Error('HTTP 522');
    });
    const runner = createCoalescedRunner(task, { debounceMs: 10, jitterMs: 0 });
    runner.request();
    await vi.advanceTimersByTimeAsync(11);
    runner.request();
    await vi.advanceTimersByTimeAsync(11);
    expect(task).toHaveBeenCalledTimes(2);
  });
});

describe('computeBackoffMs', () => {
  it('cresce exponencialmente e respeita o teto', () => {
    const mid = () => 0.5; // jitter neutro (×1.0)
    expect(computeBackoffMs(0, 1000, 15_000, mid)).toBe(1000);
    expect(computeBackoffMs(1, 1000, 15_000, mid)).toBe(2000);
    expect(computeBackoffMs(3, 1000, 15_000, mid)).toBe(8000);
    expect(computeBackoffMs(10, 1000, 15_000, mid)).toBe(15_000);
    expect(computeBackoffMs(10, 1000, 15_000, () => 1)).toBe(15_000);
    expect(computeBackoffMs(0, 1000, 15_000, () => 0)).toBe(800);
  });
});

describe('líder do tick_room_phase', () => {
  it('elege o menor playerId online, de forma determinística em todos os clientes', () => {
    expect(pickTickLeader(['c', 'a', 'b'])).toBe('a');
    expect(pickTickLeader(['b', 'c', 'a'])).toBe('a');
    expect(pickTickLeader([])).toBeNull();
  });

  it('líder chama a cada 15–20s; demais apenas 90–120s como rede de segurança', () => {
    const online = ['p2', 'p1', 'p3'];
    expect(tickIntervalMs('p1', online, () => 0)).toBe(15_000);
    expect(tickIntervalMs('p1', online, () => 0.999)).toBeLessThan(20_000);
    expect(tickIntervalMs('p2', online, () => 0)).toBe(90_000);
    expect(tickIntervalMs(null, [], () => 0)).toBe(20_000);
  });

  it('com 12 alunos, a carga de tick cai para menos de 1/4 do modelo "todos a cada 15–20s"', () => {
    const online = Array.from({ length: 12 }, (_, i) => `p${String(i).padStart(2, '0')}`);
    const perMinute = online.reduce((acc, id) => acc + 60_000 / tickIntervalMs(id, online, () => 0.5), 0);
    const before = 12 * (60_000 / 17_500);
    expect(perMinute).toBeLessThan(before / 4);
  });
});

describe('createLatestOnlyGate (snapshots fora de ordem)', () => {
  it('descarta resposta antiga que chega depois de uma mais nova', () => {
    const gate = createLatestOnlyGate();
    const t1 = gate.begin();
    const t2 = gate.begin();
    expect(gate.tryApply(t2)).toBe(true);
    expect(gate.tryApply(t1)).toBe(false);
    const t3 = gate.begin();
    expect(gate.tryApply(t3)).toBe(true);
  });
});
