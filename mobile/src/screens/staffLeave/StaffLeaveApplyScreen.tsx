import React, { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Text, TextInput, View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ApiError } from '../../api';
import { MAX_LEAVE_DAYS } from '../../api/leaves';
import { applyForStaffLeave, getStaffLeaveMe, listMyStaffLeaves, type StaffLeave, type StaffLeaveMe } from '../../api/staffLeaves';
import { Banner } from '../../components/Banner';
import { Button } from '../../components/Button';
import { ScreenContainer } from '../../components/ScreenContainer';
import type { AuthenticatedStackParamList } from '../../navigation/types';
import { todayStr } from '../../tasks/format';
import { DateSheet } from '../../tasks/ui/sheets';
import { colors, spacing } from '../../theme';
import { applyStyles, DayField } from '../leave/ApplyLeaveScreen';
import { addDays, leaveDays, leaveRange, overlappingLeave, spanLabel } from '../leave/leaveFormat';
import { LeaveHeader } from '../leave/LeaveHeader';
import { leaveStyles } from '../leave/leaveParts';

type Props = NativeStackScreenProps<AuthenticatedStackParamList, 'StaffLeaveApply'>;

/** Staff: from / to dates and the reason. It goes to their reporting manager. */
export function StaffLeaveApplyScreen({ navigation }: Props) {
  const insets = useSafeAreaInsets();
  const [me, setMe] = useState<StaffLeaveMe | null>(null);
  // Own leave, to warn about the same days before sending. The server checks it again.
  const [mine, setMine] = useState<StaffLeave[]>([]);
  useEffect(() => {
    let alive = true;
    getStaffLeaveMe()
      .then((m) => alive && setMe(m))
      .catch(() => {});
    listMyStaffLeaves()
      .then((l) => alive && setMine(l))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  const [from, setFrom] = useState<string | null>(null);
  const [to, setTo] = useState<string | null>(null);
  const [picking, setPicking] = useState<'from' | 'to' | null>(null);
  const [reason, setReason] = useState('');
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
    if (reason.trim().length < 3) {
      setError('Write the reason.');
      return;
    }
    setError(null);
    setSending(true);
    try {
      const leave = await applyForStaffLeave({ from, to, reason: reason.trim() });
      navigation.popTo('StaffLeave', { sentTo: leave.approver.name });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not send your request. Please try again.');
    } finally {
      setSending(false);
    }
  }

  const taken = from && to ? overlappingLeave(mine, from, to) : undefined;
  const earliest = todayStr(); // no past dates
  return (
    <KeyboardAvoidingView style={leaveStyles.flex} behavior="padding">
      <LeaveHeader title="Apply for leave" note={me?.manager ? `Goes to ${me.manager.name}` : 'Goes to your reporting manager'} />
      <View style={leaveStyles.flex}>
        <ScreenContainer edges={[]} keyboardShouldPersistTaps="handled">
          {!!me && !me.can_apply && !!me.reason && <Banner message={me.reason} variant="permission" />}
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
              placeholder="Why do you need leave?"
              placeholderTextColor={colors.textMuted}
              accessibilityLabel="Reason"
              multiline
              maxLength={2000}
              editable={!sending}
            />
          </View>
          {taken ? (
            <Text style={applyStyles.taken}>
              You already have leave for {leaveRange(taken.from_date, taken.to_date)}. Dates that overlap it cannot be sent.
            </Text>
          ) : (
            <Text style={leaveStyles.muted}>Your manager approves it, or sends it up to their manager. You get a notification at each step.</Text>
          )}
        </ScreenContainer>
      </View>
      <View style={[leaveStyles.bar, { paddingBottom: spacing.md + insets.bottom }]}>
        {!!error && <Banner message={error} variant="error" />}
        <Button label="Send request" onPress={send} loading={sending} disabled={!!taken || me?.can_apply === false} />
      </View>
      <DateSheet visible={picking === 'from'} onClose={() => setPicking(null)} value={from} onPick={pickFrom} minDate={earliest} title="First day of leave" />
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
