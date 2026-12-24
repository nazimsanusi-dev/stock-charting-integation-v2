"""Daily setup engine v4.1 job (Cloud Run).

After the market closes it:
  1. downloads ~2 years of daily prices for every Bursa stock (Yahoo Finance),
  2. labels each stock ENTRY / MONITOR / IGNORE with engine v4 (engine.decide_v4),
  3. writes the labels to BigQuery `setup_signals` (one set per trading day),
  4. runs the v4.1 paper-trading book in `autotrade_trades` / `autotrade_equity`:
       - an ENTRY signal on day D is bought at the open of the next trading day,
       - cut loss 5% below the entry price (intraday; a gap below it exits at the open),
       - otherwise exit at the next open after a daily close below EMA20,
       - model account: RM10,000, 5 equal slots, profits reinvested,
  5. sends ENTRY signals and trade events to Telegram.

Environment:
  TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID  Telegram (optional; skipped when missing)
  AUTOTRADE_START  first date the paper book may trade (default 2027-01-01)
  DRY_RUN=1        compute and print only, write nothing, send nothing
  FORCE_RUN=1      run even if the latest market data is not today's date
"""
import html
import logging
import os
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone

import numpy as np
import pandas as pd
import requests
from google.api_core.exceptions import NotFound
from google.cloud import bigquery

import engine as E

PROJECT_ID = "etl-stock-screener-bursa"
DATASET = "bursa_dataset"
T_STOCKS = f"{PROJECT_ID}.{DATASET}.stocks"
T_EMA = f"{PROJECT_ID}.{DATASET}.ema_bullish_detector"
T_SIGNALS = f"{PROJECT_ID}.{DATASET}.setup_signals"
T_TRADES = f"{PROJECT_ID}.{DATASET}.autotrade_trades"
T_EQUITY = f"{PROJECT_ID}.{DATASET}.autotrade_equity"

ENGINE_VERSION = "v4.1"
CAPITAL = 10_000.0
SLOTS = 5
MIN_ALLOC = 100.0
MYT = timezone(timedelta(hours=8))

DRY_RUN = os.environ.get("DRY_RUN") == "1"
FORCE_RUN = os.environ.get("FORCE_RUN") == "1"
START_DATE = date.fromisoformat(os.environ.get("AUTOTRADE_START", "2027-01-01"))
TG_TOKEN = os.environ.get("TELEGRAM_BOT_TOKEN", "")
TG_CHAT = os.environ.get("TELEGRAM_CHAT_ID", "")

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s", handlers=[logging.StreamHandler(sys.stdout)])
log = logging.getLogger("setup-engine")

