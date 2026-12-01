import React from 'react';
import Svg, { Circle, Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import type { ClientOutlet } from '../api';

/**
 * Outlet look shared by the Jobs page circles and the "Choose outlet" popup: a soft two-tone
 * gradient per outlet (by its position in the login's outlet list, so it is the same everywhere)
 * and its initials.
 */

// Blue last: "All outlets" is blue.
export const OUTLET_GRADIENTS: [string, string][] = [
  ['#34C3A0', '#12936F'],
  ['#F7A44B', '#E2711D'],
  ['#B07CF2', '#7B46D8'],
  ['#F2789A', '#D6406A'],
  ['#4CC3E6', '#1F8FBF'],
  ['#5B8DEF', '#2F5BD3'],
];
export const ALL_GRADIENT: [string, string] = ['#3B7BF5', '#0B57D0'];

export function outletGradient(outlets: ClientOutlet[], id: string): [string, string] {
  const i = outlets.findIndex((o) => o.id === id);
  return OUTLET_GRADIENTS[(i < 0 ? 0 : i) % OUTLET_GRADIENTS.length];
}

export const outletInitials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('') || '?';

/** Gradient fill (circle by default, or a rounded square with `radius`), drawn behind content. */
export function GradientBubble({ id, colors, size = 50, radius }: { id: string; colors: [string, string]; size?: number; radius?: number }) {
  const r = radius ?? size / 2;
  return (
    <Svg width={size} height={size} style={{ position: 'absolute' }}>
      <Defs>
        <LinearGradient id={`og-${id}`} x1="0" y1="0" x2="1" y2="1">
          <Stop offset="0" stopColor={colors[0]} />
          <Stop offset="1" stopColor={colors[1]} />
        </LinearGradient>
      </Defs>
      <Rect x={0} y={0} width={size} height={size} rx={r} fill={`url(#og-${id})`} />
      <Circle cx={size * 0.36} cy={size * 0.28} r={size * 0.25} fill="#FFFFFF" opacity={0.12} />
    </Svg>
  );
}
