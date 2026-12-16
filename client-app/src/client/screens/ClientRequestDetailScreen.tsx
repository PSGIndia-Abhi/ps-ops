import React, { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { useNavigation, useRoute, type NavigationProp, type RouteProp } from '@react-navigation/native';
import Svg, { Path } from 'react-native-svg';
import { brandRefreshControl } from '../../components/BrandRefresh';
import {
  AlertTriangleIcon,
  BriefcaseIcon,
  CalendarIcon,
  CheckCircleIcon,
  ChevronRightIcon,
  ClockIcon,
  CloseIcon,
  InboxIcon,
  PersonIcon,
  PinIcon,
  SendIcon,
  ShieldIcon,
  SparkleIcon,
} from '../../components/icons';
import { useCrmStyles, type CrmTheme } from '../../crm/theme';
import { CrmErrorBanner, CrmSkeleton } from '../../crm/ui/CrmScreen';
import { cancelServiceRequest, listServiceRequests, type ServiceRequest } from '../api';
import { formatDate, serviceLabel } from '../format';
import type { ClientStackParamList } from '../navigation';
import { REQ_GRADIENT, requestRef, requestStatus, SLOT_LABEL, type RequestTone } from '../requests';
import { GradientBubble } from '../ui/outletArt';
import { ClientPage } from '../ui/page';
import { Popup, PopupButtons } from '../ui/Popup';
import { useToast } from '../ui/Toast';

/**
 * One service request (opened from My requests; web: PortalRequestDetail): status, a progress
 * stepper (Sent -> Under review -> Scheduled, or ending at Declined / Cancelled), the details,
 * BestServe's note, the job it became, and Cancel while it is still waiting.
 */

type IconC = React.ComponentType<{ size?: number; color?: string }>;
type StepState = 'done' | 'now' | 'todo' | 'bad' | 'off';
interface Step {
  key: string;
  label: string;
  text: string;
  state: StepState;
  Icon: IconC;
}

function SlashIcon({ size = 16, color = '#000' }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM5.6 5.6l12.8 12.8" stroke={color} strokeWidth={2.2} fill="none" strokeLinecap="round" />
    </Svg>
  );
}

function stepsFor(r: ServiceRequest): Step[] {
  const d = (v: string | null) => (v ? formatDate(v, { day: 'numeric', month: 'short', year: 'numeric' }) : '');
  const sent: Step = { key: 'sent', label: 'Sent', text: d(r.created_at), state: 'done', Icon: SendIcon };
  if (r.status === 'REJECTED') {
    return [sent, { key: 'review', label: 'Reviewed', text: '', state: 'done', Icon: CheckCircleIcon }, { key: 'end', label: 'Declined', text: d(r.handled_at), state: 'bad', Icon: CloseIcon }];
  }
  if (r.status === 'CANCELLED') {
    return [sent, { key: 'end', label: 'Cancelled', text: r.handled_at ? d(r.handled_at) : 'By you', state: 'off', Icon: SlashIcon }];
  }
  const scheduled = r.status === 'ASSIGNED';
  return [
    sent,
    { key: 'review', label: 'Under review', text: scheduled ? '' : 'Our team is checking it', state: scheduled ? 'done' : 'now', Icon: InboxIcon },
    { key: 'sched', label: 'Scheduled', text: scheduled ? d(r.handled_at) : '', state: scheduled ? 'done' : 'todo', Icon: CalendarIcon },
  ];
}

