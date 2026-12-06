import React from 'react';
import Svg, { Circle, Defs, Ellipse, LinearGradient, Path, Stop } from 'react-native-svg';

/**
 * Small coloured marks used on the job screens: a proper map pin (instead of a grey outline
 * icon) and role badges for the service team.
 */

/** A red map pin with a white centre and a soft ground shadow. */
export function PinMark({ size = 16 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Defs>
        <LinearGradient id="pinFill" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor="#FF5A5F" stopOpacity="1" />
          <Stop offset="1" stopColor="#D93025" stopOpacity="1" />
        </LinearGradient>
      </Defs>
      <Ellipse cx="12" cy="21.6" rx="4.2" ry="1.3" fill="#000000" opacity={0.14} />
      <Path d="M12 2.2c-4.1 0-7.4 3.2-7.4 7.3 0 5.3 6.2 10.9 6.9 11.5a.8.8 0 0 0 1 0c.7-.6 6.9-6.2 6.9-11.5 0-4.1-3.3-7.3-7.4-7.3z" fill="url(#pinFill)" />
      <Circle cx="12" cy="9.6" r="2.9" fill="#FFFFFF" />
    </Svg>
  );
}

/** Technician badge: a wrench on a teal disc. */
export function TechnicianBadge({ size = 20 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Circle cx="12" cy="12" r="12" fill="#0F9D8A" />
      <Path
        d="M15.6 6.4a3.4 3.4 0 0 0-4.3 4.3l-4.4 4.4a1.2 1.2 0 0 0 1.7 1.7l4.4-4.4a3.4 3.4 0 0 0 4.3-4.3l-1.9 1.9-1.6-.1-.1-1.6z"
        fill="#FFFFFF"
      />
    </Svg>
  );
}

/** Supervisor badge: a shield with a star on a navy disc. */
export function SupervisorBadge({ size = 20 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Circle cx="12" cy="12" r="12" fill="#1F2A55" />
      <Path d="M12 5.2l5 2v3.9c0 3.2-2.1 5.9-5 6.9-2.9-1-5-3.7-5-6.9V7.2z" fill="#FFFFFF" />
      <Path d="M12 8.6l.9 1.8 2 .3-1.45 1.4.35 2-1.8-.95-1.8.95.35-2-1.45-1.4 2-.3z" fill="#C62835" />
    </Svg>
  );
}

/** A flag (help / report) for the top-right header button. */
export function FlagGlyph({ size = 20, color = '#C62835' }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path d="M5.5 21V4" stroke={color} strokeWidth={2} strokeLinecap="round" />
      <Path d="M6 4.6c3.2-1.6 5.6 1.6 8.8 0 1.4-.7 2.6-.8 3.7-.4v9.1c-1.1-.4-2.3-.3-3.7.4-3.2 1.6-5.6-1.6-8.8 0z" fill={color} />
    </Svg>
  );
}
