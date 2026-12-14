/**
 * Carregador de imagens com cache (1 HTMLImageElement por URL).
 * Imagem que falhar fica marcada e o desenho procedural continua como reserva.
 */
const cache = new Map<string, HTMLImageElement>();
const failed = new Set<string>();

export function loadImage(src: string, onLoad?: () => void): HTMLImageElement | null {
  if (failed.has(src)) return null;
  let img = cache.get(src);
  if (!img) {
    img = new Image();
    img.decoding = 'async';
    img.onerror = () => failed.add(src);
    if (onLoad) img.addEventListener('load', onLoad, { once: true });
    img.src = src;
    cache.set(src, img);
  }
  return img;
}

/** Só devolve a imagem se ela já estiver pronta para desenhar. */
export function readyImage(src: string): HTMLImageElement | null {
  const img = loadImage(src);
  return img && img.complete && img.naturalWidth > 0 ? img : null;
}

/** Pré-carrega uma lista e chama `done` uma vez quando todas terminarem (com ou sem erro). */
export function preloadImages(srcs: string[], done: () => void): void {
  let pending = srcs.length;
  if (pending === 0) {
    done();
    return;
  }
  const tick = () => {
    pending -= 1;
    if (pending === 0) done();
  };
  for (const src of srcs) {
    const img = loadImage(src);
    if (!img || (img.complete && img.naturalWidth > 0)) tick();
    else {
      img.addEventListener('load', tick, { once: true });
      img.addEventListener('error', tick, { once: true });
    }
  }
}
