import { RoomSectorId } from '../types/game';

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
  },
  sectors: {
    cafeteria: './assets/sectors/sector-cafeteria.svg',
    armazem: './assets/sectors/sector-armazem.webp',
    motores: './assets/sectors/sector-motores.svg',
    navegacao: './assets/sectors/sector-navegacao.webp',
    eletrica: './assets/sectors/sector-eletrica.svg',
    reator: './assets/sectors/sector-reator.svg',
    hangares: './assets/sectors/sector-hangares.webp',
    comunicacoes: './assets/sectors/sector-comunicacoes.webp',
    medbay: './assets/sectors/sector-medbay.webp',
  } as Record<RoomSectorId, string>,
  avatarForSuit(suitColorId: string): string {
    return `./assets/avatars/astronaut-${suitColorId}.webp`;
  },
};
