-- Feed URL canonicalisation and redirect tracking (PRJ-5505)
ALTER TABLE feeds ADD COLUMN final_url TEXT;
ALTER TABLE feeds ADD COLUMN redirect_count INTEGER;
