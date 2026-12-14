import { GAME_ASSETS } from '../data/assets';
import { readyImage } from './imageCache';
/**
 * Cache de sprites para o Modo Andar (Chromebook-friendly):
 * - avatares redimensionados UMA vez para o tamanho de desenho (evita reamostrar o WebP a cada quadro);
 * - corpo caído desenhado proceduralmente (arte original Neon + Cartoon), 1 canvas por cor de traje.
 */

const avatarCache = new Map<string, HTMLCanvasElement>();
const bodyCache = new Map<string, HTMLCanvasElement>();

function makeCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

/** Avatar já reduzido para `size`×`size` (null enquanto a imagem não carregou). */
export function getAvatarSprite(key: string, img: HTMLImageElement | undefined, size: number): HTMLCanvasElement | null {
  const cacheKey = `${key}:${size}`;
  const hit = avatarCache.get(cacheKey);
  if (hit) return hit;
  if (!img || !img.complete || img.naturalWidth === 0) return null;
  const c = makeCanvas(size, size);
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, size, size);
  avatarCache.set(cacheKey, c);
  return c;
}

function shade(hex: string, amount: number): string {
  const n = parseInt(hex.replace('#', ''), 16);
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  const r = clamp(((n >> 16) & 255) * (1 + amount));
  const g = clamp(((n >> 8) & 255) * (1 + amount));
  const b = clamp((n & 255) * (1 + amount));
  return `rgb(${r}, ${g}, ${b})`;
}

export const BODY_SPRITE_W = 84;
export const BODY_SPRITE_H = 56;

/**
 * Tripulante "nocauteado" deitado de lado: traje na cor da vítima, mochila, viseira
 * trincada com olhinhos em X e uma faísca de alerta. Desenho próprio do projeto.
 */
