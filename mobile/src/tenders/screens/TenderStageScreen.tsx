import React, { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Pressable, ScrollView, Text, View } from 'react-native';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { BrandLoaderOverlay } from '../../components/BrandLoader';
import { UploadIcon } from '../../components/icons';
import { useCrmStyles, type CrmTheme } from '../../crm/theme';
import { CrmErrorBanner } from '../../crm/ui/CrmScreen';
import { CrmTextField } from '../../crm/ui/CrmTextField';
import { CheckIcon } from '../../crm/ui/crmIcons';
import { TopBar } from '../../crm/ui/TopBar';
import { radii, spacing, typography } from '../../theme';
import * as api from '../api';
import { NEXT_STAGES, STAGE_META } from '../format';
import type { TenderStackParamList } from '../navigation';
import { TenderFlowSkeleton } from '../skeletons';
import { pickOne, type PickSource } from '../picker';
import type { PickedFile, TenderDetail, TenderStage } from '../types';
import { StageIllus } from '../illustrations';
import { NAVY, SoftWash, SourcePopup, STAGE_TINT, TButton, useStageLabel, useToast } from '../ui';

const factory = (t: CrmTheme) => ({
  screen: { flex: 1, backgroundColor: t.background },
  flex: { flex: 1 },
  body: { padding: spacing.md, gap: spacing.md, paddingBottom: spacing.xxl },
  now: { ...typography.caption, color: t.textMuted },
  option: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: spacing.sm,
    minHeight: 76,
    borderRadius: 24,
    borderWidth: 2,
    borderColor: 'transparent',
    backgroundColor: t.surface,
    paddingHorizontal: spacing.md,
    shadowColor: NAVY,
    shadowOpacity: t.isDark ? 0 : 0.06,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
    elevation: 2,
  },
  optionWell: { width: 54, height: 54, borderRadius: 18, alignItems: 'center' as const, justifyContent: 'center' as const },
  optionLabel: { ...typography.bodyMedium, fontSize: 16, color: t.isDark ? t.textPrimary : NAVY },
  optionSub: { ...typography.caption, color: t.textMuted, marginTop: 1 },
  card: { backgroundColor: t.surface, borderRadius: 26, padding: spacing.md, gap: spacing.md, borderWidth: t.isDark ? 1 : 0, borderColor: t.border, shadowColor: NAVY, shadowOpacity: t.isDark ? 0 : 0.07, shadowRadius: 18, shadowOffset: { width: 0, height: 8 }, elevation: 3 },
  row2: { flexDirection: 'row' as const, gap: spacing.sm },
  attach: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: spacing.sm,
    minHeight: 52,
    borderRadius: radii.md,
    borderWidth: 1.5,
    borderStyle: 'dashed' as const,
    borderColor: t.border,
    paddingHorizontal: spacing.md,
  },
  attachText: { ...typography.bodyMedium, color: t.textSecondary, flex: 1 },
  footer: { padding: spacing.md, backgroundColor: t.surface, borderTopLeftRadius: 26, borderTopRightRadius: 26, elevation: 16, shadowColor: NAVY, shadowOpacity: 0.12, shadowRadius: 18 },
  centered: { flex: 1, alignItems: 'center' as const, justifyContent: 'center' as const, backgroundColor: t.background },
});

const ABOUT: Partial<Record<TenderStage, string>> = {
  PREPARING: 'Started collecting the documents',
  IN_REVIEW: 'The buyer is evaluating the bids',
  WON: 'We got the work order',
  LOST: 'Another company won',
  NOT_BIDDING: 'We decided not to bid',
  CANCELLED: 'The buyer cancelled the tender',
};

