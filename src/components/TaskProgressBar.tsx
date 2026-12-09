import { CheckCircle2 } from 'lucide-react';

interface TaskProgressBarProps {
  completedBlocks: number;
  totalBlocks: number;
  moduleLabel: string;
}

export function TaskProgressBar({
  completedBlocks,
  totalBlocks,
  moduleLabel,
}: TaskProgressBarProps) {
  const blocks = Array.from({ length: totalBlocks }, (_, idx) => idx < completedBlocks);
  const pct = totalBlocks > 0 ? Math.round((completedBlocks / totalBlocks) * 100) : 0;

  return (
    <section className="task-bar-wrap" aria-label="Barra de Tasks da Tripulação">
      <div className="task-bar-header">
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
          <CheckCircle2 size={17} color="#22FF88" style={{ flexShrink: 0 }} />
          <span>BARRA DE TASKS · {moduleLabel}</span>
        </span>
        <span className="tabular task-bar-count">
          {completedBlocks}/{totalBlocks} ({pct}%)
        </span>
      </div>
      <div
        className="task-bar-blocks"
        style={{ gridTemplateColumns: `repeat(${totalBlocks}, minmax(0, 1fr))` }}
      >
        {blocks.map((filled, idx) => (
          <div
            key={idx}
            className={`task-bar-block ${filled ? 'filled' : ''}`}
            title={`Bloco ${idx + 1}: ${filled ? 'Concluído' : 'Pendente'}`}
          />
        ))}
      </div>
    </section>
  );
}
