-- The account service owns authentication. No account or profile text belongs
-- in this search index. All identities and searchable terms are keyed hashes.
CREATE TABLE IF NOT EXISTS directory_profiles (
  id TEXT PRIMARY KEY,
  mailbox TEXT NOT NULL UNIQUE,
  object_key TEXT UNIQUE NOT NULL,
  checked_at INTEGER NOT NULL,
  expires INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS directory_expiry ON directory_profiles(expires);
CREATE TABLE IF NOT EXISTS directory_terms (
  term TEXT NOT NULL,
  profile TEXT NOT NULL REFERENCES directory_profiles(id) ON DELETE CASCADE,
  weight INTEGER NOT NULL,
  PRIMARY KEY(term, profile)
);
CREATE INDEX IF NOT EXISTS directory_by_profile ON directory_terms(profile);
CREATE TABLE IF NOT EXISTS directory_contributions (
  owner TEXT NOT NULL,
  profile TEXT NOT NULL REFERENCES directory_profiles(id) ON DELETE CASCADE,
  expires INTEGER NOT NULL,
  PRIMARY KEY(owner, profile)
);
CREATE INDEX IF NOT EXISTS directory_profile_owners ON directory_contributions(profile,expires);
CREATE INDEX IF NOT EXISTS directory_owner_expiry ON directory_contributions(expires);
CREATE TABLE IF NOT EXISTS directory_limits (id TEXT PRIMARY KEY, hits INTEGER NOT NULL, expires INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS directory_limit_expiry ON directory_limits(expires);
CREATE TABLE IF NOT EXISTS directory_suppressed (mailbox TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS directory_retired (object_key TEXT PRIMARY KEY);
CREATE TRIGGER IF NOT EXISTS directory_remove AFTER DELETE ON directory_profiles
BEGIN
  INSERT OR IGNORE INTO directory_retired(object_key) VALUES(OLD.object_key);
END;
CREATE TRIGGER IF NOT EXISTS directory_replace AFTER UPDATE OF object_key ON directory_profiles
WHEN OLD.object_key != NEW.object_key
BEGIN
  INSERT OR IGNORE INTO directory_retired(object_key) VALUES(OLD.object_key);
END;
CREATE TRIGGER IF NOT EXISTS directory_opt_out AFTER INSERT ON directory_suppressed
BEGIN
  DELETE FROM directory_profiles WHERE mailbox=NEW.mailbox;
END;
