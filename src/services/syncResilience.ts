/**
 * Utilitários de resiliência de sincronização para a sala de aula (Supabase Free / Nano).
 *
 * - `createCoalescedRunner`: agrupa rajadas de eventos (postgres_changes, chat, retomada de aba)
 *   em UMA chamada de snapshot, com jitter para não sincronizar 12 alunos no mesmo milissegundo,
 *   e nunca roda duas chamadas em paralelo (single-flight + reexecução final se ficou "sujo").
 * - `computeBackoffMs`: espera exponencial com teto e jitter para reconexão.
 * - `pickTickLeader`: elege UM cliente por sala para chamar `tick_room_phase`.
 * - `createLatestOnlyGate`: descarta respostas de snapshot que chegam fora de ordem.
 */

export interface CoalescedRunnerOptions {
  /** Espera mínima após o 1º evento da rajada antes de executar. */
  debounceMs: number;
  /** Jitter aleatório adicional (0..jitterMs) para espalhar a carga entre alunos. */
  jitterMs: number;
  random?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

export interface CoalescedRunner {
  /** Pede uma execução. `immediate` pula debounce/jitter (ex.: ação do próprio aluno). */
  request: (immediate?: boolean) => void;
  /** Agenda uma nova tentativa após `delayMs` (ex.: backoff depois de erro de rede). */
  retryAfter: (delayMs: number) => void;
  dispose: () => void;
}

export function createCoalescedRunner(
  task: () => Promise<void>,
  options: CoalescedRunnerOptions,
): CoalescedRunner {
  const random = options.random ?? Math.random;
  const setTimer = options.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const clearTimer =
    options.clearTimer ?? ((handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>));

  let timer: unknown = null;
  let running = false;
  let dirty = false;
  let disposed = false;

  const run = async () => {
    timer = null;
    if (disposed) return;
    if (running) {
      dirty = true;
      return;
    }
    running = true;
    dirty = false;
    try {
      await task();
    } catch {
      // A própria tarefa decide como reagir a erros; o runner apenas segue vivo.
    } finally {
      running = false;
    }
    if (dirty && !disposed) {
      dirty = false;
      schedule(options.debounceMs);
    }
  };

  const schedule = (ms: number) => {
    if (disposed) return;
    if (running) {
      dirty = true;
      return;
    }
    if (timer !== null) return; // já existe execução agendada: a rajada é absorvida
    timer = setTimer(() => void run(), Math.max(0, ms));
  };

  return {
    request(immediate = false) {
      if (immediate) {
        if (timer !== null) {
          clearTimer(timer);
          timer = null;
        }
        if (running) {
          dirty = true;
          return;
        }
        void run();
        return;
      }
      schedule(options.debounceMs + Math.floor(random() * options.jitterMs));
    },
    retryAfter(delayMs: number) {
      schedule(delayMs);
    },
    dispose() {
      disposed = true;
      if (timer !== null) clearTimer(timer);
      timer = null;
    },
  };
}

/** Backoff exponencial com teto e jitter de ±20%: 1s, 2s, 4s, 8s, 15s, 15s... */
export function computeBackoffMs(
  attempt: number,
  baseMs = 1000,
  maxMs = 15_000,
  random: () => number = Math.random,
): number {
  const safeAttempt = Math.max(0, Math.floor(attempt));
  const raw = Math.min(maxMs, baseMs * 2 ** safeAttempt);
  const jitter = 0.8 + random() * 0.4;
  return Math.round(Math.min(maxMs, raw * jitter));
}

/**
 * Elege o líder do tick: menor `playerId` entre os jogadores online (Presence).
 * Retorna `null` quando ainda não há informação de Presence (todos usam ritmo moderado de 20–30s).
 */
export function pickTickLeader(onlinePlayerIds: readonly string[]): string | null {
  if (onlinePlayerIds.length === 0) return null;
  return [...onlinePlayerIds].sort()[0] ?? null;
}

/**
 * Intervalo do tick para este cliente: o líder chama a cada 15–20s;
 * os demais só a cada 90–120s como rede de segurança (se o líder dormir/cair antes de o
 * Presence removê-lo; depois disso outro aluno vira líder automaticamente).
 */
export function tickIntervalMs(
  myPlayerId: string | null,
  onlinePlayerIds: readonly string[],
  random: () => number = Math.random,
): number {
  const leader = pickTickLeader(onlinePlayerIds);
  // Sem Presence (ainda sincronizando ou canal caído): todos tickam em ritmo moderado.
  if (leader === null) return 20_000 + Math.floor(random() * 10_000);
  const isLeader = leader !== null && leader === myPlayerId;
  if (isLeader) return 15_000 + Math.floor(random() * 5_000);
  return 90_000 + Math.floor(random() * 30_000);
}

/** Portão "só a resposta mais recente vale": evita que um snapshot antigo sobrescreva um novo. */
export function createLatestOnlyGate() {
  let issued = 0;
  let applied = 0;
  return {
    begin(): number {
      issued += 1;
      return issued;
    },
    /** true se a resposta do ticket ainda pode ser aplicada (não há mais nova já aplicada). */
    tryApply(ticket: number): boolean {
      if (ticket < applied) return false;
      applied = ticket;
      return true;
    },
  };
}