SIGNAL_SCHEMA = [
    bigquery.SchemaField("signal_date", "DATE", mode="REQUIRED"),
    bigquery.SchemaField("code", "STRING", mode="REQUIRED"),
    bigquery.SchemaField("name", "STRING"),
    bigquery.SchemaField("subsector", "STRING"),
    bigquery.SchemaField("in_ema", "BOOL"),
    bigquery.SchemaField("decision", "STRING"),
    bigquery.SchemaField("score", "INT64"),
    bigquery.SchemaField("setup", "STRING"),
    bigquery.SchemaField("reason", "STRING"),
    bigquery.SchemaField("close", "FLOAT64"),
    bigquery.SchemaField("pivot", "FLOAT64"),
    bigquery.SchemaField("cut_loss", "FLOAT64"),
    bigquery.SchemaField("pct_from_52w_high", "FLOAT64"),
    bigquery.SchemaField("tt_pass", "INT64"),
    bigquery.SchemaField("tails_40", "INT64"),
    bigquery.SchemaField("vol_ratio", "FLOAT64"),
    bigquery.SchemaField("med_value_20d", "FLOAT64"),
    bigquery.SchemaField("engine_version", "STRING"),
    bigquery.SchemaField("created_at", "TIMESTAMP"),
]
TRADE_SCHEMA = [
    bigquery.SchemaField("trade_id", "STRING", mode="REQUIRED"),
    bigquery.SchemaField("code", "STRING", mode="REQUIRED"),
    bigquery.SchemaField("name", "STRING"),
    bigquery.SchemaField("subsector", "STRING"),
    bigquery.SchemaField("status", "STRING"),            # PENDING / OPEN / CLOSED
    bigquery.SchemaField("signal_date", "DATE"),
    bigquery.SchemaField("signal_close", "FLOAT64"),
    bigquery.SchemaField("score", "INT64"),
    bigquery.SchemaField("entry_date", "DATE"),
    bigquery.SchemaField("entry_price", "FLOAT64"),
    bigquery.SchemaField("cut_loss", "FLOAT64"),
    bigquery.SchemaField("exit_pending", "BOOL"),
    bigquery.SchemaField("exit_signal_date", "DATE"),
    bigquery.SchemaField("exit_date", "DATE"),
    bigquery.SchemaField("exit_price", "FLOAT64"),
    bigquery.SchemaField("exit_reason", "STRING"),
    bigquery.SchemaField("last_date", "DATE"),
    bigquery.SchemaField("last_close", "FLOAT64"),
    bigquery.SchemaField("max_close", "FLOAT64"),
    bigquery.SchemaField("ret_pct", "FLOAT64"),           # closed: realised; open: unrealised (fraction)
    bigquery.SchemaField("days_held", "INT64"),
    bigquery.SchemaField("in_portfolio", "BOOL"),         # counted in the RM10k / 5-slot model account
    bigquery.SchemaField("alloc_rm", "FLOAT64"),
    bigquery.SchemaField("pnl_rm", "FLOAT64"),
    bigquery.SchemaField("engine_version", "STRING"),
    bigquery.SchemaField("updated_at", "TIMESTAMP"),
]
EQUITY_SCHEMA = [
    bigquery.SchemaField("date", "DATE", mode="REQUIRED"),
    bigquery.SchemaField("equity", "FLOAT64"),
    bigquery.SchemaField("cash", "FLOAT64"),
    bigquery.SchemaField("open_positions", "INT64"),
    bigquery.SchemaField("closed_trades", "INT64"),
    bigquery.SchemaField("realized_pnl", "FLOAT64"),
    bigquery.SchemaField("klci_close", "FLOAT64"),
    bigquery.SchemaField("updated_at", "TIMESTAMP"),
]

if os.environ.get("BQ_ACCESS_TOKEN"):  # local testing with `gcloud auth print-access-token`
    from google.oauth2.credentials import Credentials
    client = bigquery.Client(project=PROJECT_ID, credentials=Credentials(os.environ["BQ_ACCESS_TOKEN"]))
else:  # Cloud Run: the job's service account
    client = bigquery.Client(project=PROJECT_ID)
session = requests.Session()
session.headers.update({"User-Agent": "Mozilla/5.0"})


# ---------------------------------------------------------------------------
# Data
# ---------------------------------------------------------------------------
def fetch_daily(ticker: str) -> pd.DataFrame | None:
    for attempt in range(4):
        try:
            res = session.get(f"https://query2.finance.yahoo.com/v8/finance/chart/{ticker}",
                              params={"range": "2y", "interval": "1d"}, timeout=30).json()
            result = (res.get("chart") or {}).get("result")
            if not result:
                return None
            j = result[0]
            q = j["indicators"]["quote"][0]
            idx = pd.to_datetime(j["timestamp"], unit="s").tz_localize("UTC").tz_convert("Asia/Kuala_Lumpur").normalize().tz_localize(None)
            df = pd.DataFrame({k: q[k] for k in ("open", "high", "low", "close", "volume")}, index=idx)
            return df.dropna(subset=["close"]).loc[lambda x: ~x.index.duplicated(keep="last")]
        except Exception:
            time.sleep(2 + 3 * attempt)
    return None


def load_universe() -> pd.DataFrame:
    sql = f"""
        SELECT TRIM(CAST(Code AS STRING)) AS code,
               REGEXP_REPLACE(TRIM(Name), r'\\s+', ' ') AS name,
               TRIM(CAST(Scraped_Subsector AS STRING)) AS subsector
        FROM `{T_STOCKS}`
        WHERE Code IS NOT NULL AND TRIM(CAST(Code AS STRING)) != ''
        QUALIFY ROW_NUMBER() OVER (PARTITION BY TRIM(CAST(Code AS STRING)) ORDER BY SAFE_CAST(MCap_M AS FLOAT64) DESC NULLS LAST) = 1
    """
    return client.query(sql).to_dataframe()


