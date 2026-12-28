-- Historical lower bound: sum of pslst daily histograms, 8–28 Dec 2026 (partial last day).
CREATE TABLE IF NOT EXISTS fr_analysis_total (
  id INTEGER PRIMARY KEY CHECK(id = 1),
  total INTEGER NOT NULL CHECK(total >= 0)
);
INSERT OR IGNORE INTO fr_analysis_total(id,total) VALUES(1,6493);
