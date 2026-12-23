import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Image, Modal, Pressable, ScrollView, StatusBar, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { getToken } from '../../auth/tokenStorage';
import { CheckCircleIcon, ChevronLeftIcon, ChevronRightIcon, CloseIcon, DocumentIcon, DownloadIcon, GalleryIcon } from '../../components/icons';
import { API_BASE_URL } from '../../config/env';
import { useCrmStyles, type CrmTheme } from '../../crm/theme';
import { CrmSkeleton } from '../../crm/ui/CrmScreen';
import { radii, spacing, typography } from '../../theme';

/**
 * Page chrome shared by the client screens - the clean, white, Google-Pay-like
 * look of the client Home: a plain header, chips, tonal circles.
 */

export const PAGE_BG = (t: CrmTheme) => (t.isDark ? t.background : '#FFFFFF');
export const SOFT = (t: CrmTheme) => (t.isDark ? t.surfaceAlt : '#F1F3F4');

/** Google-style tonal pairs: soft circle + strong icon colour. */
export const TONES = {
  blue: { bg: '#E8F0FE', fg: '#1A73E8' },
  amber: { bg: '#FEF3C7', fg: '#D97706' },
  violet: { bg: '#F3E8FF', fg: '#7C3AED' },
  green: { bg: '#DCFCE7', fg: '#16A34A' },
  teal: { bg: '#CCFBF1', fg: '#0D9488' },
  rose: { bg: '#FFE4E6', fg: '#E11D48' },
  indigo: { bg: '#E0E7FF', fg: '#4F46E5' },
  orange: { bg: '#FFEDD5', fg: '#EA580C' },
  slate: { bg: '#F1F5F9', fg: '#64748B' },
  red: { bg: '#FEE2E2', fg: '#DC2626' },
} as const;
export type ToneKey = keyof typeof TONES;

const factory = (t: CrmTheme) => ({
  screen: { flex: 1, backgroundColor: PAGE_BG(t) },
  header: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing.xs, paddingHorizontal: spacing.sm, minHeight: 56 },
  back: { width: 44, height: 44, borderRadius: 22, alignItems: 'center' as const, justifyContent: 'center' as const },
  headerTitle: { ...typography.subtitle, fontSize: 18, color: t.textPrimary },
  headerText: { flex: 1 },
  headerSub: { ...typography.caption, color: t.textMuted, marginTop: 1 },
  bigTitle: { ...typography.title, fontSize: 26, lineHeight: 32, color: t.textPrimary, paddingHorizontal: spacing.lg, paddingTop: spacing.md, paddingBottom: spacing.xs },
  bigSub: { ...typography.caption, color: t.textMuted, paddingHorizontal: spacing.lg, marginBottom: spacing.sm },
  pressed: { opacity: 0.7 },
  chips: { gap: spacing.xs, paddingHorizontal: spacing.lg, paddingVertical: spacing.xs },
  chip: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 6,
    minHeight: 36,
    paddingHorizontal: 14,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: t.border,
    backgroundColor: PAGE_BG(t),
  },
  chipOn: { backgroundColor: TONES.blue.bg, borderColor: TONES.blue.bg },
  chipText: { ...typography.captionMedium, fontSize: 13, color: t.textSecondary },
  chipTextOn: { color: TONES.blue.fg },
  chipCount: { ...typography.caption, fontSize: 12, color: t.textMuted },
  chipCountOn: { color: TONES.blue.fg },
  seg: { flexDirection: 'row' as const, marginHorizontal: spacing.lg, marginVertical: spacing.xs, padding: 4, borderRadius: radii.pill, backgroundColor: SOFT(t) },
  segItem: { flex: 1, minHeight: 38, borderRadius: radii.pill, alignItems: 'center' as const, justifyContent: 'center' as const },
  segOn: { backgroundColor: PAGE_BG(t), ...t.cardShadow },
  segText: { ...typography.captionMedium, fontSize: 14, color: t.textMuted },
  segTextOn: { color: t.textPrimary },
  photoMissing: { alignItems: 'center' as const, justifyContent: 'center' as const, backgroundColor: SOFT(t) },
  viewer: { flex: 1, backgroundColor: '#000000', alignItems: 'center' as const, justifyContent: 'center' as const },
  viewerImg: { width: '100%' as const, height: '80%' as const },
  viewerClose: { position: 'absolute' as const, right: spacing.md, width: 44, height: 44, borderRadius: 22, backgroundColor: 'rgba(255,255,255,0.16)', alignItems: 'center' as const, justifyContent: 'center' as const },
  viewerBroken: { alignItems: 'center' as const, gap: 12 },
  viewerBrokenText: { fontSize: 15, fontWeight: '500' as const, color: 'rgba(255,255,255,0.75)' },
  viewerNote: { position: 'absolute' as const, alignSelf: 'center' as const, paddingHorizontal: 16, paddingVertical: 10, borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.18)' },
  viewerNoteText: { fontSize: 14, fontWeight: '600' as const, color: '#FFFFFF' },
  viewerCaption: { ...typography.bodyMedium, color: '#FFFFFF', marginTop: spacing.md },
  viewerNav: { position: 'absolute' as const, top: '50%' as const, marginTop: -24, width: 48, height: 48, borderRadius: 24, backgroundColor: 'rgba(0,0,0,0.55)', alignItems: 'center' as const, justifyContent: 'center' as const },
  viewerNavLeft: { left: spacing.md },
  viewerNavRight: { right: spacing.md },
  viewerNavOff: { opacity: 0.3 },
  viewerCounter: { position: 'absolute' as const, left: spacing.md, height: 44, paddingHorizontal: 16, borderRadius: 22, backgroundColor: 'rgba(255,255,255,0.16)', justifyContent: 'center' as const },
  viewerCounterText: { fontSize: 14, fontWeight: '700' as const, color: '#FFFFFF' },
});

