import React, { useCallback, useEffect, useState } from 'react';
import { Linking, Pressable, Text, View } from 'react-native';
import { appAlert } from '../AppDialog';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import {
  AlertCircleIcon,
  AlertTriangleIcon,
  BellIcon,
  BriefcaseIcon,
  BuildingIcon,
  CalendarIcon,
  CheckCircleIcon,
  ChevronRightIcon,
  ClockIcon,
  CloseIcon,
  DocumentIcon,
  EmailIcon,
  PersonIcon,
  PhoneIcon,
  PinIcon,
  SendIcon,
  SparkleIcon,
  TagIcon,
  UploadIcon,
  UsersIcon,
} from '../../components/icons';
import { GlossyBadge } from '../../components/GlossyBadge';
import { crmApi } from '../../api';
import { useAuth } from '../../auth/AuthContext';
import { formatINR, formatLeadWhen } from '../../crm/format';
import { industryLabel, useIndustryTypes } from '../../crm/industryTypes';
import { leadMapUrl, whatsappUrl } from '../../crm/leadHelpers';
import { usePricingMaster } from '../../crm/pricing';
import { pincodeIn, siteArea } from '../../crm/validation';
import { leadSourceLabel } from '../../crm/leadSources';
import { useLeads } from '../../crm/LeadsContext';
import { softTint, useCrmStyles, type CrmTheme } from '../../crm/theme';
import type { Lead as CrmLead } from '../../crm/types';
import { WhatsAppIcon } from '../../crm/ui/crmIcons';
import { CrmEmptyState, CrmErrorBanner, CrmScreen, NoticeBanner } from '../../crm/ui/CrmScreen';
import { ServerLeadPhotos } from '../../crm/ui/LeadPhotos';
import { toneColors, type Tone } from '../../crm/ui/StatusBadge';
import { fmtDateShort, fmtTime, initials } from '../../tasks/format';
import { formatDate, formatTime, isToday } from '../../utils/date';
import { radii, spacing, typography } from '../../theme';
import * as api from '../api';
import type { LeadRootStackParamList, LeadStackParamList } from '../navigation';
import { SiteVisitsCard } from '../SiteVisitsCard';
import { ClosingDateField } from '../../crm/ui/ClosingDateField';
import { needsQuotation, TEMPERATURE_LABEL } from '../Temperature';
import { actionLabel, isCold, isConvertedStage, isOwnLead, isTerminal, leadActions, leadStatus, type LeadAction } from '../stage';
import type { PipelineLead, PipelineStage, TimelineEntry } from '../types';
import { errorMessage, GradientFill, meetingWhen, personTone, useLoad, useMe, LeadButton, LeadTopBar as TopBar, LeadScreen } from '../ui';
import { LeadPageSkeleton, RowListSkeleton } from '../skeletons';

const HISTORY_PREVIEW = 5;
const WHATSAPP = '#25D366';

/** The day an activity entry falls on: "Today", "Yesterday" or "Oct 29". */
function dayLabel(at: string): string {
  if (isToday(at)) return 'Today';
  const d = new Date(at);
  const y = new Date();
  y.setDate(y.getDate() - 1);
  if (d.getFullYear() === y.getFullYear() && d.getMonth() === y.getMonth() && d.getDate() === y.getDate()) return 'Yesterday';
  return formatDate(at);
}

