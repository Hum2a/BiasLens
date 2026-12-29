# BiasLens Python SDK (PRJ-5917)

Zero-dependency Python 3.10+ client mirroring the OpenAPI `/api/v1` surface and TS SDK.

- `BiasLensClient(api_key=..., base_url="https://biaslens.humza.website", max_retries=2)` — sync client (`urllib`).
- `AsyncBiasLensClient` — async wrapper (`asyncio.to_thread`).
- Methods: `health`, `openapi`, `list_stories`/`search_stories`, `get_story`, `get_stories`, `rank_stories`, `pick_for_meme`, `get_brief`, `validate_caption`, `claim_story`, `claim_stories_batch`, `release_claim`, `heartbeat_claim`, `list_my_claims`, `submit_feedback`, `report_story_issue`, `create_handoff`, `get_handoff`, `pick_claim_and_brief`, generic `request`.
- Typed errors map problem+json status/code: `ValidationError` (400/422), `AuthenticationError` (401), `ForbiddenError` (403), `NotFoundError` (404), `ConflictError` (409), `RateLimitError` (429), `ServerError` (5xx), `BiasLensNetworkError`, all subclasses of `BiasLensAPIError`/`BiasLensError` with `status`, `code`, `title`, `detail`, `request_id`, `problem`, `retryable`.
- Idempotency keys passed on claims/feedback/handoff; 429/5xx retried with short backoff.

```python
from biaslens import BiasLensClient
client = BiasLensClient(api_key="bl_live_...")
picked = client.pick_for_meme({"preset": "meme-hunt"})
print(picked["storyId"])
```

Run tests: `cd packages/sdk-python && py -m unittest discover -s tests -v` (or `python3`).
