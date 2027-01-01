"""Cloudflare Workers Python entry point — pure Python routing with BigQuery support."""
import json
import os
import re
import traceback
from urllib.parse import parse_qs, urlparse
import js
from src.services.bigquery_service import BigQueryService, get_gcp_access_token


DEFAULT_ALLOWED_ORIGINS = (
    "https://stock-charting-fe.nazimsanusi01.workers.dev",
    "http://localhost:3000",
)

# Kod saham: 1155, 0296.KL, AAPL, BRK-B, ^KLSE
_CODE_RE = re.compile(r"^[A-Za-z0-9.\-^]{1,20}$")
# Simbol Yahoo: termasuk indeks (^KLSE), forex/futures (EURUSD=X, GC=F)
_TICKER_RE = re.compile(r"^[A-Za-z0-9._\-^=]{1,20}$")
_MAX_EMA_PERIODS = 10
_MAX_EMA_PERIOD = 500


def _upstream_error(message: str):
  """Ralat dari perkhidmatan luar (Yahoo / Google Sheets): log butiran,
  pulangkan 502 dengan mesej umum."""
  print(traceback.format_exc())
  return _json({"error": message}, status=502)


def _allowed_origins() -> set[str]:
  """Origin frontend yang dibenarkan menulis data. Boleh ditukar melalui
  env ALLOWED_ORIGINS (dipisahkan koma)."""
  raw = os.environ.get("ALLOWED_ORIGINS", "").strip()
  if raw:
    return {o.strip().rstrip("/") for o in raw.split(",") if o.strip()}
  return set(DEFAULT_ALLOWED_ORIGINS)


def _create_headers(extra_headers: dict | None = None, origin: str | None = None):
  """Pembantu untuk membina objek JS Headers yang sah dengan CORS lengkap."""
  from js import Headers  # type: ignore[import]

  headers = Headers.new()
  if origin:
    headers.set("access-control-allow-origin", origin)
    headers.set("vary", "Origin")
  else:
    headers.set("access-control-allow-origin", "*")
  headers.set("access-control-allow-methods", "GET, POST, PUT, DELETE, OPTIONS")
  headers.set("access-control-allow-headers", "*")

  if extra_headers:
    for k, v in extra_headers.items():
      headers.set(k, str(v))

  return headers


def _load_env(env) -> None:
  mapping = {
      "SHEET_URLS": lambda: getattr(env, "SHEET_URLS", None),
      "SHEET_LABELS": lambda: getattr(env, "SHEET_LABELS", None),
      "GCP_SERVICE_ACCOUNT": lambda: getattr(env, "GCP_SERVICE_ACCOUNT", None),
      "GCP_SERVICE_ACCOUNT_BQ": lambda: getattr(
          env, "GCP_SERVICE_ACCOUNT_BQ", None
      ),
      "BIGQUERY_PROJECT_ID": lambda: getattr(env, "BIGQUERY_PROJECT_ID", None),
      "BIGQUERY_ACCESS_TOKEN": lambda: getattr(
          env, "BIGQUERY_ACCESS_TOKEN", None
      ),
      "ALLOWED_ORIGINS": lambda: getattr(env, "ALLOWED_ORIGINS", None),
  }
  for key, getter in mapping.items():
    try:
      if key not in os.environ:
        value = getter()
        if value is not None:
          os.environ[key] = str(value)
    except Exception:
      pass


def _clean_url(raw_url: str | None) -> str | None:
  """Bersihkan sheet_url jika ia dikirim sebagai JSON string array dari frontend."""
  if not raw_url:
    return None
  raw_url = raw_url.strip()
  if raw_url.startswith("["):
    try:
      parsed = json.loads(raw_url)
      if isinstance(parsed, list) and len(parsed) > 0:
        return str(parsed[0]).strip()
    except Exception:
      pass
  return raw_url


def _json(data, status=200, cache_seconds=0, origin=None):
  from js import Response  # type: ignore[import]

  extra = {
      "content-type": "application/json",
  }
  if cache_seconds > 0:
    extra["cache-control"] = f"public, max-age={cache_seconds}"
  else:
    extra["cache-control"] = "no-store"

  headers = _create_headers(extra, origin)
  return Response.new(json.dumps(data), status=status, headers=headers)


def _server_error(extra: dict | None = None):
  """Log butiran ralat ke log Worker (wrangler tail) sahaja; jangan dedahkan
  mesej dalaman atau traceback kepada klien."""
  print(traceback.format_exc())
  body = {"error": "Ralat pelayan dalaman. Sila cuba lagi."}
  if extra:
    body.update(extra)
  return _json(body, status=500)


