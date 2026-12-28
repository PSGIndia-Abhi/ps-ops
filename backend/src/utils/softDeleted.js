// Soft-deleted outlets and customers must not show anywhere.
//
// Deleting an outlet (sites) or a customer (companies) only sets
// is_active = 0, so jobs, contacts, audits, invoices... still point at it.
// These SQL snippets keep such rows out of lists, reports and dashboards.
// Use them in a WHERE clause on the column that holds the outlet / customer id:
//
//   WHERE ${liveSite("j.company_id")} AND ...      -- jobs.company_id = site id
//   WHERE ${liveCustomer("i.customer_id")} AND ...
//
// A NULL id is kept (the row is simply not linked).

// An outlet counts as deleted when it is soft-deleted itself or its customer is.
const HIDDEN_SITES = `SELECT hs.id FROM sites hs
  LEFT JOIN companies hc ON hc.id = hs.company_id
  WHERE hs.is_active = 0 OR hc.is_active = 0`;

const HIDDEN_CUSTOMERS = "SELECT id FROM companies WHERE is_active = 0";

const liveSite = (col) => `(${col} IS NULL OR ${col} NOT IN (${HIDDEN_SITES}))`;
const liveCustomer = (col) => `(${col} IS NULL OR ${col} NOT IN (${HIDDEN_CUSTOMERS}))`;

// Both at once, for tables that carry a customer id and an outlet id.
const liveCustomerSite = (customerCol, siteCol) => `${liveCustomer(customerCol)} AND ${liveSite(siteCol)}`;

module.exports = { HIDDEN_SITES, HIDDEN_CUSTOMERS, liveSite, liveCustomer, liveCustomerSite };
