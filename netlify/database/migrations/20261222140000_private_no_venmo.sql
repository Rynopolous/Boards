-- The site is private (Ryan and Brock only) and no longer tracks how people pay.
ALTER TABLE orders ALTER COLUMN method SET DEFAULT 'manual';
UPDATE orders SET method = 'manual';
UPDATE orders SET paid_via = 'manual' WHERE paid_via IS NOT NULL;
UPDATE orders SET verified_by = split_part(verified_by, ' (venmo:', 1) WHERE verified_by LIKE '% (venmo:%';
UPDATE orders SET verified_by = 'auto' WHERE verified_by LIKE 'venmo:%';
-- The payments table was empty when this was written. If something has landed in it since, keep it.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM venmo_payments) THEN DROP TABLE venmo_payments; END IF;
END $$;
