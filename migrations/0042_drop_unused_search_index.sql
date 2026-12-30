-- Nothing reads this full-text index: search runs in memory. It cost extra writes on every story, and D1 cannot export a
-- database that has one, so no backup could be taken (PRJ-6140). It can be rebuilt from articles if search ever needs it.
DROP TRIGGER IF EXISTS articles_ai;
DROP TRIGGER IF EXISTS articles_ad;
DROP TRIGGER IF EXISTS articles_au;
DROP TABLE IF EXISTS articles_fts;
