import React, { forwardRef, useState } from 'react';
import { Text, TextInput, View, type StyleProp, type TextInputProps, type ViewStyle } from 'react-native';
import { radii, spacing, touchTarget, typography } from '../../theme';
import { useCrmStyles, type CrmTheme } from '../theme';
import { CheckIcon } from './crmIcons';
import { IconTile } from './IconTile';

const factory = (t: CrmTheme) => ({
  container: { marginBottom: spacing.md },
  label: {
    ...typography.captionMedium,
    color: t.textSecondary,
    marginBottom: spacing.xxs,
  },
  labelStrong: { fontWeight: '700' as const, color: t.textPrimary },
  row: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    minHeight: touchTarget.minHeight,
    borderWidth: 1.5,
    borderColor: 'transparent',
    borderRadius: radii.lg,
    backgroundColor: t.surfaceAlt,
    paddingHorizontal: spacing.md,
  },
  rowMultiline: {
    alignItems: 'flex-start' as const,
  },
  rowFocused: {
    borderColor: t.primary,
    backgroundColor: t.primarySoftBg,
  },
  rowError: { borderColor: t.danger },
  icon: { marginRight: spacing.sm },
  // Multi-line: the field grows downward, so the icon lines up with the first line of text
  // (the input's own top padding) instead of sitting against the top edge.
  iconMultiline: { marginTop: spacing.xs },
  accessory: { marginLeft: spacing.sm },
  prefix: {
    ...typography.bodyMedium,
    color: t.textSecondary,
    marginRight: spacing.xs,
  },
  tick: { marginLeft: spacing.sm },
  input: {
    flex: 1,
    ...typography.body,
    color: t.textPrimary,
    paddingVertical: spacing.sm,
  },
  inputMultiline: {
    minHeight: 96,
    textAlignVertical: 'top' as const,
  },
  hint: {
    ...typography.caption,
    color: t.textMuted,
    marginTop: spacing.xxs,
  },
  error: {
    ...typography.caption,
    color: t.dangerText,
    marginTop: spacing.xxs,
  },
});

interface CrmTextFieldProps extends TextInputProps {
  label?: string;
  error?: string | null;
  hint?: string;
  icon?: React.ReactNode;
  /** Something to show at the right end of the field (e.g. an Apply button). */
  accessory?: React.ReactNode;
  /** Fixed text shown before the input, e.g. "+91". */
  prefix?: string;
  /** Extra style for the field's box (e.g. a white, bordered box on a tinted page). */
  boxStyle?: StyleProp<ViewStyle>;
  /** Shows a green tick: the value has been checked and is good. */
  valid?: boolean;
  /** A bold, dark label (default: the lighter grey one). */
  strongLabel?: boolean;
}

export const CrmTextField = forwardRef<
  React.ComponentRef<typeof TextInput>,
  CrmTextFieldProps
>(function CrmTextFieldInner(
  {
    label,
    error,
    hint,
    icon,
    accessory,
    prefix,
    valid,
    strongLabel,
    boxStyle,
    style,
    multiline,
    ...inputProps
  },
  ref,
) {
  const { styles, theme } = useCrmStyles(factory);
  const [focused, setFocused] = useState(false);

  return (
    <View style={styles.container}>
      {!!label && <Text style={[styles.label, strongLabel && styles.labelStrong]}>{label}</Text>}
      <View
        style={[
          styles.row,
          multiline && styles.rowMultiline,
          boxStyle,
          focused && styles.rowFocused,
          !!error && styles.rowError,
        ]}
      >
        {!!icon && (
          <View style={[styles.icon, multiline && styles.iconMultiline]}>
            <IconTile icon={icon} />
          </View>
        )}
        {!!prefix && <Text style={styles.prefix}>{prefix}</Text>}
        <TextInput
          ref={ref}
          {...inputProps}
          multiline={multiline}
          placeholderTextColor={theme.textMuted}
          style={[styles.input, multiline && styles.inputMultiline, style]}
          onFocus={e => {
            setFocused(true);
            inputProps.onFocus?.(e);
          }}
          onBlur={e => {
            setFocused(false);
            inputProps.onBlur?.(e);
          }}
        />
        {!!valid && !error && (
          <View style={styles.tick} accessibilityLabel="Looks good">
            <CheckIcon size={18} color={theme.success} />
          </View>
        )}
        {!!accessory && <View style={styles.accessory}>{accessory}</View>}
      </View>
      {!!error && <Text style={styles.error}>{error}</Text>}
      {!error && !!hint && <Text style={styles.hint}>{hint}</Text>}
    </View>
  );
});