def _validate_monitoring_payload(payload) -> str | None:
  """Pulangkan mesej ralat jika payload tidak sah, atau None jika sah."""
  if not isinstance(payload, dict):
    return "Payload mesti objek JSON"
  code = str(payload.get("code", "")).strip()
  if not _CODE_RE.match(code):
    return "Kod saham tidak sah"
  raw_price = str(payload.get("price", "")).replace(",", "").replace("RM", "")
  raw_price = raw_price.replace("$", "").strip()
  try:
    price = float(raw_price)
  except ValueError:
    return "Harga tidak sah"
  if not (price > 0 and price < 1_000_000):
    return "Harga tidak sah"
  for field, limit in (("name", 100), ("sector", 100), ("subsector", 100),
                       ("source_table", 50)):
    if len(str(payload.get(field, ""))) > limit:
      return f"Medan '{field}' terlalu panjang"
  return None


AUTOTRADE_CAPITAL = 10_000.0
AUTOTRADE_START = "2027-01-01"
# Jangkaan dari backtest 2023–2025 (v4 entry + cut loss 5% + keluar bawah EMA20)
AUTOTRADE_BACKTEST = {"win_rate": 0.32, "avg_win": 0.154, "avg_loss": -0.042,
                      "avg_ret": 0.020, "avg_days": 15.3}
# Enjin v4.1-US: backtest 2023–2025 (stop 15%, jual selepas 60 hari dagangan)
AUTOTRADE_BACKTEST_US = {"win_rate": 0.535, "avg_win": 0.165, "avg_loss": -0.108,
                         "avg_ret": 0.038, "avg_days": 52.6}


def _num(v, cast=float):
  try:
    return None if v is None or v == "" else cast(float(v))
  except (TypeError, ValueError):
    return None


def _autotrade_payload(trades: list, equity: list, latest: dict, market: str = "MY") -> dict:
  """Ringkasan prestasi buku paper trading v4.1 (dikira di sini supaya
  frontend hanya memaparkan)."""
  for t in trades:
    for k in ("entry_price", "cut_loss", "exit_price", "last_close", "max_close",
              "ret_pct", "alloc_rm", "pnl_rm"):
      t[k] = _num(t.get(k))
    for k in ("score", "days_held"):
      t[k] = _num(t.get(k), int)
    for k in ("exit_pending", "in_portfolio"):
      t[k] = str(t.get(k)).lower() == "true"
  for e in equity:
    for k in ("equity", "cash", "realized_pnl", "klci_close"):
      e[k] = _num(e.get(k))
    for k in ("open_positions", "closed_trades"):
      e[k] = _num(e.get(k), int)

  closed = sorted([t for t in trades if t["status"] == "CLOSED" and t["ret_pct"] is not None],
                  key=lambda t: (t.get("exit_date") or "", t.get("trade_id") or ""))
  rets = [t["ret_pct"] for t in closed]
  wins = [r for r in rets if r > 0]
  losses = [r for r in rets if r <= 0]
  streak = longest = 0
  for r in rets:
    streak = streak + 1 if r <= 0 else 0
    longest = max(longest, streak)
  last_eq = equity[-1]["equity"] if equity else AUTOTRADE_CAPITAL
  peak, max_dd = AUTOTRADE_CAPITAL, 0.0
  for e in equity:
    if e["equity"] is None:
      continue
    peak = max(peak, e["equity"])
    max_dd = min(max_dd, e["equity"] / peak - 1)
  klci_ret = None
  if len(equity) >= 2 and equity[0]["klci_close"] and equity[-1]["klci_close"]:
    klci_ret = equity[-1]["klci_close"] / equity[0]["klci_close"] - 1
  avg = lambda xs: (sum(xs) / len(xs)) if xs else None
  summary = {
      "market": "US" if market == "US" else "MY",
      "engine_version": "v4.1-US" if market == "US" else "v4.1",
      "currency": "USD" if market == "US" else "MYR",
      "benchmark": "SPY" if market == "US" else "KLCI",
      "start_date": AUTOTRADE_START,
      "capital": AUTOTRADE_CAPITAL,
      "equity": last_eq,
      "total_return": last_eq / AUTOTRADE_CAPITAL - 1,
      "klci_return": klci_ret,
      "max_drawdown": max_dd,
      "closed": len(closed),
      "open": sum(1 for t in trades if t["status"] == "OPEN"),
      "pending": sum(1 for t in trades if t["status"] == "PENDING"),
      "win_rate": (len(wins) / len(rets)) if rets else None,
      "avg_ret": avg(rets),
      "avg_win": avg(wins),
      "avg_loss": avg(losses),
      "payoff": (avg(wins) / -avg(losses)) if wins and losses and avg(losses) else None,
      "best": max(rets) if rets else None,
      "worst": min(rets) if rets else None,
      "avg_days": avg([t["days_held"] for t in closed if t["days_held"] is not None]),
      "longest_losing_streak": longest,
      "current_losing_streak": streak,
      "last_signal_date": latest.get("d"),
      "today_entry": _num(latest.get("entry"), int),
      "today_monitor": _num(latest.get("monitor"), int),
  }
  backtest = AUTOTRADE_BACKTEST_US if market == "US" else AUTOTRADE_BACKTEST
  return {"summary": summary, "backtest": backtest, "trades": trades, "equity": equity}


