import { describe, expect, it } from 'vitest';
import { getEmergencyPanels, isValidReflexPayload } from '../game/emergency';
import { getEmergencyPanelPoint, isPointWalkable } from '../game/skeldWorld';
import { SabotageState } from '../types/game';

const sab: SabotageState = {
  id: 'sabotage_eletrica',
  sectorId: 'eletrica',
  title: 'Curto-Circuito na Elétrica',
  triggeredByPlayerId: '',
  expiresAt: Date.now() + 45_000,
  resolved: false,
  repairs: { a: true, b: false },
};

describe('Modo Emergência', () => {
  it('cria 2 painéis em setores diferentes (espelho de _emergency_partner_sector)', () => {
    const panels = getEmergencyPanels(sab);
    expect(panels.map((p) => p.sectorId)).toEqual(['eletrica', 'reator']);
    expect(panels.map((p) => p.done)).toEqual([true, false]);
    expect(getEmergencyPanels({ ...sab, id: 'sabotage_cafeteria', sectorId: 'cafeteria' })[1].sectorId).toBe('navegacao');
    expect(getEmergencyPanels({ ...sab, resolved: true })).toEqual([]);
  });

  it('valida os minijogos igual ao servidor', () => {
    const wires = ['vermelho', 'azul', 'amarelo', 'verde'].map((c) => ({ from: c, to: c }));
    expect(isValidReflexPayload('a', { wires })).toBe(true);
    expect(isValidReflexPayload('a', { wires: [...wires.slice(0, 3), { from: 'verde', to: 'azul' }] })).toBe(false);
    expect(isValidReflexPayload('a', { wires: wires.slice(0, 3) })).toBe(false);
    expect(isValidReflexPayload('b', { sequence: [1, 2, 3, 4, 5, 6] })).toBe(true);
    expect(isValidReflexPayload('b', { sequence: [1, 2, 4, 3, 5, 6] })).toBe(false);
  });

  it('painéis ficam em ponto andável de cada setor', () => {
    for (const id of ['eletrica', 'reator', 'cafeteria', 'navegacao'] as const) {
      const p = getEmergencyPanelPoint(id);
      expect(isPointWalkable(p.x, p.y, false)).toBe(true);
    }
  });
});
