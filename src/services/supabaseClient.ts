import { createClient, SupabaseClient, User } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL?.trim() ?? '';
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim() ?? '';

export const isSupabaseConfigured =
  supabaseUrl.length > 0 && supabaseAnonKey.length > 0;

let cachedClient: SupabaseClient | null = null;

function withTimeout<T>(
  promise: PromiseLike<T>,
  ms: number,
  stepLabel: string,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(
        new Error(
          `Tempo esgotado em "${stepLabel}" (${Math.round(ms / 1000)}s). Verifique o sinal de internet e tente novamente.`,
        ),
      );
    }, ms);
    Promise.resolve(promise).then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

export function getSupabaseClient(): SupabaseClient {
  if (!isSupabaseConfigured) {
    throw new Error(
      'Supabase não configurado. Defina VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY.',
    );
  }
  if (!cachedClient) {
    cachedClient = createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
        // Evita deadlock do navigator.locks em Safari/Chrome mobile e recargas rápidas
        lock: async <R,>(_name: string, _acquireTimeout: number, fn: () => Promise<R>): Promise<R> =>
          fn(),
      },
      realtime: {
        params: {
          eventsPerSecond: 10,
        },
      },
    });
  }
  return cachedClient;
}

export function isRateLimitError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { status?: number; code?: string; message?: string };
  return (
    e.status === 429 ||
    e.code === 'over_request_rate_limit' ||
    (typeof e.message === 'string' &&
      e.message.toLowerCase().includes('rate limit'))
  );
}

export const ANONYMOUS_RETRY_DELAYS_MS = [1500, 3500, 7000] as const;

/**
 * Garante sessão anônima reutilizando a sessão já persistida no navegador
 * (economiza o limite padrão de 30 logins anônimos/hora/IP em redes Wi-Fi escolares)
 * e aplica backoff escalonado com jitter em caso de HTTP 429.
 */
export async function ensureAnonymousSession(
  onRateLimitRetry?: (attempt: number, waitMs: number) => void,
): Promise<User> {
  const client = getSupabaseClient();
  const { data: existing } = await withTimeout(
    client.auth.getSession(),
    10_000,
    'Verificar sessão anônima',
  );
  if (existing.session?.user) {
    return existing.session.user;
  }

  for (let attempt = 0; attempt <= ANONYMOUS_RETRY_DELAYS_MS.length; attempt++) {
    const { data, error } = await withTimeout(
      client.auth.signInAnonymously(),
      15_000,
      'Sessão anônima',
    );
    if (!error && data.user) {
      return data.user;
    }
    if (isRateLimitError(error) && attempt < ANONYMOUS_RETRY_DELAYS_MS.length) {
      const jitterMs = Math.floor(Math.random() * 1200);
      const waitMs = ANONYMOUS_RETRY_DELAYS_MS[attempt] + jitterMs;
      onRateLimitRetry?.(attempt + 1, waitMs);
      await new Promise((r) => setTimeout(r, waitMs));
      continue;
    }
    if (isRateLimitError(error)) {
      throw new Error(
        'Muitos alunos entraram juntos pelo mesmo Wi-Fi (limite por hora atingido). Aguarde alguns instantes ou peça ao professor para ampliar o limite de logins anônimos no Supabase.',
      );
    }
    throw new Error(error?.message ?? 'Falha ao iniciar sessão do aluno.');
  }

  throw new Error('Não foi possível autenticar a sessão anônima.');
}

export interface TeacherAuthStatus {
  user: User | null;
  isTeacher: boolean;
  aal: 'aal1' | 'aal2' | null;
  needsMfaChallenge: boolean;
  verifiedTotpFactorId: string | null;
}

