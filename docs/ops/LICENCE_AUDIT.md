# Open-source licence audit, NOTICE & CI gate (PRJ-6167)

- **Script:** `scripts/check-licences.mjs` (`npm run check:licences`, `npm run licences:write`).
- **What it scans:** every installed package in `package-lock.json` (`node_modules/*` entries, skipping workspace links), reading `node_modules/<pkg>/package.json` (fallback to lockfile licence metadata) for `name`, `version`, SPDX `license` and `repository`.
- **Allowed licences (permissive):** MIT, MIT-0, ISC, Apache-2.0, BSD-2-Clause, BSD-3-Clause, 0BSD, CC0-1.0, Unlicense, BlueOak-1.0.0, Python-2.0, WTFPL, Zlib, Artistic-2.0, CC-BY-4.0, MPL-2.0 (weak copyleft policy: allowed only for unmodified dependencies; flagged for review if modified).
- **Disallowed licences (block in CI):** GPL-2.0/3.0, LGPL family, AGPL-3.0, SSPL-1.0, BUSL-1.1, Commons-Clause, Elastic-2.0, UNLICENSED/proprietary/commercial.
- **Unknown licences (block in CI):** any missing/empty/unparseable SPDX string — zero unknown or disallowed licences are allowed in a release.
- **NOTICE generation:** `npm run licences:write` writes `NOTICE` deterministically (sorted package list with version, licence and repository URL, split into production dependencies and development tooling). `npm run check:licences` fails if NOTICE is missing or out of date, or if any package has an unknown/disallowed licence.
- **CI:** `.github/workflows/ci.yml` runs `npm run check:licences` after `npm ci` (so the scan uses installed package metadata) and before tests/build. JSON summary available with `node scripts/check-licences.mjs --json`.
- **Audit record:** run `npm run check:licences` after dependency changes; update NOTICE in the same PR; review new transitive dependencies for licence compatibility. Workspace packages (`@biaslens/*`) are private MIT code declared in the root `package.json`.
