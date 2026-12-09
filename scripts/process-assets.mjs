import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

const ARTIFACT_DIR =
  '/Users/acs/.gemini/antigravity/brain/b9e0fe29-66db-4ed1-a6f6-214dd3a2b89c';
const PUBLIC_ASSETS_DIR = path.resolve('public/assets');

const STYLE_BASE =
  '2D cartoon game art inspired by Among Us, bold thick clean black ink outlines, vibrant flat cel-shading with crisp neon cyan and magenta rim-light highlights, playful sci-fi spaceship aesthetic for teenagers, high contrast, readable at small sizes, no text, no letters, no watermark.';

// 15 cores vibrantes alinhadas com src/data/suitColors.ts (mesmos IDs preservados!)
const SUIT_TARGETS = [
  { id: 'terracota', name: 'Vermelho Fogo', hex: '#FF2E54' },
  { id: 'laranja', name: 'Laranja Neon', hex: '#FF7A00' },
  { id: 'ouro', name: 'Amarelo Solar', hex: '#FFD60A' },
  { id: 'ocre', name: 'Dourado Âmbar', hex: '#FFB703' },
  { id: 'esmeralda', name: 'Verde Lima', hex: '#22FF88' },
  { id: 'pinho', name: 'Verde Esmeralda', hex: '#10B981' },
  { id: 'ciano', name: 'Ciano Laser', hex: '#00E5FF' },
  { id: 'ceu', name: 'Azul Elétrico', hex: '#38BDF8' },
  { id: 'oceano', name: 'Azul Cobalto', hex: '#2563EB' },
  { id: 'ameixa', name: 'Roxo Cósmico', hex: '#9333EA' },
  { id: 'coral', name: 'Rosa Choque', hex: '#FF3D9A' },
  { id: 'bronze', name: 'Marrom Meteoro', hex: '#B45309' },
  { id: 'grafite', name: 'Preto Espacial', hex: '#475569' },
  { id: 'prata', name: 'Prata Estelar', hex: '#94A3B8' },
  { id: 'marfim', name: 'Branco Lunar', hex: '#E2E8F0' },
];

function hexToRgb(hex) {
  const clean = hex.replace('#', '');
  return {
    r: parseInt(clean.slice(0, 2), 16),
    g: parseInt(clean.slice(2, 4), 16),
    b: parseInt(clean.slice(4, 6), 16),
  };
}

function rgbToHsv(r, g, b) {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d !== 0) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  const s = max === 0 ? 0 : d / max;
  const v = max;
  return { h, s, v };
}

function hsvToRgb(h, s, v) {
  const c = v * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = v - c;
  let rp = 0,
    gp = 0,
    bp = 0;
  if (h < 60) [rp, gp, bp] = [c, x, 0];
  else if (h < 120) [rp, gp, bp] = [x, c, 0];
  else if (h < 180) [rp, gp, bp] = [0, c, x];
  else if (h < 240) [rp, gp, bp] = [0, x, c];
  else if (h < 300) [rp, gp, bp] = [x, 0, c];
  else [rp, gp, bp] = [c, 0, x];
  return {
    r: Math.round((rp + m) * 255),
    g: Math.round((gp + m) * 255),
    b: Math.round((bp + m) * 255),
  };
}

/**
 * Remove fundo chroma-key conectado às bordas da imagem (flood-fill BFS) + suavização anti-halo.
 */
