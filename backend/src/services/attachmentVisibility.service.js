// Per-photo client visibility (job_attachments.visible_to_client).
// Column: data/migrations/20261223_job_attachment_client_visibility.sql.
//   NULL follows the timeline entry, 1 shows the photo to the client, 0 hides it.
// Until the migration is run every helper here falls back to the old behaviour
// (a photo follows its entry), so the backend can be deployed before the SQL.
const { pool } = require("../../db");

let columnCheck = null;

function hasAttachmentVisibility() {
  if (!columnCheck) {
    columnCheck = pool
      .query(
        `SELECT 1 FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'job_attachments' AND COLUMN_NAME = 'visible_to_client'
         LIMIT 1`
      )
      .then(([rows]) => {
        if (!rows.length) {
          // Look again on a later request, so running the migration needs no restart.
          columnCheck = null;
          return false;
        }
        return true;
      })
      .catch((err) => {
        columnCheck = null;
        console.error("attachment visibility column check failed:", err.message);
        return false;
      });
  }
  return columnCheck;
}

// SQL condition: the photo is not hidden from clients (to AND onto a query whose
// entry is already client-visible). alias = the job_attachments alias.
async function clientPhotoFilter(alias = "a") {
  return (await hasAttachmentVisibility()) ? `COALESCE(${alias}.visible_to_client, 1) = 1` : "1 = 1";
}

// SQL expression for the photo's own setting (NULL when unset or before the migration).
async function photoVisibilityColumn(alias = "a") {
  return (await hasAttachmentVisibility()) ? `${alias}.visible_to_client` : "NULL";
}

// Entries the client portal shows even when not marked visible (same list as
// CLIENT_SAFE_ACTIONS in routes/client-portal.routes.js).
const CLIENT_SAFE_ACTIONS = ["CREATED", "STATUS_CHANGED", "BEFORE_PHOTOS", "AFTER_PHOTOS"];

function entryVisibleToClient(entry) {
  return !!Number(entry.visible_to_client) || CLIENT_SAFE_ACTIONS.includes(entry.action);
}

// What the client actually sees for one photo: its own setting, else its entry's.
function photoVisibleToClient(photoSetting, entry) {
  if (photoSetting === null || photoSetting === undefined) return entryVisibleToClient(entry);
  return !!Number(photoSetting);
}

module.exports = {
  hasAttachmentVisibility,
  clientPhotoFilter,
  photoVisibilityColumn,
  CLIENT_SAFE_ACTIONS,
  entryVisibleToClient,
  photoVisibleToClient,
};