/** White page with either a big title or a back header (title + optional subtitle) for pushed screens. */
export function ClientPage({
  title,
  subtitle,
  back,
  right,
  children,
}: {
  title: string;
  subtitle?: string;
  back?: boolean;
  right?: React.ReactNode;
  children: React.ReactNode;
}) {
  const { styles, theme } = useCrmStyles(factory);
  const navigation = useNavigation();
  return (
    // Pushed screens have no tab bar under them, so they keep clear of the phone's navigation bar too.
    <SafeAreaView style={styles.screen} edges={back ? ['top', 'bottom'] : ['top']}>
      {back ? (
        <View style={styles.header}>
          <Pressable onPress={() => navigation.goBack()} style={({ pressed }) => [styles.back, pressed && styles.pressed]} accessibilityRole="button" accessibilityLabel="Back">
            <ChevronLeftIcon size={22} color={theme.textPrimary} />
          </Pressable>
          <View style={styles.headerText}>
            <Text style={styles.headerTitle} numberOfLines={1}>
              {title}
            </Text>
            {!!subtitle && (
              <Text style={styles.headerSub} numberOfLines={1}>
                {subtitle}
              </Text>
            )}
          </View>
          {right}
        </View>
      ) : (
        <>
          <Text style={styles.bigTitle}>{title}</Text>
          {!!subtitle && <Text style={styles.bigSub}>{subtitle}</Text>}
        </>
      )}
      {children}
    </SafeAreaView>
  );
}