function removeChromaKeyEdgeFlood(buf, width, height, keyType) {
  const isBgColor = (r, g, b) => {
    if (keyType === 'green') {
      return g > 140 && g - Math.max(r, b) > 55;
    }
    // magenta
    return r > 140 && b > 140 && Math.min(r, b) - g > 55;
  };

  const visited = new Uint8Array(width * height);
  const queue = new Int32Array(width * height);
  let head = 0;
  let tail = 0;

  const pushIfBg = (x, y) => {
    if (x < 0 || x >= width || y < 0 || y >= height) return;
    const p = y * width + x;
    if (visited[p]) return;
    const idx = p * 4;
    if (isBgColor(buf[idx], buf[idx + 1], buf[idx + 2])) {
      visited[p] = 1;
      queue[tail++] = p;
    }
  };

  for (let x = 0; x < width; x++) {
    pushIfBg(x, 0);
    pushIfBg(x, height - 1);
  }
  for (let y = 0; y < height; y++) {
    pushIfBg(0, y);
    pushIfBg(width - 1, y);
  }

  while (head < tail) {
    const p = queue[head++];
    const idx = p * 4;
    buf[idx + 3] = 0;

    const x = p % width;
    const y = (p / width) | 0;
    if (x > 0) pushIfBg(x - 1, y);
    if (x + 1 < width) pushIfBg(x + 1, y);
    if (y > 0) pushIfBg(x, y - 1);
    if (y + 1 < height) pushIfBg(x, y + 1);
  }

  // Passo anti-halo: pixels diretamente vizinhos a fundo transparente com resíduo de chroma-key
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const p = y * width + x;
      if (visited[p]) continue;
      const idx = p * 4;
      const touchesTransparent =
        visited[p - 1] ||
        visited[p + 1] ||
        visited[p - width] ||
        visited[p + width];
      if (!touchesTransparent) continue;

      const r = buf[idx];
      const g = buf[idx + 1];
      const b = buf[idx + 2];
      if (keyType === 'green') {
        const excess = g - Math.max(r, b);
        if (excess > 18) {
          buf[idx + 1] = Math.max(r, b);
          if (excess > 45) buf[idx + 3] = 128;
        }
      } else {
        const excess = Math.min(r, b) - g;
        if (excess > 18) {
          buf[idx] = Math.min(r, g + 16);
          buf[idx + 2] = Math.min(b, g + 16);
          if (excess > 45) buf[idx + 3] = 128;
        }
      }
    }
  }
}

async function processSprite({
  srcFile,
  destRel,
  width,
  height,
  keyType,
  quality = 86,
}) {
  const srcPath = path.join(ARTIFACT_DIR, srcFile);
  const destPath = path.join(PUBLIC_ASSETS_DIR, destRel);
  await fs.mkdir(path.dirname(destPath), { recursive: true });

  const { data, info } = await sharp(srcPath)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const buf = Buffer.from(data);
  if (keyType) {
    removeChromaKeyEdgeFlood(buf, info.width, info.height, keyType);
  }

  let pipeline = sharp(buf, {
    raw: { width: info.width, height: info.height, channels: 4 },
  });

  if (keyType) {
    pipeline = pipeline.trim({ threshold: 10 });
  }

  await pipeline
    .resize(width, height, {
      fit: keyType ? 'contain' : 'cover',
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    })
    .webp({ quality, alphaQuality: 90 })
    .toFile(destPath);

  const stat = await fs.stat(destPath);
  return {
    path: `assets/${destRel}`,
    width,
    height,
    sizeKB: Number((stat.size / 1024).toFixed(1)),
  };
}

async function generateAllSuitAvatars(masterSrcFile) {
  const srcPath = path.join(ARTIFACT_DIR, masterSrcFile);
  const { data, info } = await sharp(srcPath)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const cleanMaster = Buffer.from(data);
  removeChromaKeyEdgeFlood(cleanMaster, info.width, info.height, 'green');

  const results = [];
  for (const suit of SUIT_TARGETS) {
    const targetRgb = hexToRgb(suit.hex);
    const targetHsv = rgbToHsv(targetRgb.r, targetRgb.g, targetRgb.b);
    const buf = Buffer.from(cleanMaster);

    for (let i = 0; i < buf.length; i += 4) {
      if (buf[i + 3] === 0) continue;
      const r = buf[i];
      const g = buf[i + 1];
      const b = buf[i + 2];
      const hsv = rgbToHsv(r, g, b);

      // Recolore somente os tons vermelhos do traje espacial, preservando contorno preto e visor ciano/branco
      const isSuitRed =
        hsv.s >= 0.35 &&
        hsv.v >= 0.2 &&
        (hsv.h <= 28 || hsv.h >= 332);

      if (isSuitRed) {
        // Mantém a profundidade de cel-shading do mestre (valor base ~0.88)
        const shadeRatio = Math.min(1.12, hsv.v / 0.88);
        const newV = Math.min(1, targetHsv.v * shadeRatio);
        const newS = Math.min(1, targetHsv.s * (0.85 + 0.15 * hsv.s));
        const rgb = hsvToRgb(targetHsv.h, newS, newV);
        buf[i] = rgb.r;
        buf[i + 1] = rgb.g;
        buf[i + 2] = rgb.b;
      }
    }

    const destRel = `avatars/astronaut-${suit.id}.webp`;
    const destPath = path.join(PUBLIC_ASSETS_DIR, destRel);
    await fs.mkdir(path.dirname(destPath), { recursive: true });

    await sharp(buf, {
      raw: { width: info.width, height: info.height, channels: 4 },
    })
      .trim({ threshold: 10 })
      .resize(160, 160, {
        fit: 'contain',
        background: { r: 0, g: 0, b: 0, alpha: 0 },
      })
      .webp({ quality: 86, alphaQuality: 90 })
      .toFile(destPath);

    const stat = await fs.stat(destPath);
    results.push({
      id: `avatar-${suit.id}`,
      suitColorId: suit.id,
      suitName: suit.name,
      path: `assets/${destRel}`,
      category: 'avatar',
      source: 'nano-banana-recolored',
      width: 160,
      height: 160,
      sizeKB: Number((stat.size / 1024).toFixed(1)),
      transparent: true,
    });
  }

  return results;
}

