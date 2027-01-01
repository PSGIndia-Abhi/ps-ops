import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Animated, Easing, Modal, Pressable, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { GlossyBadge } from '../components/GlossyBadge';
import { BrandLoaderOverlay } from '../components/BrandLoader';
import { CalendarIcon, CheckCircleIcon, ChevronRightIcon, ClockIcon, CloseIcon, DocumentIcon, EmailIcon, ExternalLinkIcon } from '../components/icons';
import { useCrmStyles, type CrmTheme } from '../crm/theme';
import { radii, spacing, typography } from '../theme';
import { openFile, openPdf, saveToDownloads, shareFile, sharePdf, WORD_MIME, type ContractType, type SentQuotationEmail } from './quotation';
import { errorMessage } from './ui';

// The quotation dialogs, in the app's own design instead of the plain Android alert: a card that
// pops in, a glossy coloured badge in a soft halo, a bold title, the client's name in a chip, and
// the choices as colourful round buttons.

/**
 * "Save quotation?" before a quotation is numbered and saved - with "One-time or AMC?", which is
 * saved with it and shown as a tag on the lead (not on the PDF).
 */
export function SendQuotationDialog({
  name,
  initial = null,
  fixed,
  onCancel,
  onSend,
}: {
  /** Already decided (from the quotation's billing): shown, not asked. */
  fixed?: ContractType;
  name: string;
  /** The choice already made (a quotation opened again to edit or duplicate). */
  initial?: ContractType | null;
  /** An edit: the quotation it came from is marked Cancelled - replaced. */
  replacing?: boolean;
  /** The lead is already a customer: it stays one. */
  customer?: boolean;
  onCancel: () => void;
  onSend: (contractType: ContractType) => void;
}) {
  const { styles, theme } = useCrmStyles(factory);
  const [kind, setKind] = useState<ContractType | null>(fixed ?? initial);
  return (
    <Card onClose={onCancel}>
      <Badge color={theme.primary} icon={<DocumentIcon size={24} color="#fff" />} />
      <Text style={styles.title}>Save & send quotation?</Text>
      <Text style={styles.kindLabel}>It is saved and emailed to the customer straight away, with you in copy.</Text>
      {!!name && <NameChip name={name} />}
      {fixed ? (
        <Text style={styles.kindLabel}>
          Saved as <Text style={styles.kindFixed}>{fixed === 'AMC' ? 'AMC' : 'One-time'}</Text>, from the billing under Price.
        </Text>
      ) : (
      <>
      <Text style={styles.kindLabel}>Is this for a one-time service or an AMC?</Text>
      <View style={styles.kindRow}>
        {(
          [
            { key: 'ONE_TIME', label: 'One-time', Icon: ClockIcon, color: theme.warning },
            { key: 'AMC', label: 'AMC', Icon: CalendarIcon, color: theme.accent },
          ] as const
        ).map((o) => {
          const on = kind === o.key;
          return (
            <Pressable key={o.key} onPress={() => setKind(o.key)} accessibilityRole="radio" accessibilityState={{ selected: on }} style={({ pressed }) => [styles.kind, on && styles.kindOn, pressed && styles.pressed]}>
              <View style={styles.kindTop}>
                <GlossyBadge color={o.color} size={32} icon={<o.Icon size={16} color="#fff" />} />
                <View style={[styles.radio, on && styles.radioOn]}>{on && <View style={styles.radioDot} />}</View>
              </View>
              <Text style={[styles.kindTitle, on && styles.kindTitleOn]}>{o.label}</Text>
            </Pressable>
          );
        })}
      </View>
      </>
      )}
      <View style={styles.row}>
        <Pressable onPress={onCancel} style={({ pressed }) => [styles.btn, styles.grow, styles.btnOutline, pressed && styles.pressed]} accessibilityRole="button">
          <Text style={styles.btnOutlineText}>Back</Text>
        </Pressable>
        <Pressable
          onPress={() => kind && onSend(kind)}
          disabled={!kind}
          style={({ pressed }) => [styles.btn, styles.grow, styles.btnPrimary, !kind && styles.btnDisabled, pressed && styles.pressed]}
          accessibilityRole="button"
          accessibilityState={{ disabled: !kind }}
        >
          <CheckCircleIcon size={16} color="#fff" />
          <Text style={styles.btnPrimaryText}>Save & Send</Text>
        </Pressable>
      </View>
    </Card>
  );
}

