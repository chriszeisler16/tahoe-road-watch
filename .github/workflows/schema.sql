CREATE TABLE IF NOT EXISTS monitor (
 id INTEGER PRIMARY KEY CHECK (id=1),
 state TEXT, last_ok TEXT, last_error TEXT,
 owner TEXT, lease_until INTEGER NOT NULL DEFAULT 0
);
INSERT OR IGNORE INTO monitor(id) VALUES(1);
