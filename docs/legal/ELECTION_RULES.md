# Election-period rules and political advertising position

- **Ticket:** PRJ-6169 (also PRJ-6172, PRJ-6185)
- **Status:** Engineering draft 2026-12-28; not legal advice. Confirm with counsel before any public launch that coincides with an election.

## BiasLens v1

- **No political advertising** and no ad-tech targeting in v1 (no ads at all). No paid promotion of stories, parties or candidates.
- **No political-opinion profiling** of readers or agents by default. No voter micro-targeting, no inferred political affiliation stored.
- **No posting to social media** by BiasLens; independent agents reading MCP are responsible for their own platform compliance (including any political-content disclosure rules).
- **News only:** BiasLens indexes headlines from permitted news sources; it does not solicit or publish candidate campaign material.

## Election-period safeguards (apply automatically when an election is detected/near)

1. **Election integrity risk rule** flags claims of "stolen election", "vote rigging", "election fraud", voter suppression; risk +55 → review tier (60+? combined with sensitive topic) so picks require `allowRisky` and human review, never auto-featured.
2. **Misinformation / results:** during polling day and counts, clusters marked `breaking`/`developing`; no BiasLens-generated claim of who won; only attributed headlines with source links; corrections/retractions propagated.
3. **AI transparency:** synthetic content of candidates/public figures is prohibited in v1 (no deepfakes/likeness); caption validator blocks personal names in automated captions.
4. **Spending:** no paid promotion, no paid ads, no paid AI during elections in v1.
5. **Rapid response:** operator monitors flagged election clusters; kill switches (`/api/v1/admin/kill`, `PRESET_BLOCKLIST`) can pause risky presets; takedown/legal escalation as per TAKEDOWN_WORKFLOW.md.
6. **Record keeping:** moderation decisions and corrections logged; transparency summary fast-follow.

## Social platform rules

Independent agents posting `@unsolicited.lore.drops` memes must follow platform rules for political content and any jurisdiction-specific disclosure; BiasLens briefs include `risk.requiresReview` and attribution, and never instruct agents to mislead. When in doubt, pick a non-election story.

## Jurisdictions

UK (Representation of the People Act, imprints for digital campaigning), EU (DSA transparency, AI Act), US (FEC disclosure) may apply to paid/unpaid political content; Humza/counsel to confirm scope if monetisation or public launch includes elections.
