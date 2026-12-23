import React, { useCallback, useEffect, useState } from 'react';
import { Linking, Pressable, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import Svg, { Circle, Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { brandRefreshControl, RefreshBanner } from '../../components/BrandRefresh';
import { useNavigation, useRoute, type NavigationProp, type RouteProp } from '@react-navigation/native';
import { CameraIcon, CheckCircleIcon, ClockIcon, PlusIcon, SparkleIcon } from '../../components/icons';
import { initials } from '../../tasks/format';
import { avatarColor } from '../../tasks/theme';
import { useCrmStyles, type CrmTheme } from '../../crm/theme';
import { CrmErrorBanner } from '../../crm/ui/CrmScreen';
import { Bone, SkeletonGroup } from '../../components/Shimmer';
import { radii, shadows, spacing, typography } from '../../theme';
import { getJob, jobAttachmentPath, type ClientJobDetail, type JobTimelineEntry } from '../api';
import { SUPPORT_CONTACT, formatDate, formatDateTime, relativeDay, serviceLabel, statusInfo } from '../format';
import type { ClientStackParamList } from '../navigation';
import { ClientPage, PhotoViewer, PortalImage, TONES, type ToneKey } from '../ui/page';
import { BRAND_NAVY, BRAND_RED } from '../ui/ClientIcons';
import { ComplaintArt, PhotosArt, SupportArt } from '../ui/IllustratedIcons';
import { ActionSheet } from '../../tasks/ui/sheets';
import { CalendarTile } from '../ui/JobCard';
import { FlagGlyph, PinMark, SupervisorBadge, TechnicianBadge } from '../ui/JobArt';

type IconType = React.ComponentType<{ size?: number; color?: string }>;

/** Raw history entry -> short client-friendly text (same as the web). */
function describe(e: JobTimelineEntry): { text: string; Icon: IconType; tone: ToneKey } {
  if (e.action === 'CREATED') return { text: 'Job created', Icon: PlusIcon, tone: 'blue' };
  if (e.action === 'BEFORE_PHOTOS') return { text: 'Before-work photos added', Icon: CameraIcon, tone: 'violet' };
  if (e.action === 'AFTER_PHOTOS') return { text: 'After-work photos added', Icon: CameraIcon, tone: 'violet' };
  if (e.action === 'STATUS_CHANGED') {
    const m = /from\s+(\w+)\s+to\s+(\w+)/i.exec(e.message || '');
    if (m) {
      const to = statusInfo(m[2]);
      return { text: `Status changed to ${to.label}`, Icon: to.tone === 'success' ? CheckCircleIcon : ClockIcon, tone: to.tone === 'success' ? 'green' : 'blue' };
    }
  }
  return { text: e.message || 'Update', Icon: SparkleIcon, tone: 'teal' };
}

const factory = (t: CrmTheme) => ({
  flex1: { flex: 1 },
  pressed: { opacity: 0.7 },
  content: { paddingBottom: spacing.xxxl },
  // Navy hero card
  hero: { marginHorizontal: spacing.lg, marginTop: spacing.sm, borderRadius: 26, overflow: 'hidden' as const, padding: spacing.lg, backgroundColor: BRAND_NAVY, ...shadows.raised },
  heroBg: { position: 'absolute' as const, top: 0, left: 0 },
  heroTitle: { fontSize: 21, lineHeight: 27, fontWeight: '800' as const, color: '#FFFFFF', marginTop: 4 },
  heroOutlet: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 8, marginTop: 10 },
  heroOutletText: { ...typography.caption, fontSize: 13, color: 'rgba(255,255,255,0.8)', flexShrink: 1 },
  flag: { width: 42, height: 42, borderRadius: 21, alignItems: 'center' as const, justifyContent: 'center' as const, backgroundColor: t.isDark ? 'rgba(198,40,53,0.18)' : '#FDECEE' },
  cardRule: { height: 1, backgroundColor: t.isDark ? t.border : '#F0F1F4', marginVertical: spacing.md },
  teamGrid: { gap: 12 },
  heroPin: { width: 26, height: 26, borderRadius: 13, backgroundColor: '#FFFFFF', alignItems: 'center' as const, justifyContent: 'center' as const },
  member: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing.md },
  memberAvatar: { width: 46, height: 46, borderRadius: 23, alignItems: 'center' as const, justifyContent: 'center' as const },
  memberInitials: { color: '#FFFFFF', fontWeight: '700' as const, fontSize: 16 },
  memberBadge: { position: 'absolute' as const, right: -3, bottom: -3, borderRadius: 11, borderWidth: 2, borderColor: t.surface },
  memberName: { ...typography.bodyMedium, fontSize: 15.5, color: t.textPrimary },
  memberRole: { ...typography.caption, fontSize: 12.5, color: t.textMuted, marginTop: 1 },
  heroPill: { flexDirection: 'row' as const, alignItems: 'center' as const, alignSelf: 'flex-start' as const, gap: 6, marginTop: spacing.md, paddingHorizontal: 11, paddingVertical: 5, borderRadius: radii.pill, backgroundColor: 'rgba(255,255,255,0.14)' },
  heroDot: { width: 7, height: 7, borderRadius: 4 },
  heroPillText: { fontSize: 12.5, fontWeight: '700' as const, color: '#FFFFFF' },
  // Cards
  card: { marginHorizontal: spacing.lg, marginTop: spacing.md, borderRadius: 22, borderWidth: 1, borderColor: t.isDark ? t.border : '#ECEEF3', backgroundColor: t.surface, padding: spacing.md, ...(t.isDark ? {} : shadows.card) },
  cardLabel: { ...typography.overline, fontSize: 10.5, letterSpacing: 0.8, color: t.textMuted, marginBottom: 10 },
  nextRow: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing.md },
  nextTitle: { ...typography.bodyMedium, fontSize: 16, color: t.textPrimary },
  nextBadge: { alignSelf: 'flex-start' as const, borderRadius: radii.pill, paddingHorizontal: 10, paddingVertical: 3, marginTop: 6 },
  nextBadgeText: { fontSize: 12, fontWeight: '700' as const },
  facts: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: 10, marginHorizontal: spacing.lg, marginTop: spacing.md },
  sectionCard: { marginHorizontal: spacing.lg, marginTop: spacing.md, borderRadius: 22, borderWidth: 1, borderColor: t.isDark ? t.border : '#ECEEF3', backgroundColor: t.surface, padding: spacing.md, ...(t.isDark ? {} : shadows.card) },
  emptyRow: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing.md },
  sectionHead: { flexDirection: 'row' as const, alignItems: 'baseline' as const, marginBottom: spacing.sm },
  sectionTitle: { ...typography.subtitle, fontSize: 17, color: t.textPrimary, flex: 1 },
  sectionCount: { ...typography.caption, color: t.textMuted },
  photos: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: spacing.xs },
  photoWrap: { alignItems: 'center' as const },
  photoTag: { position: 'absolute' as const, left: 6, bottom: 6, paddingHorizontal: 7, paddingVertical: 2, borderRadius: radii.pill, backgroundColor: 'rgba(0,0,0,0.55)' },
  photoTagText: { fontSize: 10.5, fontWeight: '700' as const, color: '#FFFFFF' },
  row: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing.md, paddingVertical: spacing.sm },
  rowIcon: { width: 40, height: 40, borderRadius: 20, alignItems: 'center' as const, justifyContent: 'center' as const },
  rowTitle: { ...typography.bodyMedium, color: t.textPrimary },
  rowSub: { ...typography.caption, color: t.textMuted, marginTop: 1 },
  emptyText: { ...typography.body, color: t.textMuted, paddingVertical: spacing.sm },
  loading: { paddingTop: spacing.sm, gap: spacing.md },
  errorWrap: { padding: spacing.lg },
});