/** Horizontally scrolling filter chips with optional counts. */
export function ChipRow<T extends string>({
  options,
  value,
  onChange,
  style,
}: {
  options: { key: T; label: string; count?: number }[];
  value: T;
  onChange: (key: T) => void;
  style?: StyleProp<ViewStyle>;
}) {
  const { styles } = useCrmStyles(factory);
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips} style={[{ flexGrow: 0 }, style]}>
      {options.map((o) => {
        const on = o.key === value;
        return (
          <Pressable
            key={o.key || 'all'}
            onPress={() => onChange(o.key)}
            style={({ pressed }) => [styles.chip, on && styles.chipOn, pressed && styles.pressed]}
            accessibilityRole="button"
            accessibilityState={{ selected: on }}
          >
            <Text style={[styles.chipText, on && styles.chipTextOn]}>{o.label}</Text>
            {o.count !== undefined && <Text style={[styles.chipCount, on && styles.chipCountOn]}>{o.count}</Text>}
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

/** Two- or three-way pill switch (Jobs | Visits). */
export function Segmented<T extends string>({ options, value, onChange }: { options: { key: T; label: string }[]; value: T; onChange: (key: T) => void }) {
  const { styles } = useCrmStyles(factory);
  return (
    <View style={styles.seg}>
      {options.map((o) => {
        const on = o.key === value;
        return (
          <Pressable key={o.key} onPress={() => onChange(o.key)} style={[styles.segItem, on && styles.segOn]} accessibilityRole="tab" accessibilityState={{ selected: on }}>
            <Text style={[styles.segText, on && styles.segTextOn]}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** The login token, for images and files that stream only with it. */
export function useAuthHeader(): string | null {
  const [header, setHeader] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    getToken().then((token) => alive && token && setHeader(`Bearer ${token}`));
    return () => {
      alive = false;
    };
  }, []);
  return header;
}

/** A protected photo (job / complaint file) as a thumbnail; non-images show a file tile. */
export function PortalImage({
  path,
  size,
  radius = 14,
  isImage = true,
  onPress,
}: {
  path: string;
  size: number;
  radius?: number;
  isImage?: boolean;
  onPress?: () => void;
}) {
  const { styles, theme } = useCrmStyles(factory);
  const auth = useAuthHeader();
  const [failed, setFailed] = useState(false);
  const box = { width: size, height: size, borderRadius: radius, overflow: 'hidden' as const };
  if (!auth) return <CrmSkeleton width={size} height={size} radius={radius} />;
  if (!isImage || failed) {
    return (
      <Pressable onPress={onPress} style={[box, styles.photoMissing]} accessibilityRole="button">
        {isImage ? <GalleryIcon size={22} color={theme.textMuted} /> : <DocumentIcon size={22} color={theme.textMuted} />}
      </Pressable>
    );
  }
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [box, pressed && styles.pressed]} accessibilityRole="imagebutton">
      <Image source={{ uri: `${API_BASE_URL}${path}`, headers: { Authorization: auth } }} style={{ width: size, height: size }} resizeMode="cover" resizeMethod="resize" onError={() => setFailed(true)} />
    </Pressable>
  );
}

/**
 * Full-screen photo viewer. With `onDownload` (returns true when saved) a download button sits
 * beside the close button; the result shows inside the viewer, as toasts sit behind the modal.
 */
export function PhotoViewer({
  path,
  caption,
  onClose,
  onDownload,
  onPrev,
  onNext,
  counter,
}: {
  path: string | null;
  caption?: string;
  onClose: () => void;
  onDownload?: () => Promise<boolean>;
  /** Optional gallery controls: arrows show when given; undefined at an end disables that arrow. */
  onPrev?: () => void;
  onNext?: () => void;
  /** e.g. "1 / 3", shown top-left. */
  counter?: string;
}) {
  const { styles } = useCrmStyles(factory);
  const insets = useSafeAreaInsets();
  const auth = useAuthHeader();
  const [state, setState] = useState<'idle' | 'busy' | 'saved' | 'failed'>('idle');
  const [broken, setBroken] = useState(false);
  useEffect(() => {
    if (path) {
      setState('idle');
      setBroken(false);
    }
  }, [path]);
  useEffect(() => {
    if (state !== 'saved' && state !== 'failed') return;
    const t = setTimeout(() => setState('idle'), 2400);
    return () => clearTimeout(t);
  }, [state]);
  const download = async () => {
    if (!onDownload || state === 'busy') return;
    setState('busy');
    setState((await onDownload()) ? 'saved' : 'failed');
  };
  return (
    <Modal visible={!!path} transparent={false} animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <StatusBar barStyle="light-content" />
      <View style={styles.viewer}>
        {!!path && !!auth && !broken && (
          <Image source={{ uri: `${API_BASE_URL}${path}`, headers: { Authorization: auth } }} style={styles.viewerImg} resizeMode="contain" onError={() => setBroken(true)} />
        )}
        {broken && (
          <View style={styles.viewerBroken}>
            <GalleryIcon size={40} color="rgba(255,255,255,0.6)" />
            <Text style={styles.viewerBrokenText}>This photo could not be loaded</Text>
          </View>
        )}
        {!!caption && <Text style={styles.viewerCaption}>{caption}</Text>}
        {!!counter && (
          <>
            <Pressable
              onPress={onPrev}
              disabled={!onPrev}
              style={({ pressed }) => [styles.viewerNav, styles.viewerNavLeft, !onPrev && styles.viewerNavOff, pressed && styles.pressed]}
              accessibilityRole="button"
              accessibilityLabel="Previous photo"
            >
              <ChevronLeftIcon size={24} color="#FFFFFF" />
            </Pressable>
            <Pressable
              onPress={onNext}
              disabled={!onNext}
              style={({ pressed }) => [styles.viewerNav, styles.viewerNavRight, !onNext && styles.viewerNavOff, pressed && styles.pressed]}
              accessibilityRole="button"
              accessibilityLabel="Next photo"
            >
              <ChevronRightIcon size={24} color="#FFFFFF" />
            </Pressable>
            <View style={[styles.viewerCounter, { top: insets.top + spacing.sm }]}>
              <Text style={styles.viewerCounterText}>{counter}</Text>
            </View>
          </>
        )}
        {!!onDownload && !broken && (
          <Pressable
            onPress={download}
            style={({ pressed }) => [styles.viewerClose, { top: insets.top + spacing.sm, right: spacing.md + 56 }, pressed && styles.pressed]}
            accessibilityRole="button"
            accessibilityLabel="Download photo"
          >
            {state === 'busy' ? <ActivityIndicator color="#FFFFFF" size="small" /> : state === 'saved' ? <CheckCircleIcon size={20} color="#FFFFFF" /> : <DownloadIcon size={20} color="#FFFFFF" />}
          </Pressable>
        )}
        <Pressable onPress={onClose} style={[styles.viewerClose, { top: insets.top + spacing.sm }]} accessibilityRole="button" accessibilityLabel="Close photo">
          <CloseIcon size={20} color="#FFFFFF" />
        </Pressable>
        {(state === 'saved' || state === 'failed') && (
          <View style={[styles.viewerNote, { bottom: insets.bottom + 40 }]} accessibilityLiveRegion="polite">
            <Text style={styles.viewerNoteText}>{state === 'saved' ? 'Saved to Downloads / BestServe' : 'Could not save the photo'}</Text>
          </View>
        )}
      </View>
    </Modal>
  );
}
