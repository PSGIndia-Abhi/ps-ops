const cron = require("node-cron");
const { ensureMonthEnds } = require("../services/CollectionMonthEnd.service");

// Collection Report month-end snapshot: just after midnight on the 1st, the month that just ended is
// saved. Also runs when the server starts, so a month missed while the server was down is saved then
// (and, the first time, older months are filled once as REBUILT).
async function runCollectionMonthEnd() {
  try {
    const { saved } = await ensureMonthEnds();
    if (saved) console.log(`Collection month-end: ${saved} month(s) saved`);
  } catch (err) {
    console.error("Collection month-end job failed:", err);
  }
}

function startCollectionMonthEndCron() {
  runCollectionMonthEnd();
  cron.schedule("10 0 1 * *", runCollectionMonthEnd, { timezone: "Asia/Kolkata" });
}

module.exports = { startCollectionMonthEndCron, runCollectionMonthEnd };
