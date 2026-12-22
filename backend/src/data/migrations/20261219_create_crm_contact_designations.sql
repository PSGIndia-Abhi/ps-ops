-- Contact designation master for commercial leads (crm_contact_designations).
--
-- The Designation dropdown on the new commercial lead form (contact person: Manager, Owner,
-- Facility Manager ...). Kept by whoever manages leads (sales manager, Managing Director,
-- Personal Assistant - all with MANAGE_LEADS - and admin) from "Contact Designations" in the web
-- Leads app.
--
-- Not the `designations` table: that one is the company's own staff titles (org hierarchy).
--
--   name        the title as shown and as saved: crm_leads.contact_designation keeps the text
--               itself, so renaming or switching off a title never changes a saved lead.
--   sort_order  the order in the dropdown.
--   is_active   a title is never deleted; it is switched off instead.
--
-- "Other" is not stored here: the app always offers it last, with a box to type the title.
--
-- New table + seed only. No existing table is changed. Safe to re-run.

CREATE TABLE IF NOT EXISTS `crm_contact_designations` (
  `id` CHAR(36) NOT NULL,
  `name` VARCHAR(60) NOT NULL,
  `sort_order` INT NOT NULL DEFAULT 0,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `created_at` TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_crm_contact_designations_name` (`name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

INSERT IGNORE INTO `crm_contact_designations` (`id`, `name`, `sort_order`) VALUES
  (UUID(), 'Manager',          10),
  (UUID(), 'Owner',            20),
  (UUID(), 'Facility Manager', 30),
  (UUID(), 'Facility Head',    40),
  (UUID(), 'Security',         50),
  (UUID(), 'Purchase Manager', 60),
  (UUID(), 'Admin',            70),
  (UUID(), 'HR',               80),
  (UUID(), 'Security Manager', 90);
