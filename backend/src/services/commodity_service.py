"""Data komoditi: anggaran harga CPO dalam RM dan berita sawit (Google News RSS)."""
import xml.etree.ElementTree as ET
from email.utils import parsedate_to_datetime
from urllib.parse import parse_qs, quote_plus, urlparse

from src.services import yahoo_service

# CME "USD Malaysian Crude Palm Oil Calendar Swap" (diselesaikan berdasarkan FCPO Bursa),
# harga penyelesaian harian dalam USD/tan. Didarab dengan USD/MYR = anggaran RM/tan.
CPO_USD_TICKER = "CPO=F"
USDMYR_TICKER = "MYR=X"

# Topik berita tetap (tiada carian bebas, elak penyalahgunaan endpoint)
NEWS_TOPICS = {
    "palm": '"palm oil" OR "CPO futures" OR FCPO',
    "mpob": 'MPOB palm oil stocks OR production',
    "export": 'palm oil exports ITS OR AmSpec OR "cargo surveyor"',
    "indonesia": 'Indonesia palm oil export levy OR biodiesel OR B40 OR B50',
    "plantation": 'Bursa plantation stocks palm oil',
}


# Bing tidak menyokong OR/kurungan dengan baik: guna frasa ringkas
BING_TOPICS = {
    "palm": "palm oil futures Malaysia",
    "mpob": "MPOB palm oil stocks",
    "export": "Malaysia palm oil exports",
    "indonesia": "Indonesia palm oil export",
    "plantation": "Malaysia plantation stocks palm oil",
}


def _day(ts: int, offset: int = 0) -> int:
    return (int(ts) + offset) // 86400


async def cpo_myr_bars(interval: str = "1d", period: str = "2y") -> list[dict]:
    interval = "1wk" if interval == "1wk" else "1d"
    cpo = await yahoo_service.fetch_ohlcv(CPO_USD_TICKER, period, interval)
    fx = await yahoo_service.fetch_ohlcv(USDMYR_TICKER, period, "1d")
    if not cpo or not fx:
        return []

    # Kadar USD/MYR mengikut hari (bawa ke hadapan untuk hari tanpa data)
    fx_by_day = {_day(b["time"]): b["close"] for b in fx if b["close"]}
    fx_days = sorted(fx_by_day)

    def rate_for(ts: int):
        d = _day(ts)
        if d in fx_by_day:
            return fx_by_day[d]
        prev = [x for x in fx_days if x <= d]
        return fx_by_day[prev[-1]] if prev else None

    # CPO=F hanya ada harga penyelesaian (O=H=L=C). Bina lilin dari penyelesaian
    # sebelumnya ke penyelesaian semasa supaya perubahan harian kelihatan.
    out: list[dict] = []
    prev_close = None
    for b in cpo:
        rate = rate_for(b["time"])
        if not rate:
            continue
        flat = b["open"] == b["high"] == b["low"] == b["close"]
        close = b["close"] * rate
        open_ = prev_close if (flat and prev_close is not None) else b["open"] * rate
        high = max(open_, close) if flat else b["high"] * rate
        low = min(open_, close) if flat else b["low"] * rate
        prev_close = close
        out.append({
            "time": b["time"],
            "open": round(open_, 1),
            "high": round(high, 1),
            "low": round(low, 1),
            "close": round(close, 1),
            "volume": b["volume"],
            "usd": b["close"],
            "usdmyr": round(rate, 4),
        })
    return out


async def _get_text(url: str) -> str:
    from js import fetch, Headers  # type: ignore[import]

    headers = Headers.new({
        "User-Agent": "Mozilla/5.0 (compatible; StockScreener/1.0)",
        "Accept": "application/rss+xml, application/xml, text/xml",
    }.items())
    resp = await fetch(url, method="GET", headers=headers)
    if not resp.ok:
        raise Exception(f"HTTP {resp.status} dari {urlparse(url).netloc}")
    return await resp.text()


def _parse_rss(text: str) -> list[dict]:
    root = ET.fromstring(text)
    items: list[dict] = []
    for it in root.iter("item"):
        title = (it.findtext("title") or "").strip()
        link = (it.findtext("link") or "").strip()
        # Pautan Bing melalui apiclick: ambil URL asal
        if "bing.com/news/apiclick" in link:
            real = parse_qs(urlparse(link).query).get("url", [""])[0]
            if real:
                link = real
        if not title or not link.startswith("http"):
            continue
        source = ""
        for child in it:
            if child.tag == "source" or child.tag.endswith("}Source"):
                source = (child.text or "").strip()
                break
        # Google News letak " - Sumber" di hujung tajuk
        if source and title.endswith(" - " + source):
            title = title[: -len(" - " + source)]
        published = None
        raw_date = it.findtext("pubDate")
        if raw_date:
            try:
                published = int(parsedate_to_datetime(raw_date).timestamp())
            except Exception:
                published = None
        items.append({"title": title, "link": link, "source": source, "published": published})
    return items


async def fetch_news(topic: str, limit: int = 20) -> list[dict]:
    query = NEWS_TOPICS.get(topic, NEWS_TOPICS["palm"])
    google = (
        "https://news.google.com/rss/search?q="
        + quote_plus(query + " when:30d")
        + "&hl=en-MY&gl=MY&ceid=MY:en"
    )
    # Google News kadang-kadang menyekat IP Cloudflare: guna Bing News RSS sebagai sandaran
    bing = (
        "https://www.bing.com/news/search?q="
        + quote_plus(BING_TOPICS.get(topic, BING_TOPICS["palm"]))
        + "&format=rss&setlang=en-MY&cc=MY"
    )
    items: list[dict] = []
    last_err: Exception | None = None
    for url in (google, bing):
        try:
            items = _parse_rss(await _get_text(url))
            if items:
                break
        except Exception as e:
            last_err = e
    if not items and last_err:
        raise last_err

    # Buang tajuk berulang (berita sama dari beberapa sumber)
    seen: set[str] = set()
    unique = []
    for it in sorted(items, key=lambda x: x["published"] or 0, reverse=True):
        key = it["title"].lower()[:80]
        if key in seen:
            continue
        seen.add(key)
        unique.append(it)
    return unique[:limit]
