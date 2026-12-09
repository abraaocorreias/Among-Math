import { useState } from 'react';
import { GAME_ASSETS } from '../data/assets';
import { getSuitColor } from '../data/suitColors';
import { PlayerStatus } from '../types/game';

interface AstronautAvatarProps {
  suitColorId: string;
  status?: PlayerStatus;
  size?: number;
  label?: string;
}

export function AstronautAvatar({
  suitColorId,
  status = 'alive',
  size = 36,
  label,
}: AstronautAvatarProps) {
  const [imgError, setImgError] = useState(false);
  const suit = getSuitColor(suitColorId);
  const isGhost = status === 'ghost';
  const isEjected = status === 'ejected';

  const imgSrc = isGhost ? GAME_ASSETS.roles.ghost : suit.avatarSrc;

  return (
    <span
      style={{
        position: 'relative',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: size,
        height: size,
        flexShrink: 0,
      }}
      aria-label={label ?? `Astronauta ${suit.name}`}
    >
      {!imgError ? (
        <img
          src={imgSrc}
          alt={label ?? `Astronauta ${suit.name}`}
          width={size}
          height={size}
          onError={() => setImgError(true)}
          style={{
            width: size,
            height: size,
            objectFit: 'contain',
            opacity: isGhost ? 0.78 : isEjected ? 0.35 : 1,
            filter: isGhost
              ? 'drop-shadow(0 0 6px rgba(0, 229, 255, 0.5))'
              : 'drop-shadow(0 2px 3px rgba(0, 0, 0, 0.65))',
          }}
        />
      ) : (
        <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden="true">
          <rect x="6" y="13" width="7" height="15" rx="3" fill={suit.hex} stroke="#070B18" strokeWidth="2.5" />
          <rect x="11" y="7" width="18" height="23" rx="8" fill={suit.hex} stroke="#070B18" strokeWidth="2.5" />
          <rect x="16" y="12" width="13" height="8" rx="4" fill={suit.visorHex} stroke="#070B18" strokeWidth="2" />
        </svg>
      )}

      {isEjected && (
        <svg
          width={size}
          height={size}
          viewBox="0 0 40 40"
          style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}
          aria-hidden="true"
        >
          <path d="M8 8 L32 32 M32 8 L8 32" stroke="#FF2E54" strokeWidth="4" strokeLinecap="round" />
        </svg>
      )}
    </span>
  );
}
