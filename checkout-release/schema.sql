CREATE TABLE IF NOT EXISTS fr_upgrade (
 id TEXT PRIMARY KEY, owner TEXT NOT NULL, origin TEXT NOT NULL UNIQUE,
 paid INTEGER NOT NULL, five INTEGER NOT NULL, currency TEXT NOT NULL,
 created INTEGER NOT NULL, used INTEGER, opened INTEGER, method TEXT,
 due INTEGER, started INTEGER, approval TEXT, approved_at INTEGER, link TEXT, contract TEXT UNIQUE, payment TEXT UNIQUE,
 settled INTEGER, remaining INTEGER NOT NULL DEFAULT 0 CHECK(remaining BETWEEN 0 AND 4)
);
CREATE INDEX IF NOT EXISTS fr_upgrade_owner ON fr_upgrade(owner,created);