export function getBodySprite(suitHex: string): HTMLCanvasElement {
  const hit = bodyCache.get(suitHex);
  if (hit) return hit;
  const c = makeCanvas(BODY_SPRITE_W, BODY_SPRITE_H);
  const ctx = c.getContext('2d')!;
  const cx = 40;
  const cy = 34;

  // Sombra no chão
  ctx.fillStyle = 'rgba(0, 0, 0, 0.4)';
  ctx.beginPath();
  ctx.ellipse(cx + 2, cy + 14, 34, 7, 0, 0, Math.PI * 2);
  ctx.fill();

  // Mochila (atrás do corpo)
  ctx.fillStyle = shade(suitHex, -0.35);
  roundRect(ctx, cx - 22, cy - 22, 30, 10, 5);
  ctx.fill();

  // Pernas (esticadas para a esquerda)
  ctx.fillStyle = shade(suitHex, -0.15);
  roundRect(ctx, cx - 36, cy - 2, 20, 9, 4.5);
  ctx.fill();
  roundRect(ctx, cx - 34, cy + 6, 18, 8, 4);
  ctx.fill();

  // Tronco deitado (cápsula)
  ctx.fillStyle = suitHex;
  ctx.strokeStyle = '#0A0F22';
  ctx.lineWidth = 3;
  roundRect(ctx, cx - 22, cy - 14, 48, 26, 13);
  ctx.fill();
  ctx.stroke();

  // Brilho cartoon do traje
  ctx.fillStyle = 'rgba(255, 255, 255, 0.28)';
  roundRect(ctx, cx - 14, cy - 11, 26, 5, 2.5);
  ctx.fill();

  // Viseira virada para cima, trincada
  ctx.fillStyle = '#9FE8FF';
  ctx.strokeStyle = '#0A0F22';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.ellipse(cx + 18, cy - 4, 11, 8, -0.25, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.strokeStyle = 'rgba(10, 15, 34, 0.75)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(cx + 12, cy - 10);
  ctx.lineTo(cx + 17, cy - 4);
  ctx.lineTo(cx + 14, cy + 1);
  ctx.moveTo(cx + 17, cy - 4);
  ctx.lineTo(cx + 24, cy - 6);
  ctx.stroke();

  // Olhinhos em X
  ctx.strokeStyle = '#0A0F22';
  ctx.lineWidth = 2;
  for (const ex of [cx + 16, cx + 23]) {
    ctx.beginPath();
    ctx.moveTo(ex - 2.5, cy - 6.5);
    ctx.lineTo(ex + 2.5, cy - 1.5);
    ctx.moveTo(ex + 2.5, cy - 6.5);
    ctx.lineTo(ex - 2.5, cy - 1.5);
    ctx.stroke();
  }

  // Faísca de alerta acima
  ctx.fillStyle = '#FFD60A';
  ctx.strokeStyle = '#0A0F22';
  ctx.lineWidth = 2;
  ctx.beginPath();
  const sx = cx + 30;
  const sy = 10;
  ctx.moveTo(sx, sy - 9);
  ctx.lineTo(sx + 3, sy - 2);
  ctx.lineTo(sx + 9, sy);
  ctx.lineTo(sx + 3, sy + 2);
  ctx.lineTo(sx, sy + 9);
  ctx.lineTo(sx - 3, sy + 2);
  ctx.lineTo(sx - 9, sy);
  ctx.lineTo(sx - 3, sy - 2);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  bodyCache.set(suitHex, c);
  return c;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

// ---------------------------------------------------------------------------
// Terminais de task e botão de emergência (pré-renderizados, 1 canvas cada)

const markerCache = new Map<string, HTMLCanvasElement>();
export const MARKER_SIZE = 56;

/** Terminal de task: pedestal + tela. `todo` mostra "!" amarelo; `done` mostra ✓ verde. */
export function getTaskTerminalSprite(state: 'todo' | 'done'): HTMLCanvasElement {
  const key = `task:${state}`;
  const hit = markerCache.get(key);
  if (hit) return hit;
  const c = makeCanvas(MARKER_SIZE, MARKER_SIZE);
  const ctx = c.getContext('2d')!;
  const color = state === 'done' ? '#22FF88' : '#FFD60A';
  const cx = MARKER_SIZE / 2;

  ctx.fillStyle = 'rgba(0,0,0,0.4)';
  ctx.beginPath();
  ctx.ellipse(cx, 47, 17, 5, 0, 0, Math.PI * 2);
  ctx.fill();
  // Pedestal
  ctx.fillStyle = '#3A4E86';
  roundRect(ctx, cx - 7, 30, 14, 17, 3);
  ctx.fill();
  ctx.fillStyle = '#2B3B6B';
  roundRect(ctx, cx - 13, 43, 26, 6, 3);
  ctx.fill();
  // Tela inclinada
  ctx.fillStyle = '#5B74B8';
  roundRect(ctx, cx - 18, 8, 36, 25, 6);
  ctx.fill();
  ctx.fillStyle = '#081028';
  roundRect(ctx, cx - 14, 11, 28, 18, 4);
  ctx.fill();
  ctx.shadowColor = color;
  ctx.shadowBlur = 8;
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  if (state === 'done') {
    ctx.beginPath();
    ctx.moveTo(cx - 6, 20);
    ctx.lineTo(cx - 1, 25);
    ctx.lineTo(cx + 7, 15);
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.moveTo(cx, 14);
    ctx.lineTo(cx, 22);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, 26, 1.8, 0, Math.PI * 2);
    ctx.fill();
  }
  markerCache.set(key, c);
  return c;
}

/** Botão de reunião: mesa redonda com cúpula vermelha. */
export function getEmergencyButtonSprite(): HTMLCanvasElement {
  const hit = markerCache.get('emergency');
  if (hit) return hit;
  const c = makeCanvas(MARKER_SIZE, MARKER_SIZE);
  const ctx = c.getContext('2d')!;
  const cx = MARKER_SIZE / 2;
  ctx.fillStyle = 'rgba(0,0,0,0.4)';
  ctx.beginPath();
  ctx.ellipse(cx, 44, 22, 7, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#5B74B8';
  ctx.beginPath();
  ctx.ellipse(cx, 36, 22, 9, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#C9D4F2';
  ctx.beginPath();
  ctx.ellipse(cx, 32, 22, 9, 0, 0, Math.PI * 2);
  ctx.fill();
  // Cúpula
  const g = ctx.createRadialGradient(cx - 4, 20, 2, cx, 26, 14);
  g.addColorStop(0, '#FF9AAE');
  g.addColorStop(1, '#D6123A');
  ctx.fillStyle = g;
  ctx.shadowColor = '#FF2E54';
  ctx.shadowBlur = 12;
  ctx.beginPath();
  ctx.ellipse(cx, 29, 12, 9, 0, Math.PI, 0);
  ctx.ellipse(cx, 29, 12, 4, 0, 0, Math.PI);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.fillStyle = 'rgba(255,255,255,0.6)';
  ctx.beginPath();
  ctx.ellipse(cx - 4, 23, 4, 2, -0.4, 0, Math.PI * 2);
  ctx.fill();
  markerCache.set('emergency', c);
  return c;
}

/** Painel de reparo do Modo Emergência: caixa com luz giratória (vermelho) ou ✓ (verde). */
export function getRepairPanelSprite(done: boolean): HTMLCanvasElement {
  const key = `repair:${done}`;
  const hit = markerCache.get(key);
  if (hit) return hit;
  const c = makeCanvas(MARKER_SIZE, MARKER_SIZE);
  const ctx = c.getContext('2d')!;
  const cx = MARKER_SIZE / 2;
  const color = done ? '#22FF88' : '#FF2E54';
  ctx.fillStyle = 'rgba(0,0,0,0.4)';
  ctx.beginPath();
  ctx.ellipse(cx, 48, 20, 5, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#3A4E86';
  roundRect(ctx, cx - 18, 16, 36, 32, 6);
  ctx.fill();
  ctx.strokeStyle = '#0A0F22';
  ctx.lineWidth = 2.5;
  ctx.stroke();
  // faixas de perigo
  ctx.save();
  roundRect(ctx, cx - 14, 36, 28, 8, 2);
  ctx.clip();
  ctx.fillStyle = '#FFD60A';
  ctx.fillRect(cx - 14, 36, 28, 8);
  ctx.fillStyle = '#0A0F22';
  for (let x = cx - 20; x < cx + 16; x += 8) {
    ctx.beginPath();
    ctx.moveTo(x, 44);
    ctx.lineTo(x + 4, 44);
    ctx.lineTo(x + 8, 36);
    ctx.lineTo(x + 4, 36);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
  // tela/ícone
  ctx.fillStyle = '#081028';
  roundRect(ctx, cx - 12, 20, 24, 13, 3);
  ctx.fill();
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.shadowColor = color;
  ctx.shadowBlur = 8;
  if (done) {
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(cx - 5, 26);
    ctx.lineTo(cx - 1, 30);
    ctx.lineTo(cx + 6, 22);
    ctx.stroke();
  } else {
    ctx.font = '900 11px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('!', cx, 31);
  }
  // sirene no topo
  ctx.beginPath();
  ctx.ellipse(cx, 14, 8, 7, 0, Math.PI, 0);
  ctx.fill();
  ctx.shadowBlur = 0;
  markerCache.set(key, c);
  return c;
}

// ---------------------------------------------------------------------------
// Pacote de assets (WebP): usa a imagem quando pronta, senão o procedural acima.

const packCache = new Map<string, HTMLCanvasElement>();

function fromImage(
  key: string,
  img: HTMLImageElement | null,
  w: number,
  h: number,
  sx = 0,
  sy = 0,
  sw?: number,
  sh?: number,
): HTMLCanvasElement | null {
  const hit = packCache.get(key);
  if (hit) return hit;
  if (!img) return null;
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, sx, sy, sw ?? img.naturalWidth, sh ?? img.naturalHeight, 0, 0, w, h);
  packCache.set(key, c);
  return c;
}

/** Quadro `frame` (0–3) da folha de caminhada 512×128, reduzido para size×size. */
export function getWalkFrame(suitId: string, frame: number, size: number): HTMLCanvasElement | null {
  const f = ((frame % 4) + 4) % 4;
  return fromImage(`walk:${suitId}:${f}:${size}`, readyImage(GAME_ASSETS.walkForSuit(suitId)), size, size, f * 128, 0, 128, 128);
}

export function getGhostSprite(suitId: string, size: number): HTMLCanvasElement | null {
  return fromImage(`ghost:${suitId}:${size}`, readyImage(GAME_ASSETS.ghostForSuit(suitId)), size, size);
}

/** Corpo caído do pacote (168×112 → 84×56) com fallback para o procedural. */
export function getBodySpriteFor(suitId: string, suitHex: string): HTMLCanvasElement {
  return (
    fromImage(`down:${suitId}`, readyImage(GAME_ASSETS.downForSuit(suitId)), BODY_SPRITE_W, BODY_SPRITE_H) ??
    getBodySprite(suitHex)
  );
}

function overlayBadge(base: HTMLCanvasElement, key: string, color: string, symbol: '!' | '✓'): HTMLCanvasElement {
  const hit = packCache.get(key);
  if (hit) return hit;
  const c = makeCanvas(base.width, base.height);
  const ctx = c.getContext('2d')!;
  ctx.drawImage(base, 0, 0);
  ctx.fillStyle = color;
  ctx.strokeStyle = '#0A0F22';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(base.width - 10, 10, 9, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#0A0F22';
  ctx.font = '900 12px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(symbol, base.width - 10, 10.5);
  packCache.set(key, c);
  return c;
}

export function getTaskMarker(state: 'todo' | 'done'): HTMLCanvasElement {
  const base = fromImage('prop:terminal', readyImage(GAME_ASSETS.prop('terminal-task')), MARKER_SIZE, MARKER_SIZE);
  if (!base) return getTaskTerminalSprite(state);
  return state === 'done'
    ? overlayBadge(base, 'prop:terminal:done', '#22FF88', '✓')
    : overlayBadge(base, 'prop:terminal:todo', '#FFD60A', '!');
}

export function getEmergencyButtonMarker(): HTMLCanvasElement {
  return fromImage('prop:botao', readyImage(GAME_ASSETS.prop('botao-reuniao')), MARKER_SIZE, MARKER_SIZE) ?? getEmergencyButtonSprite();
}

export function getRepairPanelMarker(done: boolean): HTMLCanvasElement {
  const base = fromImage('prop:reparo', readyImage(GAME_ASSETS.prop('painel-reparo')), MARKER_SIZE, MARKER_SIZE);
  if (!base) return getRepairPanelSprite(done);
  return done ? overlayBadge(base, 'prop:reparo:done', '#22FF88', '✓') : base;
}
