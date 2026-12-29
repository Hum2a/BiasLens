-- Visual potential + format-fit rubric persisted on every story/headline (PRJ-5762..5769)
ALTER TABLE articles ADD COLUMN visual_json TEXT;