const SECTOR_SVG_FALLBACKS = {
  cafeteria: {
    prompt:
      'Single cartoon sci-fi glowing cyan crystal fuel canister beside a futuristic space mug, isolated centered on a completely flat pure solid bright lime green #00FF00 background.',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 160" fill="none">
  <rect x="26" y="34" width="60" height="94" rx="14" fill="#1E2B4D" stroke="#070B18" stroke-width="8"/>
  <rect x="40" y="18" width="32" height="18" rx="6" fill="#38BDF8" stroke="#070B18" stroke-width="7"/>
  <rect x="38" y="54" width="36" height="58" rx="8" fill="#0B1122" stroke="#070B18" stroke-width="5"/>
  <rect x="42" y="72" width="28" height="36" rx="4" fill="#00E5FF"/>
  <rect x="45" y="76" width="8" height="26" rx="3" fill="#B8F6FF"/>
  <path d="M98 76h34v40c0 9-7 14-17 14s-17-5-17-14V76Z" fill="#FF7A00" stroke="#070B18" stroke-width="7"/>
  <path d="M132 84h10c6 0 10 4 10 11s-4 11-10 11h-10" stroke="#070B18" stroke-width="7" stroke-linecap="round"/>
  <ellipse cx="115" cy="76" rx="17" ry="6" fill="#FFD60A" stroke="#070B18" stroke-width="6"/>
</svg>`,
  },
  motores: {
    prompt:
      'Single cartoon sci-fi spaceship thruster engine turbine with glowing blue-orange plasma flame core, isolated centered on a completely flat pure solid bright lime green #00FF00 background.',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 160" fill="none">
  <path d="M22 80c12-16 26-22 36-20l-6 20 6 20c-10 2-24-4-36-20Z" fill="#FF7A00" stroke="#070B18" stroke-width="7" stroke-linejoin="round"/>
  <path d="M36 80c8-8 16-10 22-8l-3 8 3 8c-6 2-14 0-22-8Z" fill="#00E5FF"/>
  <path d="M56 46h54l26 16v36l-26 16H56V46Z" fill="#2A3B66" stroke="#070B18" stroke-width="8" stroke-linejoin="round"/>
  <rect x="70" y="56" width="32" height="48" rx="6" fill="#11182D" stroke="#070B18" stroke-width="5"/>
  <rect x="76" y="64" width="20" height="10" rx="4" fill="#00E5FF"/>
  <rect x="76" y="84" width="20" height="10" rx="4" fill="#FFD60A"/>
</svg>`,
  },
  eletrica: {
    prompt:
      'Single cartoon sci-fi electrical junction box showing 3 horizontal parallel grey pipes crossed by 2 diagonal colorful glowing neon wires (orange and cyan), isolated centered on a completely flat pure solid bright lime green #00FF00 background.',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 160" fill="none">
  <rect x="20" y="20" width="120" height="120" rx="18" fill="#192340" stroke="#070B18" stroke-width="8"/>
  <rect x="30" y="42" width="100" height="12" rx="6" fill="#64748B" stroke="#070B18" stroke-width="5"/>
  <rect x="30" y="74" width="100" height="12" rx="6" fill="#64748B" stroke="#070B18" stroke-width="5"/>
  <rect x="30" y="106" width="100" height="12" rx="6" fill="#64748B" stroke="#070B18" stroke-width="5"/>
  <path d="M62 28L46 132" stroke="#070B18" stroke-width="14" stroke-linecap="round"/>
  <path d="M62 28L46 132" stroke="#FF7A00" stroke-width="7" stroke-linecap="round"/>
  <path d="M98 28L114 132" stroke="#070B18" stroke-width="14" stroke-linecap="round"/>
  <path d="M98 28L114 132" stroke="#00E5FF" stroke-width="7" stroke-linecap="round"/>
</svg>`,
  },
  reator: {
    prompt:
      'Single cartoon sci-fi reactor core module with 3 parallel glowing cyan and purple energy bars, isolated centered on a completely flat pure solid bright lime green #00FF00 background.',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 160" fill="none">
  <polygon points="80,14 138,46 138,114 80,146 22,114 22,46" fill="#192340" stroke="#070B18" stroke-width="8" stroke-linejoin="round"/>
  <rect x="44" y="46" width="72" height="16" rx="8" fill="#00E5FF" stroke="#070B18" stroke-width="6"/>
  <rect x="44" y="72" width="72" height="16" rx="8" fill="#D946EF" stroke="#070B18" stroke-width="6"/>
  <rect x="44" y="98" width="72" height="16" rx="8" fill="#22FF88" stroke="#070B18" stroke-width="6"/>
</svg>`,
  },
};

