"""BiasLens Python client (sync + async), generated from the OpenAPI /api/v1 surface.

Typed errors mirror the BiasLens error taxonomy (problem+json codes/statuses):
ValidationError (400/422), AuthenticationError (401), ForbiddenError (403),
NotFoundError (404), ConflictError (409), RateLimitError (429), ServerError (5xx).
"""
from __future__ import annotations

import asyncio
import json
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Any, Callable, Dict, Optional, Tuple

__version__ = "1.0.0"


class BiasLensError(Exception):
    """Base SDK error."""


class BiasLensNetworkError(BiasLensError):
    """Transport/DNS/timeout error before an HTTP response was received."""


class BiasLensAPIError(BiasLensError):
    """HTTP error with problem+json taxonomy fields."""

    def __init__(self, status: int, code: str = "ERROR", title: str = "", detail: str = "", request_id: Optional[str] = None, problem: Optional[Dict[str, Any]] = None):
        self.status = status
        self.code = code
        self.title = title
        self.detail = detail
        self.request_id = request_id
        self.problem = problem or {}
        super().__init__(f"{status} {code}: {detail or title}")

    @property
    def retryable(self) -> bool:
        return self.status == 429 or self.status >= 500


class ValidationError(BiasLensAPIError):
    pass


class AuthenticationError(BiasLensAPIError):
    pass


class ForbiddenError(BiasLensAPIError):
    pass


class NotFoundError(BiasLensAPIError):
    pass


class ConflictError(BiasLensAPIError):
    pass


class RateLimitError(BiasLensAPIError):
    pass


class ServerError(BiasLensAPIError):
    pass


_ERROR_BY_STATUS = {
    400: ValidationError,
    422: ValidationError,
    401: AuthenticationError,
    403: ForbiddenError,
    404: NotFoundError,
    409: ConflictError,
    429: RateLimitError,
}
_ERROR_BY_CODE = {
    "VALIDATION_ERROR": ValidationError,
    "UNAUTHORIZED": AuthenticationError,
    "FORBIDDEN": ForbiddenError,
    "NOT_FOUND": NotFoundError,
    "CONFLICT": ConflictError,
    "RATE_LIMITED": RateLimitError,
    "DUPLICATE_MEME": ConflictError,
    "COOLDOWN_ACTIVE": ConflictError,
    "INTERNAL_ERROR": ServerError,
}


def error_from_response(status: int, payload: Any, headers: Optional[Dict[str, str]] = None) -> BiasLensAPIError:
    problem: Dict[str, Any] = payload if isinstance(payload, dict) else {}
    code = str(problem.get("code") or ("INTERNAL_ERROR" if status >= 500 else "ERROR"))
    title = str(problem.get("title") or "")
    detail = str(problem.get("detail") or (payload if isinstance(payload, str) else ""))
    request_id = problem.get("requestId") or (headers or {}).get("x-request-id") or (headers or {}).get("X-Request-Id")
    cls = _ERROR_BY_CODE.get(code) or _ERROR_BY_STATUS.get(status) or (ServerError if status >= 500 else BiasLensAPIError)
    return cls(status=status, code=code, title=title, detail=detail, request_id=request_id, problem=problem)


