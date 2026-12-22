-- Quotation master: one price per service visit for each service. A quotation's price for a
-- service is now Frequency (the number of services in the plan's period) x this price, in place
-- of a price set for every plan in the price chart.
--
-- crm_quote_service_prices (the old per-plan chart) is left as it is: older app builds still
-- read it, and a service with no price per visit falls back to it.
--
-- Run once (the column is new). NULL = not set yet.
ALTER TABLE `crm_quote_services`
  ADD COLUMN `service_price` DECIMAL(12, 2) NULL AFTER `description`;
