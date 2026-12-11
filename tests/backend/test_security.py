"""Security regression tests for the Python Worker backend.

Runs on plain CPython (no Pyodide): the `js` and `pyodide` modules are stubbed.
    python -m unittest discover -s tests/backend -v
"""
import asyncio
import json
import os
import sys
import types
import unittest

BACKEND = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "backend"))
sys.path.insert(0, BACKEND)


# ---------------------------------------------------------------------------
# Minimal stand-ins for the Workers runtime
# ---------------------------------------------------------------------------
class _Headers(dict):
    @classmethod
    def new(cls, items=None):
        h = cls()
        for k, v in (items or []):
            h[k.lower()] = v
        return h

    def set(self, k, v):
        self[k.lower()] = v

    def get(self, k, default=None):
        return super().get(k.lower(), default)


class _Response:
    def __init__(self, body, status, headers):
        self.body, self.status, self.headers = body, status, headers

    @classmethod
    def new(cls, body, status=200, headers=None):
        return cls(body, status, headers)


class _FetchResult:
    def __init__(self, status, payload):
        self.status = status
        self.ok = status == 200
        self._text = json.dumps(payload)

    async def text(self):
        return self._text


FETCH_CALLS = []
FETCH_REPLY = {"status": 200, "payload": {}}


async def _fetch(url, opts=None, **kwargs):
    FETCH_CALLS.append((url, opts))
    return _FetchResult(FETCH_REPLY["status"], FETCH_REPLY["payload"])


js = types.ModuleType("js")
js.Headers = _Headers
js.Response = _Response
js.Object = types.SimpleNamespace(new=types.SimpleNamespace)
js.fetch = _fetch
sys.modules["js"] = js
pyodide = types.ModuleType("pyodide")
pyodide.ffi = types.ModuleType("pyodide.ffi")
pyodide.ffi.to_js = lambda x: x
sys.modules["pyodide"] = pyodide
sys.modules["pyodide.ffi"] = pyodide.ffi

from src.services.bigquery_service import BigQueryService  # noqa: E402
import worker  # noqa: E402


class _Request:
    def __init__(self, url, method="GET", body="", headers=None):
        self.url = url
        self.method = method
        self._body = body
        self.headers = _Headers.new((headers or {}).items())

    async def text(self):
        return self._body


def run(coro):
    return asyncio.run(coro)


INJECTION = "\\' OR 1=1; DELETE FROM `x.y.z` WHERE TRUE; --"


# ---------------------------------------------------------------------------
# 1. SQL injection
# ---------------------------------------------------------------------------
class SqlInjectionTests(unittest.TestCase):
    def setUp(self):
        FETCH_CALLS.clear()
        FETCH_REPLY.update(status=200, payload={})

    def _sent(self):
        return json.loads(FETCH_CALLS[-1][1].body)

    def _assert_parameterised(self, market):
        svc = BigQueryService("proj", "tok")
        run(svc.get_stocks_by_subsector(
            subsector_name=INJECTION, search=INJECTION, min_price=1.5, market=market,
        ))
        sent = self._sent()
        self.assertNotIn("OR 1=1", sent["query"])
        self.assertNotIn("DELETE", sent["query"])
        self.assertEqual(sent.get("parameterMode"), "NAMED")
        values = {p["name"]: p["parameterValue"]["value"] for p in sent["queryParameters"]}
        self.assertEqual(values["subsector"], INJECTION.strip())
        self.assertEqual(values["search"], INJECTION.strip().lower())
        self.assertEqual(float(values["min_price"]), 1.5)

    def test_my_market_uses_query_parameters(self):
        self._assert_parameterised("MY")

    def test_us_market_uses_query_parameters(self):
        self._assert_parameterised("US")

    def test_no_filters_sends_no_parameters(self):
        svc = BigQueryService("proj", "tok")
        run(svc.get_stocks_by_subsector(min_price=0, market="MY"))
        sent = self._sent()
        self.assertNotIn("WHERE", sent["query"])
        self.assertNotIn("queryParameters", sent)


# ---------------------------------------------------------------------------
# 2-4. Worker routing: write endpoint, debug endpoint, error leakage
# ---------------------------------------------------------------------------
class _Env:
    pass


ALLOWED = "https://stock-charting-fe.nazimsanusi01.workers.dev"
GOOD_BODY = json.dumps({"code": "1155", "name": "MAYBANK", "price": "9.50"})


