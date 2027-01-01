import React, { useCallback, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { ApiError } from '../../api';
import { giveFeedback, listFeedback, MAX_COMMENT, MAX_RATING, MIN_COMMENT, type TechnicianFeedback } from '../../api/technicianFeedback';
import { useUserRole } from '../../auth/role';
import { Banner } from '../../components/Banner';
import { Button } from '../../components/Button';
import { ConfirmSheet } from '../../components/ConfirmSheet';
import { Skeleton } from '../../components/Skeleton';
import type { AuthenticatedStackParamList } from '../../navigation/types';
import { colors, palette, radii, shadows, spacing, typography } from '../../theme';
import { leaveStyles } from '../leave/leaveParts';
import { BluePage, BluePerson } from '../supervisor/BluePage';
import { istDateTime } from '../supervisor/supervisorShared';
import { averageOf, ratingsLabel, ratingTone, ratingWord } from './feedbackFormat';
import { RatingFace } from './RatingFace';

type Props = NativeStackScreenProps<AuthenticatedStackParamList, 'TechnicianFeedback'>;

const RATINGS = Array.from({ length: MAX_RATING }, (_, i) => i + 1);
const SCORE = {
  low: { bg: colors.dangerBg, text: colors.dangerText, fill: palette.danger600, onFill: palette.white },
  middle: { bg: colors.warningBg, text: colors.warningText, fill: palette.warning600, onFill: palette.ink900 },
  good: { bg: colors.successBg, text: colors.successText, fill: palette.success600, onFill: palette.white },
};

/** One technician's feedback. The supervisor gives it here and sees what they gave; the operations team reads all of it. */
export function TechnicianFeedbackScreen({ route }: Props) {
  const { technicianId, name } = route.params;
  const canGive = useUserRole() === 'supervisor';
  const [list, setList] = useState<TechnicianFeedback[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [rating, setRating] = useState<number | null>(null);
  const [comment, setComment] = useState('');
  const [asking, setAsking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<{ message: string; ok: boolean } | null>(null);

  const load = useCallback(
    async (isRefresh = false) => {
      if (isRefresh) setRefreshing(true);
      setLoadError(null);
      try {
        setList(await listFeedback(technicianId));
      } catch (err) {
        setLoadError(err instanceof ApiError ? err.message : 'Could not load the feedback.');
      } finally {
        setRefreshing(false);
      }
    },
    [technicianId],
  );
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  const text = comment.trim();
  const ready = rating !== null && text.length >= MIN_COMMENT;

  async function save() {
    if (rating === null || saving) return;
    setSaving(true);
    try {
      await giveFeedback(technicianId, rating, text);
      setRating(null);
      setComment('');
      setResult({ message: 'Feedback saved.', ok: true });
      load();
    } catch (err) {
      setResult({ message: err instanceof ApiError ? err.message : 'Could not save the feedback. Please try again.', ok: false });
    } finally {
      setSaving(false);
      setAsking(false);
    }
  }

  const average = list && averageOf(list.map((f) => f.rating));
  const picked = rating === null ? null : SCORE[ratingTone(rating)];
  return (
    <>
      <BluePage
        title="Technician feedback"
        refreshing={refreshing}
        onRefresh={() => load(true)}
        top={
          <BluePerson
            name={name}
            note="Technician"
            right={
              !!list &&
              average !== null && (
                <View style={styles.average} accessible accessibilityLabel={`Average ${average.toFixed(1)} out of ${MAX_RATING}, ${ratingsLabel(list.length)}`}>
                  <Text style={styles.averageText}>{average.toFixed(1)}</Text>
                  <Text style={styles.onBlue}>{ratingsLabel(list.length)}</Text>
                </View>
              )
            }
          />
        }
        footer={
          canGive && (
            <>
              {!!result && <Banner message={result.message} variant={result.ok ? 'success' : 'error'} />}
              <Button label="Save feedback" onPress={() => setAsking(true)} disabled={!ready} />
            </>
          )
        }
      >
        {canGive && (
          <>
            <View style={[styles.card, styles.center]}>
              <Text style={styles.question}>How was the work?</Text>
              <RatingFace rating={rating} />
              <Text style={[styles.word, picked && { color: picked.text }]} accessibilityLiveRegion="polite">
                {rating === null ? 'Tap a number' : ratingWord(rating)}
              </Text>
              <View style={styles.numbers}>
                {RATINGS.map((n) => {
                  const on = picked !== null && rating !== null && n <= rating;
                  return (
                    <Pressable
                      key={n}
                      style={({ pressed }) => [styles.number, pressed && leaveStyles.pressed]}
                      onPress={() => {
                        setRating(n);
                        setResult(null);
                      }}
                      accessibilityRole="radio"
                      accessibilityState={{ checked: rating === n }}
                      accessibilityLabel={`${n} out of ${MAX_RATING}`}
                    >
                      <View style={[styles.numberRing, rating === n && picked && { borderColor: picked.fill }]}>
                        <View style={[styles.numberBox, on && { backgroundColor: picked.fill }]}>
                          <Text style={[styles.numberText, on && { color: picked.onFill }]} maxFontSizeMultiplier={1.1}>
                            {n}
                          </Text>
                        </View>
                      </View>
                    </Pressable>
                  );
                })}
              </View>
              <View style={styles.ends}>
                <Text style={leaveStyles.muted}>Poor</Text>
                <Text style={leaveStyles.muted}>Very good</Text>
              </View>
            </View>
            <View style={styles.card}>
              <Text style={styles.label}>Comment</Text>
              <TextInput
                style={styles.comment}
                value={comment}
                onChangeText={(value) => {
                  setComment(value);
                  setResult(null);
                }}
                placeholder="Write about the work"
                placeholderTextColor={colors.textMuted}
                multiline
                maxLength={MAX_COMMENT}
                accessibilityLabel="Comment"
              />
            </View>
          </>
        )}

        {!!loadError && <Banner message={loadError} variant="error" />}
        {/* Without the form, the list itself is the white card over the blue top. */}
        {canGive && <Text style={leaveStyles.section}>Feedback you gave</Text>}
        {!list ? (
          !loadError && <Skeleton height={90} radius={20} />
        ) : (
          <View style={[styles.card, styles.list]}>
            {list.length === 0 ? (
              <Text style={[leaveStyles.text, styles.none]}>No feedback yet.</Text>
            ) : (
              list.map((f, i) => {
                const score = SCORE[ratingTone(f.rating)];
                return (
                  <View key={f.id} style={[styles.row, i > 0 && styles.rowLine]}>
                    <View style={[styles.score, { backgroundColor: score.bg }]} accessible accessibilityLabel={`${f.rating} out of ${MAX_RATING}`}>
                      <Text style={[styles.scoreText, { color: score.text }]}>{f.rating}</Text>
                    </View>
                    <View style={styles.flexOne}>
                      <Text style={styles.text}>{f.comment}</Text>
                      <Text style={leaveStyles.muted}>{canGive ? istDateTime(f.created_at) : `${f.supervisor.name} · ${istDateTime(f.created_at)}`}</Text>
                    </View>
                  </View>
                );
              })
            )}
          </View>
        )}
      </BluePage>
      <ConfirmSheet
        visible={asking}
        title="Save this feedback?"
        description={`${name}, ${rating} out of ${MAX_RATING}. You can't change it after saving.`}
        confirmLabel="Yes, save"
        cancelLabel="No"
        loading={saving}
        onConfirm={save}
        onCancel={() => setAsking(false)}
      />
    </>
  );
}

const styles = StyleSheet.create({
  flexOne: { flex: 1 },
  average: { alignItems: 'center', borderRadius: 16, paddingHorizontal: spacing.sm, paddingVertical: spacing.xxs, backgroundColor: 'rgba(255,255,255,0.18)' },
  onBlue: { ...typography.caption, color: 'rgba(255,255,255,0.9)' },
  averageText: { ...typography.title, color: palette.white },
  card: { backgroundColor: colors.surface, borderRadius: 24, padding: spacing.md, marginBottom: spacing.sm, ...shadows.raised },
  center: { alignItems: 'center' },
  question: { ...typography.subtitle, color: colors.textPrimary, marginBottom: spacing.sm },
  word: { ...typography.subtitle, color: colors.textMuted, marginVertical: spacing.xs },
  numbers: { flexDirection: 'row', alignSelf: 'stretch' },
  // The space between the boxes belongs to the buttons, so a tap there still counts.
  number: { flex: 1, height: 52, padding: 1 },
  numberRing: { flex: 1, borderRadius: 11, borderWidth: 2, borderColor: 'transparent', padding: 1 },
  numberBox: { flex: 1, borderRadius: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: palette.ink100 },
  numberText: { fontSize: 15, lineHeight: 20, fontWeight: '600', color: colors.textSecondary },
  ends: { flexDirection: 'row', justifyContent: 'space-between', alignSelf: 'stretch', marginTop: spacing.xxs },
  label: { ...typography.bodyMedium, color: colors.textPrimary, marginBottom: spacing.xs },
  comment: {
    ...typography.body,
    color: colors.textPrimary,
    minHeight: 72,
    maxHeight: 180,
    textAlignVertical: 'top',
    backgroundColor: colors.background, // also removes Android's own underline
    borderRadius: radii.lg,
    padding: spacing.sm,
  },
  list: { paddingVertical: spacing.xxs },
  none: { paddingVertical: spacing.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.sm },
  rowLine: { borderTopWidth: 1, borderTopColor: colors.border },
  score: { width: 42, height: 42, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  scoreText: { ...typography.subtitle, fontWeight: '700' },
  text: { ...typography.body, color: colors.textPrimary },
});
