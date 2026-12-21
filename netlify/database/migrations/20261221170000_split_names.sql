-- Extra first names for a shared (split) square. The buyer is still first_name/last_name.
ALTER TABLE orders ADD COLUMN co_names TEXT[] NOT NULL DEFAULT '{}';
