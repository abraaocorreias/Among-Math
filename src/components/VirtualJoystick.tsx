import { useRef, useState } from 'react';

interface VirtualJoystickProps {
  size?: number;
  onVectorChange: (dx: number, dy: number) => void;
}

export function VirtualJoystick({ size = 104, onVectorChange }: VirtualJoystickProps) {
  const baseRef = useRef<HTMLDivElement | null>(null);
  const pointerIdRef = useRef<number | null>(null);
  const [knobOffset, setKnobOffset] = useState({ x: 0, y: 0 });
  const maxRadius = size * 0.34;

  function updateFromClientPoint(clientX: number, clientY: number) {
    const el = baseRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    let dx = clientX - cx;
    let dy = clientY - cy;
    const dist = Math.hypot(dx, dy);

    if (dist > maxRadius && dist > 0) {
      dx = (dx / dist) * maxRadius;
      dy = (dy / dist) * maxRadius;
    }

    setKnobOffset({ x: dx, y: dy });
    const normX = Math.abs(dx) < 4 ? 0 : dx / maxRadius;
    const normY = Math.abs(dy) < 4 ? 0 : dy / maxRadius;
    onVectorChange(normX, normY);
  }

  function reset() {
    pointerIdRef.current = null;
    setKnobOffset({ x: 0, y: 0 });
    onVectorChange(0, 0);
  }

  return (
    <div
      ref={baseRef}
      role="application"
      aria-label="Joystick virtual de movimentação"
      onPointerDown={(e) => {
        pointerIdRef.current = e.pointerId;
        e.currentTarget.setPointerCapture(e.pointerId);
        updateFromClientPoint(e.clientX, e.clientY);
      }}
      onPointerMove={(e) => {
        if (pointerIdRef.current !== e.pointerId) return;
        updateFromClientPoint(e.clientX, e.clientY);
      }}
      onPointerUp={(e) => {
        if (pointerIdRef.current !== e.pointerId) return;
        reset();
      }}
      onPointerCancel={reset}
      style={{
        width: size,
        height: size,
        borderRadius: '50%',
        background: 'rgba(13, 21, 45, 0.82)',
        border: '2px solid rgba(0, 229, 255, 0.55)',
        boxShadow: '0 0 18px rgba(0, 229, 255, 0.2)',
        position: 'relative',
        touchAction: 'none',
        userSelect: 'none',
        flexShrink: 0,
      }}
    >
      <div
        style={{
          width: Math.round(size * 0.42),
          height: Math.round(size * 0.42),
          borderRadius: '50%',
          background: 'linear-gradient(135deg, #00E5FF, #38BDF8)',
          border: '2px solid #F8FAFC',
          position: 'absolute',
          left: '50%',
          top: '50%',
          transform: `translate(calc(-50% + ${knobOffset.x}px), calc(-50% + ${knobOffset.y}px))`,
          pointerEvents: 'none',
        }}
      />
    </div>
  );
}
