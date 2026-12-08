# Deployment

There is no live public URL for this repository. `https://biaslens.com` (named in `client/src/app/layout.tsx`, the sitemap, and JSON-LD) redirects to a domain-for-sale page. `https://biaslens.onrender.com` (named in `client/next.config.ts`) returns 404.

## Front end

`client/` is a standard Next.js 15 app.

1. Create a Firebase web app and put its config in `client/src/app/lib/firebase.js`, or change that module to read environment variables before you deploy. Do not rely on `NEXT_PUBLIC_*` names unless you wire them up; the current file ignores them.
2. In the Firebase console, allow the production origin to read the `Articles` collection. The browser reads Firestore directly.
3. Build with Node.js 20:

   ```bash
   cd client
   npm ci
   npm run build
   npm run start
   ```

4. On Vercel, set the root directory to `client` (or deploy only that folder). `npm run build` is the production build. No server-side news fetching happens at request time.

Update `metadata`, `sitemap.ts`, `robots.ts`, and the JSON-LD URLs when you have a real hostname. Until then, search engines will be pointed at a domain this app does not control.

The image config `images.domains` value includes a scheme (`https://…`). Next.js expects a hostname only. Fix that in code when you next change the app; this docs pass does not edit application files.

## Pipeline

Run `server/main.py` on a schedule from a machine that has:

- the Python packages listed in the README
- a `.env` file with provider keys
- the Firebase service account JSON at the path in `firebase_config.py`
- a writable `server/data/` directory for the two JSON files

Firestore is the durable store. JSON files are scratch output. On hosts with an ephemeral disk, losing those files between runs is fine as long as the upload succeeded.

Do not put the service account JSON in the client deployment or in git.

## Containers

Both Dockerfiles are incomplete relative to the current code:

- `client/Dockerfile` starts from Node 16 and will not build Next.js 15 reliably.
- `server/Dockerfile` runs Django `manage.py`, not `main.py`, and copies a missing `requirements.txt`.
- `docker-compose.yml` has no services.

Use the Node and Python commands above until those files are brought in line with the app.
