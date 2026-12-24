import React, { useCallback, useState } from 'react';
import { FlatList, LayoutAnimation, Linking, Pressable, RefreshControl, Text, View } from 'react-native';
import { appAlert } from '../AppDialog';
import { useFocusEffect, useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import {
  CalendarIcon,
  CameraIcon,
  ClockIcon,
  DocumentIcon,
  SendIcon,
  PersonIcon,
  PhoneIcon,
  PinIcon,
  TrashIcon,
  TrophyIcon,
} from '../../components/icons';
import { useCrmStyles, type CrmTheme } from '../../crm/theme';
import type { Option } from '../../crm/types';
import { CrmEmptyState, CrmErrorBanner, CrmScreen, NoticeBanner } from '../../crm/ui/CrmScreen';
import { CrmTextField } from '../../crm/ui/CrmTextField';
import { SegmentedControl } from '../../crm/ui/SegmentedControl';
import type { Tone } from '../../crm/ui/StatusBadge';
import { fmtTimestamp, todayStr } from '../../tasks/format';
import { TONE_GRADIENT } from '../../tasks/theme';
import { radii, spacing, typography } from '../../theme';
import { getCurrentLocation } from '../../utils/location';
import { refreshReminders } from '../../reminders-engine/useReminders';
import * as api from '../api';
import type { LeadStackParamList } from '../navigation';
import { mapsPoint, usePlace } from '../PlaceLine';
import { CheckIcon, ChevronDownIcon, StarIcon } from '../../crm/ui/crmIcons';
import { BanIcon, RepeatIcon } from '../../tasks/ui/taskIcons';
import { markedCold, VISIT_OUTCOMES, visitOutcomeText, type VisitNext } from '../stage';
import type { Coords, Meeting, PipelineLead } from '../types';
import { errorMessage, GradientFill, MEETING_STATUS_META, MeetingRow, meetingWhen, useLoad, useMe, LeadButton as PrimaryButton, LeadTopBar as TopBar, LeadScreen } from '../ui';
import { VisitPhotosCard, VisitPhotoStrip, type VisitPhotoState } from '../VisitPhotos';
import { BlockSkeleton, RowListSkeleton } from '../skeletons';

type Nav = NativeStackNavigationProp<LeadStackParamList>;

const factory = (t: CrmTheme) => ({
  body: { padding: spacing.lg, paddingBottom: spacing.xxl },
  list: { padding: spacing.lg, paddingBottom: spacing.xxl, flexGrow: 1 },
  segment: { paddingHorizontal: spacing.lg, paddingBottom: spacing.sm },
  gap: { height: spacing.sm },
  notes: { minHeight: 96, textAlignVertical: 'top' as const },

  card: {
    backgroundColor: t.surface,
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: t.border,
    padding: spacing.lg,
    marginBottom: spacing.md,
    ...t.cardShadow,
  },
  cardTitle: { ...typography.overline, color: t.textMuted, marginBottom: spacing.sm },
  flexText: { flex: 1 },

  // Who and when: a light-blue header with the actions on it
  hero: {
    borderRadius: radii.xl,
    padding: spacing.lg,
    marginBottom: spacing.md,
    backgroundColor: t.isDark ? t.primarySoftBg : '#DCEBFF',
    borderWidth: 1,
    borderColor: t.isDark ? t.border : '#BCD6FF',
  },
  heroTop: { flexDirection: 'row' as const, alignItems: 'flex-start' as const, justifyContent: 'space-between' as const, gap: spacing.sm },
  kind: { ...typography.overline, color: t.primary, letterSpacing: 1 },
  pill: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 6,
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: 4,
    borderRadius: radii.pill,
  },
  pillDot: { width: 7, height: 7, borderRadius: 4 },
  pillText: { ...typography.captionMedium, fontWeight: '700' as const },
  company: { ...typography.display, fontSize: 26, color: t.textPrimary, marginTop: spacing.xs },
  metaRow: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 6, marginTop: 4 },
  metaText: { ...typography.body, color: t.textSecondary, flex: 1 },
  heroBottom: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing.sm, marginTop: spacing.lg },
  whenChip: {
    flex: 1,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: spacing.xs,
    paddingHorizontal: spacing.md,
    height: 44,
    borderRadius: radii.pill,
    backgroundColor: t.surface,
    borderWidth: 1,
    borderColor: t.isDark ? t.border : '#BCD6FF',
  },
  whenText: { ...typography.captionMedium, color: t.textPrimary, flex: 1 },
  heroBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: t.surface,
    borderWidth: 1,
    borderColor: t.isDark ? t.border : '#BCD6FF',
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  heroBtnOff: { opacity: 0.45 },
  pressed: { opacity: 0.75, transform: [{ scale: 0.95 }] },

  // The follow-up's notes
  notesLabel: { ...typography.overline, color: t.textMuted, marginBottom: spacing.xs },
  meetingNotes: { ...typography.body, color: t.textSecondary, lineHeight: 21 },

  // What was recorded: folds open
  recordHead: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing.md },
  recordIcon: {
    width: 44,
    height: 44,
    borderRadius: 14,
    backgroundColor: t.successBg,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  recordTitle: { ...typography.bodyMedium, fontWeight: '700' as const, color: t.textPrimary },
  recordSub: { ...typography.caption, color: t.textMuted, marginTop: 1 },
  chevron: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: t.surfaceAlt,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  chevronOpen: { transform: [{ rotate: '180deg' }], backgroundColor: t.primarySoftBg },
  timeline: { marginTop: spacing.md, paddingTop: spacing.md, borderTopWidth: 1, borderTopColor: t.border },
  tStep: { flexDirection: 'row' as const, gap: spacing.md },
  tRail: { alignItems: 'center' as const, width: 28 },
  tDot: { width: 28, height: 28, borderRadius: 14, alignItems: 'center' as const, justifyContent: 'center' as const },
  tLine: { flex: 1, width: 2, backgroundColor: t.border, marginVertical: 4 },
  tBody: { flex: 1, paddingBottom: spacing.md },
  tTitleRow: { flexDirection: 'row' as const, alignItems: 'center' as const, justifyContent: 'space-between' as const, gap: spacing.sm },
  tTitle: { ...typography.captionMedium, fontWeight: '700' as const, color: t.textPrimary },
  tTime: { ...typography.caption, color: t.textMuted },
  tPlace: { ...typography.caption, color: t.textSecondary, lineHeight: 18, marginTop: 3 },
  tMuted: { color: t.textMuted },
  tMap: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 4,
    marginTop: spacing.xs,
    alignSelf: 'flex-start' as const,
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
    borderRadius: radii.pill,
    backgroundColor: t.primarySoftBg,
  },
  tMapText: { ...typography.captionMedium, color: t.primary },
  outcomeText: { ...typography.body, color: t.textSecondary, lineHeight: 21, marginTop: 3 },

  // How it went
  sectionTitle: { ...typography.bodyMedium, fontWeight: '700' as const, color: t.textPrimary, marginBottom: spacing.md },
  outcomeGrid: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, justifyContent: 'space-between' as const, rowGap: spacing.sm },
  outcome: {
    width: '48.5%' as const,
    minHeight: 68,
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: t.border,
    backgroundColor: t.surface,
    padding: spacing.sm + 2,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: spacing.sm,
  },
  outcomeOn: { borderColor: t.primary, backgroundColor: t.primarySoftBg },
  outcomeIcon: { width: 38, height: 38, borderRadius: 12, overflow: 'hidden' as const, alignItems: 'center' as const, justifyContent: 'center' as const },
  outcomeLabel: { ...typography.captionMedium, color: t.textPrimary, flex: 1 },
  outcomeLabelOn: { color: t.primary, fontWeight: '700' as const },
  outcomeTick: {
    position: 'absolute' as const,
    top: 6,
    right: 6,
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: t.primary,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  outcomeMissing: { borderColor: t.danger },
  outcomeError: { ...typography.caption, color: t.danger, marginTop: -spacing.sm, marginBottom: spacing.sm },

  linkBtn: { alignSelf: 'center' as const, padding: spacing.sm, marginTop: spacing.xs },
  link: { ...typography.bodyMedium, color: t.primary },
  rowButtons: { flexDirection: 'row' as const, gap: spacing.sm },
  flex1: { flex: 1 },

  // The action for right now, always in reach
  footer: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    paddingBottom: spacing.md,
    backgroundColor: t.surface,
    borderTopWidth: 1,
    borderTopColor: t.border,
  },
});

