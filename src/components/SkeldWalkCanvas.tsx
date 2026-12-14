import { useEffect, useMemo, useRef, useState } from 'react';
import { Compass, Map as MapIcon, Megaphone, Skull, Sparkles, Wrench } from 'lucide-react';
import { GAME_ASSETS, MapPropName } from '../data/assets';
import { SKELD_SECTORS, areSectorsAdjacent } from '../data/skeldMap';
import { getSuitColor } from '../data/suitColors';
import {
  RemoteMotionTrack,
  computeBroadcastIntervalMs,
  interpolateRemotePosition,
} from '../game/positionSync';
import {
  PLAYER_RADIUS,
  WORLD_HEIGHT,
  WORLD_SECTORS,
  WORLD_TASK_ZONES,
  WORLD_WIDTH,
  WorldInteractable,
  findNearbyBody,
  findNearbyInteractable,
  findNearbyKillTarget,
  getSectorAtPoint,
  getBodyPoint,
  getEmergencyPanelPoint,
  getSpawnPointForSector,
  moveWithCollision,
} from '../game/skeldWorld';
import { subscribeSectorPositionChannel } from '../services/realtimeAdapter';
import { soundEngine } from '../services/soundEngine';
import { BodyAlert, PlayerPublic, RoomSectorId, SabotageState } from '../types/game';
import { VirtualJoystick } from './VirtualJoystick';
import { MapArtImages, paintShipMap } from '../game/mapArt';
import { loadImage, preloadImages, readyImage } from '../game/imageCache';
import {
  BODY_SPRITE_H,
  BODY_SPRITE_W,
  MARKER_SIZE,
  getAvatarSprite,
  getBodySpriteFor,
  getEmergencyButtonMarker,
  getGhostSprite,
  getRepairPanelMarker,
  getTaskMarker,
  getWalkFrame,
} from '../game/sprites';
import { getEmergencyPanels } from '../game/emergency';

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
  const nearbyBodyIdRef = useRef<string | null>(null);
  const mapImagesRef = useRef<MapArtImages | undefined>(undefined);
  const [minimapUrl, setMinimapUrl] = useState<string | null>(null);

  const isGhost = activePlayer.status !== 'alive';

  // Pacote de pisos e objetos: carrega 1 vez e repinta a planta estática quando chegar
  useEffect(() => {
    const sectorIds = Object.keys(WORLD_SECTORS) as RoomSectorId[];
    const propNames: MapPropName[] = [
      'antena-parabolica', 'caixote', 'mesa-redonda', 'nave-auxiliar', 'pilha-caixotes',
      'reator-nucleo', 'turbina', 'scanner-chao', 'terminal-task', 'botao-reuniao', 'painel-reparo',
    ];
    const srcs = [...sectorIds.map((id) => GAME_ASSETS.floor(id)), ...propNames.map((n) => GAME_ASSETS.prop(n))];
    let cancelled = false;
    preloadImages(srcs, () => {
      if (cancelled) return;
      const floors: MapArtImages['floors'] = {};
      for (const id of sectorIds) {
        const img = readyImage(GAME_ASSETS.floor(id));
        if (img) floors[id] = img;
      }
      const props: MapArtImages['props'] = {};
      for (const n of propNames) {
        const img = readyImage(GAME_ASSETS.prop(n));
        if (img) props[n] = img;
      }
      mapImagesRef.current = { floors, props };
      offscreenRef.current = null; // repinta com o pacote
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Carrega sprites de avatares e casco para desenho suave no Canvas
  useEffect(() => {
    const hull = new Image();
    hull.src = GAME_ASSETS.skeldHull;
    hull.onload = () => {
      hullImgRef.current = hull;
      offscreenRef.current = null; // força redesenho da planta estática
    };

    for (const p of players) {
      loadImage(GAME_ASSETS.walkForSuit(p.suitColorId));
      loadImage(GAME_ASSETS.ghostForSuit(p.suitColorId));
      loadImage(GAME_ASSETS.downForSuit(p.suitColorId));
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
    // Modo leve automático: se o Chromebook ficar abaixo de ~40 fps por 2 s seguidos,
    // o desenho cai para ~30 fps (a física e o envio de posição continuam iguais).
    let lowPower = economyMode;
    let slowSeconds = 0;
    let lastRenderAt = 0;
    let fpsEpoch = performance.now();

    function ensureOffscreenMap(): HTMLCanvasElement {
      if (offscreenRef.current) return offscreenRef.current;
      const off = document.createElement('canvas');
      off.width = WORLD_WIDTH;
      off.height = WORLD_HEIGHT;
      const octx = off.getContext('2d')!;

      // Arte procedural (setores temáticos, paredes, portas e objetos) — pintada uma vez
      paintShipMap(octx, hullImgRef.current, mapImagesRef.current);

      // Miniatura para o minimapa (gerada junto, 1 vez; JPEG pequeno ≈ 15 KB)
      const thumb = document.createElement('canvas');
      thumb.width = 320;
      thumb.height = 192;
      thumb.getContext('2d')?.drawImage(off, 0, 0, 320, 192);
      setMinimapUrl(thumb.toDataURL('image/jpeg', 0.72));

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
          emergencySectorIds: getEmergencyPanels(activeSabotage)
            .filter((p) => !p.done)
            .map((p) => p.sectorId),
          canCallEmergency:
            activePlayer.status === 'alive' && activePlayer.emergencyCallsUsed < 1,
        });
        setNearbyAction(zone);

        const bodyHit =
          activePlayer.status === 'alive'
            ? findNearbyBody(posRef.current.x, posRef.current.y, bodies, (b) => getBodyPoint(b, bodies))
            : null;
        nearbyBodyIdRef.current = bodyHit?.id ?? null;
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
      const minFrameMs = lowPower ? 32 : 0;
      const shouldRender = !document.hidden && now - lastRenderAt >= minFrameMs;
      if (canvas && shouldRender) {
        lastRenderAt = now;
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
              if (!isDone) {
                // Anel de chão pulsante só para tasks pendentes (1 arco por task)
                const pulse = reduceMotion ? 0.6 : 0.45 + Math.sin(now / 300 + z.x) * 0.25;
                ctx.beginPath();
                ctx.ellipse(z.x, z.y + 16, 24, 9, 0, 0, Math.PI * 2);
                ctx.strokeStyle = `rgba(255, 214, 10, ${pulse.toFixed(2)})`;
                ctx.lineWidth = 3;
                ctx.stroke();
              }
              ctx.drawImage(getTaskMarker(isDone ? 'done' : 'todo'), z.x - MARKER_SIZE / 2, z.y - 34);
            } else if (z.kind === 'emergency_button') {
              ctx.drawImage(getEmergencyButtonMarker(), z.x - MARKER_SIZE / 2, z.y - 30);
              ctx.fillStyle = '#FFB4C0';
              ctx.font = '800 10px system-ui, sans-serif';
              ctx.textAlign = 'center';
              ctx.fillText('REUNIÃO', z.x, z.y + 28);
            }
          }

          // Modo Emergência: setores com painel pendente piscam e o painel aparece no chão
          const emergencyPanels = getEmergencyPanels(activeSabotage);
          for (const panel of emergencyPanels) {
            const sec = WORLD_SECTORS[panel.sectorId];
            const pp = getEmergencyPanelPoint(panel.sectorId);
            if (!panel.done) {
              const pulseAlpha = reduceMotion ? 0.2 : 0.12 + Math.abs(Math.sin(now / 260)) * 0.2;
              ctx.fillStyle = `rgba(255, 46, 84, ${pulseAlpha.toFixed(2)})`;
              ctx.beginPath();
              ctx.roundRect(sec.x, sec.y, sec.width, sec.height, 12);
              ctx.fill();
            }
            ctx.drawImage(getRepairPanelMarker(panel.done), pp.x - MARKER_SIZE / 2, pp.y - 34);
            ctx.font = '900 11px system-ui, sans-serif';
            ctx.textAlign = 'center';
            ctx.fillStyle = panel.done ? '#22FF88' : '#FFFFFF';
            ctx.fillText(panel.done ? 'REPARADO' : `REPARO ${panel.panel === 'a' ? '1' : '2'}!`, pp.x, pp.y + 30);
          }

          const inView = (x: number, y: number, pad = 70) =>
            x > camX - pad && x < camX + viewW + pad && y > camY - pad && y < camY + viewH + pad;

          // Corpos caídos: sprite próprio na cor do traje + anel pulsante de "reportar"
          for (const body of bodies) {
            const bp = getBodyPoint(body, bodies);
            if (!inView(bp.x, bp.y)) continue;
            const isNear = nearbyBodyIdRef.current === body.id;
            const pulse = reduceMotion ? 0.5 : 0.5 + Math.sin(now / 240) * 0.5;
            ctx.beginPath();
            ctx.arc(bp.x, bp.y + 4, 30 + pulse * 6, 0, Math.PI * 2);
            ctx.strokeStyle = isNear ? '#FFD60A' : 'rgba(255, 46, 84, 0.85)';
            ctx.lineWidth = isNear ? 4 : 3;
            ctx.setLineDash([7, 5]);
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.drawImage(
              getBodySpriteFor(body.victimSuitColorId, getSuitColor(body.victimSuitColorId).hex),
              bp.x - BODY_SPRITE_W / 2,
              bp.y - BODY_SPRITE_H / 2,
            );
            const tag = isNear ? `R · Reportar ${body.victimName}` : `Corpo: ${body.victimName}`;
            ctx.font = '800 12px system-ui, sans-serif';
            ctx.textAlign = 'center';
            const tw = ctx.measureText(tag).width + 16;
            ctx.fillStyle = isNear ? '#FFD60A' : 'rgba(10, 15, 34, 0.85)';
            ctx.beginPath();
            ctx.rect(bp.x - tw / 2, bp.y - 50, tw, 20);
            ctx.fill();
            ctx.fillStyle = isNear ? '#0A0F22' : '#FFB4C0';
            ctx.fillText(tag, bp.x, bp.y - 36);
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

            if (!inView(px, py)) return;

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

            // Pacote: fantasma próprio; andando = 4 quadros; parado = pose em pé
            const walkFrame = Math.floor((posRef.current.phase + idx) * 0.9) % 4;
            const sprite =
              (p.status !== 'alive' ? getGhostSprite(p.suitColorId, 44) : null) ??
              (moving && !reduceMotion ? getWalkFrame(p.suitColorId, walkFrame, 44) : null) ??
              getAvatarSprite(p.suitColorId, avatarImagesRef.current.get(p.suitColorId), 44);
            if (sprite) {
              ctx.drawImage(sprite, -22, -26);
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

          // Setas na borda da tela apontando para painéis de emergência fora da visão
          if (!isGhost) {
            for (const panel of getEmergencyPanels(activeSabotage)) {
              if (panel.done) continue;
              const pp = getEmergencyPanelPoint(panel.sectorId);
              const sx = pp.x - camX;
              const sy = pp.y - camY;
              if (sx > 0 && sx < viewW && sy > 0 && sy < viewH) continue;
              const ang = Math.atan2(sy - viewH / 2, sx - viewW / 2);
              const ax = Math.max(26, Math.min(viewW - 26, viewW / 2 + Math.cos(ang) * viewW));
              const ay = Math.max(26, Math.min(viewH - 26, viewH / 2 + Math.sin(ang) * viewH));
              ctx.save();
              ctx.translate(ax, ay);
              ctx.rotate(ang);
              ctx.fillStyle = '#FF2E54';
              ctx.strokeStyle = '#FFFFFF';
              ctx.lineWidth = 2.5;
              ctx.beginPath();
              ctx.moveTo(16, 0);
              ctx.lineTo(-10, -12);
              ctx.lineTo(-4, 0);
              ctx.lineTo(-10, 12);
              ctx.closePath();
              ctx.fill();
              ctx.stroke();
              ctx.restore();
              ctx.font = '900 10px system-ui, sans-serif';
              ctx.textAlign = 'center';
              ctx.fillStyle = '#FFFFFF';
              ctx.fillText(panel.panel === 'a' ? '1' : '2', ax, ay + 4);
            }
          }
        }
      }

      // Atualiza medidor FPS 1x por segundo
      if (shouldRender) frameCounter += 1;
      if (now - fpsEpoch >= 1000) {
        if (!document.hidden && !economyMode) {
          slowSeconds = frameCounter < 40 ? slowSeconds + 1 : 0;
          if (slowSeconds >= 2) lowPower = true;
        }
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
              {minimapUrl && <image href={minimapUrl} x={0} y={0} width={1600} height={960} />}
              {Object.values(WORLD_SECTORS).map((s) => (
                <rect
                  key={s.id}
                  x={s.x}
                  y={s.y}
                  width={s.width}
                  height={s.height}
                  rx={16}
                  fill={s.id === activePlayer.sectorId ? 'rgba(0, 229, 255, 0.28)' : minimapUrl ? 'transparent' : '#15203E'}
                  stroke={s.id === activePlayer.sectorId ? '#00E5FF' : minimapUrl ? 'transparent' : '#445D9C'}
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
                  ? 'Reparar (E)'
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