def load_ema_codes() -> set[str]:
    try:
        return set(client.query(f"SELECT TRIM(CAST(code AS STRING)) AS code FROM `{T_EMA}`").to_dataframe().code)
    except Exception:
        log.exception("Gagal membaca ema_bullish_detector")
        return set()


def read_table(table: str, schema) -> pd.DataFrame:
    """Read a whole (small) table. NotFound -> empty frame. Any other error aborts the run,
    so we never overwrite the book after a failed read."""
    cols = [f.name for f in schema]
    try:
        df = client.query(f"SELECT * FROM `{table}`").to_dataframe()
    except NotFound:
        return pd.DataFrame(columns=cols)
    for c in cols:
        if c not in df.columns:
            df[c] = None
    return df[cols]


def write_truncate(df: pd.DataFrame, table: str, schema) -> None:
    job = client.load_table_from_dataframe(df, table, job_config=bigquery.LoadJobConfig(schema=schema, write_disposition="WRITE_TRUNCATE"))
    job.result()


# ---------------------------------------------------------------------------
# Signals
# ---------------------------------------------------------------------------
def label_universe(uni: pd.DataFrame, prices: dict, kl: pd.Series, run_day: pd.Timestamp, ema_codes: set[str]) -> pd.DataFrame:
    rows = []
    for u in uni.itertuples():
        d = prices.get(u.code)
        if d is None or len(d) < 60 or d.index[-1] != run_day:
            continue
        try:
            f = E.compute(d, kl).iloc[-1].copy()
        except Exception:
            log.exception("compute gagal untuk %s", u.code)
            continue
        f["low_10d"] = d.low.tail(10).min()
        rows.append(dict(code=u.code, name=u.name, subsector=u.subsector, in_ema=u.code in ema_codes, **f.to_dict()))
    df = pd.DataFrame(rows)
    df["rs_pct"] = df.rs_6m_vs_klci.rank(pct=True)
    out = df.apply(lambda r: pd.Series(E.decide_v4(r), index=["decision", "reason", "score", "setup", "pivot_v4", "stop_v4"]), axis=1)
    df = df.join(out)
    # v4.1 cut loss: 5% under today's close for ENTRY (approximate entry = next open), 5% under the pivot for MONITOR
    base = np.where(df.decision == "ENTRY", df.close, df.pivot_v4)
    df["cut_loss"] = np.round(base * (1 - E.V41_CUT_LOSS), 4)
    return df


def signals_frame(df: pd.DataFrame, run_date: date) -> pd.DataFrame:
    now = datetime.now(timezone.utc)
    num = lambda s: pd.to_numeric(s, errors="coerce")
    return pd.DataFrame({
        "signal_date": run_date, "code": df.code, "name": df.name, "subsector": df.subsector, "in_ema": df.in_ema.astype(bool),
        "decision": df.decision, "score": num(df.score).round().astype("Int64"), "setup": df.setup.fillna(""), "reason": df.reason.fillna(""),
        "close": num(df.close).round(4), "pivot": num(df.pivot_v4).round(4), "cut_loss": num(df.cut_loss),
        "pct_from_52w_high": num(df.pct_from_52w_high).round(4), "tt_pass": num(df.tt_pass).round().astype("Int64"),
        "tails_40": num(df.tails_40).round().astype("Int64"), "vol_ratio": num(df.vol_dryup).round(3),
        "med_value_20d": num(df.med_value_20d).round(0), "engine_version": ENGINE_VERSION, "created_at": now,
    })


def save_signals(sig: pd.DataFrame, run_date: date) -> None:
    try:
        client.query(f"DELETE FROM `{T_SIGNALS}` WHERE signal_date = @d",
                     job_config=bigquery.QueryJobConfig(query_parameters=[bigquery.ScalarQueryParameter("d", "DATE", run_date)])).result()
    except NotFound:
        pass
    job = client.load_table_from_dataframe(sig, T_SIGNALS, job_config=bigquery.LoadJobConfig(schema=SIGNAL_SCHEMA, write_disposition="WRITE_APPEND"))
    job.result()


