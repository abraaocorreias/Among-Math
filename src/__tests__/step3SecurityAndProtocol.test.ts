/// <reference types="vite/client" />
import { describe, expect, it } from 'vitest';
import gitignoreRaw from '../../.gitignore?raw';
import deployWorkflowRaw from '../../.github/workflows/deploy-pages.yml?raw';
import keepaliveWorkflowRaw from '../../.github/workflows/supabase-keepalive.yml?raw';
import verifyRlsScriptRaw from '../../scripts/verify-rls.mjs?raw';
import schemaSqlRaw from '../../supabase/migrations/0001_schema_and_rls.sql?raw';
import sqlBundleRaw from '../../supabase/bundle_for_sql_editor.sql?raw';
import viteConfigRaw from '../../vite.config.ts?raw';
import { SABOTAGES_CATALOG, TASKS_CATALOG } from '../data/tasksCatalog';
import { validateLocalSabotageStep, validateLocalTaskStep } from '../dev/localAnswerKeys';
import { ClockSync, MOVE_DEBOUNCE_MS } from '../services/realtimeAdapter';
import { ANONYMOUS_RETRY_DELAYS_MS, isRateLimitError } from '../services/supabaseClient';

describe('Segurança do Bundle, ClockSync e Protocolo Etapa 3', () => {
  it('remove gabaritos do catálogo público (TASKS_CATALOG e SABOTAGES_CATALOG)', () => {
    const serialized = JSON.stringify({ TASKS_CATALOG, SABOTAGES_CATALOG });
    for (const secretField of [
      'expectedWaterA',
      'expectedWaterB',
      'correctVerdict',
      'isCorrect',
      'expectedFactor',
      'expectedBottomRight',
      'crossProduct',
      'expectedX',
      'expectedA',
      'expectedB',
    ]) {
      expect(serialized).not.toContain(`"${secretField}"`);
    }
  });

  it('sincroniza relógio com servidor (ClockSync) para eliminar skew em Chromebooks', () => {
    const clock = new ClockSync();
    const fakeServerNow = Date.now() + 120_000; // cliente atrasado 2 minutos
    clock.sync(fakeServerNow);
    const remaining = clock.remainingSeconds(fakeServerNow + 45_000);
    expect(remaining).toBeGreaterThanOrEqual(44);
    expect(remaining).toBeLessThanOrEqual(46);
    expect(MOVE_DEBOUNCE_MS).toBeGreaterThanOrEqual(500);
  });

  it('identifica erro HTTP 429 / over_request_rate_limit para backoff em Wi-Fi escolar', () => {
    expect(ANONYMOUS_RETRY_DELAYS_MS).toEqual([1500, 3500, 7000]);
    expect(isRateLimitError({ status: 429 })).toBe(true);
    expect(isRateLimitError({ code: 'over_request_rate_limit' })).toBe(true);
    expect(isRateLimitError({ message: 'Email rate limit exceeded' })).toBe(true);
    expect(isRateLimitError({ status: 400, message: 'Invalid login' })).toBe(false);
  });

  it('configura deploy Pages, keep-alive, .gitignore privado e script RLS PASSOU/FALHOU', () => {
    expect(viteConfigRaw).toContain("base: './'");
    expect(deployWorkflowRaw).toContain('VITE_SUPABASE_URL');
    expect(deployWorkflowRaw).toContain('VITE_SUPABASE_ANON_KEY');
    const forbiddenRole = ['service', 'role'].join('_');
    expect(deployWorkflowRaw.toLowerCase()).not.toContain(forbiddenRole);
    expect(keepaliveWorkflowRaw.toLowerCase()).not.toContain(forbiddenRole);

    expect(gitignoreRaw).toContain('supabase/seed_private/');
    expect(gitignoreRaw).toContain('docs-private/');
    expect(gitignoreRaw).toContain('segundo-cerebro-out/');
    expect(gitignoreRaw).toContain('ERROS.md');

    expect(verifyRlsScriptRaw).toContain('[PASSOU]');
    expect(verifyRlsScriptRaw).toContain('[FALHOU]');

    // Canal de posição por setor no Realtime e bundle público para SQL Editor
    expect(schemaSqlRaw).toContain(':sector:(cafeteria|armazem');
    expect(sqlBundleRaw).toContain('SEÇÃO 1/10');
    expect(sqlBundleRaw).toContain('SEÇÃO 8/10: 0008_quick_modules_potenciacao_radiciacao.sql');
    expect(sqlBundleRaw).toContain('SEÇÃO 9/10: 0009_unified_topics_telao.sql');
    expect(sqlBundleRaw).toContain('SEÇÃO 10/10: 0010_emergency_reflex_repairs.sql');
    expect(sqlBundleRaw.toLowerCase()).not.toContain(forbiddenRole);
  });

  it('valida tarefas e sabotagens passo a passo no modo dev local sem vazar respostas', () => {
    const setupOk = validateLocalTaskStep('motores_abastecer', 'panel_setup', {
      grid: { topLeft: 2, topRight: 12, bottomLeft: 5, bottomRight: 'x' },
    });
    expect(setupOk.ok).toBe(true);
    expect(setupOk.completed).toBe(false);

    const multOk = validateLocalTaskStep('motores_abastecer', 'panel_multiply', {
      value: '60',
    });
    expect(multOk.ok).toBe(true);
    expect(multOk.crossProduct).toBe(60);
    expect(multOk.divisor).toBe(2);

    const divOk = validateLocalTaskStep('motores_abastecer', 'panel_divide', {
      value: '30',
    });
    expect(divOk.ok).toBe(true);
    expect(divOk.completed).toBe(true);

    const sabTrigger = validateLocalSabotageStep('sabotage_eletrica', 'trigger', 'panel_setup', {
      grid: { topLeft: 2, topRight: 'x', bottomLeft: 6, bottomRight: 3 },
    });
    expect(sabTrigger.ok).toBe(true);
    expect(sabTrigger.completed).toBe(true);
  });
});