/**
 * What to do with a quotation's PDF: share it straight from the phone's share sheet (WhatsApp,
 * Gmail...), open it in the phone's PDF viewer, or save a copy to Downloads/BestServe. `saved` shows the "Quotation saved" tick, after one
 * was just sent. Only a failure is spelled out; a saved copy shows on the Save button itself.
 */
export function QuotationPdfDialog({
  name,
  saved = false,
  getFile,
  onOpened,
  onClose,
  onEdit,
  onDuplicate,
  getWordFile,
  title = 'Quotation PDF',
  shareMessage,
  sendEmail,
  emailed,
  onEmailed,
  emailResult,
}: {
  name: string;
  saved?: boolean;
  /** The heading (another document - e.g. an agreement - reuses this card). */
  title?: string;
  /** The message sent with the PDF when it is shared (default: "Quotation for <name> - Bestserve..."). */
  shareMessage?: string;
  /**
   * When given, an Email button: the server sends the quotation email to the lead straight away
   * (from info@bestserve.in, the user in CC) - nothing opens on the phone.
   */
  sendEmail?: () => Promise<SentQuotationEmail>;
  /** "Emailed 5 Dec, 3:40 PM · Ravi" when it was already emailed: the button becomes Resend and asks first. */
  emailed?: string;
  /** After an email went, so the list can show it. */
  onEmailed?: () => void;
  /** The email already sent with Save & Send (ok) or why it failed (Email then tries again). */
  emailResult?: { ok: boolean; text: string } | null;
  /** Downloads the PDF to the phone and returns its path. */
  getFile: () => Promise<string>;
  /** After the PDF opened in the viewer. */
  onOpened: () => void;
  onClose: () => void;
  /** Open it in the builder to save a replacement (only when allowed). */
  onEdit?: () => void;
  /** Open it in the builder to save a new quotation from its details. */
  onDuplicate?: () => void;
  /** Makes the same quotation as an editable Word file and returns its path (only when it can be made). */
  getWordFile?: () => Promise<string>;
}) {
  const { styles, theme } = useCrmStyles(factory);
  const [busy, setBusy] = useState<'' | 'share' | 'email' | 'open' | 'save' | 'wordShare' | 'wordOpen'>('');
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(emailResult ?? null);
  const [downloaded, setDownloaded] = useState(false);
  const [justSent, setJustSent] = useState(!!emailResult?.ok);
  const emailedLine = justSent ? 'Emailed just now' : emailed;

  // Email / Resend: the server sends it straight away - no file is needed on the phone.
  async function email() {
    if (busy || !sendEmail) return;
    setBusy('email');
    setResult(null);
    try {
      const sent = await sendEmail();
      setJustSent(true);
      onEmailed?.();
      setResult({ ok: true, text: `Sent to ${sent.to.join(', ')}` });
    } catch (err) {
      setResult({ ok: false, text: errorMessage(err, 'Could not send the email. Try again.') });
    }
    setBusy('');
  }

  async function run(kind: 'share' | 'open' | 'save') {
    if (busy) return;
    setBusy(kind);
    setResult(null);
    try {
      const file = await getFile();
      if (kind === 'share') {
        await sharePdf(file, shareMessage ?? (name ? `Quotation for ${name} - Bestserve Pest Management Pvt. Ltd.` : undefined));
        setBusy('');
        return;
      }
      if (kind === 'open') {
        await openPdf(file);
        setBusy('');
        onOpened();
        return;
      }
      await saveToDownloads(file);
      setDownloaded(true);
      // Saved: open it straight away so they see it (a phone without a PDF viewer keeps the saved copy).
      await openPdf(file).catch(() => setResult({ ok: false, text: 'Saved to Downloads. No app on this phone can open PDF files.' }));
    } catch (err) {
      const fallback = kind === 'share' ? 'Could not share the PDF. Try again.' : kind === 'open' ? 'Could not open the PDF. Try again.' : 'Could not save the PDF. Try again.';
      setResult({ ok: false, text: errorMessage(err, fallback) });
    }
    setBusy('');
  }

  // The quotation as a Word file: shared (WhatsApp, Gmail...) or opened in Word / WPS to edit.
  async function word(kind: 'wordShare' | 'wordOpen') {
    if (busy || !getWordFile) return;
    setBusy(kind);
    setResult(null);
    try {
      const file = await getWordFile();
      if (kind === 'wordShare') await shareFile(file, WORD_MIME, 'Share quotation', shareMessage ?? (name ? `Quotation for ${name} - Bestserve Pest Management Pvt. Ltd.` : undefined));
      else await openFile(file, WORD_MIME, 'No app on this phone can open Word files. Install Word or WPS Office, or use Share Word.');
    } catch (err) {
      setResult({ ok: false, text: errorMessage(err, 'Could not make the Word file. Try again.') });
    }
    setBusy('');
  }

  return (
    <Card onClose={busy ? () => undefined : onClose}>
      <Badge
        color={saved ? theme.success : theme.primary}
        icon={saved ? <CheckCircleIcon size={26} color="#fff" /> : <DocumentIcon size={24} color="#fff" />}
      />
      <Text style={styles.title}>{saved ? 'Quotation saved' : title}</Text>
      {!!name && <NameChip name={name} />}
      {!!sendEmail && !!emailedLine && !justSent && (
        <View style={styles.emailedRow}>
          <EmailIcon size={14} color={theme.successText} />
          <Text style={styles.emailedText} numberOfLines={2}>
            {emailedLine}
          </Text>
        </View>
      )}

      {/* Sent: a small one-line pill. A problem is spelled out; a saved copy shows on its own button. */}
      {!!result && result.ok && (
        <View style={styles.okPill}>
          <CheckCircleIcon size={15} color={theme.successText} />
          <Text style={styles.okPillText} numberOfLines={1} ellipsizeMode="middle">
            {result.text}
          </Text>
        </View>
      )}
      {!!result && !result.ok && (
        <View style={[styles.result, { backgroundColor: theme.dangerBg }]}>
          <Text style={[styles.resultText, { color: theme.dangerText }]}>{result.text}</Text>
        </View>
      )}

      <View style={styles.actions}>
        <ActionButton color={theme.success} Icon={ShareIcon} label="Share" busy={busy === 'share'} disabled={!!busy} onPress={() => run('share')} />
        {!!sendEmail && (
          <ActionButton
            color={justSent ? theme.success : '#DB4437'}
            Icon={justSent ? CheckCircleIcon : EmailIcon}
            label={busy === 'email' ? 'Sending' : justSent ? 'Sent' : emailed ? 'Resend' : 'Email'}
            busy={busy === 'email'}
            disabled={!!busy || justSent}
            onPress={email}
          />
        )}
        <ActionButton color={theme.primary} Icon={ExternalLinkIcon} label="Open" busy={busy === 'open'} disabled={!!busy} onPress={() => run('open')} />
        <ActionButton
          color={downloaded ? theme.success : theme.warning}
          Icon={downloaded ? CheckCircleIcon : DownloadIcon}
          label={downloaded ? 'Saved' : 'Save'}
          busy={busy === 'save'}
          disabled={!!busy || downloaded}
          onPress={() => run('save')}
        />
      </View>

      {/* More: the Word file (to edit in Word / WPS), Edit and Duplicate - one neat list */}
      {(!!getWordFile || !!onEdit || !!onDuplicate) && (
        <View style={styles.list}>
          {!!getWordFile && (
            <OptionRow
              icon={<Text style={styles.wordGlyph}>W</Text>}
              tile="#2B579A"
              solid
              title="Share as Word"
              trailing={<ShareIcon size={16} color={theme.textMuted} />}
              disabled={!!busy}
              onPress={() => word('wordShare')}
            />
          )}
          {!!getWordFile && (
            <OptionRow
              icon={<Text style={styles.wordGlyph}>W</Text>}
              tile="#2B579A"
              solid
              title="Open in Word"
              trailing={<ExternalLinkIcon size={16} color={theme.textMuted} />}
              disabled={!!busy}
              onPress={() => word('wordOpen')}
              divider
            />
          )}
          {!!onEdit && (
            <OptionRow
              icon={<EditIcon size={15} color="#D97706" />}
              tile="#FEF3C7"
              title="Edit quotation"
              disabled={!!busy}
              onPress={onEdit}
              divider={!!getWordFile}
            />
          )}
          {!!onDuplicate && (
            <OptionRow
              icon={<CopyIcon size={15} color="#7C3AED" />}
              tile="#F1EBFF"
              title="Revise"
              disabled={!!busy}
              onPress={onDuplicate}
              divider={!!getWordFile || !!onEdit}
            />
          )}
        </View>
      )}

      <Pressable onPress={onClose} disabled={!!busy} style={({ pressed }) => [styles.done, pressed && styles.pressed]} accessibilityRole="button">
        <Text style={styles.doneText}>Done</Text>
      </Pressable>
      {/* The branded loader while the file is fetched / made, or the email goes. */}
      <BrandLoaderOverlay
        visible={!!busy}
        message={busy === 'email' ? 'Sending the email' : busy === 'wordShare' || busy === 'wordOpen' ? 'Making the Word file' : 'Preparing the PDF'}
      />
    </Card>
  );
}