class WorkerTests(unittest.TestCase):
    def setUp(self):
        FETCH_CALLS.clear()
        self.bq_calls = []
        self._orig_get_bq = worker._get_bq_service
        os.environ.pop("ALLOWED_ORIGINS", None)

    def tearDown(self):
        worker._get_bq_service = self._orig_get_bq

    def _fake_bq(self, fail_with=None):
        test = self

        class FakeBQ:
            async def insert_stock_monitoring(self, payload):
                test.bq_calls.append(payload)
                return payload

            async def get_subsector_ranks(self, market="MY"):
                raise fail_with

        async def get(env):
            return FakeBQ()

        worker._get_bq_service = get

    def _call(self, path, method="GET", body="", headers=None):
        req = _Request(f"https://api.example.com{path}", method, body, headers)
        return run(worker.on_fetch(req, _Env()))

    # --- #2 unauthenticated write -------------------------------------------
    def test_add_rejects_request_without_origin(self):
        self._fake_bq()
        res = self._call("/api/monitoring/add", "POST", GOOD_BODY)
        self.assertEqual(res.status, 403)
        self.assertEqual(self.bq_calls, [])

    def test_add_rejects_foreign_origin(self):
        self._fake_bq()
        res = self._call("/api/monitoring/add", "POST", GOOD_BODY, {"Origin": "https://evil.example"})
        self.assertEqual(res.status, 403)
        self.assertEqual(self.bq_calls, [])

    def test_add_accepts_frontend_origin(self):
        self._fake_bq()
        res = self._call("/api/monitoring/add", "POST", GOOD_BODY, {"Origin": ALLOWED})
        self.assertEqual(res.status, 200, res.body)
        self.assertEqual(len(self.bq_calls), 1)
        self.assertEqual(res.headers.get("access-control-allow-origin"), ALLOWED)

    def test_add_origin_list_is_configurable(self):
        self._fake_bq()
        os.environ["ALLOWED_ORIGINS"] = "https://other.example"
        try:
            ok = self._call("/api/monitoring/add", "POST", GOOD_BODY, {"Origin": "https://other.example"})
            no = self._call("/api/monitoring/add", "POST", GOOD_BODY, {"Origin": ALLOWED})
        finally:
            os.environ.pop("ALLOWED_ORIGINS", None)
        self.assertEqual(ok.status, 200)
        self.assertEqual(no.status, 403)

    def test_add_rejects_invalid_payload(self):
        self._fake_bq()
        for body in (
            json.dumps({"code": "1155'; DROP", "name": "X", "price": "1"}),
            json.dumps({"code": "1155", "name": "X", "price": "abc"}),
            json.dumps({"code": "1155", "name": "X", "price": "-5"}),
            json.dumps({"code": "", "name": "X", "price": "1"}),
            "not json",
        ):
            res = self._call("/api/monitoring/add", "POST", body, {"Origin": ALLOWED})
            self.assertEqual(res.status, 400, body)
        self.assertEqual(self.bq_calls, [])

    # --- #3 debug endpoint ---------------------------------------------------
    def test_debug_env_is_gone(self):
        res = self._call("/debug/env")
        self.assertEqual(res.status, 404)
        self.assertNotIn("SHEET_URLS", res.body)

    # --- #4 error leakage ----------------------------------------------------
    def test_route_errors_do_not_leak_details(self):
        self._fake_bq(fail_with=Exception("BigQuery Error: secret-project-detail"))
        res = self._call("/api/subsector_ranks")
        self.assertEqual(res.status, 500)
        self.assertNotIn("secret-project-detail", res.body)

    def test_unhandled_errors_do_not_return_traceback(self):
        orig = worker._route

        async def boom(request, env):
            raise RuntimeError("internal path /srv/secret.py")

        worker._route = boom
        try:
            res = self._call("/api/anything")
        finally:
            worker._route = orig
        self.assertEqual(res.status, 500)
        self.assertNotIn("Traceback", res.body)
        self.assertNotIn("secret.py", res.body)

    def test_health_still_works(self):
        res = self._call("/health")
        self.assertEqual(res.status, 200)
        self.assertEqual(json.loads(res.body), {"status": "ok"})


if __name__ == "__main__":
    unittest.main()
