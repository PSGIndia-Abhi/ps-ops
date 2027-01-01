import React from 'react';
import Svg, { Circle, Defs, LinearGradient, Path, Rect, Stop } from 'react-native-svg';

/** Full-colour icons for the supervisor's Home, drawn on a 48 x 48 box. */
interface ColorIconProps {
  size?: number;
}

export function ApprovalsColorIcon({ size = 40 }: ColorIconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 48 48">
      <Defs>
        <LinearGradient id="a1" x1={0} y1={0} x2={1} y2={1}>
          <Stop offset={0} stopColor="#A78BFA" />
          <Stop offset={1} stopColor="#6D28D9" />
        </LinearGradient>
        <LinearGradient id="a2" x1={0} y1={0} x2={1} y2={1}>
          <Stop offset={0} stopColor="#4ADE80" />
          <Stop offset={1} stopColor="#15803D" />
        </LinearGradient>
      </Defs>
      <Rect x={8} y={8} width={28} height={35} rx={6} fill="url(#a1)" />
      <Rect x={12.5} y={13} width={19} height={25.5} rx={3} fill="#fff" />
      <Rect x={15.5} y={4.5} width={13} height={8} rx={3.5} fill="#4C1D95" />
      <Path d="M16.500 20h11M16.500 25.500h7" stroke="#C4B5FD" strokeWidth={2.6} strokeLinecap="round" />
      <Circle cx={34} cy={34} r={10.5} fill="url(#a2)" stroke="#fff" strokeWidth={2} />
      <Path d="M29.500 34.300l3.200 3.200 5.800-6.300" stroke="#fff" strokeWidth={2.8} fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

export function ServiceCardsColorIcon({ size = 40 }: ColorIconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 48 48">
      <Defs>
        <LinearGradient id="b1" x1={0} y1={0} x2={1} y2={1}>
          <Stop offset={0} stopColor="#FCD34D" />
          <Stop offset={1} stopColor="#F59E0B" />
        </LinearGradient>
        <LinearGradient id="b2" x1={0} y1={0} x2={1} y2={1}>
          <Stop offset={0} stopColor="#FB923C" />
          <Stop offset={1} stopColor="#C2410C" />
        </LinearGradient>
      </Defs>
      <Rect x={14} y={5} width={27} height={34} rx={6} fill="url(#b2)" />
      <Rect x={7} y={10} width={28} height={34} rx={6} fill="url(#b1)" />
      <Rect x={12} y={16} width={18} height={7} rx={2.5} fill="#fff" />
      <Path d="M12.500 29h17M12.500 34h17M12.500 39h9" stroke="#fff" strokeWidth={2.6} strokeLinecap="round" />
    </Svg>
  );
}

export function VisitsMapColorIcon({ size = 40 }: ColorIconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 48 48">
      <Defs>
        <LinearGradient id="c1" x1={0} y1={0} x2={1} y2={1}>
          <Stop offset={0} stopColor="#7DD3FC" />
          <Stop offset={1} stopColor="#0284C7" />
        </LinearGradient>
        <LinearGradient id="c2" x1={0} y1={0} x2={1} y2={1}>
          <Stop offset={0} stopColor="#FB7185" />
          <Stop offset={1} stopColor="#DC2626" />
        </LinearGradient>
      </Defs>
      <Path d="M5 20l12-5 14 5 12-5v23l-12 5-14-5-12 5z" fill="url(#c1)" />
      <Path d="M17 15v23l14 5V20z" fill="#E0F2FE" />
      <Path d="M9 33c5-5 8 2 13-1" stroke="#fff" strokeWidth={2.4} strokeDasharray="1 4.500" strokeLinecap="round" fill="none" />
      <Path d="M29 3.500a10 10 0 0 1 10 10c0 7-10 16-10 16s-10-9-10-16a10 10 0 0 1 10-10z" fill="url(#c2)" />
      <Circle cx={29} cy={13.5} r={4} fill="#fff" />
    </Svg>
  );
}

export function ComplaintsColorIcon({ size = 40 }: ColorIconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 48 48">
      <Defs>
        <LinearGradient id="f1" x1={0} y1={0} x2={1} y2={1}>
          <Stop offset={0} stopColor="#FB7185" />
          <Stop offset={1} stopColor="#DC2626" />
        </LinearGradient>
      </Defs>
      <Path d="M13 7h22a8 8 0 0 1 8 8v13a8 8 0 0 1-8 8H24l-9 8v-8h-2a8 8 0 0 1-8-8V15a8 8 0 0 1 8-8z" fill="url(#f1)" />
      <Path d="M24 14v9" stroke="#fff" strokeWidth={4} strokeLinecap="round" />
      <Circle cx={24} cy={29.5} r={2.4} fill="#fff" />
    </Svg>
  );
}

export function LeaveColorIcon({ size = 40 }: ColorIconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 48 48">
      <Defs>
        <LinearGradient id="e1" x1={0} y1={0} x2={1} y2={1}>
          <Stop offset={0} stopColor="#34D399" />
          <Stop offset={1} stopColor="#047857" />
        </LinearGradient>
      </Defs>
      <Rect x={6} y={9} width={36} height={34} rx={7} fill="#fff" />
      <Path d="M6 20v-4a7 7 0 0 1 7-7h22a7 7 0 0 1 7 7v4z" fill="url(#e1)" />
      <Path d="M15 5v8M33 5v8" stroke="#064E3B" strokeWidth={3.4} strokeLinecap="round" />
      <Path d="M16.500 31.500l5.200 5.200 10-10.400" stroke="#059669" strokeWidth={4} fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

export function ShiftsColorIcon({ size = 40 }: ColorIconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 48 48">
      <Defs>
        <LinearGradient id="s1" x1={0} y1={0} x2={1} y2={1}>
          <Stop offset={0} stopColor="#60A5FA" />
          <Stop offset={1} stopColor="#1D4ED8" />
        </LinearGradient>
      </Defs>
      <Circle cx={24} cy={24} r={19} fill="url(#s1)" />
      <Circle cx={24} cy={24} r={13.5} fill="#fff" />
      <Path d="M24 16v8.500l5.500 3.500" stroke="#1D4ED8" strokeWidth={3.4} fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}