/** One row of the "more" list: a coloured icon tile, a title with a short line, and an arrow. */
function OptionRow({
  icon,
  tile,
  solid = false,
  title,
  trailing,
  disabled,
  onPress,
  divider = false,
}: {
  icon: React.ReactNode;
  tile: string;
  /** The tile is the solid colour (white glyph) rather than a light wash. */
  solid?: boolean;
  title: string;
  trailing?: React.ReactNode;
  disabled: boolean;
  onPress: () => void;
  divider?: boolean;
}) {
  const { styles, theme } = useCrmStyles(factory);
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={title}
      style={({ pressed }) => [styles.option, divider && styles.optionDivider, pressed && styles.optionPressed]}
    >
      <View style={[styles.optionTile, { backgroundColor: solid || !theme.isDark ? tile : 'rgba(255,255,255,0.08)' }, solid && styles.optionTileSolid]}>{icon}</View>
      <Text style={styles.optionTitle} numberOfLines={1}>
        {title}
      </Text>
      {trailing ?? <ChevronRightIcon size={16} color={theme.textMuted} />}
    </Pressable>
  );
}

/** One action: a glossy coloured round button with its name under it. */
function ActionButton({
  color,
  Icon,
  label,
  busy,
  disabled,
  onPress,
}: {
  color: string;
  Icon: React.ComponentType<{ size?: number; color: string }>;
  label: string;
  busy: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  const { styles } = useCrmStyles(factory);
  return (
    <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityLabel={label} style={({ pressed }) => [styles.action, pressed && styles.pressed]}>
      <GlossyBadge color={color} size={56} icon={busy ? <ActivityIndicator color="#fff" /> : <Icon size={22} color="#fff" />} />
      <Text style={styles.actionText}>{label}</Text>
    </Pressable>
  );
}

/** The glossy badge at the top of a dialog, in a soft halo of its colour. */
export function Badge({ color, icon }: { color: string; icon: React.ReactNode }) {
  const { styles } = useCrmStyles(factory);
  return (
    <View style={styles.halo}>
      <View style={[styles.haloFill, { backgroundColor: color }]} />
      <GlossyBadge color={color} size={58} icon={icon} />
    </View>
  );
}

export function Card({ onClose, children }: { onClose: () => void; children: React.ReactNode }) {
  const { styles, theme } = useCrmStyles(factory);
  const pop = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(pop, { toValue: 1, duration: 220, easing: Easing.out(Easing.back(1.4)), useNativeDriver: true }).start();
  }, [pop]);
  return (
    <Modal transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <Pressable style={styles.shade} onPress={onClose}>
        <Animated.View style={[styles.cardWrap, { opacity: pop, transform: [{ scale: pop.interpolate({ inputRange: [0, 1], outputRange: [0.92, 1] }) }] }]}>
          <Pressable style={styles.card} onPress={() => undefined}>
            <Pressable onPress={onClose} hitSlop={10} style={styles.close} accessibilityRole="button" accessibilityLabel="Close">
              <CloseIcon size={16} color={theme.textMuted} />
            </Pressable>
            {children}
          </Pressable>
        </Animated.View>
      </Pressable>
    </Modal>
  );
}

