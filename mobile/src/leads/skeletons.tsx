import React from 'react';
import { View, type ViewStyle } from 'react-native';
import { Bone, SkeletonGroup } from '../components/Shimmer';
import { useCrmStyles, type CrmTheme } from '../crm/theme';
import { radii, spacing } from '../theme';

/**
 * Loading placeholders for the Lead app, in the SHAPE of each screen's real content (a lead card
 * looks like a lead card), with the soft shine sweeping across - the same kit as the client app
 * (components/Shimmer). Nothing jumps when the data arrives.
 */

/** A card in the same frame as the real ones (surface, border, radius, shadow). */
function SkCard({ children, style }: { children: React.ReactNode; style?: ViewStyle | ViewStyle[] }) {
  const { styles } = useCrmStyles(factory);
  return (
    <View style={[styles.card, style]}>
      <SkeletonGroup>{children}</SkeletonGroup>
    </View>
  );
}

const Row = ({ children, style }: { children: React.ReactNode; style?: ViewStyle }) => (
  <View style={[{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm + 2 }, style]}>{children}</View>
);
const Grow = ({ children }: { children: React.ReactNode }) => <View style={{ flex: 1, minWidth: 0 }}>{children}</View>;

/**
 * A single shining block - for a one-off card whose inside has no fixed shape. Takes the same props
 * as the old CrmSkeleton, so it drops straight in.
 */
export function BlockSkeleton({
  width = '100%',
  height = 16,
  radius = radii.sm,
  style,
}: {
  width?: React.ComponentProps<typeof Bone>['width'];
  height?: number;
  radius?: number;
  style?: ViewStyle | ViewStyle[];
}) {
  return (
    <SkeletonGroup style={style}>
      <Bone width={width} height={height} radius={radius} />
    </SkeletonGroup>
  );
}

/** One lead card: initials badge, company and date, then who added it and the stage chips. */
export function LeadCardSkeleton() {
  const { styles } = useCrmStyles(factory);
  return (
    <SkCard>
      <Row>
        <Bone width={42} height={42} radius={21} />
        <Grow>
          <Bone width="58%" height={15} radius={6} />
          <Bone width="30%" height={10} style={{ marginTop: 8 }} />
        </Grow>
      </Row>
      <View style={styles.cardFoot}>
        <Bone width={44} height={12} radius={6} />
        <View style={{ flex: 1 }} />
        <Bone width={52} height={22} radius={11} />
        <Bone width={104} height={22} radius={11} />
      </View>
    </SkCard>
  );
}

/** A list of lead cards (Leads, Today, Recent Leads, Residential). */
export function LeadListSkeleton({ count = 4 }: { count?: number }) {
  return (
    <View>
      {Array.from({ length: count }, (_, i) => (
        <LeadCardSkeleton key={i} />
      ))}
    </View>
  );
}

/** The manager home's team row: three person cards side by side. */
export function TeamRowSkeleton() {
  const { styles } = useCrmStyles(factory);
  return (
    <View style={{ flexDirection: 'row', gap: spacing.sm + 2, overflow: 'hidden' }}>
      {[0, 1, 2].map((i) => (
        <SkCard key={i} style={styles.person}>
          <Bone width={44} height={44} radius={14} />
          <Bone width="80%" height={14} radius={6} style={{ marginTop: 14 }} />
          <Bone width="55%" height={10} style={{ marginTop: 8 }} />
          <Row style={{ marginTop: 16 }}>
            <Bone width={34} height={34} radius={17} />
            <Bone width={56} height={14} radius={6} />
          </Row>
          <Bone width="85%" height={22} radius={11} style={{ marginTop: 14 }} />
        </SkCard>
      ))}
    </View>
  );
}

/** The Home's plain shortcuts: three icons with a label under each. */
export function QuickRowSkeleton() {
  return (
    <SkeletonGroup>
      <Row style={{ justifyContent: 'space-around', paddingVertical: spacing.xs }}>
        {[0, 1, 2].map((i) => (
          <View key={i} style={{ alignItems: 'center', gap: spacing.xs + 2 }}>
            <Bone width={44} height={44} radius={14} />
            <Bone width={64} height={11} radius={5} />
          </View>
        ))}
      </Row>
    </SkeletonGroup>
  );
}