async function main() {
  const manifest = {
    generatedAt: new Date().toISOString(),
    styleBase: STYLE_BASE,
    assets: [],
  };

  const singleSpecs = [
    {
      id: 'logo-skeld',
      srcFile: 'logo_skeld_1796792916568.jpg',
      destRel: 'brand/logo-skeld.webp',
      category: 'brand',
      width: 256,
      height: 256,
      keyType: 'green',
      transparent: true,
      prompt:
        'Cute bold cartoon sci-fi spaceship flying diagonally with a glowing neon cyan 2x2 holographic grid hologram and purple/cyan star trail, isolated on #00FF00.',
    },
    {
      id: 'space-bg',
      srcFile: 'space_bg_1796792911255.jpg',
      destRel: 'backgrounds/space-bg.webp',
      category: 'background',
      width: 1280,
      height: 720,
      keyType: null,
      transparent: false,
      quality: 80,
      prompt:
        'Wide 16:9 deep outer space #070B18 cartoon background with subtle indigo/violet nebula glow, crisp twinkling stars and distant ringed planet.',
    },
    {
      id: 'skeld-hull',
      srcFile: 'skeld_hull_1796792913712.jpg',
      destRel: 'map/skeld-hull.webp',
      category: 'map',
      width: 960,
      height: 540,
      keyType: null,
      transparent: false,
      quality: 82,
      prompt:
        'Top-down 16:9 stylized cartoon sci-fi spaceship outer hull silhouette in dark navy with glowing neon cyan edge trim.',
    },
    {
      id: 'role-crewmate',
      srcFile: 'role_crewmate_1796792910667.jpg',
      destRel: 'roles/role-crewmate.webp',
      category: 'role',
      width: 256,
      height: 256,
      keyType: null,
      transparent: false,
      prompt:
        'Heroic 2D cartoon cyan astronaut crewmate holding a glowing neon lime-green wrench inside a dark circular sci-fi badge.',
    },
    {
      id: 'role-impostor',
      srcFile: 'role_impostor_1796792910806.jpg',
      destRel: 'roles/role-impostor.webp',
      category: 'role',
      width: 256,
      height: 256,
      keyType: null,
      transparent: false,
      prompt:
        'Mischievous 2D cartoon crimson-red astronaut impostor with glowing menacing visor shine and red-magenta sparks inside a dark badge.',
    },
    {
      id: 'role-ghost',
      srcFile: 'role_ghost_1796792914885.jpg',
      destRel: 'roles/role-ghost.webp',
      category: 'role',
      width: 192,
      height: 192,
      keyType: 'green',
      transparent: true,
      prompt:
        'Friendly translucent glowing sky-blue and violet cartoon astronaut ghost with wavy floating tail, isolated on #00FF00.',
    },
    {
      id: 'emergency-meeting',
      srcFile: 'emergency_meeting_1796792928045.jpg',
      destRel: 'effects/emergency-meeting.webp',
      category: 'effect',
      width: 512,
      height: 256,
      keyType: null,
      transparent: false,
      prompt:
        'Wide comic cartoon red emergency button under glass cover alongside a megaphone with electric yellow/orange burst rays.',
    },
    {
      id: 'elimination-effect',
      srcFile: 'elimination_effect_1796792937869.jpg',
      destRel: 'effects/elimination-effect.webp',
      category: 'effect',
      width: 512,
      height: 256,
      keyType: null,
      transparent: false,
      prompt:
        'Wide dramatic comic cartoon action burst showing an ejected astronaut helmet visor silhouette with neon crimson/magenta shockwave.',
    },
    {
      id: 'sabotage-alert',
      srcFile: 'sabotage_alert_1796792932439.jpg',
      destRel: 'effects/sabotage-alert.webp',
      category: 'effect',
      width: 512,
      height: 256,
      keyType: null,
      transparent: false,
      prompt:
        'Wide cartoon sci-fi electrical warning panel sparking with bright neon red and yellow short-circuit bolts and hazard stripes.',
    },
    {
      id: 'sector-armazem',
      srcFile: 'sector_armazem_1796792929714.jpg',
      destRel: 'sectors/sector-armazem.webp',
      category: 'sector',
      width: 160,
      height: 160,
      keyType: 'magenta',
      transparent: true,
      prompt:
        'Single cartoon sci-fi glowing holographic 2x2 calibration grid console tablet with cyan and yellow cells, isolated on #FF00FF.',
    },
    {
      id: 'sector-navegacao',
      srcFile: 'sector_navegacao_1796792926861.jpg',
      destRel: 'sectors/sector-navegacao.webp',
      category: 'sector',
      width: 160,
      height: 160,
      keyType: 'magenta',
      transparent: true,
      prompt:
        'Single cartoon sci-fi green neon circular radar screen targeting stylized grey cartoon asteroids, isolated on #FF00FF.',
    },
    {
      id: 'sector-hangares',
      srcFile: 'sector_hangares_1796792932014.jpg',
      destRel: 'sectors/sector-hangares.webp',
      category: 'sector',
      width: 160,
      height: 160,
      keyType: 'green',
      transparent: true,
      prompt:
        'Single cartoon sci-fi twin spaceship docking hangar bays framed by parallel glowing cyan guide beams, isolated on #00FF00.',
    },
    {
      id: 'sector-comunicacoes',
      srcFile: 'sector_comunicacoes_1796792934185.jpg',
      destRel: 'sectors/sector-comunicacoes.webp',
      category: 'sector',
      width: 160,
      height: 160,
      keyType: 'magenta',
      transparent: true,
      prompt:
        'Single cartoon sci-fi radio communications tower beside bright yellow sun casting sunbeams and shadow, isolated on #FF00FF.',
    },
    {
      id: 'sector-medbay',
      srcFile: 'sector_medbay_1796792928216.jpg',
      destRel: 'sectors/sector-medbay.webp',
      category: 'sector',
      width: 160,
      height: 160,
      keyType: 'magenta',
      transparent: true,
      prompt:
        'Single cartoon sci-fi medical scanner pad emitting bright emerald green neon scanning rings, isolated on #FF00FF.',
    },
  ];

  for (const spec of singleSpecs) {
    const out = await processSprite(spec);
    manifest.assets.push({
      id: spec.id,
      path: out.path,
      category: spec.category,
      source: 'nano-banana',
      width: out.width,
      height: out.height,
      sizeKB: out.sizeKB,
      transparent: spec.transparent,
      prompt: spec.prompt,
    });
  }

  for (const [sectorId, svgSpec] of Object.entries(SECTOR_SVG_FALLBACKS)) {
    const destRel = `sectors/sector-${sectorId}.svg`;
    const destPath = path.join(PUBLIC_ASSETS_DIR, destRel);
    await fs.mkdir(path.dirname(destPath), { recursive: true });
    await fs.writeFile(destPath, svgSpec.svg, 'utf8');
    const stat = await fs.stat(destPath);
    manifest.assets.push({
      id: `sector-${sectorId}`,
      path: `assets/${destRel}`,
      category: 'sector',
      source: 'svg-cartoon-matched (nano-banana quota 429 fallback)',
      width: 160,
      height: 160,
      sizeKB: Number((stat.size / 1024).toFixed(1)),
      transparent: true,
      prompt: svgSpec.prompt,
    });
  }

  const avatarEntries = await generateAllSuitAvatars(
    'astronaut_master_1796792912892.jpg',
  );
  manifest.assets.push(...avatarEntries);

  const manifestPath = path.join(PUBLIC_ASSETS_DIR, 'assets-manifest.json');
  await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');

  const totalKB = manifest.assets.reduce((acc, a) => acc + a.sizeKB, 0);
  console.log(
    `Processed ${manifest.assets.length} assets cleanly. Total size: ${totalKB.toFixed(1)} KB`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