const factory = (t: CrmTheme) => ({
  body: { paddingHorizontal: spacing.md, paddingTop: spacing.xs, paddingBottom: spacing.xxl, gap: spacing.md },
  sectionRow: { flexDirection: 'row' as const, alignItems: 'center' as const, justifyContent: 'space-between' as const, marginLeft: 4, marginBottom: -4 },
  sectionLabel: { ...typography.overline, fontSize: 11, letterSpacing: 0.8, color: t.textMuted },
  remindBtn: { width: 36, height: 36, borderRadius: 18, alignItems: 'center' as const, justifyContent: 'center' as const, backgroundColor: softTint(t, '#F59E0B', '#FEF3C7'), borderWidth: 1, borderColor: t.isDark ? 'rgba(245,158,11,0.35)' : '#FDE68A' },
  section: { ...typography.overline, fontSize: 11, letterSpacing: 0.8, color: t.textMuted, marginLeft: 4, marginBottom: -spacing.xs },
  card: { backgroundColor: t.surface, borderRadius: 20, borderWidth: 1, borderColor: t.border, ...t.cardShadow },
  hero: { padding: 14, overflow: 'hidden' as const, borderColor: t.isDark ? t.border : '#D9E4FB' },
  pressed: { opacity: 0.85 },
  busy: { opacity: 0.5 },
  flex1: { flex: 1 },

  // Who it is: icon tile, company, stage (+ One-time / AMC)
  heroTop: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 12 },
  avatar: { width: 48, height: 48, borderRadius: 14, backgroundColor: t.surface, borderWidth: 1, borderColor: t.isDark ? t.border : '#D9E4FB', alignItems: 'center' as const, justifyContent: 'center' as const },
  company: { fontSize: 20, lineHeight: 25, fontWeight: '800' as const, color: t.textPrimary },
  moneyBox: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'space-between' as const,
    marginTop: 14,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: t.isDark ? t.border : '#D9E4FB',
    backgroundColor: t.surface,
  },
  moneyLabel: { fontSize: 11, fontWeight: '800' as const, letterSpacing: 0.8, color: t.textMuted },
  money: { fontSize: 20, lineHeight: 25, fontWeight: '800' as const, color: t.textPrimary },
  heroTagged: { paddingTop: 22 },
  cornerTag: {
    position: 'absolute' as const,
    top: 0,
    right: 0,
    zIndex: 1,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderBottomLeftRadius: 10,
  },
  cornerAmc: { backgroundColor: '#EA580C' },
  cornerOnce: { backgroundColor: '#0D9488' },
  cornerDot: { width: 5, height: 5, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.85)' },
  cornerText: { fontSize: 10, fontWeight: '800' as const, letterSpacing: 0.8, color: '#FFFFFF' },
  statusRow: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 6 },
  statusDot: { width: 8, height: 8, borderRadius: 4 },
  statusText: { fontSize: 13, fontWeight: '800' as const },

  // How far it has come (and the money)
  journeyTop: { flexDirection: 'row' as const, alignItems: 'center' as const, justifyContent: 'space-between' as const, gap: spacing.sm, marginTop: 16 },
  bar: { flexDirection: 'row' as const, gap: 4, marginTop: 6 },
  seg: { flex: 1, height: 4, borderRadius: 2, backgroundColor: t.isDark ? t.border : '#D9E4FB' },
  segClosed: { backgroundColor: t.danger },

  // Reach them: icon-over-label buttons in one row
  reach: { flexDirection: 'row' as const, gap: spacing.sm, marginTop: 14 },
  reachBtn: {
    flex: 1,
    height: 56,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    gap: 4,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: t.isDark ? t.border : '#D9E4FB',
    backgroundColor: t.surface,
  },
  reachLabel: { ...typography.caption, fontSize: 12, fontWeight: '700' as const, color: t.textPrimary },

  // Who has it (sales managers)
  owner: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing.sm, marginTop: spacing.md, paddingTop: spacing.md, borderTopWidth: 1, borderTopColor: t.border },
  ownerAvatar: { width: 36, height: 36, borderRadius: 18, alignItems: 'center' as const, justifyContent: 'center' as const },
  ownerInitials: { ...typography.caption, fontWeight: '800' as const },
  ownerName: { ...typography.bodyMedium, color: t.textPrimary },
  ownerSub: { ...typography.caption, fontSize: 11, color: t.textMuted },
  ownerBtn: { height: 32, paddingHorizontal: spacing.md, borderRadius: radii.pill, backgroundColor: t.primarySoftBg, alignItems: 'center' as const, justifyContent: 'center' as const },
  ownerBtnText: { ...typography.captionMedium, color: t.primary },

  // The open meeting
  meet: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing.sm, backgroundColor: t.primarySoftBg, borderRadius: 16, padding: 12 },
  meetIcon: { width: 40, height: 40, borderRadius: 12, backgroundColor: t.primary, alignItems: 'center' as const, justifyContent: 'center' as const },
  meetKicker: { ...typography.overline, fontSize: 10, color: t.primary },
  meetWhen: { ...typography.bodyMedium, color: t.textPrimary, marginTop: 1 },
  meetOpen: { ...typography.captionMedium, color: t.primary },

  // The recommended next step
  primary: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 12, borderRadius: 16, paddingVertical: 12, paddingHorizontal: 14, backgroundColor: t.primary },
  primaryIcon: { width: 40, height: 40, borderRadius: 12, backgroundColor: 'rgba(255,255,255,0.2)', alignItems: 'center' as const, justifyContent: 'center' as const },
  primaryKicker: { ...typography.overline, fontSize: 10, color: 'rgba(255,255,255,0.8)' },
  primaryTitle: { fontSize: 17, lineHeight: 22, fontWeight: '800' as const, color: '#FFFFFF', marginTop: 1 },
  primaryHint: { ...typography.caption, fontSize: 12, lineHeight: 16, color: 'rgba(255,255,255,0.88)', marginTop: 2 },
  primaryArrow: { width: 32, height: 32, borderRadius: 16, backgroundColor: 'rgba(255,255,255,0.2)', alignItems: 'center' as const, justifyContent: 'center' as const },

  // Every other step: one list card
  row: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 12, paddingHorizontal: spacing.md, paddingVertical: 10, minHeight: 58 },
  rowDivider: { height: 1, backgroundColor: t.border, marginLeft: spacing.md + 38 + 12 },
  grid: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, justifyContent: 'space-between' as const, rowGap: spacing.sm, marginBottom: spacing.lg },
  tile: {
    width: '48.6%' as const,
    minHeight: 58,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 10,
    paddingHorizontal: 10,
    paddingVertical: 9,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: t.border,
    backgroundColor: t.surface,
    ...t.cardShadow,
  },
  tileIcon: { width: 38, height: 38, borderRadius: 11, backgroundColor: t.isDark ? 'rgba(255,255,255,0.08)' : '#FFFFFF', alignItems: 'center' as const, justifyContent: 'center' as const },
  tileTitle: { flex: 1, ...typography.caption, fontSize: 13.5, lineHeight: 18, fontWeight: '700' as const, color: t.textPrimary },
  rowIcon: { width: 38, height: 38, borderRadius: 11, backgroundColor: t.primarySoftBg, alignItems: 'center' as const, justifyContent: 'center' as const },
  rowTitle: { ...typography.bodyMedium, fontWeight: '600' as const, color: t.textPrimary },
  rowHint: { ...typography.caption, fontSize: 12, color: t.textMuted, marginTop: 1 },
  count: { minWidth: 22, height: 22, paddingHorizontal: 6, borderRadius: 11, backgroundColor: t.primarySoftBg, alignItems: 'center' as const, justifyContent: 'center' as const },
  countText: { ...typography.captionMedium, fontSize: 12, color: t.primary },
  // Expected closing date (Hot / Warm / Cold)
  closing: { padding: spacing.md, gap: spacing.sm },
  closingHead: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 12 },
  closingButtons: { flexDirection: 'row' as const, gap: spacing.sm },
  waiting: { ...typography.body, color: t.textSecondary, textAlign: 'center' as const, padding: spacing.lg },

  // One-time / AMC not set (customers converted before it was asked)
  typeCard: { borderWidth: 1.5, borderColor: t.warning, padding: spacing.md, gap: spacing.md },
  typeHead: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing.md },
  typeIcon: { width: 40, height: 40, borderRadius: 20, alignItems: 'center' as const, justifyContent: 'center' as const, backgroundColor: t.warningBg },
  typeTitle: { ...typography.bodyMedium, color: t.textPrimary },
  typeSub: { ...typography.caption, color: t.textMuted, marginTop: 1 },
  typeRow: { flexDirection: 'row' as const, gap: spacing.sm },
  typeBtn: {
    flex: 1,
    minHeight: 50,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    gap: spacing.sm,
    borderRadius: radii.lg,
    borderWidth: 1.5,
    borderColor: t.border,
  },
  typeBtnText: { ...typography.bodyMedium, color: t.textPrimary },

  // Activity / Details / Visits: one card with a segmented switch
  tabs: { flexDirection: 'row' as const, margin: 6, padding: 4, borderRadius: 14, backgroundColor: t.surfaceAlt },
  tab: { flex: 1, height: 38, borderRadius: 11, flexDirection: 'row' as const, alignItems: 'center' as const, justifyContent: 'center' as const, gap: 6 },
  tabOn: { backgroundColor: t.surface, ...t.cardShadow },
  tabText: { ...typography.captionMedium, fontSize: 13, color: t.textSecondary },
  tabTextOn: { color: t.primary, fontWeight: '800' as const },
  tabCount: { minWidth: 18, height: 18, paddingHorizontal: 5, borderRadius: 9, backgroundColor: t.border, alignItems: 'center' as const, justifyContent: 'center' as const },
  tabCountOn: { backgroundColor: t.primarySoftBg },
  tabCountText: { fontSize: 10.5, fontWeight: '800' as const, color: t.textSecondary },
  tabCountTextOn: { color: t.primary },
  tabBody: { paddingHorizontal: spacing.md, paddingBottom: spacing.md },
  empty: { ...typography.caption, color: t.textMuted, textAlign: 'center' as const, paddingVertical: spacing.lg },

  // Details
  infoRow: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 12, paddingVertical: 10 },
  infoDivider: { borderTopWidth: 1, borderTopColor: t.border },
  infoIcon: { width: 34, height: 34, borderRadius: 11, backgroundColor: t.primarySoftBg, alignItems: 'center' as const, justifyContent: 'center' as const },
  infoLabel: { ...typography.caption, fontSize: 11, color: t.textMuted },
  infoValue: { ...typography.bodyMedium, color: t.textPrimary, marginTop: 1 },
  infoLink: { color: t.primary },
  infoEmpty: { ...typography.body, color: t.textMuted, fontStyle: 'italic' as const },
  subBlock: { borderTopWidth: 1, borderTopColor: t.border, paddingTop: spacing.sm, paddingBottom: spacing.xs },
  subTitle: { ...typography.caption, fontSize: 11, color: t.textMuted, marginBottom: 4 },
  notes: { ...typography.body, color: t.textSecondary, lineHeight: 21 },

  // Activity: grouped by day, a coloured icon on a rail, title and time, the note in a soft box
  day: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing.sm, marginTop: spacing.xs, marginBottom: spacing.sm },
  dayText: { ...typography.overline, fontSize: 10, color: t.textSecondary },
  dayLine: { flex: 1, height: 1, backgroundColor: t.border },
  entry: { flexDirection: 'row' as const, gap: spacing.sm + 2 },
  entryRail: { alignItems: 'center' as const, width: 30 },
  entryIcon: { width: 30, height: 30, borderRadius: 15, alignItems: 'center' as const, justifyContent: 'center' as const },
  entryLine: { flex: 1, width: 2, borderRadius: 1, backgroundColor: t.border, marginVertical: 3 },
  entryBody: { flex: 1, paddingBottom: spacing.md },
  entryTop: { flexDirection: 'row' as const, alignItems: 'flex-start' as const, gap: spacing.sm },
  entryTitle: { ...typography.bodyMedium, color: t.textPrimary, flex: 1 },
  entryTime: { ...typography.caption, color: t.textMuted, marginTop: 2 },
  entryNote: {
    ...typography.caption,
    color: t.textSecondary,
    lineHeight: 18,
    marginTop: spacing.xs,
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: spacing.xs + 2,
    borderRadius: radii.md,
    backgroundColor: t.surfaceAlt,
  },
  entryBy: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 4, marginTop: spacing.xs },
  entryByText: { ...typography.caption, color: t.textMuted },
  showAll: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    gap: 4,
    alignSelf: 'center' as const,
    minHeight: 36,
    paddingHorizontal: spacing.md,
    borderRadius: radii.pill,
    backgroundColor: t.primarySoftBg,
  },
  showAllText: { ...typography.captionMedium, color: t.primary },
  chevDown: { transform: [{ rotate: '90deg' }] },
  chevUp: { transform: [{ rotate: '-90deg' }] },
});

type IconFn = (c: string) => React.ReactNode;

