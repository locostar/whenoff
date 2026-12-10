CREATE TABLE custom_shift_types (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 20),
  created_at INTEGER NOT NULL,
  UNIQUE (user_id, name)
);

ALTER TABLE personal_shifts ADD COLUMN custom_type_id TEXT REFERENCES custom_shift_types(id);

DROP TRIGGER legacy_shifts_insert;
DROP TRIGGER legacy_shifts_update;
CREATE TRIGGER legacy_shifts_insert AFTER INSERT ON shifts BEGIN
  INSERT INTO personal_shifts (user_id, date, kind) VALUES (NEW.user_id, NEW.date, NEW.kind)
  ON CONFLICT(user_id, date) DO UPDATE SET kind = excluded.kind, custom_type_id = NULL;
END;
CREATE TRIGGER legacy_shifts_update AFTER UPDATE ON shifts BEGIN
  DELETE FROM personal_shifts WHERE user_id = OLD.user_id AND date = OLD.date AND (OLD.user_id != NEW.user_id OR OLD.date != NEW.date);
  INSERT INTO personal_shifts (user_id, date, kind) VALUES (NEW.user_id, NEW.date, NEW.kind)
  ON CONFLICT(user_id, date) DO UPDATE SET kind = excluded.kind, custom_type_id = NULL;
END;
