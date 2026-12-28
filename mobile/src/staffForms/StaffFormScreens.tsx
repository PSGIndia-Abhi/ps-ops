import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { ScreenContainer } from '../components/ScreenContainer';
import { TextField } from '../components/TextField';
import { PillSelect } from '../components/PillSelect';
import { Button } from '../components/Button';
import { Banner } from '../components/Banner';
import { BriefcaseIcon, BuildingIcon, PersonIcon, PhoneIcon, PinIcon } from '../components/icons';
import { colors, spacing, typography } from '../theme';

/**
 * "Employee reference" and "New lead" - opened from every staff login's More / Profile screen
 * (useStaffFormRows). App-only for now, as asked: the forms check what was typed but send and
 * save nothing (no API call, no database). The notice at the top says so, so nobody thinks
 * their entry reached the office. Wiring a real "send" is a later backend step.
 */

const PREVIEW_NOTE = 'Preview: the details you enter here are not sent to the office yet.';
const CHECKED_NOTE = 'All details look fine. Sending them to the team will be switched on soon - nothing was sent.';

type Errors = Record<string, string | undefined>;

const digitsOnly = (t: string) => t.replace(/\D/g, '').slice(0, 10);
const phoneError = (p: string) => (p.length === 10 ? undefined : 'Enter a 10-digit phone number.');
const nameError = (n: string, what: string) => (n.trim().length >= 2 ? undefined : `Enter the ${what}.`);
const hasErrors = (e: Errors) => Object.values(e).some(Boolean);

// ---------------------------------------------------------------- Employee reference

type Job = 'technician' | 'supervisor' | 'housekeeping' | 'helper' | 'driver' | 'office' | 'other';
const JOBS: { value: Job; label: string }[] = [
  { value: 'technician', label: 'Technician' },
  { value: 'supervisor', label: 'Supervisor' },
  { value: 'housekeeping', label: 'Housekeeping' },
  { value: 'helper', label: 'Helper' },
  { value: 'driver', label: 'Driver' },
  { value: 'office', label: 'Office staff' },
  { value: 'other', label: 'Other' },
];

type Relation = 'friend' | 'relative' | 'neighbour' | 'colleague' | 'other';
const RELATIONS: { value: Relation; label: string }[] = [
  { value: 'friend', label: 'Friend' },
  { value: 'relative', label: 'Relative' },
  { value: 'neighbour', label: 'Neighbour' },
  { value: 'colleague', label: 'Ex-colleague' },
  { value: 'other', label: 'Other' },
];

export function EmployeeReferenceScreen() {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [job, setJob] = useState<Job | null>(null);
  const [experience, setExperience] = useState('');
  const [area, setArea] = useState('');
  const [relation, setRelation] = useState<Relation | null>(null);
  const [notes, setNotes] = useState('');
  const [errors, setErrors] = useState<Errors>({});
  const [checked, setChecked] = useState(false);

  const edit = (key: string, apply: () => void) => {
    apply();
    setChecked(false);
    if (errors[key]) setErrors((e) => ({ ...e, [key]: undefined }));
  };

  function check() {
    const next: Errors = {
      name: nameError(name, "person's name"),
      phone: phoneError(phone),
      job: job ? undefined : 'Choose the work they are looking for.',
    };
    setErrors(next);
    setChecked(!hasErrors(next));
  }

  function clear() {
    setName('');
    setPhone('');
    setJob(null);
    setExperience('');
    setArea('');
    setRelation(null);
    setNotes('');
    setErrors({});
    setChecked(false);
  }

  return (
    <ScreenContainer edges={['bottom']} keyboardShouldPersistTaps="handled">
      <Text style={styles.intro}>Know someone who wants to work with us? Add their details.</Text>
      <Banner message={checked ? CHECKED_NOTE : PREVIEW_NOTE} variant={checked ? 'success' : 'permission'} />

      <TextField
        label="Person's name *"
        icon={<PersonIcon size={19} />}
        value={name}
        onChangeText={(t) => edit('name', () => setName(t))}
        error={errors.name}
        autoCapitalize="words"
        maxLength={100}
      />
      <TextField
        label="Phone number *"
        icon={<PhoneIcon size={19} />}
        value={phone}
        onChangeText={(t) => edit('phone', () => setPhone(digitsOnly(t)))}
        error={errors.phone}
        keyboardType="phone-pad"
        maxLength={10}
      />
      <PillSelect label="Work they are looking for *" options={JOBS} value={job} onChange={(v) => edit('job', () => setJob(v))} />
      {!!errors.job && <Text style={styles.error}>{errors.job}</Text>}
      <TextField
        label="Experience (years)"
        icon={<BriefcaseIcon size={19} />}
        value={experience}
        onChangeText={(t) => edit('experience', () => setExperience(t.replace(/\D/g, '').slice(0, 2)))}
        keyboardType="number-pad"
        maxLength={2}
        placeholder="0 if new to this work"
      />
      <TextField
        label="Area / city"
        icon={<PinIcon size={19} />}
        value={area}
        onChangeText={(t) => edit('area', () => setArea(t))}
        maxLength={100}
      />
      <PillSelect label="How do you know them?" options={RELATIONS} value={relation} onChange={(v) => edit('relation', () => setRelation(v))} />
      <TextField
        label="Notes"
        value={notes}
        onChangeText={(t) => edit('notes', () => setNotes(t))}
        multiline
        maxLength={500}
        style={styles.notes}
        placeholder="Anything the office should know"
      />

      <View style={styles.buttons}>
        <Button label="Check details" onPress={check} style={styles.button} />
        <Button label="Clear form" variant="ghost" onPress={clear} style={styles.button} />
      </View>
    </ScreenContainer>
  );
}

