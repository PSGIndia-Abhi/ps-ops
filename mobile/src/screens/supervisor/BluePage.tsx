import React, { useState } from 'react';
import { KeyboardAvoidingView, Pressable, RefreshControl, ScrollView, StatusBar, StyleSheet, Text, View } from 'react-native';
import { useIsFocused, useNavigation } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { GradientFill } from '../../leads/ui';
import { ArrowLeftIcon } from '../../tasks/ui/taskIcons';
import { colors, palette, shadows, spacing, typography } from '../../theme';
import { HERO_COLORS, HERO_OVERLAP } from './ShiftHero';

const BAR_HEIGHT = 48;

/**
 * An inner page with the blue top of Home and Team: back and title, then `top` (e.g. who it is
 * about), with the page's first card pulled up over the blue. `footer` stays at the bottom, above
 * the keyboard. For screens without the navigator's own header.
 */
export function BluePage({
  title,
  top,
  footer,
  refreshing,
  onRefresh,
  children,
}: {
  title: string;
  top?: React.ReactNode;
  footer?: React.ReactNode;
  refreshing: boolean;
  onRefresh: () => void;
  children: React.ReactNode;
}) {
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const isFocused = useIsFocused();
  // Scrolled down: the top bar gets a solid colour, so the page does not show through it.
  const [scrolled, setScrolled] = useState(false);
  const [from, to] = HERO_COLORS.off;
  return (
    <KeyboardAvoidingView style={styles.page} behavior="padding">
      {isFocused && <StatusBar barStyle="light-content" />}
      <ScrollView
        style={styles.flexOne}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        scrollEventThrottle={16}
        onScroll={(e) => setScrolled(e.nativeEvent.contentOffset.y > 8)}
        onMomentumScrollEnd={(e) => setScrolled(e.nativeEvent.contentOffset.y > 8)}
        refreshControl={<RefreshControl refreshing={refreshing} progressViewOffset={insets.top + BAR_HEIGHT} onRefresh={onRefresh} />}
      >
        <View style={[styles.hero, { paddingTop: insets.top + BAR_HEIGHT + spacing.sm }]}>
          <GradientFill from={from} to={to} />
          <View style={styles.bubble} pointerEvents="none" />
          {top}
        </View>
        <View style={[styles.sheet, !footer && { paddingBottom: spacing.lg + insets.bottom }]}>{children}</View>
      </ScrollView>
      {!!footer && <View style={[styles.footer, { paddingBottom: insets.bottom + spacing.sm }]}>{footer}</View>}
      <View style={[styles.bar, { paddingTop: insets.top }, scrolled && { backgroundColor: from }]}>
        <Pressable
          onPress={() => navigation.goBack()}
          style={({ pressed }) => [styles.back, pressed && styles.pressed]}
          accessibilityRole="button"
          accessibilityLabel="Back"
        >
          <ArrowLeftIcon size={24} color={palette.white} />
        </Pressable>
        <Text style={styles.title} accessibilityRole="header" numberOfLines={1}>
          {title}
        </Text>
      </View>
    </KeyboardAvoidingView>
  );
}

/** For `top`: the person's first letter, name and a line below, with something on the right. */
export function BluePerson({ name, note, right }: { name: string; note: string; right?: React.ReactNode }) {
  return (
    <View style={styles.person}>
      <View style={styles.avatar}>
        <Text style={styles.avatarText}>{name.charAt(0).toUpperCase()}</Text>
      </View>
      <View style={styles.flexOne}>
        <Text style={styles.name} numberOfLines={1}>
          {name}
        </Text>
        <Text style={styles.note}>{note}</Text>
      </View>
      {right}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.background },
  flexOne: { flex: 1 },
  pressed: { opacity: 0.8 },
  hero: { paddingHorizontal: spacing.lg, paddingBottom: HERO_OVERLAP + spacing.md, overflow: 'hidden' },
  bubble: { position: 'absolute', top: -80, right: -90, width: 240, height: 240, borderRadius: 120, backgroundColor: 'rgba(255,255,255,0.07)' },
  sheet: { marginTop: -HERO_OVERLAP, paddingHorizontal: spacing.lg, paddingBottom: spacing.lg },
  footer: { backgroundColor: colors.surface, paddingHorizontal: spacing.lg, paddingTop: spacing.md, ...shadows.floating },
  bar: { position: 'absolute', top: 0, left: 0, right: 0, flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.xs },
  back: { width: BAR_HEIGHT, height: BAR_HEIGHT, alignItems: 'center', justifyContent: 'center' },
  title: { ...typography.subtitle, fontSize: 19, lineHeight: 24, flex: 1, color: palette.white },
  person: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  avatar: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center', backgroundColor: palette.white },
  avatarText: { fontSize: 20, fontWeight: '700', color: palette.primary700 },
  name: { ...typography.subtitle, fontSize: 19, lineHeight: 24, color: palette.white },
  note: { ...typography.caption, color: 'rgba(255,255,255,0.9)' },
});
