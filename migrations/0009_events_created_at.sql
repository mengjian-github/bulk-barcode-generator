-- shipsite_events rows created before 0001 gained created_at lack it; backfill the column.
ALTER TABLE shipsite_events ADD COLUMN created_at TEXT;
UPDATE shipsite_events SET created_at = COALESCE(created_at, occurred_at);