const ACTION_META: Record<LeadAction, { title: string; hint: string; tone: Tone; icon: IconFn }> = {
  claim: { title: 'Start Verification', hint: 'Take this lead to call and verify', tone: 'info', icon: (c) => <PersonIcon size={20} color={c} /> },
  call: { title: 'Log a Call', hint: 'Save how the call went', tone: 'info', icon: (c) => <PhoneIcon size={20} color={c} /> },
  genuine: { title: 'Mark as Genuine', hint: 'Qualified - ready for a sales follow-up', tone: 'success', icon: (c) => <CheckCircleIcon size={20} color={c} /> },
  needInfo: { title: 'Need More Info', hint: 'Keep it open and call again later', tone: 'warning', icon: (c) => <AlertCircleIcon size={20} color={c} /> },
  meeting: { title: 'Follow-up', hint: 'Pick the sales person and the time', tone: 'accent', icon: (c) => <ClockIcon size={20} color={c} /> },
  followUp: { title: 'Call back', hint: 'Set a reminder to get back to them', tone: 'warning', icon: (c) => <ClockIcon size={20} color={c} /> },
  quote: { title: 'Create Quotation', hint: 'Pick services, plan and price - the PDF is made for you', tone: 'accent', icon: (c) => <DocumentIcon size={20} color={c} /> },
  convert: { title: 'Convert to Customer', hint: 'Creates the customer record', tone: 'success', icon: (c) => <UsersIcon size={20} color={c} /> },
  lost: { title: 'Mark as Lost', hint: 'Close with a reason', tone: 'danger', icon: (c) => <CloseIcon size={20} color={c} /> },
  reject: { title: 'Reject Lead', hint: 'Not genuine - a reason is required', tone: 'danger', icon: (c) => <CloseIcon size={20} color={c} /> },
  feedback: { title: 'Feedback to Provider', hint: 'Visible to the lead provider', tone: 'neutral', icon: (c) => <SendIcon size={20} color={c} /> },
};

/** Each step tile's own light colour: background, border and icon. */
const TILE_TINT: Partial<Record<LeadAction, { bg: string; line: string; fg: string }>> = {
  call: { bg: '#ECFDF5', line: '#C9F0DE', fg: '#059669' },
  followUp: { bg: '#FFF7E6', line: '#FCE3B0', fg: '#D97706' },
  quote: { bg: '#EEF4FF', line: '#D6E4FF', fg: '#2563EB' },
  convert: { bg: '#F4EFFF', line: '#E2D6FD', fg: '#7C3AED' },
  meeting: { bg: '#FDF0F7', line: '#F8D4E8', fg: '#DB2777' },
  claim: { bg: '#E9FAF8', line: '#C3ECE7', fg: '#0D9488' },
  genuine: { bg: '#ECFDF5', line: '#C9F0DE', fg: '#059669' },
  needInfo: { bg: '#FFF7E6', line: '#FCE3B0', fg: '#D97706' },
  feedback: { bg: '#EEF0FF', line: '#D9DCFD', fg: '#4F46E5' },
  lost: { bg: '#FEF2F2', line: '#FAD4D4', fg: '#DC2626' },
  reject: { bg: '#FEF2F2', line: '#FAD4D4', fg: '#DC2626' },
};
const DEFAULT_TINT = { bg: '#EEF4FF', line: '#D6E4FF', fg: '#2563EB' };

/** The step a lead at this stage most likely needs next - shown as the big card. */
const RECOMMENDED: Partial<Record<PipelineStage, LeadAction[]>> = {
  NEW: ['claim', 'call'],
  TO_CALL: ['call'],
  NEED_MORE_INFO: ['call'],
  QUALIFIED: ['meeting'],
  MEETING_SCHEDULED: ['meeting', 'call'],
  VISIT_COMPLETED: ['quote'],
  QUOTATION_SENT: ['convert'],
};
const CLOSING: LeadAction[] = ['lost', 'reject'];

/** The road a commercial lead travels, for the progress bar. */
const JOURNEY: { label: string; stages: PipelineStage[] }[] = [
  { label: 'New', stages: ['NEW', 'TO_CALL', 'NEED_MORE_INFO'] },
  { label: 'Verified', stages: ['QUALIFIED'] },
  { label: 'Meeting', stages: ['MEETING_SCHEDULED'] },
  { label: 'Visited', stages: ['VISIT_COMPLETED'] },
  { label: 'Quoted', stages: ['QUOTATION_SENT'] },
  { label: 'Won', stages: ['WON', 'CONVERTED'] },
];

/** History rows in plain words. */
const HISTORY_META: Record<string, { title: string; tone: Tone; icon: IconFn }> = {
  CREATE: { title: 'Lead added', tone: 'info', icon: (c) => <SparkleIcon size={15} color={c} /> },
  ASSIGN_TELECALLER: { title: 'Picked up for verification', tone: 'info', icon: (c) => <PersonIcon size={15} color={c} /> },
  CALL_LOGGED: { title: 'Call logged', tone: 'info', icon: (c) => <PhoneIcon size={15} color={c} /> },
  QUALIFY: { title: 'Verified as genuine', tone: 'success', icon: (c) => <CheckCircleIcon size={15} color={c} /> },
  REJECT: { title: 'Marked not genuine', tone: 'danger', icon: (c) => <CloseIcon size={15} color={c} /> },
  MEETING_SCHEDULED: { title: 'Follow-up scheduled', tone: 'accent', icon: (c) => <CalendarIcon size={15} color={c} /> },
  MEETING_RESCHEDULED: { title: 'Follow-up moved', tone: 'accent', icon: (c) => <CalendarIcon size={15} color={c} /> },
  MEETING_CANCELLED: { title: 'Follow-up cancelled', tone: 'neutral', icon: (c) => <CloseIcon size={15} color={c} /> },
  VISIT_CHECK_IN: { title: 'Visit started', tone: 'accent', icon: (c) => <PinIcon size={15} color={c} /> },
  VISIT_COMPLETED: { title: 'Visit completed', tone: 'accent', icon: (c) => <PinIcon size={15} color={c} /> },
  FOLLOW_UP_SCHEDULED: { title: 'Call back set', tone: 'warning', icon: (c) => <ClockIcon size={15} color={c} /> },
  FOLLOW_UP_DELETED: { title: 'Call back cancelled', tone: 'neutral', icon: (c) => <CloseIcon size={15} color={c} /> },
  QUOTATION_SENT: { title: 'Quotation sent', tone: 'info', icon: (c) => <SendIcon size={14} color={c} /> },
  QUOTATION_EMAILED: { title: 'Quotation emailed to client', tone: 'success', icon: (c) => <EmailIcon size={15} color={c} /> },
  QUOTATION_ACCEPTED: { title: 'Quotation accepted by customer', tone: 'success', icon: (c) => <CheckCircleIcon size={15} color={c} /> },
  CUSTOMER_LINKED: { title: 'Added for an existing customer', tone: 'success', icon: (c) => <UsersIcon size={15} color={c} /> },
  QUOTATION_INFO_REQUESTED: { title: 'Customer asked for more info', tone: 'warning', icon: (c) => <AlertCircleIcon size={15} color={c} /> },
  CONVERTED: { title: 'Converted to customer', tone: 'success', icon: (c) => <UsersIcon size={15} color={c} /> },
  AGREEMENT_CREATED: { title: 'Agreement created', tone: 'accent', icon: (c) => <DocumentIcon size={15} color={c} /> },
  CONTRACT_TYPE_SET: { title: 'One-time / AMC set', tone: 'success', icon: (c) => <TagIcon size={15} color={c} /> },
  CONVERSION_DATE_CHANGED: { title: 'Conversion date changed', tone: 'success', icon: (c) => <CalendarIcon size={15} color={c} /> },
  CONVERSION_CREDIT_CHANGED: { title: 'Conversion counted for someone else', tone: 'success', icon: (c) => <UsersIcon size={15} color={c} /> },
  AGREEMENT_EMAILED: { title: 'Agreement emailed to customer', tone: 'success', icon: (c) => <EmailIcon size={15} color={c} /> },
  AGREEMENT_SIGNED: { title: 'Signed agreement uploaded', tone: 'success', icon: (c) => <UploadIcon size={15} color={c} /> },
  AGREEMENT_ACCEPTED: { title: 'Agreement accepted by customer', tone: 'success', icon: (c) => <CheckCircleIcon size={15} color={c} /> },
  AGREEMENT_INFO_REQUESTED: { title: 'Customer asked about the agreement', tone: 'warning', icon: (c) => <AlertCircleIcon size={15} color={c} /> },
  MARK_LOST: { title: 'Marked lost', tone: 'danger', icon: (c) => <CloseIcon size={15} color={c} /> },
  // Hot / Warm / Cold - the note says which ("Hot", "Warm (was Hot)", "Cleared (was Cold)"); see historyMeta.
  TEMPERATURE_SET: { title: 'Hot / Warm / Cold changed', tone: 'warning', icon: (c) => <SparkleIcon size={15} color={c} /> },
  CLOSING_DATE_SET: { title: 'Expected closing date set', tone: 'accent', icon: (c) => <CalendarIcon size={15} color={c} /> },
  FEEDBACK_SENT: { title: 'Feedback sent to provider', tone: 'neutral', icon: (c) => <SendIcon size={15} color={c} /> },
};

/** A TEMPERATURE_SET note ("Hot", "Warm (was Hot)", "Cleared (was Cold)") as a history row. */
function temperatureHistory(note: string): { title: string; tone: Tone; note: string } {
  const [now, was] = note.split(' (was ');
  const before = was ? `Was ${was.replace(/\)$/, '')}` : '';
  if (now === 'Cleared') return { title: 'Hot / Warm / Cold cleared', tone: 'neutral', note: before };
  return { title: `Marked ${now}`, tone: now === 'Hot' ? 'danger' : now === 'Warm' ? 'warning' : 'info', note: before };
}

