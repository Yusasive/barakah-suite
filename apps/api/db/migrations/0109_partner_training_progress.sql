-- 0109_partner_training_progress.sql
-- How much of each training video a partner has watched (the highest share seen, 0 to 100). The partner hub plays
-- the videos in the page and reports progress; completing the training needs the required video of every topic
-- watched to at least 80% (TRAINING_WATCH_PCT in @barakah/contracts).

CREATE TABLE IF NOT EXISTS partner_training_progress (
  partner_id  UUID        NOT NULL REFERENCES platform_agents(id) ON DELETE CASCADE,
  video_id    TEXT        NOT NULL CHECK (length(video_id) BETWEEN 1 AND 32),
  watched_pct SMALLINT    NOT NULL CHECK (watched_pct BETWEEN 0 AND 100),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (partner_id, video_id)
);

GRANT SELECT, INSERT, UPDATE ON partner_training_progress TO barakah_platform;
