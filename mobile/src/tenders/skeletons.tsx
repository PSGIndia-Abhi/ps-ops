import React from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { ChevronLeftIcon } from '../components/icons';
import { Bone, SkeletonGroup } from '../components/Shimmer';
import { useCrmStyles, type CrmTheme } from '../crm/theme';
import { spacing } from '../theme';
import { NAVY, SoftWash } from './ui';

/**
 * Loading placeholders in the shape of each tender screen (shimmer kit from components/Shimmer,
 * the same as the client app), so nothing jumps when the tender arrives. The back button is real,
 * so the person can leave while it loads.
 */

const factory = (t: CrmTheme) => {
  const card = {
    backgroundColor: t.surface,
    borderRadius: 26,
    padding: spacing.md,
    borderWidth: t.isDark ? 1 : 0,
    borderColor: t.border,
    shadowColor: NAVY,
    shadowOpacity: t.isDark ? 0 : 0.07,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 8 },
    elevation: 3,
    marginTop: spacing.md,
  };
  return {
    screen: { flex: 1, backgroundColor: t.background },
    content: { paddingHorizontal: spacing.md, paddingBottom: spacing.xxl },
    topBar: {
      flexDirection: 'row' as const,
      alignItems: 'center' as const,
      gap: spacing.sm,
    },
    roundBtn: {
      width: 46,
      height: 46,
      borderRadius: 23,
      backgroundColor: t.surface,
      alignItems: 'center' as const,
      justifyContent: 'center' as const,
      elevation: 3,
      shadowColor: NAVY,
      shadowOpacity: 0.1,
      shadowRadius: 8,
    },
    head: { alignItems: 'center' as const, gap: 10 },
    card,
    row: {
      flexDirection: 'row' as const,
      alignItems: 'center' as const,
      gap: spacing.sm,
    },
    grow: { flex: 1, gap: 8 },
    steps: {
      flexDirection: 'row' as const,
      justifyContent: 'space-between' as const,
    },
    step: { alignItems: 'center' as const, gap: 8, flex: 1 },
    facts: {
      flexDirection: 'row' as const,
      flexWrap: 'wrap' as const,
      rowGap: spacing.md,
    },
    fact: {
      width: '50%' as const,
      flexDirection: 'row' as const,
      alignItems: 'center' as const,
      gap: spacing.sm,
      paddingRight: spacing.sm,
    },
    docRow: {
      flexDirection: 'row' as const,
      alignItems: 'center' as const,
      gap: spacing.sm,
      paddingVertical: 12,
    },
    field: { gap: 8, marginBottom: spacing.md },
    gap: { marginTop: spacing.md },
  };
};

function BackButton({ onBack }: { onBack: () => void }) {
  const { styles } = useCrmStyles(factory);
  return (
    <Pressable
      onPress={onBack}
      style={styles.roundBtn}
      accessibilityRole="button"
      accessibilityLabel="Back"
    >
      <ChevronLeftIcon size={22} color={NAVY} />
    </Pressable>
  );
}