const historyFallbackIcon: IconFn = (c) => <ClockIcon size={15} color={c} />;
/** A verification call that ended "need more information" (also a QUALIFY row - its note tells). */
const NEEDS_INFO_META = { title: 'Marked as need more information', tone: 'warning' as Tone, icon: historyFallbackIcon };

/** Server notes in plain words: dates read as dates, raw GPS as "location recorded". */
function humanNote(note: string): string {
  const text = note
    .replace(/\bat -?\d+\.\d+\s*,\s*-?\d+\.\d+/g, 'location recorded')
    .replace(/\b(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})(?::\d{2})?\b/g, (_m, d: string, t: string) => `${fmtDateShort(d)}, ${fmtTime(t)}`)
    .replace(/\bSubmitted by user #\d+\b/, '')
    .trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
}


type Tab = 'activity' | 'details' | 'visits';

/** One line of the Details tab: an icon, a label and the value (tappable to call / open maps). */
function InfoRow({ icon, label, value, first, onPress, empty }: { icon: React.ReactNode; label: string; value: string; first?: boolean; onPress?: () => void; empty?: boolean }) {
  const { styles } = useCrmStyles(factory);
  return (
    <Pressable onPress={onPress} disabled={!onPress} accessibilityRole={onPress ? 'button' : undefined} style={[styles.infoRow, !first && styles.infoDivider]}>
      <View style={styles.infoIcon}>{icon}</View>
      <View style={styles.flex1}>
        <Text style={styles.infoLabel}>{label}</Text>
        <Text style={[styles.infoValue, !!onPress && styles.infoLink, empty && styles.infoEmpty]}>{empty ? 'Not added' : value}</Text>
      </View>
    </Pressable>
  );
}

/** A contact button: icon over its label, so four of them still fit one row. */
function Reach({ icon, label, onPress }: { icon: React.ReactNode; label: string; onPress: () => void }) {
  const { styles } = useCrmStyles(factory);
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} style={({ pressed }) => [styles.reachBtn, pressed && styles.pressed]}>
      {icon}
      <Text style={styles.reachLabel}>{label}</Text>
    </Pressable>
  );
}

/**
 * The lead page - everything about one commercial lead on a single screen (it used to be two:
 * Lead details and Manage lead; both routes now open this). From the top: who it is and how far it
 * has come, buttons to reach them, Hot / Warm / Cold, the next step (big) with every other step in
 * one list, the customer's quotations / agreements, and a switch between Activity, Details and
 * Visits. A residential lead goes on to its own (CRM) page.
 */
/**
 * The expected closing date - what makes the lead Hot, Warm or Cold. A Cold lead gets no quotation
 * until a nearer date is given here.
 */
function ClosingDateCard({
  lead,
  canChange,
  onSaved,
}: {
  lead: PipelineLead;
  canChange: boolean;
  onSaved: (message: string, now: 'HOT' | 'WARM' | 'COLD' | null) => void;
}) {
  const { styles } = useCrmStyles(factory);
  const cold = isCold(lead);
  const [editing, setEditing] = useState(false);
  const [date, setDate] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const open = canChange && (cold || editing);
  const close = () => {
    setEditing(false);
    setDate('');
    setError(null);
  };
  const save = async () => {
    if (!date) return setError('Pick the new closing date.');
    setSaving(true);
    try {
      const now = await api.setClosingDate(lead.id, date);
      close();
      onSaved(
        now === 'COLD'
          ? 'Closing date saved. It is still far away, so the lead stays Cold.'
          : `The lead is ${now === 'HOT' ? 'Hot' : 'Warm'} now - the quotation can be made.`,
        now,
      );
    } catch (err) {
      setError(errorMessage(err, 'Could not save the closing date. Please try again.'));
    } finally {
      setSaving(false);
    }
  };
  return (
    <View style={[styles.card, styles.closing]} testID="closing-date-card">
      <View style={styles.closingHead}>
        <View style={styles.flex1}>
          <Text style={styles.rowHint}>Expected closing date</Text>
          <Text style={styles.rowTitle}>
            {lead.closingDate ? fmtDateShort(lead.closingDate) : 'Not added'}
            {lead.temperature ? `  ·  ${TEMPERATURE_LABEL[lead.temperature]}` : ''}
          </Text>
        </View>
        {canChange && !cold && !editing && (
          <Pressable onPress={() => setEditing(true)} accessibilityRole="button" hitSlop={6} style={({ pressed }) => [styles.ownerBtn, pressed && styles.pressed]}>
            <Text style={styles.ownerBtnText}>{lead.closingDate ? 'Change' : 'Add'}</Text>
          </Pressable>
        )}
      </View>
      {open && (
        <View>
          <ClosingDateField
            value={date}
            error={error}
            onChange={(d) => {
              setDate(d);
              setError(null);
            }}
          />
          <View style={styles.closingButtons}>
            {!cold && <LeadButton label="Cancel" variant="secondary" onPress={close} disabled={saving} style={styles.flex1} />}
            <LeadButton label="Save closing date" onPress={save} loading={saving} disabled={saving} style={styles.flex1} />
          </View>
        </View>
      )}
    </View>
  );
}

