import { RoomSectorId } from '../types/game';

export interface SectorMeta {
  id: RoomSectorId;
  name: string;
  shortName: string;
  description: string;
  x: number;
  y: number;
  width: number;
  height: number;
  neighbors: RoomSectorId[];
}

export const SKELD_SECTORS: Record<RoomSectorId, SectorMeta> = {
  reator: {
    id: 'reator',
    name: 'Reator',
    shortName: 'Reator',
    description: 'Núcleo de energia com barras paralelas.',
    x: 40,
    y: 185,
    width: 145,
    height: 150,
    neighbors: ['motores', 'eletrica'],
  },
  motores: {
    id: 'motores',
    name: 'Sala dos Motores',
    shortName: 'Motores',
    description: 'Propulsores de combustível da nave.',
    x: 195,
    y: 45,
    width: 165,
    height: 115,
    neighbors: ['reator', 'medbay', 'cafeteria'],
  },
  eletrica: {
    id: 'eletrica',
    name: 'Elétrica',
    shortName: 'Elétrica',
    description: 'Dutos paralelos de fiação principal.',
    x: 205,
    y: 355,
    width: 165,
    height: 130,
    neighbors: ['reator', 'armazem', 'medbay'],
  },
  medbay: {
    id: 'medbay',
    name: 'Ala Médica (MedBay)',
    shortName: 'Ala Médica',
    description: 'Scanner médico de confirmação da tripulação.',
    x: 260,
    y: 195,
    width: 145,
    height: 120,
    neighbors: ['motores', 'cafeteria', 'eletrica'],
  },
  cafeteria: {
    id: 'cafeteria',
    name: 'Cafeteria',
    shortName: 'Cafeteria',
    description: 'Ponto central com botão de Reunião de Emergência.',
    x: 430,
    y: 55,
    width: 190,
    height: 155,
    neighbors: ['motores', 'medbay', 'armazem', 'hangares', 'navegacao'],
  },
  armazem: {
    id: 'armazem',
    name: 'Armazém',
    shortName: 'Armazém',
    description: 'Estoque de pilhas, módulos e créditos espaciais.',
    x: 440,
    y: 340,
    width: 175,
    height: 155,
    neighbors: ['cafeteria', 'eletrica', 'comunicacoes'],
  },
  comunicacoes: {
    id: 'comunicacoes',
    name: 'Comunicações',
    shortName: 'Comunicações',
    description: 'Torre principal de rádio e sensores solares.',
    x: 650,
    y: 365,
    width: 170,
    height: 130,
    neighbors: ['armazem', 'hangares', 'navegacao'],
  },
  hangares: {
    id: 'hangares',
    name: 'Hangares',
    shortName: 'Hangares',
    description: 'Asas A e B com docas espaciais paralelas.',
    x: 660,
    y: 195,
    width: 140,
    height: 125,
    neighbors: ['cafeteria', 'navegacao', 'comunicacoes'],
  },
  navegacao: {
    id: 'navegacao',
    name: 'Navegação',
    shortName: 'Navegação',
    description: 'Canhão de asteroides e leme da Skeld.',
    x: 785,
    y: 70,
    width: 145,
    height: 130,
    neighbors: ['cafeteria', 'hangares', 'comunicacoes'],
  },
};

export const SECTOR_LIST: SectorMeta[] = Object.values(SKELD_SECTORS);

/** Conexões únicas para desenhar corredores no SVG sem duplicar linhas */
export const SKELD_CORRIDORS: Array<[RoomSectorId, RoomSectorId]> = [
  ['reator', 'motores'],
  ['reator', 'eletrica'],
  ['motores', 'medbay'],
  ['motores', 'cafeteria'],
  ['medbay', 'cafeteria'],
  ['medbay', 'eletrica'],
  ['eletrica', 'armazem'],
  ['cafeteria', 'armazem'],
  ['cafeteria', 'hangares'],
  ['cafeteria', 'navegacao'],
  ['armazem', 'comunicacoes'],
  ['hangares', 'navegacao'],
  ['hangares', 'comunicacoes'],
  ['navegacao', 'comunicacoes'],
];

export function areSectorsAdjacent(a: RoomSectorId, b: RoomSectorId): boolean {
  if (a === b) return true;
  return SKELD_SECTORS[a].neighbors.includes(b);
}
