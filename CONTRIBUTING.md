# Contributing to BiasLens

Thanks for helping improve BiasLens. The project is maintained by Humza Butt ([@Hum2a](https://github.com/Hum2a)).

## Ground rules

- Be respectful. The [Code of Conduct](CODE_OF_CONDUCT.md) applies to issues, pull requests, and discussions.
- Open a bug or feature issue before a large change so the direction is clear. Small fixes can go straight to a pull request.
- Do not commit API keys, Firebase service account JSON, `.env` files, or other secrets. Use placeholders in examples.
- Keep pull requests focused. Documentation-only changes are welcome.

## Setup

Follow [Getting started](README.md#getting-started) in the README and [docs/development.md](docs/development.md). You need Node.js 20 for `client/` and Python 3.10+ for `server/`.

## What to change

- Web UI and the articles API live under `client/src/app/`.
- Fetch, scoring, and Firestore upload live under `server/`. `python main.py` is the pipeline. `manage.py` is an unused Django scaffold.
- User-facing docs belong in `README.md` and `docs/`.

## Checks before you open a pull request

From `client/`:

```bash
npm run lint
npm run build
```

For Python changes, run `python main.py` only with your own keys and a Firebase project you control. A dry import check is enough when you cannot call external APIs:

```bash
cd server
python -m py_compile main.py article_analyser.py preprocessing.py
```

## Pull requests

Use the pull request template. Describe what changed and how you tested it. Screenshots help for UI work.

## Reporting issues

Use the bug or feature templates under `.github/ISSUE_TEMPLATE`. For vulnerabilities, follow [SECURITY.md](SECURITY.md) instead of filing a public issue.
