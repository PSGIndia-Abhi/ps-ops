import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text } from 'react-native';
import { colors, radii, spacing, typography } from '../../theme';

/** A sideways row of choices to filter by, e.g. months. */
export function FilterChips<K extends string | null>({ options, selected, onPick }: { options: { key: K; label: string }[]; selected: K; onPick: (key: K) => void }) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
      {options.map((m) => (
        <Pressable
          key={m.key ?? 'ALL'}
          onPress={() => onPick(m.key)}
          style={[styles.chip, selected === m.key && styles.chipOn]}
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
  chip: { minHeight: 40, justifyContent: 'center', borderRadius: radii.pill, paddingHorizontal: spacing.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  chipOn: { borderColor: colors.primary, backgroundColor: colors.primary },
  text: { ...typography.captionMedium, color: colors.textSecondary },
  textOn: { color: colors.textOnPrimary },
});
