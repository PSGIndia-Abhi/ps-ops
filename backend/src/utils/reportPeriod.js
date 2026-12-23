// The period a report covers, from its query: a date range (?from=YYYY-MM-DD&to=YYYY-MM-DD) or a
// month (?month=YYYY-MM, the older form, still accepted). With neither: the current month (IST).
// Used by the reports that started as month-only (Accounts, Sales, Feedback, Service Coordinator).
//
//   start / next  the SQL bounds: start <= date < next (next = the day after `to`)
//   from / to     the first and last day shown
//   month         the month of `from` (YYYY-MM)
//   months        every month the period touches, ["2026-11", "2026-12"] (for monthly figures:
//                 targets, Statements of Service)
//   label         "December 2026" for a whole month, else "01 Dec 2026 – 15 Dec 2026"
//   fileLabel     the same, safe for a file name: "2026-12" or "2026-12-01 to 2026-12-15"

const pad = (n) => String(n).padStart(2, "0");
const isMonth = (s) => typeof s === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(s);
const isYmd = (s) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));
const todayIst = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

const ymdUtc = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const addDays = (ymd, n) => {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return ymdUtc(d);
};
const monthEnd = (month) => {
  const [y, m] = month.split("-").map(Number);
  return ymdUtc(new Date(Date.UTC(y, m, 0)));
};
const nextMonth = (month) => {
  const [y, m] = month.split("-").map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${pad(m + 1)}`;
};
const showDate = (ymd) =>
  new Date(`${ymd}T00:00:00Z`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
const showMonth = (month) =>
  new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });

/** The report period from a request's query (see the top of this file). */
function reportPeriod(query = {}) {
  let from;
  let to;
  let wholeMonth = false;
  if (isYmd(query.from) && isYmd(query.to) && query.from <= query.to) {
    from = query.from;
    to = query.to;
  } else {
    const month = isMonth(query.month) ? query.month : todayIst().slice(0, 7);
    from = `${month}-01`;
    to = monthEnd(month);
    wholeMonth = true;
  }
  if (!wholeMonth && from.endsWith("-01") && from.slice(0, 7) === to.slice(0, 7)) {
    // 1st to the month's last day (or to today, in the current month) is shown as the month.
    const today = todayIst();
    wholeMonth = to === monthEnd(from.slice(0, 7)) || (to === today && from.slice(0, 7) === today.slice(0, 7));
  }

  const months = [];
  for (let m = from.slice(0, 7); m <= to.slice(0, 7); m = nextMonth(m)) months.push(m);

  const month = from.slice(0, 7);
  const label = wholeMonth ? showMonth(month) : `${showDate(from)} – ${showDate(to)}`;
  const fileLabel = wholeMonth ? month : `${from} to ${to}`;
  return { from, to, start: from, next: addDays(to, 1), month, months, label, fileLabel };
}

module.exports = { reportPeriod, isYmd, isMonth, todayIst, addDays, monthEnd };
