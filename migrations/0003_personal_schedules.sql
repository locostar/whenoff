CREATE TABLE personal_shifts (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('morning', 'day', 'night', 'off', 'vacation')),
  PRIMARY KEY (user_id, date)
);

INSERT INTO personal_shifts (user_id, date, kind)
SELECT DISTINCT user_id, date, kind FROM shifts;

CREATE TABLE personal_events (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  color TEXT NOT NULL,
  title TEXT NOT NULL,
  time TEXT,
  memo TEXT,
  created_at INTEGER NOT NULL
);
INSERT INTO personal_events (id, user_id, date, end_date, color, title, time, memo, created_at)
SELECT id, user_id, date, end_date, color, title, time, memo, created_at FROM events;
CREATE INDEX personal_events_user_date ON personal_events(user_id, date, end_date);

CREATE TRIGGER legacy_shifts_insert AFTER INSERT ON shifts BEGIN
  INSERT INTO personal_shifts (user_id, date, kind) VALUES (NEW.user_id, NEW.date, NEW.kind)
  ON CONFLICT(user_id, date) DO UPDATE SET kind = excluded.kind;
END;
CREATE TRIGGER legacy_shifts_update AFTER UPDATE ON shifts BEGIN
  DELETE FROM personal_shifts WHERE user_id = OLD.user_id AND date = OLD.date AND (OLD.user_id != NEW.user_id OR OLD.date != NEW.date);
  INSERT INTO personal_shifts (user_id, date, kind) VALUES (NEW.user_id, NEW.date, NEW.kind)
  ON CONFLICT(user_id, date) DO UPDATE SET kind = excluded.kind;
END;
CREATE TRIGGER legacy_shifts_delete AFTER DELETE ON shifts BEGIN
  DELETE FROM personal_shifts WHERE user_id = OLD.user_id AND date = OLD.date
    AND NOT EXISTS (SELECT 1 FROM shifts WHERE user_id = OLD.user_id AND date = OLD.date);
END;
CREATE TRIGGER legacy_events_insert AFTER INSERT ON events BEGIN
  INSERT INTO personal_events (id, user_id, date, end_date, color, title, time, memo, created_at)
  VALUES (NEW.id, NEW.user_id, NEW.date, NEW.end_date, NEW.color, NEW.title, NEW.time, NEW.memo, NEW.created_at);
END;
CREATE TRIGGER legacy_events_update AFTER UPDATE ON events BEGIN
  UPDATE personal_events SET user_id = NEW.user_id, date = NEW.date, end_date = NEW.end_date,
    color = NEW.color, title = NEW.title, time = NEW.time, memo = NEW.memo, created_at = NEW.created_at WHERE id = OLD.id;
END;
CREATE TRIGGER legacy_events_delete AFTER DELETE ON events BEGIN
  DELETE FROM personal_events WHERE id = OLD.id;
END;
