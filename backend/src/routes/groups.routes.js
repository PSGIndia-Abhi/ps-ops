const express = require("express");
const router = express.Router();
const { pool } = require("../../db");
const auth = require("../middleware/auth.middleware");
const requirePermission = require("../middleware/permission.middleware");
const PERMISSIONS = require("../access/permissions");
const { v4: uuid } = require("uuid");
const { resolveGroupTable } = require("../utils/groupTable");
const { isBrigadeExecutive, BRIGADE_GROUP_NAME } = require("../services/brigade.service");
const { getGroupUsage, previewGroupMerge, mergeGroup, deleteUnused } = require("../services/groupManagement.service");
const { adminOnly, sendError } = require("../utils/adminAction");

// The Brigade module finds its group by name, so "Brigade Group" can't be
// renamed or deleted (by anyone), and a Brigade Executive can't create,
// rename or delete groups at all.
async function denyBrigadeGroupChange(req, res, groupId) {
  if (isBrigadeExecutive(req.user)) {
    res.status(403).json({ error: "Brigade Executive cannot change groups" });
    return true;
  }
  if (!groupId) return false;
  const [[group]] = await pool.query("SELECT name FROM `group_name` WHERE id = ?", [groupId]);
  if (group?.name === BRIGADE_GROUP_NAME) {
    res.status(400).json({ error: `"${BRIGADE_GROUP_NAME}" is used by the Brigade module and cannot be renamed or deleted` });
    return true;
  }
  return false;
}

// GET /api/groups
router.get("/", auth, requirePermission(PERMISSIONS.VIEW_CONTACT), async (req, res) => {
  try {
    const groupTable = await resolveGroupTable(pool);
    const tableRef = "`group_name`";

    // Brigade Executive only sees Brigade Group.
    const brigadeOnly = isBrigadeExecutive(req.user);
    const [rows] = await pool.query(
      `SELECT id, name, created_at
       FROM ${tableRef}
       WHERE is_active = 1${brigadeOnly ? " AND name = ?" : ""}
       ORDER BY name ASC`,
      brigadeOnly ? [BRIGADE_GROUP_NAME] : []
    );

    res.json(rows);
  } catch (err) {
    console.error("Error fetching groups:", err);
    res.status(500).json({ error: "Failed to fetch groups" });
  }
});

// POST /api/groups
router.post("/", auth, requirePermission(PERMISSIONS.CREATE_CONTACT), async (req, res) => {
  const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";

  if (!name) {
    return res.status(400).json({ error: "Group name is required" });
  }

  try {
    if (await denyBrigadeGroupChange(req, res, null)) return;
    const groupTable = await resolveGroupTable(pool);
    const tableRef = "`group_name`";
    const [existing] = await pool.query(
      `SELECT id FROM ${tableRef} WHERE name = ?`,
      [name]
    );
    if (existing.length > 0) {
      return res.status(409).json({ error: "Group already exists" });
    }

    const id = uuid();
    await pool.query(
      `INSERT INTO ${tableRef} (id, name, created_at) VALUES (?, ?, NOW())`,
      [id, name]
    );

    res.status(201).json({ id, name });
  } catch (err) {
    console.error("Error creating group:", err);
    res.status(500).json({ error: "Failed to create group" });
  }
});

// ---- Group Management: where a group is used, merge duplicates, delete for good ----

// GET /api/groups/usage - { id: { items: [{ label, count }], total } }; a group that is not in it is not used
router.get("/usage", auth, requirePermission(PERMISSIONS.VIEW_CONTACT), async (req, res) => {
  if (isBrigadeExecutive(req.user)) return res.status(403).json({ error: "Not allowed" });
  try {
    res.json(await getGroupUsage(pool));
  } catch (err) {
    sendError(res, err, "Failed to load where groups are used");
  }
});

// GET /api/groups/:id/merge-preview?into=<id> - what would move, and what blocks the merge
router.get("/:id/merge-preview", auth, adminOnly, async (req, res) => {
  try {
    res.json(await previewGroupMerge(pool, req.params.id, String(req.query.into || "")));
  } catch (err) {
    sendError(res, err, "Failed to check the merge");
  }
});

// POST /api/groups/:id/merge { into } - move everything of :id to `into`, then remove :id
router.post("/:id/merge", auth, adminOnly, async (req, res) => {
  try {
    res.json(await mergeGroup(pool, req, req.params.id, String(req.body?.into || "")));
  } catch (err) {
    sendError(res, err, "Merge failed, nothing was changed");
  }
});

