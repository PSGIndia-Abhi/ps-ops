import React, { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { CalendarIcon, CheckCircleIcon, ClockIcon, CloseIcon, PhoneIcon } from '../components/icons';
import { useCrmStyles, type CrmTheme } from '../crm/theme';
import { fmtDateShort, fmtTime, fmtTimestamp, todayStr } from '../tasks/format';
import { radii, spacing, typography } from '../theme';
import * as api from './api';
import type { LeadStackParamList } from './navigation';
import { GradientFill } from './ui';

const SHOWN = 4;

/** "Next call 2026-10-16 10:00" (as the server records it) -> "Next call Oct 16, 2026, 10:00 AM". */
const readable = (note: string) =>
  note.replace(/(\d{4}-\d{2}-\d{2})(?: (\d{2}:\d{2})(?::\d{2})?)?/, (_m, d: string, t?: string) => `${fmtDateShort(d)}${t ? `, ${fmtTime(t)}` : ''}`);

const factory = (t: CrmTheme) => ({
  card: {
    backgroundColor: t.surface,
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: t.border,
    padding: spacing.lg,
    marginBottom: spacing.md,
    ...t.cardShadow,
  },
  head: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing.md, marginBottom: spacing.md },
  headIcon: { width: 40, height: 40, borderRadius: 13, overflow: 'hidden' as const, alignItems: 'center' as const, justifyContent: 'center' as const },
  headText: { flex: 1 },
  title: { ...typography.bodyMedium, fontWeight: '700' as const, color: t.textPrimary },
  sub: { ...typography.caption, color: t.textMuted, marginTop: 1 },

  // The next call
  next: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: spacing.md,
    padding: spacing.md,
    borderRadius: radii.lg,
    borderWidth: 1,
  },
  nextIcon: { width: 42, height: 42, borderRadius: 12, alignItems: 'center' as const, justifyContent: 'center' as const, backgroundColor: t.surface },
  nextBody: { flex: 1, gap: 2 },
  nextLabel: { ...typography.caption, color: t.textMuted },
  nextWhen: { ...typography.bodyMedium, fontWeight: '700' as const, color: t.textPrimary },
  nextUnset: { color: t.textSecondary, fontWeight: '600' as const },
  nextLate: { color: t.danger },

  logBtn: {
    marginTop: spacing.md,
    minHeight: 50,
    borderRadius: radii.pill,
    backgroundColor: t.primary,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    gap: spacing.sm,
    ...t.raisedShadow,
  },
  logText: { ...typography.button, color: t.textOnPrimary },

  // Convert / Mark as lost: two equal tiles
  closeRow: { flexDirection: 'row' as const, gap: spacing.sm, marginTop: spacing.sm },
  tile: {
    flex: 1,
    minHeight: 54,
    borderRadius: radii.lg,
    borderWidth: 1,
    paddingHorizontal: spacing.md,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: spacing.sm,
  },
  tileIcon: { width: 30, height: 30, borderRadius: 10, alignItems: 'center' as const, justifyContent: 'center' as const },
  tileText: { ...typography.captionMedium, fontSize: 14, fontWeight: '700' as const, flexShrink: 1 },

  closed: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing.sm, padding: spacing.md, borderRadius: radii.lg },
  closedText: { ...typography.body, flex: 1 },
  pressed: { opacity: 0.85, transform: [{ scale: 0.98 }] },

  // Calls so far
  histHead: { flexDirection: 'row' as const, alignItems: 'center' as const, justifyContent: 'space-between' as const, marginTop: spacing.lg, marginBottom: spacing.xs },
  histTitle: { ...typography.overline, color: t.textMuted },
  histCount: { ...typography.captionMedium, color: t.textMuted },
  row: { flexDirection: 'row' as const, gap: spacing.sm, paddingVertical: 10, borderTopWidth: 1, borderTopColor: t.border },
  dot: { width: 30, height: 30, borderRadius: 10, alignItems: 'center' as const, justifyContent: 'center' as const, marginTop: 1 },
  rowBody: { flex: 1 },
  rowNote: { ...typography.body, color: t.textPrimary },
  rowMeta: { ...typography.caption, color: t.textMuted, marginTop: 2 },
  more: { ...typography.captionMedium, color: t.primary, paddingTop: spacing.sm },
  empty: {
    marginTop: spacing.md,
    paddingVertical: spacing.md,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderStyle: 'dashed' as const,
    borderColor: t.border,
    alignItems: 'center' as const,
    gap: 4,
  },
  emptyText: { ...typography.caption, color: t.textMuted },
  failed: { ...typography.caption, color: t.danger, marginTop: spacing.sm },
});


/**
 * Residential leads are followed up by phone only, until they are converted: the next call (it
 * rings on the phone like any follow-up), a "Log call" button, and the calls so far. Shown on the
 * residential lead's details in the Lead Management app.
 */
