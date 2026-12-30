const express = require("express");
const router = express.Router();
const { pool } = require("../../db");
const multer = require("multer");
const minioClient = require("../lib/minio");
const auth = require("../middleware/auth.middleware");
const requirePermission = require("../middleware/permission.middleware");
const PERMISSIONS = require("../access/permissions");
const { v4: uuid } = require("uuid");
const { resolveGroupTable } = require("../utils/groupTable");
const { isBrigadeExecutive, getBrigadeGroupId, isBrigadeCompany } = require("../services/brigade.service");
const { getUsage, previewMerge, mergeCompany, deleteUnusedCompany } = require("../services/companyMerge.service");

const upload = multer({
  storage: multer.memoryStorage(),
});

const buildLogoUrl = (companyId) => `/api/companies/${companyId}/logo`;

// GET /api/companies (legal entities)
router.get("/", auth, requirePermission(PERMISSIONS.VIEW_CONTACT), async (req, res) => {
  let { group_id } = req.query;

  try {
    // Brigade Executive only sees Brigade Group companies (properties).
    if (isBrigadeExecutive(req.user)) {
      group_id = await getBrigadeGroupId(pool);
      if (!group_id) return res.json([]);
    }

    const groupTable = await resolveGroupTable(pool);
     const groupRef = "`group_name`";
    let sql = `
      SELECT
        c.id,
        c.name,
        c.display_name,
        c.code,
        c.gst_number,
        c.type,
        c.is_active,
        c.group_id,
        g.name AS group_name,
        c.created_at,
        c.logo_object_key,
        c.logo_file_name,
        c.logo_file_type
      FROM companies c
      LEFT JOIN ${groupRef} g ON g.id = c.group_id
      WHERE c.is_active = 1
    `;

    const params = [];
    if (group_id) {
      sql += " AND c.group_id = ?";
      params.push(group_id);
    }

    sql += " ORDER BY c.name ASC";

    let rows = [];
    try {
      const [result] = await pool.query(sql, params);
      rows = result;
    } catch (err) {
      if (err?.code === "ER_BAD_FIELD_ERROR") {
        const fallbackSql = `
          SELECT
            c.id,
            c.name,
            c.code,
            c.gst_number,
            c.type,
            c.is_active,
            c.group_id,
            g.name AS group_name,
            c.created_at
          FROM companies c
          LEFT JOIN ${groupRef} g ON g.id = c.group_id
          WHERE c.is_active = 1
          ${group_id ? "AND c.group_id = ?" : ""}
          ORDER BY c.name ASC
        `;
        const [fallbackRows] = await pool.query(
          fallbackSql,
          group_id ? params : []
        );
        rows = fallbackRows;
      } else {
        throw err;
      }
    }
    res.json(
      rows.map((row) => ({
        ...row,
        logo_url: row.logo_object_key ? buildLogoUrl(row.id) : null,
      }))
    );
  } catch (err) {
    console.error("Error fetching companies:", err);
    res.status(500).json({ error: "Failed to fetch companies" });
  }
});