export async function getTeacherAuthStatus(
  knownUser?: User | null,
  throwOnDenied = false,
): Promise<TeacherAuthStatus> {
  if (!isSupabaseConfigured) {
    return {
      user: null,
      isTeacher: false,
      aal: null,
      needsMfaChallenge: false,
      verifiedTotpFactorId: null,
    };
  }

  const client = getSupabaseClient();
  let user: User | null = knownUser ?? null;
  if (!user) {
    const { data: sessionData } = await withTimeout(
      client.auth.getSession(),
      10_000,
      'Verificar sessão',
    );
    user = sessionData.session?.user ?? null;
  }
  if (!user || user.is_anonymous) {
    return {
      user,
      isTeacher: false,
      aal: null,
      needsMfaChallenge: false,
      verifiedTotpFactorId: null,
    };
  }

  // Confirma no servidor que o usuário está na teacher_allowlist privada
  const { data: allowedTeacher, error: teacherCheckErr } = await withTimeout(
    client.rpc('is_authenticated_teacher'),
    20_000,
    'Verificar permissão docente',
  );
  if (teacherCheckErr || allowedTeacher !== true) {
    if (throwOnDenied) {
      throw new Error(
        teacherCheckErr
          ? `Erro ao verificar permissão: ${teacherCheckErr.message}`
          : 'Esta conta não está autorizada na teacher_allowlist.',
      );
    }
    return {
      user,
      isTeacher: false,
      aal: null,
      needsMfaChallenge: false,
      verifiedTotpFactorId: null,
    };
  }

  let aal: 'aal1' | 'aal2' = 'aal1';
  let needsMfaChallenge = false;
  let verifiedTotpFactorId: string | null = null;
  try {
    const [{ data: aalData }, { data: factorsData }] = await withTimeout(
      Promise.all([
        client.auth.mfa.getAuthenticatorAssuranceLevel(),
        client.auth.mfa.listFactors(),
      ]),
      8_000,
      'Verificar MFA',
    );
    const totpFactor = factorsData?.totp?.find((f) => f.status === 'verified') ?? null;
    aal = (aalData?.currentLevel as 'aal1' | 'aal2' | undefined) ?? 'aal1';
    needsMfaChallenge =
      Boolean(totpFactor) &&
      aalData?.currentLevel === 'aal1' &&
      aalData?.nextLevel === 'aal2';
    verifiedTotpFactorId = totpFactor?.id ?? null;
  } catch {
    // Fallback seguro caso o endpoint MFA oscile na rede escolar
  }

  return {
    user,
    isTeacher: true,
    aal,
    needsMfaChallenge,
    verifiedTotpFactorId,
  };
}

export async function signInTeacherWithEmail(
  email: string,
  password: string,
): Promise<TeacherAuthStatus> {
  const client = getSupabaseClient();
  const { data, error } = await withTimeout(
    client.auth.signInWithPassword({
      email: email.trim(),
      password,
    }),
    15_000,
    'Login do professor',
  );
  if (error) {
    throw new Error(error.message);
  }
  return getTeacherAuthStatus(data.user, true);
}

export async function enrollTeacherTotp(): Promise<{
  factorId: string;
  qrCodeSvg: string;
  secret: string;
}> {
  const client = getSupabaseClient();
  const { data, error } = await client.auth.mfa.enroll({
    factorType: 'totp',
    friendlyName: 'Professor Nave Skeld',
  });
  if (error || !data) {
    throw new Error(error?.message ?? 'Não foi possível iniciar o cadastro MFA.');
  }
  return {
    factorId: data.id,
    qrCodeSvg: data.totp.qr_code,
    secret: data.totp.secret,
  };
}

export async function verifyTeacherTotp(
  factorId: string,
  code: string,
): Promise<void> {
  const client = getSupabaseClient();
  const { data: challenge, error: chErr } = await client.auth.mfa.challenge({
    factorId,
  });
  if (chErr || !challenge) {
    throw new Error(chErr?.message ?? 'Falha ao criar desafio MFA.');
  }

  const { error: verErr } = await client.auth.mfa.verify({
    factorId,
    challengeId: challenge.id,
    code: code.trim(),
  });
  if (verErr) {
    throw new Error(verErr.message);
  }
}

export async function signOutAccount(): Promise<void> {
  if (!isSupabaseConfigured) return;
  const client = getSupabaseClient();
  await client.auth.signOut();
}