export function LeadWorkScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<LeadStackParamList>>();
  const { leadId } = useRoute<RouteProp<LeadStackParamList, 'LeadWork' | 'LeadDetail'>>().params;
  const { myId, myIdNum, persona } = useMe();
  const { user } = useAuth();
  const { replaceLead } = useLeads();
  const { styles, theme } = useCrmStyles(factory);
  const [busy, setBusy] = useState<LeadAction | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('details');
  const [showAllHistory, setShowAllHistory] = useState(false);
  useIndustryTypes();
  const manager = persona === 'sales_manager';

  // GET /api/crm/leads/:id twice over: the CRM shape has every field of the form (Details), the
  // pipeline shape the stage and who may act on it. Reloaded on every focus.
  const loader = useCallback(async () => {
    const [crm, lead] = await Promise.all([crmApi.getLead(leadId), api.getLead(leadId).catch(() => null)]);
    if (crm.leadType !== 'commercial') return { residential: true as const };
    if (!lead) throw new Error('Could not load this lead.');
    // The lead is what the screen needs; a failure in one of the extras must not hide it.
    const [timeline, quotations, conversion, openMeeting, agreements, visits, people] = await Promise.all([
      api.getTimeline(leadId).catch(() => []),
      api.getQuotations(leadId).catch(() => []),
      lead.stage === 'CONVERTED' ? api.getConversion(leadId).catch(() => null) : Promise.resolve(null),
      // A scheduled meeting turns "Schedule meeting" into "View meeting".
      api.openMeeting(leadId).catch(() => null),
      // A customer's service agreements - sales managers only.
      lead.stage === 'CONVERTED' && manager ? api.getAgreements(leadId).catch(() => null) : Promise.resolve(null),
      api.leadVisits(leadId).catch(() => [] as api.LeadVisit[]),
      manager ? api.leadAssignees().catch(() => []) : Promise.resolve([]),
    ]);
    return { residential: false as const, crm, lead, timeline, quotations, conversion, openMeeting, agreements, visits, people };
  }, [leadId, manager]);
  const { data, loading, refreshing, error, refresh, reload } = useLoad(loader, 'Could not load this lead.');

  // A residential lead has no pipeline: it opens on its own details page.
  const residential = !!data && data.residential;
  useEffect(() => {
    if (residential) (navigation as unknown as NativeStackNavigationProp<LeadRootStackParamList>).replace('CrmLeadDetail', { leadId });
  }, [residential, navigation, leadId]);

  const page = data && !data.residential ? data : null;
  const lead = page?.lead;
  const crm = page?.crm;

  const runInline = async (action: LeadAction, work: () => Promise<void>, done: string) => {
    setBusy(action);
    setActionError(null);
    try {
      await work();
      setNotice(done);
      reload();
    } catch (err) {
      setActionError(errorMessage(err, 'That did not go through. Please try again.'));
    } finally {
      setBusy(null);
    }
  };

  const onAction = (action: LeadAction, l: PipelineLead) => {
    const name = l.companyName;
    switch (action) {
      case 'claim':
        return runInline(action, () => api.claimLead(l.id, myIdNum), 'This lead is now yours to verify.');
      case 'genuine':
        return appAlert('Mark as genuine?', `${name} will be qualified and can be given to the sales team.`, [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Mark genuine', onPress: () => runInline(action, () => api.qualifyLead(l.id, 'GENUINE'), 'Lead marked as genuine.') },
        ], { tone: 'success', Icon: CheckCircleIcon });
      case 'needInfo':
        return runInline(action, () => api.qualifyLead(l.id, 'NEEDS_INFO'), 'Marked as needing more information.');
      case 'call':
        return navigation.navigate('LeadCall', {
          leadId: l.id,
          name,
          contact: l.contactPerson,
          stage: l.stage,
          canQualify: l.stage === 'TO_CALL' || l.stage === 'NEED_MORE_INFO',
        });
      case 'meeting':
        // One open meeting per lead: open it rather than offering a second one.
        if (page?.openMeeting) return navigation.navigate('LeadMeeting', { meetingId: page.openMeeting.id });
        return navigation.navigate('LeadMeetingNew', { leadId: l.id, name, address: l.address });
      case 'followUp':
        return navigation.navigate('LeadFollowUp', { leadId: l.id, name });
      case 'quote':
        // An open lead without services (it was Cold): complete it first, the quotation follows.
        if (!isConvertedStage(l.stage) && canEdit && !(crm?.servicesRequested ?? []).length) return edit(l.temperature === 'HOT' ? 'HOT' : 'WARM');
        return navigation.navigate('LeadQuoteBuild', { leadId: l.id, name });
      case 'convert':
        return navigation.navigate('LeadConvert', { leadId: l.id, name });
      case 'lost':
        return navigation.navigate('LeadClose', { leadId: l.id, name, mode: 'lost' });
      case 'reject':
        return navigation.navigate('LeadClose', { leadId: l.id, name, mode: 'reject' });
      case 'feedback':
        return navigation.navigate('LeadFeedback', { leadId: l.id, name });
    }
  };

  const open = (url: string, fail: string) => Linking.openURL(url).catch(() => setActionError(fail));

  // One-time or AMC - chosen at conversion, else the latest standing quotation's.
  const quotedType = page?.quotations.find((q) => q.status !== 'CANCELLED' && q.contractType)?.contractType ?? null;
  const contractType = page?.conversion?.contractType ?? lead?.contractType ?? quotedType;
  // A customer converted before One-time / AMC was asked: the sales manager sets it once.
  // Not asked for an existing customer (Existing > Customer): it is not counted in targets.
  const askType = !!page?.conversion && !page.conversion.existingCustomer && !contractType && manager;
  const setType = (kind: 'ONE_TIME' | 'AMC') => {
    const label = kind === 'AMC' ? 'AMC' : 'One-time';
    appAlert(`Set as ${label}?`, `It counts in the ${label} tab of the sales target from now on. It cannot be changed afterwards.`, [
      { text: 'Back', style: 'cancel' },
      {
        text: `Set ${label}`,
        onPress: async () => {
          setActionError(null);
          try {
            await api.setConversionContractType(leadId, kind);
            setNotice(`Set as ${label}.`);
            reload();
          } catch (err) {
            setActionError(errorMessage(err, 'Could not save. Please try again.'));
          }
        },
      },
    ], { tone: 'success', Icon: CheckCircleIcon });
  };
  // The saved conversion: its date (backdated by the MD / PA) and who it counts for.
  const conversion = page?.conversion ?? null;
  const convertedOn = conversion?.convertedAt ? conversion.convertedAt.slice(0, 10) : '';
  const backdated = !!conversion?.recordedAt && !!convertedOn && conversion.recordedAt.slice(0, 10) !== convertedOn;
  const canEditConversion = !!conversion && (api.canSetConversionDate(user?.role) || manager);
  // "Converted on" is for the heads of sales; a sales executive already sees it in Activity.
  const showConversion = !!conversion && lead?.stage === 'CONVERTED' && (manager || canEditConversion);
  const openMeeting = page?.openMeeting ?? null;
  // "Follow-up" is the (renamed) meeting: booked from Qualified on. Before that, and for customers,
  // the lead gets a "Call back" (the work-task follow-up) instead - never both.
  const baseActions = lead ? leadActions(lead, persona, myId) : [];
  const withMeeting: LeadAction[] = openMeeting && !baseActions.includes('meeting') ? ['meeting', ...baseActions] : baseActions;
  const actions: LeadAction[] = withMeeting.includes('meeting') ? withMeeting.filter((a) => a !== 'followUp') : withMeeting;
  // The follow-up (or the call back) is the big card whenever it is open to this person.
  const recommended = lead
    ? actions.includes('meeting')
      ? 'meeting'
      : actions.includes('followUp')
        ? 'followUp'
        : (RECOMMENDED[lead.stage] ?? []).find((a) => actions.includes(a)) ?? actions.find((a) => !CLOSING.includes(a))
    : undefined;
  /** An action's title and hint - "Follow-up" reads "View follow-up" once one is set. */
  const metaOf = (action: LeadAction) =>
    action === 'meeting' && openMeeting
      ? {
          ...ACTION_META.meeting,
          title: openMeeting.started ? 'Visit in progress' : 'View follow-up',
          hint: `${fmtDateShort(openMeeting.date)}${openMeeting.time ? `, ${fmtTime(openMeeting.time)}` : ''}`,
        }
      : ACTION_META[action];
  // Every other step - Mark as Lost / Reject last - two to a row under the big card.
  const others = [...actions.filter((a) => a !== recommended && !CLOSING.includes(a)), ...actions.filter((a) => CLOSING.includes(a))];

  const journeyIndex = lead ? JOURNEY.findIndex((s) => s.stages.includes(lead.stage)) : -1;
  const closedBadly = !!lead && isTerminal(lead.stage) && journeyIndex === -1;
  // The quotation the customer is looking at: the newest one that still stands.
  const latestQuote = page?.quotations.find((q) => q.status !== 'CANCELLED') ?? null;
  const history = page ? [...page.timeline].reverse() : [];
  const shownHistory = showAllHistory ? history : history.slice(0, HISTORY_PREVIEW);
  const visits = page?.visits ?? [];

  // Edit: until it is a customer - the sales manager or whoever added it or holds it (the server
  // checks the same); a customer only by the heads of sales.
  const converted = !!lead && (crm?.leadStatus === 'converted' || ['WON', 'CONVERTED'].includes(lead.stage));
  const canEdit = !!lead && (converted ? manager : manager || [lead.createdById, lead.salesEmployeeId, lead.telecallerId].some((id) => !!id && String(id) === myId));
  const edit = (warmed?: 'HOT' | 'WARM') => {
    if (!crm || !lead) return;
    // The edit form reads the lead from the CRM list: put this copy there first.
    replaceLead(crm);
    // Warmed up (it was Cold, without services): the form completes it, then on to the quotation if they make one.
    const thenQuote = !!warmed && leadActions({ ...lead, temperature: warmed }, persona, myId).includes('quote');
    (navigation as unknown as NativeStackNavigationProp<LeadRootStackParamList>).navigate('CrmNewCommercialLead', { editLeadId: crm.id, warmed, thenQuote });
  };

  if (!lead || !crm) {
    return (
      <LeadScreen edges={['top', 'bottom']}>
        <TopBar title="Lead" onBack={() => navigation.goBack()} />
        <View style={styles.body}>
          <CrmErrorBanner message={error} onRetry={reload} />
          {(loading || residential) && !error && (
            <>
              <LeadPageSkeleton />
              <RowListSkeleton count={2} />
            </>
          )}
          {!loading && !residential && !error && <CrmEmptyState title="Lead not found" subtitle="It may have been removed, or you no longer have access to it." />}
        </View>
      </LeadScreen>
    );
  }

  const name = lead.companyName || crm.companyName || crm.customerName;
  const contact = lead.contactPerson || crm.customerName;
  const phone = lead.phone || crm.phone;
  const hasPoint = typeof crm.latitude === 'number' && typeof crm.longitude === 'number';
  const openMaps = () => open(leadMapUrl(crm), 'No maps app found on this phone.');
  const value = isConvertedStage(lead.stage) && lead.amount > 0 ? { label: 'Deal value', amount: lead.amount } : latestQuote && latestQuote.total > 0 ? { label: 'Quoted', amount: latestQuote.total } : null;
  const closed = isTerminal(lead.stage);
  // A customer already: no "next step" block on the page.
  const isCustomer = isConvertedStage(lead.stage);
  // An open lead shows where the customer stands (quotation accepted, agreement sent / accepted).
  const status = leadStatus(lead);
  const stageTone = toneColors(theme, status.tone);

  // Who has it (sales managers).
  const holderId = lead.salesEmployeeId || lead.telecallerId;
  const holder = holderId ? page?.people.find((p) => String(p.id) === String(holderId)) : undefined;
  const holderTone = !holderId
    ? { fg: theme.textMuted, bg: theme.surfaceAlt }
    : holderId === myId
    ? { fg: theme.primary, bg: theme.primarySoftBg }
    : toneColors(theme, personTone(holder?.name ?? ''));

  return (
    <LeadScreen edges={['top', 'bottom']}>
      <TopBar title="Lead" onBack={() => navigation.goBack()} action={canEdit ? { label: 'Edit', onPress: () => edit() } : undefined} />
      <CrmScreen edges={[]} transparent refreshing={refreshing} onRefresh={refresh} contentStyle={styles.body}>
        <CrmErrorBanner message={error} onRetry={reload} />
        <CrmErrorBanner message={actionError} />
        <NoticeBanner message={notice} onDismiss={() => setNotice(null)} />

        {/* Who it is, how far it has come, and how to reach them - one compact card */}
        <View style={[styles.card, styles.hero, !!contractType && styles.heroTagged]}>
          <GradientFill from={theme.isDark ? '#18243D' : '#EAF1FF'} to={theme.isDark ? '#131C2E' : '#F8FAFF'} />
          {/* One-time / AMC: a tag on the corner, as on the lead list */}
          {!!contractType && (
            <View style={[styles.cornerTag, contractType === 'AMC' ? styles.cornerAmc : styles.cornerOnce]}>
              <View style={styles.cornerDot} />
              <Text style={styles.cornerText}>{contractType === 'AMC' ? 'AMC' : 'ONE-TIME'}</Text>
            </View>
          )}
          <View style={styles.heroTop}>
            <View style={styles.avatar}>
              <BuildingIcon size={22} color={theme.primary} />
            </View>
            <View style={styles.flex1}>
              <Text style={styles.company} numberOfLines={2}>
                {name}
              </Text>
            </View>
          </View>

          {/* The money on its own white strip, just above the status */}
          {!!value && (
            <View style={styles.moneyBox}>
              <Text style={styles.moneyLabel}>{value.label === 'Quoted' ? 'QUOTED AMOUNT' : 'DEAL VALUE'}</Text>
              <Text style={styles.money}>{formatINR(value.amount)}</Text>
            </View>
          )}

          {/* The status in its own colour (no box); the bar under it shows how far along the road it is */}
          <View style={styles.journeyTop}>
            <View style={styles.statusRow}>
              <View style={[styles.statusDot, { backgroundColor: stageTone.fg }]} />
              <Text style={[styles.statusText, { color: stageTone.fg }]}>{status.label}</Text>
            </View>
          </View>
          <View style={styles.bar}>
            {JOURNEY.map((step, i) => (
              <View key={step.label} style={[styles.seg, closedBadly ? styles.segClosed : i <= journeyIndex ? { backgroundColor: stageTone.fg } : null]} />
            ))}
          </View>

          {!!phone && (
            <View style={styles.reach}>
              <Reach icon={<PhoneIcon size={19} color={theme.primary} />} label="Call" onPress={() => open(`tel:${phone}`, 'This phone cannot place calls.')} />
              <Reach icon={<WhatsAppIcon size={19} color={WHATSAPP} />} label="WhatsApp" onPress={() => open(whatsappUrl(phone), 'Could not open WhatsApp on this phone.')} />
              {!!crm.email && <Reach icon={<EmailIcon size={19} color={theme.primary} />} label="Email" onPress={() => open(`mailto:${crm.email}`, 'No email app found on this phone.')} />}
              {(!!crm.location || hasPoint) && <Reach icon={<PinIcon size={19} color={theme.primary} />} label="Map" onPress={openMaps} />}
            </View>
          )}

          {manager && (
            <View style={styles.owner}>
              <View style={[styles.ownerAvatar, { backgroundColor: holderTone.bg }]}>
                {holderId ? (
                  <Text style={[styles.ownerInitials, { color: holderTone.fg }]}>{holderId === myId ? 'ME' : initials(holder?.name ?? '?')}</Text>
                ) : (
                  <PersonIcon size={17} color={theme.textMuted} />
                )}
              </View>
              <View style={styles.flex1}>
                <Text style={styles.ownerSub}>Assigned to</Text>
                <Text style={styles.ownerName} numberOfLines={1}>
                  {!holderId ? 'Not assigned yet' : holderId === myId ? 'You' : holder ? `${holder.name} · ${api.roleName(holder.role)}` : 'Someone else'}
                </Text>
              </View>
              {!closed && (
                <Pressable
                  onPress={() => navigation.navigate('LeadAssign', { leadId, name, salesId: lead.salesEmployeeId, telecallerId: lead.telecallerId })}
                  accessibilityRole="button"
                  hitSlop={6}
                  style={({ pressed }) => [styles.ownerBtn, pressed && styles.pressed]}
                >
                  <Text style={styles.ownerBtnText}>{holderId ? 'Reassign' : 'Assign'}</Text>
                </Pressable>
              )}
            </View>
          )}
        </View>

        {/* The customer's papers: conversion, agreements, quotations - one card */}
        {(showConversion || (!!page?.agreements && lead.stage === 'CONVERTED') || (page?.quotations.length ?? 0) > 0) && (
          <View style={styles.card}>
            {showConversion && !!conversion && (
              <Pressable
                onPress={() =>
                  navigation.navigate('LeadEditConversion', {
                    leadId,
                    name,
                    convertedOn,
                    creditedTo: conversion.creditedTo,
                    creditedToName: conversion.creditedToName,
                  })
                }
                disabled={!canEditConversion}
                accessibilityRole={canEditConversion ? 'button' : undefined}
                style={({ pressed }) => [styles.row, pressed && canEditConversion && styles.pressed]}
              >
                <View style={styles.rowIcon}>
                  <CheckCircleIcon size={19} color={theme.primary} />
                </View>
                <View style={styles.flex1}>
                  <Text style={styles.rowTitle}>
                    {conversion.existingCustomer ? 'Existing customer, added' : 'Converted on'} {fmtDateShort(convertedOn || null)}
                  </Text>
                  <Text style={styles.rowHint} numberOfLines={2}>
                    {[
                      conversion.existingCustomer ? 'Not counted as a new sale' : conversion.creditedToName ? `Counts for ${conversion.creditedToName}` : '',
                      backdated ? `entered ${fmtDateShort(conversion.recordedAt.slice(0, 10))}` : '',
                      canEditConversion ? 'tap to edit' : '',
                    ]
                      .filter(Boolean)
                      .join(' · ') || 'Converted to customer'}
                  </Text>
                </View>
                {canEditConversion && <ChevronRightIcon size={16} color={theme.textMuted} />}
              </Pressable>
            )}
            {!!page?.agreements && lead.stage === 'CONVERTED' && (
              <>
                {showConversion && <View style={styles.rowDivider} />}
                <Pressable onPress={() => navigation.navigate('LeadAgreements', { leadId, name })} accessibilityRole="button" style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
                  <View style={styles.rowIcon}>
                    <DocumentIcon size={19} color={theme.primary} />
                  </View>
                  <View style={styles.flex1}>
                    <Text style={styles.rowTitle}>Agreements</Text>
                    <Text style={styles.rowHint} numberOfLines={1}>
                      {page.agreements.agreements.length === 0 ? 'None yet - made on the web' : page.agreements.final ? 'Final agreement uploaded' : 'Final agreement not uploaded yet'}
                    </Text>
                  </View>
                  {page.agreements.agreements.length > 0 && (
                    <View style={styles.count}>
                      <Text style={styles.countText}>{page.agreements.agreements.length}</Text>
                    </View>
                  )}
                  <ChevronRightIcon size={16} color={theme.textMuted} />
                </Pressable>
              </>
            )}
            {!!page && page.quotations.length > 0 && (
              <>
                {(showConversion || (lead.stage === 'CONVERTED' && !!page.agreements)) && <View style={styles.rowDivider} />}
                <Pressable onPress={() => navigation.navigate('LeadQuotations', { leadId, name })} accessibilityRole="button" style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
                  <View style={styles.rowIcon}>
                    <DocumentIcon size={19} color={theme.primary} />
                  </View>
                  <View style={styles.flex1}>
                    <Text style={styles.rowTitle}>Quotations</Text>
                    <Text style={styles.rowHint} numberOfLines={1}>
                      {latestQuote
                        ? [`Latest: ${formatINR(latestQuote.total)}`, latestQuote.contractType ? (latestQuote.contractType === 'AMC' ? 'AMC' : 'One-time') : '', latestQuote.acceptedAt ? 'Accepted' : actionLabel(latestQuote.status)]
                            .filter(Boolean)
                            .join(' · ')
                        : 'All cancelled'}
                    </Text>
                  </View>
                  <View style={styles.count}>
                    <Text style={styles.countText}>{page.quotations.length}</Text>
                  </View>
                  <ChevronRightIcon size={16} color={theme.textMuted} />
                </Pressable>
              </>
            )}
          </View>
        )}

        {/* The meeting that is still open - only when the Next step card below does not already show it */}
        {!!openMeeting && (isCustomer || recommended !== 'meeting') && (
          <Pressable onPress={() => navigation.navigate('LeadMeeting', { meetingId: openMeeting.id })} accessibilityRole="button" style={({ pressed }) => [styles.meet, pressed && styles.pressed]}>
            <View style={styles.meetIcon}>
              <CalendarIcon size={20} color="#FFFFFF" />
            </View>
            <View style={styles.flex1}>
              <Text style={styles.meetKicker}>{openMeeting.started ? 'VISIT IN PROGRESS' : openMeeting.type === 'OFFICE' ? 'OFFICE FOLLOW-UP' : 'SITE VISIT'}</Text>
              <Text style={styles.meetWhen} numberOfLines={1}>
                {meetingWhen(openMeeting)}
                {openMeeting.salesName ? ` · ${openMeeting.salesName}` : ''}
              </Text>
            </View>
            <Text style={styles.meetOpen}>Open</Text>
            <ChevronRightIcon size={16} color={theme.primary} />
          </Pressable>
        )}

        {!closed && !isCustomer && (
          <ClosingDateCard
            lead={lead}
            canChange={manager || isOwnLead(lead, myId)}
            onSaved={(message, now) => {
              setNotice(message);
              reload();
              // Warm or Hot now and still without services (it was Cold): open its form to complete it.
              if (now && now !== 'COLD' && canEdit && !(crm.servicesRequested ?? []).length) edit(now);
              // Warm or Hot now, with services but no quotation yet: straight on to it, held until saved.
              else if (now && now !== 'COLD' && needsQuotation({ ...lead, temperature: now }) && leadActions({ ...lead, temperature: now }, persona, myId).includes('quote'))
                navigation.navigate('LeadQuoteBuild', { leadId: lead.id, name, mustQuote: now });
            }}
          />
        )}

        {!isCustomer && (
          <>
          {/* What to do next: the recommended step big, every other one in a list */}
          <View style={styles.sectionRow}>
            <Text style={styles.sectionLabel}>NEXT STEP</Text>
            <Pressable
              onPress={() => navigation.navigate('LeadReminderEdit', { leadId, leadName: name })}
              accessibilityRole="button"
              accessibilityLabel="Set a reminder"
              hitSlop={6}
              style={({ pressed }) => [styles.remindBtn, pressed && styles.pressed]}
            >
              <BellIcon size={18} color="#D97706" />
            </Pressable>
          </View>
          {recommended && (
            <Pressable
              onPress={() => onAction(recommended, lead)}
              disabled={busy !== null}
              accessibilityRole="button"
              style={({ pressed }) => [styles.primary, (pressed || busy === recommended) && styles.pressed]}
              testID="next-step"
            >
              <View style={styles.primaryIcon}>{metaOf(recommended).icon('#FFFFFF')}</View>
              <View style={styles.flex1}>
                <Text style={styles.primaryKicker}>RECOMMENDED</Text>
                <Text style={styles.primaryTitle}>{busy === recommended ? 'Saving…' : metaOf(recommended).title}</Text>
                {recommended === 'meeting' && !!openMeeting && <Text style={styles.primaryHint}>{metaOf(recommended).hint}</Text>}
              </View>
              <View style={styles.primaryArrow}>
                <ChevronRightIcon size={16} color="#FFFFFF" />
              </View>
            </Pressable>
          )}
          {actions.length === 0 && (
            <View style={styles.card}>
              <Text style={styles.waiting}>
                {lead.stage === 'NEW' ? 'Waiting for a telecaller to verify this lead.' : closed ? 'This lead is closed.' : 'Someone else is handling this lead right now.'}
              </Text>
            </View>
          )}
          <View style={styles.grid}>
            {others.map((action) => {
              const meta = metaOf(action);
              const tint = TILE_TINT[action] ?? DEFAULT_TINT;
              return (
                <Pressable
                  key={action}
                  onPress={() => onAction(action, lead)}
                  disabled={busy !== null}
                  accessibilityRole="button"
                  accessibilityLabel={meta.title}
                  style={({ pressed }) => [
                    styles.tile,
                    { backgroundColor: softTint(theme, tint.fg, tint.bg, 0.14), borderColor: theme.isDark ? softTint(theme, tint.fg, tint.line, 0.3) : tint.line },
                    pressed && styles.pressed,
                    busy === action && styles.busy,
                  ]}
                >
                  <View style={styles.tileIcon}>{meta.icon(tint.fg)}</View>
                  <Text style={styles.tileTitle} numberOfLines={2}>
                    {busy === action ? 'Saving…' : meta.title}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          </>
        )}

        {askType && (
          <View style={[styles.card, styles.typeCard]}>
            <View style={styles.typeHead}>
              <View style={styles.typeIcon}>
                <AlertTriangleIcon size={18} color={theme.warningText} />
              </View>
              <View style={styles.flex1}>
                <Text style={styles.typeTitle}>One-time or AMC?</Text>
                <Text style={styles.typeSub}>Not set - this customer was converted before it was asked.</Text>
              </View>
            </View>
            <View style={styles.typeRow}>
              {(
                [
                  { key: 'ONE_TIME', label: 'One-time', Icon: ClockIcon, color: theme.warning },
                  { key: 'AMC', label: 'AMC', Icon: CalendarIcon, color: theme.accent },
                ] as const
              ).map((o) => (
                <Pressable key={o.key} onPress={() => setType(o.key)} accessibilityRole="button" style={({ pressed }) => [styles.typeBtn, pressed && styles.pressed]}>
                  <GlossyBadge color={o.color} size={30} icon={<o.Icon size={15} color="#fff" />} />
                  <Text style={styles.typeBtnText}>{o.label}</Text>
                </Pressable>
              ))}
            </View>
          </View>
        )}

        {/* Activity / Details / Visits */}
        <View style={styles.card}>
          <View style={styles.tabs} accessibilityRole="tablist">
            {(
              [
                { key: 'details', label: 'Details', count: 0 },
                { key: 'activity', label: 'Activity', count: history.length },
                ...(visits.length > 0 ? [{ key: 'visits', label: 'Visits', count: visits.length }] : []),
              ] as { key: Tab; label: string; count: number }[]
            ).map((t) => {
              const on = tab === t.key;
              return (
                <Pressable key={t.key} onPress={() => setTab(t.key)} accessibilityRole="tab" accessibilityState={{ selected: on }} style={[styles.tab, on && styles.tabOn]}>
                  <Text style={[styles.tabText, on && styles.tabTextOn]}>{t.label}</Text>
                  {t.count > 0 && (
                    <View style={[styles.tabCount, on && styles.tabCountOn]}>
                      <Text style={[styles.tabCountText, on && styles.tabCountTextOn]}>{t.count}</Text>
                    </View>
                  )}
                </Pressable>
              );
            })}
          </View>
          <View style={styles.tabBody}>
            {tab === 'activity' && <Activity entries={shownHistory} total={history.length} all={showAllHistory} onToggleAll={() => setShowAllHistory((v) => !v)} />}
            {tab === 'details' && <Details crm={crm} contact={contact} showPhotos={lead.createdById === myId} onCall={(n) => open(`tel:${n}`, 'This phone cannot place calls.')} onMaps={openMaps} />}
            {tab === 'visits' && <SiteVisitsCard bare visits={visits} onOpen={(meetingId) => navigation.navigate('LeadMeeting', { meetingId })} />}
          </View>
        </View>
      </CrmScreen>
    </LeadScreen>
  );
}

/** What has happened, newest first - grouped by day. */
function Activity({ entries, total, all, onToggleAll }: { entries: TimelineEntry[]; total: number; all: boolean; onToggleAll: () => void }) {
  const { styles, theme } = useCrmStyles(factory);
  if (total === 0) return <Text style={styles.empty}>No activity yet.</Text>;
  return (
    <View>
      {entries.map((entry, i) => {
        // A verification call can end "genuine" or "need more information": the note says which.
        const needsInfo = entry.action === 'QUALIFY' && /NEEDS_INFO/.test(entry.note || '');
        const temp = entry.action === 'TEMPERATURE_SET' ? temperatureHistory(entry.note || '') : null;
        const meta = temp
          ? { ...HISTORY_META.TEMPERATURE_SET, title: temp.title, tone: temp.tone }
          : needsInfo
          ? NEEDS_INFO_META
          : HISTORY_META[entry.action] ?? { title: actionLabel(entry.action), tone: 'neutral' as Tone, icon: historyFallbackIcon };
        const c = toneColors(theme, meta.tone);
        const note = temp ? temp.note : entry.note ? humanNote(entry.note) : '';
        const day = dayLabel(entry.at);
        const newDay = i === 0 || dayLabel(entries[i - 1].at) !== day;
        const lastOfDay = i === entries.length - 1 || dayLabel(entries[i + 1].at) !== day;
        return (
          <View key={entry.id}>
            {newDay && (
              <View style={styles.day}>
                <Text style={styles.dayText}>{day.toUpperCase()}</Text>
                <View style={styles.dayLine} />
              </View>
            )}
            <View style={styles.entry}>
              <View style={styles.entryRail}>
                <View style={[styles.entryIcon, { backgroundColor: c.bg }]}>{meta.icon(c.fg)}</View>
                {!lastOfDay && <View style={styles.entryLine} />}
              </View>
              <View style={styles.entryBody}>
                <View style={styles.entryTop}>
                  <Text style={styles.entryTitle}>{meta.title}</Text>
                  <Text style={styles.entryTime}>{formatTime(entry.at)}</Text>
                </View>
                {!!note && <Text style={styles.entryNote}>{note}</Text>}
                {!!entry.by && (
                  <View style={styles.entryBy}>
                    <PersonIcon size={12} color={theme.textMuted} />
                    <Text style={styles.entryByText}>{entry.by}</Text>
                  </View>
                )}
              </View>
            </View>
          </View>
        );
      })}
      {total > HISTORY_PREVIEW && (
        <Pressable onPress={onToggleAll} accessibilityRole="button" style={({ pressed }) => [styles.showAll, pressed && styles.pressed]}>
          <Text style={styles.showAllText}>{all ? 'Show less' : `Show all ${total} updates`}</Text>
          <View style={all ? styles.chevUp : styles.chevDown}>
            <ChevronRightIcon size={14} color={theme.primary} />
          </View>
        </Pressable>
      )}
    </View>
  );
}

/** Every field the lead has, in the order a sales person needs them; then requirement, competitor, photos. */
function Details({ crm, contact, showPhotos, onCall, onMaps }: { crm: CrmLead; contact: string; showPhotos: boolean; onCall: (phone: string) => void; onMaps: () => void }) {
  const { styles, theme } = useCrmStyles(factory);
  const c = theme.primary;
  const hasPoint = typeof crm.latitude === 'number' && typeof crm.longitude === 'number';
  const industry = industryLabel(crm.industryType);
  const services = (crm.serviceNames ?? []).join(', ');
  const pricing = usePricingMaster();
  const siteType = crm.siteType ? pricing?.siteTypes.find((t) => t.code === crm.siteType)?.name || crm.siteType : '';
  const manpower = Number(crm.manpower) > 0 ? String(crm.manpower) : '';
  // One sq ft for the site; an older lead with a different one per service: a line for each.
  const ids: string[] = crm.servicesRequested ?? [];
  const names = crm.serviceNames ?? [];
  const typed = Object.entries(crm.serviceAreas ?? {}).filter(([, area]) => Number(area) > 0);
  const sqft = (area: string | number) => `${Number(area).toLocaleString('en-IN')} sq ft`;
  const areas = !typed.length
    ? ''
    : new Set(typed.map(([, area]) => Number(area))).size === 1 || names.length !== ids.length
      ? sqft(siteArea(crm.serviceAreas))
      : typed.map(([id, area]) => (ids.includes(id) ? `${names[ids.indexOf(id)]}: ${sqft(area)}` : sqft(area))).join('\n');
  // A source from outside this app's own list (e.g. "Lead Provider") is shown as stored.
  const source = leadSourceLabel(crm.source);
  const competitor = !!(crm.competitorName || crm.competitorAmount || crm.competitorContractEnd || crm.competitorNotes);
  const rows: { key: string; icon: React.ReactNode; label: string; value: string; onPress?: () => void; empty?: boolean }[] = [
    ...(contact ? [{ key: 'person', icon: <PersonIcon size={16} color={c} />, label: 'Contact person', value: contact }] : []),
    { key: 'phone', icon: <PhoneIcon size={16} color={c} />, label: 'Phone', value: crm.phone, onPress: () => onCall(crm.phone) },
    ...(crm.alternatePhone ? [{ key: 'alt', icon: <PhoneIcon size={16} color={c} />, label: 'Alternate phone', value: crm.alternatePhone, onPress: () => onCall(crm.alternatePhone as string) }] : []),
    ...(crm.email ? [{ key: 'email', icon: <EmailIcon size={16} color={c} />, label: 'Email', value: crm.email }] : []),
    ...(crm.location || hasPoint ? [{ key: 'addr', icon: <PinIcon size={16} color={c} />, label: 'Lead address', value: crm.location || 'Open in Maps', onPress: onMaps }] : []),
    // Always shown - "Not added" when empty, so Edit can fill it in.
    { key: 'pincode', icon: <PinIcon size={16} color={c} />, label: 'Lead pincode', value: crm.pincode || '', empty: !crm.pincode },
    // Where the executive was when adding the lead (the form's "Your Location"); older leads: "Not added".
    { key: 'exec', icon: <PinIcon size={16} color={c} />, label: "Executive's location", value: crm.execLocation || '', empty: !crm.execLocation },
    ...(pincodeIn(crm.execLocation) ? [{ key: 'execPin', icon: <PinIcon size={16} color={c} />, label: "Executive's location pincode", value: pincodeIn(crm.execLocation) }] : []),
    ...(crm.designation ? [{ key: 'desig', icon: <PersonIcon size={16} color={c} />, label: 'Designation', value: crm.designation }] : []),
    ...(crm.gstNumber ? [{ key: 'gst', icon: <BriefcaseIcon size={16} color={c} />, label: 'GST number', value: crm.gstNumber }] : []),
    { key: 'industry', icon: <BriefcaseIcon size={16} color={c} />, label: 'Industry', value: industry, empty: !industry },
    { key: 'services', icon: <BriefcaseIcon size={16} color={c} />, label: 'Services', value: services, empty: !services },
    // From the lead form: the site type with its sq ft, or the manpower ("Not added" when neither).
    ...(siteType ? [{ key: 'site', icon: <PinIcon size={16} color={c} />, label: 'Site type', value: siteType }] : []),
    ...(areas || !manpower ? [{ key: 'area', icon: <BriefcaseIcon size={16} color={c} />, label: 'Area (sq ft)', value: areas, empty: !areas }] : []),
    ...(manpower || !areas ? [{ key: 'manpower', icon: <UsersIcon size={16} color={c} />, label: 'Manpower needed', value: manpower, empty: !manpower }] : []),
    { key: 'source', icon: <TagIcon size={16} color={c} />, label: 'Source', value: source, empty: !source },
    ...(crm.referenceBy ? [{ key: 'ref', icon: <UsersIcon size={16} color={c} />, label: 'Referred by', value: crm.referenceBy }] : []),
    ...(crm.createdByName ? [{ key: 'by', icon: <PersonIcon size={16} color={c} />, label: 'Added by', value: crm.createdByName }] : []),
    { key: 'when', icon: <ClockIcon size={16} color={c} />, label: 'Added on', value: formatLeadWhen(crm.createdAt) },
  ];
  return (
    <View>
      {rows.map((r, i) => (
        <InfoRow key={r.key} first={i === 0} icon={r.icon} label={r.label} value={r.value} onPress={r.onPress} empty={r.empty} />
      ))}
      {!!crm.notes && (
        <View style={styles.subBlock}>
          <Text style={styles.subTitle}>Requirement</Text>
          <Text style={styles.notes}>{crm.notes}</Text>
        </View>
      )}
      {competitor && (
        <View style={styles.subBlock}>
          <Text style={styles.subTitle}>Competitor</Text>
          {!!crm.competitorName && <Text style={styles.notes}>Current provider: {crm.competitorName}</Text>}
          {!!crm.competitorAmount && <Text style={styles.notes}>Their price: {formatINR(crm.competitorAmount)}</Text>}
          {!!crm.competitorContractEnd && <Text style={styles.notes}>Contract ends: {fmtDateShort(crm.competitorContractEnd)}</Text>}
          {!!crm.competitorNotes && <Text style={styles.notes}>{crm.competitorNotes}</Text>}
        </View>
      )}
      {/* Lead providers and telecallers add no photos, so photos appear on your own leads only. */}
      {showPhotos && (
        <View style={styles.subBlock}>
          <Text style={styles.subTitle}>Photos</Text>
          <ServerLeadPhotos leadId={crm.id} />
        </View>
      )}
    </View>
  );
}
