import { useEffect, useMemo, useRef, useState } from 'react';
import { Compass, Map as MapIcon, Megaphone, Skull, Sparkles, Wrench } from 'lucide-react';
import { GAME_ASSETS } from '../data/assets';
import { SKELD_SECTORS, areSectorsAdjacent } from '../data/skeldMap';
import { getSuitColor } from '../data/suitColors';
import {
  RemoteMotionTrack,
  computeBroadcastIntervalMs,
  interpolateRemotePosition,
} from '../game/positionSync';
import {
  PLAYER_RADIUS,
  WALKABLE_RECTS,
  WORLD_HEIGHT,
  WORLD_OBSTACLES,
  WORLD_SECTORS,
  WORLD_TASK_ZONES,
  WORLD_WIDTH,
  WorldInteractable,
  findNearbyBody,
  findNearbyInteractable,
  findNearbyKillTarget,
  getSectorAtPoint,
  getSpawnPointForSector,
  moveWithCollision,
} from '../game/skeldWorld';
import { subscribeSectorPositionChannel } from '../services/realtimeAdapter';
import { soundEngine } from '../services/soundEngine';
import { BodyAlert, PlayerPublic, RoomSectorId, SabotageState } from '../types/game';
import { VirtualJoystick } from './VirtualJoystick';

interface SkeldWalkCanvasProps {
  roomId: string;
  isRemoteMode: boolean;
  activePlayer: PlayerPublic;
  isImpostor: boolean;
  players: PlayerPublic[];
  bodies: BodyAlert[];
  activeSabotage: SabotageState | null;
  assignedTaskIds: string[];
  doneTaskIds: Set<string>;
  canEliminateNow: boolean;
  /** Motivo curto quando a eliminação está travada (sem carga, recarga, imunidade). */
  killBlockedReason?: string | null;
  reduceMotion: boolean;
  economyMode?: boolean;
  onAutoFallbackGraph?: (reason: string) => void;
  onMoveToSector: (sectorId: RoomSectorId) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onOpenTask: (taskId: string) => void;
  onOpenSabotageDisarm: () => void;
  onCallEmergency: () => void;
  onReportBody: (bodyId: string) => void;
  onEliminatePlayer: (targetId: string) => void;
}

const WALK_SPEED_PX_SEC = 235;

