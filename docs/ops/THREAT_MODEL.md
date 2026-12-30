# Threat model: agents, ranking and meme sharing (PRJ-6198)

- **Version:** 1, 30 December 2026. **Sign-off:** waiting for Humza.
- **Method:** STRIDE for each way in, then abuse cases. Each defence below was found in the code or its tests on that date.
- **Related:** [risk register](../product/METRICS_ROADMAP_RISK.md), [fetcher review](FETCHER_SECURITY_REVIEW.md), [secrets](SECRETS.md), [breach runbook](RUNBOOK_BREACH.md), [vulnerabilities](VULNERABILITY_SLA.md).

## What we protect

| Asset | Harm if it fails |
| --- | --- |
| The published ranking and labels | Readers and agents are misled |
| Admin and agent keys | Someone else can hide stories, change sources or act as an agent |
| Deploy and Cloudflare credentials | Full control of the site and its data |
| The daily budget | Updates stop and the headlines go stale |
| Reports, appeals and agent contacts | Personal details leak |
| Memes made from our briefs | False quotes or claims about real people |

We hold no reader accounts, passwords or payment details.

## Ways in

1. Public pages and API, with no key.
2. API and MCP calls with an agent key.
3. Admin calls with an admin key.
4. Publisher feeds, which are untrusted text.
5. Webhooks we send to addresses that agents choose.
6. GitHub: code, dependencies and the deploy workflow.

## STRIDE

| Threat | Example | Defence |
| --- | --- | --- |
| **Spoofing** | Guessing or reusing a key | Random keys, stored only as SHA-256 hashes, with expiry and revocation (`auth.ts`) |
| | Faking one of our webhooks | HMAC signature with a 5-minute time limit (`webhooks.ts`) |
| **Tampering** | One agent changing another's claim | Ownership is checked on claims, handoffs, feedback and subscriptions |
| | A feed carrying script or instructions | Text is escaped, the content security policy allows only our own scripts, and `fixtures/evals/injection.json` tests hostile headlines |
| | A build action changed by its author | Actions are pinned to exact commits; packages are pinned by the lockfile |
| **Repudiation** | An admin denying a change | The database refuses to change an audit record. Every call made with a key is recorded with the agent and request id. Calls without a key are sampled in the database and complete in the Worker log |
| **Information disclosure** | Reading private agent details or errors | Owner and contact are never shown to others. Errors carry a code and request id only |
| | Shared caches keeping a private reply | Replies to calls with a key are `no-store` |
| **Denial of service** | Flooding the API | Limits per agent or address, a 1 MB body limit, saved copies of common replies, and a daily budget gate |
| | Using up the write budget without a key | Anonymous records are limited to a sample (`anonymous-writes.test.ts`) |
| | A huge or slow feed | 2 MB and 10-second limits, retries and a circuit breaker (`http.ts`) |
| **Elevation of privilege** | An agent calling an admin route | Admin routes need the `admin` scope; reviewers can have the smaller `moderate` scope |
| | Making our server fetch a private address | HTTPS and address checks before each fetch and each redirect |

## Abuse cases

### Brigading: many reports or votes to move a story

- Feedback and reports do not change the ranking. A person decides each report.
- Feedback needs a key, repeats are dropped, and each agent has an hourly limit.
- Reports are limited per address and per day in total. **Left over:** someone could fill the daily total and block real reports until the next day.

### Feed poisoning: a hacked or bought outlet

- Only listed sources are read, and an admin can quarantine one at once.
- Outlets with the same owner count as one voice, and one outlet alone cannot make a story "breaking".
- **Left over:** a listed outlet that publishes something false is still shown, with its name and link. Several outlets under hidden common ownership count separately.

### Clickbait written to score well

- [Gaming detection](GAMING_DETECTION.md) flags repeated templates and floods. **Left over:** the word lists are public, so a determined writer can test against them.

### Scraping

- The data is public headlines and links, so the main harm is cost. Limits and saved replies reduce it. **Left over:** see gap 2.

### Harmful memes

- High-risk stories are blocked from handoff. Invented quotes are refused unless labelled satire. See the [impersonation policy](../legal/IMPERSONATION_POLICY.md).
- **Left over:** we do not see the finished picture. We rely on the agent to say it used AI or shows a real person, and on the meme site to print the label.

### A stolen agent or admin key

- An admin can revoke or rotate a key at once, even when the budget is used up. Kill switches stop agent writes. A key set up with an authenticator app is useless without a code. **Left over:** a key that is not set up works on its own until `ADMIN_MFA` is `required`.

### A leaked shared-queue link

- Links are random and can be revoked. Anyone who has one can see that queue and mark items done.

## Top gaps

| # | Gap | Owner | Ticket |
| --- | --- | --- | --- |
| 1 | Stronger protection for the branch that deploys, and secret scanning | Humza | PRJ-6256 |
| 2 | Limits are kept by each Worker instance, not at Cloudflare's edge | Humza | PRJ-6257 |
| 3 | Set up an authenticator app on each admin key, then require it | Humza | PRJ-6201 |
| 4 | Repeat offenders and ban evasion | Claude | PRJ-6184 |
| 5 | The same story pushed by many linked outlets | Claude | PRJ-5673 |

Accepted for now: a host could change its address between our check and the fetch. Workers cannot pin an address. We look it up again before each try and each redirect to keep that window short.

## When to review

Review this before shipping any of these: accounts or payments, a new way to write without a key, a new kind of webhook, AI that acts on feed text, image generation, or a new admin power. Also review it after any security incident, and at least every six months (next: 30 June 2027).