const factory = (t: CrmTheme) => {
  const ink = t.isDark ? '#E6E7EA' : '#1B1C1F';
  const sub = t.isDark ? '#A3A7AE' : '#5E6470';
  const card = t.isDark ? t.surface : '#FFFFFF';
  const line = t.isDark ? 'rgba(255,255,255,0.08)' : '#ECEFF4';
  const blue = t.isDark ? '#A8C7FA' : '#0B57D0';
  return {
    pressed: { opacity: 0.7 },
    body: { paddingHorizontal: 16, paddingBottom: 40 },
    card: { marginTop: 12, padding: 18, borderRadius: 22, backgroundColor: card, borderWidth: 1, borderColor: line },
    head: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 14 },
    tile: { width: 50, height: 50, borderRadius: 16, alignItems: 'center' as const, justifyContent: 'center' as const, overflow: 'hidden' as const },
    title: { fontSize: 18, fontWeight: '800' as const, color: ink },
    ref: { fontSize: 13, color: sub, marginTop: 2, letterSpacing: 0.3 },
    status: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 6, marginTop: 14 },
    statusDot: { width: 9, height: 9, borderRadius: 5 },
    statusText: { fontSize: 15, fontWeight: '700' as const },
    statusSub: { fontSize: 13.5, color: sub, marginTop: 4, lineHeight: 19 },
    cardTitle: { fontSize: 16, fontWeight: '700' as const, color: ink, marginBottom: 6 },
    // stepper
    step: { flexDirection: 'row' as const, gap: 14 },
    stepRail: { alignItems: 'center' as const, width: 32 },
    stepDot: { width: 32, height: 32, borderRadius: 16, alignItems: 'center' as const, justifyContent: 'center' as const },
    stepLine: { flex: 1, width: 2, marginVertical: 4, minHeight: 16 },
    stepBody: { flex: 1, paddingTop: 5, paddingBottom: 14 },
    stepLabel: { fontSize: 15, fontWeight: '700' as const, color: ink },
    stepLabelTodo: { color: sub, fontWeight: '600' as const },
    stepText: { fontSize: 13, color: sub, marginTop: 2 },
    // details
    row: { flexDirection: 'row' as const, alignItems: 'flex-start' as const, gap: 12, paddingVertical: 11 },
    rowRule: { height: 1, backgroundColor: line, marginLeft: 30 },
    rowLabel: { fontSize: 12.5, color: sub },
    rowValue: { fontSize: 15, color: ink, marginTop: 2, lineHeight: 21 },
    note: { marginTop: 12, padding: 16, borderRadius: 18, backgroundColor: t.isDark ? 'rgba(168,199,250,0.10)' : '#F2F6FE' },
    noteLabel: { fontSize: 11.5, fontWeight: '800' as const, color: blue, letterSpacing: 0.7 },
    noteText: { fontSize: 14.5, color: ink, marginTop: 4, lineHeight: 21 },
    job: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 12, paddingVertical: 12 },
    jobIcon: { width: 38, height: 38, borderRadius: 12, alignItems: 'center' as const, justifyContent: 'center' as const, backgroundColor: t.isDark ? 'rgba(168,199,250,0.12)' : '#EEF3FE' },
    jobTitle: { fontSize: 15, fontWeight: '600' as const, color: ink },
    jobSub: { fontSize: 13, color: sub, marginTop: 1 },
    cancel: { marginTop: 18, height: 50, borderRadius: 25, alignItems: 'center' as const, justifyContent: 'center' as const, borderWidth: 1.5, borderColor: t.isDark ? 'rgba(242,139,130,0.5)' : '#F1B8B4' },
    cancelText: { fontSize: 15, fontWeight: '700' as const, color: t.isDark ? '#F28B82' : '#B3261E' },
    loading: { padding: 16, gap: 12 },
  };
};

