import React from 'react';
import { Pressable, Text, View } from 'react-native';
import { BuildingIcon, ChevronRightIcon } from '../components/icons';
import { useCrmStyles, type CrmTheme } from '../crm/theme';
import { spacing, typography } from '../theme';

const factory = (t: CrmTheme) => ({
  banner: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: spacing.md,
    padding: 12,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: t.isDark ? t.border : '#D9E4FB',
    backgroundColor: t.isDark ? '#18243D' : '#F1F6FF',
  },
  icon: {
    width: 42,
    height: 42,
    borderRadius: 13,
    backgroundColor: t.surface,
    borderWidth: 1,
    borderColor: t.isDark ? t.border : '#D9E4FB',
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  body: { flex: 1 },
  kicker: { ...typography.overline, fontSize: 10, color: t.textMuted },
  name: { fontSize: 17, lineHeight: 22, fontWeight: '800' as const, color: t.textPrimary },
  sub: { ...typography.caption, color: t.textMuted, marginTop: 1 },
  pressed: { opacity: 0.85 },
});

/**
 * The lead a form is about, at the top of the page: a building icon, the full name (up to two
 * lines) and, when given, the contact person. With `onPress` it opens the lead.
 */
export function LeadBanner({ name, contact, onPress, style }: { name: string; contact?: string; onPress?: () => void; style?: object }) {
  const { styles, theme } = useCrmStyles(factory);
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityLabel={onPress ? `Open lead ${name}` : name}
      style={({ pressed }) => [styles.banner, style, pressed && !!onPress && styles.pressed]}
    >
      <View style={styles.icon}>
        <BuildingIcon size={20} color={theme.primary} />
      </View>
      <View style={styles.body}>
        <Text style={styles.kicker}>LEAD</Text>
        <Text style={styles.name} numberOfLines={2}>
          {name}
        </Text>
        {!!contact && (
          <Text style={styles.sub} numberOfLines={1}>
            {contact}
          </Text>
        )}
      </View>
      {!!onPress && <ChevronRightIcon size={18} color={theme.primary} />}
    </Pressable>
  );
}
