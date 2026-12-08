# Development

## Layout

Work on the Next.js app in `client/` and the batch job in `server/`. Keep secrets out of git. `.gitignore` already ignores `.env` and the Firebase admin SDK JSON filename pattern used by this project.

## Front end

```bash
cd client
npm install
npm run dev
```

The dev server uses Turbopack (`next dev --turbopack`) and listens on port 3000.

Firebase is configured in `src/app/lib/firebase.js` as a plain object. Changing project means editing that object (or teaching the file to read environment variables). The README’s older `NEXT_PUBLIC_FIREBASE_*` example is not what the code reads today.

Useful files:

- `src/app/page.tsx` — search, bias `<select>`, list and grouped views
- `src/app/styles.css` — card, header, and sentiment bar styles
- `src/app/globals.css` — Tailwind layers
- `src/app/api/articles/route.js` — server-side list endpoint
- `src/app/articles/[id]/page.js` — single-article page

```bash
npm run lint
npm run build
```

## Pipeline

Install Python packages listed in the README. From `server/`:

```bash
python -m py_compile main.py article_analyser.py preprocessing.py
python main.py
```

`main.py` expects `./data/` to exist when it opens `all_articles.json`. Create that directory before the first run.

The default topic is `technology`. Change `QUERY` and `RSS_FEED_URL` in `main.py` if you want a different slice.

spaCy and NLTK downloads can happen at import time inside `article_analyser.py` and `preprocessing.py`. Prefer downloading models once, as in the README, so imports do not shell out.

## Things that look finished and are not

- `docker-compose.yml` is an empty file.
- `server/Dockerfile` copies `requirements.txt`, which is not in the repository.
- `client/Dockerfile` uses `node:16`. Next.js 15 in this repo needs Node 20.
- Django `runserver` does not collect or serve news.
- `framer-motion` is a dependency and is unused in `src/`.

## Git

Default branch is `master`. Open pull requests against it. See [CONTRIBUTING.md](../CONTRIBUTING.md).
