import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Award,
  BookOpen,
  Eye,
  EyeOff,
  Flame,
  Maximize2,
  Minimize2,
  Music,
  Radio,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Trophy,
  Users,
  VolumeX,
  WifiOff,
} from 'lucide-react';
import { MODULE_METADATA } from '../data/tasksCatalog';
import { rankTelaoRooms, TelaoPublicSnapshot, TelaoRoomCardData } from '../engine/telaoScoring';
import { soundEngine } from '../services/soundEngine';
import { ConnectionStatus, MatchPhase } from '../types/game';

const TOPIC_GLYPH: Record<string, string> = {
  potenciacao: 'aⁿ',
  radiciacao: '√',
  proporcao: 'a:b',
  tales: '∥',
  integrada: '★',
  outros: '∑',
};

interface TelaoViewProps {
  snapshot: TelaoPublicSnapshot | null;
  connStatus: ConnectionStatus;
  lastUpdatedAt: number;
  reduceMotion: boolean;
  onBackHome: () => void;
  onRefresh: () => Promise<void> | void;
  onToggleRemoteMusic?: () => void;
}

const TEAM_EMBLEMS = ['🚀', '🛸', '🛰️', '☄️'] as const;

const PHASE_BADGE: Record<MatchPhase, { label: string; cls: string }> = {
  lobby: { label: 'Aguardando', cls: 'badge-info' },
  role_reveal: { label: 'Iniciando', cls: 'badge-info' },
  playing: { label: 'Jogando', cls: 'badge-success' },
  meeting_discussion: { label: 'Reunião', cls: 'badge-warning' },
  meeting_voting: { label: 'Votação', cls: 'badge-warning' },
  ejection: { label: 'Resultado', cls: 'badge-danger' },
  ended: { label: 'Encerrada', cls: 'badge-info' },
};

function formatSecondsLeft(expiresAt: number, now: number): string {
  const sec = Math.max(0, Math.ceil((expiresAt - now) / 1000));
  return `${sec}s`;
}

