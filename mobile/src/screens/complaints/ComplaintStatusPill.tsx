import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { ComplaintStatus } from '../../api/complaints';
import { colors, palette, radii, spacing, typography } from '../../theme';

const STATUS: Record<ComplaintStatus, { label: string; bg: string; text: string }> = {
  OPEN: { label: 'Open', bg: colors.dangerBg, text: colors.dangerText },
  IN_PROGRESS: { label: 'In progress', bg: palette.primary100, text: palette.primary700 },
  RESOLVED: { label: 'Resolved', bg: colors.successBg, text: colors.successText },
  CLOSED: { label: 'Closed', bg: colors.surfaceAlt, text: colors.textSecondary },
};

export function ComplaintStatusPill({ status }: { status: ComplaintStatus }) {
  const s = STATUS[status];
  return (
    <View style={[styles.pill, { backgroundColor: s.bg }]}>
      <Text style={[styles.text, { color: s.text }]}>{s.label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  pill: { borderRadius: radii.pill, paddingHorizontal: spacing.sm, paddingVertical: 5 },
  text: { ...typography.captionMedium },
});
