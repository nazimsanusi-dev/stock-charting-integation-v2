"""Subsector rotation and breadth (one snapshot per run, written to `subsector_rotation`).

- Rank history: the heatmap job's subsector score (EMA alignment, golden-cross reversal, MACD,
  5/20-day returns) recomputed for every past day from `subsector_ohlc`, so rank changes over
  1 and 4 weeks are available at once.
- Rotation (RRG-style): RS = subsector index / benchmark; RS-Ratio = 100 * EMA10(RS) / EMA40(RS);
  RS-Momentum = 100 * RS-Ratio / RS-Ratio 10 days ago. Quadrants around (100, 100):
  Leading (ratio>=100, mom>=100), Weakening (ratio>=100, mom<100), Lagging (<100, <100), Improving (<100, >=100).
- Acceleration: 1-month return minus the average month of the last 3 months.
- Breadth: share of the subsector's stocks above EMA50 / SMA200 / within 5% of the 52-week high,
  plus the engine's ENTRY / MONITOR counts.
"""
import json

import numpy as np
import pandas as pd


def _score_series(close: pd.Series) -> pd.Series:
    """Vectorised copy of the heatmap job's subsector score for every day."""
    e10, e20, e50, e100 = (close.ewm(span=n, adjust=False).mean() for n in (10, 20, 50, 100))
    macd = close.ewm(span=12, adjust=False).mean() - close.ewm(span=26, adjust=False).mean()
    hist = macd - macd.ewm(span=9, adjust=False).mean()
    ret20 = (close / close.shift(20) - 1) * 100
    ret5 = (close / close.shift(5) - 1) * 100
    s = pd.Series(0.0, index=close.index)
    super_bull = (e10 > e20) & (e20 > e50) & (e50 > e100)
    bull = (e10 > e20) & (e20 > e50) & ~super_bull
    s += np.where(super_bull, 50, np.where(bull, 35, 0))
    s += np.where((e10 > e20) & (e10.shift(5) <= e20.shift(5)) & (close < e50), 25, 0)
    near_low = close <= close.rolling(40, min_periods=1).min() * 1.05
    s += np.where((near_low & (macd > macd.rolling(40, min_periods=1).min()) & (hist > 0)) | ((hist > 0) & (hist.shift(5) <= 0)), 20, 0)
    s += np.where(ret20 > 5, 15, np.where(ret20 > 0, 5, 0))
    s += np.where(ret5 > 2, 10, 0)
    s += np.where((e10 < e20) & (e20 < e50), -30, 0)
    return s, ret20


def _quadrant(ratio: float, mom: float) -> str:
    if np.isnan(ratio) or np.isnan(mom):
        return ""
    if ratio >= 100:
        return "Leading" if mom >= 100 else "Weakening"
    return "Improving" if mom >= 100 else "Lagging"


def rotation_frame(ohlc: pd.DataFrame, names: dict, bench: pd.Series, labels: pd.DataFrame | None,
                   tail_weeks: int = 8, hist_weeks: int = 12) -> pd.DataFrame:
    """ohlc: subsector_id, date, close. names: subsector_id -> name. bench: benchmark close by date."""
    ohlc = ohlc.copy()
    ohlc["date"] = pd.to_datetime(ohlc["date"])
    ohlc["close"] = pd.to_numeric(ohlc["close"], errors="coerce")
    wide = ohlc.pivot_table(index="date", columns="subsector_id", values="close").sort_index().ffill()
    b = bench.copy(); b.index = pd.to_datetime(b.index)
    b = b.reindex(wide.index).ffill()

    scores, ret20s = {}, {}
    for sid in wide.columns:
        scores[sid], ret20s[sid] = _score_series(wide[sid].dropna())
    S = pd.DataFrame(scores).reindex(wide.index)
    R20 = pd.DataFrame(ret20s).reindex(wide.index)
    # rank each day: score desc, then 20-day return desc (tie-break)
    key = S * 1000 + R20.clip(-999, 999).fillna(-999)
    ranks = key.rank(axis=1, ascending=False, method="first")

    rs = wide.div(b, axis=0)
    ratio = 100 * rs.ewm(span=10, adjust=False).mean() / rs.ewm(span=40, adjust=False).mean()
    mom = 100 * ratio / ratio.shift(10)

    last = wide.index[-1]
    idx = len(wide.index) - 1
    week_pos = [idx - 5 * k for k in range(max(tail_weeks, hist_weeks), -1, -1) if idx - 5 * k >= 0]

    breadth = None
    if labels is not None and len(labels):
        L = labels.copy()
        L["above50"] = L.close > L.ema50
        L["above200"] = L.close > L.sma200
        L["near_high"] = L.pct_from_52w_high >= -0.05
        breadth = L.groupby("subsector").agg(n_stocks=("code", "size"), pct_above_ema50=("above50", "mean"),
                                              pct_above_sma200=("above200", "mean"), pct_near_high=("near_high", "mean"),
                                              n_entry=("decision", lambda d: int((d == "ENTRY").sum())),
                                              n_monitor=("decision", lambda d: int((d == "MONITOR").sum())))

    rows = []
    for sid in wide.columns:
        c = wide[sid]
        name = names.get(str(sid), names.get(sid, str(sid)))
        r_now = ranks.at[last, sid]
        r_1w = ranks[sid].iloc[idx - 5] if idx >= 5 else np.nan
        r_4w = ranks[sid].iloc[idx - 20] if idx >= 20 else np.nan
        q_now = _quadrant(ratio.at[last, sid], mom.at[last, sid])
        q_1w = _quadrant(ratio[sid].iloc[idx - 5], mom[sid].iloc[idx - 5]) if idx >= 5 else ""
        ret = lambda n: float(c.iloc[-1] / c.iloc[-1 - n] - 1) if len(c.dropna()) > n else np.nan
        r1, r3, r6 = ret(21), ret(63), ret(126)
        tail = [[round(float(ratio[sid].iloc[p]), 3), round(float(mom[sid].iloc[p]), 3)]
                for p in week_pos[-(tail_weeks + 1):] if not (np.isnan(ratio[sid].iloc[p]) or np.isnan(mom[sid].iloc[p]))]
        hist = [[wide.index[p].strftime("%Y-%m-%d"), int(ranks[sid].iloc[p])] for p in week_pos[-(hist_weeks + 1):] if not np.isnan(ranks[sid].iloc[p])]
        row = dict(date=last.date(), subsector_id=str(sid), subsector_name=name,
                   score_calc=int(S.at[last, sid]) if not np.isnan(S.at[last, sid]) else None,
                   rank_calc=int(r_now), rank_1w=None if np.isnan(r_1w) else int(r_1w), rank_4w=None if np.isnan(r_4w) else int(r_4w),
                   delta_1w=None if np.isnan(r_1w) else int(r_1w - r_now), delta_4w=None if np.isnan(r_4w) else int(r_4w - r_now),
                   rs_ratio=round(float(ratio.at[last, sid]), 3), rs_mom=round(float(mom.at[last, sid]), 3),
                   quadrant=q_now, quadrant_1w=q_1w, ret_1m=r1, ret_3m=r3, ret_6m=r6,
                   accel=(r1 - r3 / 3) if not (np.isnan(r1) or np.isnan(r3)) else np.nan,
                   tail_json=json.dumps(tail), rank_hist_json=json.dumps(hist))
        if breadth is not None and name in breadth.index:
            row.update({k: (float(v) if k.startswith("pct") else int(v)) for k, v in breadth.loc[name].items()})
        rows.append(row)
    return pd.DataFrame(rows)
