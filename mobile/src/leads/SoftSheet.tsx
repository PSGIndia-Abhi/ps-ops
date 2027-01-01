import React, { useEffect, useRef } from 'react';
import { Animated, Easing, Modal, Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useCrmStyles, type CrmTheme } from '../crm/theme';
import { radii, spacing, typography } from '../theme';

/**
 * A calm bottom sheet, the way well-made apps ask for a permission or show a short result:
 * a small tinted icon, a title, one line of text, anything else the caller adds, then one
 * full-width main button and a quiet text button under it. Slides up; tap outside or Back closes it.
 */
export interface SoftSheetProps {
  visible: boolean;
  /** An icon component (size, color), drawn in the main colour on a soft tile. */
  icon: React.ComponentType<{ size?: number; color?: string }>;
  /** The icon tile's colour (default: the app's blue). */
  color?: string;
  title: string;
  message?: string;
  children?: React.ReactNode;
  primary: { label: string; onPress: () => void };
  secondary?: { label: string; onPress: () => void };
  onClose: () => void;
}

const factory = (t: CrmTheme) => ({
  overlay: { flex: 1, backgroundColor: t.overlay, justifyContent: 'flex-end' as const },
  sheet: {
    backgroundColor: t.surface,
    borderTopLeftRadius: radii.xl + 8,
    borderTopRightRadius: radii.xl + 8,
    paddingTop: spacing.sm,
    paddingHorizontal: spacing.lg,
    ...t.raisedShadow,
  },
  handle: { alignSelf: 'center' as const, width: 40, height: 4, borderRadius: 2, backgroundColor: t.border, marginBottom: spacing.lg },
  iconTile: { width: 48, height: 48, borderRadius: 14, alignItems: 'center' as const, justifyContent: 'center' as const, marginBottom: spacing.md },
  title: { ...typography.title, color: t.textPrimary },
  message: { ...typography.body, color: t.textSecondary, marginTop: spacing.xs, lineHeight: 21 },
  body: { marginTop: spacing.md },
  primary: { minHeight: 52, borderRadius: radii.lg, alignItems: 'center' as const, justifyContent: 'center' as const, marginTop: spacing.lg },
  primaryText: { ...typography.button, color: '#FFFFFF' },
  secondary: { minHeight: 48, alignItems: 'center' as const, justifyContent: 'center' as const, marginTop: spacing.xs },
  secondaryText: { ...typography.button, color: t.textSecondary },
  pressed: { opacity: 0.85 },
});

export function SoftSheet({ visible, icon: Icon, color, title, message, children, primary, secondary, onClose }: SoftSheetProps) {
  const { styles, theme } = useCrmStyles(factory);
  const insets = useSafeAreaInsets();
  const tint = color ?? theme.primary;
  const slide = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!visible) {
      slide.setValue(0);
      return;
    }
    Animated.timing(slide, { toValue: 1, duration: 260, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, [visible, slide]);

  return (
    <Modal visible={visible} transparent animationType="fade" statusBarTranslucent onRequestClose={onClose}>
      <Pressable style={styles.overlay} onPress={onClose}>
        <Animated.View
          style={[
            styles.sheet,
            { paddingBottom: Math.max(insets.bottom, spacing.md) + spacing.sm },
            { transform: [{ translateY: slide.interpolate({ inputRange: [0, 1], outputRange: [320, 0] }) }] },
          ]}
        >
          {/* Stops a tap on the sheet from reaching the backdrop. */}
          <Pressable onPress={(e) => e.stopPropagation()}>
            <View style={styles.handle} />
            <View style={[styles.iconTile, { backgroundColor: `${tint}1A` }]}>
              <Icon size={24} color={tint} />
            </View>
            <Text style={styles.title}>{title}</Text>
            {!!message && <Text style={styles.message}>{message}</Text>}
            {!!children && <View style={styles.body}>{children}</View>}
            <Pressable
              onPress={primary.onPress}
              accessibilityRole="button"
              style={({ pressed }) => [styles.primary, { backgroundColor: tint }, pressed && styles.pressed]}
            >
              <Text style={styles.primaryText}>{primary.label}</Text>
            </Pressable>
            {!!secondary && (
              <Pressable onPress={secondary.onPress} accessibilityRole="button" style={({ pressed }) => [styles.secondary, pressed && styles.pressed]}>
                <Text style={styles.secondaryText}>{secondary.label}</Text>
              </Pressable>
            )}
          </Pressable>
        </Animated.View>
      </Pressable>
    </Modal>
  );
}
