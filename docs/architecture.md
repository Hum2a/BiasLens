# Architecture

BiasLens is two programs that share a Firestore collection.

```
news APIs and RSS
        │
        ▼
server/main.py  ──►  article_analyser.py  ──►  Firestore "Articles"
                                                      │
                                                      ▼
                                            Next.js client (browser)
```

## Pipeline

`server/main.py` is the only entry point that fetches and uploads news.

1. Load `NEWSAPI_KEY`, `NYT_KEY`, `GUARDIAN_KEY`, `MEDIASTACK_KEY`, and `CURRENTS_KEY` with `python-dotenv`.
2. Call one function per source. Failures are printed and become an empty list so one provider cannot stop the run.
3. Normalise each record to `source`, `title`, `description`, `url`, and `published`.
4. Write `data/all_articles.json`.
5. `analyze_articles_with_bias` adds `sentiment`, `sentiment_score`, `political_bias`, and `keywords`, and writes `data/analyzed_articles.json`.
6. `upload_to_firestore` writes those objects into the `Articles` collection.

Sources and modules:

| Source | Module | Credential |
| --- | --- | --- |
| NewsAPI | `api_scripts/newsapi.py` | `NEWSAPI_KEY` |
| New York Times | `api_scripts/ny_times.py` | `NYT_KEY` |
| The Guardian | `api_scripts/theguardian.py` | `GUARDIAN_KEY` |
| MediaStack | `api_scripts/mediastack.py` | `MEDIASTACK_KEY` |
| Currents | `api_scripts/currents.py` | `CURRENTS_KEY` |
| GDELT | `api_scripts/gdelt_project.py` | none |
| Google News RSS | `api_scripts/google_news.py` | none |
| CNN RSS | `api_scripts/res_scraper.py` | none (URL hardcoded in `main.py`) |

`server/firebase/firebase_config.py` initialises `firebase-admin` from a service account certificate on disk. `firebase_functions.py` uploads the analysed JSON.

`preprocessing.py` is a standalone cleaner (lowercase, URL strip, tokenize, lemmatize). The pipeline does not call it.

## Django package

`server/manage.py` and `server/server/` are a Django 4.2 project with the default SQLite settings and admin URLconf. No view serves articles. The server Dockerfile runs `manage.py runserver`, which would start that empty project, not the pipeline.

## Web app

The home page (`client/src/app/page.tsx`) is a client component. On load it calls `getDocs` on `Articles` through `client/src/app/lib/firebase.js`. Filtering and the list versus grouped toggle happen in the browser.

`client/src/app/api/articles/route.js` exposes the same collection as `GET /api/articles`. The home page does not use that route; it talks to Firestore from the browser.

`client/src/app/articles/[id]/page.js` loads one document by id. The home page links to the publisher URL, not to this route.

SEO helpers (`layout.tsx` metadata, `JsonLd`, `robots.ts`, `sitemap.ts`, `manifest.ts`) describe the product. The canonical URL they publish is `https://biaslens.com`, which does not host this app.

## Bias and sentiment

See [How analysis works](../README.md#how-analysis-works). The model is dictionaries plus VADER. There is no trained classifier and no user account system.
