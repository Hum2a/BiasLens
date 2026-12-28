-- Satire classification, syndication/wire attribution, source roles and corroboration credits
ALTER TABLE articles ADD COLUMN satire_json TEXT;
ALTER TABLE articles ADD COLUMN syndication_json TEXT;
ALTER TABLE story_clusters ADD COLUMN source_roles_json TEXT;
ALTER TABLE story_clusters ADD COLUMN syndication_groups_json TEXT;
ALTER TABLE story_clusters ADD COLUMN corroboration_credits INTEGER;
