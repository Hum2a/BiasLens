# Security policy

## Supported versions

BiasLens is a single-maintainer project. Security fixes are applied on the default branch (`master`). There are no long-term support releases.

| Version | Supported |
| --- | --- |
| `master` | Yes |
| Older commits | No |

## Reporting a vulnerability

Please do not open a public GitHub issue for a security report.

Use [GitHub private vulnerability reporting](https://github.com/Hum2a/BiasLens/security/advisories/new) for this repository, or contact [@Hum2a](https://github.com/Hum2a) directly. Include what you found, how to reproduce it, and the impact you expect.

You should hear back within 7 days with an acknowledgement, and a follow-up on next steps as soon as the report is understood. If the report is accepted, a fix will be prepared before public discussion.

## Secrets

- Do not commit `.env` files, Firebase service account JSON, or live API keys.
- The client Firebase web config is read from `client/src/app/lib/firebase.js`. Web API keys for Firebase are not secret by themselves, but they should be restricted in the Firebase console. A service account private key is secret.
- If a private key was committed, revoke it in the provider console and issue a new one. History rewrites are a maintainer decision.

## Scope

In scope: the Next.js app, the Python pipeline, dependency and credential handling in this repository.

Out of scope: vulnerabilities in third-party news sites that articles link to, and bias-label disagreements. Those labels are heuristic; see the README.