# ---------------------------------------------------------------------------
# Paper trading (v4.1)
# ---------------------------------------------------------------------------
def portfolio_state(tr: pd.DataFrame) -> tuple[float, float, int]:
    p = tr[tr.in_portfolio.fillna(False).astype(bool)]
    closed = p[p.status == "CLOSED"]; open_ = p[p.status == "OPEN"]
    cash = CAPITAL + closed.pnl_rm.fillna(0).sum() - open_.alloc_rm.fillna(0).sum()
    mkt = (open_.alloc_rm.fillna(0) * (open_.last_close.astype(float) / open_.entry_price.astype(float))).sum()
    return cash, cash + mkt, len(open_)


def run_book(tr: pd.DataFrame, labels: pd.DataFrame, prices: dict, run_day: pd.Timestamp) -> tuple[pd.DataFrame, list[str]]:
    D = run_day.date(); events = []
    tr = tr.copy()
    for c in ("exit_pending", "in_portfolio"):
        tr[c] = tr[c].fillna(False).astype(bool)

    def bar(code):
        d = prices.get(code)
        if d is None or run_day not in d.index:
            return None, None
        ema20 = d.close.ewm(span=E.V41_EXIT_EMA, adjust=False).mean()
        return d.loc[run_day], float(ema20.loc[run_day])

    def close_trade(i, price, reason):
        r = tr.loc[i]
        ret = price / float(r.entry_price) - 1
        tr.loc[i, ["status", "exit_date", "exit_price", "exit_reason", "ret_pct", "exit_pending"]] = ["CLOSED", D, round(price, 4), reason, ret, False]
        tr.loc[i, "pnl_rm"] = round(float(r.alloc_rm) * ret, 2) if r.in_portfolio else None
        tr.loc[i, "days_held"] = int(np.busday_count(pd.Timestamp(r.entry_date).date(), D)) + 1
        events.append(f"🔴 JUAL <b>{html.escape(str(r['name']))}</b> ({r.code}) @ {price:.3f} | {ret:+.1%} | {reason}")

    # 1) exits on open trades (pending EMA20 exit at today's open, then today's cut loss / EMA20 check)
    for i in tr.index[tr.status == "OPEN"]:
        b, ema20 = bar(tr.at[i, "code"])
        if b is None or pd.Timestamp(tr.at[i, "last_date"]) == run_day:
            continue
        cut = float(tr.at[i, "cut_loss"])
        if tr.at[i, "exit_pending"]:
            close_trade(i, float(b.open), "Tutup bawah EMA20")
            continue
        if float(b.low) <= cut:
            px = min(float(b.open), cut)
            close_trade(i, px, "Cut loss 5%" + (" (gap)" if float(b.open) < cut else ""))
            continue
        tr.loc[i, ["last_date", "last_close"]] = [D, float(b.close)]
        tr.loc[i, "max_close"] = max(float(tr.at[i, "max_close"] or 0), float(b.close))
        tr.loc[i, "ret_pct"] = float(b.close) / float(tr.at[i, "entry_price"]) - 1
        tr.loc[i, "days_held"] = int(np.busday_count(pd.Timestamp(tr.at[i, "entry_date"]).date(), D)) + 1
        if float(b.close) < ema20:
            tr.loc[i, ["exit_pending", "exit_signal_date"]] = [True, D]

    # 2) fill pending entries at today's open (highest score first for the 5-slot model account)
    pend = tr[(tr.status == "PENDING") & (pd.to_datetime(tr.signal_date) < run_day)].sort_values("score", ascending=False)
    for i in pend.index:
        b, ema20 = bar(tr.at[i, "code"])
        if b is None or not np.isfinite(float(b.open)) or float(b.open) <= 0:
            continue
        entry = float(b.open); cut = round(entry * (1 - E.V41_CUT_LOSS), 4)
        cash, equity, n_open = portfolio_state(tr)
        in_pf = n_open < SLOTS and cash >= MIN_ALLOC
        alloc = round(min(cash, equity / SLOTS), 2) if in_pf else None
        tr.loc[i, ["status", "entry_date", "entry_price", "cut_loss", "in_portfolio", "alloc_rm", "last_date", "last_close", "max_close"]] = \
            ["OPEN", D, round(entry, 4), cut, in_pf, alloc, D, float(b.close), float(b.close)]
        tr.loc[i, ["ret_pct", "days_held"]] = [float(b.close) / entry - 1, 1]
        events.append(f"🟢 BELI <b>{html.escape(str(tr.at[i, 'name']))}</b> ({tr.at[i, 'code']}) @ {entry:.3f} | cut loss {cut:.3f}"
                      + ("" if in_pf else " | <i>luar akaun model (slot penuh)</i>"))
        if float(b.low) <= cut:
            close_trade(i, cut, "Cut loss 5%")
        elif float(b.close) < ema20:
            tr.loc[i, ["exit_pending", "exit_signal_date"]] = [True, D]

    # 3) today's ENTRY signals become PENDING (bought at the next open), one live trade per stock
    live = set(tr.loc[tr.status.isin(["OPEN", "PENDING"]), "code"])
    new = labels[(labels.decision == "ENTRY") & ~labels.code.isin(live)]
    add = pd.DataFrame([dict(trade_id=f"{D.isoformat()}-{r.code}", code=r.code, name=r.name, subsector=r.subsector, status="PENDING",
                             signal_date=D, signal_close=round(float(r.close), 4), score=int(r.score), exit_pending=False, in_portfolio=False,
                             engine_version=ENGINE_VERSION) for r in new.itertuples()])
    if len(add):
        tr = pd.concat([tr, add], ignore_index=True)
    tr["updated_at"] = datetime.now(timezone.utc)
    return tr, events


