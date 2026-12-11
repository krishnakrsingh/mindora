import React from 'react';

/** Mindora brand mark (user-supplied M glyph). Inverts automatically in dark mode. */
export const Logo: React.FC<{ size?: number; className?: string }> = ({ size = 18, className }) => (
  <img
    src="/logo-mark.png"
    alt=""
    aria-hidden="true"
    className={`logo-mark ${className || ''}`}
    style={{ width: size, height: Math.round(size * 0.65) }}
    draggable={false}
  />
);
