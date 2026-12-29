# setup-engine-v41-job / setup-engine-us-job (Cloud Run jobs)

Runs every Bursa trading day at 19:00 MYT (Cloud Scheduler `setup-engine-v41-trigger`, `0 19 * * 1-5`).

1. Downloads ~2 years of daily prices for every stock in `bursa_dataset.stocks` (Yahoo Finance).
2. Labels each stock ENTRY / MONITOR / IGNORE with engine v4 (`engine.decide_v4`) and writes them to `bursa_dataset.setup_signals`.
3. Paper-trades the ENTRY signals with the v4.1 exit rules in `autotrade_trades` / `autotrade_equity`
   (buy at the next open, cut loss 5% below entry, sell at the next open after a close below EMA20; model account RM10k, 5 slots).
   Trading starts on `AUTOTRADE_START` (2027-01-01).
4. Sends ENTRY signals and trade events to Telegram.

## US (`setup-engine-us-job`, `MARKET=US`)

Same code, separate engine v4.1-US (`engine.decide_us`) on `us_stocks_data.shariah_stocks`, benchmark SPY,
run at 07:00 MYT Tue–Sat (`setup-engine-us-trigger`). ENTRY = Trend Template 7/7 + clean chart (ATR-relative tails/gaps) +
market cap >= $10B + quiet volume; exit = stop 15% or the close of the 60th trading day. Tables: `us_stocks_data.setup_signals`,
`autotrade_trades`, `autotrade_equity` (`alloc_rm` / `pnl_rm` hold USD there; `klci_close` holds SPY).
In the 2023–2025 backtest it only slightly beat SPY, so judge it against SPY.

## Subsector rotation (both markets)

`rotation.py` writes `subsector_rotation` (one snapshot, WRITE_TRUNCATE) in the market's dataset: the heatmap job's subsector
score recomputed for every past day (rank changes over 1 and 4 weeks, 12-week rank history), RRG-style rotation against the
benchmark (RS-Ratio = 100·EMA10/EMA40 of index/benchmark, momentum = 10-day change; tails 8 weeks), 1/3/6-month returns and
acceleration, and breadth from the day's labels (% above EMA50 / SMA200, near 52-week high, ENTRY/MONITOR counts).
If it fails, labels and the paper book still run.

If the latest benchmark bar is not today's date (holiday or data not updated) the job writes nothing.

Environment: `MARKET` (MY / US), `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `AUTOTRADE_START`; `DRY_RUN=1` and `FORCE_RUN=1` for testing.
Secrets are set on the Cloud Run job, never in this folder.

Deploy (from this folder):

```
gcloud run jobs deploy setup-engine-v41-job --source . --region asia-southeast1 --memory 1Gi --task-timeout 1800 --max-retries 1
```

The rules and backtests behind it live in `NAS SCREENER/analysis/setup_engine/` (not in this repo).