export function TelaoView({
  snapshot,
  connStatus,
  lastUpdatedAt,
  reduceMotion,
  onBackHome,
  onRefresh,
}: TelaoViewProps) {
  const [ambientOn, setAmbientOn] = useState(false);
  const [showBroadcast, setShowBroadcast] = useState(true);
  const [focusedRoomIdx, setFocusedRoomIdx] = useState<number | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [nowTick, setNowTick] = useState(() => Date.now());

  useEffect(() => {
    const t = window.setInterval(() => setNowTick(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);

  useEffect(() => {
    return () => {
      soundEngine.stopTelaoAmbient();
    };
  }, []);

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const toggleMusic = () => {
    soundEngine.unlockAudio();
    if (ambientOn) {
      soundEngine.stopTelaoAmbient();
      setAmbientOn(false);
    } else {
      soundEngine.startTelaoAmbient();
      setAmbientOn(true);
    }
  };

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      void document.documentElement.requestFullscreen?.();
    } else {
      void document.exitFullscreen?.();
    }
  };

  // Atalhos discretos do professor no teclado (M, F, B, 1..4, 0)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      const key = e.key.toLowerCase();
      if (key === 'm') {
        toggleMusic();
      } else if (key === 'f') {
        toggleFullscreen();
      } else if (key === 'b') {
        setShowBroadcast((v) => !v);
      } else if (key === '0') {
        setFocusedRoomIdx(null);
      } else if (key === '1' || key === '2' || key === '3' || key === '4') {
        const idx = Number(key) - 1;
        setFocusedRoomIdx((prev) => (prev === idx ? null : idx));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const rooms: TelaoRoomCardData[] = snapshot?.rooms ?? [];
  const ranked = useMemo(() => rankTelaoRooms(rooms, nowTick), [rooms, nowTick]);

  const visibleRooms = useMemo(() => {
    if (focusedRoomIdx !== null && rooms[focusedRoomIdx]) {
      return [{ room: rooms[focusedRoomIdx], originalIdx: focusedRoomIdx }];
    }
    return rooms.map((room, idx) => ({ room, originalIdx: idx }));
  }, [rooms, focusedRoomIdx]);

  const endedRooms = useMemo(() => rooms.filter((r) => r.phase === 'ended'), [rooms]);
  const allEnded = rooms.length > 0 && endedRooms.length === rooms.length;
  const secondsSinceUpdate = Math.max(0, Math.floor((nowTick - lastUpdatedAt) / 1000));

  return (
    <div
      className={`main-container telao-stage ${reduceMotion ? 'reduce-motion' : ''}`}
      style={{ maxWidth: 1680 }}
    >
      {/* Cabeçalho compacto de projetor */}
      <header className="card" style={{ padding: '12px 16px' }}>
        <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
          <div className="row" style={{ gap: 12 }}>
            <button type="button" className="btn btn-sm" onClick={onBackHome}>
              <ArrowLeft size={14} /> Sair do Telão
            </button>
            <div>
              <h1 style={{ margin: 0, fontSize: 'clamp(1.15rem, 1.8vw, 1.65rem)' }}>
                {snapshot?.title ?? 'Operação Nave Skeld — Painel Público do Telão'}
              </h1>
              <div className="muted-text" style={{ fontSize: '0.84rem' }}>
                Visão segura para projeção (zero papéis secretos, zero gabaritos) · Última atualização: há{' '}
                <strong style={{ fontVariantNumeric: 'tabular-nums' }}>{secondsSinceUpdate}s</strong>
              </div>
            </div>
          </div>

          <div className="command-actions-wrap">
            <button
              type="button"
              className={`btn btn-sm ${ambientOn ? 'btn-success' : ''}`}
              title="Atalho: tecla M"
              onClick={toggleMusic}
            >
              {ambientOn ? <Music size={14} /> : <VolumeX size={14} />}
              {ambientOn ? 'Música: ON (M)' : 'Música: OFF (M)'}
            </button>

            <button
              type="button"
              className="btn btn-sm"
              title="Atalho: tecla B"
              onClick={() => setShowBroadcast((v) => !v)}
            >
              {showBroadcast ? <Eye size={14} /> : <EyeOff size={14} />}
              Aviso (B)
            </button>

            {rooms.length > 1 && (
              <select
                className="input"
                aria-label="Modo foco no Telão"
                value={focusedRoomIdx === null ? 'all' : String(focusedRoomIdx)}
                onChange={(e) =>
                  setFocusedRoomIdx(e.target.value === 'all' ? null : Number(e.target.value))
                }
                style={{ width: 'auto', minWidth: 135, padding: '5px 8px', fontSize: '0.82rem' }}
              >
                <option value="all">Todas ({rooms.length}) [0]</option>
                {rooms.map((r, i) => (
                  <option key={r.roomId} value={String(i)}>
                    Foco: {r.label} [{i + 1}]
                  </option>
                ))}
              </select>
            )}

            <button
              type="button"
              className="btn btn-sm"
              title="Atalho: tecla F"
              onClick={toggleFullscreen}
            >
              {isFullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
              Tela Cheia (F)
            </button>

            <button type="button" className="btn btn-sm" onClick={() => void onRefresh()}>
              <RefreshCw size={14} /> Atualizar
            </button>
          </div>
        </div>
      </header>

      {/* Banner de Reconexão */}
      {connStatus !== 'online' && (
        <div
          className="card"
          role="status"
          style={{
            borderColor: '#FFD43B',
            background: 'rgba(255, 212, 59, 0.14)',
            padding: '10px 16px',
            display: 'flex',
            alignItems: 'center',
            gap: 10,
          }}
        >
          <WifiOff size={18} color="#FFD43B" />
          <strong style={{ fontSize: '1rem' }}>
            Reconectando o Telão ao servidor... os últimos dados públicos permanecem visíveis.
          </strong>
        </div>
      )}

      {/* Comunicado do Professor */}
      {showBroadcast && snapshot?.broadcast && (
        <div
          className="card"
          style={{
            borderColor: '#00E5FF',
            background: 'rgba(0, 229, 255, 0.12)',
            padding: '12px 18px',
            display: 'flex',
            alignItems: 'center',
            gap: 12,
          }}
        >
          <Radio size={20} color="#00E5FF" />
          <span style={{ fontSize: 'clamp(1rem, 1.4vw, 1.35rem)', fontWeight: 800 }}>
            AVISO DO PROFESSOR: {snapshot.broadcast.text}
          </span>
        </div>
      )}

      {/* 4 Cartões de Equipes Lado a Lado */}
      <section
        className={`telao-grid ${focusedRoomIdx !== null ? 'telao-focus-one' : ''}`}
        aria-label="Equipes no Telão"
      >
        {visibleRooms.length === 0 ? (
          <div className="card">
            <p className="muted-text" style={{ margin: 0 }}>
              Nenhuma sala ativa ainda. Crie salas no Hub ou no Painel do Professor.
            </p>
          </div>
        ) : (
          visibleRooms.map(({ room, originalIdx }) => {
            const pct =
              room.totalTaskBlocks > 0
                ? Math.round((room.completedTaskBlocks / room.totalTaskBlocks) * 100)
                : 0;
            const badge = room.activeSabotage
              ? { label: 'Sabotagem!', cls: 'badge-danger' }
              : room.isPaused
                ? { label: 'Pausada', cls: 'badge-warning' }
                : PHASE_BADGE[room.phase];
            const emblem = TEAM_EMBLEMS[originalIdx % TEAM_EMBLEMS.length];
            const patternClass = `telao-pattern-${originalIdx % 4}`;

            return (
              <article key={room.roomId} className={`telao-card ${patternClass}`}>
                <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
                  <div className="row" style={{ gap: 8 }}>
                    <span style={{ fontSize: '1.5rem' }} aria-hidden="true">
                      {emblem}
                    </span>
                    <div>
                      <h2 style={{ margin: 0, fontSize: 'clamp(1.1rem, 1.45vw, 1.4rem)' }}>
                        {room.label}
                      </h2>
                      <div className="muted-text" style={{ fontSize: '0.82rem' }}>
                        Cód: {room.codeHidden ? 'OCULTO' : room.code} ·{' '}
                        {MODULE_METADATA[room.missionModule].label}
                      </div>
                    </div>
                  </div>
                  <span className={`badge ${badge.cls}`} style={{ fontSize: '0.84rem' }}>
                    {badge.label}
                  </span>
                </div>

                {/* Progresso gigante das tasks */}
                <div>
                  <div
                    className="row"
                    style={{ justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 6 }}
                  >
                    <span className="telao-big-pct">{pct}%</span>
                    <span style={{ fontSize: '1rem', fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                      {room.completedTaskBlocks}/{room.totalTaskBlocks} tasks
                    </span>
                  </div>
                  <div className="telao-meter-track" aria-label={`Progresso de ${room.label}: ${pct}%`}>
                    <div
                      className="telao-meter-fill"
                      style={{
                        width: `${pct}%`,
                        background:
                          pct >= 100
                            ? '#A3FF4F'
                            : 'linear-gradient(90deg, #00E5FF 0%, #A3FF4F 100%)',
                      }}
                    />
                  </div>
                </div>

                {/* Sabotagem ativa */}
                {room.activeSabotage && (
                  <div
                    style={{
                      padding: '8px 10px',
                      borderRadius: 10,
                      background: 'rgba(255, 77, 109, 0.22)',
                      border: '1px solid #FF4D6D',
                      fontSize: '0.92rem',
                      fontWeight: 800,
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                    }}
                  >
                    <span>
                      <AlertTriangle size={15} style={{ verticalAlign: 'middle' }} />{' '}
                      {room.activeSabotage.title}
                    </span>
                    <span style={{ fontVariantNumeric: 'tabular-nums' }}>
                      {formatSecondsLeft(room.activeSabotage.expiresAt, nowTick)}
                    </span>
                  </div>
                )}

                {/* Contagens sem spoilers */}
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                    gap: 8,
                    fontSize: '0.88rem',
                  }}
                >
                  <div className="kpi-box" style={{ padding: '7px 9px' }}>
                    <span className="kpi-label">Tripulantes Vivos</span>
                    <span className="kpi-val" style={{ fontSize: '1.15rem', color: '#A3FF4F' }}>
                      <Users size={14} style={{ verticalAlign: 'middle' }} /> {room.livingCrewCount}
                    </span>
                  </div>
                  <div className="kpi-box" style={{ padding: '7px 9px' }}>
                    <span className="kpi-label">Impostores Restantes</span>
                    <span className="kpi-val" style={{ fontSize: '1.15rem', color: '#FF98AD' }}>
                      <ShieldAlert size={14} style={{ verticalAlign: 'middle' }} />{' '}
                      {room.impostorsRemaining}
                    </span>
                  </div>
                  <div className="kpi-box" style={{ padding: '7px 9px' }}>
                    <span className="kpi-label">Baixas / Ejeções</span>
                    <span className="kpi-val" style={{ fontSize: '1rem' }}>
                      {room.eliminatedCount} elim. · {room.ejectedCount} ejet.
                    </span>
                  </div>
                  <div className="kpi-box" style={{ padding: '7px 9px' }}>
                    <span className="kpi-label">Reuniões</span>
                    <span className="kpi-val" style={{ fontSize: '1rem' }}>
                      {room.meetingsHeld}
                    </span>
                  </div>
                </div>

                {room.phase === 'ended' && room.winner && (
                  <div
                    style={{
                      padding: '10px 12px',
                      borderRadius: 12,
                      border: `2px solid ${room.winner === 'crewmate' ? '#A3FF4F' : '#FF4D6D'}`,
                      background:
                        room.winner === 'crewmate'
                          ? 'rgba(163, 255, 79, 0.14)'
                          : 'rgba(255, 77, 109, 0.16)',
                      fontSize: '0.92rem',
                      fontWeight: 700,
                    }}
                  >
                    <Trophy size={15} style={{ verticalAlign: 'middle' }} /> Vitória:{' '}
                    {room.winner === 'crewmate' ? 'TRIPULAÇÃO' : 'IMPOSTORES'} —{' '}
                    {room.victoryReason ?? 'Partida concluída.'}
                  </div>
                )}
              </article>
            );
          })
        )}
      </section>

      {/* Ranking "Quem está mais perto de vencer" + Medidor de Ameaça */}
      <section className="card" aria-label="Ranking de Vitória e Ameaça">
        <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
          <h2 style={{ margin: 0, fontSize: '1.15rem', display: 'flex', alignItems: 'center', gap: 8 }}>
            <Award size={19} color="#FFD43B" /> Quem está mais perto de vencer (Tripulação vs. Impostores)
          </h2>
          <span className="muted-text" style={{ fontSize: '0.82rem' }}>
            Critério: % da barra de tasks · desempate por tripulantes vivos e estabilidade sem sabotagem
          </span>
        </div>

        <div className="telao-rank-list">
          {ranked.map((entry, idx) => (
            <div key={entry.room.roomId} className="telao-rank-item">
              <div className="row" style={{ justifyContent: 'space-between', marginBottom: 6 }}>
                <strong style={{ fontSize: '1.05rem' }}>
                  #{idx + 1} · {entry.room.label}
                </strong>
                <span className="badge badge-info" style={{ fontVariantNumeric: 'tabular-nums' }}>
                  {entry.taskPct}% tasks
                </span>
              </div>

              <div style={{ fontSize: '0.82rem', marginBottom: 6 }}>
                <div className="row" style={{ justifyContent: 'space-between' }}>
                  <span style={{ color: '#FF98AD' }}>
                    <Flame size={13} style={{ verticalAlign: 'middle' }} /> Ameaça dos Impostores
                  </span>
                  <strong style={{ fontVariantNumeric: 'tabular-nums', color: '#FF98AD' }}>
                    {entry.impostorThreat}%
                  </strong>
                </div>
                <div className="telao-meter-track" style={{ height: 10, marginTop: 4 }}>
                  <div
                    className="telao-meter-fill"
                    style={{
                      width: `${entry.impostorThreat}%`,
                      background:
                        entry.impostorThreat >= 75
                          ? '#FF4D6D'
                          : entry.impostorThreat >= 45
                            ? '#FFD43B'
                            : '#00E5FF',
                    }}
                  />
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Linha inferior: Grandes Eventos + Cantinho Pedagógico Agregado */}
      <div className="telao-bottom-grid">
        <section className="card" aria-label="Eventos recentes da missão">
          <h2 style={{ margin: '0 0 10px', fontSize: '1.1rem', display: 'flex', alignItems: 'center', gap: 8 }}>
            <Activity size={18} color="#00E5FF" /> Mural de Grandes Eventos (Sem Spoilers)
          </h2>
          {(snapshot?.events ?? []).length === 0 ? (
            <p className="muted-text" style={{ margin: 0 }}>
              Os destaques das 4 equipes aparecerão aqui conforme a missão avançar.
            </p>
          ) : (
            <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
              {(snapshot?.events ?? []).slice(0, 8).map((ev) => (
                <li
                  key={ev.id}
                  style={{
                    padding: '8px 12px',
                    borderRadius: 10,
                    background: 'rgba(20, 31, 61, 0.85)',
                    borderLeft: `4px solid ${
                      ev.tone === 'danger'
                        ? '#FF4D6D'
                        : ev.tone === 'warning'
                          ? '#FFD43B'
                          : ev.tone === 'success'
                            ? '#A3FF4F'
                            : '#00E5FF'
                    }`,
                    fontSize: '0.96rem',
                  }}
                >
                  <strong>{ev.roomLabel}:</strong> {ev.text}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="card" aria-label="Cantinho Pedagógico">
          <h2 style={{ margin: '0 0 10px', fontSize: '1.1rem', display: 'flex', alignItems: 'center', gap: 8 }}>
            <BookOpen size={18} color="#A3FF4F" /> Cantinho Pedagógico · Acerto da turma por tema
          </h2>
          {(snapshot?.topics ?? []).length === 0 ? (
            <p className="muted-text" style={{ margin: 0 }}>
              Assim que as equipes começarem as tasks, a acurácia por tema aparecerá aqui (sem expor nomes).
            </p>
          ) : (
            <ul className="topic-meter-list">
              {(snapshot?.topics ?? []).map((t) => {
                const tone = t.accuracyPct >= 75 ? 'good' : t.accuracyPct >= 50 ? 'mid' : 'low';
                return (
                  <li key={t.topicKey ?? t.mathTopic} className={`topic-meter topic-${t.topicKey ?? 'outros'}`}>
                    <div className="topic-meter-head">
                      <span className="topic-glyph" aria-hidden="true">
                        {TOPIC_GLYPH[t.topicKey ?? 'outros'] ?? '∑'}
                      </span>
                      <strong>{t.mathTopic}</strong>
                      <span className="topic-meter-value tabular">
                        {t.accuracyPct}% <small>({t.correct}/{t.attempts})</small>
                      </span>
                    </div>
                    <div className="telao-meter-track topic-meter-track">
                      <div className={`telao-meter-fill topic-fill-${tone}`} style={{ width: `${t.accuracyPct}%` }} />
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>

      {/* Resumo de Encerramento da Aula / Todas as Salas Finalizadas */}
      {(allEnded || endedRooms.length > 0) && (
        <section
          className="card"
          style={{
            borderColor: '#A3FF4F',
            background: 'rgba(163, 255, 79, 0.08)',
          }}
        >
          <h2 style={{ margin: '0 0 8px', fontSize: '1.18rem', display: 'flex', alignItems: 'center', gap: 8 }}>
            <Sparkles size={19} color="#A3FF4F" />{' '}
            {allEnded
              ? 'Missão Encerrada em Todas as Equipes — Revisão Matemática'
              : 'Equipes que já concluíram a partida'}
          </h2>
          <div className="row" style={{ gap: 12, flexWrap: 'wrap', marginBottom: 8 }}>
            {endedRooms.map((r) => (
              <span key={r.roomId} className="badge badge-success" style={{ fontSize: '0.9rem' }}>
                {r.label}: {r.winner === 'crewmate' ? 'Tripulação venceu' : 'Impostores venceram'} (
                {r.victoryReason ?? 'Fim de jogo'})
              </span>
            ))}
          </div>
          <p style={{ margin: 0, fontSize: '0.96rem' }}>
            <strong>Síntese do Painel 2×2:</strong> 1) Colocar grandezas da mesma natureza em colunas;
            2) Multiplicar em cruz a diagonal completa; 3) Dividir pelo termo na diagonal do <em>x</em>.
            No Teorema de Tales, cada faixa entre paralelas corresponde a um andar do painel!
          </p>
        </section>
      )}
    </div>
  );
}
