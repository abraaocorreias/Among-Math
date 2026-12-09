import { SuitColor } from '../types/game';

export interface SuitColorVisual extends SuitColor {
  avatarSrc: string;
}

export const SUIT_COLORS: SuitColorVisual[] = [
  { id: 'terracota', name: 'Vermelho Fogo', hex: '#FF2E54', visorHex: '#7CE8FF', avatarSrc: './assets/avatars/astronaut-terracota.webp' },
  { id: 'laranja', name: 'Laranja Neon', hex: '#FF7A00', visorHex: '#7CE8FF', avatarSrc: './assets/avatars/astronaut-laranja.webp' },
  { id: 'ouro', name: 'Amarelo Solar', hex: '#FFD60A', visorHex: '#7CE8FF', avatarSrc: './assets/avatars/astronaut-ouro.webp' },
  { id: 'ocre', name: 'Dourado Âmbar', hex: '#FFB703', visorHex: '#7CE8FF', avatarSrc: './assets/avatars/astronaut-ocre.webp' },
  { id: 'esmeralda', name: 'Verde Lima', hex: '#22FF88', visorHex: '#7CE8FF', avatarSrc: './assets/avatars/astronaut-esmeralda.webp' },
  { id: 'pinho', name: 'Verde Esmeralda', hex: '#10B981', visorHex: '#7CE8FF', avatarSrc: './assets/avatars/astronaut-pinho.webp' },
  { id: 'ciano', name: 'Ciano Laser', hex: '#00E5FF', visorHex: '#D8F8FF', avatarSrc: './assets/avatars/astronaut-ciano.webp' },
  { id: 'ceu', name: 'Azul Elétrico', hex: '#38BDF8', visorHex: '#E6F9FF', avatarSrc: './assets/avatars/astronaut-ceu.webp' },
  { id: 'oceano', name: 'Azul Cobalto', hex: '#2563EB', visorHex: '#7CE8FF', avatarSrc: './assets/avatars/astronaut-oceano.webp' },
  { id: 'ameixa', name: 'Roxo Cósmico', hex: '#9333EA', visorHex: '#7CE8FF', avatarSrc: './assets/avatars/astronaut-ameixa.webp' },
  { id: 'coral', name: 'Rosa Choque', hex: '#FF3D9A', visorHex: '#7CE8FF', avatarSrc: './assets/avatars/astronaut-coral.webp' },
  { id: 'bronze', name: 'Marrom Meteoro', hex: '#B45309', visorHex: '#7CE8FF', avatarSrc: './assets/avatars/astronaut-bronze.webp' },
  { id: 'grafite', name: 'Preto Espacial', hex: '#475569', visorHex: '#7CE8FF', avatarSrc: './assets/avatars/astronaut-grafite.webp' },
  { id: 'prata', name: 'Prata Estelar', hex: '#94A3B8', visorHex: '#7CE8FF', avatarSrc: './assets/avatars/astronaut-prata.webp' },
  { id: 'marfim', name: 'Branco Lunar', hex: '#E2E8F0', visorHex: '#7CE8FF', avatarSrc: './assets/avatars/astronaut-marfim.webp' },
];

export function getSuitColor(id: string): SuitColorVisual {
  return SUIT_COLORS.find((c) => c.id === id) ?? SUIT_COLORS[0];
}
