/**
 * Arte procedural do mapa jogável (Modo Andar) — desenhada UMA vez num canvas
 * offscreen de 1600×960 e reaproveitada a cada quadro (custo zero por frame).
 *
 * Estilo original "Neon + Cartoon": cada setor tem piso temático, parede com
 * profundidade, portas nos corredores e objetos próprios (reator, turbinas,
 * mesas, macas, painéis, caixas, antena, cabine e pista de pouso).
 * Objetos grandes ficam FORA da área andável ou sobre os obstáculos reais
 * (WORLD_OBSTACLES), para o desenho nunca mentir sobre onde dá para andar.
 */
import { MapPropName } from '../data/assets';
import { RoomSectorId } from '../types/game';
import {
  WALKABLE_RECTS,
  WORLD_CORRIDOR_RECTS,
  WORLD_HEIGHT,
  WORLD_OBSTACLES,
  WORLD_SECTORS,
  WORLD_TASK_ZONES,
  WORLD_WIDTH,
  WorldRect,
} from './skeldWorld';

type Ctx = CanvasRenderingContext2D;

type FloorStyle = 'hex' | 'plates' | 'grate' | 'tiles' | 'checker' | 'crates' | 'carpet' | 'circuit' | 'hazard';

interface SectorTheme {
  floorA: string;
  floorB: string;
  accent: string;
  style: FloorStyle;
}

export const SECTOR_THEMES: Record<RoomSectorId, SectorTheme> = {
  reator: { floorA: '#10283A', floorB: '#163548', accent: '#22FF88', style: 'hex' },
  motores: { floorA: '#1F2638', floorB: '#283148', accent: '#FF7A00', style: 'plates' },
  eletrica: { floorA: '#1A1E2E', floorB: '#23293D', accent: '#FFD60A', style: 'grate' },
  medbay: { floorA: '#1C3550', floorB: '#24425F', accent: '#00E5FF', style: 'tiles' },
  cafeteria: { floorA: '#2A2540', floorB: '#342D4F', accent: '#FFD60A', style: 'checker' },
  armazem: { floorA: '#2B2620', floorB: '#352E25', accent: '#FFB020', style: 'crates' },
  comunicacoes: { floorA: '#271E3E', floorB: '#30264B', accent: '#D946EF', style: 'circuit' },
  hangares: { floorA: '#22283A', floorB: '#2A3146', accent: '#FF7A00', style: 'hazard' },
  navegacao: { floorA: '#132443', floorB: '#182D52', accent: '#00E5FF', style: 'carpet' },
};

/** Imagens opcionais (pacote de assets). Ausentes → desenho procedural de reserva. */
export interface MapArtImages {
  floors: Partial<Record<RoomSectorId, CanvasImageSource>>;
  props: Partial<Record<MapPropName, CanvasImageSource>>;
}
let ART: MapArtImages = { floors: {}, props: {} };

/** Desenha um objeto do pacote centrado em (cx, cy) cabendo em w×h. Retorna false se não houver imagem. */
function drawProp(ctx: Ctx, name: MapPropName, cx: number, cy: number, w: number, h: number): boolean {
  const img = ART.props[name];
  if (!img) return false;
  ctx.drawImage(img, cx - w / 2, cy - h / 2, w, h);
  return true;
}

const WALL = 12;
const BACK_WALL = 28;

