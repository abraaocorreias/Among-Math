/**
 * Comando /fechar-etapa:
 * Atualiza HUB, Diário, SKELD_INDEX.csv e valida BAREMA >= 90 sem falhas eliminatórias.
 */
import { exportSecondBrain } from './exportar-segundo-cerebro.mjs';
import { runAudit } from './auditar-segundo-cerebro.mjs';

const stageLabel = process.argv[2] || 'etapa-3-e-4';
const exp = exportSecondBrain();
const audit = runAudit();

console.log(`\n[/fechar-etapa ${stageLabel}]`);
console.log(`- Notas exportadas + CSV atualizado: ${exp.count} notas em ${exp.outDir}`);
console.log(`- Nota BAREMA: ${audit.finalScore}/100 (eliminatórias: ${audit.eliminatoryCount})`);

if (!audit.approved) {
  console.error('Fechamento bloqueado pelo Barema.');
  process.exit(1);
}
console.log('Etapa fechada com sucesso (pronta para o professor aplicar no Supabase/Pages).');