/** Tender detail: stage picture, title, step tracker, deadline card, facts and the document list. */
export function TenderDetailSkeleton({
  onBack,
  topInset,
}: {
  onBack: () => void;
  topInset: number;
}) {
  const { styles } = useCrmStyles(factory);
  return (
    <View style={styles.screen}>
      <SoftWash height={360} />
      <ScrollView
        contentContainerStyle={[
          styles.content,
          { paddingTop: topInset + spacing.xs },
        ]}
        scrollEnabled={false}
      >
        <BackButton onBack={onBack} />
        <View style={styles.card}>
          <SkeletonGroup style={styles.head}>
            <Bone width={92} height={92} radius={46} />
            <Bone width={96} height={24} radius={12} />
            <Bone width="78%" height={20} radius={8} />
            <Bone width="52%" height={12} />
            <View style={styles.row}>
              <Bone width={86} height={26} radius={13} />
              <Bone width={130} height={26} radius={13} />
            </View>
          </SkeletonGroup>
        </View>

        <View style={styles.card}>
          <SkeletonGroup style={styles.steps}>
            {[0, 1, 2, 3, 4].map(i => (
              <View key={i} style={styles.step}>
                <Bone width={30} height={30} radius={15} />
                <Bone width={44} height={9} />
              </View>
            ))}
          </SkeletonGroup>
        </View>

        <View style={styles.card}>
          <SkeletonGroup style={styles.row}>
            <Bone width={58} height={58} radius={18} />
            <View style={styles.grow}>
              <Bone width={130} height={10} />
              <Bone width="70%" height={17} radius={6} />
              <Bone width="40%" height={11} />
            </View>
          </SkeletonGroup>
        </View>

        <View style={styles.card}>
          <SkeletonGroup style={styles.facts}>
            {[0, 1, 2, 3].map(i => (
              <View key={i} style={styles.fact}>
                <Bone width={42} height={42} radius={14} />
                <View style={styles.grow}>
                  <Bone width="60%" height={9} />
                  <Bone width="85%" height={13} />
                </View>
              </View>
            ))}
          </SkeletonGroup>
        </View>

        <View style={styles.card}>
          <SkeletonGroup>
            <Bone width={120} height={15} radius={6} />
            {[0, 1, 2, 3].map(i => (
              <View key={i} style={styles.docRow}>
                <Bone width={32} height={32} radius={16} />
                <View style={styles.grow}>
                  <Bone width="65%" height={13} />
                  <Bone width="40%" height={10} />
                </View>
                <Bone width={78} height={32} radius={16} />
              </View>
            ))}
          </SkeletonGroup>
        </View>
      </ScrollView>
    </View>
  );
}

/** Edit form: the type toggle and the form fields. */
export function TenderFormSkeleton({
  onBack,
  topInset,
}: {
  onBack: () => void;
  topInset: number;
}) {
  const { styles } = useCrmStyles(factory);
  return (
    <View style={styles.screen}>
      <SoftWash height={200} />
      <View style={[styles.content, { paddingTop: topInset + spacing.sm }]}>
        <View style={styles.topBar}>
          <BackButton onBack={onBack} />
          <SkeletonGroup style={{ flex: 1 }}>
            <Bone width="45%" height={18} radius={6} />
          </SkeletonGroup>
        </View>
        <View style={styles.card}>
          <SkeletonGroup>
            <Bone
              height={48}
              radius={24}
              style={{ marginBottom: spacing.lg }}
            />
            {[0, 1, 2, 3, 4, 5].map(i => (
              <View key={i} style={styles.field}>
                <Bone width={i % 2 ? '35%' : '45%'} height={10} />
                <Bone height={48} radius={14} />
              </View>
            ))}
          </SkeletonGroup>
        </View>
      </View>
    </View>
  );
}

/**
 * Submit / Change stage: a title bar, then a picture card and option rows (`rows` of them).
 */
export function TenderFlowSkeleton({
  onBack,
  topInset,
  rows = 3,
}: {
  onBack: () => void;
  topInset: number;
  rows?: number;
}) {
  const { styles } = useCrmStyles(factory);
  return (
    <View style={styles.screen}>
      <SoftWash height={240} />
      <View style={[styles.content, { paddingTop: topInset + spacing.sm }]}>
        <View style={styles.topBar}>
          <BackButton onBack={onBack} />
          <SkeletonGroup style={[styles.grow, { gap: 6 }]}>
            <Bone width="50%" height={17} radius={6} />
            <Bone width="70%" height={10} />
          </SkeletonGroup>
        </View>
        {Array.from({ length: rows }, (_, i) => (
          <View key={i} style={styles.card}>
            <SkeletonGroup style={styles.row}>
              <Bone width={56} height={56} radius={18} />
              <View style={styles.grow}>
                <Bone width="55%" height={14} radius={6} />
                <Bone width="80%" height={10} />
              </View>
            </SkeletonGroup>
          </View>
        ))}
      </View>
    </View>
  );
}