// POST /api/companies (legal entity)
router.post("/", auth, requirePermission(PERMISSIONS.CREATE_CONTACT), async (req, res) => {
  const { group_id, name, display_name, code, gst_number, type } = req.body || {};

  const trimmedName = typeof name === "string" ? name.trim() : "";
  // Display name is optional -- left blank, it defaults to the company name.
  const trimmedDisplayName = (typeof display_name === "string" ? display_name.trim() : "") || trimmedName;
  const trimmedCode = typeof code === "string" ? code.trim().toUpperCase() : "";
  const trimmedGst = typeof gst_number === "string" ? gst_number.trim() : "";
  const normalizedType = typeof type === "string" ? type.trim().toUpperCase() : "";
  const allowedTypes = new Set(["INDIVIDUAL", "CORPORATE", "RWA"]);

  if (!trimmedName) {
    return res.status(400).json({ error: "Company name is required" });
  }

  if (normalizedType && !allowedTypes.has(normalizedType)) {
    return res.status(400).json({ error: "Invalid company type" });
  }

  try {
    const groupTable = await resolveGroupTable(pool);
     const groupRef = "`group_name`";
    let resolvedGroupId = group_id || null;
    // Brigade Executive can only add companies to Brigade Group.
    if (isBrigadeExecutive(req.user)) {
      resolvedGroupId = await getBrigadeGroupId(pool);
      if (!resolvedGroupId) {
        return res.status(400).json({ error: "Brigade Group is not set up" });
      }
    }
    if (resolvedGroupId) {
      const [[group]] = await pool.query(
      `SELECT id FROM ${groupRef} WHERE id = ?`,
        [resolvedGroupId]
      );
      if (!group) {
        return res.status(400).json({ error: "Invalid group" });
      }
    }

    const [existing] = await pool.query(
      "SELECT id FROM companies WHERE name = ? AND (group_id <=> ?) AND is_active = 1",
      [trimmedName, resolvedGroupId]
    );
    if (existing.length > 0) {
      return res.status(409).json({ error: "Company already exists for this group" });
    }

    // Customers get a short, readable id (COMP1, COMP2, ...) instead of a UUID.
    const [[nextCompany]] = await pool.query(
      "SELECT COALESCE(MAX(CAST(SUBSTRING(id, 5) AS UNSIGNED)), 0) + 1 AS next FROM companies WHERE id LIKE 'COMP%'"
    );
    const id = `COMP${nextCompany.next}`;
    await pool.query(
      `INSERT INTO companies
      (id, group_id, name, display_name, code, gst_number, type, is_active, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 1, NOW())`,
      [
        id,
        resolvedGroupId,
        trimmedName,
        trimmedDisplayName,
        trimmedCode || null,
        trimmedGst || null,
        normalizedType || null
      ]
    );

    let created = null;
    try {
      const [[row]] = await pool.query(
        `
        SELECT
          c.id,
          c.name,
          c.display_name,
          c.code,
          c.gst_number,
          c.type,
          c.is_active,
          c.group_id,
          g.name AS group_name,
          c.logo_object_key,
          c.logo_file_name,
          c.logo_file_type
        FROM companies c
        LEFT JOIN ${groupRef} g ON g.id = c.group_id
        WHERE c.id = ?
        `,
        [id]
      );
      created = row;
    } catch (err) {
      if (err?.code === "ER_BAD_FIELD_ERROR") {
        const [[row]] = await pool.query(
          `
          SELECT
            c.id,
            c.name,
            c.code,
            c.gst_number,
            c.type,
            c.is_active,
            c.group_id,
            g.name AS group_name
          FROM companies c
          LEFT JOIN ${groupRef} g ON g.id = c.group_id
          WHERE c.id = ?
          `,
          [id]
        );
        created = row;
      } else {
        throw err;
      }
    }

    res.status(201).json({
      ...created,
      logo_url: created?.logo_object_key ? buildLogoUrl(created.id) : null,
    });
  } catch (err) {
    console.error("Error creating company:", err);
    res.status(500).json({ error: "Failed to create company" });
  }
});

// PUT /api/companies/:id — edit a company. Sites/contacts/jobs join to it live
// by company_id/group, so a rename or group/type change shows up everywhere
// that reads it (Sites list, Contacts, dashboards) with no denormalized copies.
router.put("/:id", auth, requirePermission(PERMISSIONS.UPDATE_CONTACT), async (req, res) => {
  const { id } = req.params;
  const { group_id, name, display_name, code, gst_number, type } = req.body || {};

  const trimmedName = typeof name === "string" ? name.trim() : "";
  // Display name is optional -- left blank, it defaults to the company name.
  const trimmedDisplayName = (typeof display_name === "string" ? display_name.trim() : "") || trimmedName;
  const trimmedCode = typeof code === "string" ? code.trim().toUpperCase() : "";
  const trimmedGst = typeof gst_number === "string" ? gst_number.trim() : "";
  const normalizedType = typeof type === "string" ? type.trim().toUpperCase() : "";
  const allowedTypes = new Set(["INDIVIDUAL", "CORPORATE", "RWA"]);

  if (!trimmedName) {
    return res.status(400).json({ error: "Company name is required" });
  }
  if (normalizedType && !allowedTypes.has(normalizedType)) {
    return res.status(400).json({ error: "Invalid company type" });
  }

  try {
    const groupRef = "`group_name`";

    const [[existingCompany]] = await pool.query("SELECT id FROM companies WHERE id = ?", [id]);
    if (!existingCompany) {
      return res.status(404).json({ error: "Company not found" });
    }

    let resolvedGroupId = group_id || null;
    // Brigade Executive can only edit Brigade companies, and they stay in Brigade Group.
    if (isBrigadeExecutive(req.user)) {
      if (!(await isBrigadeCompany(pool, id))) {
        return res.status(404).json({ error: "Company not found" });
      }
      resolvedGroupId = await getBrigadeGroupId(pool);
    }
    if (resolvedGroupId) {
      const [[group]] = await pool.query(`SELECT id FROM ${groupRef} WHERE id = ?`, [resolvedGroupId]);
      if (!group) {
        return res.status(400).json({ error: "Invalid group" });
      }
    }

    const [duplicates] = await pool.query(
      "SELECT id FROM companies WHERE name = ? AND (group_id <=> ?) AND id != ? AND is_active = 1",
      [trimmedName, resolvedGroupId, id]
    );
    if (duplicates.length > 0) {
      return res.status(409).json({ error: "Company already exists for this group" });
    }

    await pool.query(
      `UPDATE companies
       SET group_id = ?, name = ?, display_name = ?, code = ?, gst_number = ?, type = ?
       WHERE id = ?`,
      [resolvedGroupId, trimmedName, trimmedDisplayName, trimmedCode || null, trimmedGst || null, normalizedType || null, id]
    );

    let updated = null;
    try {
      const [[row]] = await pool.query(
        `
        SELECT
          c.id, c.name, c.display_name, c.code, c.gst_number, c.type, c.is_active,
          c.group_id, g.name AS group_name, c.created_at,
          c.logo_object_key, c.logo_file_name, c.logo_file_type
        FROM companies c
        LEFT JOIN ${groupRef} g ON g.id = c.group_id
        WHERE c.id = ?
        `,
        [id]
      );
      updated = row;
    } catch (err) {
      if (err?.code === "ER_BAD_FIELD_ERROR") {
        const [[row]] = await pool.query(
          `
          SELECT
            c.id, c.name, c.code, c.gst_number, c.type, c.is_active,
            c.group_id, g.name AS group_name, c.created_at
          FROM companies c
          LEFT JOIN ${groupRef} g ON g.id = c.group_id
          WHERE c.id = ?
          `,
          [id]
        );
        updated = row;
      } else {
        throw err;
      }
    }

    res.json({
      ...updated,
      logo_url: updated?.logo_object_key ? buildLogoUrl(updated.id) : null,
    });
  } catch (err) {
    console.error("Error updating company:", err);
    res.status(500).json({ error: "Failed to update company" });
  }
});

