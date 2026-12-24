CREATE TABLE accounts (
  id TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL
);
CREATE INDEX accounts_by_age ON accounts (created_at);

CREATE TABLE briefs (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  subtitle TEXT NOT NULL,
  date_line TEXT NOT NULL,
  place TEXT NOT NULL,
  language TEXT NOT NULL,
  style TEXT NOT NULL,
  accent TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX briefs_by_account ON briefs (account_id);

CREATE TABLE renders (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  brief_id TEXT NOT NULL REFERENCES briefs (id) ON DELETE CASCADE,
  request_key TEXT,
  status TEXT NOT NULL CHECK (status IN ('queued', 'working', 'done', 'failed')),
  error TEXT,
  created_at INTEGER NOT NULL,
  UNIQUE (account_id, request_key)
);
CREATE INDEX renders_by_account ON renders (account_id, created_at);
CREATE INDEX renders_by_brief ON renders (brief_id);

CREATE TABLE render_files (
  render_id TEXT NOT NULL REFERENCES renders (id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  format TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'done', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  next_at INTEGER NOT NULL,
  svg TEXT,
  PRIMARY KEY (render_id, format)
);

-- The balance is the sum of delta. UNIQUE (reason, ref) makes every kind of booking happen once.
CREATE TABLE credit_ledger (
  id INTEGER PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  delta INTEGER NOT NULL,
  reason TEXT NOT NULL CHECK (reason IN ('welcome', 'render', 'refund', 'purchase')),
  ref TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (reason, ref)
);
CREATE INDEX credit_ledger_by_account ON credit_ledger (account_id);
