import React from 'react';
import { Pressable, Text, View } from 'react-native';
import {
  ChevronRightIcon,
  DocumentIcon,
  EyeIcon,
  InboxIcon,
  SendIcon,
} from '../components/icons';
import { Bone, SkeletonGroup } from '../components/Shimmer';
import { useCrmStyles, type CrmTheme } from '../crm/theme';
import { spacing, typography } from '../theme';
import { fmtDate, inrShort, parseDateTime } from './format';
import type { Tender, TenderStage } from './types';
import { NAVY, STAGE_TINT, TONE_TINT, useStageLabel } from './ui';

/** The stages a live tender passes through, in order. */
const STAGES: TenderStage[] = [
  'WITH_PA',
  'PREPARING',
  'SUBMITTED',
  'IN_REVIEW',
];

/** A plain line icon for each stage, on a solid badge in the stage's colour. */
const STAGE_ICON: Partial<
  Record<
    TenderStage,
    (p: { size: number; color: string }) => React.ReactElement
  >
> = {
  WITH_PA: InboxIcon,
  PREPARING: DocumentIcon,
  SUBMITTED: SendIcon,
  IN_REVIEW: EyeIcon,
};

/** Not submitted and the deadline has gone (the same rule as the dashboard's "missed"). */
export function isMissed(t: Tender): boolean {
  if (t.stage !== 'WITH_PA' && t.stage !== 'PREPARING') return false;
  const d = parseDateTime(t.submission_deadline);
  return !!d && d.getTime() < Date.now();
}

const shortDate = (v: string | null | undefined) =>
  fmtDate(v).replace(/ \d{4}$/, '');

const factory = (t: CrmTheme) => {
  const ink = t.isDark ? t.textPrimary : NAVY;
  const raised = {
    backgroundColor: t.surface,
    borderWidth: t.isDark ? 1 : 0,
    borderColor: t.border,
    shadowColor: NAVY,
    shadowOpacity: t.isDark ? 0 : 0.07,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 8 },
    elevation: 3,
  };
  return {
    grid: { gap: spacing.sm },
    row: { flexDirection: 'row' as const, gap: spacing.sm },
    tile: {
      ...raised,
      flex: 1,
      minWidth: 0,
      borderRadius: 20,
      padding: 14,
      // Same size whatever is inside, so the four cards line up.
      minHeight: 156,
      overflow: 'hidden' as const,
    },
    // A soft wash of the stage colour behind the top corner of the card.
    wash: {
      position: 'absolute' as const,
      top: -40,
      right: -40,
      width: 96,
      height: 96,
      borderRadius: 48,
      opacity: 0.55,
    },
    tileTop: {
      flexDirection: 'row' as const,
      alignItems: 'center' as const,
      justifyContent: 'space-between' as const,
    },
    badge: {
      width: 34,
      height: 34,
      borderRadius: 11,
      alignItems: 'center' as const,
      justifyContent: 'center' as const,
    },
    count: {
      fontSize: 25,
      lineHeight: 30,
      fontWeight: '800' as const,
      color: ink,
      marginTop: 6,
    },
    name: {
      ...typography.bodyMedium,
      fontSize: 13.5,
      fontWeight: '700' as const,
      color: ink,
    },
    value: {
      ...typography.caption,
      fontSize: 11.5,
      color: t.textMuted,
      marginTop: 0,
    },
    foot: {
      flexDirection: 'row' as const,
      alignItems: 'center' as const,
      gap: 5,
      alignSelf: 'flex-start' as const,
      borderRadius: 999,
      paddingHorizontal: 8,
      paddingVertical: 3,
      marginTop: 6,
      marginBottom: 8,
    },
    footDot: { width: 6, height: 6, borderRadius: 3 },
    footText: {
      ...typography.caption,
      fontSize: 11,
      fontWeight: '700' as const,
    },
    // Share of live tenders sitting at this stage.
    track: {
      height: 4,
      borderRadius: 2,
      backgroundColor: t.border,
      marginTop: 'auto' as const,
      overflow: 'hidden' as const,
    },
    fill: { height: 4, borderRadius: 2 },
    pressed: { opacity: 0.88, transform: [{ scale: 0.98 }] },
    skelGap: { marginTop: spacing.sm },
  };
};