export function NameChip({ name }: { name: string }) {
  const { styles, theme } = useCrmStyles(factory);
  return (
    <View style={styles.chip}>
      <DocumentIcon size={13} color={theme.primary} />
      <Text style={styles.chipText} numberOfLines={2}>
        {name}
      </Text>
    </View>
  );
}

/** Arrow into a tray - same 24-grid line style as components/icons. */
function EditIcon({ size = 18, color }: { size?: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d="M4 20h4L19 9l-4-4L4 16v4ZM13.5 6.5l4 4" stroke={color} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

function CopyIcon({ size = 18, color }: { size?: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d="M9 9h10v11H9zM5 15V4h10" stroke={color} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

function ShareIcon({ size = 18, color }: { size?: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M18 8a3 3 0 1 0-2.83-4M6 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm12 6a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM8.6 13.5l6.8 4M15.4 6.5l-6.8 4"
        stroke={color}
        strokeWidth={1.8}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

function DownloadIcon({ size = 18, color }: { size?: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d="M12 4v11M7.5 10.5L12 15l4.5-4.5M5 19h14" stroke={color} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

const factory = (t: CrmTheme) => ({
  shade: { flex: 1, backgroundColor: 'rgba(15,23,42,0.55)', alignItems: 'center' as const, justifyContent: 'center' as const, padding: spacing.lg },
  cardWrap: { width: '100%' as const, maxWidth: 380 },
  card: {
    backgroundColor: t.surface,
    borderRadius: radii.xl + 6,
    paddingTop: spacing.xl,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.md,
    alignItems: 'center' as const,
    ...t.raisedShadow,
  },
  close: {
    position: 'absolute' as const,
    top: spacing.md,
    right: spacing.md,
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: t.surfaceAlt,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    zIndex: 2,
  },
  halo: { width: 84, height: 84, alignItems: 'center' as const, justifyContent: 'center' as const, marginBottom: spacing.sm },
  haloFill: { position: 'absolute' as const, width: 84, height: 84, borderRadius: 42, opacity: 0.14 },
  title: { ...typography.title, color: t.textPrimary, textAlign: 'center' as const },
  chip: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 6,
    marginTop: spacing.sm,
    backgroundColor: t.primarySoftBg,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    maxWidth: '100%' as const,
  },
  chipText: { ...typography.captionMedium, color: t.primary, textAlign: 'center' as const, flexShrink: 1 },
  result: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    gap: 6,
    alignSelf: 'stretch' as const,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    marginTop: spacing.md,
  },
  resultText: { ...typography.captionMedium, textAlign: 'center' as const, flexShrink: 1 },
  emailedRow: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 6, marginTop: spacing.sm, paddingHorizontal: spacing.sm },
  emailedText: { ...typography.captionMedium, color: t.successText, textAlign: 'center' as const, flexShrink: 1 },
  okPill: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 6,
    maxWidth: '100%' as const,
    marginTop: spacing.md,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: radii.pill,
    backgroundColor: t.successBg,
  },
  okPillText: { ...typography.captionMedium, color: t.successText, flexShrink: 1 },
  row: { flexDirection: 'row' as const, gap: spacing.sm, marginTop: spacing.lg, marginBottom: spacing.xs, alignSelf: 'stretch' as const },
  grow: { flex: 1 },
  actions: { flexDirection: 'row' as const, justifyContent: 'space-around' as const, alignSelf: 'stretch' as const, marginTop: spacing.lg },
  action: { alignItems: 'center' as const, gap: spacing.xs, minWidth: 64 },
  actionText: { ...typography.captionMedium, color: t.textPrimary },
  done: {
    alignSelf: 'stretch' as const,
    minHeight: 44,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    marginTop: spacing.md,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: t.border,
    backgroundColor: t.surface,
  },
  doneText: { ...typography.button, color: t.textPrimary },
  // The "more" list: rows in one bordered card
  list: { alignSelf: 'stretch' as const, marginTop: spacing.md, borderRadius: radii.lg, borderWidth: 1, borderColor: t.border, backgroundColor: t.surface, overflow: 'hidden' as const },
  option: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 10, paddingHorizontal: 12, paddingVertical: 8 },
  optionDivider: { borderTopWidth: 1, borderTopColor: t.border },
  optionPressed: { backgroundColor: t.surfaceAlt },
  optionTile: { width: 30, height: 30, borderRadius: 8, alignItems: 'center' as const, justifyContent: 'center' as const },
  optionTileSolid: { borderRadius: 8 },
  optionTitle: { flex: 1, ...typography.bodyMedium, fontSize: 14, fontWeight: '700' as const, color: t.textPrimary },
  wordGlyph: { fontSize: 14, fontWeight: '900' as const, color: '#FFFFFF', letterSpacing: -0.5 },
  btn: { minHeight: 50, borderRadius: radii.lg, flexDirection: 'row' as const, alignItems: 'center' as const, justifyContent: 'center' as const, gap: 8 },
  btnPrimary: { backgroundColor: t.primary },
  btnDisabled: { opacity: 0.45 },
  // One-time or AMC on "Save quotation?"
  kindLabel: { ...typography.captionMedium, color: t.textPrimary, alignSelf: 'stretch' as const, marginTop: spacing.md, marginBottom: spacing.xs },
  kindFixed: { fontWeight: '800' as const, color: t.primary },
  kindRow: { flexDirection: 'row' as const, gap: spacing.sm, alignSelf: 'stretch' as const, marginBottom: spacing.md },
  kind: { flex: 1, padding: spacing.sm, borderRadius: radii.lg, borderWidth: 1.5, borderColor: t.border, gap: 2 },
  kindOn: { borderColor: t.primary, backgroundColor: t.primarySoftBg },
  kindTop: { flexDirection: 'row' as const, alignItems: 'center' as const, justifyContent: 'space-between' as const, marginBottom: spacing.xs },
  radio: { width: 20, height: 20, borderRadius: 10, borderWidth: 2, borderColor: t.border, alignItems: 'center' as const, justifyContent: 'center' as const },
  radioOn: { borderColor: t.primary },
  radioDot: { width: 9, height: 9, borderRadius: 5, backgroundColor: t.primary },
  kindTitle: { ...typography.bodyMedium, color: t.textPrimary },
  kindTitleOn: { color: t.primary },
  btnPrimaryText: { ...typography.button, color: '#fff' },
  btnOutline: { borderWidth: 1.5, borderColor: t.border, backgroundColor: t.surface },
  btnOutlineText: { ...typography.button, color: t.textPrimary },
  pressed: { opacity: 0.75 },
});
