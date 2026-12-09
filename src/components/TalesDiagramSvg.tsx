import { TalesDiagramSpec } from '../types/game';

interface TalesDiagramSvgProps {
  spec: TalesDiagramSpec;
}

export function TalesDiagramSvg({ spec }: TalesDiagramSvgProps) {
  const unit = spec.unit ? ` ${spec.unit}` : '';
  const fmt = (v: number | 'x') => (v === 'x' ? 'x' : `${v}${unit}`);

  return (
    <div
      style={{
        background: '#0B1122',
        border: '2px solid #445D9C',
        borderRadius: 14,
        padding: 12,
        marginBottom: 12,
      }}
    >
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          gap: 8,
          fontSize: '0.84rem',
          color: '#A5B4D4',
          fontWeight: 700,
          marginBottom: 8,
        }}
      >
        <span>{spec.parallelBarsLabel}</span>
        <span>
          <strong style={{ color: '#00E5FF' }}>Andar Superior</strong> ·{' '}
          <strong style={{ color: '#FFD60A' }}>Andar Inferior</strong>
        </span>
      </div>
      <svg
        viewBox="0 0 420 194"
        width="100%"
        style={{ maxHeight: 194, display: 'block' }}
        role="img"
        aria-label={`Diagrama de Teorema de Tales com ${spec.leftLineLabel} e ${spec.rightLineLabel}`}
      >
        {/* Faixas dos dois andares paralelos (alto contraste para Telão e Chromebook) */}
        <rect x="20" y="34" width="380" height="60" rx="8" fill="#0B2A3E" stroke="#00E5FF" strokeOpacity="0.35" />
        <rect x="20" y="94" width="380" height="64" rx="8" fill="#2A2007" stroke="#FFD60A" strokeOpacity="0.35" />

        {/* 3 dutos paralelos estilo cartoon com contorno escuro */}
        {[34, 94, 158].map((yPos) => (
          <g key={yPos}>
            <line x1="16" y1={yPos} x2="404" y2={yPos} stroke="#070B18" strokeWidth="9" strokeLinecap="round" />
            <line x1="16" y1={yPos} x2="404" y2={yPos} stroke="#94A3B8" strokeWidth="4" strokeLinecap="round" />
          </g>
        ))}

        {/* Fio esquerdo (transversal 1) */}
        <line x1="146" y1="18" x2="104" y2="176" stroke="#070B18" strokeWidth="11" strokeLinecap="round" />
        <line x1="146" y1="18" x2="104" y2="176" stroke="#FF7A00" strokeWidth="6" strokeLinecap="round" />

        {/* Fio direito (transversal 2) */}
        <line x1="274" y1="18" x2="316" y2="176" stroke="#070B18" strokeWidth="11" strokeLinecap="round" />
        <line x1="274" y1="18" x2="316" y2="176" stroke="#00E5FF" strokeWidth="6" strokeLinecap="round" />

        {/* Rótulos dos fios */}
        <text x="146" y="14" fill="#FF9E44" fontSize="13" fontWeight="800" textAnchor="middle">
          {spec.leftLineLabel}
        </text>
        <text x="274" y="14" fill="#00E5FF" fontSize="13" fontWeight="800" textAnchor="middle">
          {spec.rightLineLabel}
        </text>

        {/* Valores do Andar Superior */}
        <rect x="74" y="49" width="50" height="28" rx="7" fill="#070B18" stroke="#00E5FF" strokeWidth="2.5" />
        <text x="99" y="68" fill="#F8FAFC" fontSize="15" fontWeight="800" textAnchor="middle" fontFamily="JetBrains Mono, monospace">
          {fmt(spec.leftTop)}
        </text>

        <rect x="296" y="49" width="50" height="28" rx="7" fill="#070B18" stroke="#00E5FF" strokeWidth="2.5" />
        <text x="321" y="68" fill="#F8FAFC" fontSize="15" fontWeight="800" textAnchor="middle" fontFamily="JetBrains Mono, monospace">
          {fmt(spec.rightTop)}
        </text>

        {/* Valores do Andar Inferior */}
        <rect x="58" y="111" width="50" height="28" rx="7" fill="#070B18" stroke="#FFD60A" strokeWidth="2.5" />
        <text x="83" y="130" fill="#F8FAFC" fontSize="15" fontWeight="800" textAnchor="middle" fontFamily="JetBrains Mono, monospace">
          {fmt(spec.leftBottom)}
        </text>

        <rect x="312" y="111" width="50" height="28" rx="7" fill="#070B18" stroke="#FFD60A" strokeWidth="2.5" />
        <text x="337" y="130" fill="#F8FAFC" fontSize="15" fontWeight="800" textAnchor="middle" fontFamily="JetBrains Mono, monospace">
          {fmt(spec.rightBottom)}
        </text>

        {/* Legenda central dos andares */}
        <text x="210" y="68" fill="#8DF3FF" fontSize="11.5" fontWeight="800" textAnchor="middle">
          ANDAR SUPERIOR
        </text>
        <text x="210" y="130" fill="#FFE770" fontSize="11.5" fontWeight="800" textAnchor="middle">
          ANDAR INFERIOR
        </text>
      </svg>
    </div>
  );
}
