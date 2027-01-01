import React from 'react';
import { StyleSheet, Text } from 'react-native';
import { colors, radii, spacing, typography } from '../../theme';
import { ratingTone } from './feedbackFormat';

const TONE = {
  low: { backgroundColor: colors.dangerBg, color: colors.dangerText },
  middle: { backgroundColor: colors.warningBg, color: colors.warningText },
  good: { backgroundColor: colors.successBg, color: colors.successText },
};

/** A rating or an average, coloured by how good it is. */
export function RatingPill({ value, label }: { value: number; label: string }) {
  return <Text style={[styles.pill, TONE[ratingTone(value)]]}>{label}</Text>;
}

const styles = StyleSheet.create({
  pill: { ...typography.captionMedium, borderRadius: radii.pill, overflow: 'hidden', paddingHorizontal: spacing.sm, paddingVertical: 5 },
});
