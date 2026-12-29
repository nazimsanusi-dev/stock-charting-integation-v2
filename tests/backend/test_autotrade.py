"""Tests for the autotrade summary built by the Worker (/api/autotrade).
    python -m unittest discover -s tests/backend -v
"""
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(__file__))
import test_security  # noqa: F401  (installs the js / pyodide stand-ins and imports worker)
import worker


def _trade(tid, status, ret, exit_date=None, days=5):
    return {"trade_id": tid, "status": status, "ret_pct": str(ret) if ret is not None else None,
            "exit_date": exit_date, "days_held": str(days), "in_portfolio": "true", "exit_pending": "false",
            "entry_price": "1.0", "cut_loss": "0.95", "exit_price": None, "last_close": "1.0", "max_close": "1.0",
            "alloc_rm": "2000", "pnl_rm": None, "score": "80"}


class AutotradeSummaryTest(unittest.TestCase):
    def test_empty_book(self):
        out = worker._autotrade_payload([], [], {"d": "2026-12-24", "entry": "0", "monitor": "9"})
        s = out["summary"]
        self.assertEqual(s["closed"], 0)
        self.assertIsNone(s["win_rate"])
        self.assertEqual(s["equity"], 10_000.0)
        self.assertEqual(s["today_monitor"], 9)

    def test_stats_and_streaks(self):
        trades = [_trade("a", "CLOSED", -0.05, "2027-01-05"), _trade("b", "CLOSED", -0.05, "2027-01-06"),
                  _trade("c", "CLOSED", 0.20, "2027-01-07"), _trade("d", "CLOSED", -0.04, "2027-01-08"),
                  _trade("e", "OPEN", 0.03)]
        equity = [{"date": "2027-01-04", "equity": "10000", "klci_close": "1500"},
                  {"date": "2027-01-05", "equity": "9900", "klci_close": "1490"},
                  {"date": "2027-01-08", "equity": "10200", "klci_close": "1530"}]
        s = worker._autotrade_payload(trades, equity, {})["summary"]
        self.assertEqual(s["closed"], 4)
        self.assertEqual(s["open"], 1)
        self.assertAlmostEqual(s["win_rate"], 0.25)
        self.assertAlmostEqual(s["avg_win"], 0.20)
        self.assertAlmostEqual(s["avg_loss"], -0.14 / 3)
        self.assertEqual(s["longest_losing_streak"], 2)
        self.assertEqual(s["current_losing_streak"], 1)
        self.assertAlmostEqual(s["total_return"], 0.02)
        self.assertAlmostEqual(s["max_drawdown"], -0.01)
        self.assertAlmostEqual(s["klci_return"], 0.02)

    def test_us_market_uses_us_backtest(self):
        out = worker._autotrade_payload([], [], {}, "US")
        self.assertEqual(out["summary"]["market"], "US")
        self.assertEqual(out["summary"]["currency"], "USD")
        self.assertEqual(out["summary"]["benchmark"], "SPY")
        self.assertAlmostEqual(out["backtest"]["avg_days"], 52.6)
        self.assertEqual(worker._autotrade_payload([], [], {})["summary"]["benchmark"], "KLCI")


class RotationRowsTest(unittest.TestCase):
    def test_parses_numbers_and_json(self):
        rows = worker._rotation_rows([{"subsector_name": "Banking", "rank_calc": "3", "delta_4w": "-2", "rs_ratio": "101.5",
                                        "tail_json": "[[99.1, 100.2], [100.4, 101.0]]", "rank_hist_json": "bad", "n_entry": None}])
        r = rows[0]
        self.assertEqual(r["rank_calc"], 3)
        self.assertEqual(r["delta_4w"], -2)
        self.assertAlmostEqual(r["rs_ratio"], 101.5)
        self.assertEqual(r["tail"], [[99.1, 100.2], [100.4, 101.0]])
        self.assertEqual(r["rank_hist"], [])
        self.assertIsNone(r["n_entry"])
        self.assertNotIn("tail_json", r)


if __name__ == "__main__":
    unittest.main()
