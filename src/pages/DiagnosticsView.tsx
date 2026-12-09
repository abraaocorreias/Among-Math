import { useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { FreeTierUsageCard } from '../components/FreeTierUsageCard';
import {
  DiagnosticProbeResult,
  probeSupabaseDiagnostics,
} from '../services/remoteMatchService';
import { isSupabaseConfigured } from '../services/supabaseClient';

interface DiagnosticsViewProps {
  onBack: () => void;
  economyMode?: boolean;
  onToggleEconomyMode?: (next: boolean) => Promise<void> | void;
  activeRoomsCount?: number;
  activePlayersCount?: number;
}

export function DiagnosticsView({
  onBack,
  economyMode = false,
  onToggleEconomyMode,
  activeRoomsCount,
  activePlayersCount,
}: DiagnosticsViewProps) {
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<DiagnosticProbeResult | null>(null);

  async function runDiagnostics() {
    setRunning(true);
    try {
      const res = await probeSupabaseDiagnostics();
      setResult(res);
    } finally {
      setRunning(false);
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">
              <Activity size={18} color="#00E5FF" /> Diagnóstico do Ambiente (Professor)
            </h2>
            <p style={{ margin: '4px 0 0', color: '#A5B4D4', fontSize: '0.88rem' }}>
              Verifica conectividade, login anônimo, RLS de canais privados e schema sem exibir segredos ou chaves.
            </p>
          </div>
          <button type="button" className="btn btn-sm" onClick={onBack}>
            <ArrowLeft size={14} /> Voltar
          </button>
        </div>

        {!isSupabaseConfigured ? (
          <div className="alert-banner warning">
            <AlertTriangle size={16} />
            <span>
              <strong>Modo local (sem Supabase configurado):</strong> defina{' '}
              <code>VITE_SUPABASE_URL</code> e <code>VITE_SUPABASE_ANON_KEY</code> no <code>.env</code> (local) ou nos
              Secrets do GitHub para habilitar o diagnóstico remoto.
            </span>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <button
              type="button"
              className="btn btn-primary"
              disabled={running}
              onClick={() => void runDiagnostics()}
            >
              <RefreshCw size={15} /> {running ? 'Executando testes...' : 'Rodar Diagnóstico Completo'}
            </button>

            {result && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div className={`alert-banner ${result.reachable ? 'info' : 'danger'}`}>
                  {result.reachable ? <CheckCircle2 size={16} /> : <AlertTriangle size={16} />}
                  <span>
                    <strong>1. Supabase alcançável:</strong>{' '}
                    {result.reachable
                      ? `OK (${result.latencyMs ?? 0} ms em public.healthcheck)`
                      : `Falhou (${result.healthcheckError ?? 'projeto pausado ou URL inválida'})`}
                  </span>
                </div>

                <div className={`alert-banner ${result.anonymousAuthOk ? 'info' : 'warning'}`}>
                  {result.anonymousAuthOk ? <CheckCircle2 size={16} /> : <AlertTriangle size={16} />}
                  <span>
                    <strong>2. Login anônimo dos alunos:</strong>{' '}
                    {result.anonymousAuthOk
                      ? 'OK (sessão anônima ativa/permitida)'
                      : result.anonymousRateLimited
                        ? 'LIMITE 429 ATINGIDO NO IP ATUAL! Vá em Supabase Dashboard → Authentication → Rate Limits → Anonymous sign-ins e aumente para 120–150/h, ou libere a turma em ondas de ~15 alunos.'
                        : `Falhou (${result.anonymousError ?? 'verifique se Anonymous Sign-Ins está ativo no Supabase'})`}
                  </span>
                </div>

                <div className={`alert-banner ${result.realtimeChannelOk ? 'info' : 'danger'}`}>
                  <ShieldCheck size={16} />
                  <span>
                    <strong>3. Canais privados Realtime (RLS):</strong>{' '}
                    {result.realtimeChannelOk
                      ? `OK (${result.realtimeError ?? 'assinatura autorizada'})`
                      : `FALHA (${result.realtimeError ?? 'verifique migration 0001'})`}
                  </span>
                </div>

                <div className={`alert-banner ${result.schemaOk ? 'info' : 'warning'}`}>
                  {result.schemaOk ? <CheckCircle2 size={16} /> : <AlertTriangle size={16} />}
                  <span>
                    <strong>4. Versão / integridade do schema:</strong>{' '}
                    {result.schemaOk
                      ? `OK (28 arestas de sector_edges carregadas)`
                      : `Pendente (sector_edges retornou ${result.schemaEdgesCount ?? 'erro'} em vez de 28 — rode bundle_for_sql_editor.sql)`}
                  </span>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      <FreeTierUsageCard
        economyMode={economyMode}
        onToggleEconomyMode={onToggleEconomyMode ?? (() => {})}
        activeRoomsCount={activeRoomsCount}
        activePlayersCount={activePlayersCount}
      />
    </div>
  );
}
