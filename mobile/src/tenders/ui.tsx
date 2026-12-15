import React, { memo, useCallback, useState } from 'react';
import { KeyboardAvoidingView, Modal, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Ellipse } from 'react-native-svg';
import { ChevronRightIcon, ClockIcon } from '../components/icons';
import { Toast, type ToastMessage } from '../components/Toast';
import { useCrmStyles, type CrmTheme } from '../crm/theme';
import { Bone, SkeletonGroup } from '../components/Shimmer';
import type { Tone } from '../crm/ui/StatusBadge';
import { spacing, typography } from '../theme';
import { toneSolid } from '../tasks/theme';
import { STAGE_META, tenderStatus } from './format';
import { IllusCamera, IllusEmpty, IllusGallery, IllusTender, StageIllus } from './illustrations';
import type { PickSource } from './picker';
import { useTenderAccess } from './TenderAccessContext';
import type { Tender, TenderStage } from './types';

/** BestServe brand colours used across the Tender app. */
export const NAVY = '#1F2A55';
export const RED = '#C62835';
export const SOFT_BLUE = '#EEF3FF';

/** Each stage's pastel chip: background and text colour. */
export const STAGE_TINT: Record<TenderStage, { bg: string; fg: string }> = {
  DRAFT: { bg: '#F1F3F8', fg: '#5B6478' },
  WITH_PA: { bg: '#EAF1FF', fg: '#2F5BD3' },
  PREPARING: { bg: '#FFF4E0', fg: '#A15C00' },
  SUBMITTED: { bg: '#F1ECFF', fg: '#5B3FD6' },
  IN_REVIEW: { bg: '#E3F6F7', fg: '#0B6E77' },
  WON: { bg: '#E7F7EE', fg: '#16704A' },
  LOST: { bg: '#FDECEC', fg: '#B42318' },
  NOT_BIDDING: { bg: '#F1F3F8', fg: '#5B6478' },
  CANCELLED: { bg: '#F1F3F8', fg: '#5B6478' },
};
export const TONE_TINT: Record<Tone, { bg: string; fg: string }> = {
  info: { bg: '#EAF1FF', fg: '#2F5BD3' },
  warning: { bg: '#FFF4E0', fg: '#A15C00' },
  danger: { bg: '#FDECEC', fg: '#B42318' },
  success: { bg: '#E7F7EE', fg: '#16704A' },
  accent: { bg: '#F1ECFF', fg: '#5B3FD6' },
  neutral: { bg: '#F1F3F8', fg: '#5B6478' },
};

/** Bottom space at the end of every scrolling screen (the tab bar sits below it). */
export const NAVBAR_SPACE = 40;