export function ClientRequestDetailScreen() {
  const navigation = useNavigation<NavigationProp<ClientStackParamList>>();
  const { params } = useRoute<RouteProp<ClientStackParamList, 'ClientRequestDetail'>>();
  const { styles, theme } = useCrmStyles(factory);
  const toast = useToast();

  const [request, setRequest] = useState<ServiceRequest | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [askCancel, setAskCancel] = useState(false);
  const [cancelling, setCancelling] = useState(false);

  // There is no single-request endpoint: the client's list holds every request with its details.
  const load = useCallback(async () => {
    try {
      const body = await listServiceRequests();
      const found = body.requests.find((r) => r.id === params.requestId) || null;
      setRequest(found);
      setError(found ? null : 'This request could not be found.');
    } catch (err) {
      setError((err as Error).message || 'Could not load this request');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [params.requestId]);

  useEffect(() => {
    load();
  }, [load]);

  const doCancel = async () => {
    if (!request) return;
    setCancelling(true);
    try {
      await cancelServiceRequest(request.id);
      toast.show('Request cancelled');
      setAskCancel(false);
      await load();
    } catch (err) {
      setAskCancel(false);
      setError((err as Error).message || 'Could not cancel the request');
    } finally {
      setCancelling(false);
    }
  };

  const dark = theme.isDark;
  const TONE: Record<RequestTone, string> = {
    amber: dark ? '#FDD663' : '#B06000',
    green: dark ? '#81C995' : '#1E8E3E',
    red: dark ? '#F28B82' : '#D93025',
    slate: dark ? '#A3A7AE' : '#5E6470',
  };
  const STEP: Record<StepState, { bg: string; fg: string; rail: string }> = {
    done: { bg: TONE.green, fg: '#FFFFFF', rail: TONE.green },
    now: { bg: dark ? '#A8C7FA' : '#0B57D0', fg: dark ? '#0B1B3A' : '#FFFFFF', rail: dark ? 'rgba(255,255,255,0.12)' : '#E3E8F0' },
    todo: { bg: dark ? 'rgba(255,255,255,0.08)' : '#EEF1F6', fg: dark ? '#A3A7AE' : '#8A93A2', rail: dark ? 'rgba(255,255,255,0.12)' : '#E3E8F0' },
    bad: { bg: TONE.red, fg: '#FFFFFF', rail: TONE.red },
    off: { bg: dark ? 'rgba(255,255,255,0.14)' : '#9AA1AD', fg: '#FFFFFF', rail: '#9AA1AD' },
  };

  if (!request) {
    return (
      <ClientPage title="Request" back>
        <View style={styles.loading}>
          {loading ? (
            <>
              <CrmSkeleton height={140} radius={22} />
              <CrmSkeleton height={200} radius={22} />
            </>
          ) : (
            <CrmErrorBanner message={error || 'Could not load this request'} onRetry={load} />
          )}
        </View>
      </ClientPage>
    );
  }

  const r = request;
  const st = requestStatus(r.status);
  const steps = stepsFor(r);
  const TypeIcon: IconC = r.service_type === 'DEEP' ? SparkleIcon : r.service_type === 'BOTH' ? BriefcaseIcon : ShieldIcon;
  const statusNote =
    r.status === 'NEW'
      ? 'Our team will confirm and schedule it shortly.'
      : r.status === 'ASSIGNED'
        ? 'A visit has been booked. You can follow it in Jobs.'
        : r.status === 'REJECTED'
          ? 'Our team could not take this request. See the note below.'
          : 'You cancelled this request.';

  const details: { Icon: IconC; label: string; value: string }[] = [
    { Icon: PinIcon, label: 'Outlet', value: r.site_name || '—' },
    { Icon: CheckCircleIcon, label: 'Services', value: r.sub_services.length ? r.sub_services.join('\n') : serviceLabel(r.service_type) },
    { Icon: CalendarIcon, label: 'Preferred date', value: r.preferred_date ? formatDate(r.preferred_date, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) : 'Any date' },
    { Icon: ClockIcon, label: 'Preferred time', value: SLOT_LABEL[r.preferred_slot || 'ANY'] || 'Any time' },
    ...(r.requested_by_name ? [{ Icon: PersonIcon, label: 'Requested by', value: r.requested_by_name }] : []),
    ...(r.notes ? [{ Icon: InboxIcon, label: 'Your notes', value: r.notes }] : []),
  ];

  return (
    <ClientPage title="Request" back>
      <ScrollView
        contentContainerStyle={styles.body}
        refreshControl={brandRefreshControl(refreshing, () => {
          setRefreshing(true);
          load();
        })}
      >
        {!!error && <CrmErrorBanner message={error} onRetry={load} />}

        {/* Header */}
        <View style={styles.card}>
          <View style={styles.head}>
            <View style={styles.tile}>
              <GradientBubble id={`rd-${r.id}`} colors={REQ_GRADIENT[r.service_type] || REQ_GRADIENT.PEST} size={50} radius={16} />
              <TypeIcon size={24} color="#FFFFFF" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.title}>{serviceLabel(r.service_type)}</Text>
              <Text style={styles.ref}>
                {requestRef(r.id)} · sent {formatDate(r.created_at, { day: 'numeric', month: 'short' })}
              </Text>
            </View>
          </View>
          <View style={styles.status}>
            <View style={[styles.statusDot, { backgroundColor: TONE[st.tone] }]} />
            <Text style={[styles.statusText, { color: TONE[st.tone] }]}>{st.label}</Text>
          </View>
          <Text style={styles.statusSub}>{statusNote}</Text>
        </View>

        {/* Progress */}
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Progress</Text>
          <View style={{ marginTop: 6 }}>
            {steps.map((s, i) => {
              const look = STEP[s.state];
              const last = i === steps.length - 1;
              return (
                <View key={s.key} style={styles.step}>
                  <View style={styles.stepRail}>
                    <View style={[styles.stepDot, { backgroundColor: look.bg }]}>
                      <s.Icon size={15} color={look.fg} />
                    </View>
                    {!last && <View style={[styles.stepLine, { backgroundColor: STEP[steps[i + 1].state === 'todo' ? 'todo' : s.state].rail }]} />}
                  </View>
                  <View style={[styles.stepBody, last && { paddingBottom: 2 }]}>
                    <Text style={[styles.stepLabel, s.state === 'todo' && styles.stepLabelTodo]}>{s.label}</Text>
                    {!!s.text && <Text style={styles.stepText}>{s.text}</Text>}
                  </View>
                </View>
              );
            })}
          </View>
        </View>

        {/* BestServe's note */}
        {!!r.staff_note && (
          <View style={styles.note}>
            <Text style={styles.noteLabel}>NOTE FROM BESTSERVE</Text>
            <Text style={styles.noteText}>{r.staff_note}</Text>
          </View>
        )}

        {/* Details */}
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Details</Text>
          {details.map((d, i) => (
            <View key={d.label}>
              {i > 0 && <View style={styles.rowRule} />}
              <View style={styles.row}>
                <View style={{ paddingTop: 2 }}>
                  <d.Icon size={18} color={theme.textMuted} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.rowLabel}>{d.label}</Text>
                  <Text style={styles.rowValue}>{d.value}</Text>
                </View>
              </View>
            </View>
          ))}
        </View>

        {/* The job(s) it became */}
        {r.jobs.length > 0 && (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>{r.jobs.length === 1 ? 'Job' : 'Jobs'}</Text>
            {r.jobs.map((j, i) => (
              <View key={j.id}>
                {i > 0 && <View style={styles.rowRule} />}
                <Pressable onPress={() => navigation.navigate('ClientJobDetail', { jobId: j.id })} style={({ pressed }) => [styles.job, pressed && styles.pressed]} accessibilityRole="button">
                  <View style={styles.jobIcon}>
                    <BriefcaseIcon size={18} color={dark ? '#A8C7FA' : '#0B57D0'} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.jobTitle} numberOfLines={1}>
                      {j.sub_service || serviceLabel(r.service_type)}
                    </Text>
                    {!!j.sub_service && (
                      <Text style={styles.jobSub} numberOfLines={1}>
                        {serviceLabel(r.service_type)}
                      </Text>
                    )}
                  </View>
                  <ChevronRightIcon size={16} color={theme.textMuted} />
                </Pressable>
              </View>
            ))}
          </View>
        )}

        {r.status === 'NEW' && (
          <Pressable onPress={() => setAskCancel(true)} style={({ pressed }) => [styles.cancel, pressed && styles.pressed]} accessibilityRole="button">
            <Text style={styles.cancelText}>Cancel request</Text>
          </Pressable>
        )}
      </ScrollView>

      <Popup
        visible={askCancel}
        onClose={() => setAskCancel(false)}
        dismissible={!cancelling}
        icon={<AlertTriangleIcon size={20} color="#FFFFFF" />}
        tone="danger"
        title="Cancel this request?"
        subtitle="It is not scheduled yet."
      >
        <PopupButtons cancelLabel="Keep it" onCancel={() => setAskCancel(false)} confirmLabel="Cancel request" tone="danger" onConfirm={doCancel} loading={cancelling} />
      </Popup>
    </ClientPage>
  );
}
