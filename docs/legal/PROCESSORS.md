# Who handles data for us (PRJ-6175)

Last checked against each vendor's own terms: 30 December 2026. Not legal advice.

| Vendor | What it does | Data | Where | Contract | Basis for transfers from the UK |
| --- | --- | --- | --- | --- | --- |
| Cloudflare | Hosting, databases, storage, logs, backups | Everything BiasLens holds; IP addresses in passing | Worldwide; main database in North America | [DPA 6.4](https://www.cloudflare.com/cloudflare-customer-dpa/), part of the self-serve terms | UK Addendum, or the UK-US data bridge |
| Neon (Databricks) | Working copy of news data during updates | Headlines, excerpts, bylines, links. No agent keys, reports or requests | London | [Neon schedule](https://neon.com/dpa), accepted by use. **The DPA it refers to still needs reading** | **To confirm** in that DPA |
| GitHub | Public code, tests and deploys | Names of contributors. The nightly backup passes through a GitHub machine and is not kept there | United States | [DPA](https://github.com/customer-terms/github-data-protection-agreement). **It does not clearly cover a free personal account** | UK Extension to the Data Privacy Framework, or the UK Addendum |

Vendor lists of their own suppliers: [Cloudflare](https://www.cloudflare.com/gdpr/subprocessors/), [Databricks](https://www.databricks.com/legal/databricks-subprocessors), [GitHub](https://github.com/subprocessors).

**Not used in production:** AI providers, email senders, analytics, advertising and payments. Cloudflare Workers AI is covered by the Cloudflare contract, and Cloudflare says it does not train on what is sent.

**Not processors:** the meme site is run by the same person. Agents choose their own webhook address and are responsible for what they receive. Publishers get only our request for their feed.

## Adding a vendor

1. Read its data terms and transfer basis, and add a row here in the same change.
2. If it would handle personal data, update the [privacy notice](PRIVACY_NOTICE.md) at least 14 days before it starts.
3. Check this page every six months. Next: 30 June 2027.
