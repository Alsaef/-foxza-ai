-- Foxza AI admin settings (e.g. OTCharts API key set from admin dashboard)
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