def _urllib_transport(method: str, url: str, headers: Dict[str, str], body: Optional[bytes], timeout: float) -> Tuple[int, Dict[str, str], Any]:
    req = urllib.request.Request(url, data=body, method=method, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as res:  # noqa: S310 - caller controls base_url
            raw = res.read().decode("utf-8") if res.status != 304 else ""
            hdrs = {k.lower(): v for k, v in res.headers.items()}
            try:
                parsed = json.loads(raw) if raw else None
            except json.JSONDecodeError:
                parsed = raw
            return int(res.status), hdrs, parsed
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8", errors="replace")
        hdrs = {k.lower(): v for k, v in (e.headers or {}).items()}
        try:
            parsed = json.loads(raw) if raw else None
        except json.JSONDecodeError:
            parsed = raw
        return int(e.code), hdrs, parsed
    except (urllib.error.URLError, TimeoutError, OSError) as e:
        raise BiasLensNetworkError(str(e)) from e


class BiasLensClient:
    """Synchronous BiasLens API client with retries, idempotency keys and typed errors."""

    def __init__(self, api_key: Optional[str] = None, base_url: str = "https://biaslens.humza.website", timeout: float = 30.0, max_retries: int = 2, transport: Optional[Callable[[str, str, Dict[str, str], Optional[bytes], float], Tuple[int, Dict[str, str], Any]]] = None, user_agent: str = "biaslens-python/1.0.0"):
        self.api_key = api_key
        self.base_url = base_url.rstrip("/")
        self.timeout = timeout
        self.max_retries = max(0, int(max_retries))
        self.transport = transport or _urllib_transport
        self.user_agent = user_agent

    def _headers(self, idempotency_key: Optional[str] = None) -> Dict[str, str]:
        headers = {"Accept": "application/json", "User-Agent": self.user_agent}
        if self.api_key:
            headers["Authorization"] = f"Bearer {self.api_key}"
        if idempotency_key:
            headers["Idempotency-Key"] = idempotency_key
        return headers

    def request(self, method: str, path: str, query: Optional[Dict[str, Any]] = None, body: Any = None, idempotency_key: Optional[str] = None) -> Any:
        url = self.base_url + path
        if query:
            cleaned = {k: str(v).lower() if isinstance(v, bool) else str(v) for k, v in query.items() if v is not None}
            if cleaned:
                url += "?" + urllib.parse.urlencode(cleaned)
        headers = self._headers(idempotency_key)
        data: Optional[bytes] = None
        if body is not None:
            headers["Content-Type"] = "application/json"
            data = json.dumps(body).encode("utf-8")
        last_error: Optional[BiasLensAPIError] = None
        for attempt in range(self.max_retries + 1):
            status, resp_headers, payload = self.transport(method.upper(), url, headers, data, self.timeout)
            if 200 <= status < 300:
                return payload
            err = error_from_response(status, payload, resp_headers)
            if not err.retryable or attempt >= self.max_retries:
                raise err
            last_error = err
            time.sleep(min(1.0, 0.1 * (2 ** attempt)))
        raise last_error or BiasLensNetworkError("request failed")

    # ---- /api/v1 surface (mirrors TS SDK) ----
    def health(self) -> Any:
        return self.request("GET", "/api/v1/health")

    def openapi(self) -> Any:
        return self.request("GET", "/api/v1/openapi.json")

    def list_stories(self, **query: Any) -> Any:
        return self.request("GET", "/api/v1/stories", query=query)

    search_stories = list_stories

    def get_story(self, story_id: str, mode: Optional[str] = None) -> Any:
        return self.request("GET", f"/api/v1/stories/{urllib.parse.quote(story_id, safe='')}", query={"mode": mode})

    def get_stories(self, ids: list[str], mode: Optional[str] = None) -> Any:
        return self.request("POST", "/api/v1/stories/batch", body={"ids": ids, "mode": mode})

    def rank_stories(self, payload: Dict[str, Any]) -> Any:
        return self.request("POST", "/api/v1/rank", body=payload)

    def pick_for_meme(self, payload: Optional[Dict[str, Any]] = None) -> Any:
        return self.request("POST", "/api/v1/pick", body=payload or {})

    def get_brief(self, story_id: str, preset: Optional[str] = None, tone: Optional[str] = None, mode: Optional[str] = None) -> Any:
        return self.request("GET", f"/api/v1/stories/{urllib.parse.quote(story_id, safe='')}/brief", query={"preset": preset, "tone": tone, "mode": mode})

    def validate_caption(self, text: str, source_url: Optional[str] = None, story_id: Optional[str] = None) -> Any:
        return self.request("POST", "/api/v1/captions/validate", body={"text": text, "sourceUrl": source_url, **({"storyId": story_id} if story_id else {})})

    def claim_story(self, story_id: str, payload: Optional[Dict[str, Any]] = None, idempotency_key: Optional[str] = None) -> Any:
        body = dict(payload or {})
        return self.request("POST", f"/api/v1/stories/{urllib.parse.quote(story_id, safe='')}/claim", body=body, idempotency_key=idempotency_key or body.get("idempotencyKey"))

    def claim_stories_batch(self, payload: Dict[str, Any], idempotency_key: Optional[str] = None) -> Any:
        return self.request("POST", "/api/v1/claims/batch", body=payload, idempotency_key=idempotency_key or payload.get("idempotencyKey"))

    def release_claim(self, claim_id: str) -> Any:
        return self.request("POST", f"/api/v1/claims/{urllib.parse.quote(claim_id, safe='')}/release", body={})

    def heartbeat_claim(self, claim_id: str, ttl_seconds: Optional[int] = None) -> Any:
        body = {"ttlSeconds": ttl_seconds} if ttl_seconds is not None else {}
        return self.request("POST", f"/api/v1/claims/{urllib.parse.quote(claim_id, safe='')}/heartbeat", body=body)

    def list_my_claims(self, status: Optional[str] = None, include_expired: Optional[bool] = None) -> Any:
        return self.request("GET", "/api/v1/claims/mine", query={"status": status, "includeExpired": include_expired})

    def submit_feedback(self, payload: Dict[str, Any], idempotency_key: Optional[str] = None) -> Any:
        return self.request("POST", "/api/v1/feedback", body=payload, idempotency_key=idempotency_key or payload.get("idempotencyKey"))

    def report_story_issue(self, story_id: str, issue: str, note: Optional[str] = None, idempotency_key: Optional[str] = None) -> Any:
        return self.request("POST", f"/api/v1/stories/{urllib.parse.quote(story_id, safe='')}/report", body={"issue": issue, "note": note}, idempotency_key=idempotency_key)

    def create_handoff(self, payload: Dict[str, Any], idempotency_key: Optional[str] = None) -> Any:
        return self.request("POST", "/api/v1/handoff", body=payload, idempotency_key=idempotency_key)

    def get_handoff(self, handoff_id: str) -> Any:
        return self.request("GET", f"/api/v1/handoffs/{urllib.parse.quote(handoff_id, safe='')}")

    def pick_claim_and_brief(self, pick: Optional[Dict[str, Any]] = None, claim: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        """Helper: pick a story, claim it and fetch its MemeBrief in one call."""
        picked = self.pick_for_meme(pick or {})
        story_id = picked.get("storyId") or (picked.get("story") or {}).get("id")
        if not story_id:
            raise BiasLensError("pick_for_meme response missing storyId")
        claimed = self.claim_story(story_id, claim or {})
        brief = self.get_brief(story_id, preset=(pick or {}).get("preset"))
        return {"pick": picked, "claim": claimed, "brief": brief}


class AsyncBiasLensClient:
    """Async wrapper over the sync client (runs blocking transport in a thread)."""

    def __init__(self, *args: Any, **kwargs: Any):
        self._client = BiasLensClient(*args, **kwargs)

    async def request(self, method: str, path: str, query: Optional[Dict[str, Any]] = None, body: Any = None, idempotency_key: Optional[str] = None) -> Any:
        return await asyncio.to_thread(self._client.request, method, path, query, body, idempotency_key)

    async def health(self) -> Any:
        return await asyncio.to_thread(self._client.health)

    async def pick_for_meme(self, payload: Optional[Dict[str, Any]] = None) -> Any:
        return await asyncio.to_thread(self._client.pick_for_meme, payload)

    async def claim_story(self, story_id: str, payload: Optional[Dict[str, Any]] = None, idempotency_key: Optional[str] = None) -> Any:
        return await asyncio.to_thread(self._client.claim_story, story_id, payload, idempotency_key)

    async def get_brief(self, story_id: str, preset: Optional[str] = None, tone: Optional[str] = None, mode: Optional[str] = None) -> Any:
        return await asyncio.to_thread(self._client.get_brief, story_id, preset, tone, mode)

    async def submit_feedback(self, payload: Dict[str, Any], idempotency_key: Optional[str] = None) -> Any:
        return await asyncio.to_thread(self._client.submit_feedback, payload, idempotency_key)

    async def create_handoff(self, payload: Dict[str, Any], idempotency_key: Optional[str] = None) -> Any:
        return await asyncio.to_thread(self._client.create_handoff, payload, idempotency_key)

    async def pick_claim_and_brief(self, pick: Optional[Dict[str, Any]] = None, claim: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        return await asyncio.to_thread(self._client.pick_claim_and_brief, pick, claim)
