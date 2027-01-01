import React, { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button } from './Button';
import { colors, radii, spacing, typography } from '../theme';

interface ReasonSheetProps {
  visible: boolean;
  title: string;
  description?: string;
  placeholder?: string;
  confirmLabel: string;
  /** A colour for the confirm button, e.g. green for Approve. */
  confirmColor?: string;
  /** Shortest accepted reason (trimmed). 0 = it may be left empty (the keyboard then waits for a tap). */
  minLength?: number;
  maxLength?: number;
  loading?: boolean;
  error?: string | null;
  onConfirm: (reason: string) => void;
  onCancel: () => void;
}

/**
 * A bottom sheet that asks why (Reject a service card, Send back a visit): a text box, Cancel and
 * a confirm button that stays off until a reason is written. Same look as ConfirmSheet.
 */
export function ReasonSheet({
  visible,
  title,
  description,
  placeholder = 'Write the reason',
  confirmLabel,
  confirmColor,
  minLength = 3,
  maxLength = 500,
  loading,
  error,
  onConfirm,
  onCancel,
}: ReasonSheetProps) {
  const insets = useSafeAreaInsets();
  const [reason, setReason] = useState('');
  useEffect(() => {
    if (visible) setReason('');
  }, [visible]);
  const ok = reason.trim().length >= minLength;

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={loading ? () => {} : onCancel}>
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <Pressable style={styles.overlay} onPress={loading ? undefined : onCancel}>
          <Pressable style={[styles.sheet, { paddingBottom: spacing.xl + insets.bottom }]} onPress={(e) => e.stopPropagation()}>
            <View style={styles.handle} />
            <Text style={styles.title}>{title}</Text>
            {!!description && <Text style={styles.description}>{description}</Text>}
            <TextInput
              style={styles.input}
              value={reason}
              onChangeText={setReason}
              placeholder={placeholder}
              placeholderTextColor={colors.textMuted}
              multiline
              maxLength={maxLength}
              editable={!loading}
              autoFocus={minLength > 0}
            />
            <Text style={styles.counter}>
              {reason.trim().length}/{maxLength}
            </Text>
            {!!error && <Text style={styles.error}>{error}</Text>}
            <View style={styles.actions}>
              <Button label="Cancel" variant="secondary" onPress={onCancel} disabled={loading} style={styles.action} />
              <Button label={confirmLabel} onPress={() => onConfirm(reason.trim())} disabled={!ok} loading={loading} style={[styles.action, !!confirmColor && { backgroundColor: confirmColor }]} />
            </View>
          </Pressable>
        </Pressable>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  overlay: { flex: 1, backgroundColor: colors.overlay, justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radii.xl,
    borderTopRightRadius: radii.xl,
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.sm,
  },
  handle: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: colors.border, marginBottom: spacing.md },
  title: { ...typography.subtitle, color: colors.textPrimary },
  description: { ...typography.body, color: colors.textSecondary, marginTop: spacing.xxs },
  input: {
    ...typography.body,
    color: colors.textPrimary,
    minHeight: 96,
    maxHeight: 180,
    textAlignVertical: 'top',
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
    padding: spacing.sm,
    marginTop: spacing.md,
  },
  counter: { ...typography.caption, color: colors.textMuted, alignSelf: 'flex-end', marginTop: spacing.xxs },
  error: { ...typography.caption, color: colors.dangerText, marginTop: spacing.xs },
  actions: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.lg },
  action: { flex: 1 },
});
