import React, { useRef, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { radii, spacing, touchTarget, typography } from '../../theme';
import { useCrmStyles, type CrmTheme } from '../theme';
import { CheckIcon, ChevronDownIcon } from './crmIcons';
import { IconTile } from './IconTile';
import type { Option } from '../types';

const factory = (t: CrmTheme) => ({
  container: { marginBottom: spacing.md },
  label: {
    ...typography.captionMedium,
    color: t.textSecondary,
    marginBottom: spacing.xxs,
  },
  labelStrong: { fontWeight: '700' as const, color: t.textPrimary },
  field: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    minHeight: touchTarget.minHeight,
    borderWidth: 1.5,
    borderColor: 'transparent',
    borderRadius: radii.lg,
    backgroundColor: t.surfaceAlt,
    paddingHorizontal: spacing.md,
  },
  fieldError: { borderColor: t.danger },
  fieldDisabled: { opacity: 0.55 },
  value: { flex: 1, ...typography.body, color: t.textPrimary },
  placeholder: { flex: 1, ...typography.body, color: t.textMuted },
  error: { ...typography.caption, color: t.dangerText, marginTop: spacing.xxs },
  backdrop: { flex: 1, backgroundColor: t.overlay, justifyContent: 'flex-end' as const },
  sheet: {
    backgroundColor: t.surface,
    borderTopLeftRadius: radii.xl,
    borderTopRightRadius: radii.xl,
    paddingTop: spacing.sm,
  },
  grabber: {
    alignSelf: 'center' as const,
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: t.border,
    marginBottom: spacing.sm,
  },
  sheetTitle: {
    ...typography.subtitle,
    color: t.textPrimary,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.sm,
  },
  option: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    minHeight: touchTarget.minHeight,
    paddingHorizontal: spacing.lg,
  },
  optionSelected: { backgroundColor: t.primarySoftBg },
  optionLabel: { flex: 1, ...typography.body, color: t.textPrimary },
  optionLabelSelected: { color: t.primary, fontWeight: '700' as const },
  fieldIcon: { marginRight: spacing.sm },
  fieldText: { flex: 1 },
  // compact: a medium-height field inside a card (e.g. the call screen's "Saved numbers").
  containerCompact: { marginBottom: spacing.xs },
  labelCompact: { ...typography.caption, marginBottom: 2 },
  fieldCompact: { minHeight: 34, borderRadius: radii.md, paddingHorizontal: spacing.sm },
  valueCompact: { ...typography.caption, fontSize: 14 },
  // inline: the list opens right under the field, in the page, instead of a sheet from the bottom.
  fieldOpen: { borderColor: t.primary, backgroundColor: t.surface },
  chevronOpen: { transform: [{ rotate: '180deg' }] },
  chevronBox: { width: 30, height: 30, borderRadius: 15, overflow: 'hidden' as const, alignItems: 'center' as const, justifyContent: 'center' as const },
  chevronBoxOpen: { backgroundColor: t.primarySoftBg },
  // A floating card under the field: soft rounded rows, a radio dot at the left, no hard lines.
  inlineList: {
    marginTop: spacing.xs,
    borderWidth: 1,
    borderColor: t.border,
    borderRadius: 18,
    backgroundColor: t.surface,
    padding: 6,
    overflow: 'hidden' as const,
    elevation: 8,
    shadowColor: '#0F172A',
    shadowOpacity: t.isDark ? 0.4 : 0.1,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 8 },
  },
  inlineOption: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: spacing.sm + 2,
    minHeight: 48,
    paddingHorizontal: spacing.sm + 2,
    borderRadius: 12,
  },
  inlineGap: { marginTop: 2 },
  inlinePressed: { backgroundColor: t.surfaceAlt },
  inlineSelected: { backgroundColor: t.primarySoftBg },
  radio: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 1.5,
    borderColor: t.border,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  radioOn: { borderColor: t.primary, backgroundColor: t.primary },
  inlineLabel: { flex: 1, ...typography.body, fontSize: 15, color: t.textPrimary },
  inlineLabelSelected: { color: t.primary, fontWeight: '700' as const },
});

/** Taller lists scroll inside the box rather than pushing the page this far down. */
const INLINE_MAX_HEIGHT = 300;

interface SelectFieldProps<T extends string> {
  label: string;
  placeholder: string;
  options: Option<T>[];
  value: T | null;
  onChange: (value: T) => void;
  error?: string | null;
  disabled?: boolean;
  /** Shown as the sheet title; defaults to the field label. */
  sheetTitle?: string;
  /** Drawn at the left of the field, like the icons in the text fields. */
  icon?: React.ReactNode;
  /** A smaller, medium-height field (default: the full-size form field). */
  compact?: boolean;
  /** Open the list right below the field, in the page (default: a sheet from the bottom). */
  inline?: boolean;
  /** A bold, dark label (default: the lighter grey one). */
  strongLabel?: boolean;
}

