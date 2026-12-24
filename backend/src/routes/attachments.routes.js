
const express = require("express");
const sharp = require("sharp");
const router = express.Router();
const { pool } = require("../../db");
const multer = require("multer");
const minioClient = require("../lib/minio");
const { v4: uuid } = require("uuid");
const auth = require("../middleware/auth.middleware");
const requirePermission = require("../middleware/permission.middleware");
const PERMISSIONS = require("../access/permissions");
const { clientPhotoFilter } = require("../services/attachmentVisibility.service");
const upload = multer({
  storage: multer.memoryStorage(),
});
router.get("/:id/view", auth, requirePermission(PERMISSIONS.VIEW_JOB), async (req, res) => {
  const { id } = req.params;
  const connection = await pool.getConnection();

  try {
    // 1. Fetch attachment metadata
    // A client may open only photos of client-visible entries that are not hidden from them.
    const clientOnly =
      req.user.role === "client"
        ? `AND EXISTS (SELECT 1 FROM job_history h WHERE h.id = a.history_id AND h.visible_to_client = 1)
           AND ${await clientPhotoFilter("a")}`
        : "";
    const [[att]] = await connection.query(
      `
      SELECT a.object_key, a.file_type, a.file_name
      FROM job_attachments a
      WHERE a.id = ? ${clientOnly}
      `,
      [id]
    );

    if (!att) {
      return res.status(404).json({ error: "Attachment not found" });
    }

    // 2. Get file stream from MinIO
    const stream = await minioClient.getObject(
      process.env.MINIO_BUCKET,
      att.object_key
    );

    // 3. Set headers
    res.setHeader("Content-Type", att.file_type);
    res.setHeader(
      "Content-Disposition",
      `inline; filename="${att.file_name}"`
    );

    // 4. Pipe to response
    stream.pipe(res);
  } catch (err) {
    console.error("Failed to stream attachment:", err);
    res.status(500).json({ error: "Failed to load attachment" });
  } finally {
    connection.release();
  }

  
});



module.exports = router;
