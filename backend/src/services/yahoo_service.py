"""Yahoo Finance v8 API — uses Cloudflare Workers native fetch.

Responses are parsed with json.loads(text), not resp.json().to_py(): newer Pyodide turns JS null
into JsNull (not None), which broke the None checks on missing bars."""
import json
from datetime import datetime, timezone

PERIOD_MAP = {
    "1d": "1d", "5d": "5d", "1mo": "1mo",
    "3mo": "3mo", "6mo": "6mo", "1y": "1y", "2y": "2y", "5y": "5y", "max": "max",
    "3 Bulan": "3mo", "6 Bulan": "6mo", "1 Tahun": "1y",
    "2 Tahun": "2y", "5 Tahun": "5y", "Max": "max",
}
INTERVAL_MAP = {
    "1m": "1m", "5m": "5m", "15m": "15m", "30m": "30m", "60m": "60m", "1h": "60m",
    "4h": "60m",  # Yahoo tiada 4h: ambil 60m dan gabungkan 4 bar
    "1d": "1d", "1wk": "1wk", "1mo": "1mo",
    "Harian": "1d", "Mingguan": "1wk", "Bulanan": "1mo",
}


async def fetch_ohlcv(ticker: str, period: str = "1y", interval: str = "1d") -> list[dict]:
    from js import fetch, Headers  # type: ignore[import]

    range_p = PERIOD_MAP.get(period, "1y")
    interval_p = INTERVAL_MAP.get(interval, "1d")
    # Had julat Yahoo untuk data intraday
    if interval_p == "1m" and range_p not in ("1d", "5d"):
        range_p = "5d"
    elif interval_p in ("5m", "15m", "30m") and range_p not in ("1d", "5d", "1mo"):
        range_p = "1mo"
    elif interval_p == "60m" and range_p in ("2y", "5y", "max"):
        range_p = "1y"
    
    # Gunakan query2 untuk kestabilan rate limit yang lebih baik
    url = (
        f"https://query2.finance.yahoo.com/v8/finance/chart/{ticker}"
        f"?range={range_p}&interval={interval_p}&includePrePost=false"
    )
    
    # Gunakan Header Browser Asli (Chrome)
    headers = Headers.new({
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
        "Accept": "application/json,text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
    }.items())

    resp = await fetch(url, method="GET", headers=headers)
    if resp.status == 404:
        # Ticker tidak wujud di Yahoo: tiada data (endpoint pulangkan 404)
        return []
    if not resp.ok:
        raise Exception(f"Yahoo Finance HTTP {resp.status}")

    data = json.loads(await resp.text())
    result = data.get("chart", {}).get("result")
    if not result:
        return []

    r = result[0]
    timestamps = r.get("timestamp", [])
    if not timestamps or "indicators" not in r or not r["indicators"].get("quote"):
        return []

    quote = r["indicators"]["quote"][0]
    opens = quote.get("open", [])
    highs = quote.get("high", [])
    lows = quote.get("low", [])
    closes = quote.get("close", [])
    volumes = quote.get("volume", [])

    bars: list[dict] = []
    for i, ts in enumerate(timestamps):
        o, h, l, c = opens[i], highs[i], lows[i], closes[i]
        v = volumes[i] if volumes else 0
        if any(x is None for x in [o, h, l, c]):
            continue
        bars.append({
            "time": int(ts),
            "open": round(float(o), 4),
            "high": round(float(h), 4),
            "low": round(float(l), 4),
            "close": round(float(c), 4),
            "volume": float(v or 0),
        })

    if interval == "4h" and bars:
        gmtoffset = int((r.get("meta") or {}).get("gmtoffset") or 0)
        bars = _aggregate_by_session(bars, 4, gmtoffset)

    # Buang candle terakhir jika nilai rosak/0
    if interval_p in ["1wk", "1mo"] and bars:
        last_bar = bars[-1]
        if last_bar["open"] == 0 or last_bar["high"] == 0 or last_bar["low"] == 0:
            bars.pop()

    return bars

def _aggregate_by_session(bars: list[dict], size: int, gmtoffset: int) -> list[dict]:
    """Gabungkan bar 60m menjadi bar 4 jam, dikira dari awal setiap hari dagangan."""
    out: list[dict] = []
    day_key = None
    chunk: list[dict] = []

    def flush():
        if chunk:
            out.append({
                "time": chunk[0]["time"],
                "open": chunk[0]["open"],
                "high": max(b["high"] for b in chunk),
                "low": min(b["low"] for b in chunk),
                "close": chunk[-1]["close"],
                "volume": sum(b["volume"] for b in chunk),
            })

    for b in bars:
        key = (b["time"] + gmtoffset) // 86400
        if key != day_key or len(chunk) >= size:
            flush()
            chunk = []
            day_key = key
        chunk.append(b)
    flush()
    return out
