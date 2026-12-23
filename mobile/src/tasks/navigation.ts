import type { NavigatorScreenParams } from '@react-navigation/native';
import type { ListMode } from './format';

export type TaskTabParamList = {
  Home: undefined;
  /** `q` pre-fills the search (e.g. a person's name from Insights' Team workload). */
  /** `range`: open with this date range already applied (e.g. Home's monthly overview); null clears it. */
  Tasks:
    | { mode?: ListMode; q?: string; at?: number; teamScoped?: boolean; focused?: boolean; activeOnly?: boolean; range?: { key: string; from: string; to: string; label: string } | null }
    | undefined;
  /** Centre "+" slot - never shown; tapping it opens NewTask. */
  NewTaskTab: undefined;
  Schedule: undefined;
  Insights: undefined;
  /** Accountants and others with Customer Feedback tickets: Insights and Tickets in one place. */
  More: undefined;
};

export type TaskStackParamList = {
  TaskTabs: NavigatorScreenParams<TaskTabParamList> | undefined;
  /** Opened from More (when Insights is not a tab of its own). */
  InsightsPage: undefined;
  /** Customer Feedback tickets, opened from More. */
  FeedbackTickets: undefined;
  TaskDetail: { taskId: string };
  /**
   * `editId` opens the form in edit mode; `date` pre-fills the due date (from Calendar);
   * `duplicateOf` opens a NEW task pre-filled from that task, to review before creating.
   */
  NewTask: { editId?: string; date?: string; duplicateOf?: string } | undefined;
  TaskCreated: { taskId: string; occurrences?: number };
  Reassign: { taskId: string };
  /** `request: true` sends a reschedule request instead of changing the date directly. */
  Reschedule: { taskId: string; request?: boolean };
  /** Opened from the avatar on Home (was the "More" tab). */
  Profile: undefined;
  /** Opened from the bell on Home. */
  Notifications: undefined;
  /** Profile -> Employee feedback (Managing Director only): the notes written on the team. */
  EmployeeFeedback: undefined;
  /** Add (or, with `id`, edit) one feedback; `employeeId` starts it on that person. */
  FeedbackForm: { id?: string; employeeId?: number } | undefined;
  /** Profile -> My reminders: the task reminders that will ring for me. */
  TaskReminders: undefined;
  /** Change one task's reminder (date and time) - the Leads app's reminder screen. */
  TaskReminderTime: { parentTaskId: string; title: string; date: string; time: string | null };
};
