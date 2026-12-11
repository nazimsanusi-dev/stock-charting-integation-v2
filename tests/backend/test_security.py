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


# ---------------------------------------------------------------------------
# Bug fixes #5, #7, #10
# ---------------------------------------------------------------------------
def _bars(n=60):
    return [
        {"time": 1700000000 + i * 86400, "open": 1.0 + i, "high": 2.0 + i,
         "low": 0.5 + i, "close": 1.5 + i, "volume": 1000.0}
        for i in range(n)
    ]


class MonitoringSymbolTests(unittest.TestCase):
    """#5: US stocks must not be stored with the Bursa '.KL' suffix."""

    def setUp(self):
        FETCH_CALLS.clear()
        FETCH_REPLY.update(status=200, payload={})

    def _symbol(self, payload):
        row = run(BigQueryService("proj", "tok").insert_stock_monitoring(payload))
        sent = json.loads(FETCH_CALLS[-1][1].body)["rows"][0]["json"]
        self.assertEqual(sent["symbol"], row["symbol"])
        return row["symbol"]

    def test_us_symbol_has_no_kl_suffix(self):
        self.assertEqual(self._symbol({"code": "aapl", "price": "190", "market": "US"}), "AAPL")

    def test_us_symbol_strips_stray_kl_suffix(self):
        self.assertEqual(self._symbol({"code": "AAPL.KL", "price": "190", "market": "US"}), "AAPL")

    def test_my_symbol_gets_kl_suffix(self):
        self.assertEqual(self._symbol({"code": "1155", "price": "9.5", "market": "MY"}), "1155.KL")
        self.assertEqual(self._symbol({"code": "1155.KL", "price": "9.5"}), "1155.KL")

    def test_us_price_with_dollar_sign(self):
        row = run(BigQueryService("p", "t").insert_stock_monitoring(
            {"code": "AAPL", "price": "$190.50", "market": "US"}))
        self.assertEqual(row["insert_price"], 190.5)


class SubsectorOhlcQueryTests(unittest.TestCase):
    """#7: single-subsector OHLC must not drop the volume column, and the id
    must travel as a query parameter."""

    def setUp(self):
        FETCH_CALLS.clear()
        FETCH_REPLY.update(status=200, payload={})

    def test_query_keeps_volume_and_uses_parameter(self):
        run(BigQueryService("p", "t").get_subsector_single_ohlc(7, market="MY"))
        sent = json.loads(FETCH_CALLS[-1][1].body)
        self.assertIn("*", sent["query"].split("FROM")[0])
        self.assertIn("@subsector_id", sent["query"])
        self.assertEqual(sent["queryParameters"][0]["parameterValue"]["value"], "7")


class BadRequestTests(unittest.TestCase):
    """#10: bad input gives 4xx, upstream failures give 502, never a crash."""

    def setUp(self):
        import src.services.yahoo_service as yahoo
        import src.services.sheets_service as sheets
        self.yahoo, self.sheets = yahoo, sheets
        self._orig = (yahoo.fetch_ohlcv, sheets.get_table_data,
                      sheets.get_worksheet_names, sheets.get_stock_list)
        os.environ["GCP_SERVICE_ACCOUNT"] = '{"client_email":"x","private_key":"y"}'

        async def bars(ticker, period, interval):
            return _bars()

        yahoo.fetch_ohlcv = bars

    def tearDown(self):
        (self.yahoo.fetch_ohlcv, self.sheets.get_table_data,
         self.sheets.get_worksheet_names, self.sheets.get_stock_list) = self._orig
        os.environ.pop("GCP_SERVICE_ACCOUNT", None)

    def _call(self, path):
        return run(worker.on_fetch(_Request(f"https://api.example.com{path}"), _Env()))

    def test_non_numeric_subsector_id_is_400(self):
        self.assertEqual(self._call("/api/subsector_ohlc/abc").status, 400)

    def test_ema_period_zero_and_huge_are_ignored(self):
        res = self._call("/api/chart?ticker=1155.KL&ema_periods=0,10,99999")
        self.assertEqual(res.status, 200, res.body)
        self.assertEqual(list(json.loads(res.body)["indicators"]["ema"]), ["10"])

    def test_too_many_ema_periods_are_capped(self):
        periods = ",".join(str(i) for i in range(1, 50))
        res = self._call(f"/api/chart?ticker=AAPL&ema_periods={periods}")
        self.assertEqual(res.status, 200)
        self.assertLessEqual(len(json.loads(res.body)["indicators"]["ema"]), 10)

    def test_invalid_ticker_is_400(self):
        for t in ("../v7/x", "AAPL%3Fa%3D1", "A" * 40):
            self.assertEqual(self._call(f"/api/chart?ticker={t}").status, 400, t)

    def test_index_ticker_is_allowed(self):
        self.assertEqual(self._call("/api/chart?ticker=%5EKLSE").status, 200)

    def test_yahoo_failure_is_502_without_details(self):
        async def fail(*a):
            raise Exception("Yahoo Finance HTTP 429 secret")

        self.yahoo.fetch_ohlcv = fail
        res = self._call("/api/chart?ticker=AAPL")
        self.assertEqual(res.status, 502)
        self.assertNotIn("secret", res.body)

    def test_sheets_failure_is_502_without_details(self):
        async def fail(*a):
            raise Exception("Sheets API error 403: secret")

        self.sheets.get_table_data = fail
        self.sheets.get_worksheet_names = fail
        self.sheets.get_stock_list = fail
        url = "https://docs.google.com/spreadsheets/d/abc/edit"
        for path in (f"/api/table?sheet_url={url}", f"/api/worksheets?sheet_url={url}",
                     f"/api/stocks?sheet_url={url}"):
            res = self._call(path)
            self.assertEqual(res.status, 502, path)
            self.assertNotIn("secret", res.body)


if __name__ == "__main__":
    unittest.main()
