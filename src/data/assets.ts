import { RoomSectorId } from '../types/game';

export type MapPropName =
  | 'antena-parabolica'
  | 'botao-reuniao'
  | 'caixote'
  | 'console-navegacao'
  | 'maca-medica'
  | 'mesa-redonda'
  | 'nave-auxiliar'
  | 'painel-reparo'
  | 'pilha-caixotes'
  | 'quadro-eletrico'
  | 'reator-nucleo'
  | 'scanner-chao'
  | 'terminal-task'
  | 'turbina';

export const GAME_ASSETS = {
  logo: './assets/brand/logo-skeld.webp',
  spaceBg: './assets/backgrounds/space-bg.webp',
  skeldHull: './assets/map/skeld-hull.webp',
  roles: {
    crewmate: './assets/roles/role-crewmate.webp',
    impostor: './assets/roles/role-impostor.webp',
    ghost: './assets/roles/role-ghost.webp',
  },
  effects: {
    emergencyMeeting: './assets/effects/emergency-meeting.webp',
    elimination: './assets/effects/elimination-effect.webp',
    sabotage: './assets/effects/sabotage-alert.webp',
    emergencyOverlay: './assets/effects/emergency-overlay.webp',
    repairWires: './assets/effects/repair-wires.webp',
    repairSequence: './assets/effects/repair-sequence.webp',
  },
  sectors: {
    cafeteria: './assets/sectors/sector-cafeteria.webp',
    armazem: './assets/sectors/sector-armazem.webp',
    motores: './assets/sectors/sector-motores.webp',
    navegacao: './assets/sectors/sector-navegacao.webp',
    eletrica: './assets/sectors/sector-eletrica.webp',
    reator: './assets/sectors/sector-reator.webp',
    hangares: './assets/sectors/sector-hangares.webp',
    comunicacoes: './assets/sectors/sector-comunicacoes.webp',
    medbay: './assets/sectors/sector-medbay.webp',
  } as Record<RoomSectorId, string>,
  avatarForSuit(suitColorId: string): string {
    return `./assets/avatars/astronaut-${suitColorId}.webp`;
  },
  walkForSuit(suitColorId: string): string {
    return `./assets/avatars/walk/astronaut-${suitColorId}-walk.webp`;
  },
  downForSuit(suitColorId: string): string {
    return `./assets/avatars/down/astronaut-${suitColorId}-down.webp`;
  },
  ghostForSuit(suitColorId: string): string {
    return `./assets/avatars/ghost/astronaut-${suitColorId}-ghost.webp`;
  },
  floor(sectorId: RoomSectorId): string {
    return `./assets/map/floors/${sectorId}.webp`;
  },
  prop(name: MapPropName): string {
    return `./assets/map/props/${name}.webp`;
  },
};
