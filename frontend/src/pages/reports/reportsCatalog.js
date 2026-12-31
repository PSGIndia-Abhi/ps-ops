// The reports shown on the Reports hub (/admin/reports), one per role.
// `ready: true` opens a working report; the others open a prepared page that lists what the
// report will show (their backend report APIs are added one role at a time).
import { FiTool, FiUsers, FiClipboard, FiFileText, FiDollarSign, FiMessageSquare, FiTrendingUp, FiHome, FiMapPin } from "react-icons/fi";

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
    // Live: SupervisorReport (admin; the server also allows the Managing Director).
    ready: true,
    summary: "Team visits done / missed, visit approvals, site audits, complaints, feedback follow-ups and reschedules, per supervisor.",
    metrics: [
      ["Jobs supervised", "Jobs assigned to the supervisor in the period"],
      ["Visits done / missed / pending", "Visits on those jobs, by status"],
      ["Approvals", "Visits approved, and how long approvals took"],
      ["Reschedules", "Visits rescheduled or reassigned, with reasons"],
    ],
  },
  {
    // Live: SupervisorSiteVisitsReport (admin). Site visits made in the staff app, with GPS.
    key: "supervisor-site-visits",
    title: "Supervisor Site Visits",
    icon: FiMapPin,
    tone: "teal",
    ready: true,
    summary: "Site visits per supervisor: punch in / out, distance from the site, notes, photos and the GPS route.",
    metrics: [],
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
    summary: "Leads, follow-ups, quotations, conversions and targets, per sales executive.",
    metrics: [],
  },
  {
    key: "accounts-executives",
    title: "Accounts Executive",
    icon: FiFileText,
    tone: "violet",
    ready: true,
    summary: "Bills generated, how each reached the customer (mailed, WhatsApp, printed), bills not sent and profiles created.",
    metrics: [],
  },
  {
    key: "collection-executives",
    title: "Collection Executive",
    icon: FiDollarSign,
    tone: "amber",
    // Live: the Accountant Panel's Collection Report (pages/accountant/reports), opened in admin mode.
    ready: true,
    summary: "Target vs collection, overdue ageing, payments received, customers and invoice uploads per collection executive.",
    metrics: [],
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
  {
    // Live: BrigadeReport (admin only). `metrics` / `intro` are kept for reference.
    key: "brigade",
    title: "Brigade",
    icon: FiHome,
    tone: "green",
    ready: true,
    summary: "Requests with and without PO, completed requests flat-wise, paint and deep cleaning reports, invoice copies and floor guards installed.",
    intro: "It will show, for the period you choose:",
    metrics: [
      ["Total requests", "All Brigade requests, with PO and without PO"],
      ["Completed requests", "Completed requests, flat by flat"],
      ["Paint report", "Paint jobs, and return copies received or still to follow up"],
      ["Deep cleaning report", "Deep cleaning jobs, done and pending"],
      ["Invoice copies", "Invoice copies received and not received"],
      ["Floor guards installed", "Number of floor guards installed"],
    ],
  },
];

export const reportByKey = (key) => REPORTS.find((r) => r.key === key) || null;
