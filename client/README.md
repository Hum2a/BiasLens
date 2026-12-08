# BiasLens client

Next.js 15 front end for [BiasLens](https://github.com/Hum2a/BiasLens). Setup, environment notes, and scripts are in the [repository README](../README.md).

```bash
npm install
npm run dev
```

The app reads articles from Cloud Firestore (`Articles`) using the config in `src/app/lib/firebase.js`. It does not read `NEXT_PUBLIC_FIREBASE_*` variables.

Production:

```bash
npm run build
npm run start
```

Lint: `npm run lint`.
