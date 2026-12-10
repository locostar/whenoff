ALTER TABLE events ADD COLUMN end_date TEXT;
ALTER TABLE events ADD COLUMN color TEXT NOT NULL DEFAULT 'blue';
UPDATE events SET end_date = date;
CREATE INDEX events_group_end_date ON events(group_id, end_date);
