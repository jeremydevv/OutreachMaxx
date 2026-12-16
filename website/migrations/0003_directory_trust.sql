-- Existing listings stay private until independently rechecked. No account
-- fields, hardware serials, raw public keys, network addresses or content here.
ALTER TABLE directory_profiles ADD COLUMN record_hash TEXT;
ALTER TABLE directory_profiles ADD COLUMN reviewed_at INTEGER;
ALTER TABLE directory_contributions ADD COLUMN device TEXT;
CREATE TABLE directory_devices (
  owner TEXT PRIMARY KEY,
  device TEXT NOT NULL,
  enrolled INTEGER NOT NULL,
  last_seen INTEGER NOT NULL
);
CREATE INDEX directory_device_owners ON directory_devices(device, last_seen);
CREATE TABLE directory_challenges (id TEXT PRIMARY KEY, expires INTEGER NOT NULL);
CREATE INDEX directory_challenge_expiry ON directory_challenges(expires);
CREATE TABLE directory_events (
  id INTEGER PRIMARY KEY,
  owner TEXT NOT NULL,
  device TEXT,
  reason TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX directory_events_owner ON directory_events(owner,at);
CREATE INDEX directory_events_device ON directory_events(device,at);
CREATE INDEX directory_events_age ON directory_events(at);
CREATE TABLE directory_holds (
  subject TEXT PRIMARY KEY,
  reason TEXT NOT NULL,
  expires INTEGER NOT NULL
);
CREATE INDEX directory_holds_expiry ON directory_holds(expires);
CREATE INDEX directory_review_queue ON directory_profiles(reviewed_at,checked_at);
