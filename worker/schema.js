// BinFlip social data (Cloudflare D1). Run by the Worker on start-up: every statement is IF NOT EXISTS.
export const SCHEMA = `
CREATE TABLE IF NOT EXISTS scans (
  user_id TEXT NOT NULL,
  id TEXT NOT NULL,                    -- the scan's id from the phone
  data TEXT NOT NULL,                  -- the scan record as JSON (prices, notes, status...), without photos
  thumb TEXT,                          -- small data:image/jpeg for lists
  has_photo INTEGER NOT NULL DEFAULT 0,
  deleted INTEGER NOT NULL DEFAULT 0,  -- tombstone so other devices remove it too
  updated_at INTEGER NOT NULL,         -- when the user changed it (device clock): newest wins
  synced_at INTEGER NOT NULL,          -- when the server stored it: devices pull everything after their last sync
  PRIMARY KEY (user_id, id)
);
CREATE INDEX IF NOT EXISTS scans_sync ON scans(user_id, synced_at);
CREATE TABLE IF NOT EXISTS scan_photos (
  user_id TEXT NOT NULL,
  id TEXT NOT NULL,
  photo TEXT NOT NULL,
  PRIMARY KEY (user_id, id)
);
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  ident TEXT NOT NULL UNIQUE,          -- normalised email or phone number used to sign in
  name TEXT NOT NULL,
  avatar TEXT NOT NULL DEFAULT '🦝',
  pw_hash TEXT NOT NULL,
  pw_salt TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
CREATE TABLE IF NOT EXISTS login_attempts (
  key TEXT NOT NULL,
  ts INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS login_attempts_key ON login_attempts(key, ts);
CREATE TABLE IF NOT EXISTS lobbies (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  code TEXT NOT NULL UNIQUE,
  owner_id TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS members (
  lobby_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  joined_at INTEGER NOT NULL,
  PRIMARY KEY (lobby_id, user_id)
);
CREATE INDEX IF NOT EXISTS members_user ON members(user_id);
CREATE TABLE IF NOT EXISTS posts (
  id TEXT PRIMARY KEY,
  lobby_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  kind TEXT NOT NULL,                  -- 'pull' (a scanned flip) or 'photo' (food find, haul pic...)
  scan_id TEXT,
  caption TEXT,
  item_name TEXT,
  thumb TEXT,                          -- small JPEG data URL for the feed
  image TEXT,                          -- larger JPEG data URL, loaded when a post is opened
  paid_usd REAL,
  value_usd REAL,                      -- estimated best payout
  sold_usd REAL,
  sold_at INTEGER,
  rating REAL,
  multiple REAL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS posts_lobby ON posts(lobby_id, created_at);
CREATE INDEX IF NOT EXISTS posts_user ON posts(user_id);
CREATE TABLE IF NOT EXISTS reactions (
  post_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  emoji TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (post_id, user_id, emoji)
);
CREATE TABLE IF NOT EXISTS comments (
  id TEXT PRIMARY KEY,
  post_id TEXT,
  meetup_id TEXT,
  user_id TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS comments_post ON comments(post_id, created_at);
CREATE INDEX IF NOT EXISTS comments_meetup ON comments(meetup_id, created_at);
CREATE TABLE IF NOT EXISTS meetups (
  id TEXT PRIMARY KEY,
  lobby_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  title TEXT NOT NULL,
  kind TEXT NOT NULL,
  starts_at INTEGER NOT NULL,
  place TEXT,
  notes TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS meetups_lobby ON meetups(lobby_id, starts_at);
CREATE TABLE IF NOT EXISTS rsvps (
  meetup_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  status TEXT NOT NULL,                -- going | maybe | no
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (meetup_id, user_id)
);
`;