export function ResidentialCallsCard({ leadId, name, leadStatus, amount = 0 }: { leadId: string; name: string; leadStatus: string; amount?: number }) {
  const navigation = useNavigation<NativeStackNavigationProp<LeadStackParamList>>();
  const { styles, theme } = useCrmStyles(factory);
  const [data, setData] = useState<api.ResidentialCalls | null>(null);
  const [failed, setFailed] = useState(false);
  const [all, setAll] = useState(false);

  useFocusEffect(
    useCallback(() => {
      let alive = true;
      api
        .residentialCalls(leadId)
        .then((d) => {
          if (!alive) return;
          setData(d);
          setFailed(false);
        })
        .catch(() => alive && setFailed(true));
      return () => {
        alive = false;
      };
    }, [leadId]),
  );

  const status = data?.leadStatus ?? leadStatus;
  const closed = status === 'converted' || status === 'lost';
  const next = data?.open[0];
  const late = !!next && next.dueDate < todayStr();
  const history = data?.history ?? [];
  const shown = all ? history : history.slice(0, SHOWN);

  const green = { fg: theme.successText, bg: theme.successBg, solid: theme.success };
  const red = { fg: theme.dangerText, bg: theme.dangerBg, solid: theme.danger };

  return (
    <View style={styles.card}>
      <View style={styles.head}>
        <View style={styles.headIcon}>
          <GradientFill from="#60A5FA" to="#2563EB" />
          <PhoneIcon size={19} color="#FFFFFF" />
        </View>
        <View style={styles.headText}>
          <Text style={styles.title}>Call follow-up</Text>
          <Text style={styles.sub}>By phone, until the customer converts</Text>
        </View>
      </View>

      {!data && !failed ? (
        <ActivityIndicator color={theme.primary} />
      ) : closed ? (
        <View style={[styles.closed, { backgroundColor: status === 'converted' ? green.bg : red.bg }]}>
          {status === 'converted' ? <CheckCircleIcon size={20} color={green.solid} /> : <CloseIcon size={20} color={red.solid} />}
          <Text style={[styles.closedText, { color: status === 'converted' ? green.fg : red.fg }]}>
            {status === 'converted' ? 'Converted to a customer - no more follow-up calls.' : 'Closed - the customer is not interested.'}
          </Text>
        </View>
      ) : (
        <>
          <View
            style={[
              styles.next,
              late
                ? { backgroundColor: theme.dangerBg, borderColor: theme.dangerBg }
                : next
                  ? { backgroundColor: theme.warningBg, borderColor: theme.warningBg }
                  : { backgroundColor: theme.surfaceAlt, borderColor: theme.border },
            ]}
          >
            <View style={styles.nextIcon}>
              <CalendarIcon size={20} color={late ? theme.danger : next ? theme.warning : theme.textMuted} />
            </View>
            <View style={styles.nextBody}>
              <Text style={styles.nextLabel}>{late ? 'Next call · overdue' : 'Next call'}</Text>
              <Text style={[styles.nextWhen, !next && styles.nextUnset, late && styles.nextLate]}>
                {next ? `${fmtDateShort(next.dueDate)}${next.dueTime ? `, ${fmtTime(next.dueTime)}` : ''}` : 'Not set yet'}
              </Text>
            </View>
          </View>
          <Pressable
            onPress={() => navigation.navigate('LeadResidentialCall', { leadId, name })}
            accessibilityRole="button"
            style={({ pressed }) => [styles.logBtn, pressed && styles.pressed]}
            testID="residential-log-call"
          >
            <PhoneIcon size={18} color={theme.textOnPrimary} />
            <Text style={styles.logText}>{next ? 'Log call & set next' : 'Log call'}</Text>
          </Pressable>
          {/* The lead's status is set here (not in the form): converted, or lost. */}
          <View style={styles.closeRow}>
            <Pressable
              onPress={() => navigation.navigate('LeadResidentialConvert', { leadId, name, amount })}
              accessibilityRole="button"
              style={({ pressed }) => [styles.tile, { backgroundColor: theme.surface, borderColor: theme.border }, pressed && styles.pressed]}
              testID="residential-convert"
            >
              <View style={[styles.tileIcon, { backgroundColor: green.bg }]}>
                <CheckCircleIcon size={17} color={green.solid} />
              </View>
              <Text style={[styles.tileText, { color: theme.textPrimary }]}>Convert</Text>
            </Pressable>
            <Pressable
              onPress={() => navigation.navigate('LeadResidentialCall', { leadId, name, outcome: 'NOT_INTERESTED' })}
              accessibilityRole="button"
              style={({ pressed }) => [styles.tile, { backgroundColor: theme.surface, borderColor: theme.border }, pressed && styles.pressed]}
              testID="residential-lost"
            >
              <View style={[styles.tileIcon, { backgroundColor: red.bg }]}>
                <CloseIcon size={16} color={red.solid} />
              </View>
              <Text style={[styles.tileText, { color: theme.textPrimary }]}>Mark as lost</Text>
            </Pressable>
          </View>
        </>
      )}
      {failed && !data && <Text style={styles.failed}>Could not load the calls. Pull down to try again.</Text>}

      {history.length > 0 && (
        <>
          <View style={styles.histHead}>
            <Text style={styles.histTitle}>CALLS SO FAR</Text>
            <Text style={styles.histCount}>{history.length}</Text>
          </View>
          {shown.map((h) => {
            const call = h.action === 'CALL_LOGGED';
            return (
              <View key={h.id} style={styles.row}>
                <View style={[styles.dot, { backgroundColor: call ? theme.accentBg : theme.warningBg }]}>
                  {call ? <PhoneIcon size={14} color={theme.accent} /> : <ClockIcon size={14} color={theme.warning} />}
                </View>
                <View style={styles.rowBody}>
                  <Text style={styles.rowNote}>{h.note ? readable(h.note) : call ? 'Call logged' : 'Next call set'}</Text>
                  <Text style={styles.rowMeta}>
                    {fmtTimestamp(h.at)}
                    {h.by ? ` · ${h.by}` : ''}
                  </Text>
                </View>
              </View>
            );
          })}
          {history.length > SHOWN && (
            <Pressable onPress={() => setAll((v) => !v)} accessibilityRole="button" hitSlop={8}>
              <Text style={styles.more}>{all ? 'Show less' : `Show all ${history.length}`}</Text>
            </Pressable>
          )}
        </>
      )}
      {!!data && history.length === 0 && !closed && (
        <View style={styles.empty}>
          <PhoneIcon size={18} color={theme.textMuted} />
          <Text style={styles.emptyText}>No calls logged yet</Text>
        </View>
      )}
    </View>
  );
}