export function SkeldWalkCanvas({
  roomId,
  isRemoteMode,
  activePlayer,
  isImpostor,
  players,
  bodies,
  activeSabotage,
  assignedTaskIds,
  doneTaskIds,
  canEliminateNow,
  killBlockedReason = null,
  reduceMotion,
  economyMode = false,
  onAutoFallbackGraph,
  onMoveToSector,
  onOpenTask,
  onOpenSabotageDisarm,
  onCallEmergency,
  onReportBody,
  onEliminatePlayer,
}: SkeldWalkCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const offscreenRef = useRef<HTMLCanvasElement | null>(null);
  const keysRef = useRef<Set<string>>(new Set());
  const joystickRef = useRef<{ dx: number; dy: number }>({ dx: 0, dy: 0 });

  const initialSpawn = getSpawnPointForSector(activePlayer.sectorId, 0);
  const posRef = useRef<{ x: number; y: number; facing: -1 | 1; phase: number; moving: boolean }>({
    x: initialSpawn.x,
    y: initialSpawn.y,
    facing: 1,
    phase: 0,
    moving: false,
  });
  const committedSectorRef = useRef<RoomSectorId>(activePlayer.sectorId);
  const pendingMoveRef = useRef(false);
  const lastStepSfxRef = useRef(0);

  const [nearbyAction, setNearbyAction] = useState<WorldInteractable | null>(null);
  const [nearbyBody, setNearbyBody] = useState<BodyAlert | null>(null);
  const [nearbyKillTarget, setNearbyKillTarget] = useState<PlayerPublic | null>(null);
  const [showMinimap, setShowMinimap] = useState(true);
  const [fpsDisplay, setFpsDisplay] = useState(60);

  const remoteTracksRef = useRef<Map<string, RemoteMotionTrack>>(new Map());
  const sectorChannelRef = useRef<ReturnType<typeof subscribeSectorPositionChannel> | null>(null);
  const avatarImagesRef = useRef<Map<string, HTMLImageElement>>(new Map());
  const hullImgRef = useRef<HTMLImageElement | null>(null);

  const isGhost = activePlayer.status !== 'alive';

  // Carrega sprites de avatares e casco para desenho suave no Canvas
  useEffect(() => {
    const hull = new Image();
    hull.src = GAME_ASSETS.skeldHull;
    hull.onload = () => {
      hullImgRef.current = hull;
      offscreenRef.current = null; // força redesenho da planta estática
    };

    for (const p of players) {
      if (!avatarImagesRef.current.has(p.suitColorId)) {
        const img = new Image();
        img.src = GAME_ASSETS.avatarForSuit(p.suitColorId);
        avatarImagesRef.current.set(p.suitColorId, img);
      }
    }
  }, [players]);

  // Sincroniza posição caso o jogador tenha sido teleportado (ex.: retorno à Cafeteria após reunião)
  useEffect(() => {
    if (committedSectorRef.current !== activePlayer.sectorId) {
      committedSectorRef.current = activePlayer.sectorId;
      const spawn = getSpawnPointForSector(activePlayer.sectorId, 0);
      posRef.current.x = spawn.x;
      posRef.current.y = spawn.y;
    }
  }, [activePlayer.id, activePlayer.sectorId]);

  // Canal de posição efêmero por setor no modo remoto
  useEffect(() => {
    if (!isRemoteMode || !activePlayer.id) return;
    const sub = subscribeSectorPositionChannel(
      roomId,
      activePlayer.sectorId,
      activePlayer.id,
      (pkt) => {
        const prevTrack = remoteTracksRef.current.get(pkt.p);
        remoteTracksRef.current.set(pkt.p, {
          prev: prevTrack ? prevTrack.curr : pkt,
          curr: pkt,
          receivedAt: Date.now(),
        });
      },
      onAutoFallbackGraph,
    );
    sectorChannelRef.current = sub;
    return () => {
      sub.unsubscribe();
      sectorChannelRef.current = null;
      remoteTracksRef.current.clear();
    };
  }, [isRemoteMode, roomId, activePlayer.sectorId, activePlayer.id, onAutoFallbackGraph]);

  // Listeners de teclado (WASD + Setas + Espaço/E + R + Q)
  const triggerInteract = useMemo(() => {
    return () => {
      if (nearbyBody) {
        onReportBody(nearbyBody.id);
        return;
      }
      if (!nearbyAction) return;
      if (nearbyAction.kind === 'sabotage_panel') onOpenSabotageDisarm();
      else if (nearbyAction.kind === 'emergency_button') onCallEmergency();
      else if (nearbyAction.kind === 'task' && nearbyAction.taskId) {
        onOpenTask(nearbyAction.taskId);
      }
    };
  }, [nearbyAction, nearbyBody, onCallEmergency, onOpenSabotageDisarm, onOpenTask, onReportBody]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT')
      ) {
        return;
      }
      const key = e.key.toLowerCase();
      if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'w', 'a', 's', 'd'].includes(key)) {
        if (key.startsWith('arrow')) e.preventDefault();
        keysRef.current.add(key);
        soundEngine.unlockAudio();
      } else if (key === 'e' || e.key === ' ') {
        e.preventDefault();
        triggerInteract();
      } else if (key === 'r' && nearbyBody) {
        e.preventDefault();
        onReportBody(nearbyBody.id);
      } else if (key === 'q' && isImpostor && canEliminateNow && nearbyKillTarget) {
        e.preventDefault();
        onEliminatePlayer(nearbyKillTarget.id);
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      keysRef.current.delete(e.key.toLowerCase());
    };

    const clearKeys = () => keysRef.current.clear();

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', clearKeys);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', clearKeys);
    };
  }, [triggerInteract, nearbyBody, onReportBody, isImpostor, canEliminateNow, nearbyKillTarget, onEliminatePlayer]);

  // Loop 60fps de física + desenho Canvas + broadcast adaptativo
  useEffect(() => {
    let rafId = 0;
    let lastTime = performance.now();
    let lastUiCheck = 0;
    let lastBroadcastAt = 0;
    let wasMovingLastBroadcast = false;
    let frameCounter = 0;
    let fpsEpoch = performance.now();

    function ensureOffscreenMap(): HTMLCanvasElement {
      if (offscreenRef.current) return offscreenRef.current;
      const off = document.createElement('canvas');
      off.width = WORLD_WIDTH;
      off.height = WORLD_HEIGHT;
      const octx = off.getContext('2d')!;

      // Fundo espacial
      octx.fillStyle = '#060A16';
      octx.fillRect(0, 0, WORLD_WIDTH, WORLD_HEIGHT);

      // Grade tática
      octx.strokeStyle = 'rgba(28, 43, 82, 0.45)';
      octx.lineWidth = 1;
      for (let gx = 0; gx <= WORLD_WIDTH; gx += 40) {
        octx.beginPath();
        octx.moveTo(gx, 0);
        octx.lineTo(gx, WORLD_HEIGHT);
        octx.stroke();
      }
      for (let gy = 0; gy <= WORLD_HEIGHT; gy += 40) {
        octx.beginPath();
        octx.moveTo(0, gy);
        octx.lineTo(WORLD_WIDTH, gy);
        octx.stroke();
      }

      if (hullImgRef.current) {
        octx.globalAlpha = 0.24;
        octx.drawImage(hullImgRef.current, 0, 0, WORLD_WIDTH, WORLD_HEIGHT);
        octx.globalAlpha = 1;
      }

      // Piso navegável (corredores e setores) com borda externa
      octx.fillStyle = '#2A3F73';
      for (const r of WALKABLE_RECTS) {
        octx.fillRect(r.x - 6, r.y - 6, r.width + 12, r.height + 12);
      }
      octx.fillStyle = '#141D36';
      for (const r of WALKABLE_RECTS) {
        octx.fillRect(r.x, r.y, r.width, r.height);
      }

      // Pisos e rótulos dos 9 setores
      for (const s of Object.values(WORLD_SECTORS)) {
        octx.strokeStyle = 'rgba(0, 229, 255, 0.32)';
        octx.lineWidth = 2;
        octx.strokeRect(s.x, s.y, s.width, s.height);

        octx.fillStyle = 'rgba(0, 229, 255, 0.14)';
        octx.fillRect(s.x, s.y, s.width, 30);

        octx.fillStyle = '#E2E8F0';
        octx.font = '700 15px system-ui, sans-serif';
        octx.fillText(s.shortName.toUpperCase(), s.x + 10, s.y + 20);
      }

      // Obstáculos sólidos (mesas/núcleos)
      for (const obs of WORLD_OBSTACLES) {
        octx.fillStyle = '#1E2C52';
        octx.strokeStyle = '#4765AD';
        octx.lineWidth = 2;
        octx.fillRect(obs.x, obs.y, obs.width, obs.height);
        octx.strokeRect(obs.x, obs.y, obs.width, obs.height);
      }

      offscreenRef.current = off;
      return off;
    }

    const step = (now: number) => {
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      // 1. Movimento por teclado + joystick
      let vx = joystickRef.current.dx;
      let vy = joystickRef.current.dy;
      const keys = keysRef.current;
      if (keys.has('arrowleft') || keys.has('a')) vx -= 1;
      if (keys.has('arrowright') || keys.has('d')) vx += 1;
      if (keys.has('arrowup') || keys.has('w')) vy -= 1;
      if (keys.has('arrowdown') || keys.has('s')) vy += 1;

      const mag = Math.hypot(vx, vy);
      const isMoving = mag > 0.08;
      if (isMoving) {
        const nx = vx / Math.max(1, mag);
        const ny = vy / Math.max(1, mag);
        if (Math.abs(nx) > 0.1) posRef.current.facing = nx < 0 ? -1 : 1;

        const next = moveWithCollision(
          posRef.current.x,
          posRef.current.y,
          nx * WALK_SPEED_PX_SEC * dt,
          ny * WALK_SPEED_PX_SEC * dt,
          PLAYER_RADIUS,
          isGhost,
        );
        posRef.current.x = next.x;
        posRef.current.y = next.y;
        posRef.current.moving = true;
        posRef.current.phase += dt * 11;

        if (!reduceMotion && now - lastStepSfxRef.current > 360) {
          lastStepSfxRef.current = now;
          soundEngine.playFootstep();
        }
      } else {
        posRef.current.moving = false;
        posRef.current.phase += dt * 3;
      }

      // 2. Travessia de portal entre setores -> chama move_sector com rollback em caso de rejeição
      const detectedSector = getSectorAtPoint(
        posRef.current.x,
        posRef.current.y,
        committedSectorRef.current,
      );
      if (detectedSector !== committedSectorRef.current && !pendingMoveRef.current) {
        const prevSector = committedSectorRef.current;
        if (areSectorsAdjacent(prevSector, detectedSector) || isGhost) {
          if (areSectorsAdjacent(prevSector, detectedSector)) {
            pendingMoveRef.current = true;
            committedSectorRef.current = detectedSector;
            Promise.resolve(onMoveToSector(detectedSector))
              .then((res) => {
                if (!res.ok) {
                  // Rollback suave se o servidor rejeitar
                  committedSectorRef.current = prevSector;
                  const back = getSpawnPointForSector(prevSector, 0);
                  posRef.current.x = back.x;
                  posRef.current.y = back.y;
                }
              })
              .finally(() => {
                pendingMoveRef.current = false;
              });
          }
        }
      }

      // 3. Broadcast adaptativo no canal do setor (sem nunca enviar role!)
      const sectorOccupancy = players.filter(
        (p) => p.sectorId === activePlayer.sectorId && p.status === 'alive',
      ).length;
      const intervalMs = computeBroadcastIntervalMs(sectorOccupancy, economyMode);
      if (sectorChannelRef.current && Number.isFinite(intervalMs)) {
        if (isMoving && now - lastBroadcastAt >= intervalMs) {
          lastBroadcastAt = now;
          wasMovingLastBroadcast = true;
          sectorChannelRef.current.sendPosition(
            posRef.current.x,
            posRef.current.y,
            posRef.current.facing,
            true,
          );
        } else if (!isMoving && wasMovingLastBroadcast) {
          wasMovingLastBroadcast = false;
          sectorChannelRef.current.sendPosition(
            posRef.current.x,
            posRef.current.y,
            posRef.current.facing,
            false,
          );
        }
      }

      // 4. Verificação de proximidade com UI a cada ~90ms
      if (now - lastUiCheck > 90) {
        lastUiCheck = now;
        const zone = findNearbyInteractable({
          x: posRef.current.x,
          y: posRef.current.y,
          sectorId: committedSectorRef.current,
          assignedTaskIds,
          doneTaskIds,
          activeSabotageSectorId:
            activeSabotage && !activeSabotage.resolved ? activeSabotage.sectorId : null,
          canCallEmergency:
            activePlayer.status === 'alive' && activePlayer.emergencyCallsUsed < 1,
        });
        setNearbyAction(zone);

        const bodyHit =
          activePlayer.status === 'alive'
            ? findNearbyBody(posRef.current.x, posRef.current.y, bodies, (b) =>
                getSpawnPointForSector(b.sectorId, 1),
              )
            : null;
        setNearbyBody(bodyHit);

        const killHit =
          isImpostor && activePlayer.status === 'alive'
            ? findNearbyKillTarget(
                posRef.current.x,
                posRef.current.y,
                committedSectorRef.current,
                activePlayer.id,
                players,
                (p, idx) => {
                  const track = remoteTracksRef.current.get(p.id);
                  if (track) return { x: track.curr.x, y: track.curr.y };
                  return getSpawnPointForSector(p.sectorId, idx);
                },
              )
            : null;
        setNearbyKillTarget(killHit);
      }

      // 5. Renderização no Canvas 2D com câmera centrada
      const canvas = canvasRef.current;
      if (canvas) {
        const ctx = canvas.getContext('2d');
        if (ctx) {
          const viewW = canvas.width;
          const viewH = canvas.height;
          const camX = Math.max(0, Math.min(WORLD_WIDTH - viewW, posRef.current.x - viewW / 2));
          const camY = Math.max(0, Math.min(WORLD_HEIGHT - viewH, posRef.current.y - viewH / 2));

          ctx.clearRect(0, 0, viewW, viewH);
          ctx.save();
          ctx.translate(-camX, -camY);

          const bgCanvas = ensureOffscreenMap();
          ctx.drawImage(bgCanvas, 0, 0);

          // Destaca zonas de tasks pendentes
          for (const z of WORLD_TASK_ZONES) {
            if (z.kind === 'task' && z.taskId) {
              if (!assignedTaskIds.includes(z.taskId)) continue;
              const isDone = doneTaskIds.has(z.taskId);
              ctx.beginPath();
              ctx.arc(z.x, z.y, isDone ? 12 : 16, 0, Math.PI * 2);
              ctx.fillStyle = isDone ? 'rgba(34, 255, 136, 0.25)' : 'rgba(255, 214, 10, 0.3)';
              ctx.fill();
              ctx.lineWidth = 2.5;
              ctx.strokeStyle = isDone ? '#22FF88' : '#FFD60A';
              ctx.stroke();

              ctx.fillStyle = isDone ? '#22FF88' : '#FFD60A';
              ctx.font = '700 11px system-ui, sans-serif';
              ctx.textAlign = 'center';
              ctx.fillText(isDone ? '✓' : 'TASK', z.x, z.y + 4);
            } else if (z.kind === 'emergency_button') {
              ctx.beginPath();
              ctx.arc(z.x, z.y, 18, 0, Math.PI * 2);
              ctx.fillStyle = 'rgba(255, 46, 84, 0.3)';
              ctx.fill();
              ctx.strokeStyle = '#FF2E54';
              ctx.lineWidth = 2.5;
              ctx.stroke();
              ctx.fillStyle = '#FFFFFF';
              ctx.font = '800 10px system-ui, sans-serif';
              ctx.textAlign = 'center';
              ctx.fillText('BOTÃO', z.x, z.y + 4);
            }
          }

          // Sabotagem ativa
          if (activeSabotage && !activeSabotage.resolved) {
            const sec = WORLD_SECTORS[activeSabotage.sectorId];
            const pulseAlpha = reduceMotion ? 0.22 : 0.14 + Math.abs(Math.sin(now / 260)) * 0.22;
            ctx.fillStyle = `rgba(255, 46, 84, ${pulseAlpha.toFixed(2)})`;
            ctx.fillRect(sec.x, sec.y, sec.width, sec.height);
          }

          // Corpos caídos no setor
          for (const body of bodies) {
            const bp = getSpawnPointForSector(body.sectorId, 1);
            ctx.beginPath();
            ctx.ellipse(bp.x, bp.y + 10, 18, 9, 0, 0, Math.PI * 2);
            ctx.fillStyle = '#FF2E54';
            ctx.fill();
            ctx.strokeStyle = '#FFFFFF';
            ctx.lineWidth = 2;
            ctx.stroke();
            ctx.fillStyle = '#FFD60A';
            ctx.font = '700 12px system-ui, sans-serif';
            ctx.textAlign = 'center';
            ctx.fillText(`CORPO: ${body.victimName}`, bp.x, bp.y - 12);
          }

          // Desenha jogadores (outros + jogador ativo)
          const nowEpoch = Date.now();
          players.forEach((p, idx) => {
            if (p.id !== activePlayer.id && p.status !== 'alive' && activePlayer.status === 'alive') {
              return;
            }
            let px: number;
            let py: number;
            let facing: -1 | 1 = 1;
            let moving = false;

            if (p.id === activePlayer.id) {
              px = posRef.current.x;
              py = posRef.current.y;
              facing = posRef.current.facing;
              moving = posRef.current.moving;
            } else {
              const track = remoteTracksRef.current.get(p.id);
              if (track && p.sectorId === activePlayer.sectorId) {
                const interp = interpolateRemotePosition(track, nowEpoch);
                px = interp.x;
                py = interp.y;
                facing = interp.facing;
                moving = interp.moving;
              } else {
                const sp = getSpawnPointForSector(p.sectorId, idx);
                px = sp.x;
                py = sp.y;
              }
            }

            const bobY = reduceMotion
              ? 0
              : p.status !== 'alive'
                ? Math.sin(now / 320 + idx) * 5
                : moving
                  ? Math.abs(Math.sin(posRef.current.phase + idx)) * -5
                  : Math.sin(now / 520 + idx) * 1.5;
            const scaleY = reduceMotion
              ? 1
              : moving
                ? 1 + Math.sin(posRef.current.phase * 2) * 0.05
                : 1;
            const scaleX = reduceMotion ? 1 : 2 - scaleY;

            // Sombra
            ctx.beginPath();
            ctx.ellipse(px, py + 18, 16, 6, 0, 0, Math.PI * 2);
            ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
            ctx.fill();

            ctx.save();
            ctx.translate(px, py + bobY);
            ctx.scale(facing * scaleX, scaleY);
            if (p.status !== 'alive') ctx.globalAlpha = 0.56;

            const sprite = avatarImagesRef.current.get(p.suitColorId);
            if (sprite && sprite.complete && sprite.naturalWidth > 0) {
              ctx.drawImage(sprite, -22, -26, 44, 44);
            } else {
              ctx.beginPath();
              ctx.arc(0, 0, 16, 0, Math.PI * 2);
              ctx.fillStyle = getSuitColor(p.suitColorId).hex;
              ctx.fill();
            }
            ctx.restore();

            // Nome do jogador
            ctx.fillStyle = p.id === activePlayer.id ? '#FFD60A' : '#F8FAFC';
            ctx.font = p.id === activePlayer.id ? '800 12px system-ui, sans-serif' : '700 11px system-ui, sans-serif';
            ctx.textAlign = 'center';
            ctx.fillText(p.name, px, py - 28 + bobY);
          });

          ctx.restore();
        }
      }

      // Atualiza medidor FPS 1x por segundo
      frameCounter += 1;
      if (now - fpsEpoch >= 1000) {
        setFpsDisplay(frameCounter);
        frameCounter = 0;
        fpsEpoch = now;
      }

      rafId = window.requestAnimationFrame(step);
    };

    rafId = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(rafId);
  }, [
    activePlayer.id,
    activePlayer.sectorId,
    activePlayer.status,
    activePlayer.emergencyCallsUsed,
    activeSabotage,
    assignedTaskIds,
    bodies,
    canEliminateNow,
    doneTaskIds,
    isGhost,
    isImpostor,
    onMoveToSector,
    players,
    reduceMotion,
  ]);

  return (
    <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div className="card-header" style={{ marginBottom: 4 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <h2 className="card-title">
            <Compass size={18} color="#00E5FF" /> Modo Andar — Nave Skeld
          </h2>
          <span className="badge badge-info">
            Setor: {SKELD_SECTORS[activePlayer.sectorId].shortName}
          </span>
          <span className="badge tabular">{fpsDisplay} fps</span>
        </div>

        <button
          type="button"
          className="btn btn-sm"
          onClick={() => setShowMinimap((m) => !m)}
        >
          <MapIcon size={14} /> {showMinimap ? 'Ocultar Minimapa' : 'Minimapa'}
        </button>
      </div>

      <div
        style={{
          position: 'relative',
          borderRadius: 14,
          overflow: 'hidden',
          border: '2px solid #445D9C',
          background: '#060A16',
        }}
      >
        <canvas
          ref={canvasRef}
          width={860}
          height={480}
          aria-label="Mapa 2D jogável da Nave Skeld"
          style={{
            width: '100%',
            height: 'auto',
            display: 'block',
            aspectRatio: '860 / 480',
          }}
        />

        {showMinimap && (
          <div
            aria-label="Minimapa tático"
            style={{
              position: 'absolute',
              top: 10,
              right: 10,
              width: 144,
              background: 'rgba(7, 11, 24, 0.85)',
              border: '1px solid #3D5591',
              borderRadius: 10,
              padding: 6,
              pointerEvents: 'none',
            }}
          >
            <svg viewBox="0 0 1600 960" width="100%" style={{ display: 'block' }}>
              {Object.values(WORLD_SECTORS).map((s) => (
                <rect
                  key={s.id}
                  x={s.x}
                  y={s.y}
                  width={s.width}
                  height={s.height}
                  rx={16}
                  fill={s.id === activePlayer.sectorId ? 'rgba(0, 229, 255, 0.35)' : '#15203E'}
                  stroke={s.id === activePlayer.sectorId ? '#00E5FF' : '#445D9C'}
                  strokeWidth={18}
                />
              ))}
              <circle
                cx={WORLD_SECTORS[activePlayer.sectorId].cx}
                cy={WORLD_SECTORS[activePlayer.sectorId].cy}
                r={42}
                fill="#FFD60A"
              />
            </svg>
          </div>
        )}
      </div>

      {/* Barra inferior ergonômica: joystick virtual à esquerda (base no mobile) + ações ao alcance */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <VirtualJoystick
            size={96}
            onVectorChange={(dx, dy) => {
              joystickRef.current = { dx, dy };
              if (Math.hypot(dx, dy) > 0.1) soundEngine.unlockAudio();
            }}
          />
          <div style={{ fontSize: '0.78rem', color: '#A5B4D4', maxWidth: 210 }}>
            <div><strong>Controles:</strong> WASD / Setas ou Joystick</div>
            <div><strong>Espaço / E:</strong> Usar · <strong>R:</strong> Reportar</div>
            {isGhost && <div style={{ color: '#00E5FF' }}>Modo Fantasma: atravesse paredes!</div>}
          </div>
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <button
            type="button"
            className={`btn btn-primary action-btn action-use ${nearbyAction ? 'is-ready' : ''}`}
            disabled={!nearbyAction}
            onClick={triggerInteract}
          >
            <Wrench size={15} />{' '}
            {nearbyAction
              ? nearbyAction.kind === 'emergency_button'
                ? 'Reunião (E)'
                : nearbyAction.kind === 'sabotage_panel'
                  ? 'Desarmar (E)'
                  : `Usar: ${nearbyAction.label.slice(0, 22)}`
              : 'Aproxime-se de uma Task'}
          </button>

          {nearbyBody && (
            <button
              type="button"
              className="btn btn-warning action-btn action-report is-ready"
              onClick={() => onReportBody(nearbyBody.id)}
            >
              <Megaphone size={15} /> Reportar {nearbyBody.victimName} (R)
            </button>
          )}

          {isImpostor && activePlayer.status === 'alive' && (
            <button
              type="button"
              className={`btn btn-danger action-btn action-kill ${canEliminateNow && nearbyKillTarget ? 'is-ready' : ''}`}
              disabled={!canEliminateNow || !nearbyKillTarget}
              onClick={() => nearbyKillTarget && onEliminatePlayer(nearbyKillTarget.id)}
            >
              <Skull size={15} />{' '}
              {!canEliminateNow && killBlockedReason
                ? killBlockedReason
                : nearbyKillTarget
                  ? `Eliminar ${nearbyKillTarget.name} (Q)`
                  : 'Sem alvo no alcance'}
            </button>
          )}

          {nearbyAction?.kind === 'task' && (
            <span className="badge badge-info">
              <Sparkles size={12} /> No alcance!
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