// DELETE /api/groups/:id/permanent - only a group that is not used anywhere
router.delete("/:id/permanent", auth, adminOnly, async (req, res) => {
  try {
    res.json(await deleteUnused(pool, req, "group", req.params.id));
  } catch (err) {
    sendError(res, err, "Failed to delete group");
  }
});

// GET /api/groups/:id — single group detail, with a live count of companies under it
router.get("/:id", auth, requirePermission(PERMISSIONS.VIEW_CONTACT), async (req, res) => {
  const { id } = req.params;

  try {
    const tableRef = "`group_name`";
    const [[group]] = await pool.query(
      `SELECT id, name, created_at FROM ${tableRef} WHERE id = ?`,
      [id]
    );

    if (!group || (isBrigadeExecutive(req.user) && group.name !== BRIGADE_GROUP_NAME)) {
      return res.status(404).json({ error: "Group not found" });
    }

    const [[{ company_count }]] = await pool.query(
      "SELECT COUNT(*) AS company_count FROM companies WHERE group_id = ? AND is_active = 1",
      [id]
    );

    res.json({ ...group, company_count });
  } catch (err) {
    console.error("Error fetching group:", err);
    res.status(500).json({ error: "Failed to fetch group" });
  }
});

// PUT /api/groups/:id — rename a group. Companies join to the group live by
// group_id, so every module that shows a company's group (Companies page,
// Sites, Contacts) picks up the new name automatically — no denormalized
// copies to update.
router.put("/:id", auth, requirePermission(PERMISSIONS.UPDATE_CONTACT), async (req, res) => {
  const { id } = req.params;
  const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";

  if (!name) {
    return res.status(400).json({ error: "Group name is required" });
  }

  try {
    const tableRef = "`group_name`";
    const [[existingGroup]] = await pool.query(`SELECT id FROM ${tableRef} WHERE id = ?`, [id]);
    if (!existingGroup) {
      return res.status(404).json({ error: "Group not found" });
    }
    if (await denyBrigadeGroupChange(req, res, id)) return;

    const [duplicates] = await pool.query(
      `SELECT id FROM ${tableRef} WHERE name = ? AND id != ?`,
      [name, id]
    );
    if (duplicates.length > 0) {
      return res.status(409).json({ error: "Group already exists" });
    }

    await pool.query(`UPDATE ${tableRef} SET name = ? WHERE id = ?`, [name, id]);

    res.json({ id, name });
  } catch (err) {
    console.error("Error updating group:", err);
    res.status(500).json({ error: "Failed to update group" });
  }
});

// DELETE /api/groups/:id — soft delete. A group can only be removed once it
// has no remaining *active* companies — soft-deleted companies don't count,
// so soft-deleting a group's last company (via the companies soft delete
// above) unblocks this. The group itself is never hard-deleted either: this
// only flips is_active off, so it drops out of GET / (and every dropdown
// built from it) while historical companies/sites that joined through it
// keep resolving its name fine.
router.delete("/:id", auth, requirePermission(PERMISSIONS.DELETE_CONTACT), async (req, res) => {
  const { id } = req.params;

  try {
    const tableRef = "`group_name`";
    const [[existingGroup]] = await pool.query(`SELECT id FROM ${tableRef} WHERE id = ?`, [id]);
    if (!existingGroup) {
      return res.status(404).json({ error: "Group not found" });
    }
    if (await denyBrigadeGroupChange(req, res, id)) return;

    const [[{ company_count }]] = await pool.query(
      "SELECT COUNT(*) AS company_count FROM companies WHERE group_id = ? AND is_active = 1",
      [id]
    );

    if (company_count > 0) {
      return res.status(400).json({
        error: `This group has ${company_count} compan${company_count === 1 ? "y" : "ies"} assigned to it. Delete ${company_count === 1 ? "that company" : "those companies"} first, then delete the group.`,
        active_companies: company_count,
      });
    }

    await pool.query(`UPDATE ${tableRef} SET is_active = 0 WHERE id = ?`, [id]);

    res.json({ success: true, deleted: true, soft_deleted: true });
  } catch (err) {
    console.error("Error deleting group:", err);
    res.status(500).json({ error: "Failed to delete group" });
  }
});

module.exports = router;
