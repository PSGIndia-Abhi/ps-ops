import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ChevronLeftIcon } from '../../components/icons';
import { colors, spacing, typography } from '../../theme';
import { leaveStyles } from './leaveParts';

/** White top of the applicant's leave pages: round back button, title and a line below. */
export function LeaveHeader({ title, note, right }: { title: string; note: string; right?: React.ReactNode }) {
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.header, { paddingTop: insets.top + spacing.sm }]}>
      <Pressable
        style={({ pressed }) => [styles.back, pressed && leaveStyles.pressed]}
        onPress={() => navigation.goBack()}
        hitSlop={6}
        accessibilityRole="button"
        accessibilityLabel="Back"
      >
        <ChevronLeftIcon size={20} color={colors.textPrimary} />
      </Pressable>
      <View style={styles.titles}>
        <Text style={styles.title} accessibilityRole="header">
          {title}
        </Text>
        <Text style={leaveStyles.muted}>{note}</Text>
      </View>
      {right}
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.sm,
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  back: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surfaceAlt },
  titles: { flex: 1 },
  title: { ...typography.subtitle, color: colors.textPrimary },
});