def equity_row(tr: pd.DataFrame, run_day: pd.Timestamp, klci: float) -> dict:
    cash, equity, n_open = portfolio_state(tr)
    p = tr[tr.in_portfolio.fillna(False).astype(bool)]
    closed = p[p.status == "CLOSED"]
    return dict(date=run_day.date(), equity=round(equity, 2), cash=round(cash, 2), open_positions=int(n_open), closed_trades=int(len(closed)),
                realized_pnl=round(closed.pnl_rm.fillna(0).sum(), 2), klci_close=round(klci, 2), updated_at=datetime.now(timezone.utc))


def coerce(df: pd.DataFrame, schema) -> pd.DataFrame:
    df = df.copy()
    for f in schema:
        if f.name not in df.columns:
            df[f.name] = None
        if f.field_type == "DATE":
            df[f.name] = pd.to_datetime(df[f.name], errors="coerce").dt.date
        elif f.field_type == "INT64":
            df[f.name] = pd.to_numeric(df[f.name], errors="coerce").round().astype("Int64")
        elif f.field_type == "FLOAT64":
            df[f.name] = pd.to_numeric(df[f.name], errors="coerce").astype(float)
        elif f.field_type == "BOOL":
            df[f.name] = df[f.name].fillna(False).astype(bool)
        elif f.field_type == "TIMESTAMP":
            df[f.name] = pd.to_datetime(df[f.name], errors="coerce", utc=True)
        else:
            df[f.name] = df[f.name].astype(object).where(df[f.name].notna(), None)
    return df[[f.name for f in schema]]


# ---------------------------------------------------------------------------
# Telegram
# ---------------------------------------------------------------------------
def send_telegram(text: str) -> None:
    if DRY_RUN:
        print("---- TELEGRAM (dry run) ----\n" + text); return
    if not TG_TOKEN or not TG_CHAT:
        log.warning("Telegram tiada token/chat id; mesej diskip"); return
    for chunk in [text[i:i + 3800] for i in range(0, len(text), 3800)]:
        try:
            r = requests.post(f"https://api.telegram.org/bot{TG_TOKEN}/sendMessage",
                              json={"chat_id": TG_CHAT, "text": chunk, "parse_mode": "HTML", "disable_web_page_preview": True}, timeout=15)
            if r.status_code != 200:
                log.error("Telegram %s: %s", r.status_code, r.text[:200])
        except Exception:
            log.exception("Telegram gagal")