/** The PA moves a tender on: In Review, the result (Won / Lost), or Not Bidding / Cancelled. */
export function TenderStageScreen() {
  const { styles, theme } = useCrmStyles(factory);
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<NativeStackNavigationProp<TenderStackParamList>>();
  const { tenderId } = useRoute<RouteProp<TenderStackParamList, 'TenderStage'>>().params;
  const { show, toastView } = useToast();
  const label = useStageLabel();
  const [t, setT] = useState<TenderDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [stage, setStage] = useState<TenderStage | null>(null);
  const [value, setValue] = useState('');
  const [rank, setRank] = useState('');
  const [winner, setWinner] = useState('');
  const [winnerPrice, setWinnerPrice] = useState('');
  const [note, setNote] = useState('');
  const [award, setAward] = useState<PickedFile | null>(null);
  const [pickOpen, setPickOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api
      .getTender(tenderId)
      .then(setT)
      .catch((err: Error) => setError(err.message || 'Could not load the tender.'));
  }, [tenderId]);

  async function attach(source: PickSource) {
    setPickOpen(false);
    try {
      await new Promise<void>((r) => setTimeout(r, 250));
      const file = await pickOne(source);
      if (file) setAward(file);
    } catch (err) {
      show((err as Error).message || 'Could not pick the file.', 'error');
    }
  }

  async function save() {
    if (!t || !stage) return;
    if ((stage === 'NOT_BIDDING' || stage === 'CANCELLED') && !note.trim()) {
      show('Please give the reason.', 'error');
      return;
    }
    setSaving(true);
    try {
      await api.changeStage(t.id, {
        stage,
        note: note.trim() || undefined,
        result_value: stage === 'WON' ? value : undefined,
        result_rank: stage === 'WON' || stage === 'LOST' ? rank : undefined,
        winner_name: stage === 'LOST' ? winner : undefined,
        winner_price: stage === 'LOST' ? winnerPrice : undefined,
      });
      if (stage === 'WON' && award) {
        try {
          await api.uploadDocument(t.id, award, { category: 'AWARD', label: 'Letter of award' });
        } catch {
          // The stage is saved; the letter can be uploaded again from the tender.
          show('Saved, but the award letter did not upload. Add it from the tender.', 'error');
        }
      }
      navigation.goBack();
    } catch (err) {
      show((err as Error).message || 'Could not change the stage.', 'error');
    } finally {
      setSaving(false);
    }
  }

  if (!t) {
    if (!error) return <TenderFlowSkeleton onBack={() => navigation.goBack()} topInset={insets.top} rows={3} />;
    return (
      <SafeAreaView style={styles.centered}>
        <CrmErrorBanner message={error} />
      </SafeAreaView>
    );
  }

  const options = NEXT_STAGES[t.stage] ?? [];

  return (
    <SafeAreaView style={styles.screen} edges={['top']}>
      <SoftWash height={240} />
      <TopBar title="Change stage" subtitle={`${t.title} · now ${label(t.stage)}`} onBack={() => navigation.goBack()} />
      <KeyboardAvoidingView style={styles.flex} behavior="padding">
        <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
          {options.length === 0 && <Text style={styles.now}>This tender's stage cannot be changed now.</Text>}
          {options.map((s) => {
            const on = stage === s;
            const tint = STAGE_TINT[s];
            return (
              <Pressable
                key={s}
                onPress={() => setStage(s)}
                style={[styles.option, on && { borderColor: tint.fg, backgroundColor: tint.bg }]}
                accessibilityRole="radio"
                accessibilityState={{ checked: on }}
              >
                <View style={[styles.optionWell, { backgroundColor: on ? '#FFFFFF' : tint.bg }]}>
                  <StageIllus stage={s} size={44} />
                </View>
                <View style={styles.flex}>
                  <Text style={[styles.optionLabel, on && { fontWeight: '800' }]}>{STAGE_META[s].label}</Text>
                  {!!ABOUT[s] && <Text style={styles.optionSub}>{ABOUT[s]}</Text>}
                </View>
                {on && <CheckIcon size={22} color={tint.fg} />}
              </Pressable>
            );
          })}

          {stage === 'WON' && (
            <View style={styles.card}>
              <View style={styles.row2}>
                <View style={styles.flex}>
                  <CrmTextField label="Order value (₹)" value={value} onChangeText={setValue} keyboardType="decimal-pad" placeholder="0" />
                </View>
                <View style={styles.flex}>
                  <CrmTextField label="Our rank" value={rank} onChangeText={setRank} placeholder="L1" autoCapitalize="characters" maxLength={20} />
                </View>
              </View>
              <Pressable onPress={() => setPickOpen(true)} style={styles.attach} accessibilityRole="button">
                <UploadIcon size={18} color={award ? theme.successText : theme.textSecondary} />
                <Text style={[styles.attachText, award && { color: theme.successText }]} numberOfLines={1}>
                  {award ? award.name : 'Attach the letter of award (optional)'}
                </Text>
              </Pressable>
            </View>
          )}

          {stage === 'LOST' && (
            <View style={styles.card}>
              <CrmTextField label="Who won" value={winner} onChangeText={setWinner} placeholder="Company name" maxLength={255} />
              <View style={styles.row2}>
                <View style={styles.flex}>
                  <CrmTextField label="Their price (₹)" value={winnerPrice} onChangeText={setWinnerPrice} keyboardType="decimal-pad" placeholder="0" />
                </View>
                <View style={styles.flex}>
                  <CrmTextField label="Our rank" value={rank} onChangeText={setRank} placeholder="L2" autoCapitalize="characters" maxLength={20} />
                </View>
              </View>
            </View>
          )}

          {!!stage && (
            <CrmTextField
              label={stage === 'NOT_BIDDING' || stage === 'CANCELLED' ? 'Reason *' : 'Remark (optional)'}
              value={note}
              onChangeText={setNote}
              multiline
              placeholder={stage === 'LOST' ? 'Why we lost, what to change next time' : 'Anything the team should know'}
              maxLength={2000}
            />
          )}
        </ScrollView>
        <View style={[styles.footer, { paddingBottom: spacing.md + insets.bottom }]}>
          <TButton label={stage ? `Save · ${STAGE_META[stage].label}` : 'Pick a stage'} onPress={save} loading={saving} disabled={!stage} />
        </View>
      </KeyboardAvoidingView>

      <SourcePopup visible={pickOpen} title="Letter of award" onPick={attach} onClose={() => setPickOpen(false)} />
      <BrandLoaderOverlay visible={saving} message="Saving stage" />
      {toastView}
    </SafeAreaView>
  );
}
