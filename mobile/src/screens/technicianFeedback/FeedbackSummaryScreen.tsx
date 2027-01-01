import React, { useCallback, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { ApiError } from '../../api';
import { listFeedbackSummary, type FeedbackSummary } from '../../api/technicianFeedback';
import { Banner } from '../../components/Banner';
import { EmptyState } from '../../components/EmptyState';
import { ScreenContainer } from '../../components/ScreenContainer';
import { Skeleton } from '../../components/Skeleton';
import { ChevronRightIcon, UsersIcon } from '../../components/icons';
import type { AuthenticatedStackParamList } from '../../navigation/types';
import { colors, spacing } from '../../theme';
import { leaveStyles } from '../leave/leaveParts';
import { averageLabel, ratingsLabel } from './feedbackFormat';
import { RatingPill } from './RatingPill';

type Props = NativeStackScreenProps<AuthenticatedStackParamList, 'FeedbackSummary'>;

/** Operations team: each technician's average from the supervisors, lowest first. */
export function FeedbackSummaryScreen({ navigation }: Props) {
  const [technicians, setTechnicians] = useState<FeedbackSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    setError(null);
    try {
      setTechnicians(await listFeedbackSummary());
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not load the feedback.');
    } finally {
      setRefreshing(false);
    }
  }, []);
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  return (
    <ScreenContainer onRefresh={() => load(true)} refreshing={refreshing}>
      {!!error && <Banner message={error} variant="error" />}
      {!technicians ? (
        !error && (
          <>
            <Skeleton height={76} radius={20} style={leaveStyles.gap} />
            <Skeleton height={76} radius={20} style={leaveStyles.gap} />
          </>
        )
      ) : technicians.length === 0 ? (
        <EmptyState
          icon={<UsersIcon size={28} color={colors.textMuted} />}
          title="No feedback yet"
          subtitle="Feedback supervisors give to technicians appears here."
        />
      ) : (
        technicians.map((t) => (
          <Pressable
            key={t.id}
            style={({ pressed }) => [leaveStyles.card, styles.row, pressed && leaveStyles.pressed]}
            onPress={() => navigation.navigate('TechnicianFeedback', { technicianId: t.id, name: t.name })}
            accessibilityRole="button"
          >
            <View style={styles.body}>
              <Text style={leaveStyles.cardTitle} numberOfLines={1}>
                {t.name}
              </Text>
              <Text style={leaveStyles.muted}>{ratingsLabel(t.count)}</Text>
              <Text style={leaveStyles.muted}>
                Lowest {t.lowest} · Highest {t.highest}
              </Text>
            </View>
            {t.average !== null && <RatingPill value={t.average} label={averageLabel(t.average)} />}
            <ChevronRightIcon size={18} color={colors.textMuted} />
          </Pressable>
        ))
      )}
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  body: { flex: 1 },
});
