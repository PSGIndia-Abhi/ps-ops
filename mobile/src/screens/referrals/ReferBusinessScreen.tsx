import React, { useEffect, useState } from 'react';
import { KeyboardAvoidingView, StyleSheet, Text, View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ScreenContainer } from '../../components/ScreenContainer';
import { TextField } from '../../components/TextField';
import { Button } from '../../components/Button';
import { Banner } from '../../components/Banner';
import { Skeleton } from '../../components/Skeleton';
import { BuildingIcon, EmailIcon, PersonIcon, PhoneIcon, PinIcon } from '../../components/icons';
import { ApiError } from '../../api';
import { listBusinessTypes, referBusiness, type BusinessInput, type Option } from '../../api/referrals';
import type { AuthenticatedStackParamList } from '../../navigation/types';
import { colors, shadows, spacing, typography } from '../../theme';
import { ChoicePills, formStyles } from './referralParts';

type Props = NativeStackScreenProps<AuthenticatedStackParamList, 'ReferBusiness'>;
type Errors = Partial<Record<keyof BusinessInput, string>>;

const EMPTY: BusinessInput = {
  business_name: '',
  business_type: '',
  contact_person: '',
  phone: '',
  email: '',
  service_needed: '',
  address: '',
  city: '',
  pincode: '',
  notes: '',
};

/** A business that may need our services. "Type of business" is the Leads industry type master. */
export function ReferBusinessScreen({ navigation }: Props) {
  const insets = useSafeAreaInsets();
  const [form, setForm] = useState<BusinessInput>(EMPTY);
  const [types, setTypes] = useState<Option[] | null>(null);
  const [errors, setErrors] = useState<Errors>({});
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    let live = true;
    // The type is optional: if the list cannot be read, the form still works without it.
    listBusinessTypes()
      .then((list) => live && setTypes(list))
      .catch(() => live && setTypes([]));
    return () => {
      live = false;
    };
  }, []);

  const set = <K extends keyof BusinessInput>(key: K, value: BusinessInput[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    if (errors[key]) setErrors((e) => ({ ...e, [key]: undefined }));
  };

  async function send() {
    const next: Errors = {
      business_name: form.business_name.trim().length >= 2 ? undefined : 'Enter the business name.',
      contact_person: form.contact_person.trim().length >= 2 ? undefined : 'Enter who to speak to.',
      phone: form.phone.length === 10 ? undefined : 'Enter a 10-digit phone number.',
      email: !form.email.trim() || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim()) ? undefined : 'Enter a valid email or leave it empty.',
      address: form.address.trim().length >= 3 ? undefined : 'Enter the address.',
      city: form.city.trim().length >= 2 ? undefined : 'Enter the city.',
      pincode: !form.pincode || form.pincode.length === 6 ? undefined : 'Pincode must be 6 digits.',
    };
    setErrors(next);
    if (Object.values(next).some(Boolean)) {
      setError('Please fill the marked details.');
      return;
    }
    setError(null);
    setSending(true);
    try {
      await referBusiness(form);
      navigation.popTo('ReferEarn', { sent: 'business' });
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
          <TextField
            label="Business name *"
            icon={<BuildingIcon size={19} />}
            value={form.business_name}
            onChangeText={(t) => set('business_name', t)}
            error={errors.business_name}
            autoCapitalize="words"
            maxLength={160}
            placeholder="e.g. Hotel Sunrise"
          />
          {types === null ? (
            <Skeleton height={88} radius={16} style={styles.gap} />
          ) : types.length > 0 ? (
            <ChoicePills label="Type of business" options={types} value={form.business_type} onChange={(v) => set('business_type', v)} />
          ) : null}
          <TextField
            label="Contact person *"
            icon={<PersonIcon size={19} />}
            value={form.contact_person}
            onChangeText={(t) => set('contact_person', t)}
            error={errors.contact_person}
            autoCapitalize="words"
            maxLength={120}
            placeholder="Who to speak to"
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
            label="What do they need?"
            value={form.service_needed}
            onChangeText={(t) => set('service_needed', t)}
            maxLength={300}
            placeholder="e.g. Pest control for the kitchen"
          />
          <TextField
            label="Address *"
            icon={<PinIcon size={19} />}
            value={form.address}
            onChangeText={(t) => set('address', t)}
            error={errors.address}
            multiline
            maxLength={500}
            placeholder="Building, street, area"
          />
          <View style={styles.row}>
            <View style={styles.cityCol}>
              <TextField label="City *" value={form.city} onChangeText={(t) => set('city', t)} error={errors.city} maxLength={120} />
            </View>
            <View style={styles.pinCol}>
              <TextField
                label="Pincode"
                value={form.pincode}
                onChangeText={(t) => set('pincode', t.replace(/\D/g, '').slice(0, 6))}
                error={errors.pincode}
                keyboardType="number-pad"
                maxLength={6}
                placeholder="6 digits"
              />
            </View>
          </View>
          <TextField
            label="Notes"
            value={form.notes}
            onChangeText={(t) => set('notes', t)}
            multiline
            maxLength={1000}
            style={formStyles.notes}
            placeholder="Best time to call, who to ask for..."
          />
          <Text style={styles.hint}>* required</Text>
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
  gap: { marginBottom: spacing.md },
  row: { flexDirection: 'row', gap: spacing.sm },
  cityCol: { flex: 3 },
  pinCol: { flex: 2 },
  hint: { ...typography.caption, color: colors.textMuted, marginBottom: spacing.md },
  bar: { backgroundColor: colors.surface, paddingHorizontal: spacing.lg, paddingTop: spacing.md, ...shadows.floating },
});
