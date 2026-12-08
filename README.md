# BiasLens

**See how the same story is told from different sides of the press.**

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Next.js](https://img.shields.io/badge/Next.js-15-black)](https://nextjs.org/)
[![Python](https://img.shields.io/badge/Python-3.10%2B-3776AB)](https://www.python.org/)

<p align="center">
  <img src="client/public/BiasLens.jpg" alt="BiasLens logo" width="200" />
</p>

BiasLens collects headlines from several news APIs and RSS feeds, scores each item for sentiment and a coarse political lean, stores the results in Firebase Firestore, and shows them in a Next.js reader. You can search by keyword, filter by Left, Center, or Right, and switch between a flat list and a view grouped by source.

This is a reading aid, not a verdict. Bias labels come from a fixed outlet map plus keyword counts. They are a starting point for comparison, not a measure of truth.

## Contents

- [Features](#features)
- [Tech stack](#tech-stack)
- [Getting started](#getting-started)
- [Scripts](#scripts)
- [Project structure](#project-structure)
- [How analysis works](#how-analysis-works)
- [Deployment](#deployment)
- [Contributing](#contributing)
- [Licence](#licence)
- [Contact](#contact)

## Features

- Pulls articles from NewsAPI, The New York Times, The Guardian, MediaStack, Currents, GDELT, Google News RSS, and a CNN RSS feed
- Labels each article Left, Center, or Right using a source table and keyword lists
- Scores sentiment with NLTK VADER (about −1 to +1) and shows Positive, Neutral, or Negative
- Search, bias filter, list view, and source-grouped view in the web UI
- Article cards link out to the original story; `/articles/[id]` can also load one Firestore document
- Web app manifest and icons for a basic installable front end
- Batch upload of analysed articles into a Firestore `Articles` collection

## Tech stack

| Layer | What it uses |
| --- | --- |
| Web app | Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS, custom CSS |
| Data on the client | Firebase JS SDK, Firestore collection `Articles` |
| Pipeline | Python script `server/main.py` |
| NLP | NLTK (VADER, tokenizers), spaCy `en_core_web_sm` |
| News access | `requests`, `feedparser`, provider APIs and public RSS |
| Storage | Cloud Firestore via `firebase-admin` |
| Hosting (intended) | Front end on Vercel or any Next.js host; pipeline as a scheduled job |

`framer-motion` is listed in `client/package.json`. The current pages do not import it. Tailwind is loaded from `globals.css`; most of the home page is styled in `client/src/app/styles.css`.

A Django 4.2 project lives under `server/server/` (`manage.py`, settings, WSGI/ASGI). It is a scaffold. The news pipeline does not go through Django views.

## Getting started

### Prerequisites

- Node.js 20 (Next.js 15 does not support the Node 16 image in `client/Dockerfile`)
- Python 3.10 or newer
- A Firebase project with a Firestore database and a service account JSON file
- API keys for the providers you want to call (GDELT and the RSS feeds do not need a key)

There is no `server/requirements.txt` in this repository, even though `server/Dockerfile` expects one. Install the libraries the scripts import:

```bash
pip install requests python-dotenv feedparser nltk spacy firebase-admin
python -m spacy download en_core_web_sm
python -m nltk.downloader vader_lexicon punkt stopwords wordnet
```

`preprocessing.py` also expects the NLTK `stopwords` and `wordnet` data. Django is only needed if you run `manage.py`.

### Front end

```bash
cd client
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

The client reads Firebase settings from `client/src/app/lib/firebase.js`. It does **not** load `NEXT_PUBLIC_*` variables. To point a local copy at your own project, replace the config object in that file with values from the Firebase console. Do not commit new service-account files or private keys.

An empty `Articles` collection shows “No articles found”. Run the pipeline (below) against the same Firebase project before expecting cards.

`GET /api/articles` returns the same collection as JSON.

### Pipeline

From `server/`:

```bash
cd server
```

Create a `.env` file (gitignored). Use your own keys. Leave a variable empty to skip that provider; `main.py` catches fetch errors and continues.

```bash
NEWSAPI_KEY=
NYT_KEY=
GUARDIAN_KEY=
MEDIASTACK_KEY=
CURRENTS_KEY=
```

Place the Firebase service account JSON where `server/firebase/firebase_config.py` expects it (a path under `server/firebase/`). That filename pattern is gitignored. Do not commit the JSON file.

The default query is the string `technology`, and the RSS URL is CNN’s edition feed. Both are set in `server/main.py`.

```bash
python main.py
```

The script writes `server/data/all_articles.json` and `server/data/analyzed_articles.json`, then uploads the analysed file to Firestore. Create the `server/data/` directory first if it is not there.

## Scripts

From `client/`:

| Command | Purpose |
| --- | --- |
| `npm run dev` | Next.js dev server with Turbopack |
| `npm run build` | Production build |
| `npm run start` | Serve the production build |
| `npm run lint` | `next lint` |

From `server/`:

| Command | Purpose |
| --- | --- |
| `python main.py` | Fetch, analyse, and upload articles |
| `python manage.py runserver` | Django scaffold only; no news API routes |

## Project structure

```
BiasLens/
├── client/                         # Next.js app
│   ├── public/                     # Logo and static SVGs
│   ├── src/app/
│   │   ├── page.tsx                # Search, filter, list and grouped views
│   │   ├── articles/[id]/page.js   # Single Firestore article
│   │   ├── api/articles/route.js   # JSON list of articles
│   │   ├── lib/firebase.js         # Firebase web config
│   │   ├── components/             # JSON-LD helper
│   │   ├── styles.css              # Home page styles
│   │   ├── layout.tsx              # Metadata
│   │   ├── manifest.ts             # Web app manifest
│   │   ├── robots.ts
│   │   └── sitemap.ts
│   ├── Dockerfile                  # Node image; see Deployment notes
│   └── package.json
├── server/
│   ├── main.py                     # Batch pipeline entry point
│   ├── article_analyser.py         # VADER sentiment and bias labels
│   ├── preprocessing.py            # Text cleaning helper (not called by main.py)
│   ├── api_scripts/                # One module per news source
│   ├── firebase/                   # Admin SDK init and Firestore upload
│   ├── server/                     # Unused Django project package
│   ├── manage.py
│   └── Dockerfile                  # Expects requirements.txt, which is absent
├── docker-compose.yml              # Present and empty
├── docs/                           # Architecture, development, deployment
├── LICENSE
└── README.md
```

## How analysis works

`article_analyser.py` does two things:

1. **Source prior.** A dictionary maps well-known outlet names (CNN, Fox News, Reuters, BBC, and others) to Left, Right, or Center.
2. **Keyword counts.** Separate left-leaning and right-leaning phrase lists are counted in the title and description. The higher count wins. If the counts tie, the source prior is kept. Unknown sources with no keyword signal are labeled Center.

Sentiment uses VADER’s compound score:

- above 0.05 → Positive
- below −0.05 → Negative
- otherwise → Neutral

The home page draws a bar from that score and a colour tag for the bias label. Cards link to `article.url` on the publisher’s site.

`preprocessing.py` lowercases text, strips URLs, tokenizes, and lemmatizes. Nothing in `main.py` imports it.

## Deployment

The metadata in `client/src/app/layout.tsx` names `https://biaslens.com`. That hostname is not serving this app (it redirects to a domain marketplace). `client/next.config.ts` lists `https://biaslens.onrender.com` as an image domain; that host returns 404. Treat both as placeholders in source, not as a live demo.

A practical split:

- Build and host `client/` on Vercel, Netlify, or any Node host that can run Next.js 15. Set the Firebase web config to the project that holds `Articles`.
- Run `python main.py` on a schedule (cron, GitHub Actions, or a worker) wherever the service account file and API keys are available. The filesystem on many free hosts is ephemeral, so Firestore is the store that matters; the JSON files under `server/data/` are intermediate output.

`docker-compose.yml` is empty. The Dockerfiles are sketches: the client image uses Node 16, which is too old for this Next.js version, and the server image copies a `requirements.txt` that is not in the repo. Prefer the npm and pip commands above until those files are updated.

More detail is in [docs/deployment.md](docs/deployment.md), [docs/architecture.md](docs/architecture.md), and [docs/development.md](docs/development.md).

## Contributing

Issues and pull requests are welcome. Please read [CONTRIBUTING.md](CONTRIBUTING.md) and the [Code of Conduct](CODE_OF_CONDUCT.md). Security reports go through [SECURITY.md](SECURITY.md), not public issues.

## Licence

MIT. Copyright (c) 2026 Humza Butt. See [LICENSE](LICENSE).

## Contact

Humza Butt — GitHub [@Hum2a](https://github.com/Hum2a) — repository [Hum2a/BiasLens](https://github.com/Hum2a/BiasLens).

Questions about using the project: [SUPPORT.md](SUPPORT.md).
