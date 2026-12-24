# setup-engine-v41-job (Cloud Run job)

Runs every Bursa trading day at 19:00 MYT (Cloud Scheduler `setup-engine-v41-trigger`, `0 19 * * 1-5`).

1. Downloads ~2 years of daily prices for every stock in `bursa_dataset.stocks` (Yahoo Finance).
2. Labels each stock ENTRY / MONITOR / IGNORE with engine v4 (`engine.decide_v4`) and writes them to `bursa_dataset.setup_signals`.
3. Paper-trades the ENTRY signals with the v4.1 exit rules in `autotrade_trades` / `autotrade_equity`
   (buy at the next open, cut loss 5% below entry, sell at the next open after a close below EMA20; model account RM10k, 5 slots).
   Trading starts on `AUTOTRADE_START` (2027-01-01).
4. Sends ENTRY signals and trade events to Telegram.

If the latest KLCI bar is not today's date (holiday or data not updated) the job writes nothing.

Environment: `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `AUTOTRADE_START`; `DRY_RUN=1` and `FORCE_RUN=1` for testing.
Secrets are set on the Cloud Run job, never in this folder.

Deploy (from this folder):

```
gcloud run jobs deploy setup-engine-v41-job --source . --region asia-southeast1 --memory 1Gi --task-timeout 1800 --max-retries 1
```

The rules and backtests behind it live in `NAS SCREENER/analysis/setup_engine/` (not in this repo).
