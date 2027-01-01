import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { colors, palette, typography } from '../../theme';
import type { ApprovalStep } from './leaveFormat';

const DOT = 30;
const LOOK: Record<ApprovalStep['state'], { bg: string; text: string; note: string }> = {
  done: { bg: palette.success600, text: palette.white, note: palette.success700 },
  current: { bg: palette.warning600, text: palette.ink900, note: palette.warning700 },
  rejected: { bg: palette.danger600, text: palette.white, note: palette.danger700 },
  off: { bg: palette.ink100, text: colors.textMuted, note: colors.textMuted },
};
const PLAIN_CURRENT = { bg: palette.primary100, text: palette.primary700, note: palette.primary700 };

/** Supervisor - Service Coordinator - Operations Manager, with what each one did (`plain`: only the steps). */
export function ApprovalLine({ steps, plain }: { steps: ApprovalStep[]; plain?: boolean }) {
  return (
    <View style={styles.row}>
      {steps.map((step, i) => {
        const look = plain && step.state === 'current' ? PLAIN_CURRENT : LOOK[step.state];
        return (
          <View key={step.label} style={styles.step} accessible accessibilityLabel={`${step.label}${step.note ? `, ${step.note}` : ''}`}>
            {/* From the step before to this one; green once that one is done. */}
            {i > 0 && <View style={[styles.line, steps[i - 1].state === 'done' && step.state !== 'off' && styles.lineDone]} />}
            <View style={[styles.dot, { backgroundColor: look.bg }, look === PLAIN_CURRENT && styles.ring]}>
              {step.state === 'done' || step.state === 'rejected' ? (
                <Svg width={16} height={16} viewBox="0 0 24 24">
                  <Path
                    d={step.state === 'done' ? 'M5 12.5l4.5 4.5L19 7.5' : 'M6 6l12 12M18 6L6 18'}
                    stroke={look.text}
                    strokeWidth={3}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    fill="none"
                  />
                </Svg>
              ) : (
                <Text style={[styles.number, { color: look.text }]}>{i + 1}</Text>
              )}
            </View>
            <Text style={[styles.label, step.state === 'off' && styles.labelOff]}>{step.label}</Text>
            {!!step.note && !plain && <Text style={[styles.note, { color: look.note }]}>{step.note}</Text>}
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row' },
  step: { flex: 1, alignItems: 'center' },
  // From centre to centre, stopping short of both dots.
  line: { position: 'absolute', top: DOT / 2 - 1.5, left: '-50%', right: '50%', marginHorizontal: DOT / 2 + 6, height: 3, borderRadius: 2, backgroundColor: colors.border },
  lineDone: { backgroundColor: palette.success600 },
  dot: { width: DOT, height: DOT, borderRadius: DOT / 2, alignItems: 'center', justifyContent: 'center', marginBottom: 6 },
  ring: { borderWidth: 2, borderColor: palette.primary600 },
  number: { fontSize: 14, lineHeight: 18, fontWeight: '700' },
  label: { ...typography.captionMedium, color: colors.textPrimary, textAlign: 'center', paddingHorizontal: 2 },
  labelOff: { color: colors.textMuted },
  note: { ...typography.caption, textAlign: 'center' },
});
