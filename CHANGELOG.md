# Changelog

Notable changes to BiasLens, reconstructed from the git history of [Hum2a/BiasLens](https://github.com/Hum2a/BiasLens). Dates are commit dates. This project does not yet use semantic version tags.

## Unreleased

- Repository documentation: README aligned with the code, MIT `LICENSE`, and standard GitHub community files.

## 2025-04-11

- Web app manifest and icons for basic PWA install support.

## 2025-03-22

- API credentials moved out of source where the pipeline reads environment variables.

## 2025-03-20

- README and initial documented project layout.
- Next.js configuration and SEO metadata (Open Graph, Twitter card, JSON-LD, robots, sitemap).

## 2025-02-28

- Pipeline wired to the full set of sources used by `server/main.py`.
- Analysis and upload flow treated as complete for the coursework milestone.

## 2025-02-24

- Visual refresh of the article browser.

## 2024-12-22

- Header layout adjustments.
- Deploy experiments, including a change that stopped the page from calling the Python server directly.
- Environment configuration trials for the hosted front end.

## 2024-12-21

- Initial commit: Next.js client, Python fetchers, sentiment and bias analysis, Firestore upload.
- `.gitignore` for environment files and the Firebase service account JSON.
- Front end prepared for Vercel-style hosting.
- Repeated deploy tests while the hosted build was brought up.
