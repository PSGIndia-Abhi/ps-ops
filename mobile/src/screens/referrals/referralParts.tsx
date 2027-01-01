import React, { useEffect, useState } from 'react';
import { Image, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { getToken } from '../../auth/tokenStorage';
import { API_BASE_URL } from '../../config/env';
import type { Option, Tone } from '../../api/referrals';
import { colors, radii, spacing, typography } from '../../theme';

const TONE: Record<Tone, { bg: string; text: string }> = {
  info: { bg: colors.infoBg, text: colors.info },
  warn: { bg: colors.warningBg, text: colors.warningText },
  ok: { bg: colors.successBg, text: colors.successText },
  muted: { bg: colors.surfaceAlt, text: colors.textMuted },
};

export function StatusPill({ label, tone }: { label: string; tone: Tone }) {
  const t = TONE[tone];
  return (
    <View style={[styles.pill, { backgroundColor: t.bg }]}>
      <Text style={[styles.pillText, { color: t.text }]}>{label}</Text>
    </View>
  );
}

/** The referral's photo (streamed with the login token), or the person's initials. */
export function ReferralPhoto({ path, name, size = 48 }: { path: string | null; name: string; size?: number }) {
  const [token, setToken] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    if (path) getToken().then((t) => live && setToken(t));
    return () => {
      live = false;
    };
  }, [path]);
  const box = { width: size, height: size, borderRadius: size / 2 };
  if (path && token && !failed) {
    return (
      <Image
        source={{ uri: `${API_BASE_URL}${path}`, headers: { Authorization: `Bearer ${token}` } }}
        style={[styles.photo, box]}
        onError={() => setFailed(true)}
        accessibilityIgnoresInvertColors
      />
    );
  }
  const initials = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0] || '')
    .join('')
    .toUpperCase();
  return (
    <View style={[styles.photo, styles.initials, box]}>
      <Text style={[styles.initialsText, { fontSize: size / 2.6 }]}>{initials || '?'}</Text>
    </View>
  );
}

/**
 * Pills to choose one option. `otherValue` + `other`: when that option is chosen, a text box
 * opens right beside the pills (in the same row) for the value to be typed in.
 */
export function ChoicePills({
  label,
  options,
  value,
  onChange,
  error,
  otherValue,
  other,
}: {
  label: string;
  options: Option[];
  value: string;
  onChange: (value: string) => void;
  error?: string;
  otherValue?: string;
  other?: { value: string; onChange: (t: string) => void; placeholder: string; error?: string };
}) {
  const showOther = !!other && !!otherValue && value === otherValue;
  return (
    <View style={styles.group}>
      <Text style={styles.label}>{label}</Text>
      <View style={styles.row} accessibilityRole="radiogroup" accessibilityLabel={label}>
        {options.map((o) => {
          const on = o.value === value;
          return (
            <Pressable
              key={o.value}
              onPress={() => onChange(on ? '' : o.value)}
              style={({ pressed }) => [styles.choice, on && styles.choiceOn, pressed && styles.pressed]}
              accessibilityRole="radio"
              accessibilityState={{ checked: on }}
            >
              <Text style={[styles.choiceText, on && styles.choiceTextOn]}>{o.label}</Text>
            </Pressable>
          );
        })}
        {showOther && (
          <TextInput
            style={[styles.otherInput, !!other.error && styles.inputError]}
            value={other.value}
            onChangeText={other.onChange}
            placeholder={other.placeholder}
            placeholderTextColor={colors.textMuted}
            maxLength={80}
            autoFocus
            accessibilityLabel={other.placeholder}
          />
        )}
      </View>
      {!!(error || (showOther && other.error)) && <Text style={styles.error}>{error || other?.error}</Text>}
    </View>
  );
}

export const formStyles = StyleSheet.create({
  error: { ...typography.caption, color: colors.danger, marginTop: -spacing.xs, marginBottom: spacing.sm },
  notes: { minHeight: 88, textAlignVertical: 'top' },
  optional: { ...typography.caption, color: colors.textMuted },
});

const styles = StyleSheet.create({
  pill: { borderRadius: radii.pill, paddingHorizontal: spacing.sm, paddingVertical: 4 },
  pillText: { ...typography.captionMedium },
  photo: { backgroundColor: colors.surfaceAlt },
  initials: { alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primarySoft },
  initialsText: { fontWeight: '700', color: colors.primaryPressed },
  group: { marginBottom: spacing.md },
  label: { ...typography.captionMedium, color: colors.textSecondary, marginBottom: spacing.xs },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.xs },
  choice: {
    minHeight: 40,
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  choiceOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  choiceText: { ...typography.captionMedium, color: colors.textPrimary },
  choiceTextOn: { color: colors.textOnPrimary },
  otherInput: {
    ...typography.body,
    flexGrow: 1,
    minWidth: 160,
    minHeight: 40,
    paddingVertical: 0,
    paddingHorizontal: spacing.md,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.primary,
    backgroundColor: colors.surface,
    color: colors.textPrimary,
  },
  inputError: { borderColor: colors.danger },
  error: { ...typography.caption, color: colors.danger, marginTop: spacing.xxs },
  pressed: { opacity: 0.75 },
});
