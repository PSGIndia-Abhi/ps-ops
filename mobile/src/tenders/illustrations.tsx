import React from 'react';
import Svg, { Circle, Ellipse, G, Path, Rect, Text as SvgText } from 'react-native-svg';
import type { TenderStage } from './types';

/**
 * The Tender app's illustrated icons: small multi-colour pictures (not line icons), drawn here so
 * they stay sharp on every phone and match the BestServe colours. All share a 64x64 canvas with a
 * soft shadow under the object.
 */

type P = { size?: number };
const NAVY = '#1F2A55';
const RED = '#C62835';

function Canvas({ size = 56, children }: { size?: number; children: React.ReactNode }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 64 64">
      <Ellipse cx={32} cy={58} rx={18} ry={3.2} fill="#1F2A55" opacity={0.1} />
      {children}
    </Svg>
  );
}

/** A tender file with a red seal. */
export function IllusTender({ size }: P) {
  return (
    <Canvas size={size}>
      <Rect x={18} y={8} width={30} height={38} rx={5} fill="#C9D8FF" />
      <Path d="M14 13a4 4 0 0 1 4-4h19l9 9v31a4 4 0 0 1-4 4H18a4 4 0 0 1-4-4z" fill="#FFFFFF" stroke="#3B6FEA" strokeWidth={2} />
      <Path d="M37 9v6a3 3 0 0 0 3 3h6" fill="#DCE6FF" stroke="#3B6FEA" strokeWidth={2} strokeLinejoin="round" />
      <Rect x={20} y={22} width={18} height={3} rx={1.5} fill="#3B6FEA" />
      <Rect x={20} y={29} width={14} height={3} rx={1.5} fill="#A9BFF5" />
      <Rect x={20} y={36} width={10} height={3} rx={1.5} fill="#A9BFF5" />
      <Path d="M38 45l-3 9 5-2.5 4 3 0-9.5z" fill="#9E1C2A" />
      <Path d="M46 45l3 9-5-2.5-4 3 0-9.5z" fill={RED} />
      <Circle cx={42} cy={42} r={8} fill={RED} />
      <Circle cx={42} cy={42} r={4.5} fill="#FFC857" />
    </Canvas>
  );
}

/** A calendar page with a small alarm clock. */
export function IllusCalendar({ size }: P) {
  return (
    <Canvas size={size}>
      <Rect x={10} y={12} width={38} height={36} rx={7} fill="#FFFFFF" stroke="#E2E7F3" strokeWidth={2} />
      <Path d="M10 19a7 7 0 0 1 7-7h24a7 7 0 0 1 7 7v4H10z" fill={RED} />
      <Rect x={18} y={7} width={4} height={10} rx={2} fill={NAVY} />
      <Rect x={36} y={7} width={4} height={10} rx={2} fill={NAVY} />
      {[0, 1, 2].map((r) =>
        [0, 1, 2, 3].map((c) => <Rect key={`${r}${c}`} x={15 + c * 7.5} y={27 + r * 6.5} width={4.5} height={4} rx={1} fill={r === 1 && c === 2 ? RED : '#C9D3EA'} />),
      )}
      <Circle cx={46} cy={44} r={11} fill="#FFB020" />
      <Circle cx={46} cy={44} r={8} fill="#FFFFFF" />
      <Path d="M46 39.5V44l3 2" stroke={NAVY} strokeWidth={2} strokeLinecap="round" fill="none" />
    </Canvas>
  );
}

/** A gold trophy. */
export function IllusTrophy({ size }: P) {
  return (
    <Canvas size={size}>
      <Path d="M18 14h-6v5a9 9 0 0 0 9 9" stroke="#E39A12" strokeWidth={4} fill="none" strokeLinecap="round" />
      <Path d="M46 14h6v5a9 9 0 0 1-9 9" stroke="#E39A12" strokeWidth={4} fill="none" strokeLinecap="round" />
      <Path d="M18 9h28v12a14 14 0 0 1-28 0z" fill="#F5B82E" />
      <Path d="M24 11h5v10a8 8 0 0 0 3 6 12 12 0 0 1-8-10z" fill="#FFE08A" />
      <Rect x={29} y={34} width={6} height={8} fill="#E39A12" />
      <Rect x={21} y={42} width={22} height={9} rx={3} fill={NAVY} />
      <Rect x={26} y={45} width={12} height={3} rx={1.5} fill="#FFC857" />
      <Path d="M32 15l1.6 3.3 3.6.5-2.6 2.5.6 3.6-3.2-1.7-3.2 1.7.6-3.6-2.6-2.5 3.6-.5z" fill="#FFFFFF" />
    </Canvas>
  );
}