def _rotation_rows(rows: list) -> list:
  """Tukar nilai BigQuery (rentetan) kepada nombor dan nyahkod ekor RRG / sejarah ranking."""
  out = []
  for r in rows:
    o = dict(r)
    for k in ("score_calc", "rank_calc", "rank_1w", "rank_4w", "delta_1w", "delta_4w", "n_stocks", "n_entry", "n_monitor"):
      o[k] = _num(r.get(k), int)
    for k in ("rs_ratio", "rs_mom", "ret_1m", "ret_3m", "ret_6m", "accel", "pct_above_ema50", "pct_above_sma200", "pct_near_high"):
      o[k] = _num(r.get(k))
    for k, dst in (("tail_json", "tail"), ("rank_hist_json", "rank_hist")):
      try:
        o[dst] = json.loads(r.get(k) or "[]")
      except (TypeError, ValueError):
        o[dst] = []
      o.pop(k, None)
    out.append(o)
  return out


async def _get_bq_service(env):
  """Inisialisasi BigQueryService dengan penjanaan token GCP automatik."""
  project_id = (
      getattr(env, "BIGQUERY_PROJECT_ID", None)
      or os.environ.get("BIGQUERY_PROJECT_ID")
      or "etl-stock-screener-bursa"
  )
  sa_json = (
      getattr(env, "GCP_SERVICE_ACCOUNT_BQ", None)
      or getattr(env, "GCP_SERVICE_ACCOUNT", None)
      or os.environ.get("GCP_SERVICE_ACCOUNT_BQ")
      or os.environ.get("GCP_SERVICE_ACCOUNT")
      or ""
  )

  if not sa_json:
    raise ValueError(
        "GCP_SERVICE_ACCOUNT / GCP_SERVICE_ACCOUNT_BQ tidak wujud dalam"
        " secret/environment."
    )

  access_token = await get_gcp_access_token(sa_json)
  return BigQueryService(project_id=project_id, access_token=access_token)


