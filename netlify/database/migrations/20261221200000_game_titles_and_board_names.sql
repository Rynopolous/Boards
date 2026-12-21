-- Game title details from the feed (e.g. "Super Bowl LXI", "AFC Wild Card", the stadium),
-- and whether a board's name was typed by an admin (then it never changes on its own).
ALTER TABLE games ADD COLUMN note TEXT;
ALTER TABLE games ADD COLUMN venue TEXT;
ALTER TABLE boards ADD COLUMN custom_name BOOLEAN NOT NULL DEFAULT FALSE;
-- Refresh linked games on the next scheduled run so names like "TBD @ TBD" get fixed.
UPDATE games SET last_synced_at = NULL WHERE espn_id IS NOT NULL;