/** A money bag with the rupee sign. */
export function IllusRupee({ size }: P) {
  return (
    <Canvas size={size}>
      <Path d="M24 10h16l-4 8h-8z" fill="#1E9963" />
      <Path d="M32 18c-14 0-20 12-20 22 0 9 7 14 20 14s20-5 20-14c0-10-6-22-20-22z" fill="#2FB57A" />
      <Path d="M18 34c2-7 7-12 13-13" stroke="#7FDDB0" strokeWidth={3} strokeLinecap="round" fill="none" />
      <Rect x={25} y={16} width={14} height={4} rx={2} fill="#FFC857" />
      <SvgText x={32} y={46} fontSize={18} fontWeight="bold" fill="#FFFFFF" textAnchor="middle">
        ₹
      </SvgText>
    </Canvas>
  );
}

/** A folder with an upload arrow. */
export function IllusUpload({ size }: P) {
  return (
    <Canvas size={size}>
      <Path d="M8 18a5 5 0 0 1 5-5h12l5 5h21a5 5 0 0 1 5 5v22a5 5 0 0 1-5 5H13a5 5 0 0 1-5-5z" fill="#FFB020" />
      <Path d="M8 25a5 5 0 0 1 5-5h38a5 5 0 0 1 5 5v20a5 5 0 0 1-5 5H13a5 5 0 0 1-5-5z" fill="#FFC857" />
      <Circle cx={32} cy={36} r={10} fill="#3B6FEA" />
      <Path d="M32 41v-10M27.5 35l4.5-4.5 4.5 4.5" stroke="#FFFFFF" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" fill="none" />
    </Canvas>
  );
}

/** A paper plane: sent / submitted. */
export function IllusSubmitted({ size }: P) {
  return (
    <Canvas size={size}>
      <Path d="M8 30L54 10 44 52 31 40z" fill="#8B6CFF" />
      <Path d="M54 10L31 40l-2 12-5-14z" fill="#6A4BE8" />
      <Path d="M8 30l16 8 30-28z" fill="#B7A5FF" />
      <Circle cx={14} cy={48} r={2} fill="#B7A5FF" />
      <Circle cx={20} cy={52} r={1.5} fill="#B7A5FF" />
    </Canvas>
  );
}

/** A magnifier over a page: under review. */
export function IllusReview({ size }: P) {
  return (
    <Canvas size={size}>
      <Rect x={12} y={8} width={30} height={40} rx={5} fill="#FFFFFF" stroke="#D9D2FF" strokeWidth={2} />
      <Rect x={18} y={16} width={18} height={3} rx={1.5} fill="#B7A5FF" />
      <Rect x={18} y={23} width={13} height={3} rx={1.5} fill="#D9D2FF" />
      <Rect x={18} y={30} width={15} height={3} rx={1.5} fill="#D9D2FF" />
      <Circle cx={40} cy={38} r={10} fill="#EDE8FF" stroke="#7C5CFC" strokeWidth={3.5} />
      <Path d="M47.5 45.5l7 7" stroke={NAVY} strokeWidth={5} strokeLinecap="round" />
      <Path d="M35 35a6 6 0 0 1 5-3" stroke="#FFFFFF" strokeWidth={2.5} strokeLinecap="round" fill="none" />
    </Canvas>
  );
}

/** A person with a file: with the PA. */
export function IllusPerson({ size }: P) {
  return (
    <Canvas size={size}>
      <Circle cx={26} cy={18} r={9} fill="#F2C29B" />
      <Path d="M17 16a9 9 0 0 1 18 0c-3-3-7-4-9-1-2-3-6-2-9 1z" fill={NAVY} />
      <Path d="M10 52c0-11 7-18 16-18s16 7 16 18z" fill="#3B6FEA" />
      <Path d="M22 34l4 6 4-6z" fill="#FFFFFF" />
      <Rect x={34} y={28} width={20} height={25} rx={4} fill="#FFFFFF" stroke="#C9D8FF" strokeWidth={2} transform="rotate(8 44 40)" />
      <G transform="rotate(8 44 40)">
        <Rect x={38} y={34} width={12} height={2.6} rx={1.3} fill="#3B6FEA" />
        <Rect x={38} y={40} width={9} height={2.6} rx={1.3} fill="#C9D8FF" />
        <Rect x={38} y={46} width={10} height={2.6} rx={1.3} fill="#C9D8FF" />
      </G>
    </Canvas>
  );
}

