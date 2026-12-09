import { useState } from 'react';
import { KeyRound, Lock, LogOut, ShieldCheck, X } from 'lucide-react';
import {
  TeacherAuthStatus,
  enrollTeacherTotp,
  signInTeacherWithEmail,
  signOutAccount,
  verifyTeacherTotp,
} from '../services/supabaseClient';

interface TeacherAuthModalProps {
  status: TeacherAuthStatus;
  onStatusChange: (next: TeacherAuthStatus) => void;
  onClose: () => void;
}

export function TeacherAuthModal({
  status,
  onStatusChange,
  onClose,
}: TeacherAuthModalProps) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [mfaCode, setMfaCode] = useState('');
  const [enrolledData, setEnrolledData] = useState<{
    factorId: string;
    qrCodeSvg: string;
    secret: string;
  } | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      const next = await signInTeacherWithEmail(email, password);
      onStatusChange(next);
      if (next.isTeacher && !next.needsMfaChallenge) {
        setInfoMsg('Login docente autenticado.');
        onClose();
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Falha no login.');
    } finally {
      setLoading(false);
    }
  }

  async function handleStartMfaEnroll() {
    setLoading(true);
    setErrorMsg(null);
    try {
      const enrolled = await enrollTeacherTotp();
      setEnrolledData(enrolled);
      setInfoMsg('Escaneie o QR Code no seu autenticador e digite o código de 6 dígitos.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao ativar MFA TOTP.');
    } finally {
      setLoading(false);
    }
  }

  async function handleVerifyTotp(e: React.FormEvent, factorId: string) {
    e.preventDefault();
    setLoading(true);
    setErrorMsg(null);
    try {
      await verifyTeacherTotp(factorId, mfaCode);
      setEnrolledData(null);
      setMfaCode('');
      onStatusChange({
        ...status,
        aal: 'aal2',
        needsMfaChallenge: false,
        verifiedTotpFactorId: factorId,
      });
      setInfoMsg('Verificação em duas etapas (MFA TOTP) confirmada!');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Código TOTP inválido.');
    } finally {
      setLoading(false);
    }
  }

  async function handleLogout() {
    setLoading(true);
    try {
      await signOutAccount();
      onStatusChange({
        user: null,
        isTeacher: false,
        aal: null,
        needsMfaChallenge: false,
        verifiedTotpFactorId: null,
      });
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true">
      <div className="modal-panel" style={{ maxWidth: 480 }}>
        <div className="card-header">
          <h2 className="card-title">
            <Lock size={18} color="#00E5FF" /> Área do Professor (Supabase Auth)
          </h2>
          <button type="button" className="btn btn-sm" onClick={onClose}>
            <X size={16} /> Fechar
          </button>
        </div>

        {!status.isTeacher ? (
          <form onSubmit={handleLogin} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <p style={{ margin: 0, fontSize: '0.88rem', color: '#A5B4D4' }}>
              Entre com seu e-mail e senha de professor para criar salas, iniciar partidas e abrir o Telão. Alunos não usam esta tela: entram direto pelo código da equipe.
            </p>
            <div className="field">
              <label htmlFor="teacher-email">E-mail do professor</label>
              <input
                id="teacher-email"
                type="email"
                className="input"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="professor@escola.gov.br"
              />
            </div>
            <div className="field">
              <label htmlFor="teacher-password">Senha</label>
              <input
                id="teacher-password"
                type="password"
                className="input"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
            <button type="submit" className="btn btn-primary" disabled={loading}>
              {loading ? 'Autenticando...' : 'Entrar como Professor'}
            </button>
          </form>
        ) : status.needsMfaChallenge && status.verifiedTotpFactorId ? (
          <form
            onSubmit={(e) => handleVerifyTotp(e, status.verifiedTotpFactorId!)}
            style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
          >
            <div className="alert-banner info">
              <KeyRound size={18} />
              <span>Digite o código de 6 dígitos do seu aplicativo autenticador (MFA TOTP).</span>
            </div>
            <div className="field">
              <label htmlFor="mfa-challenge-code">Código TOTP (6 dígitos)</label>
              <input
                id="mfa-challenge-code"
                className="input tabular"
                inputMode="numeric"
                maxLength={6}
                required
                value={mfaCode}
                onChange={(e) => setMfaCode(e.target.value)}
              />
            </div>
            <button type="submit" className="btn btn-success" disabled={loading}>
              {loading ? 'Verificando...' : 'Confirmar 2ª Etapa'}
            </button>
          </form>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className="alert-banner success">
              <ShieldCheck size={18} />
              <div>
                <strong>Sessão Docente Ativa:</strong> {status.user?.email}
                <div style={{ fontSize: '0.8rem' }}>
                  Nível MFA: <strong>{status.aal === 'aal2' ? '2 etapas (TOTP ativo)' : '1 etapa (senha)'}</strong>
                </div>
              </div>
            </div>

            {!status.verifiedTotpFactorId && !enrolledData && (
              <button
                type="button"
                className="btn btn-warning"
                disabled={loading}
                onClick={handleStartMfaEnroll}
              >
                <KeyRound size={16} /> Ativar Verificação em Duas Etapas (TOTP gratuito)
              </button>
            )}

            {enrolledData && (
              <form
                onSubmit={(e) => handleVerifyTotp(e, enrolledData.factorId)}
                style={{ display: 'flex', flexDirection: 'column', gap: 10 }}
              >
                <div style={{ background: '#FFFFFF', padding: 10, borderRadius: 10, alignSelf: 'center' }}>
                  <img src={enrolledData.qrCodeSvg} alt="QR Code MFA TOTP" width={160} height={160} />
                </div>
                <div style={{ fontSize: '0.78rem', color: '#A5B4D4', textAlign: 'center' }}>
                  Chave manual: <code className="tabular">{enrolledData.secret}</code>
                </div>
                <div className="field">
                  <label htmlFor="mfa-enroll-code">Código de 6 dígitos para confirmar</label>
                  <input
                    id="mfa-enroll-code"
                    className="input tabular"
                    inputMode="numeric"
                    maxLength={6}
                    required
                    value={mfaCode}
                    onChange={(e) => setMfaCode(e.target.value)}
                  />
                </div>
                <button type="submit" className="btn btn-success" disabled={loading}>
                  {loading ? 'Verificando...' : 'Ativar MFA TOTP'}
                </button>
              </form>
            )}

            <button type="button" className="btn btn-danger btn-sm" disabled={loading} onClick={handleLogout}>
              <LogOut size={15} /> Sair da Conta Docente
            </button>
          </div>
        )}

        {infoMsg && (
          <div className="alert-banner success" style={{ marginTop: 12 }}>
            <span>{infoMsg}</span>
          </div>
        )}
        {errorMsg && (
          <div className="alert-banner danger" style={{ marginTop: 12 }}>
            <span>{errorMsg}</span>
          </div>
        )}
      </div>
    </div>
  );
}