const factory = (t: CrmTheme) => ({
  card: {
    backgroundColor: t.surface,
    borderRadius: 24,
    padding: spacing.md,
    borderWidth: t.isDark ? 1 : 0,
    borderColor: t.border,
    shadowColor: NAVY,
    shadowOpacity: t.isDark ? 0 : 0.07,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 8 },
    elevation: 3,
  },
  pressed: { opacity: 0.88, transform: [{ scale: 0.985 }] },
  row: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing.sm },
  grow: { flex: 1, minWidth: 0 },
  iconWell: { width: 58, height: 58, borderRadius: 20, alignItems: 'center' as const, justifyContent: 'center' as const },
  title: { ...typography.bodyMedium, fontSize: 16, fontWeight: '700' as const, color: t.isDark ? t.textPrimary : NAVY },
  meta: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing.xs, marginTop: spacing.sm, flexWrap: 'wrap' as const },
  chip: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 5, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5 },
  chipText: { ...typography.caption, fontSize: 12, fontWeight: '700' as const },
  pill: { borderRadius: 999, paddingHorizontal: 11, paddingVertical: 5, alignSelf: 'flex-start' as const },
  // Plain bold: Android measures the 800 weight too narrow and cut the text ("With" for "With PA").
  pillText: { ...typography.caption, fontSize: 12, fontWeight: '700' as const },
  sectionRow: { flexDirection: 'row' as const, alignItems: 'center' as const, justifyContent: 'space-between' as const, marginTop: spacing.xl, marginBottom: spacing.sm },
  sectionTitle: { ...typography.subtitle, fontSize: 18, color: t.isDark ? t.textPrimary : NAVY },
  sectionSub: { ...typography.caption, color: t.textMuted, marginTop: 1 },
  sectionAction: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 2, backgroundColor: SOFT_BLUE, borderRadius: 999, paddingLeft: 12, paddingRight: 8, minHeight: 34 },
  sectionActionText: { ...typography.caption, fontSize: 13, fontWeight: '700' as const, color: '#2F5BD3' },
  btn: { minHeight: 52, borderRadius: 999, paddingHorizontal: spacing.lg, flexDirection: 'row' as const, alignItems: 'center' as const, justifyContent: 'center' as const, gap: spacing.xs },
  btnText: { ...typography.button, fontSize: 15 },
  btnInner: { flexDirection: 'row' as const, alignItems: 'center' as const, justifyContent: 'center' as const, gap: spacing.xs },
  btnBusy: { opacity: 0.55 },
  disabled: { opacity: 0.45 },
  backdrop: { flex: 1, backgroundColor: 'rgba(15,23,42,0.45)', alignItems: 'center' as const, justifyContent: 'center' as const, padding: spacing.lg },
  popup: { width: '100%' as const, maxWidth: 420, backgroundColor: t.surface, borderRadius: 28, padding: spacing.lg },
  popupTitle: { ...typography.subtitle, fontSize: 19, color: t.isDark ? t.textPrimary : NAVY, textAlign: 'center' as const },
  popupText: { ...typography.body, color: t.textSecondary, textAlign: 'center' as const, marginTop: spacing.xs },
  popupArt: { alignItems: 'center' as const, marginBottom: spacing.sm },
  popupButtons: { flexDirection: 'row' as const, gap: spacing.sm, marginTop: spacing.lg },
  tiles: { flexDirection: 'row' as const, gap: spacing.sm, marginTop: spacing.md },
  tile: { flex: 1, alignItems: 'center' as const, borderRadius: 20, paddingVertical: spacing.md, gap: 4, backgroundColor: SOFT_BLUE },
  tileText: { ...typography.caption, fontWeight: '700' as const, color: NAVY },
  empty: { alignItems: 'center' as const, paddingVertical: spacing.xl, paddingHorizontal: spacing.lg },
  emptyTitle: { ...typography.subtitle, color: t.isDark ? t.textPrimary : NAVY, marginTop: spacing.sm, textAlign: 'center' as const },
  emptySub: { ...typography.body, color: t.textMuted, marginTop: 4, textAlign: 'center' as const },
});

/**
 * A stage's name as this person should read it. A tender that has just reached the PA is "New" to
 * her (everything she sees came to her), "Received" for the MD (who watches the whole company), and
 * "Sent to PA" for the tender person who sent it.
 */
export function stageLabel(stage: TenderStage, isPa: boolean, isMd = false): string {
  if (stage === 'WITH_PA') return isPa ? 'New' : isMd ? 'Received' : 'Sent to PA';
  return STAGE_META[stage].label;
}
export function useStageLabel(): (stage: TenderStage) => string {
  const { access } = useTenderAccess();
  const isPa = !!access?.canManage;
  const isMd = !!access?.canViewAll;
  return useCallback((stage: TenderStage) => stageLabel(stage, isPa, isMd), [isPa, isMd]);
}

export function StagePill({ stage }: { stage: TenderStage }) {
  const { styles } = useCrmStyles(factory);
  const label = useStageLabel();
  const tint = STAGE_TINT[stage];
  return (
    <View style={[styles.pill, { backgroundColor: tint.bg }]}>
      <Text style={[styles.pillText, { color: tint.fg }]} numberOfLines={1}>
        {label(stage)}
      </Text>
    </View>
  );
}

/** The stage picture on its pastel square. */
export function StageWell({ stage, size = 58 }: { stage: TenderStage; size?: number }) {
  const { styles } = useCrmStyles(factory);
  return (
    <View style={[styles.iconWell, { width: size, height: size, borderRadius: size * 0.34, backgroundColor: STAGE_TINT[stage].bg }]}>
      <StageIllus stage={stage} size={size * 0.78} />
    </View>
  );
}

