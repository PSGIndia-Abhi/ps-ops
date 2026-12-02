// The reports shown on the Reports hub (/admin/reports), one per role.
// `ready: true` opens a working report; the others open a prepared page that lists what the
// report will show (their backend report APIs are added one role at a time).
import { FiTool, FiUsers, FiClipboard, FiFileText, FiDollarSign, FiMessageSquare, FiTrendingUp } from "react-icons/fi";

export const REPORTS = [
  {
    key: "technicians",
    title: "Technician",
    icon: FiTool,
    tone: "blue",
    ready: true,
    summary: "Jobs, visits done / missed / pending, reschedules and reassignments per technician.",
    metrics: [],
  },
  {
    key: "supervisors",
    title: "Supervisor",
    icon: FiUsers,
    tone: "indigo",
    summary: "How each supervisor's team performs on the jobs they supervise.",
    metrics: [
      ["Jobs supervised", "Jobs assigned to the supervisor in the period"],
      ["Visits done / missed / pending", "Visits on those jobs, by status"],
      ["Approvals", "Visits approved, and how long approvals took"],
      ["Reschedules", "Visits rescheduled or reassigned, with reasons"],
    ],
  },
  {
    key: "service-coordinators",
    title: "Service Coordinator",
    icon: FiClipboard,
    tone: "teal",
    ready: true,
    summary: "SOS (planned, scheduled, done, pending), services started and services stopped, by month.",
    metrics: [
      ["SOS submitted", "Monthly Statements of Service sent on time and late"],
      ["Service plans", "Service plans set or changed"],
      ["Complaints handled", "Complaints taken up and closed"],
      ["Pending", "SOS and complaints still open"],
    ],
  },
  {
    key: "sales-executives",
    title: "Sales Executive",
    icon: FiTrendingUp,
    tone: "indigo",
    ready: true,
    summary: "Leads, meetings, quotations, conversions and targets, per sales executive.",
    metrics: [],
  },
  {
    key: "accounts-executives",
    title: "Accounts Executive",
    icon: FiFileText,
    tone: "violet",
    summary: "Invoices generated and customer billing profiles completed by each executive.",
    metrics: [
      ["Invoices generated", "Number of invoices issued in the period"],
      ["Invoice value", "Total value billed, incl. and excl. GST"],
      ["Customer profiles completed", "Billing profiles filled in"],
      ["Invoices pending", "Bills due but not generated yet"],
    ],
  },
  {
    key: "collection-executives",
    title: "Collection Executive",
    icon: FiDollarSign,
    tone: "amber",
    summary: "Follow-ups and collections done by each collection executive.",
    metrics: [
      ["Follow-ups made", "Payment reminders and calls logged"],
      ["Amount collected", "Payments recorded in the period"],
      ["Overdue handled", "Overdue invoices followed up"],
      ["Outstanding", "Amount still to be collected"],
    ],
  },
  {
    key: "feedback",
    title: "Feedback Module",
    icon: FiMessageSquare,
    tone: "rose",
    ready: true,
    summary: "Feedback calls scheduled, done and pending, satisfaction, and tickets raised and closed, per collector.",
    metrics: [
      ["Calls done", "Feedback calls completed vs scheduled"],
      ["Average rating", "Customer rating across the calls"],
      ["Complaints raised", "Complaints raised from feedback calls"],
      ["Missed calls", "Scheduled calls not done"],
    ],
  },
];

export const reportByKey = (key) => REPORTS.find((r) => r.key === key) || null;
