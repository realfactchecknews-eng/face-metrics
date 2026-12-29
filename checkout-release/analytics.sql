-- No identities, tokens or provider payloads. One counter per UTC day and event.
CREATE TABLE IF NOT EXISTS fr_checkout_counts (
  day TEXT NOT NULL,
  pack TEXT NOT NULL,
  method TEXT NOT NULL,
  step TEXT NOT NULL,
  n INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (day,pack,method,step)
) WITHOUT ROWID;
