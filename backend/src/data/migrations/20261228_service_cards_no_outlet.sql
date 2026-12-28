-- Service cards for a billing customer that has no outlet (site) yet, and the visit count an admin
-- enters when uploading a card (Service cards > Missing > Upload, one entry per technician).
--
-- An admin can upload a customer's service card from Service cards > Missing even when the customer
-- has no outlet set up: the card is saved with site_id NULL (company_id = the customer). When the
-- customer's first outlet is added (POST /api/sites), its outlet-less cards move to that outlet
-- (history action MOVED). Until then they are not in the client portal / SOS (both go by outlet).
--
-- Safe to run once. Rollback (only while no card has site_id NULL):
--   ALTER TABLE service_cards MODIFY site_id varchar(20) NOT NULL;
--   ALTER TABLE service_cards DROP COLUMN visits;
--   ALTER TABLE service_card_history MODIFY action enum('UPLOADED','REPLACED','APPROVED','REJECTED','WITHDRAWN','DELETED') NOT NULL;

ALTER TABLE service_cards MODIFY site_id varchar(20) NULL;

ALTER TABLE service_card_history
  MODIFY action enum('UPLOADED','REPLACED','APPROVED','REJECTED','WITHDRAWN','DELETED','MOVED') NOT NULL;

-- The technician's visits that month as entered by the admin on upload (NULL = not entered).
ALTER TABLE service_cards ADD COLUMN visits SMALLINT UNSIGNED NULL AFTER note;
