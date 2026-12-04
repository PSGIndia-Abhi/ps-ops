const express = require("express");
const router = express.Router();

const auth = require("../middleware/auth.middleware");
const requirePermission = require("../middleware/permission.middleware");
const PERMISSIONS = require("../access/permissions");
const { getCollectionDetails, listExecutives, listTargets, saveTarget, listMonthEnd } = require("../controllers/reports.controller");

// Accountant Panel > Reports. Reading needs the same permission as the payment list;
// setting a target needs the same permission as recording a payment.
router.get("/collection", auth, requirePermission(PERMISSIONS.VIEW_PAYMENT), getCollectionDetails);
router.get("/executives", auth, requirePermission(PERMISSIONS.VIEW_PAYMENT), listExecutives);
router.get("/targets", auth, requirePermission(PERMISSIONS.VIEW_PAYMENT), listTargets);
router.put("/targets", auth, requirePermission(PERMISSIONS.CREATE_PAYMENT), saveTarget);
router.get("/month-end", auth, requirePermission(PERMISSIONS.VIEW_PAYMENT), listMonthEnd);

module.exports = router;