async def _route(request, env):
  from src.config import settings

  parsed = urlparse(str(request.url))
  path = parsed.path.rstrip("/") or "/"
  method = str(request.method).upper()
  params = parse_qs(parsed.query)

  def q(key, default=None):
    return params.get(key, [default])[0]

  market = q("market", "MY").upper()

  if path == "/health":
    return _json({"status": "ok"})

  # ==============================================================================
  # STOCK MONITORING INSERT ENDPOINT
  # ==============================================================================
  if path == "/api/monitoring/add":
    if method != "POST":
      return _json({"error": "Method not allowed"}, status=405)

    # Hanya frontend sendiri dibenarkan menulis. Ini menyekat laman web lain
    # (CSRF / penyalahgunaan dari browser), tetapi bukan pengesahan pengguna:
    # klien bukan-browser boleh memalsukan header Origin.
    raw_origin = request.headers.get("Origin")
    origin = raw_origin.strip().rstrip("/") if isinstance(raw_origin, str) else ""
    if origin not in _allowed_origins():
      return _json({"error": "Origin tidak dibenarkan"}, status=403)

    try:
      body_text = await request.text()
      payload = json.loads(body_text) if body_text else {}
    except ValueError:
      return _json({"error": "JSON tidak sah"}, status=400, origin=origin)

    problem = _validate_monitoring_payload(payload)
    if problem:
      return _json({"error": problem}, status=400, origin=origin)

    try:
      bq = await _get_bq_service(env)
      inserted_row = await bq.insert_stock_monitoring(payload)
      return _json({"success": True, "data": inserted_row}, origin=origin)
    except Exception:
      print(traceback.format_exc())
      return _json({"error": "Gagal menyimpan rekod."}, status=500, origin=origin)

  # ==============================================================================
  # SUBSECTOR ANALYSIS ENDPOINTS (BIGQUERY - SUPPORT MY & US)
  # ==============================================================================
  if path == "/api/subsector_ranks":
    try:
      bq = await _get_bq_service(env)
      ranks = await bq.get_subsector_ranks(market=market)
      return _json(ranks or [], cache_seconds=300)
    except Exception:
      return _server_error()

  if path == "/api/subsector_heatmap":
    try:
      bq = await _get_bq_service(env)
      heatmap = await bq.get_subsector_heatmap(market=market)
      return _json(heatmap or [], cache_seconds=300)
    except Exception:
      return _server_error()

  if path == "/api/subsector_ohlc/bulk":
    try:
      bq = await _get_bq_service(env)
      from js import Response  # type: ignore[import]
      body = await bq.get_subsector_bulk_ohlc_json(market=market)
      headers = _create_headers({"content-type": "application/json",
                                 "cache-control": "public, max-age=300"})
      return Response.new(body, status=200, headers=headers)
    except Exception:
      return _server_error()

  if (
      path.startswith("/api/subsector_ohlc/")
      and path != "/api/subsector_ohlc/bulk"
  ):
    subsector_id = path.replace("/api/subsector_ohlc/", "").strip().split("/")[0]
    if not subsector_id.isdigit():
      return _json({"error": "subsector_id mesti nombor"}, status=400)
    try:
      bq = await _get_bq_service(env)
      rows = await bq.get_subsector_single_ohlc(
          subsector_id=subsector_id, market=market
      )
      if not rows:
        return _json({"error": "Data subsektor tidak dijumpai"}, status=404)

      ohlcv = [
          {
              "time": str(r.get("date")),
              "open": float(r.get("open", 0)),
              "high": float(r.get("high", 0)),
              "low": float(r.get("low", 0)),
              "close": float(r.get("close", 0)),
              "volume": float(r.get("volume", 0) or 0),
          }
          for r in rows
      ]

      indicators = {}
      try:
        from src.services import indicators as ind

        indicators = ind.calculate_all(ohlcv, [10, 20, 50, 100])
      except Exception:
        indicators = {}

      return _json(
          {
              "ticker": f"SUBSECTOR_{subsector_id}",
              "ohlcv": ohlcv,
              "indicators": indicators,
          },
          cache_seconds=300,
      )
    except Exception:
      return _server_error()

  if path == "/api/subsector-rotation":
    try:
      bq = await _get_bq_service(env)
      rows = await bq.get_subsector_rotation(market)
      return _json({"market": market, "rows": _rotation_rows(rows)}, cache_seconds=600)
    except Exception:
      return _server_error({"rows": []})

  if path == "/api/autotrade":
    try:
      bq = await _get_bq_service(env)
      trades, equity, latest = await bq.get_autotrade(market)
      return _json(_autotrade_payload(trades, equity, latest, market), cache_seconds=300)
    except Exception:
      return _server_error()

  if path == "/api/subsector-stocks":
    try:
      subsector_param = q("subsector", "")
      search_param = q("search", "")
      min_price_str = q("min_price", "0.3")
      ema_bullish_param = q("ema_bullish", "false").lower() == "true"

      try:
        min_price_val = float(min_price_str) if min_price_str != "" else 0.0
      except ValueError:
        min_price_val = 0.3

      bq = await _get_bq_service(env)
      stocks_data = await bq.get_stocks_by_subsector(
          subsector_name=subsector_param,
          search=search_param,
          min_price=min_price_val,
          market=market,
          ema_bullish=ema_bullish_param,
      )
      return _json({"stocks": stocks_data or []}, cache_seconds=60)
    except Exception:
      return _server_error({"stocks": []})

  # ==============================================================================
  # GOOGLE SHEETS & CHARTS ENDPOINTS
  # ==============================================================================
  if path == "/api/sheets":
    try:
      urls = getattr(settings, "sheet_urls", []) or []
      labels = getattr(settings, "sheet_labels", []) or []
    except Exception:
      urls, labels = [], []

    return _json({
        "sheets": [
            {"url": url, "label": label} for url, label in zip(urls, labels)
        ]
    })

  if path == "/api/worksheets":
    from src.services.sheets_service import get_worksheet_names

    sheet_url = _clean_url(q("sheet_url"))
    if not sheet_url:
      return _json({"error": "sheet_url required"}, 400)
    sa = settings.gcp_service_account
    if not sa:
      return _json({"error": "GCP credentials not configured"}, 503)
    try:
      names = await get_worksheet_names(sheet_url, sa)
    except Exception:
      return _upstream_error("Gagal mengambil senarai worksheet dari Google Sheets.")
    return _json({"worksheets": names})

  if path == "/api/stocks":
    from src.services.sheets_service import get_stock_list, get_worksheet_names

    sheet_url = _clean_url(q("sheet_url"))
    worksheet = q("worksheet")
    if not sheet_url:
      return _json({"error": "sheet_url required"}, 400)
    sa = settings.gcp_service_account
    if not sa:
      return _json({"error": "GCP credentials not configured"}, 503)

    try:
      try:
        stocks = await get_stock_list(sheet_url, worksheet or "Sheet1", sa)
      except Exception:
        # Worksheet tiada: cuba worksheet pertama
        all_sheets = await get_worksheet_names(sheet_url, sa)
        if not all_sheets:
          raise
        stocks = await get_stock_list(sheet_url, all_sheets[0], sa)
    except Exception:
      return _upstream_error("Gagal mengambil senarai saham dari Google Sheets.")

    return _json({"stocks": stocks})

  if path == "/api/table":
    from src.services.sheets_service import get_table_data

    sheet_url = _clean_url(q("sheet_url"))
    worksheet = q("worksheet", "Sheet1")
    if not sheet_url:
      return _json({"error": "sheet_url required"}, 400)
    sa = settings.gcp_service_account
    if not sa:
      return _json({"error": "GCP credentials not configured"}, 503)
    try:
      table = await get_table_data(sheet_url, worksheet, sa)
    except Exception:
      return _upstream_error("Gagal mengambil data jadual dari Google Sheets.")
    return _json(table)

  if path == "/api/chart":
    from src.services import indicators as ind
    from src.services import yahoo_service

    ticker = (q("ticker") or "").strip()
    if not ticker:
      return _json({"error": "ticker required"}, 400)
    if not _TICKER_RE.match(ticker):
      return _json({"error": "ticker tidak sah"}, 400)
    period = q("period", "1y")
    interval = q("interval", "1d")
    ema_str = q("ema_periods", "10,20,50")
    ema_periods = []
    for p in ema_str.split(","):
      p = p.strip()
      if p.isdigit() and 1 <= int(p) <= _MAX_EMA_PERIOD and int(p) not in ema_periods:
        ema_periods.append(int(p))
    ema_periods = ema_periods[:_MAX_EMA_PERIODS] or [5, 10, 20, 50, 100, 200]

    try:
      bars = await yahoo_service.fetch_ohlcv(ticker, period, interval)
    except Exception:
      return _upstream_error("Gagal mengambil data harga dari Yahoo Finance.")
    if not bars:
      return _json({"error": f"No data for '{ticker}'"}, 404)

    return _json(
        {
            "ticker": ticker,
            "ohlcv": bars,
            "indicators": ind.calculate_all(bars, ema_periods),
        },
        cache_seconds=60,
    )

  # ==============================================================================
  # KOMODITI: anggaran CPO (RM/tan) & berita sawit
  # ==============================================================================
  if path == "/api/commodity/cpo":
    from src.services import indicators as ind
    from src.services import commodity_service

    interval = q("interval", "1d")
    try:
      bars = await commodity_service.cpo_myr_bars(interval, "2y")
    except Exception:
      return _upstream_error("Gagal mengambil data harga CPO.")
    if not bars:
      return _json({"error": "Tiada data CPO"}, 404)
    return _json(
        {
            "ticker": "CPO (RM/tan, anggaran)",
            "ohlcv": bars,
            "indicators": ind.calculate_all(bars, [5, 10, 20, 50, 100, 200]),
            "source": "CME CPO=F (USD/tan) x USD/MYR, Yahoo Finance",
        },
        cache_seconds=600,
    )

  if path == "/api/commodity/news":
    from src.services import commodity_service

    topic = q("topic", "palm")
    if topic not in commodity_service.NEWS_TOPICS:
      return _json({"error": "topic tidak sah"}, 400)
    try:
      items = await commodity_service.fetch_news(topic)
    except Exception:
      return _upstream_error("Gagal mengambil berita.")
    return _json({"topic": topic, "items": items}, cache_seconds=900)

  if path == "/api/monitoring/table":
    try:
      bq = await _get_bq_service(env)
      data = await bq.get_monitoring_table_data()
      return _json(data or {"headers": [], "rows": []}, cache_seconds=10)
    except Exception:
      return _server_error()

  return _json({"error": "Not found"}, 404)


async def on_fetch(request, env):
  from js import Response  # type: ignore[import]

  if str(request.method).upper() == "OPTIONS":
    return Response.new("", status=204, headers=_create_headers())

  try:
    _load_env(env)
    return await _route(request, env)
  except Exception:
    return _server_error()