/** Manage lead / Lead details: the lead card, Hot / Warm / Cold, the next step and the action tiles. */
export function LeadPageSkeleton({ withActions = true }: { withActions?: boolean }) {
  const { styles } = useCrmStyles(factory);
  return (
    <View>
      <SkCard>
        <Row>
          <Bone width={48} height={48} radius={14} />
          <Grow>
            <Bone width="62%" height={17} radius={6} />
            <Bone width="38%" height={11} style={{ marginTop: 8 }} />
          </Grow>
          <Bone width={44} height={44} radius={22} />
          <Bone width={44} height={44} radius={22} />
        </Row>
        <View style={styles.innerBox}>
          <Bone width={56} height={10} />
          <Bone width={110} height={22} radius={7} style={{ marginTop: 8 }} />
        </View>
        <Row style={{ marginTop: 14, gap: 6 }}>
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <View key={i} style={{ flex: 1 }}>
              <Bone height={6} radius={3} />
            </View>
          ))}
        </Row>
        <Bone width="36%" height={10} style={{ marginTop: 10 }} />
      </SkCard>
      {withActions && (
        <>
          {/* Hot / Warm / Cold: three small cards, as on the real screen */}
          <Row style={{ marginTop: spacing.md }}>
            {[0, 1, 2].map((i) => (
              <View key={i} style={{ flex: 1 }}>
                <SkCard style={styles.tile}>
                  <Row style={{ gap: 8 }}>
                    <Bone width={28} height={28} radius={9} />
                    <Bone width="50%" height={12} radius={6} />
                  </Row>
                </SkCard>
              </View>
            ))}
          </Row>
          {/* the recommended next step */}
          <SkCard style={{ marginTop: spacing.sm + 2 }}>
            <Row>
              <Bone width={44} height={44} radius={14} />
              <Grow>
                <Bone width={90} height={10} />
                <Bone width="60%" height={16} radius={6} style={{ marginTop: 8 }} />
                <Bone width="45%" height={10} style={{ marginTop: 8 }} />
              </Grow>
            </Row>
          </SkCard>
          {[0, 1].map((r) => (
            <Row key={r} style={{ marginTop: spacing.sm + 2 }}>
              {[0, 1].map((c) => (
                <View key={c} style={{ flex: 1 }}>
                  <SkCard style={styles.tile}>
                    <Row>
                      <Bone width={36} height={36} radius={12} />
                      <Bone width="55%" height={13} radius={6} />
                    </Row>
                  </SkCard>
                </View>
              ))}
            </Row>
          ))}
        </>
      )}
    </View>
  );
}

/** Quotations / agreements: PDF rows - the PDF tile, the file name and number, then amount and chips. */
export function DocListSkeleton({ count = 3 }: { count?: number }) {
  const { styles } = useCrmStyles(factory);
  return (
    <View>
      {Array.from({ length: count }, (_, i) => (
        <SkCard key={i}>
          <Row>
            <Bone width={44} height={52} radius={10} />
            <Grow>
              <Bone width="72%" height={14} radius={6} />
              <Bone width="46%" height={10} style={{ marginTop: 8 }} />
            </Grow>
          </Row>
          <View style={styles.cardFoot}>
            <Bone width={90} height={18} radius={6} />
            <View style={{ flex: 1 }} />
            <Bone width={70} height={22} radius={11} />
          </View>
        </SkCard>
      ))}
    </View>
  );
}

/** Follow-ups, meetings, reminders, notifications, visits: a round icon, two lines and a chip. */
export function RowListSkeleton({ count = 5 }: { count?: number }) {
  return (
    <View>
      {Array.from({ length: count }, (_, i) => (
        <SkCard key={i}>
          <Row>
            <Bone width={40} height={40} radius={20} />
            <Grow>
              <Bone width={i % 2 ? '52%' : '66%'} height={14} radius={6} />
              <Bone width={i % 2 ? '70%' : '40%'} height={10} style={{ marginTop: 8 }} />
            </Grow>
            <Bone width={58} height={22} radius={11} />
          </Row>
        </SkCard>
      ))}
    </View>
  );
}

/** Reports / performance: a row of figure cards, then a chart card. */
export function ReportSkeleton() {
  return (
    <View>
      {[0, 1].map((r) => (
        <Row key={r} style={{ marginBottom: spacing.sm + 2 }}>
          {[0, 1].map((c) => (
            <View key={c} style={{ flex: 1 }}>
              <SkCard style={{ marginBottom: 0 }}>
                <Bone width={32} height={32} radius={10} />
                <Bone width="50%" height={22} radius={7} style={{ marginTop: 14 }} />
                <Bone width="70%" height={10} style={{ marginTop: 8 }} />
              </SkCard>
            </View>
          ))}
        </Row>
      ))}
      <SkCard>
        <Bone width="40%" height={14} radius={6} />
        <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 10, height: 120, marginTop: 18 }}>
          {[60, 95, 40, 110, 75, 50, 88].map((h, i) => (
            <View key={i} style={{ flex: 1 }}>
              <Bone height={h} radius={6} />
            </View>
          ))}
        </View>
      </SkCard>
    </View>
  );
}

/** The quotation builder: numbered sections (customer, services, price). */
export function BuilderSkeleton() {
  return (
    <View>
      {[3, 5, 3].map((lines, s) => (
        <SkCard key={s}>
          <Row>
            <Bone width={26} height={26} radius={13} />
            <Bone width="34%" height={15} radius={6} />
          </Row>
          {Array.from({ length: lines }, (_, i) => (
            <Bone key={i} height={s === 1 ? 34 : 44} radius={radii.md} style={{ marginTop: 12 }} />
          ))}
        </SkCard>
      ))}
    </View>
  );
}

const factory = (t: CrmTheme) => ({
  card: {
    backgroundColor: t.surface,
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: t.border,
    padding: spacing.md,
    marginBottom: spacing.sm + 2,
    overflow: 'hidden' as const,
    ...t.cardShadow,
  },
  cardFoot: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: spacing.sm,
    marginTop: spacing.sm + 2,
    paddingTop: spacing.sm + 2,
    borderTopWidth: 1,
    borderTopColor: t.border,
  },
  // bordered, not shaded - the bones are the shade
  innerBox: { marginTop: 14, padding: spacing.md, borderRadius: radii.lg, borderWidth: 1, borderColor: t.border },
  person: { width: 150, marginBottom: 0 },
  tile: { marginBottom: 0, paddingVertical: spacing.md },
});
