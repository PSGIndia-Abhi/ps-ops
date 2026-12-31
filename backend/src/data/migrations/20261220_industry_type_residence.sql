-- "Residence" in the Industry Types master: the Segment choice on the app's New Lead form that
-- opens the residential (home-service) form instead of a commercial lead. A fixed row: the
-- master screen can move it (order) and switch it off/on, but not rename it, and no commercial
-- lead is ever saved with this code (the server refuses it). Placed just above "Other".
-- Insert only; safe to re-run.

INSERT IGNORE INTO `crm_industry_types` (`id`, `code`, `name`, `agreement_word`, `sort_order`) VALUES
  (UUID(), 'residential', 'Residence', 'Residence', 990);
