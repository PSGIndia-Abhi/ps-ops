import React, { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { CalendarIcon } from '../../components/icons';
import { fmtDateShort, todayStr } from '../../tasks/format';
import { DateSheet } from '../../tasks/ui/sheets';
import { radii, spacing, touchTarget, typography } from '../../theme';
import { useCrmStyles, type CrmTheme } from '../theme';

const factory = (t: CrmTheme) => ({
  wrap: { marginBottom: spacing.md },
  label: { ...typography.captionMedium, fontWeight: '700' as const, color: t.textPrimary, marginBottom: spacing.xxs },
  field: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: spacing.sm,
    minHeight: touchTarget.minHeight,
    borderWidth: 1.5,
    borderColor: 'transparent',
    borderRadius: radii.lg,
    backgroundColor: t.surfaceAlt,
    paddingHorizontal: spacing.md,
  },
  bad: { borderColor: t.danger },
  pressed: { opacity: 0.85 },
  text: { ...typography.body, color: t.textPrimary, flex: 1 },
  empty: { color: t.textMuted },
  error: { ...typography.caption, color: t.dangerText, marginTop: spacing.xxs },
});

/** The expected closing date: it makes the lead Hot, Warm or Cold (by the Pricing Master's days). */
export function ClosingDateField({
  value,
  onChange,
  error,
}: {
  value: string;
  onChange: (ymd: string) => void;
  error?: string | null;
}) {
  const { styles, theme } = useCrmStyles(factory);
  const [open, setOpen] = useState(false);
  const today = todayStr();
  return (
    <View style={styles.wrap}>
      <Text style={styles.label}>Expected Closing Date *</Text>
      <Pressable
        onPress={() => setOpen(true)}
        accessibilityRole="button"
        accessibilityLabel={value ? `Expected closing date: ${fmtDateShort(value)}` : 'Pick the expected closing date'}
        style={({ pressed }) => [styles.field, !!error && styles.bad, pressed && styles.pressed]}
        testID="closing-date"
      >
        <CalendarIcon size={18} color={theme.textMuted} />
        <Text style={[styles.text, !value && styles.empty]}>{value ? fmtDateShort(value) : 'Pick a date'}</Text>
      </Pressable>
      {!!error && <Text style={styles.error}>{error}</Text>}
      <DateSheet
        visible={open}
        onClose={() => setOpen(false)}
        value={value || today}
        minDate={today}
        title="Expected closing date"
        onPick={(d) => {
          onChange(d);
          setOpen(false);
        }}
      />
    </View>
  );
}
