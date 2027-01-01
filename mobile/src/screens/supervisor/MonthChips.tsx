import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text } from 'react-native';
import { colors, radii, spacing, typography } from '../../theme';

/** A sideways row of months to filter by. */
export function MonthChips<K extends string | null>({ months, selected, onPick }: { months: { key: K; label: string }[]; selected: K; onPick: (key: K) => void }) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
      {months.map((m) => (
        <Pressable
          key={m.key ?? 'ALL'}
          onPress={() => onPick(m.key)}
          style={[styles.month, selected === m.key && styles.monthOn]}
          accessibilityRole="button"
          accessibilityState={{ selected: selected === m.key }}
        >
          <Text style={[styles.text, selected === m.key && styles.textOn]}>{m.label}</Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  row: { gap: spacing.xs, paddingHorizontal: spacing.md, paddingVertical: spacing.xs },
  month: { minHeight: 40, justifyContent: 'center', borderRadius: radii.pill, paddingHorizontal: spacing.md, backgroundColor: colors.surfaceAlt },
  monthOn: { backgroundColor: colors.primary },
  text: { ...typography.captionMedium, color: colors.textSecondary },
  textOn: { color: colors.textOnPrimary },
});