// DELETE /api/companies/:id — soft delete. A company can only be removed
// once it has no remaining *active* sites — soft-deleted sites don't count,
// so deleting a company's last site (via the sites soft delete above)
// unblocks this without needing a hard cascade. The company itself is never
// hard-deleted either: this only flips is_active off, so it drops out of
// GET / (and every dropdown built from it) while historical jobs/contacts
// that joined through its sites keep resolving its name fine.
router.delete("/:id", auth, requirePermission(PERMISSIONS.DELETE_CONTACT), async (req, res) => {
  const { id } = req.params;

  try {
    const [[existingCompany]] = await pool.query("SELECT id FROM companies WHERE id = ?", [id]);
    if (!existingCompany) {
      return res.status(404).json({ error: "Company not found" });
    }
    if (isBrigadeExecutive(req.user) && !(await isBrigadeCompany(pool, id))) {
      return res.status(404).json({ error: "Company not found" });
    }

    const [[{ site_count }]] = await pool.query(
      "SELECT COUNT(*) AS site_count FROM sites WHERE company_id = ? AND is_active = 1",
      [id]
    );

    if (site_count > 0) {
      return res.status(400).json({
        error: `This company has ${site_count} site${site_count === 1 ? "" : "s"} assigned to it. Delete ${site_count === 1 ? "that site" : "those sites"} first, then delete the company.`,
        active_sites: site_count,
      });
    }

    await pool.query("UPDATE companies SET is_active = 0 WHERE id = ?", [id]);

    res.json({ success: true, deleted: true });
  } catch (err) {
    console.error("Error deleting company:", err);
    res.status(500).json({ error: "Failed to delete company" });
  }
});

// ---- Group Management: where a company is used, merge duplicates, delete for good ----

// Merging and deleting for good cannot be undone, so only the admin may do it.
const adminOnly = (req, res, next) =>
  req.user?.role === "admin" ? next() : res.status(403).json({ error: "Only the admin can do this" });

function sendError(res, err, message) {
  if (err.status) return res.status(err.status).json({ error: err.message, ...err.extra });
  console.error(`${message}:`, err);
  return res.status(500).json({ error: message });
}

// GET /api/companies/usage - { companyId: { items: [{ label, count }], total } }; a company that is not in it is not used
router.get("/usage", auth, requirePermission(PERMISSIONS.VIEW_CONTACT), async (req, res) => {
  if (isBrigadeExecutive(req.user)) return res.status(403).json({ error: "Not allowed" });
  try {
    res.json(await getUsage(pool));
  } catch (err) {
    sendError(res, err, "Failed to load where companies are used");
  }
});

// GET /api/companies/:id/merge-preview?into=COMP1 - what would move, and what blocks the merge
router.get("/:id/merge-preview", auth, adminOnly, async (req, res) => {
  try {
    res.json(await previewMerge(pool, req.params.id, String(req.query.into || "")));
  } catch (err) {
    sendError(res, err, "Failed to check the merge");
  }
});