/** A pencil on a page: a draft. */
export function IllusDraft({ size }: P) {
  return (
    <Canvas size={size}>
      <Rect x={12} y={9} width={32} height={40} rx={5} fill="#FFFFFF" stroke="#E2E7F3" strokeWidth={2} />
      <Rect x={18} y={17} width={18} height={3} rx={1.5} fill="#C9D3EA" />
      <Rect x={18} y={24} width={14} height={3} rx={1.5} fill="#C9D3EA" />
      <Rect x={18} y={31} width={10} height={3} rx={1.5} fill="#C9D3EA" />
      <G transform="rotate(40 42 36)">
        <Rect x={38} y={14} width={9} height={32} rx={2} fill="#FFB020" />
        <Rect x={38} y={14} width={9} height={6} rx={2} fill={RED} />
        <Path d="M38 46h9l-4.5 8z" fill="#F2D3A6" />
        <Path d="M41.3 51.5h2.4l-1.2 2.5z" fill={NAVY} />
      </G>
    </Canvas>
  );
}

/** A page with a red cross: lost / closed. */
export function IllusClosed({ size, tint = RED }: P & { tint?: string }) {
  return (
    <Canvas size={size}>
      <Rect x={12} y={8} width={32} height={40} rx={5} fill="#FFFFFF" stroke="#E2E7F3" strokeWidth={2} />
      <Rect x={18} y={16} width={18} height={3} rx={1.5} fill="#C9D3EA" />
      <Rect x={18} y={23} width={13} height={3} rx={1.5} fill="#C9D3EA" />
      <Circle cx={42} cy={42} r={11} fill={tint} />
      <Path d="M38 38l8 8M46 38l-8 8" stroke="#FFFFFF" strokeWidth={3} strokeLinecap="round" />
    </Canvas>
  );
}

/** An open box: nothing here yet. */
export function IllusEmpty({ size }: P) {
  return (
    <Canvas size={size}>
      <Path d="M10 26l22-9 22 9-22 9z" fill="#DCE6FF" />
      <Path d="M10 26v19l22 9V35z" fill="#A9BFF5" />
      <Path d="M54 26v19l-22 9V35z" fill="#C9D8FF" />
      <Path d="M10 26l-4 8 22 9 4-8z" fill="#EEF3FF" stroke="#C9D8FF" strokeWidth={1.5} />
      <Path d="M54 26l4 8-22 9-4-8z" fill="#EEF3FF" stroke="#C9D8FF" strokeWidth={1.5} />
      <Circle cx={44} cy={12} r={3} fill="#FFC857" />
      <Circle cx={20} cy={10} r={2} fill="#B7A5FF" />
    </Canvas>
  );
}

/** A green tick badge: done / ready. */
export function IllusDone({ size }: P) {
  return (
    <Canvas size={size}>
      <Circle cx={32} cy={30} r={22} fill="#2FB57A" />
      <Circle cx={32} cy={30} r={22} fill="none" stroke="#7FDDB0" strokeWidth={3} strokeDasharray="4 5" />
      <Path d="M22 30l7 7 13-14" stroke="#FFFFFF" strokeWidth={4.5} strokeLinecap="round" strokeLinejoin="round" fill="none" />
    </Canvas>
  );
}

/** A camera. */
export function IllusCamera({ size }: P) {
  return (
    <Canvas size={size}>
      <Path d="M22 16l3-5h14l3 5z" fill={NAVY} />
      <Rect x={8} y={16} width={48} height={34} rx={8} fill="#3B6FEA" />
      <Circle cx={32} cy={33} r={11} fill="#FFFFFF" />
      <Circle cx={32} cy={33} r={7} fill={NAVY} />
      <Circle cx={29.5} cy={30.5} r={2} fill="#FFFFFF" />
      <Circle cx={48} cy={23} r={2.5} fill="#FFC857" />
    </Canvas>
  );
}

/** A photo (gallery). */
export function IllusGallery({ size }: P) {
  return (
    <Canvas size={size}>
      <Rect x={14} y={10} width={40} height={32} rx={6} fill="#C9D8FF" transform="rotate(8 34 26)" />
      <Rect x={9} y={16} width={40} height={32} rx={6} fill="#FFFFFF" stroke="#E2E7F3" strokeWidth={2} />
      <Path d="M13 44l11-12 8 8 5-5 8 9z" fill="#2FB57A" />
      <Circle cx={38} cy={25} r={4} fill="#FFB020" />
    </Canvas>
  );
}

/** The picture for each stage. */
export function StageIllus({ stage, size }: { stage: TenderStage; size?: number }) {
  switch (stage) {
    case 'DRAFT':
      return <IllusDraft size={size} />;
    case 'WITH_PA':
      return <IllusPerson size={size} />;
    case 'PREPARING':
      return <IllusUpload size={size} />;
    case 'SUBMITTED':
      return <IllusSubmitted size={size} />;
    case 'IN_REVIEW':
      return <IllusReview size={size} />;
    case 'WON':
      return <IllusTrophy size={size} />;
    case 'LOST':
      return <IllusClosed size={size} />;
    default:
      return <IllusClosed size={size} tint="#94A3B8" />;
  }
}