/** A dropdown that opens a bottom sheet - the touch-friendly way to pick from a list on a phone. */
export function SelectField<T extends string>({
  label,
  placeholder,
  options,
  value,
  onChange,
  error,
  disabled = false,
  sheetTitle,
  icon,
  compact = false,
  inline = false,
  strongLabel = false,
}: SelectFieldProps<T>) {
  const { styles, theme } = useCrmStyles(factory);
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const [open, setOpen] = useState(false);
  const selected = options.find((o) => o.value === value);
  const inlineOpen = inline && open;
  // The open list starts at the picked choice (one row above it), not at the top.
  const listRef = useRef<React.ElementRef<typeof ScrollView>>(null);

  return (
    <View style={[styles.container, compact && styles.containerCompact]}>
      <Text style={[styles.label, compact && styles.labelCompact, strongLabel && styles.labelStrong]}>{label}</Text>
      <Pressable
        onPress={() => !disabled && setOpen((o) => (inline ? !o : true))}
        accessibilityRole="button"
        accessibilityLabel={`${label}, ${selected ? selected.label : 'not selected'}`}
        accessibilityState={{ disabled, expanded: inline ? open : undefined }}
        style={[
          styles.field,
          compact && styles.fieldCompact,
          inlineOpen && styles.fieldOpen,
          !!error && styles.fieldError,
          disabled && styles.fieldDisabled,
        ]}
      >
        {!!icon && (
          <View style={styles.fieldIcon}>
            <IconTile icon={icon} />
          </View>
        )}
        <Text style={[selected ? styles.value : styles.placeholder, compact && styles.valueCompact, styles.fieldText]} numberOfLines={1}>
          {selected ? selected.label : placeholder}
        </Text>
        <View style={[inline && styles.chevronBox, inlineOpen && styles.chevronBoxOpen, inlineOpen && styles.chevronOpen]}>
          <ChevronDownIcon size={compact ? 16 : 18} color={inlineOpen ? theme.primary : theme.textMuted} />
        </View>
      </Pressable>

      {inlineOpen && (
        <View style={[styles.inlineList, { maxHeight: INLINE_MAX_HEIGHT }]}>
          <ScrollView ref={listRef} nestedScrollEnabled keyboardShouldPersistTaps="handled">
            {options.map((option, i) => {
              const isSelected = option.value === value;
              return (
                <Pressable
                  key={option.value}
                  onLayout={isSelected ? (e) => listRef.current?.scrollTo({ y: Math.max(0, e.nativeEvent.layout.y - 50), animated: false }) : undefined}
                  onPress={() => {
                    onChange(option.value);
                    setOpen(false);
                  }}
                  accessibilityRole="button"
                  accessibilityState={{ selected: isSelected }}
                  style={({ pressed }) => [
                    styles.inlineOption,
                    i > 0 && styles.inlineGap,
                    pressed && styles.inlinePressed,
                    isSelected && styles.inlineSelected,
                  ]}
                >
                  <View style={[styles.radio, isSelected && styles.radioOn]}>
                    {isSelected && <CheckIcon size={12} color={theme.textOnPrimary} />}
                  </View>
                  <Text style={[styles.inlineLabel, isSelected && styles.inlineLabelSelected]} numberOfLines={2}>
                    {option.label}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      )}
      {!!error && <Text style={styles.error}>{error}</Text>}

      <Modal visible={open && !inline} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <View style={styles.backdrop}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setOpen(false)}
            accessibilityRole="button"
            accessibilityLabel="Close"
          />
          <View style={[styles.sheet, { maxHeight: windowHeight * 0.7, paddingBottom: insets.bottom }]}>
            <View style={styles.grabber} />
            <Text style={styles.sheetTitle}>{sheetTitle ?? label}</Text>
            <ScrollView>
              {options.map((option) => {
                const isSelected = option.value === value;
                return (
                  <Pressable
                    key={option.value}
                    onPress={() => {
                      onChange(option.value);
                      setOpen(false);
                    }}
                    accessibilityRole="button"
                    accessibilityState={{ selected: isSelected }}
                    style={[styles.option, isSelected && styles.optionSelected]}
                  >
                    <Text style={[styles.optionLabel, isSelected && styles.optionLabelSelected]}>
                      {option.label}
                    </Text>
                    {isSelected && <CheckIcon size={20} color={theme.primary} />}
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </View>
  );
}
