# Admin and moderator access (PRJ-6201)

## Roles

| Scope | Can do |
| --- | --- |
| `moderate` | Review the scorers' calls, reports, appeals and memes. Change a label, and join or split story groups |
| `admin` | All of that, plus keys, sources, corrections, switches, privacy requests and the audit log |

Give people `moderate` unless they need more. Issue a key with `POST /api/v1/admin/keys` and `"scopes": ["moderate"]`.

## Second step

1. `POST /api/v1/admin/mfa/enrol` with the key. It returns a secret, shown once, and an address for an authenticator app.
2. `POST /api/v1/admin/session` with `{"code": "123456"}`. The first code finishes the setup.
3. Send the session it returns as `X-BiasLens-Session`, with the same key. It lasts an hour, then you need a new code.

The review page at `/#review` asks for the code itself.

Once a key is set up, it can do nothing privileged without a session, over the API or MCP. Its other scopes keep working. A code works once.

**To require it for everyone:** set up each key first, then set the Worker variable `ADMIN_MFA` to `required`. Until then, keys that are not set up still work without a code.

A rotated key has a new id, so set it up again.

## Lost phone

Another admin runs `DELETE /api/v1/admin/mfa/:keyId`. Nobody can reset their own.

**If you are the only admin (break-glass):** with your Cloudflare login, run this from `apps/api`, then set the key up again the same day and add a note at the next review:

```bash
npx wrangler d1 execute biaslens-db --remote --command "DELETE FROM admin_mfa WHERE key_id = 'KEY_ID'"
```

## Monthly review

1. Open `GET /api/v1/admin/access`. It lists every admin and moderator key and what to question: no second step, never expires, or not used for 30 days.
2. Revoke what nobody needs.
3. `POST /api/v1/admin/access/reviewed` with an optional `note`. The next one is due 31 days later, and the list says when it is overdue.

## Audit log

Every change made with a key is recorded with who, what and when: `GET /api/v1/admin/audit`. The database refuses to change a record, except to remove a name after an erasure request. Records are deleted only by the [retention rules](../legal/RETENTION_POLICY.md).
