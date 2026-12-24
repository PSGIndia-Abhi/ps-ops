import type { NavigatorScreenParams } from '@react-navigation/native';

/** The tabs of the Reminders list (same as the web's Tasks & Reminders page, minus Repeating). */
export type ReminderListTab = 'ALL' | 'TODAY' | 'OVERDUE' | 'UPCOMING' | 'COMPLETED';

export type ReminderTabParamList = {
  /** Customer Feedback tickets (a department's team, assigned supervisors / salespeople). */
  FeedbackTickets: undefined;
  Home: undefined;
  /** `tab` opens the list on that tab (from Home's tiles); `at` makes a repeat tap count as new. */
  Reminders: { tab?: ReminderListTab; at?: number } | undefined;
  /** Centre "+" slot - never shown; tapping it opens ReturnCopy. */
  NewReminderTab: undefined;
  Repeating: undefined;
  /** Never shown either; tapping it opens Profile. */
  ProfileTab: undefined;
};

export type ReminderStackParamList = {
  ReminderTabs: NavigatorScreenParams<ReminderTabParamList> | undefined;
  CreateReminder: undefined;
  /** Attach a customer's return copy to one invoice (the centre "+"). */
  ReturnCopy: undefined;
  ReminderDetail: { reminderId: string };
  /** Opened from the avatar on Home. */
  Profile: undefined;
  /** Opened from the bell on Home. */
  Notifications: undefined;
};
