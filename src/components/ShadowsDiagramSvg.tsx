import { ShadowsDiagramSpec } from '../types/game';

interface ShadowsDiagramSvgProps {
  spec: ShadowsDiagramSpec;
}

export function ShadowsDiagramSvg({ spec }: ShadowsDiagramSvgProps) {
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
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 8,
          fontSize: '0.84rem',
          color: '#A5B4D4',
          fontWeight: 700,
          marginBottom: 6,
        }}
      >
        <span>Raios solares paralelos (Tales + Proporção)</span>
        <span style={{ color: '#FFD60A' }}>Mesmo instante</span>
      </div>
      <svg
        viewBox="0 0 440 194"
        width="100%"
        style={{ maxHeight: 194, display: 'block' }}
        role="img"
        aria-label="Diagrama da antena reserva e torre principal com suas sombras"
      >
        {/* Sol cartoon */}
        <circle cx="40" cy="30" r="16" fill="#FFD60A" stroke="#070B18" strokeWidth="3.5" />
        <line x1="62" y1="32" x2="180" y2="152" stroke="#FFD60A" strokeWidth="2.5" strokeDasharray="6 4" />
        <line x1="190" y1="20" x2="405" y2="152" stroke="#FFD60A" strokeWidth="2.5" strokeDasharray="6 4" />

        {/* Solo */}
        <line x1="18" y1="152" x2="422" y2="152" stroke="#070B18" strokeWidth="8" strokeLinecap="round" />
        <line x1="18" y1="152" x2="422" y2="152" stroke="#64748B" strokeWidth="3.5" strokeLinecap="round" />

        {/* Antena reserva */}
        <rect x="108" y="102" width="10" height="50" rx="3" fill="#38BDF8" stroke="#070B18" strokeWidth="2.5" />
        <text x="94" y="128" fill="#8DF3FF" fontSize="13.5" fontWeight="800" textAnchor="end" fontFamily="JetBrains Mono, monospace">
          {spec.smallHeight} {spec.unit}
        </text>
        <text x="113" y="92" fill="#F8FAFC" fontSize="11.5" fontWeight="700" textAnchor="middle">
          {spec.smallObjectLabel}
        </text>
        {/* Sombra da antena */}
        <line x1="113" y1="154" x2="180" y2="154" stroke="#FF7A00" strokeWidth="6" strokeLinecap="round" />
        <text x="146" y="176" fill="#FF9E44" fontSize="12.5" fontWeight="800" textAnchor="middle" fontFamily="JetBrains Mono, monospace">
          Sombra: {spec.smallShadow} {spec.unit}
        </text>

        {/* Torre principal */}
        <polygon points="242,40 252,40 260,152 234,152" fill="#00E5FF" stroke="#070B18" strokeWidth="3" />
        <text x="224" y="96" fill="#00E5FF" fontSize="14.5" fontWeight="800" textAnchor="end" fontFamily="JetBrains Mono, monospace">
          x ({spec.unit})
        </text>
        <text x="247" y="30" fill="#F8FAFC" fontSize="11.5" fontWeight="700" textAnchor="middle">
          {spec.tallObjectLabel}
        </text>
        {/* Sombra da torre */}
        <line x1="247" y1="154" x2="405" y2="154" stroke="#FF7A00" strokeWidth="6" strokeLinecap="round" />
        <text x="326" y="176" fill="#FF9E44" fontSize="12.5" fontWeight="800" textAnchor="middle" fontFamily="JetBrains Mono, monospace">
          Sombra: {spec.tallShadow} {spec.unit}
        </text>
      </svg>
    </div>
  );
}
