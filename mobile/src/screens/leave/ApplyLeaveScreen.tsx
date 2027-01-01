import React, { useState } from 'react';
import { KeyboardAvoidingView, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ScreenContainer } from '../../components/ScreenContainer';
import { Banner } from '../../components/Banner';
import { Button } from '../../components/Button';
import { CalendarIcon } from '../../components/icons';
import { ApiError } from '../../api';
import { applyForLeave, MAX_BACKDATE_DAYS, MAX_LEAVE_DAYS } from '../../api/leaves';
import type { AuthenticatedStackParamList } from '../../navigation/types';
import { todayStr } from '../../tasks/format';
import { DateSheet } from '../../tasks/ui/sheets';
import { colors, radii, spacing, typography } from '../../theme';
import { addDays, daysLabel, leaveDays, longDay } from './leaveFormat';
import { leaveStyles } from './leaveParts';
import { VoiceRecorder, type Recording } from './VoiceRecorder';

type Props = NativeStackScreenProps<AuthenticatedStackParamList, 'ApplyLeave'>;

function DayField({ label, value, onPress }: { label: string; value: string | null; onPress: () => void }) {
  return (
    <>
      <Text style={styles.label}>{label}</Text>
      <Pressable
        style={({ pressed }) => [styles.field, pressed && leaveStyles.pressed]}
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={`${label}, ${value ? longDay(value) : 'choose a date'}`}
      >
        <CalendarIcon size={20} color={colors.primary} />
        <Text style={[styles.fieldText, !value && styles.placeholder]}>{value ? longDay(value) : 'Choose a date'}</Text>
      </Pressable>
    </>
  );
}

/** Technician: from / to dates, and the reason written or spoken (or both). */
export function ApplyLeaveScreen({ navigation }: Props) {
  const insets = useSafeAreaInsets();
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

  const earliest = addDays(todayStr(), -MAX_BACKDATE_DAYS);
  return (
    <KeyboardAvoidingView style={leaveStyles.flex} behavior="padding" keyboardVerticalOffset={insets.top + 56}>
      <View style={leaveStyles.flex}>
        <ScreenContainer edges={[]} keyboardShouldPersistTaps="handled">
          <DayField label="From" value={from} onPress={() => setPicking('from')} />
          <DayField label="To" value={to} onPress={() => setPicking('to')} />
          {!!from && !!to && (
            <View style={styles.count}>
              <Text style={styles.countText}>{daysLabel(leaveDays(from, to))} leave</Text>
            </View>
          )}
          <Text style={styles.label}>Reason</Text>
          <TextInput
            style={styles.reason}
            value={reason}
            onChangeText={setReason}
            placeholder="Why do you need leave?"
            placeholderTextColor={colors.textMuted}
            accessibilityLabel="Reason"
            multiline
            maxLength={2000}
            editable={!sending}
          />
          <Text style={styles.or}>or record a voice message</Text>
          <VoiceRecorder value={voice} onChange={setVoice} onRecordingChange={setRecording} onError={setError} disabled={sending} />
        </ScreenContainer>
      </View>
      <View style={[leaveStyles.bar, { paddingBottom: spacing.md + insets.bottom }]}>
        {!!error && <Banner message={error} variant="error" />}
        <Button label={recording ? 'Stop the recording first' : 'Send request'} onPress={send} loading={sending} disabled={recording} />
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

const styles = StyleSheet.create({
  label: { ...typography.captionMedium, color: colors.textSecondary, marginBottom: spacing.xs },
  field: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 56,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    paddingHorizontal: spacing.md,
    marginBottom: spacing.md,
  },
  fieldText: { ...typography.body, color: colors.textPrimary },
  placeholder: { color: colors.textMuted },
  count: {
    alignSelf: 'flex-start',
    borderRadius: radii.pill,
    backgroundColor: colors.primarySoft,
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    marginBottom: spacing.md,
  },
  countText: { ...typography.captionMedium, color: colors.primaryPressed },
  reason: {
    ...typography.body,
    color: colors.textPrimary,
    minHeight: 104,
    textAlignVertical: 'top',
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    padding: spacing.md,
  },
  or: { ...typography.caption, color: colors.textMuted, textAlign: 'center', marginVertical: spacing.sm },
});