// POST /api/companies/:id/merge { into } - move everything of :id to `into`, then remove :id
router.post("/:id/merge", auth, adminOnly, async (req, res) => {
  try {
    res.json(await mergeCompany(pool, req, req.params.id, String(req.body?.into || "")));
  } catch (err) {
    sendError(res, err, "Merge failed, nothing was changed");
  }
});

// DELETE /api/companies/:id/permanent - only a company that is not used anywhere
router.delete("/:id/permanent", auth, adminOnly, async (req, res) => {
  try {
    res.json(await deleteUnusedCompany(pool, req, req.params.id));
  } catch (err) {
    sendError(res, err, "Failed to delete company");
  }
});

// POST /api/companies/:id/logo
router.post(
  "/:id/logo",
  auth,
  requirePermission(PERMISSIONS.UPDATE_CONTACT),
  upload.single("file"),
  async (req, res) => {
    const { id } = req.params;
    const file = req.file;

    if (!file) {
      return res.status(400).json({ error: "Logo file is required" });
    }

    try {
      if (isBrigadeExecutive(req.user) && !(await isBrigadeCompany(pool, id))) {
        return res.status(404).json({ error: "Company not found" });
      }

      if (
        !process.env.MINIO_ENDPOINT ||
        !process.env.MINIO_PORT ||
        !process.env.MINIO_ACCESS_KEY ||
        !process.env.MINIO_SECRET_KEY ||
        !process.env.MINIO_BUCKET
      ) {
        return res.status(500).json({
          error:
            "MinIO is not configured. Please set MINIO_ENDPOINT, MINIO_PORT, MINIO_ACCESS_KEY, MINIO_SECRET_KEY, and MINIO_BUCKET.",
        });
      }

      const [[company]] = await pool.query(
        "SELECT id FROM companies WHERE id = ?",
        [id]
      );
      if (!company) {
        return res.status(404).json({ error: "Company not found" });
      }

      const ext =
        file.originalname.includes(".")
          ? file.originalname.split(".").pop()
          : (file.mimetype || "image/png").split("/").pop();
      const objectKey = `companies/${id}/logo/${uuid()}.${ext}`;

      try {
        const exists = await minioClient.bucketExists(process.env.MINIO_BUCKET);
        if (!exists) {
          await minioClient.makeBucket(
            process.env.MINIO_BUCKET,
            process.env.MINIO_REGION || "us-east-1"
          );
        }
      } catch (bucketErr) {
        console.error("MinIO bucket error:", bucketErr);
        return res.status(500).json({
          error: "MinIO bucket is not available. Please check storage setup.",
        });
      }

      await minioClient.putObject(
        process.env.MINIO_BUCKET,
        objectKey,
        file.buffer,
        file.size,
        {
          "Content-Type": file.mimetype,
        }
      );

      try {
        await pool.query(
          `UPDATE companies
           SET logo_object_key = ?,
               logo_file_name = ?,
               logo_file_type = ?,
               logo_updated_at = NOW()
           WHERE id = ?`,
          [objectKey, file.originalname, file.mimetype, id]
        );
      } catch (dbErr) {
        if (dbErr?.code === "ER_BAD_FIELD_ERROR") {
          return res.status(500).json({
            error:
              "Logo columns are missing in the database. Please run migration 20260402_add_company_logo.sql.",
          });
        }
        throw dbErr;
      }

      res.json({
        success: true,
        logo_url: buildLogoUrl(id),
      });
    } catch (err) {
      console.error("Error uploading company logo:", err);
      res.status(500).json({ error: "Failed to upload logo" });
    }
  }
);

// GET /api/companies/:id/logo
router.get(
  "/:id/logo",
  auth,
  requirePermission(PERMISSIONS.VIEW_CONTACT),
  async (req, res) => {
    const { id } = req.params;

    try {
      const [[company]] = await pool.query(
        `SELECT logo_object_key, logo_file_type, logo_file_name
         FROM companies
         WHERE id = ?`,
        [id]
      );

      if (!company?.logo_object_key) {
        return res.status(404).json({ error: "Logo not found" });
      }

      const stream = await minioClient.getObject(
        process.env.MINIO_BUCKET,
        company.logo_object_key
      );

      res.setHeader("Content-Type", company.logo_file_type || "image/png");
      res.setHeader(
        "Content-Disposition",
        `inline; filename="${company.logo_file_name || "logo"}"`
      );

      stream.pipe(res);
    } catch (err) {
      console.error("Error streaming company logo:", err);
      res.status(500).json({ error: "Failed to load logo" });
    }
  }
);

module.exports = router;
