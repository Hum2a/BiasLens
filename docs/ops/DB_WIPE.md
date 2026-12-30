# Database Wipe Command (`npm run db:wipe`)

Empties BiasLens data tables cleanly while keeping the databases, schema, migration history (`d1_migrations`, `schema_migrations`), and all `backups/` intact, and reseeds the essential source registry (`publishers` and `feeds`) so the site stays operational.

## Safety rules

1. **Explicit target required**: you must pass `--target production|preview|staging|local`. There is no default target.
2. **Dry run by default**: without `--yes`, nothing is deleted. The command prints every non-empty table, row count, estimated D1 write cost, Neon tables, and warnings.
3. **Double confirmation to execute**: executing requires `--yes` **and** typing the exact phrase `WIPE <target>` (e.g. `WIPE preview` or `WIPE production`), or passing `--confirm "WIPE <target>"` in non-interactive shells.
4. **Protected data**:
   - Never deletes `d1_migrations`, `schema_migrations`, or table schemas.
   - Never deletes databases themselves.
   - Never deletes `backups/` (local or R2 `backups/` prefix, even with `--include-r2`).
5. **D1 write-limit awareness**: mass `DELETE FROM` statements in Cloudflare D1 count every deleted row (plus index/trigger updates) toward the daily D1 write limit (100,000 free/day; 50,000 gate budget). Remote wipes estimated at >= 50,000 writes are blocked unless `--allow-over-budget` is explicitly passed. Neon uses `TRUNCATE TABLE ... RESTART IDENTITY CASCADE`, which has no per-row write limit.

## Usage

```bash
# 1. Dry run (safe — inspects row counts and estimated D1 writes)
npm run db:wipe -- --target preview
npm run db:wipe -- --target production

# 2. Execute against preview (prompts for "WIPE preview")
npm run db:wipe -- --target preview --yes

# 3. Execute against production D1 + Neon (requires CLOUDFLARE_API_TOKEN and NEON_DATABASE_URL)
npm run db:wipe -- --target production --yes

# 4. Also empty the R2 raw feed archive (biaslens-raw), preserving backups/
npm run db:wipe -- --target production --yes --include-r2

# 5. Local SQLite database (for testing)
npm run db:wipe -- --target local --sqlite ./scratch.sqlite --yes --confirm "WIPE local"
```
