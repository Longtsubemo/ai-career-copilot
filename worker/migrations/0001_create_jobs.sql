-- Job postings pulled from public ATS APIs by the cron trigger (src/jobs.ts).
-- The job analysis is computed on first use and cached here, tagged with its prompt version.
CREATE TABLE jobs (
  id TEXT PRIMARY KEY,              -- "<provider>:<board>:<posting id>"
  board TEXT NOT NULL,              -- "<provider>:<board>", the unit the cron refreshes
  company TEXT NOT NULL,
  title TEXT NOT NULL,
  location TEXT,
  url TEXT NOT NULL,
  description TEXT NOT NULL,        -- plain text, HTML stripped
  fetched_at TEXT NOT NULL,
  analysis TEXT,                    -- JSON JobAnalysisResult, or NULL until first use
  analysis_prompt_version TEXT
);

CREATE INDEX ix_jobs_board ON jobs (board);