/**
 * MD / PA Home: the live tenders by stage as four cards - how many, their value, what needs
 * attention.
 */
export function PipelineCard({
  tenders,
  onStage,
}: {
  /** The live tenders (null while loading). */
  tenders: Tender[] | null;
  /** Opens the Tenders list on that stage. */
  onStage: (stage: string) => void;
}) {
  const { styles } = useCrmStyles(factory);
  const label = useStageLabel();

  if (!tenders) {
    return (
      <View style={styles.grid}>
        {[STAGES.slice(0, 2), STAGES.slice(2)].map((pair, r) => (
          <View key={r} style={styles.row}>
            {pair.map(k => (
              <SkeletonGroup key={k} style={styles.tile}>
                <Bone width={34} height={34} radius={11} />
                <Bone
                  width={40}
                  height={30}
                  radius={8}
                  style={styles.skelGap}
                />
                <Bone width="70%" height={13} style={styles.skelGap} />
                <Bone
                  width={80}
                  height={20}
                  radius={10}
                  style={styles.skelGap}
                />
              </SkeletonGroup>
            ))}
          </View>
        ))}
      </View>
    );
  }

  const live = tenders.filter(t => STAGES.includes(t.stage));
  const total = live.length;

  return (
    <View style={styles.grid}>
      {[STAGES.slice(0, 2), STAGES.slice(2)].map((pair, r) => (
        <View key={r} style={styles.row}>
          {pair.map(k => {
            const items = live.filter(t => t.stage === k);
            const n = items.length;
            const tint = STAGE_TINT[k];
            const Icon = STAGE_ICON[k]!;
            const value = items.reduce(
              (s, t) => s + (Number(t.estimated_value) || 0),
              0,
            );
            const late = items.filter(isMissed).length;

            // What needs the MD's eye at this stage, in one short line.
            let foot: { text: string; fg: string; bg: string } = {
              text: 'All clear',
              ...TONE_TINT.neutral,
            };
            if (late) foot = { text: `${late} overdue`, ...TONE_TINT.danger };
            else if (n && (k === 'WITH_PA' || k === 'PREPARING')) {
              const next = items.map(t => t.submission_deadline).sort()[0];
              foot = {
                text: `Next due ${shortDate(next)}`,
                fg: tint.fg,
                bg: tint.bg,
              };
            } else if (n) {
              const latest = items
                .map(t => t.submitted_at || '')
                .sort()
                .pop();
              if (latest)
                foot = {
                  text: `Latest ${shortDate(latest)}`,
                  fg: tint.fg,
                  bg: tint.bg,
                };
            }

            return (
              <Pressable
                key={k}
                onPress={() => onStage(k)}
                style={({ pressed }) => [
                  styles.tile,
                  pressed && styles.pressed,
                ]}
                accessibilityRole="button"
                accessibilityLabel={`${label(k)}, ${n} tenders${
                  late ? `, ${late} overdue` : ''
                }`}
              >
                <View style={[styles.wash, { backgroundColor: tint.bg }]} />
                <View style={styles.tileTop}>
                  <View style={[styles.badge, { backgroundColor: tint.fg }]}>
                    <Icon size={17} color="#FFFFFF" />
                  </View>
                  <ChevronRightIcon size={14} color={tint.fg} />
                </View>
                <Text style={styles.count}>{n}</Text>
                <Text style={styles.name} numberOfLines={1}>
                  {label(k)}
                </Text>
                <Text style={styles.value} numberOfLines={1}>
                  {value
                    ? `${inrShort(value)} est. value`
                    : n
                    ? 'Value not given'
                    : 'No live tenders'}
                </Text>
                <View style={[styles.foot, { backgroundColor: foot.bg }]}>
                  <View
                    style={[styles.footDot, { backgroundColor: foot.fg }]}
                  />
                  <Text
                    style={[styles.footText, { color: foot.fg }]}
                    numberOfLines={1}
                  >
                    {foot.text}
                  </Text>
                </View>
                <View style={styles.track}>
                  <View
                    style={[
                      styles.fill,
                      {
                        width: `${total ? Math.round((n / total) * 100) : 0}%`,
                        backgroundColor: tint.fg,
                      },
                    ]}
                  />
                </View>
              </Pressable>
            );
          })}
        </View>
      ))}
    </View>
  );
}
