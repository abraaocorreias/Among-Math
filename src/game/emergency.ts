/**
 * MODO EMERGÊNCIA — reparo-relâmpago em 2 painéis (espelho da migration 0010).
 * Painel A fica no setor sabotado (religar fios); Painel B no setor parceiro
 * (sequência 1→6). Sem conta: a pressão do tempo já é o desafio.
 */
import { SABOTAGES_CATALOG } from '../data/tasksCatalog';
import { RoomSectorId, SabotageState } from '../types/game';

export type EmergencyPanelId = 'a' | 'b';

export interface EmergencyPanel {
  panel: EmergencyPanelId;
  sectorId: RoomSectorId;
  title: string;
  done: boolean;
}

export const WIRE_COLORS = ['vermelho', 'azul', 'amarelo', 'verde'] as const;
export type WireColor = (typeof WIRE_COLORS)[number];
export const SEQUENCE_LENGTH = 6;

export function getEmergencyPanels(sab: SabotageState | null | undefined): EmergencyPanel[] {
  if (!sab || sab.resolved) return [];
  const def = SABOTAGES_CATALOG[sab.id];
  return [
    { panel: 'a', sectorId: sab.sectorId, title: 'Religar os fios', done: Boolean(sab.repairs?.a) },
    { panel: 'b', sectorId: def.partnerSectorId, title: 'Sequência de estabilização', done: Boolean(sab.repairs?.b) },
  ];
}

export function isValidReflexPayload(panel: EmergencyPanelId, payload: Record<string, unknown>): boolean {
  if (panel === 'a') {
    const wires = payload.wires;
    if (!Array.isArray(wires) || wires.length !== WIRE_COLORS.length) return false;
    const ok = new Set<string>();
    for (const w of wires as Array<{ from?: unknown; to?: unknown }>) {
      if (typeof w?.from === 'string' && w.from === w.to && (WIRE_COLORS as readonly string[]).includes(w.from)) {
        ok.add(w.from);
      }
    }
    return ok.size === WIRE_COLORS.length;
  }
  const seq = payload.sequence;
  return (
    Array.isArray(seq) &&
    seq.length === SEQUENCE_LENGTH &&
    seq.every((v, i) => v === i + 1)
  );
}