export function ClientJobDetailScreen() {
  const navigation = useNavigation<NavigationProp<ClientStackParamList>>();
  const { params } = useRoute<RouteProp<ClientStackParamList, 'ClientJobDetail'>>();
  const { styles } = useCrmStyles(factory);
  const { width } = useWindowDimensions();
  const [data, setData] = useState<ClientJobDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [viewer, setViewer] = useState<{ path: string; caption: string } | null>(null);
  const [heroSize, setHeroSize] = useState<{ w: number; h: number } | null>(null);
  const [helpSheet, setHelpSheet] = useState(false);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    getJob(params.jobId)
      .then((body) => {
        if (!alive) return;
        setData(body);
        setError(null);
      })
      .catch((err: Error) => alive && setError(err.message || 'Could not load this job'))
      .finally(() => {
        if (!alive) return;
        setLoading(false);
        setRefreshing(false);
      });
    return () => {
      alive = false;
    };
  }, [params.jobId, reloadKey]);

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    setReloadKey((n) => n + 1);
  }, []);

  if (!data) {
    return (
      <ClientPage title="Job details" back>
        {loading ? (
          <SkeletonGroup style={styles.loading}>
            <View style={{ marginHorizontal: spacing.lg }}>
              <Bone height={180} radius={26} />
            </View>
            <View style={{ marginHorizontal: spacing.lg }}>
              <Bone height={96} radius={22} />
            </View>
            <View style={[styles.facts, { marginTop: 0 }]}>
              {[0, 1, 2, 3].map((i) => (
                <Bone key={i} height={68} radius={18} style={{ width: '48%', flexGrow: 1 }} />
              ))}
            </View>
            <View style={{ marginHorizontal: spacing.lg }}>
              <Bone height={120} radius={22} />
            </View>
          </SkeletonGroup>
        ) : (
          <View style={styles.errorWrap}>
            <CrmErrorBanner message={error || 'Could not load this job'} onRetry={() => setReloadKey((n) => n + 1)} />
          </View>
        )}
      </ClientPage>
    );
  }

  const { job, visits, timeline } = data;
  const st = statusInfo(job.status);
  const today = new Date(new Date().toDateString());
  const nextVisit = visits.find((v) => v.status === 'SCHEDULED' && new Date(v.scheduled_date) >= today);
  const photos = timeline.flatMap((e) => e.attachments.map((a) => ({ ...a, action: e.action })));
  const photoSize = Math.floor((width - spacing.lg * 2 - spacing.xs * 2) / 3);
  const title = job.sub_service || serviceLabel(job.service_type);
  // A job is one visit: show that visit (the upcoming one, else the latest).
  const visit = nextVisit || visits[visits.length - 1] || null;
  const visitDone = visit?.status === 'COMPLETED';
  const visitDate = visit ? (visitDone ? visit.completed_at || visit.scheduled_date : visit.scheduled_date) : null;
  const visitWhen = visit ? (visitDone ? 'Completed' : relativeDay(visit.scheduled_date)) : '';
  const visitTone = visitDone ? TONES.green : visitWhen === 'Today' ? TONES.green : TONES.blue;
  // Service team: the supervisor (when the server sends one) and the technicians.
  const techNames = Array.from(new Set(visits.flatMap((v) => v.technicians)));
  const team: { key: string; name: string; role: 'Supervisor' | 'Technician' }[] = [
    ...(data.team?.supervisor ? [{ key: 'sup', name: data.team.supervisor.name, role: 'Supervisor' as const }] : []),
    ...techNames.map((n, i) => ({ key: `t${i}`, name: n, role: 'Technician' as const })),
  ];
  const heroDot = st.tone === 'success' ? '#4ADE80' : st.tone === 'danger' ? '#F87171' : st.tone === 'warning' ? '#FBBF24' : '#93C5FD';

  return (
    <ClientPage
      title="Job details"
      back
      right={
        <Pressable onPress={() => setHelpSheet(true)} style={({ pressed }) => [styles.flag, pressed && styles.pressed]} accessibilityRole="button" accessibilityLabel="Report an issue or call support">
          <FlagGlyph size={20} />
        </Pressable>
      }
    >
      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        refreshControl={brandRefreshControl(refreshing, onRefresh)}
      >
        <RefreshBanner refreshing={refreshing} />

        {/* Hero: treatment, outlet, status */}
        <View style={styles.hero} onLayout={(e) => setHeroSize({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}>
          {!!heroSize && (
            <Svg style={styles.heroBg} width={heroSize.w} height={heroSize.h} pointerEvents="none">
              <Defs>
                <LinearGradient id="jobHero" x1="0" y1="0" x2="1" y2="1">
                  <Stop offset="0" stopColor="#2A3A78" stopOpacity="1" />
                  <Stop offset="1" stopColor={BRAND_NAVY} stopOpacity="1" />
                </LinearGradient>
              </Defs>
              <Rect x="0" y="0" width={heroSize.w} height={heroSize.h} fill="url(#jobHero)" />
              <Circle cx={heroSize.w - 20} cy={10} r={90} fill="#FFFFFF" opacity={0.06} />
              <Circle cx={18} cy={heroSize.h} r={48} fill={BRAND_RED} opacity={0.2} />
            </Svg>
          )}
          <Text style={styles.heroTitle} numberOfLines={3}>
            {title}
          </Text>
          {!!job.site_name && (
            <View style={styles.heroOutlet}>
              <View style={styles.heroPin}>
                <PinMark size={17} />
              </View>
              <Text style={styles.heroOutletText} numberOfLines={1}>
                {job.site_name}
              </Text>
            </View>
          )}
          <View style={styles.heroPill}>
            <View style={[styles.heroDot, { backgroundColor: heroDot }]} />
            <Text style={styles.heroPillText}>{st.label}</Text>
          </View>
        </View>

        {/* Visit + service team, one card */}
        {(visit || team.length > 0) && (
          <View style={styles.card}>
            {visit && (
              <>
                <Text style={styles.cardLabel}>VISIT</Text>
                <View style={styles.nextRow}>
                  <CalendarTile date={visitDate} color={visitTone.fg} size={58} />
                  <View style={styles.flex1}>
                    <Text style={styles.nextTitle}>{formatDate(visitDate, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</Text>
                    <View style={[styles.nextBadge, { backgroundColor: visitTone.bg }]}>
                      <Text style={[styles.nextBadgeText, { color: visitTone.fg }]}>{visitWhen}</Text>
                    </View>
                  </View>
                </View>
              </>
            )}
            {team.length > 0 && (
              <>
                {visit && <View style={styles.cardRule} />}
                <Text style={styles.cardLabel}>SERVICE TEAM</Text>
                <View style={styles.teamGrid}>
                  {team.map((m) => (
                    <View key={m.key} style={styles.member}>
                      <View>
                        <View style={[styles.memberAvatar, { backgroundColor: avatarColor(m.name) }]}>
                          <Text style={styles.memberInitials}>{initials(m.name)}</Text>
                        </View>
                        <View style={styles.memberBadge}>{m.role === 'Supervisor' ? <SupervisorBadge size={18} /> : <TechnicianBadge size={18} />}</View>
                      </View>
                      <View style={styles.flex1}>
                        <Text style={styles.memberName} numberOfLines={1}>
                          {m.name}
                        </Text>
                        <Text style={styles.memberRole}>{m.role}</Text>
                      </View>
                    </View>
                  ))}
                </View>
              </>
            )}
          </View>
        )}

        {/* Photos */}
        <View style={styles.sectionCard}>
          <View style={styles.sectionHead}>
            <Text style={styles.sectionTitle}>Service photos</Text>
            <Text style={styles.sectionCount}>{photos.length}</Text>
          </View>
          {photos.length === 0 ? (
            <View style={styles.emptyRow}>
              <PhotosArt size={44} />
              <Text style={[styles.emptyText, styles.flex1]}>Before and after photos appear here after each visit.</Text>
            </View>
          ) : (
            <View style={styles.photos}>
              {photos.map((p) => {
                const tag = p.action === 'BEFORE_PHOTOS' ? 'Before' : p.action === 'AFTER_PHOTOS' ? 'After' : 'Photo';
                const isImage = String(p.file_type || '').startsWith('image/') || p.type === 'IMAGE';
                return (
                  <View key={String(p.id)} style={styles.photoWrap}>
                    <PortalImage
                      path={jobAttachmentPath(p.id)}
                      size={photoSize}
                      isImage={isImage}
                      onPress={isImage ? () => setViewer({ path: jobAttachmentPath(p.id), caption: `${tag} · ${serviceLabel(job.service_type)}` }) : undefined}
                    />
                    <View style={styles.photoTag} pointerEvents="none">
                      <Text style={styles.photoTagText}>{tag}</Text>
                    </View>
                  </View>
                );
              })}
            </View>
          )}
        </View>

        {/* Updates */}
        <View style={styles.sectionCard}>
          <View style={styles.sectionHead}>
            <Text style={styles.sectionTitle}>Updates</Text>
            <Text style={styles.sectionCount}>Newest first</Text>
          </View>
          {timeline.length === 0 ? (
            <Text style={styles.emptyText}>No updates yet.</Text>
          ) : (
            timeline.map((e) => {
              const d = describe(e);
              return (
                <View key={String(e.id)} style={styles.row}>
                  <View style={[styles.rowIcon, { backgroundColor: TONES[d.tone].bg }]}>
                    <d.Icon size={18} color={TONES[d.tone].fg} />
                  </View>
                  <View style={styles.flex1}>
                    <Text style={styles.rowTitle}>{d.text}</Text>
                    <Text style={styles.rowSub}>
                      {formatDateTime(e.created_at)}
                      {e.attachments.length > 0 ? ` · ${e.attachments.length} photo${e.attachments.length === 1 ? '' : 's'}` : ''}
                    </Text>
                  </View>
                </View>
              );
            })
          )}
        </View>
      </ScrollView>

      <PhotoViewer path={viewer?.path ?? null} caption={viewer?.caption} onClose={() => setViewer(null)} />
      <ActionSheet
        visible={helpSheet}
        onClose={() => setHelpSheet(false)}
        title="Need help with this job?"
        actions={[
          {
            key: 'report',
            label: 'Report an issue',
            sub: 'Something not right? Tell us and we will fix it',
            icon: <ComplaintArt size={30} />,
            iconBg: 'transparent',
            onPress: () => {
              setHelpSheet(false);
              navigation.navigate('ClientNewComplaint', { siteId: job.site_id || undefined, jobId: job.id, jobLabel: [serviceLabel(job.service_type), job.sub_service].filter(Boolean).join(' · ') });
            },
          },
          {
            key: 'support',
            label: 'Call support',
            sub: `Talk to BestServe · ${SUPPORT_CONTACT.phoneDisplay}`,
            icon: <SupportArt size={30} />,
            iconBg: 'transparent',
            onPress: () => {
              setHelpSheet(false);
              Linking.openURL(`tel:${SUPPORT_CONTACT.phone}`);
            },
          },
        ]}
      />
    </ClientPage>
  );
}
