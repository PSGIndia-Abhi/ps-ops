import React, { useState } from 'react';
import {
  Image,
  KeyboardAvoidingView,
  PermissionsAndroid,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { launchCamera, launchImageLibrary, type ImagePickerResponse } from 'react-native-image-picker';
import { ScreenContainer } from '../../components/ScreenContainer';
import { TextField } from '../../components/TextField';
import { Button } from '../../components/Button';
import { Banner } from '../../components/Banner';
import { BriefcaseIcon, CameraIcon, EmailIcon, GalleryIcon, PersonIcon, PhoneIcon, PinIcon } from '../../components/icons';
import { ApiError } from '../../api';
import { JOB_ROLES, RELATIONS, referEmployee, type EmployeeInput } from '../../api/referrals';
import type { AuthenticatedStackParamList } from '../../navigation/types';
import { colors, radii, shadows, spacing, typography } from '../../theme';
import { ChoicePills, formStyles } from './referralParts';

type Props = NativeStackScreenProps<AuthenticatedStackParamList, 'ReferEmployee'>;
type Errors = Partial<Record<keyof EmployeeInput, string>>;

const PICKER = { mediaType: 'photo' as const, quality: 0.8 as const, maxWidth: 1600, maxHeight: 1600 };
const MAX_PHOTO = 5 * 1024 * 1024;
const EMPTY: EmployeeInput = {
  full_name: '',
  phone: '',
  email: '',
  job_role: '',
  job_role_other: '',
  experience_years: '',
  city: '',
  relation: '',
  notes: '',
  photo: null,
};

/** A person for a job: photo (optional), name, phone, work, experience, area, how they know them. */
export function ReferEmployeeScreen({ navigation }: Props) {
  const insets = useSafeAreaInsets();
  const [form, setForm] = useState<EmployeeInput>(EMPTY);
  const [errors, setErrors] = useState<Errors>({});
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  const set = <K extends keyof EmployeeInput>(key: K, value: EmployeeInput[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    if (errors[key]) setErrors((e) => ({ ...e, [key]: undefined }));
  };

  function takePicked(res: ImagePickerResponse) {
    if (res.didCancel) return;
    if (res.errorCode) {
      setError(res.errorMessage || 'Could not open the photo.');
      return;
    }
    const a = res.assets?.[0];
    if (!a?.uri) return;
    if (a.fileSize && a.fileSize > MAX_PHOTO) {
      setError('The photo must be 5 MB or less.');
      return;
    }
    const type = a.type || 'image/jpeg';
    setError(null);
    set('photo', { uri: a.uri, type, name: a.fileName || `referral.${type.includes('png') ? 'png' : 'jpg'}` });
  }

  async function camera() {
    if (Platform.OS === 'android') {
      const granted = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.CAMERA, {
        title: 'Camera permission',
        message: 'BestServe needs camera access to take the photo.',
        buttonPositive: 'Allow',
        buttonNegative: 'Deny',
      });
      if (granted !== PermissionsAndroid.RESULTS.GRANTED) {
        setError('Camera permission was denied. You can choose a photo from the gallery instead.');
        return;
      }
    }
    takePicked(await launchCamera({ ...PICKER, cameraType: 'back' }));
  }

  async function gallery() {
    takePicked(await launchImageLibrary({ ...PICKER, selectionLimit: 1 }));
  }

  async function send() {
    const next: Errors = {
      full_name: form.full_name.trim().length >= 2 ? undefined : "Enter the person's name.",
      phone: form.phone.length === 10 ? undefined : 'Enter a 10-digit phone number.',
      email: !form.email.trim() || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim()) ? undefined : 'Enter a valid email or leave it empty.',
      city: form.city.trim().length >= 2 ? undefined : 'Enter where they live.',
      job_role: form.job_role ? undefined : 'Choose the work they are looking for.',
      job_role_other: form.job_role === 'other' && !form.job_role_other.trim() ? 'Type the work they are looking for.' : undefined,
    };
    setErrors(next);
    if (Object.values(next).some(Boolean)) {
      setError('Please fill the marked details.');
      return;
    }
    setError(null);
    setSending(true);
    try {
      await referEmployee(form);
      navigation.popTo('ReferEarn', { sent: 'employee' });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not send the referral. Please try again.');
    } finally {
      setSending(false);
    }
  }

  return (
    <KeyboardAvoidingView style={styles.flex} behavior="padding" keyboardVerticalOffset={insets.top + 56}>
      <View style={styles.flex}>
        <ScreenContainer edges={[]} keyboardShouldPersistTaps="handled">
          <View style={styles.photoCard}>
            {form.photo ? (
              <Image source={{ uri: form.photo.uri }} style={styles.photo} accessibilityIgnoresInvertColors />
            ) : (
              <View style={[styles.photo, styles.photoEmpty]}>
                <CameraIcon size={28} color={colors.primary} />
              </View>
            )}
            <View style={styles.photoBody}>
              <Text style={styles.photoTitle}>
                Photo <Text style={formStyles.optional}>(optional)</Text>
              </Text>
              <Text style={styles.photoHint}>A clear face photo helps the office.</Text>
              <View style={styles.photoButtons}>
                <Pressable style={({ pressed }) => [styles.photoBtn, pressed && styles.pressed]} onPress={camera} accessibilityRole="button">
                  <CameraIcon size={16} color={colors.primary} />
                  <Text style={styles.photoBtnText}>Camera</Text>
                </Pressable>
                <Pressable style={({ pressed }) => [styles.photoBtn, pressed && styles.pressed]} onPress={gallery} accessibilityRole="button">
                  <GalleryIcon size={16} color={colors.primary} />
                  <Text style={styles.photoBtnText}>Gallery</Text>
                </Pressable>
              </View>
              {!!form.photo && (
                <Pressable onPress={() => set('photo', null)} style={styles.remove} accessibilityRole="button">
                  <Text style={styles.removeText}>Remove photo</Text>
                </Pressable>
              )}
            </View>
          </View>

          <TextField
            label="Full name *"
            icon={<PersonIcon size={19} />}
            value={form.full_name}
            onChangeText={(t) => set('full_name', t)}
            error={errors.full_name}
            autoCapitalize="words"
            maxLength={120}
          />
          <TextField
            label="Phone number *"
            icon={<PhoneIcon size={19} />}
            value={form.phone}
            onChangeText={(t) => set('phone', t.replace(/\D/g, '').slice(0, 10))}
            error={errors.phone}
            keyboardType="phone-pad"
            maxLength={10}
          />
          <TextField
            label="Email"
            icon={<EmailIcon size={19} />}
            value={form.email}
            onChangeText={(t) => set('email', t)}
            error={errors.email}
            keyboardType="email-address"
            autoCapitalize="none"
            maxLength={160}
            placeholder="Optional"
          />
          <TextField
            label="Area / city *"
            icon={<PinIcon size={19} />}
            value={form.city}
            onChangeText={(t) => set('city', t)}
            error={errors.city}
            maxLength={120}
            placeholder="Where they live"
          />
          <ChoicePills
            label="Work they are looking for *"
            options={JOB_ROLES}
            value={form.job_role}
            onChange={(v) => set('job_role', v)}
            error={errors.job_role}
            otherValue="other"
            other={{
              value: form.job_role_other,
              onChange: (t) => set('job_role_other', t),
              placeholder: 'Type the work',
              error: errors.job_role_other,
            }}
          />
          <TextField
            label="Experience (years)"
            icon={<BriefcaseIcon size={19} />}
            value={form.experience_years}
            onChangeText={(t) => set('experience_years', t.replace(/\D/g, '').slice(0, 2))}
            keyboardType="number-pad"
            maxLength={2}
            placeholder="0 if new to this work"
          />
          <ChoicePills label="How do you know them?" options={RELATIONS} value={form.relation} onChange={(v) => set('relation', v)} />
          <TextField
            label="Notes"
            value={form.notes}
            onChangeText={(t) => set('notes', t)}
            multiline
            maxLength={1000}
            style={formStyles.notes}
            placeholder="Anything the office should know"
          />
        </ScreenContainer>
      </View>
      <View style={[styles.bar, { paddingBottom: spacing.md + insets.bottom }]}>
        {!!error && <Banner message={error} variant="error" />}
        <Button label="Send referral" onPress={send} loading={sending} />
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.background },
  photoCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.md,
    marginBottom: spacing.md,
    borderRadius: radii.xl,
    backgroundColor: colors.surface,
    ...shadows.card,
  },
  photo: { width: 88, height: 88, borderRadius: 44, backgroundColor: colors.surfaceAlt },
  photoEmpty: { alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primarySoft },
  photoBody: { flex: 1, gap: 4 },
  photoTitle: { ...typography.subtitle, color: colors.textPrimary },
  photoHint: { ...typography.caption, color: colors.textMuted },
  photoButtons: { flexDirection: 'row', gap: spacing.xs, marginTop: spacing.xs },
  photoBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 40,
    paddingHorizontal: spacing.md,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.primary,
  },
  photoBtnText: { ...typography.captionMedium, color: colors.primary },
  remove: { alignSelf: 'flex-start', minHeight: 32, justifyContent: 'center' },
  removeText: { ...typography.captionMedium, color: colors.dangerText },
  bar: { backgroundColor: colors.surface, paddingHorizontal: spacing.lg, paddingTop: spacing.md, ...shadows.floating },
  pressed: { opacity: 0.75 },
});
