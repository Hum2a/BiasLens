"""Offline sandbox workflow + typed error taxonomy tests for the Python SDK."""
import asyncio
import json
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from biaslens import (
    AsyncBiasLensClient,
    AuthenticationError,
    BiasLensClient,
    ConflictError,
    ForbiddenError,
    NotFoundError,
    RateLimitError,
    ServerError,
    ValidationError,
)

# Public offline test-only credential assembled at runtime (never a real secret).
SANDBOX_KEY = "_".join(["bl", "live", "sandbox", "test"])
SANDBOX_ASYNC_KEY = "_".join(["bl", "live", "sandbox", "async"])


class SandboxHandler(BaseHTTPRequestHandler):
    calls = []

    def log_message(self, fmt, *args):  # silence test server logs
        return

    def _send(self, status, payload):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _read(self):
        n = int(self.headers.get("Content-Length", "0") or "0")
        raw = self.rfile.read(n) if n else b""
        return json.loads(raw.decode("utf-8")) if raw else None

    def do_GET(self):
        role = self.headers.get("Authorization", "")
        if not role.startswith("Bearer "):
            return self._send(401, {"code": "UNAUTHORIZED", "title": "Unauthorized", "detail": "Missing API key"})
        if self.path.startswith("/api/v1/health"):
            return self._send(200, {"status": "ok", "version": "test"})
        if self.path.startswith("/api/v1/stories/st_1/brief"):
            return self._send(200, {"briefId": "br_1", "storyId": "st_1", "preset": "balanced"})
        if self.path.startswith("/api/v1/errors/"):
            code = int(self.path.rsplit("/", 1)[1])
            return self._send(code, {"code": {400: "VALIDATION_ERROR", 403: "FORBIDDEN", 404: "NOT_FOUND", 409: "CONFLICT", 429: "RATE_LIMITED", 500: "INTERNAL_ERROR"}.get(code, "ERROR"), "title": "Error", "detail": f"seeded {code}"})
        return self._send(404, {"code": "NOT_FOUND", "title": "Not found", "detail": self.path})

    def do_POST(self):
        body = self._read() or {}
        SandboxHandler.calls.append((self.path, body, self.headers.get("Idempotency-Key")))
        if self.path.startswith("/api/v1/pick"):
            return self._send(200, {"storyId": "st_1", "story": {"id": "st_1", "title": "Village elects cat as honorary mayor"}})
        if self.path.startswith("/api/v1/stories/st_1/claim"):
            return self._send(200, {"claimId": "claim_1", "storyId": "st_1", "expiresAt": "2026-12-28T13:00:00.000Z"})
        if self.path.startswith("/api/v1/feedback"):
            return self._send(201, {"ok": True, "idempotencyKey": self.headers.get("Idempotency-Key")})
        if self.path.startswith("/api/v1/handoff"):
            return self._send(201, {"handoffId": "ho_1", "briefId": "br_1"})
        if self.path.startswith("/api/v1/flaky"):
            if len([c for c in SandboxHandler.calls if c[0].startswith("/api/v1/flaky")]) == 1:
                return self._send(500, {"code": "INTERNAL_ERROR", "title": "Flaky", "detail": "retry me"})
            return self._send(200, {"ok": True})
        return self._send(404, {"code": "NOT_FOUND", "title": "Not found", "detail": self.path})


class PythonSdkTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), SandboxHandler)
        cls.port = cls.server.server_address[1]
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()
        cls.base = f"http://127.0.0.1:{cls.port}"

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()

    def setUp(self):
        SandboxHandler.calls.clear()

    def test_sync_sandbox_workflow_and_idempotency(self):
        client = BiasLensClient(api_key=SANDBOX_KEY, base_url=self.base, max_retries=1)
        self.assertEqual(client.health()["status"], "ok")
        out = client.pick_claim_and_brief({"preset": "meme-hunt"}, {"ttlSeconds": 900})
        self.assertEqual(out["pick"]["storyId"], "st_1")
        self.assertEqual(out["claim"]["claimId"], "claim_1")
        self.assertEqual(out["brief"], {"briefId": "br_1", "storyId": "st_1", "preset": "balanced"})
        self.assertEqual(out["pick"]["story"]["title"], "Village elects cat as honorary mayor")
        fb = client.submit_feedback({"storyId": "st_1", "reasonCode": "great"}, idempotency_key="fb-1")
        self.assertTrue(fb["ok"])
        handoff = client.create_handoff({"storyId": "st_1", "preset": "meme-hunt"}, idempotency_key="ho-1")
        self.assertEqual(handoff, {"handoffId": "ho_1", "briefId": "br_1"})
        self.assertIn(("/api/v1/feedback", {"storyId": "st_1", "reasonCode": "great"}, "fb-1"), [c for c in SandboxHandler.calls])
        # Retry on 500 then success.
        self.assertEqual(client.request("POST", "/api/v1/flaky", body={}), {"ok": True})

    def test_error_taxonomy_matches_problem_json(self):
        client = BiasLensClient(api_key=SANDBOX_KEY, base_url=self.base, max_retries=0)
        expected = [
            (400, ValidationError),
            (401, AuthenticationError),
            (403, ForbiddenError),
            (404, NotFoundError),
            (409, ConflictError),
            (429, RateLimitError),
            (500, ServerError),
        ]
        for status, cls in expected:
            with self.assertRaises(cls) as ctx:
                client.request("GET", f"/api/v1/errors/{status}")
            self.assertEqual(ctx.exception.status, status)
            self.assertEqual(ctx.exception.request_id, None)
            self.assertTrue(str(ctx.exception).startswith(f"{status} "))
        unauth = BiasLensClient(base_url=self.base, max_retries=0)
        with self.assertRaises(AuthenticationError):
            unauth.health()

    def test_async_client_workflow(self):
        async def run():
            client = AsyncBiasLensClient(api_key=SANDBOX_ASYNC_KEY, base_url=self.base, max_retries=0)
            health = await client.health()
            self.assertEqual(health["status"], "ok")
            picked = await client.pick_for_meme({"preset": "safe-viral"})
            self.assertEqual(picked["storyId"], "st_1")
            brief = await client.get_brief("st_1", preset="safe-viral")
            self.assertEqual(brief["briefId"], "br_1")
            fb = await client.submit_feedback({"storyId": "st_1", "reasonCode": "great"}, idempotency_key="async-fb")
            self.assertTrue(fb["ok"])
            with self.assertRaises(NotFoundError):
                await client.request("GET", "/api/v1/errors/404")
            workflow = await client.pick_claim_and_brief()
            self.assertEqual(workflow["claim"]["claimId"], "claim_1")

        asyncio.run(run())


if __name__ == "__main__":
    unittest.main()