/** Reads the phone's position for a check-in / check-out; null when it cannot be had. */
async function readCoords(): Promise<Coords | null> {
  try {
    const loc = await getCurrentLocation();
    return { lat: loc.latitude, lng: loc.longitude };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// My meetings: today / upcoming
// ---------------------------------------------------------------------------

const TABS: Option<'today' | 'upcoming'>[] = [
  { value: 'today', label: 'Today' },
  { value: 'upcoming', label: 'Upcoming' },
];

/** My meetings. `embedded`: the Meetings tab of the Follow-ups screen (no header of its own). */
export function MeetingsScreen({ embedded = false }: { embedded?: boolean } = {}) {
  const navigation = useNavigation<Nav>();
  const { styles, theme } = useCrmStyles(factory);
  const [tab, setTab] = useState<'today' | 'upcoming'>('today');

  const loader = useCallback(async () => {
    const [today, upcoming, leads] = await Promise.all([
      api.meetingsToday(),
      api.meetingsUpcoming(),
      // Meetings carry only the lead's id; the list is what gives them a company name.
      api.listLeads().catch(() => [] as PipelineLead[]),
    ]);
    const names = new Map(leads.map((l) => [l.id, l.companyName]));
    return { today, upcoming, names };
  }, []);
  const { data, loading, refreshing, error, refresh, reload } = useLoad(loader, 'Could not load your follow-ups.');

  // "Upcoming" is everything still ahead; today's own are already on the Today tab.
  const rows = !data ? [] : tab === 'today' ? data.today : data.upcoming.filter((m) => m.date !== todayStr());

  const content = (
    <>
      <View style={styles.segment}>
        <SegmentedControl options={TABS} value={tab} onChange={setTab} />
      </View>
      <FlatList
        data={rows}
        keyExtractor={(m) => m.id}
        contentContainerStyle={styles.list}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={theme.primary} colors={[theme.primary]} />}
        ListHeaderComponent={<CrmErrorBanner message={error} onRetry={reload} />}
        ListEmptyComponent={
          loading ? (
            <RowListSkeleton count={4} />
          ) : error ? undefined : (
            <CrmEmptyState
              title={tab === 'today' ? 'No follow-ups today' : 'No upcoming follow-ups'}
              subtitle="Follow-ups scheduled for you will appear here."
              icon={<CalendarIcon size={30} color={theme.textMuted} />}
            />
          )
        }
        renderItem={({ item }) => (
          <MeetingRow
            meeting={item}
            title={data?.names.get(item.leadId) || item.address || 'Follow-up'}
            onPress={() => navigation.navigate('LeadMeeting', { meetingId: item.id })}
          />
        )}
      />
    </>
  );
  if (embedded) return <View style={{ flex: 1 }}>{content}</View>;
  return (
    <LeadScreen edges={['top']}>
      <TopBar title="My follow-ups" onBack={() => navigation.goBack()} />
      {content}
    </LeadScreen>
  );
}

// ---------------------------------------------------------------------------
// One meeting: start the visit, record how it went, reschedule, cancel
// ---------------------------------------------------------------------------

/** How each visit outcome reads on its card. */
const OUTCOME_LOOK: Record<string, { gradient: [string, string]; icon: React.ReactNode }> = {
  quotation: { gradient: TONE_GRADIENT.info, icon: <DocumentIcon size={19} color="#FFFFFF" /> },
  interested: { gradient: TONE_GRADIENT.success, icon: <StarIcon size={19} color="#FFFFFF" /> },
  not_interested: { gradient: ['#FB923C', '#EA580C'], icon: <BanIcon size={19} color="#FFFFFF" /> },
  follow_up: { gradient: TONE_GRADIENT.warning, icon: <RepeatIcon size={19} color="#FFFFFF" /> },
  close: { gradient: TONE_GRADIENT.accent, icon: <TrophyIcon size={19} color="#FFFFFF" /> },
  cancel: { gradient: TONE_GRADIENT.danger, icon: <TrashIcon size={19} color="#FFFFFF" /> },
};

function toneColors(t: CrmTheme, tone: Tone): { fg: string; bg: string } {
  switch (tone) {
    case 'success':
      return { fg: t.success, bg: t.successBg };
    case 'warning':
      return { fg: t.warning, bg: t.warningBg };
    case 'danger':
      return { fg: t.danger, bg: t.dangerBg };
    case 'accent':
      return { fg: t.accent, bg: t.accentBg };
    default:
      return { fg: t.primary, bg: t.primarySoftBg };
  }
}

/** "2026-10-13 11:34:00" -> its time of day. */
function clock(at: string): string {
  return fmtTimestamp(at.replace(' ', 'T')).split(', ').pop() ?? at;
}

/** One stop on the visit record: when, and where (the place name, with a Map link). */
function TimelineStep({ title, at, coords, tone, last }: { title: string; at: string; coords: Coords | null | undefined; tone: { fg: string; bg: string }; last: boolean }) {
  const { styles } = useCrmStyles(factory);
  const { place, looking } = usePlace(coords);
  const placeText = !coords ? 'Location not captured' : place ?? (looking ? 'Finding the place…' : `${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)}`);
  return (
    <View style={styles.tStep}>
      <View style={styles.tRail}>
        <View style={[styles.tDot, { backgroundColor: tone.bg }]}>
          <PinIcon size={14} color={tone.fg} />
        </View>
        {!last && <View style={styles.tLine} />}
      </View>
      <View style={styles.tBody}>
        <View style={styles.tTitleRow}>
          <Text style={styles.tTitle}>{title}</Text>
          <Text style={styles.tTime}>{fmtTimestamp(at.replace(' ', 'T'))}</Text>
        </View>
        <Text style={[styles.tPlace, (!coords || (!place && looking)) && styles.tMuted]} numberOfLines={2}>
          {placeText}
        </Text>
        {!!coords && (
          <Pressable
            onPress={() => Linking.openURL(mapsPoint(coords)).catch(() => {})}
            accessibilityRole="button"
            accessibilityLabel={`${title} location, open in Maps`}
            hitSlop={6}
            style={({ pressed }) => [styles.tMap, pressed && styles.pressed]}
          >
            <PinIcon size={12} color={styles.tMapText.color} />
            <Text style={styles.tMapText}>View on map</Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}

/** Google Maps for a point or a place; opens the Maps app when it is installed. */
const mapsDirections = (address: string) => `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(address)}`;

export function MeetingScreen() {
  const navigation = useNavigation<Nav>();
  const { meetingId } = useRoute<RouteProp<LeadStackParamList, 'LeadMeeting'>>().params;
  const { styles, theme } = useCrmStyles(factory);
  const { myId, persona } = useMe();
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [outcomeKey, setOutcomeKey] = useState<string | null>(null);
  const [outcome, setOutcome] = useState('');
  // Shown in red at the outcome choices when End visit / Save outcome is tapped with none picked.
  const [outcomeMissing, setOutcomeMissing] = useState(false);
  // Before the visit starts, the outcome form opens only on request ("Could not visit?").
  const [endingEarly, setEndingEarly] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  // Visit record: folded to one line until tapped.
  const [recordOpen, setRecordOpen] = useState(false);
  // Site photos: at least one before a started site visit can end (the server checks it too).
  const [photos, setPhotos] = useState<VisitPhotoState>({ saved: 0, uploading: false });
  const [photosMissing, setPhotosMissing] = useState(false);

  const loader = useCallback(async () => {
    const meeting = await api.getMeeting(meetingId);
    const lead = await api.getLead(meeting.leadId).catch(() => null);
    return { meeting, lead };
  }, [meetingId]);
  const { data, loading, refreshing, error, refresh, reload } = useLoad(loader, 'Could not load this follow-up.');
  // Back from Reschedule: show the meeting's new time.
  useFocusEffect(
    useCallback(() => {
      reload();
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []),
  );

  /** Resolves true when the change was saved. */
  const run = async (key: string, work: () => Promise<unknown>, done: string): Promise<boolean> => {
    setBusy(key);
    setActionError(null);
    try {
      await work();
      setNotice(done);
      reload();
      // Started / ended / moved / cancelled: the meeting's alarm moves or goes with it.
      refreshReminders();
      return true;
    } catch (err) {
      setActionError(errorMessage(err, 'That did not go through. Please try again.'));
      return false;
    } finally {
      setBusy(null);
    }
  };

  const onCheckIn = async () => {
    setBusy('checkin');
    const coords = await readCoords();
    setBusy(null);
    if (coords) return run('checkin', () => api.checkIn(meetingId, coords), 'Visit started - your location is recorded.');
    // Location is wanted for the visit record, but a phone with location off must not block the visit.
    appAlert('Location not available', 'Your location could not be read. You can turn location on and try again, or start the visit without it.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Start without location', onPress: () => run('checkin', () => api.checkIn(meetingId, null), 'Visit started without location.') },
    ], { tone: 'warning', Icon: PinIcon });
  };

  /** Opens the form that follows from the chosen outcome, so the sales person is not left to find it. */
  const goNext = (next: VisitNext, lead: PipelineLead | null) => {
    if (!next || !lead) return;
    const base = { leadId: lead.id, name: lead.companyName };
    if (next === 'quote') navigation.navigate('LeadQuoteBuild', base);
    // "Need follow-up": book the next follow-up (the visit) straight away.
    if (next === 'followUp') navigation.navigate('LeadMeetingNew', { ...base, address: lead.address ?? '' });
    if (next === 'convert') navigation.navigate('LeadConvert', base);
    if (next === 'lost') navigation.navigate('LeadClose', { ...base, mode: 'lost' });
  };

  const onComplete = async () => {
    const picked = VISIT_OUTCOMES.find((o) => o.key === outcomeKey);
    const visit = data?.meeting;
    const needsPhoto = !!visit?.checkInAt && visit.type !== 'OFFICE';
    if (needsPhoto && photos.uploading) return setActionError('Wait for the photos to finish uploading.');
    const noPhoto = needsPhoto && photos.saved < 1;
    setPhotosMissing(noPhoto);
    if (!picked) setOutcomeMissing(true);
    if (!picked || noPhoto) return;
    const currentLead = data?.lead ?? null;
    const saved = await run(
      'complete',
      async () => {
        const coords = await readCoords();
        await api.completeMeeting(meetingId, visitOutcomeText(picked.label, outcome), coords);
      },
      'Visit completed.',
    );
    if (saved) goNext(picked.next, currentLead);
  };

  const openUrl = (url: string) => Linking.openURL(url).catch(() => setActionError('No app on this phone can open that.'));

  const onCancel = () => {
    const reason = cancelReason.trim();
    if (!reason) return setActionError('Give a reason for cancelling.');
    run('cancel', () => api.cancelMeeting(meetingId, reason), 'Meeting cancelled.').then((saved) => saved && setCancelling(false));
  };

  const meeting: Meeting | undefined = data?.meeting;
  const lead = data?.lead ?? null;
  const mine = !!meeting && meeting.salesEmployeeId === myId;
  const open = meeting?.status === 'SCHEDULED';
  const checkedIn = !!meeting?.checkInAt;
  const ended = !!meeting?.checkOutAt || meeting?.status === 'COMPLETED';
  // The server lets the assigned sales person run the visit; anyone managing the lead may move or cancel it.
  const canArrange = open && !checkedIn && (mine || persona === 'sales_manager' || persona === 'telecaller');
  const statusMeta = meeting ? (open && checkedIn ? { label: 'In progress', tone: 'warning' as const } : MEETING_STATUS_META[meeting.status]) : null;
  const runsVisit = open && mine;
  const showOutcome = runsVisit && (checkedIn || endingEarly);
  const office = meeting?.type === 'OFFICE';
  const address = meeting?.address || lead?.address || '';
  const phone = lead?.phone || '';
  // Visit record, folded: "Started 4:41 PM" / "4:41 PM - 5:10 PM".
  const recordSummary = meeting?.checkInAt
    ? meeting.checkOutAt
      ? `${clock(meeting.checkInAt)} - ${clock(meeting.checkOutAt)}`
      : `Started ${clock(meeting.checkInAt)} · in progress`
    : meeting?.checkOutAt
    ? `Ended ${clock(meeting.checkOutAt)}`
    : 'Outcome recorded';

  return (
    <LeadScreen edges={['top', 'bottom']}>
      <TopBar title={office ? 'Office follow-up' : 'Site visit'} subtitle={lead?.companyName} onBack={() => navigation.goBack()} />
      <CrmScreen edges={[]} transparent refreshing={refreshing} onRefresh={refresh} contentStyle={styles.body}>
        <CrmErrorBanner message={error} onRetry={reload} />
        <CrmErrorBanner message={actionError} />
        <NoticeBanner message={notice} onDismiss={() => setNotice(null)} />

        {loading && !meeting && (
          <>
            <BlockSkeleton height={170} radius={radii.xl} />
            <View style={styles.gap} />
            <BlockSkeleton height={110} radius={radii.xl} />
          </>
        )}

        {meeting && (
          <>
            {/* Who and when - with Directions and Call on it */}
            <View style={styles.hero}>
              <View style={styles.heroTop}>
                <Text style={styles.kind}>{office ? 'OFFICE FOLLOW-UP' : 'SITE VISIT'}</Text>
                {statusMeta && (
                  <View style={[styles.pill, { backgroundColor: toneColors(theme, statusMeta.tone).bg }]}>
                    <View style={[styles.pillDot, { backgroundColor: toneColors(theme, statusMeta.tone).fg }]} />
                    <Text style={[styles.pillText, { color: toneColors(theme, statusMeta.tone).fg }]}>{statusMeta.label}</Text>
                  </View>
                )}
              </View>
              <Text style={styles.company} numberOfLines={2}>
                {lead?.companyName || 'Follow-up'}
              </Text>
              {!!lead?.contactPerson && (
                <View style={styles.metaRow}>
                  <PersonIcon size={15} color={theme.textMuted} />
                  <Text style={styles.metaText} numberOfLines={1}>
                    {lead.contactPerson}
                  </Text>
                </View>
              )}
              <View style={styles.heroBottom}>
                <View style={styles.whenChip}>
                  <CalendarIcon size={16} color={theme.primary} />
                  <Text style={styles.whenText} numberOfLines={1}>
                    {meetingWhen(meeting)}
                  </Text>
                </View>
                <Pressable
                  onPress={() => openUrl(mapsDirections(address))}
                  disabled={!address}
                  hitSlop={4}
                  accessibilityRole="button"
                  accessibilityLabel="Get directions in Maps"
                  style={({ pressed }) => [styles.heroBtn, !address && styles.heroBtnOff, pressed && styles.pressed]}
                >
                  <SendIcon size={18} color={theme.primary} />
                </Pressable>
                <Pressable
                  onPress={() => openUrl(`tel:${phone}`)}
                  disabled={!phone}
                  hitSlop={4}
                  accessibilityRole="button"
                  accessibilityLabel={lead?.contactPerson ? `Call ${lead.contactPerson}` : 'Call'}
                  style={({ pressed }) => [styles.heroBtn, !phone && styles.heroBtnOff, pressed && styles.pressed]}
                >
                  <PhoneIcon size={18} color={theme.success} />
                </Pressable>
              </View>
            </View>

            {/* The follow-up's notes (where the address is: the directions button above) */}
            {!!meeting.notes && (
              <View style={styles.card}>
                <Text style={styles.notesLabel}>NOTES</Text>
                <Text style={styles.meetingNotes}>{meeting.notes}</Text>
              </View>
            )}

            {/* Site photos - needed before a started site visit can end */}
            {runsVisit && checkedIn && !office && (
              <VisitPhotosCard
                meetingId={meetingId}
                missing={photosMissing}
                onChange={(state) => {
                  setPhotos(state);
                  if (state.saved > 0) setPhotosMissing(false);
                }}
              />
            )}

            {/* How it went */}
            {showOutcome && (
              <View style={styles.card}>
                <Text style={styles.sectionTitle}>{checkedIn ? 'How did the visit go?' : 'Could not visit?'}</Text>
                {outcomeMissing && <Text style={styles.outcomeError}>Choose how the visit went</Text>}
                <View style={styles.outcomeGrid}>
                  {/* A lead marked Cold gets no quotation: "Quotation provided" is not offered. */}
                  {VISIT_OUTCOMES.filter((o) => !(o.next === 'quote' && lead && markedCold(lead))).map((o) => {
                    const on = outcomeKey === o.key;
                    const ol = OUTCOME_LOOK[o.key] ?? OUTCOME_LOOK.interested;
                    return (
                      <Pressable
                        key={o.key}
                        onPress={() => {
                          setOutcomeKey(o.key);
                          setOutcomeMissing(false);
                        }}
                        accessibilityRole="radio"
                        accessibilityState={{ selected: on }}
                        style={({ pressed }) => [styles.outcome, outcomeMissing && styles.outcomeMissing, on && styles.outcomeOn, pressed && styles.pressed]}
                      >
                        <View style={styles.outcomeIcon}>
                          <GradientFill from={ol.gradient[0]} to={ol.gradient[1]} />
                          {ol.icon}
                        </View>
                        <Text style={[styles.outcomeLabel, on && styles.outcomeLabelOn]}>{o.label}</Text>
                        {on && (
                          <View style={styles.outcomeTick}>
                            <CheckIcon size={11} color="#FFFFFF" />
                          </View>
                        )}
                      </Pressable>
                    );
                  })}
                </View>
                <View style={styles.gap} />
                <CrmTextField
                  label="Remarks"
                  value={outcome}
                  onChangeText={setOutcome}
                  placeholder="What was discussed, next steps..."
                  multiline
                  maxLength={2000}
                  style={styles.notes}
                />
              </View>
            )}

            {canArrange && !cancelling && !endingEarly && (
              <View style={styles.rowButtons}>
                <PrimaryButton
                  label="Reschedule"
                  variant="secondary"
                  onPress={() => navigation.navigate('LeadMeetingReschedule', { meetingId, title: lead?.companyName || meeting.address || 'Meeting', date: meeting.date, time: meeting.time })}
                  disabled={busy !== null}
                  style={styles.flex1}
                />
                <PrimaryButton label="Cancel follow-up" variant="secondary" onPress={() => setCancelling(true)} disabled={busy !== null} style={styles.flex1} />
              </View>
            )}

            {canArrange && cancelling && (
              <View style={styles.card}>
                <Text style={styles.cardTitle}>CANCEL THIS FOLLOW-UP</Text>
                <CrmTextField label="Reason for cancelling" value={cancelReason} onChangeText={setCancelReason} placeholder="e.g. Customer unavailable" maxLength={500} />
                <View style={styles.rowButtons}>
                  <PrimaryButton label="Keep follow-up" variant="secondary" onPress={() => setCancelling(false)} disabled={busy !== null} style={styles.flex1} />
                  <PrimaryButton label="Confirm cancel" variant="brand" onPress={onCancel} loading={busy === 'cancel'} disabled={busy !== null} style={styles.flex1} />
                </View>
              </View>
            )}

            {runsVisit && !checkedIn && !endingEarly && !cancelling && (
              <Pressable onPress={() => setEndingEarly(true)} style={styles.linkBtn} accessibilityRole="button">
                <Text style={styles.link}>Could not visit? Record the outcome</Text>
              </Pressable>
            )}

            {/* What was recorded - a summary line; tap to see where and when */}
            {(checkedIn || ended) && (
              <View style={styles.card}>
                <Pressable
                  onPress={() => {
                    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
                    setRecordOpen((v) => !v);
                  }}
                  accessibilityRole="button"
                  accessibilityState={{ expanded: recordOpen }}
                  style={styles.recordHead}
                >
                  <View style={styles.recordIcon}>
                    <ClockIcon size={20} color={theme.success} />
                  </View>
                  <View style={styles.flexText}>
                    <Text style={styles.recordTitle}>Visit record</Text>
                    <Text style={styles.recordSub} numberOfLines={1}>
                      {recordSummary}
                    </Text>
                  </View>
                  <View style={[styles.chevron, recordOpen && styles.chevronOpen]}>
                    <ChevronDownIcon size={16} color={recordOpen ? theme.primary : theme.textMuted} />
                  </View>
                </Pressable>
                {recordOpen && (
                  <View style={styles.timeline}>
                    {!!meeting.checkInAt && (
                      <TimelineStep title="Visit started" at={meeting.checkInAt} coords={meeting.checkInCoords} tone={toneColors(theme, 'success')} last={!meeting.checkOutAt && !meeting.outcomeNotes} />
                    )}
                    {!!meeting.checkOutAt && (
                      <TimelineStep title="Visit ended" at={meeting.checkOutAt} coords={meeting.checkOutCoords} tone={toneColors(theme, 'info')} last={!meeting.outcomeNotes} />
                    )}
                    {!office && !!meeting.checkInAt && !runsVisit && (
                      <View style={styles.tStep}>
                        <View style={styles.tRail}>
                          <View style={[styles.tDot, { backgroundColor: theme.primarySoftBg }]}>
                            <CameraIcon size={14} color={theme.primary} />
                          </View>
                          {!!meeting.outcomeNotes && <View style={styles.tLine} />}
                        </View>
                        <View style={styles.tBody}>
                          <Text style={styles.tTitle}>Site photos</Text>
                          <VisitPhotoStrip meetingId={meetingId} />
                        </View>
                      </View>
                    )}
                    {!!meeting.outcomeNotes && (
                      <View style={styles.tStep}>
                        <View style={styles.tRail}>
                          <View style={[styles.tDot, { backgroundColor: theme.accentBg }]}>
                            <DocumentIcon size={14} color={theme.accent} />
                          </View>
                        </View>
                        <View style={styles.tBody}>
                          <Text style={styles.tTitle}>Outcome</Text>
                          <Text style={styles.outcomeText}>{meeting.outcomeNotes}</Text>
                        </View>
                      </View>
                    )}
                  </View>
                )}
              </View>
            )}

            {!!lead && !runsVisit && (
              <>
                <View style={styles.gap} />
                <PrimaryButton
                  label={meeting.status === 'COMPLETED' ? 'Open lead' : 'Open lead'}
                  variant={meeting.status === 'COMPLETED' ? 'primary' : 'secondary'}
                  onPress={() => navigation.navigate('LeadDetail', { leadId: lead.id })}
                />
              </>
            )}
          </>
        )}

      </CrmScreen>

      {/* The one thing to do now, always in reach. */}
      {meeting && runsVisit && !cancelling && (
        <View style={styles.footer}>
          {checkedIn ? (
            <PrimaryButton label="End visit" variant="brand" onPress={onComplete} loading={busy === 'complete'} disabled={busy !== null} />
          ) : endingEarly ? (
            <View style={styles.rowButtons}>
              <PrimaryButton label="Back" variant="secondary" onPress={() => setEndingEarly(false)} disabled={busy !== null} style={styles.flex1} />
              <PrimaryButton label="Save outcome" variant="brand" onPress={onComplete} loading={busy === 'complete'} disabled={busy !== null} style={styles.flex1} />
            </View>
          ) : (
            <PrimaryButton
              label="Start visit"
              icon={<PinIcon size={18} color={theme.textOnPrimary} />}
              onPress={onCheckIn}
              loading={busy === 'checkin'}
              disabled={busy !== null}
            />
          )}
        </View>
      )}
    </LeadScreen>
  );
}
