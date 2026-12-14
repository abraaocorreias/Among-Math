import { AlertOctagon, Wrench } from 'lucide-react';
import { GAME_ASSETS } from '../data/assets';
import {
  SECTOR_LIST,
  SKELD_CORRIDORS,
  SKELD_SECTORS,
  areSectorsAdjacent,
} from '../data/skeldMap';
import {
  BodyAlert,
  PlayerPublic,
  RoomSectorId,
  SabotageState,
  TaskDefinition,
} from '../types/game';
import { getSuitColor } from '../data/suitColors';
import { getEmergencyPanels } from '../game/emergency';

interface SkeldMapProps {
  currentSectorId: RoomSectorId;
  players: PlayerPublic[];
  bodies: BodyAlert[];
  activeSabotage: SabotageState | null;
  pendingTaskSectors: Set<RoomSectorId>;
  tasksInSectorMap: Record<RoomSectorId, TaskDefinition[]>;
  onMoveToSector: (sectorId: RoomSectorId) => void;
  /** Setor da próxima task sugerida (farol pulsante). */
  nextTaskSectorId?: RoomSectorId | null;
  /** Próximo corredor no caminho mais curto até ela. */
  nextStepSectorId?: RoomSectorId | null;
}

export function SkeldMap({
  currentSectorId,
  players,
  bodies,
  activeSabotage,
  pendingTaskSectors,
  nextTaskSectorId = null,
  nextStepSectorId = null,
  onMoveToSector,
}: SkeldMapProps) {
  const emergencySectors = getEmergencyPanels(activeSabotage)
    .filter((p) => !p.done)
    .map((p) => p.sectorId);
  return (
    <div className="card">
      <div className="card-header">
        <h2 className="card-title">Mapa Tático — Nave Skeld</h2>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, fontSize: '0.78rem' }}>
          <span className="badge badge-info">
            Setor atual: {SKELD_SECTORS[currentSectorId].shortName}
          </span>
          <span className="badge">Toque em um setor conectado para mover</span>
        </div>
      </div>

      <svg
        viewBox="0 0 960 540"
        width="100%"
        style={{
          background: '#070B18',
          border: '2px solid #445D9C',
          borderRadius: 14,
          display: 'block',
        }}
        role="img"
        aria-label="Mapa interativo dos 9 setores da Nave Skeld"
      >
        <defs>
          <pattern id="skeld-grid" width="40" height="40" patternUnits="userSpaceOnUse">
            <path d="M 40 0 L 0 0 0 40" fill="none" stroke="#18223E" strokeWidth="1" />
          </pattern>
        </defs>

        <rect width="960" height="540" fill="url(#skeld-grid)" />
        {/* Casco ilustrado da Nave Skeld */}
        <image
          href={GAME_ASSETS.skeldHull}
          x="0"
          y="0"
          width="960"
          height="540"
          preserveAspectRatio="xMidYMid slice"
          opacity="0.58"
        />

        {/* Corredores conectando os setores */}
        {SKELD_CORRIDORS.map(([fromId, toId]) => {
          const from = SKELD_SECTORS[fromId];
          const to = SKELD_SECTORS[toId];
          const x1 = from.x + from.width / 2;
          const y1 = from.y + from.height / 2;
          const x2 = to.x + to.width / 2;
          const y2 = to.y + to.height / 2;
          const highlightsMove =
            fromId === currentSectorId || toId === currentSectorId;
          return (
            <g key={`${fromId}-${toId}`}>
              <line
                x1={x1}
                y1={y1}
                x2={x2}
                y2={y2}
                stroke="#070B18"
                strokeWidth={highlightsMove ? 11 : 7}
                strokeLinecap="round"
              />
              <line
                x1={x1}
                y1={y1}
                x2={x2}
                y2={y2}
                stroke={highlightsMove ? '#00E5FF' : '#3D5591'}
                strokeWidth={highlightsMove ? 6 : 3.5}
                strokeDasharray={highlightsMove ? undefined : '7 5'}
                strokeLinecap="round"
                opacity={highlightsMove ? 0.92 : 0.72}
              />
            </g>
          );
        })}

        {/* 9 Setores estilo cartoon/neon */}
        {SECTOR_LIST.map((sector) => {
          const isCurrent = sector.id === currentSectorId;
          const isAdjacent =
            !isCurrent && areSectorsAdjacent(currentSectorId, sector.id);
          const hasPendingTask = pendingTaskSectors.has(sector.id);
          const isSabotaged =
            emergencySectors.includes(sector.id);
          const sectorBodies = bodies.filter((b) => b.sectorId === sector.id);
          const sectorPlayers = players.filter(
            (p) => p.sectorId === sector.id && p.status === 'alive',
          );

          let stroke = '#445D9C';
          let fill = 'rgba(17, 24, 45, 0.9)';
          let headerFill = '#223056';
          let headerText = '#F8FAFC';

          if (isCurrent) {
            stroke = '#FFD60A';
            fill = 'rgba(34, 28, 12, 0.92)';
            headerFill = '#FFD60A';
            headerText = '#070B18';
          } else if (isSabotaged) {
            stroke = '#FF2E54';
            fill = 'rgba(48, 10, 22, 0.94)';
            headerFill = '#FF2E54';
            headerText = '#FFFFFF';
          } else if (isAdjacent) {
            stroke = '#00E5FF';
            fill = 'rgba(8, 36, 56, 0.92)';
            headerFill = '#00E5FF';
            headerText = '#070B18';
          }

          return (
            <g
              key={sector.id}
              onClick={() => isAdjacent && onMoveToSector(sector.id)}
              style={{ cursor: isAdjacent ? 'pointer' : 'default' }}
            >
              <rect
                x={sector.x}
                y={sector.y}
                width={sector.width}
                height={sector.height}
                rx="14"
                fill={fill}
                stroke={stroke}
                strokeWidth={isCurrent || isSabotaged ? 4 : 2.5}
              />
              {nextTaskSectorId === sector.id && !isCurrent && (
                <rect
                  className="neon-pulse"
                  x={sector.x - 5}
                  y={sector.y - 5}
                  width={sector.width + 10}
                  height={sector.height + 10}
                  rx="18"
                  fill="none"
                  stroke="#22FF88"
                  strokeWidth={4}
                  strokeDasharray="10 6"
                  aria-label="Próxima task"
                />
              )}
              <rect
                x={sector.x + 2}
                y={sector.y + 2}
                width={sector.width - 4}
                height={26}
                rx="11"
                fill={headerFill}
              />
              <text
                x={sector.x + 10}
                y={sector.y + 19}
                fill={headerText}
                fontSize="12.5"
                fontWeight="800"
                fontFamily="Fredoka, Nunito, sans-serif"
              >
                {sector.shortName}
              </text>

              {/* Ícone ilustrado do setor no canto inferior direito */}
              <image
                href={GAME_ASSETS.sectors[sector.id]}
                x={sector.x + sector.width - 44}
                y={sector.y + sector.height - 44}
                width="36"
                height="36"
                opacity="0.92"
              />

              {/* Indicador de tarefa pendente */}
              {hasPendingTask && (
                <g transform={`translate(${sector.x + sector.width - 25}, ${sector.y + 6})`}>
                  <rect width="18" height="18" rx="5" fill="#22FF88" stroke="#070B18" strokeWidth="2" />
                  <text x="9" y="13" textAnchor="middle" fill="#070B18" fontSize="12" fontWeight="900">
                    !
                  </text>
                </g>
              )}

              {(isSabotaged || sectorBodies.length > 0) && (
                <text
                  x={sector.x + 10}
                  y={sector.y + 44}
                  fill="#FF94A8"
                  fontSize="10.5"
                  fontWeight="800"
                >
                  {isSabotaged ? 'EMERGÊNCIA! REPARE' : 'TRIPULANTE CAÍDO'}
                </text>
              )}

              {/* Corpos caídos (desenho próprio, na cor do traje) */}
              {sectorBodies.slice(0, 2).map((b, i) => (
                <BodyGlyph
                  key={b.id}
                  x={sector.x + sector.width - 44 - i * 40}
                  y={sector.y + sector.height - 22}
                  color={getSuitColor(b.victimSuitColorId).hex}
                  label={b.victimName}
                />
              ))}

              {/* Sprites reais dos astronautas presentes no setor */}
              {sectorPlayers.slice(0, 6).map((pl, idx) => {
                const col = idx % 3;
                const row = Math.floor(idx / 3);
                const px = sector.x + 10 + col * 30;
                const py = sector.y + 48 + row * 34;
                return (
                  <g key={pl.id}>
                    <image
                      href={GAME_ASSETS.avatarForSuit(pl.suitColorId)}
                      x={px}
                      y={py}
                      width="28"
                      height="28"
                    />
                    <title>{pl.name}</title>
                  </g>
                );
              })}
              {sectorPlayers.length > 6 && (
                <text
                  x={sector.x + 14}
                  y={sector.y + sector.height - 12}
                  fill="#8DF3FF"
                  fontSize="11.5"
                  fontWeight="800"
                >
                  +{sectorPlayers.length - 6} na sala
                </text>
              )}
            </g>
          );
        })}
      </svg>

      {/* Botões acessíveis de movimentação (Chromebook e celular) */}
      <div style={{ marginTop: 12 }}>
        <div style={{ fontSize: '0.84rem', color: '#A5B4D4', marginBottom: 8 }}>
          Corredores conectados a <strong style={{ color: '#00E5FF' }}>{SKELD_SECTORS[currentSectorId].name}</strong>:
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {SKELD_SECTORS[currentSectorId].neighbors.map((neighborId) => {
            const meta = SKELD_SECTORS[neighborId];
            const hasTask = pendingTaskSectors.has(neighborId);
            const hasSabotage =
              emergencySectors.includes(neighborId);
            return (
              <button
                key={neighborId}
                type="button"
                className={`btn btn-sm ${hasSabotage ? 'btn-danger neon-pulse' : neighborId === nextStepSectorId ? 'btn-success' : ''}`}
                aria-label={neighborId === nextStepSectorId ? `${meta.name} (rota para a próxima task)` : undefined}
                onClick={() => onMoveToSector(neighborId)}
              >
                {hasSabotage ? (
                  <AlertOctagon size={14} />
                ) : hasTask ? (
                  <Wrench size={14} color="#22FF88" />
                ) : null}
                <img
                  src={GAME_ASSETS.sectors[neighborId]}
                  alt=""
                  width={18}
                  height={18}
                  style={{ objectFit: 'contain' }}
                />
                Ir para {meta.shortName}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/** Tripulante caído (versão SVG do sprite do Modo Andar) com anel de alerta. */
function BodyGlyph({ x, y, color, label }: { x: number; y: number; color: string; label: string }) {
  return (
    <g transform={`translate(${x} ${y})`} aria-label={`Corpo de ${label}`}>
      <circle cx={0} cy={0} r={17} fill="none" stroke="#FF2E54" strokeWidth={2} strokeDasharray="5 4" />
      <ellipse cx={1} cy={8} rx={16} ry={3.5} fill="rgba(0,0,0,0.4)" />
      <rect x={-16} y={-1} width={10} height={5} rx={2.5} fill={color} opacity={0.75} />
      <rect x={-10} y={-7} width={23} height={13} rx={6.5} fill={color} stroke="#0A0F22" strokeWidth={1.8} />
      <ellipse cx={9} cy={-2} rx={5.5} ry={4} fill="#9FE8FF" stroke="#0A0F22" strokeWidth={1.4} />
      <path d="M6.5 -4 l2.5 2.5 M9 -4 l-2.5 2.5 M10.5 -4 l2.5 2.5 M13 -4 l-2.5 2.5" stroke="#0A0F22" strokeWidth={1.1} />
      <title>{`Corpo de ${label} — vá até o setor e reporte`}</title>
    </g>
  );
}