function TenderCardView({ tender, onPress, style }: { tender: Tender; onPress: () => void; style?: StyleProp<ViewStyle> }) {
  const { styles, theme } = useCrmStyles(factory);
  const due = tenderStatus(tender);
  const dueTint = TONE_TINT[due.tone];
  const docs = tender.doc_total > 0 ? tender.doc_ready / tender.doc_total : 0;
  const label = useStageLabel();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${tender.title}, ${label(tender.stage)}, ${due.text}`}
      style={({ pressed }) => [styles.card, style, pressed && styles.pressed]}
    >
      <View style={styles.row}>
        <StageWell stage={tender.stage} />
        <View style={styles.grow}>
          <Text style={styles.title} numberOfLines={2}>
            {tender.title}
          </Text>
        </View>
        <ChevronRightIcon size={18} color={theme.textMuted} />
      </View>
      <View style={styles.meta}>
        <View style={[styles.chip, { backgroundColor: dueTint.bg }]}>
          {due.open && <ClockIcon size={13} color={dueTint.fg} />}
          <Text style={[styles.chipText, { color: dueTint.fg }]}>{due.text}</Text>
        </View>
        {tender.stage === 'WON' && tender.result_value ? (
          <View style={[styles.chip, { backgroundColor: STAGE_TINT.WON.bg }]}>
            <Text style={[styles.chipText, { color: STAGE_TINT.WON.fg }]}>₹{Math.round(tender.result_value).toLocaleString('en-IN')}</Text>
          </View>
        ) : tender.doc_total > 0 && !['WON', 'LOST', 'NOT_BIDDING', 'CANCELLED'].includes(tender.stage) ? (
          <View style={[styles.chip, { backgroundColor: theme.surfaceAlt }]}>
            <Text style={[styles.chipText, { color: docs >= 1 ? STAGE_TINT.WON.fg : theme.textSecondary }]}>
              {tender.doc_ready} of {tender.doc_total} docs
            </Text>
          </View>
        ) : null}
      </View>
    </Pressable>
  );
}
export const TenderCard = memo(TenderCardView);

export function TenderCardSkeleton() {
  const { styles } = useCrmStyles(factory);
  return (
    <View style={styles.card}>
      <SkeletonGroup>
        <View style={styles.row}>
          <Bone width={58} height={58} radius={20} />
          <View style={[styles.grow, skel.gap]}>
            <Bone width="80%" height={15} />
            <Bone width="55%" height={11} />
          </View>
        </View>
        <View style={[styles.meta, skel.gap]}>
          <Bone width={70} height={24} radius={12} />
          <Bone width={110} height={24} radius={12} />
        </View>
      </SkeletonGroup>
    </View>
  );
}
const skel = StyleSheet.create({ gap: { gap: 7 }, flex1: { flex: 1 } });

export function SectionHeader({ title, subtitle, action, onAction }: { title: string; subtitle?: string; action?: string; onAction?: () => void }) {
  const { styles } = useCrmStyles(factory);
  return (
    <View style={styles.sectionRow}>
      <View style={styles.grow}>
        <Text style={styles.sectionTitle}>{title}</Text>
        {!!subtitle && <Text style={styles.sectionSub}>{subtitle}</Text>}
      </View>
      {!!action && !!onAction && (
        <Pressable onPress={onAction} style={styles.sectionAction} accessibilityRole="button" hitSlop={6}>
          <Text style={styles.sectionActionText}>{action}</Text>
          <ChevronRightIcon size={14} color="#2F5BD3" />
        </Pressable>
      )}
    </View>
  );
}

/** Pill button: navy (main), red (brand / send), soft (secondary), danger. */
export function TButton({
  label,
  onPress,
  variant = 'navy',
  icon,
  loading,
  disabled,
  style,
}: {
  label: string;
  onPress: () => void;
  variant?: 'navy' | 'red' | 'soft' | 'danger';
  icon?: React.ReactNode;
  loading?: boolean;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const { styles } = useCrmStyles(factory);
  const colors = {
    navy: { bg: NAVY, fg: '#FFFFFF' },
    red: { bg: RED, fg: '#FFFFFF' },
    soft: { bg: SOFT_BLUE, fg: '#2F5BD3' },
    danger: { bg: '#FDECEC', fg: '#B42318' },
  }[variant];
  const off = !!disabled || !!loading;
  return (
    <Pressable
      onPress={off ? undefined : onPress}
      accessibilityRole="button"
      accessibilityState={{ disabled: off, busy: !!loading }}
      style={({ pressed }) => [styles.btn, { backgroundColor: colors.bg }, disabled && styles.disabled, pressed && !off && styles.pressed, style]}
    >
      {/* While busy the button just dims: the screen shows the BestServe loader (BrandLoaderOverlay). */}
      <View style={[styles.btnInner, loading && styles.btnBusy]}>
        {icon}
        <Text style={[styles.btnText, { color: colors.fg }]}>{label}</Text>
      </View>
    </Pressable>
  );
}

/** A compact centred pop-up (the app's dialogs - never a bottom sheet). */
export function Popup({ visible, onClose, art, title, text, children }: { visible: boolean; onClose: () => void; art?: React.ReactNode; title: string; text?: string; children?: React.ReactNode }) {
  const { styles } = useCrmStyles(factory);
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <KeyboardAvoidingView behavior="padding" style={skel.flex1}>
        <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="Close">
          <Pressable style={styles.popup} onPress={(e) => e.stopPropagation()}>
            {!!art && <View style={styles.popupArt}>{art}</View>}
            <Text style={styles.popupTitle}>{title}</Text>
            {!!text && <Text style={styles.popupText}>{text}</Text>}
            {children}
          </Pressable>
        </Pressable>
      </KeyboardAvoidingView>
    </Modal>
  );
}

export function ConfirmPopup({
  visible,
  art,
  title,
  text,
  confirmLabel,
  danger,
  loading,
  onConfirm,
  onCancel,
}: {
  visible: boolean;
  art?: React.ReactNode;
  title: string;
  text?: string;
  confirmLabel: string;
  danger?: boolean;
  loading?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const { styles } = useCrmStyles(factory);
  return (
    <Popup visible={visible} onClose={loading ? () => undefined : onCancel} art={art} title={title} text={text}>
      <View style={styles.popupButtons}>
        <TButton label="Cancel" variant="soft" onPress={onCancel} disabled={loading} style={styles.grow} />
        <TButton label={confirmLabel} variant={danger ? 'red' : 'navy'} onPress={onConfirm} loading={loading} style={styles.grow} />
      </View>
    </Popup>
  );
}

/** "Upload from": three picture tiles in a centred pop-up. */
export function SourcePopup({ visible, title, onPick, onClose }: { visible: boolean; title: string; onPick: (s: PickSource) => void; onClose: () => void }) {
  const { styles } = useCrmStyles(factory);
  const tile = (source: PickSource, label: string, art: React.ReactNode) => (
    <Pressable key={source} onPress={() => onPick(source)} style={({ pressed }) => [styles.tile, pressed && styles.pressed]} accessibilityRole="button" accessibilityLabel={label}>
      {art}
      <Text style={styles.tileText}>{label}</Text>
    </Pressable>
  );
  return (
    <Popup visible={visible} onClose={onClose} title={title} text="Choose where the file comes from">
      <View style={styles.tiles}>
        {tile('file', 'PDF / File', <IllusTender size={48} />)}
        {tile('camera', 'Camera', <IllusCamera size={48} />)}
        {tile('gallery', 'Photo', <IllusGallery size={48} />)}
      </View>
    </Popup>
  );
}

export function EmptyIllus({ title, subtitle, art }: { title: string; subtitle?: string; art?: React.ReactNode }) {
  const { styles } = useCrmStyles(factory);
  return (
    <View style={styles.empty}>
      {art ?? <IllusEmpty size={96} />}
      <Text style={styles.emptyTitle}>{title}</Text>
      {!!subtitle && <Text style={styles.emptySub}>{subtitle}</Text>}
    </View>
  );
}

/** Soft decorative background for the top of a screen (a plain pale blue wash). */
export function SoftWash({ height = 320 }: { height?: number }) {
  return (
    <View style={[StyleSheet.absoluteFill, { height }]} pointerEvents="none">
      <Svg width="100%" height={height}>
        <Ellipse cx="85%" cy={20} rx={190} ry={150} fill="#DCE6FF" opacity={0.75} />
        <Ellipse cx="5%" cy={height * 0.55} rx={130} ry={110} fill="#EEF3FF" />
      </Svg>
    </View>
  );
}

/** A screen-fixed toast: `show('Saved')`, render `{toastView}` last in the screen. */
export function useToast() {
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const show = useCallback((message: string, variant: ToastMessage['variant'] = 'success') => setToast({ message, variant }), []);
  const toastView = <Toast toast={toast} onDismiss={() => setToast(null)} />;
  return { show, toastView };
}

export const toneColor = (theme: CrmTheme, tone: Tone) => (tone === 'neutral' ? theme.textMuted : toneSolid(theme, tone));