// ---------------------------------------------------------------- New lead

type CustomerType = 'home' | 'business';
const CUSTOMER_TYPES: { value: CustomerType; label: string }[] = [
  { value: 'home', label: 'Home' },
  { value: 'business', label: 'Business' },
];

export function NewLeadScreen() {
  const [type, setType] = useState<CustomerType>('business');
  const [name, setName] = useState('');
  const [business, setBusiness] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [need, setNeed] = useState('');
  const [notes, setNotes] = useState('');
  const [errors, setErrors] = useState<Errors>({});
  const [checked, setChecked] = useState(false);

  const edit = (key: string, apply: () => void) => {
    apply();
    setChecked(false);
    if (errors[key]) setErrors((e) => ({ ...e, [key]: undefined }));
  };

  function check() {
    const next: Errors = {
      name: nameError(name, "customer's name"),
      business: type === 'business' ? nameError(business, 'business name') : undefined,
      phone: phoneError(phone),
      address: address.trim().length >= 3 ? undefined : 'Enter the area or address.',
      need: need.trim().length >= 3 ? undefined : 'Say what the customer needs.',
    };
    setErrors(next);
    setChecked(!hasErrors(next));
  }

  function clear() {
    setType('business');
    setName('');
    setBusiness('');
    setPhone('');
    setAddress('');
    setNeed('');
    setNotes('');
    setErrors({});
    setChecked(false);
  }

  return (
    <ScreenContainer edges={['bottom']} keyboardShouldPersistTaps="handled">
      <Text style={styles.intro}>Met someone who needs our services? Add the customer here.</Text>
      <Banner message={checked ? CHECKED_NOTE : PREVIEW_NOTE} variant={checked ? 'success' : 'permission'} />

      <PillSelect
        label="Customer type"
        options={CUSTOMER_TYPES}
        value={type}
        onChange={(v) => edit('business', () => setType(v))}
      />
      <TextField
        label="Customer name *"
        icon={<PersonIcon size={19} />}
        value={name}
        onChangeText={(t) => edit('name', () => setName(t))}
        error={errors.name}
        autoCapitalize="words"
        maxLength={100}
      />
      {type === 'business' && (
        <TextField
          label="Business name *"
          icon={<BuildingIcon size={19} />}
          value={business}
          onChangeText={(t) => edit('business', () => setBusiness(t))}
          error={errors.business}
          autoCapitalize="words"
          maxLength={150}
        />
      )}
      <TextField
        label="Phone number *"
        icon={<PhoneIcon size={19} />}
        value={phone}
        onChangeText={(t) => edit('phone', () => setPhone(digitsOnly(t)))}
        error={errors.phone}
        keyboardType="phone-pad"
        maxLength={10}
      />
      <TextField
        label="Area / address *"
        icon={<PinIcon size={19} />}
        value={address}
        onChangeText={(t) => edit('address', () => setAddress(t))}
        error={errors.address}
        maxLength={255}
      />
      <TextField
        label="What do they need? *"
        value={need}
        onChangeText={(t) => edit('need', () => setNeed(t))}
        error={errors.need}
        maxLength={200}
        placeholder="e.g. pest control for an office"
      />
      <TextField
        label="Notes"
        value={notes}
        onChangeText={(t) => edit('notes', () => setNotes(t))}
        multiline
        maxLength={500}
        style={styles.notes}
        placeholder="Best time to call, who to ask for..."
      />

      <View style={styles.buttons}>
        <Button label="Check details" onPress={check} style={styles.button} />
        <Button label="Clear form" variant="ghost" onPress={clear} style={styles.button} />
      </View>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  intro: { ...typography.body, color: colors.textSecondary, marginBottom: spacing.md },
  error: { ...typography.caption, color: colors.danger, marginTop: -spacing.xs, marginBottom: spacing.sm },
  notes: { minHeight: 80, textAlignVertical: 'top' },
  buttons: { marginTop: spacing.md, gap: spacing.xs },
  button: { width: '100%' },
});
