// Shared by the Group Management routes (groups, companies, sites): merging and deleting for
// good cannot be undone, so only the admin may do it.
const adminOnly = (req, res, next) =>
  req.user?.role === "admin" ? next() : res.status(403).json({ error: "Only the admin can do this" });

// Errors with a status carry a message for the user; anything else is logged and stays generic.
function sendError(res, err, message) {
  if (err.status) return res.status(err.status).json({ error: err.message, ...err.extra });
  console.error(`${message}:`, err);
  return res.status(500).json({ error: message });
}

module.exports = { adminOnly, sendError };
