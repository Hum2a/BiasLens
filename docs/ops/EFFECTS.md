# Visual effects

Every animation, transition or blur on the site is listed in `apps/web/src/effects.ts`. CI fails if the site uses one that is not listed, goes over its size budget, keeps moving when a reader asks for reduced motion, or cannot be switched off.

## Switch an effect off on the live site

```
POST /api/v1/admin/kill {"disabledEffects": ["shimmer"]}
```

Use `["all"]` for every effect and `[]` to turn them back on. It needs an admin key and reaches open pages within about a minute. You can also set `DISABLED_EFFECTS=shimmer` in the deployed settings; the admin route cannot turn that back on.

## Add an effect

1. Add an entry to `EFFECTS`, with its source, licence, size budget and what readers see without it.
2. Start the CSS selector with `:where(:root:not([data-effects-off~="your-id"]))`.
3. If it moves, put it inside `@media (prefers-reduced-motion: no-preference)`. Name any `@keyframes` after the id.
4. Run `npx vitest run apps/web`.

The ticker, spotlight cards, decrypted text and magnetic button named in PRJ-6008 are not on the site and were not added.