def telegram_message(labels: pd.DataFrame, events: list[str], run_date: date, equity: dict | None) -> str | None:
    entry = labels[labels.decision == "ENTRY"].sort_values("score", ascending=False)
    if entry.empty and not events:
        return None
    lines = [f"🤖 <b>Setup Engine {ENGINE_VERSION}</b> | {run_date:%d %b %Y}"]
    if len(entry):
        lines.append(f"\n<b>ENTRY ({len(entry)})</b>: beli harga buka esok, cut loss 5%, keluar bila tutup bawah EMA20")
        for r in entry.itertuples():
            lines.append(f"• <b>{html.escape(str(r.name))}</b> ({r.code}) {r.close:.3f} | skor {int(r.score)} | cut loss ≈ {r.cut_loss:.3f}"
                         + (" | EMA screener" if r.in_ema else ""))
    if events:
        lines.append("\n<b>Autotrade (paper)</b>")
        lines.extend(events)
    if equity:
        lines.append(f"\nAkaun model: RM{equity['equity']:,.0f} ({equity['equity'] / CAPITAL - 1:+.1%}) | {equity['open_positions']} posisi terbuka")
    n_mon = int((labels.decision == "MONITOR").sum())
    lines.append(f"MONITOR: {n_mon} saham. Analisis sistem, bukan nasihat pelaburan.")
    return "\n".join(lines)


# ---------------------------------------------------------------------------
def main() -> int:
    t0 = time.time()
    kl_df = fetch_daily("^KLSE")
    if kl_df is None or kl_df.empty:
        log.error("Tiada data KLCI; job dihentikan"); return 1
    kl = kl_df.close
    run_day = kl.index[-1]
    today = datetime.now(MYT).date()
    if run_day.date() != today and not FORCE_RUN:
        log.info("Data terkini %s, bukan hari ini (%s): cuti bursa atau data belum dikemas kini. Tiada apa-apa ditulis.", run_day.date(), today)
        return 0

    uni = load_universe(); ema_codes = load_ema_codes()
    log.info("Universe %d saham, EMA screener %d", len(uni), len(ema_codes))
    with ThreadPoolExecutor(8) as ex:
        prices = dict(zip(uni.code, ex.map(lambda c: fetch_daily(f"{c}.KL"), uni.code)))
    ok = sum(1 for d in prices.values() if d is not None and d.index[-1] == run_day)
    log.info("Data harga: %d saham dengan bar %s (%.0fs)", ok, run_day.date(), time.time() - t0)
    if ok < 0.5 * len(uni):
        log.error("Terlalu sedikit saham ada data hari ini (%d); job dihentikan tanpa menulis", ok); return 1

    labels = label_universe(uni, prices, kl, run_day, ema_codes)
    counts = labels.decision.value_counts().to_dict()
    log.info("Label: %s | EMA screener: %s", counts, labels[labels.in_ema].decision.value_counts().to_dict())
    sig = signals_frame(labels, run_day.date())

    events, eq = [], None
    trades = read_table(T_TRADES, TRADE_SCHEMA)
    if run_day.date() >= START_DATE:
        trades, events = run_book(trades, labels, prices, run_day)
        eq = equity_row(trades, run_day, float(kl.iloc[-1]))
    else:
        log.info("Paper trading bermula %s; hari ini hanya label ditulis.", START_DATE)

    if DRY_RUN:
        print(sig[sig.decision != "IGNORE"].sort_values(["decision", "score"]).to_string())
        print(trades.tail(20).to_string()); print(eq)
    else:
        save_signals(sig, run_day.date())
        if run_day.date() >= START_DATE:
            write_truncate(coerce(trades, TRADE_SCHEMA), T_TRADES, TRADE_SCHEMA)
            eqt = read_table(T_EQUITY, EQUITY_SCHEMA)
            eqt = eqt[pd.to_datetime(eqt.date).dt.date != run_day.date()]
            eqt = pd.concat([eqt, pd.DataFrame([eq])], ignore_index=True).sort_values("date")
            write_truncate(coerce(eqt, EQUITY_SCHEMA), T_EQUITY, EQUITY_SCHEMA)
        log.info("Ditulis: %d label, %d trade", len(sig), len(trades))
    msg = telegram_message(labels, events, run_day.date(), eq)
    if msg:
        send_telegram(msg)
    log.info("Selesai dalam %.0fs", time.time() - t0)
    return 0


if __name__ == "__main__":
    sys.exit(main())
