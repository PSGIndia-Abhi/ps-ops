import React, { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ScreenContainer } from '../../components/ScreenContainer';
import { Banner } from '../../components/Banner';
import { Button } from '../../components/Button';
import { ApiError } from '../../api';
import { applyForLeave, listMyLeaves, MAX_BACKDATE_DAYS, MAX_LEAVE_DAYS, type Leave } from '../../api/leaves';
import { useUserRole } from '../../auth/role';
import type { AuthenticatedStackParamList } from '../../navigation/types';
import { todayStr } from '../../tasks/format';
import { DateSheet } from '../../tasks/ui/sheets';
import { colors, radii, spacing, typography } from '../../theme';
import { addDays, leaveDays, leaveRange, longDay, overlappingLeave, spanLabel } from './leaveFormat';
import { LeaveHeader } from './LeaveHeader';
import { leaveStyles } from './leaveParts';
import { VoiceRecorder, type Recording } from './VoiceRecorder';

type Props = NativeStackScreenProps<AuthenticatedStackParamList, 'ApplyLeave'>;

export function DayField({ label, value, onPress }: { label: string; value: string | null; onPress: () => void }) {
  return (
    <Pressable
      style={({ pressed }) => [applyStyles.field, !!value && applyStyles.fieldOn, pressed && leaveStyles.pressed]}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${label}, ${value ? longDay(value) : 'choose a date'}`}
    >
      <Text style={leaveStyles.muted}>{label}</Text>
      <Text style={[applyStyles.fieldText, !value && applyStyles.placeholder]} numberOfLines={1} adjustsFontSizeToFit>
        {value ? leaveRange(value, value) : 'Choose'}
      </Text>
    </Pressable>
  );
}

/** Technician or supervisor: from / to dates, and the reason written or spoken (or both). */
export function ApplyLeaveScreen({ navigation }: Props) {
  const insets = useSafeAreaInsets();
  const role = useUserRole();
  // Own leave, to warn about the same days before sending. The server checks it again.
  const [mine, setMine] = useState<Leave[]>([]);
  useEffect(() => {
    let alive = true;
    listMyLeaves()
      .then((list) => alive && setMine(list))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  const [from, setFrom] = useState<string | null>(null);
  const [to, setTo] = useState<string | null>(null);
  const [picking, setPicking] = useState<'from' | 'to' | null>(null);
  const [reason, setReason] = useState('');
  const [voice, setVoice] = useState<Recording | null>(null);
  const [recording, setRecording] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function pickFrom(day: string) {
    setFrom(day);
    // One day until a later last day is chosen; a last day that no longer fits starts again.
    if (!to || to < day || leaveDays(day, to) > MAX_LEAVE_DAYS) setTo(day);
  }

  async function send() {
    if (!from || !to) {
      setError('Choose the leave dates.');
      return;
    }
    if (!reason.trim() && !voice) {
      setError('Write the reason or record a voice message.');
      return;
    }
    setError(null);
    setSending(true);
    try {
      await applyForLeave({ from, to, reason: reason.trim(), voice });
      navigation.popTo('MyLeave', { sent: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not send your request. Please try again.');
    } finally {
      setSending(false);
    }
  }

  const taken = from && to ? overlappingLeave(mine, from, to) : undefined;
  const routes = navigation.getState().routes;
  const cameFromMyLeave = routes[routes.length - 2]?.name === 'MyLeave';
  const earliest = addDays(todayStr(), -MAX_BACKDATE_DAYS);
  return (
    <KeyboardAvoidingView style={leaveStyles.flex} behavior="padding">
      <LeaveHeader
        title="Apply for leave"
        note={role === 'supervisor' ? 'Goes to the Service Coordinator first' : 'Goes to your supervisor first'}
        right={
          !cameFromMyLeave && (
            <Pressable style={applyStyles.link} onPress={() => navigation.navigate('MyLeave')} accessibilityRole="button">
              <Text style={applyStyles.linkText}>My leave</Text>
            </Pressable>
          )
        }
      />
      <View style={leaveStyles.flex}>
        <ScreenContainer edges={[]} keyboardShouldPersistTaps="handled">
          <View style={applyStyles.card}>
            <Text style={applyStyles.label}>LEAVE DATES</Text>
            <View style={applyStyles.days}>
              <DayField label="From" value={from} onPress={() => setPicking('from')} />
              <DayField label="To" value={to} onPress={() => setPicking('to')} />
            </View>
            {!!from && !!to && <Text style={applyStyles.count}>{spanLabel(from, to)}</Text>}
          </View>
          <View style={applyStyles.card}>
            <Text style={applyStyles.label}>REASON</Text>
            <TextInput
              style={applyStyles.reason}
              value={reason}
              onChangeText={setReason}
              placeholder="Write the reason (optional when you record)"
              placeholderTextColor={colors.textMuted}
              accessibilityLabel="Reason"
              multiline
              maxLength={2000}
              editable={!sending}
            />
            <View style={applyStyles.or}>
              <View style={applyStyles.orLine} />
              <Text style={applyStyles.orText}>OR / AND</Text>
              <View style={applyStyles.orLine} />
            </View>
            <VoiceRecorder value={voice} onChange={setVoice} onRecordingChange={setRecording} onError={setError} disabled={sending} />
          </View>
          {taken ? (
            <Text style={applyStyles.taken}>
              You already have leave for {leaveRange(taken.from_date, taken.to_date)}. Dates that overlap it cannot be sent.
            </Text>
          ) : (
            <Text style={leaveStyles.muted}>
              Write the reason or record your voice. One of them is needed. At most {MAX_LEAVE_DAYS} days in one request.
            </Text>
          )}
        </ScreenContainer>
      </View>
      <View style={[leaveStyles.bar, { paddingBottom: spacing.md + insets.bottom }]}>
        {!!error && <Banner message={error} variant="error" />}
        <Button label={recording ? 'Stop the recording first' : 'Send request'} onPress={send} loading={sending} disabled={recording || !!taken} />
      </View>
      <DateSheet
        visible={picking === 'from'}
        onClose={() => setPicking(null)}
        value={from}
        onPick={pickFrom}
        minDate={earliest}
        title="First day of leave"
      />
      <DateSheet
        visible={picking === 'to'}
        onClose={() => setPicking(null)}
        value={to}
        // The sheet's "Today" link does not follow minDate: a last day before the first is not taken.
        onPick={(day) => (from && day < from ? setError('The last day cannot be before the first day.') : setTo(day))}
        minDate={from ?? earliest}
        maxDate={from ? addDays(from, MAX_LEAVE_DAYS - 1) : undefined}
        title="Last day of leave"
      />
    </KeyboardAvoidingView>
  );
}

/** Also used by the staff form (screens/staffLeave). */
export const applyStyles = StyleSheet.create({
  card: { ...leaveStyles.card, gap: spacing.sm },
  label: { ...typography.captionMedium, color: colors.textMuted },
  days: { flexDirection: 'row', gap: spacing.sm },
  field: {
    flex: 1,
    minHeight: 60,
    justifyContent: 'center',
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
  },
  fieldOn: { borderColor: colors.primary, backgroundColor: colors.primarySoftBg },
  fieldText: { ...typography.bodyMedium, color: colors.textPrimary },
  placeholder: { color: colors.textMuted },
  count: {
    ...typography.captionMedium,
    alignSelf: 'flex-start',
    overflow: 'hidden',
    borderRadius: radii.md,
    backgroundColor: colors.primarySoftBg,
    color: colors.primaryPressed,
    paddingHorizontal: spacing.sm,
    paddingVertical: 6,
  },
  reason: {
    ...typography.body,
    color: colors.textPrimary,
    minHeight: 96,
    textAlignVertical: 'top',
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    padding: spacing.sm,
  },
  or: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  orLine: { flex: 1, height: 1, backgroundColor: colors.border },
  orText: { ...typography.caption, color: colors.textMuted },
  taken: { ...typography.caption, overflow: 'hidden', borderRadius: radii.md, padding: spacing.sm, backgroundColor: colors.warningBg, color: colors.warningText },
  link: { minHeight: 44, justifyContent: 'center', paddingHorizontal: spacing.xs },
  linkText: { ...typography.captionMedium, color: colors.primary },
});