// ---------------------------------------------------------------------------
// utilitários

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function rr(ctx: Ctx, x: number, y: number, w: number, h: number, r: number) {
  const rad = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function intersects(a: WorldRect, b: WorldRect, pad = 0): boolean {
  return (
    a.x - pad < b.x + b.width &&
    a.x + a.width + pad > b.x &&
    a.y - pad < b.y + b.height &&
    a.y + a.height + pad > b.y
  );
}

const CORRIDOR_RECTS: WorldRect[] = WORLD_CORRIDOR_RECTS.flatMap((c) => c.rects);

/** Objeto fora da área andável (paredes/casco): não pode encostar em nenhum piso. */
function clearOfWalkable(r: WorldRect, pad = WALL + 2): boolean {
  return !WALKABLE_RECTS.some((w) => intersects(r, w, pad));
}

/** Objeto na parede do fundo de um setor: não pode cobrir uma porta de corredor. */
function clearOfCorridors(r: WorldRect): boolean {
  return !CORRIDOR_RECTS.some((c) => intersects(r, c, 2));
}

/** Decalque no piso: não pode ficar debaixo de task/botão (leitura do alvo). */
function clearOfTaskZones(r: WorldRect, pad = 34): boolean {
  return !WORLD_TASK_ZONES.some(
    (z) => z.x > r.x - pad && z.x < r.x + r.width + pad && z.y > r.y - pad && z.y < r.y + r.height + pad,
  );
}

function glow(ctx: Ctx, color: string, blur: number) {
  ctx.shadowColor = color;
  ctx.shadowBlur = blur;
}

function noGlow(ctx: Ctx) {
  ctx.shadowColor = 'transparent';
  ctx.shadowBlur = 0;
}

// ---------------------------------------------------------------------------
// fundo, casco e paredes

function paintSpace(ctx: Ctx) {
  const g = ctx.createLinearGradient(0, 0, WORLD_WIDTH, WORLD_HEIGHT);
  g.addColorStop(0, '#050816');
  g.addColorStop(0.55, '#0A0F26');
  g.addColorStop(1, '#120A26');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, WORLD_WIDTH, WORLD_HEIGHT);

  const rnd = mulberry32(7331);
  for (let i = 0; i < 260; i += 1) {
    const x = rnd() * WORLD_WIDTH;
    const y = rnd() * WORLD_HEIGHT;
    const r = rnd() < 0.08 ? 1.8 : rnd() * 1.1 + 0.3;
    ctx.globalAlpha = 0.35 + rnd() * 0.6;
    ctx.fillStyle = rnd() < 0.15 ? '#9EE7FF' : '#FFFFFF';
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function paintHullAndWalls(ctx: Ctx) {
  // Casco: silhueta mais larga em volta de tudo que é andável
  ctx.fillStyle = '#0D1430';
  for (const r of WALKABLE_RECTS) {
    rr(ctx, r.x - 30, r.y - 30 - (isSectorRect(r) ? BACK_WALL : 0), r.width + 60, r.height + 60 + (isSectorRect(r) ? BACK_WALL : 0), 34);
    ctx.fill();
  }
  // Rebites do casco
  ctx.fillStyle = 'rgba(120, 150, 220, 0.18)';
  for (const r of WALKABLE_RECTS) {
    for (let x = r.x - 20; x < r.x + r.width + 20; x += 36) {
      ctx.beginPath();
      ctx.arc(x, r.y + r.height + 21, 2, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Paredes laterais (borda) de setores e corredores
  ctx.fillStyle = '#3A4E86';
  for (const r of WALKABLE_RECTS) {
    rr(ctx, r.x - WALL, r.y - WALL, r.width + WALL * 2, r.height + WALL * 2, 16);
    ctx.fill();
  }

  // Parede do fundo dos setores (dá profundidade "cartoon")
  for (const s of Object.values(WORLD_SECTORS)) {
    const theme = SECTOR_THEMES[s.id];
    const top = s.y - BACK_WALL - WALL;
    const g = ctx.createLinearGradient(0, top, 0, s.y);
    g.addColorStop(0, '#2B3B6B');
    g.addColorStop(1, '#1B2548');
    ctx.fillStyle = g;
    rr(ctx, s.x - WALL, top, s.width + WALL * 2, BACK_WALL + WALL + 6, 14);
    ctx.fill();
    // Faixa de luz da cor do setor
    ctx.fillStyle = theme.accent;
    ctx.globalAlpha = 0.55;
    ctx.fillRect(s.x + 6, s.y - 6, s.width - 12, 2);
    ctx.globalAlpha = 1;
    // Painéis verticais
    ctx.strokeStyle = 'rgba(160, 190, 255, 0.14)';
    ctx.lineWidth = 1;
    for (let x = s.x + 24; x < s.x + s.width; x += 34) {
      ctx.beginPath();
      ctx.moveTo(x, top + 6);
      ctx.lineTo(x, s.y - 10);
      ctx.stroke();
    }
  }
}

function isSectorRect(r: WorldRect): boolean {
  return Object.values(WORLD_SECTORS).some(
    (s) => s.x === r.x && s.y === r.y && s.width === r.width && s.height === r.height,
  );
}

// ---------------------------------------------------------------------------
// pisos

function paintCorridors(ctx: Ctx) {
  for (const c of CORRIDOR_RECTS) {
    ctx.fillStyle = '#1A2346';
    ctx.fillRect(c.x, c.y, c.width, c.height);
    // Grade metálica
    ctx.strokeStyle = 'rgba(110, 140, 210, 0.16)';
    ctx.lineWidth = 1;
    const horizontal = c.width >= c.height;
    if (horizontal) {
      for (let x = c.x + 8; x < c.x + c.width; x += 14) {
        ctx.beginPath();
        ctx.moveTo(x, c.y + 6);
        ctx.lineTo(x, c.y + c.height - 6);
        ctx.stroke();
      }
    } else {
      for (let y = c.y + 8; y < c.y + c.height; y += 14) {
        ctx.beginPath();
        ctx.moveTo(c.x + 6, y);
        ctx.lineTo(c.x + c.width - 6, y);
        ctx.stroke();
      }
    }
    // Luzes-guia nas bordas
    ctx.fillStyle = 'rgba(0, 229, 255, 0.55)';
    if (horizontal) {
      for (let x = c.x + 18; x < c.x + c.width - 6; x += 46) {
        ctx.fillRect(x, c.y + 4, 10, 3);
        ctx.fillRect(x, c.y + c.height - 7, 10, 3);
      }
    } else {
      for (let y = c.y + 18; y < c.y + c.height - 6; y += 46) {
        ctx.fillRect(c.x + 4, y, 3, 10);
        ctx.fillRect(c.x + c.width - 7, y, 3, 10);
      }
    }
  }
}

function paintSectorFloor(ctx: Ctx, id: RoomSectorId) {
  const s = WORLD_SECTORS[id];
  const t = SECTOR_THEMES[id];
  ctx.save();
  rr(ctx, s.x, s.y, s.width, s.height, 12);
  ctx.clip();
  ctx.fillStyle = t.floorA;
  ctx.fillRect(s.x, s.y, s.width, s.height);

  const floorImg = ART.floors[id];
  const pattern = floorImg ? ctx.createPattern(floorImg, 'repeat') : null;
  if (pattern) {
    pattern.setTransform(new DOMMatrix([0.75, 0, 0, 0.75, s.x, s.y]));
    ctx.fillStyle = pattern;
    ctx.fillRect(s.x, s.y, s.width, s.height);
  }

  const rnd = mulberry32(id.length * 977 + s.x);
  switch (pattern ? 'none' : t.style) {
    case 'checker': {
      const k = 34;
      for (let y = s.y; y < s.y + s.height; y += k) {
        for (let x = s.x; x < s.x + s.width; x += k) {
          if (((x - s.x) / k + (y - s.y) / k) % 2 === 0) {
            ctx.fillStyle = t.floorB;
            ctx.fillRect(x, y, k, k);
          }
        }
      }
      break;
    }
    case 'tiles': {
      const k = 30;
      ctx.strokeStyle = 'rgba(200, 235, 255, 0.16)';
      ctx.lineWidth = 2;
      for (let x = s.x; x < s.x + s.width; x += k) {
        ctx.beginPath();
        ctx.moveTo(x, s.y);
        ctx.lineTo(x, s.y + s.height);
        ctx.stroke();
      }
      for (let y = s.y; y < s.y + s.height; y += k) {
        ctx.beginPath();
        ctx.moveTo(s.x, y);
        ctx.lineTo(s.x + s.width, y);
        ctx.stroke();
      }
      break;
    }
    case 'hex': {
      const r = 18;
      const h = Math.sqrt(3) * r;
      ctx.strokeStyle = 'rgba(34, 255, 136, 0.13)';
      ctx.lineWidth = 1.5;
      for (let row = 0, y = s.y; y < s.y + s.height + h; row += 1, y += h / 2) {
        for (let x = s.x + (row % 2 ? r * 1.5 : 0); x < s.x + s.width + r * 3; x += r * 3) {
          ctx.beginPath();
          for (let i = 0; i < 6; i += 1) {
            const a = (Math.PI / 3) * i;
            const px = x + r * Math.cos(a);
            const py = y + r * Math.sin(a);
            if (i === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
          ctx.closePath();
          ctx.stroke();
        }
      }
      break;
    }
    case 'grate': {
      ctx.strokeStyle = 'rgba(255, 214, 10, 0.09)';
      ctx.lineWidth = 2;
      for (let d = -s.height; d < s.width; d += 16) {
        ctx.beginPath();
        ctx.moveTo(s.x + d, s.y + s.height);
        ctx.lineTo(s.x + d + s.height, s.y);
        ctx.stroke();
      }
      break;
    }
    case 'crates':
    case 'plates': {
      const k = t.style === 'crates' ? 46 : 58;
      for (let y = s.y; y < s.y + s.height; y += k) {
        for (let x = s.x; x < s.x + s.width; x += k) {
          ctx.fillStyle = rnd() < 0.5 ? t.floorB : t.floorA;
          ctx.fillRect(x + 1, y + 1, k - 2, k - 2);
          ctx.fillStyle = 'rgba(255,255,255,0.08)';
          for (const [px, py] of [[5, 5], [k - 7, 5], [5, k - 7], [k - 7, k - 7]]) {
            ctx.fillRect(x + px, y + py, 2, 2);
          }
        }
      }
      break;
    }
    case 'carpet': {
      ctx.strokeStyle = 'rgba(0, 229, 255, 0.10)';
      ctx.lineWidth = 2;
      for (let r = 40; r < Math.max(s.width, s.height); r += 34) {
        ctx.beginPath();
        ctx.arc(s.x + s.width - 20, s.cy, r, 0, Math.PI * 2);
        ctx.stroke();
      }
      break;
    }
    case 'circuit': {
      ctx.strokeStyle = 'rgba(217, 70, 239, 0.18)';
      ctx.lineWidth = 2;
      for (let i = 0; i < 16; i += 1) {
        let x = s.x + rnd() * s.width;
        let y = s.y + rnd() * s.height;
        ctx.beginPath();
        ctx.moveTo(x, y);
        for (let j = 0; j < 3; j += 1) {
          if (rnd() < 0.5) x += (rnd() - 0.5) * 120;
          else y += (rnd() - 0.5) * 120;
          ctx.lineTo(x, y);
        }
        ctx.stroke();
        ctx.fillStyle = 'rgba(217, 70, 239, 0.35)';
        ctx.beginPath();
        ctx.arc(x, y, 3, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }
    case 'hazard': {
      const k = 46;
      ctx.strokeStyle = 'rgba(255,255,255,0.06)';
      ctx.lineWidth = 2;
      for (let x = s.x; x < s.x + s.width; x += k) {
        ctx.beginPath();
        ctx.moveTo(x, s.y);
        ctx.lineTo(x, s.y + s.height);
        ctx.stroke();
      }
      break;
    }
  }

  // Sombra da parede do fundo sobre o piso
  const sh = ctx.createLinearGradient(0, s.y, 0, s.y + 26);
  sh.addColorStop(0, 'rgba(0,0,0,0.35)');
  sh.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = sh;
  ctx.fillRect(s.x, s.y, s.width, 26);
  ctx.restore();
}

function paintDoorways(ctx: Ctx) {
  for (const s of Object.values(WORLD_SECTORS)) {
    const accent = SECTOR_THEMES[s.id].accent;
    for (const c of CORRIDOR_RECTS) {
      if (!intersects(c, s)) continue;
      const ix = Math.max(c.x, s.x);
      const iy = Math.max(c.y, s.y);
      const ix2 = Math.min(c.x + c.width, s.x + s.width);
      const iy2 = Math.min(c.y + c.height, s.y + s.height);
      const edges: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
      if (c.x < s.x) edges.push({ x1: s.x, y1: iy, x2: s.x, y2: iy2 });
      if (c.x + c.width > s.x + s.width) edges.push({ x1: s.x + s.width, y1: iy, x2: s.x + s.width, y2: iy2 });
      if (c.y < s.y) edges.push({ x1: ix, y1: s.y, x2: ix2, y2: s.y });
      if (c.y + c.height > s.y + s.height) edges.push({ x1: ix, y1: s.y + s.height, x2: ix2, y2: s.y + s.height });
      for (const e of edges) {
        // Soleira luminosa
        ctx.strokeStyle = accent;
        ctx.globalAlpha = 0.7;
        ctx.lineWidth = 3;
        ctx.setLineDash([8, 6]);
        ctx.beginPath();
        ctx.moveTo(e.x1, e.y1);
        ctx.lineTo(e.x2, e.y2);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.globalAlpha = 1;
        // Batentes da porta
        ctx.fillStyle = '#5B74B8';
        for (const [px, py] of [[e.x1, e.y1], [e.x2, e.y2]]) {
          rr(ctx, px - 7, py - 7, 14, 14, 4);
          ctx.fill();
        }
      }
    }
  }
}

// ---------------------------------------------------------------------------
// objetos

function console2(ctx: Ctx, x: number, y: number, w: number, h: number, accent: string) {
  ctx.fillStyle = '#26345F';
  rr(ctx, x, y, w, h, 5);
  ctx.fill();
  ctx.fillStyle = '#0A1226';
  rr(ctx, x + 4, y + 4, w - 8, h - 10, 3);
  ctx.fill();
  ctx.strokeStyle = accent;
  ctx.lineWidth = 1.5;
  glow(ctx, accent, 6);
  ctx.beginPath();
  ctx.moveTo(x + 8, y + h * 0.45);
  ctx.lineTo(x + w * 0.35, y + h * 0.3);
  ctx.lineTo(x + w * 0.6, y + h * 0.5);
  ctx.lineTo(x + w - 8, y + h * 0.25);
  ctx.stroke();
  noGlow(ctx);
}

function wallConsoles(ctx: Ctx, id: RoomSectorId, count: number) {
  const s = WORLD_SECTORS[id];
  const accent = SECTOR_THEMES[id].accent;
  const w = 38;
  const h = 20;
  const y = s.y - BACK_WALL + 2;
  const gap = s.width / (count + 1);
  for (let i = 1; i <= count; i += 1) {
    const r = { x: s.x + gap * i - w / 2, y, width: w, height: h };
    if (clearOfCorridors(r)) console2(ctx, r.x, r.y, w, h, accent);
  }
}

function crate(ctx: Ctx, x: number, y: number, size: number, color = '#8A6A3A') {
  if (drawProp(ctx, 'caixote', x + size / 2, y + size / 2, size, size)) return;
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  rr(ctx, x + 4, y + 5, size, size, 5);
  ctx.fill();
  ctx.fillStyle = color;
  rr(ctx, x, y, size, size, 5);
  ctx.fill();
  ctx.strokeStyle = '#3B2A12';
  ctx.lineWidth = 2;
  rr(ctx, x + 3, y + 3, size - 6, size - 6, 3);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x + 4, y + 4);
  ctx.lineTo(x + size - 4, y + size - 4);
  ctx.moveTo(x + size - 4, y + 4);
  ctx.lineTo(x + 4, y + size - 4);
  ctx.stroke();
}

function turbine(ctx: Ctx, cx: number, cy: number, r: number, accent: string) {
  if (drawProp(ctx, 'turbina', cx, cy, r * 2.2, r * 2.2)) return;
  ctx.fillStyle = '#2E3D6A';
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#5B74B8';
  ctx.lineWidth = 4;
  ctx.stroke();
  ctx.fillStyle = '#121A33';
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.72, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#7C8FBF';
  for (let i = 0; i < 6; i += 1) {
    const a = (Math.PI / 3) * i;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(a);
    ctx.beginPath();
    ctx.ellipse(r * 0.36, 0, r * 0.32, r * 0.1, 0.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  ctx.fillStyle = accent;
  glow(ctx, accent, 14);
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.14, 0, Math.PI * 2);
  ctx.fill();
  noGlow(ctx);
}

function flame(ctx: Ctx, x: number, cy: number, len: number, dir: -1 | 1) {
  const g = ctx.createLinearGradient(x, cy, x + dir * len, cy);
  g.addColorStop(0, 'rgba(255, 214, 10, 0.95)');
  g.addColorStop(0.5, 'rgba(255, 122, 0, 0.7)');
  g.addColorStop(1, 'rgba(255, 46, 84, 0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.moveTo(x, cy - 16);
  ctx.quadraticCurveTo(x + dir * len * 0.6, cy - 10, x + dir * len, cy);
  ctx.quadraticCurveTo(x + dir * len * 0.6, cy + 10, x, cy + 16);
  ctx.closePath();
  ctx.fill();
}

function pipe(ctx: Ctx, pts: Array<[number, number]>, color: string, w = 10) {
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = '#0A0F22';
  ctx.lineWidth = w + 4;
  ctx.beginPath();
  pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.stroke();
  ctx.strokeStyle = color;
  ctx.lineWidth = w;
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,255,0.25)';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.lineCap = 'butt';
}

function paintObstacles(ctx: Ctx) {
  for (const o of WORLD_OBSTACLES) {
    const cx = o.x + o.width / 2;
    const cy = o.y + o.height / 2;
    const propName: MapPropName | null =
      o.sectorId === 'cafeteria' ? 'mesa-redonda' : o.sectorId === 'armazem' ? 'pilha-caixotes' : o.sectorId === 'reator' ? 'reator-nucleo' : null;
    // Imagem do pacote ocupa o colisor real (com leve sobra para a sombra)
    if (propName && drawProp(ctx, propName, cx, cy, o.width * 1.15, o.height * 1.15)) continue;
    if (o.sectorId === 'cafeteria') {
      // Mesa redonda com bandejas e banquinhos (tudo dentro do colisor)
      ctx.fillStyle = 'rgba(0,0,0,0.3)';
      ctx.beginPath();
      ctx.ellipse(cx + 4, cy + 6, o.width / 2, o.height / 2, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#C9D4F2';
      ctx.beginPath();
      ctx.ellipse(cx, cy, o.width / 2, o.height / 2, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#E8EEFF';
      ctx.beginPath();
      ctx.ellipse(cx, cy - 3, o.width / 2 - 6, o.height / 2 - 7, 0, 0, Math.PI * 2);
      ctx.fill();
      const trays: Array<[number, number, string]> = [
        [-24, -4, '#FF7A00'],
        [16, -8, '#22FF88'],
        [-2, 8, '#00E5FF'],
      ];
      for (const [dx, dy, c] of trays) {
        ctx.fillStyle = c;
        rr(ctx, cx + dx - 9, cy + dy - 5, 18, 10, 3);
        ctx.fill();
      }
    } else if (o.sectorId === 'armazem') {
      // Pilha de caixas
      const s = Math.min(o.width, o.height) * 0.62;
      crate(ctx, o.x, o.y + o.height - s, s);
      crate(ctx, o.x + o.width - s, o.y + o.height - s, s, '#7A5C30');
      crate(ctx, cx - s / 2, o.y, s, '#9A7744');
    } else if (o.sectorId === 'reator') {
      // Núcleo cilíndrico com anéis de energia
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      ctx.beginPath();
      ctx.ellipse(cx + 4, o.y + o.height, o.width / 2 + 4, 10, 0, 0, Math.PI * 2);
      ctx.fill();
      const g = ctx.createLinearGradient(o.x, 0, o.x + o.width, 0);
      g.addColorStop(0, '#0F5A45');
      g.addColorStop(0.5, '#22FF88');
      g.addColorStop(1, '#0F5A45');
      ctx.fillStyle = g;
      glow(ctx, '#22FF88', 22);
      rr(ctx, o.x, o.y, o.width, o.height, 14);
      ctx.fill();
      noGlow(ctx);
      ctx.strokeStyle = '#CFFFE5';
      ctx.lineWidth = 3;
      for (let i = 1; i <= 3; i += 1) {
        const y = o.y + (o.height / 4) * i;
        ctx.beginPath();
        ctx.ellipse(cx, y, o.width / 2 + 3, 5, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.fillStyle = '#2B3B6B';
      rr(ctx, o.x - 6, o.y - 8, o.width + 12, 12, 4);
      ctx.fill();
      rr(ctx, o.x - 6, o.y + o.height - 4, o.width + 12, 12, 4);
      ctx.fill();
    }
  }
}

function floorDecal(r: WorldRect, draw: () => void) {
  if (!clearOfTaskZones(r)) return;
  draw();
}

function paintSectorProps(ctx: Ctx) {
  const S = WORLD_SECTORS;

  // REATOR — canos do núcleo para o casco + console na parede
  {
    const s = S.reator;
    pipe(ctx, [[s.x - 26, s.y + 40], [s.x - 26, s.y + s.height - 40]], '#1FA36D', 12);
    pipe(ctx, [[s.x + 30, s.y + s.height + 26], [s.x + s.width - 30, s.y + s.height + 26]], '#1FA36D', 10);
    wallConsoles(ctx, 'reator', 2);
  }

  // MOTORES — duas turbinas no casco com chama de exaustão
  {
    const s = S.motores;
    for (const fy of [0.3, 0.72]) {
      const cy = s.y + s.height * fy;
      const r = 34;
      const cx = s.x - WALL - r + 6;
      const box = { x: cx - r - 60, y: cy - r, width: r * 2 + 60, height: r * 2 };
      if (clearOfWalkable({ ...box, width: box.width - 8 }, 4)) {
        flame(ctx, cx - r + 4, cy, 58, -1);
        turbine(ctx, cx, cy, r, '#FF7A00');
      }
    }
    wallConsoles(ctx, 'motores', 3);
    // Faixa de perigo no piso
    const band = { x: s.x + 10, y: s.y + s.height - 22, width: s.width - 20, height: 12 };
    floorDecal(band, () => hazardStripe(ctx, band));
  }

  // ELÉTRICA — quadros de distribuição com fios
  {
    const s = S.eletrica;
    const y = s.y - BACK_WALL + 2;
    for (let i = 0; i < 4; i += 1) {
      const x = s.x + 26 + i * ((s.width - 70) / 3);
      const r = { x, y, width: 30, height: 24 };
      if (!clearOfCorridors(r)) continue;
      ctx.fillStyle = '#3D4A6E';
      rr(ctx, x, y, 30, 24, 4);
      ctx.fill();
      ctx.fillStyle = i % 2 ? '#FFD60A' : '#22FF88';
      glow(ctx, ctx.fillStyle as string, 8);
      ctx.fillRect(x + 6, y + 6, 5, 5);
      ctx.fillRect(x + 19, y + 6, 5, 5);
      noGlow(ctx);
      ctx.strokeStyle = ['#FF2E54', '#00E5FF', '#FFD60A', '#22FF88'][i];
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x + 15, y + 24);
      ctx.bezierCurveTo(x + 15, y + 34, x + 40, y + 30, x + 44, y + 14);
      ctx.stroke();
    }
    pipe(ctx, [[s.x - 24, s.y + 30], [s.x - 24, s.y + s.height - 30]], '#C4A21A', 6);
  }

  // ALA MÉDICA — macas e plataforma de scan
  {
    const s = S.medbay;
    wallConsoles(ctx, 'medbay', 2);
    const pad = { x: s.cx - 30, y: s.y + s.height - 74, width: 60, height: 60 };
    floorDecal(pad, () => {
      if (drawProp(ctx, 'scanner-chao', pad.x + 30, pad.y + 30, 64, 64)) return;
      ctx.strokeStyle = 'rgba(0, 229, 255, 0.55)';
      ctx.lineWidth = 3;
      for (const r of [26, 16]) {
        ctx.beginPath();
        ctx.arc(pad.x + 30, pad.y + 30, r, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.fillStyle = 'rgba(0, 229, 255, 0.25)';
      ctx.fill();
    });
    // Cruz da enfermaria na parede
    ctx.fillStyle = '#FF2E54';
    const cx = s.x + s.width - 24;
    const cy = s.y - 16;
    if (clearOfCorridors({ x: cx - 9, y: cy - 9, width: 18, height: 18 })) {
      ctx.fillRect(cx - 3, cy - 9, 6, 18);
      ctx.fillRect(cx - 9, cy - 3, 18, 6);
    }
  }

  // CAFETERIA — máquina de lanches, janelas e tapete central
  {
    const s = S.cafeteria;
    const y = s.y - BACK_WALL + 1;
    const vend = { x: s.x + 14, y, width: 34, height: 26 };
    if (clearOfCorridors(vend)) {
      ctx.fillStyle = '#B23A5B';
      rr(ctx, vend.x, vend.y, vend.width, vend.height, 4);
      ctx.fill();
      ctx.fillStyle = '#FFE38A';
      for (let i = 0; i < 3; i += 1) ctx.fillRect(vend.x + 5 + i * 9, vend.y + 5, 6, 6);
      ctx.fillStyle = '#0A1226';
      ctx.fillRect(vend.x + 5, vend.y + 15, 24, 6);
    }
    for (let i = 0; i < 3; i += 1) {
      const w = { x: s.x + s.width * (0.3 + i * 0.2) - 22, y: y + 2, width: 44, height: 18 };
      if (!clearOfCorridors(w)) continue;
      ctx.fillStyle = '#081028';
      rr(ctx, w.x, w.y, w.width, w.height, 9);
      ctx.fill();
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(w.x + 10, w.y + 6, 2, 2);
      ctx.fillRect(w.x + 28, w.y + 10, 2, 2);
      ctx.strokeStyle = '#6A86CC';
      ctx.lineWidth = 2;
      rr(ctx, w.x, w.y, w.width, w.height, 9);
      ctx.stroke();
    }
  }

  // ARMAZÉM — caixas e barris encostados no casco
  {
    const s = S.armazem;
    const rnd = mulberry32(42);
    for (let i = 0; i < 5; i += 1) {
      const size = 26 + Math.round(rnd() * 10);
      const r = { x: s.x + s.width + WALL + 8, y: s.y + 20 + i * 48, width: size, height: size };
      if (clearOfWalkable(r, 6)) crate(ctx, r.x, r.y, size, i % 2 ? '#7A5C30' : '#8A6A3A');
    }
    wallConsoles(ctx, 'armazem', 2);
    const mark = { x: s.x + 16, y: s.y + s.height - 52, width: 40, height: 40 };
    floorDecal(mark, () => {
      ctx.strokeStyle = 'rgba(255, 176, 32, 0.5)';
      ctx.lineWidth = 3;
      ctx.strokeRect(mark.x, mark.y, mark.width, mark.height);
    });
  }

  // COMUNICAÇÕES — antena parabólica no casco + racks
  {
    const s = S.comunicacoes;
    const cx = s.x + s.width + WALL + 40;
    const cy = s.y + s.height / 2;
    if (clearOfWalkable({ x: cx - 34, y: cy - 40, width: 74, height: 80 }, 4)) dish(ctx, cx, cy, 34);
    wallConsoles(ctx, 'comunicacoes', 3);
  }

  // HANGARES — pista de pouso com nave auxiliar
  {
    const s = S.hangares;
    const pad = { x: s.cx - 44, y: s.cy - 44, width: 88, height: 88 };
    floorDecal(pad, () => {
      ctx.strokeStyle = 'rgba(255, 122, 0, 0.55)';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(s.cx, s.cy, 40, 0, Math.PI * 2);
      ctx.stroke();
      ctx.font = '900 40px system-ui, sans-serif';
      ctx.fillStyle = 'rgba(255, 122, 0, 0.45)';
      ctx.textAlign = 'center';
      ctx.fillText('H', s.cx, s.cy + 14);
    });
    const band = { x: s.x + 10, y: s.y + s.height - 22, width: s.width - 20, height: 12 };
    floorDecal(band, () => hazardStripe(ctx, band));
    wallConsoles(ctx, 'hangares', 2);
  }

  // NAVEGAÇÃO — janelão da cabine e painel de pilotagem
  {
    const s = S.navegacao;
    const wx = s.x + s.width + WALL + 6;
    const win = { x: wx, y: s.y + 20, width: 34, height: s.height - 40 };
    if (clearOfWalkable(win, 2)) {
      ctx.fillStyle = '#04081A';
      ctx.beginPath();
      ctx.moveTo(win.x, win.y);
      ctx.lineTo(win.x + win.width, win.y + 24);
      ctx.lineTo(win.x + win.width, win.y + win.height - 24);
      ctx.lineTo(win.x, win.y + win.height);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#6A86CC';
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.fillStyle = '#FFFFFF';
      const rnd = mulberry32(99);
      for (let i = 0; i < 14; i += 1) {
        ctx.fillRect(win.x + 4 + rnd() * (win.width - 10), win.y + 20 + rnd() * (win.height - 40), 2, 2);
      }
    }
    wallConsoles(ctx, 'navegacao', 3);
  }
}

function hazardStripe(ctx: Ctx, r: WorldRect) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(r.x, r.y, r.width, r.height);
  ctx.clip();
  ctx.fillStyle = 'rgba(255, 214, 10, 0.35)';
  ctx.fillRect(r.x, r.y, r.width, r.height);
  ctx.fillStyle = 'rgba(10, 15, 34, 0.55)';
  for (let x = r.x - r.height; x < r.x + r.width; x += 22) {
    ctx.beginPath();
    ctx.moveTo(x, r.y + r.height);
    ctx.lineTo(x + 11, r.y + r.height);
    ctx.lineTo(x + 11 + r.height, r.y);
    ctx.lineTo(x + r.height, r.y);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

function dish(ctx: Ctx, cx: number, cy: number, r: number) {
  if (drawProp(ctx, 'antena-parabolica', cx, cy, r * 2.3, r * 2.3)) return;
  ctx.fillStyle = '#3A4E86';
  ctx.fillRect(cx - 30, cy - 5, 26, 10);
  ctx.fillStyle = '#C9D4F2';
  ctx.beginPath();
  ctx.ellipse(cx, cy, r * 0.45, r, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#8FA2D6';
  ctx.beginPath();
  ctx.ellipse(cx + 4, cy, r * 0.3, r * 0.8, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#D946EF';
  ctx.lineWidth = 2;
  glow(ctx, '#D946EF', 10);
  for (const k of [1, 1.5, 2]) {
    ctx.beginPath();
    ctx.arc(cx + 10, cy, r * 0.5 * k, -0.6, 0.6);
    ctx.stroke();
  }
  noGlow(ctx);
}

function paintNameplates(ctx: Ctx) {
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const s of Object.values(WORLD_SECTORS)) {
    const accent = SECTOR_THEMES[s.id].accent;
    const label = s.shortName.toUpperCase();
    ctx.font = '800 14px system-ui, sans-serif';
    const w = ctx.measureText(label).width + 26;
    const x = s.cx - w / 2;
    // Placa acima da parede; se um corredor chegar por cima, desce para a parede ou o canto do piso
    const candidates = [s.y - BACK_WALL - WALL - 4, s.y - BACK_WALL + 2];
    let y = candidates.find((cy) => clearOfCorridors({ x, y: cy, width: w, height: 22 }));
    let px = x;
    if (y === undefined) {
      px = s.x + 8;
      y = s.y + 8;
    }
    ctx.fillStyle = '#0A1022';
    rr(ctx, px, y, w, 22, 11);
    ctx.fill();
    ctx.strokeStyle = accent;
    ctx.lineWidth = 2;
    rr(ctx, px, y, w, 22, 11);
    ctx.stroke();
    ctx.fillStyle = '#F1F5FF';
    ctx.fillText(label, px + w / 2, y + 11.5);
  }
  ctx.textAlign = 'start';
  ctx.textBaseline = 'alphabetic';
}


// ---------------------------------------------------------------------------
// iluminação e detalhes extras

function paintLightPools(ctx: Ctx) {
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (const s of Object.values(WORLD_SECTORS)) {
    const accent = SECTOR_THEMES[s.id].accent;
    const r = Math.max(s.width, s.height) * 0.62;
    const g = ctx.createRadialGradient(s.cx, s.cy, 10, s.cx, s.cy, r);
    g.addColorStop(0, hexA(accent, 0.13));
    g.addColorStop(1, hexA(accent, 0));
    ctx.fillStyle = g;
    ctx.save();
    rr(ctx, s.x, s.y, s.width, s.height, 12);
    ctx.clip();
    ctx.fillRect(s.x, s.y, s.width, s.height);
    ctx.restore();
  }
  ctx.restore();
  // Vinheta nos cantos de cada sala (profundidade)
  for (const s of Object.values(WORLD_SECTORS)) {
    const g = ctx.createRadialGradient(s.cx, s.cy, Math.min(s.width, s.height) * 0.35, s.cx, s.cy, Math.max(s.width, s.height) * 0.75);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(1, 'rgba(0,0,0,0.32)');
    ctx.save();
    rr(ctx, s.x, s.y, s.width, s.height, 12);
    ctx.clip();
    ctx.fillStyle = g;
    ctx.fillRect(s.x, s.y, s.width, s.height);
    ctx.restore();
  }
}

function hexA(hex: string, a: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}

function emblem(id: RoomSectorId, draw: (cx: number, cy: number) => void) {
  const s = WORLD_SECTORS[id];
  // tenta centro, depois metade de baixo e de cima
  for (const [fx, fy] of [[0.5, 0.5], [0.5, 0.72], [0.5, 0.3], [0.3, 0.5], [0.7, 0.5]]) {
    const cx = s.x + s.width * fx;
    const cy = s.y + s.height * fy;
    const box = { x: cx - 34, y: cy - 34, width: 68, height: 68 };
    const blocked = WORLD_OBSTACLES.some((o) => intersects(o, box, 6));
    if (clearOfTaskZones(box, 20) && !blocked) {
      draw(cx, cy);
      return;
    }
  }
}

function paintExtraProps(ctx: Ctx) {
  const S = WORLD_SECTORS;

  // MOTORES: grelhas de exaustão no piso + tanques de combustível no casco de baixo
  emblem('motores', (cx, cy) => {
    for (const dx of [-22, 22]) {
      ctx.fillStyle = '#121A30';
      rr(ctx, cx + dx - 16, cy - 16, 32, 32, 6);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 122, 0, 0.55)';
      ctx.lineWidth = 2;
      for (let i = -10; i <= 10; i += 5) {
        ctx.beginPath();
        ctx.moveTo(cx + dx - 11, cy + i);
        ctx.lineTo(cx + dx + 11, cy + i);
        ctx.stroke();
      }
    }
  });
  {
    const s = S.motores;
    for (let i = 0; i < 3; i += 1) {
      const r = { x: s.x + 30 + i * 46, y: s.y + s.height + WALL + 6, width: 36, height: 18 };
      if (!clearOfWalkable(r, 4)) continue;
      const g = ctx.createLinearGradient(0, r.y, 0, r.y + r.height);
      g.addColorStop(0, '#FFB15C');
      g.addColorStop(1, '#B3530A');
      ctx.fillStyle = g;
      rr(ctx, r.x, r.y, r.width, r.height, 9);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.35)';
      ctx.fillRect(r.x + 6, r.y + 3, r.width - 12, 3);
    }
  }

  // ELÉTRICA: raio no piso
  emblem('eletrica', (cx, cy) => {
    ctx.fillStyle = 'rgba(255, 214, 10, 0.22)';
    ctx.strokeStyle = 'rgba(255, 214, 10, 0.6)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(cx + 6, cy - 30);
    ctx.lineTo(cx - 16, cy + 4);
    ctx.lineTo(cx - 2, cy + 4);
    ctx.lineTo(cx - 8, cy + 30);
    ctx.lineTo(cx + 16, cy - 6);
    ctx.lineTo(cx + 2, cy - 6);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  });

  // NAVEGAÇÃO: holograma de rota no piso (estrelas ligadas)
  emblem('navegacao', (cx, cy) => {
    const pts: Array<[number, number]> = [[-28, 14], [-10, -18], [8, 6], [26, -22]];
    ctx.strokeStyle = 'rgba(0, 229, 255, 0.55)';
    ctx.lineWidth = 2;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    pts.forEach(([x, y], i) => (i ? ctx.lineTo(cx + x, cy + y) : ctx.moveTo(cx + x, cy + y)));
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = '#9EE7FF';
    glow(ctx, '#00E5FF', 8);
    for (const [x, y] of pts) {
      ctx.beginPath();
      ctx.arc(cx + x, cy + y, 3.5, 0, Math.PI * 2);
      ctx.fill();
    }
    noGlow(ctx);
  });

  // COMUNICAÇÕES: ondas de sinal no piso
  emblem('comunicacoes', (cx, cy) => {
    ctx.strokeStyle = 'rgba(217, 70, 239, 0.5)';
    ctx.lineWidth = 3;
    for (const r of [10, 20, 30]) {
      ctx.beginPath();
      ctx.arc(cx, cy + 10, r, -Math.PI * 0.8, -Math.PI * 0.2);
      ctx.stroke();
    }
    ctx.fillStyle = 'rgba(217, 70, 239, 0.7)';
    ctx.beginPath();
    ctx.arc(cx, cy + 10, 4, 0, Math.PI * 2);
    ctx.fill();
  });

  // HANGARES: nave auxiliar estacionada fora do casco (à direita)
  {
    const s = S.hangares;
    const cx = s.x + s.width + WALL + 46;
    const cy = s.cy + 40;
    const box = { x: cx - 40, y: cy - 24, width: 80, height: 48 };
    if (clearOfWalkable(box, 4)) shuttle(ctx, cx, cy);
  }
}

function shuttle(ctx: Ctx, cx: number, cy: number) {
  if (drawProp(ctx, 'nave-auxiliar', cx, cy, 80, 50)) return;
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.beginPath();
  ctx.ellipse(cx + 3, cy + 18, 34, 6, 0, 0, Math.PI * 2);
  ctx.fill();
  // asas
  ctx.fillStyle = '#5B74B8';
  ctx.beginPath();
  ctx.moveTo(cx - 10, cy - 4);
  ctx.lineTo(cx - 30, cy - 20);
  ctx.lineTo(cx - 22, cy);
  ctx.lineTo(cx - 30, cy + 18);
  ctx.lineTo(cx - 10, cy + 6);
  ctx.closePath();
  ctx.fill();
  // casco
  ctx.fillStyle = '#E8EEFF';
  ctx.beginPath();
  ctx.ellipse(cx, cy, 32, 13, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#FF7A00';
  ctx.fillRect(cx - 24, cy + 2, 40, 4);
  // cabine
  ctx.fillStyle = '#00B8D9';
  ctx.beginPath();
  ctx.ellipse(cx + 14, cy - 3, 10, 6, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.6)';
  ctx.fillRect(cx + 10, cy - 6, 5, 2);
}

/** Pinta o mapa inteiro (estático). O casco WebP opcional entra com baixa opacidade. */
export function paintShipMap(ctx: Ctx, hull?: CanvasImageSource | null, images?: MapArtImages): void {
  ART = images ?? { floors: {}, props: {} };
  paintSpace(ctx);
  if (hull) {
    ctx.globalAlpha = 0.16;
    ctx.drawImage(hull, 0, 0, WORLD_WIDTH, WORLD_HEIGHT);
    ctx.globalAlpha = 1;
  }
  paintHullAndWalls(ctx);
  paintCorridors(ctx);
  for (const id of Object.keys(WORLD_SECTORS) as RoomSectorId[]) paintSectorFloor(ctx, id);
  paintDoorways(ctx);
  paintLightPools(ctx);
  paintSectorProps(ctx);
  paintExtraProps(ctx);
  paintObstacles(ctx);
  paintNameplates(ctx);
}
