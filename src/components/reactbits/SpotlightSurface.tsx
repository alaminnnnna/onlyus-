import React, { useRef, useState } from 'react';

interface SpotlightSurfaceProps {
  children: React.ReactNode;
  className?: string;
  spotlightColor?: string;
}

/**
 * ReactBits-inspired pointer-tracking optical spotlight surface.
 * Adds subtle tactile specular depth on hover without heavy AI glow clutter.
 */
export const SpotlightSurface: React.FC<SpotlightSurfaceProps> = ({
  children,
  className = '',
  spotlightColor,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [coords, setCoords] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [opacity, setOpacity] = useState(0);

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'touch' || !containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    setCoords({ x: e.clientX - rect.left, y: e.clientY - rect.top });
  };

  return (
    <div
      ref={containerRef}
      onPointerMove={handlePointerMove}
      onPointerEnter={(e) => {
        if (e.pointerType !== 'touch') setOpacity(1);
      }}
      onPointerLeave={() => setOpacity(0)}
      className={`theme-surface relative overflow-hidden ${className}`}
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -inset-px transition-opacity duration-300"
        style={{
          opacity,
          background: `radial-gradient(380px circle at ${coords.x}px ${coords.y}px, ${
            spotlightColor ?? 'var(--theme-spotlight, rgba(15, 23, 42, 0.055))'
          }, transparent 70%)`,
        }}
      />
      <div className="relative z-10">{children}</div>
    </div>
  );
};
