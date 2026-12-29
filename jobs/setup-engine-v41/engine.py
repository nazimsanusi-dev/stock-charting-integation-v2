# Copied from analysis/setup_engine/engine2.py. The daily job uses compute() and decide_v4() (v4 entry) and the v4.1 exit constants.
"""Setup engine v2: vectorised per ticker so it can be evaluated on any past date.
Adds liquidity relative to position size and a High Tight Flag (HTF) detector."""
import numpy as np, pandas as pd

V1 = dict(min_value=300_000, htf=False)
V2 = dict(min_value=None, position_rm=15_000, max_pct_adv=0.10, htf=True)
V3 = dict(V2, quality=True, ipo=True)

GAP_PCT, MAX_GAPS_60 = 0.08, 2      # > 2 gaps of 8%+ in 60 days = jumpy chart
TAIL_PCT, MAX_TAILS_40 = 0.06, 4    # > 4 days with a 6%+ wick in 40 days = long tails
HTF_MAX_ONE_DAY = 0.60              # pole made mostly in one day = gap, not a flag
IPO_MIN_BARS = 40

MAX_ZERO_DAYS = 2
EXT_EMA50 = 0.25
MAX_RISK = 0.10
HTF_MIN_POLE = 0.60      # pole gain >= 60%
HTF_POLE_MAX_BARS = 40   # pole built within ~8 weeks
HTF_FLAG_BARS = (6, 30)  # flag lasts ~1.5 to 6 weeks
HTF_MAX_DEPTH = 0.25     # flag pulls back <= 25% from the top
HTF_MAX_RISK = 0.20


def compute(d: pd.DataFrame, kl: pd.Series) -> pd.DataFrame:
    d = d.copy()
    c, h, l, v = d.close, d.high, d.low, d.volume.fillna(0)
    f = pd.DataFrame(index=d.index)
    f["close"], f["open"], f["low"] = c, d.open, l
    f["bars"] = np.arange(1, len(d) + 1)
    f["avg_value_20d"] = (c * v).rolling(20).mean()
    f["med_value_20d"] = (c * v).rolling(20).median()
    pc = c.shift(1)
    f["gaps_60"] = ((d.open / pc - 1).abs() >= GAP_PCT).rolling(60, min_periods=20).sum()
    top_body = np.maximum(d.open, c); bot_body = np.minimum(d.open, c)
    f["tails_40"] = (((h - top_body) / c > TAIL_PCT) | ((bot_body - l) / c > TAIL_PCT)).rolling(40, min_periods=20).sum()
    lr = np.log(c / pc)
    f["zero_vol_days_20"] = (v == 0).rolling(20).sum()
    vol50 = v.rolling(50, min_periods=20).mean()
    e10, e20, e50 = (c.ewm(span=p, adjust=False).mean() for p in (10, 20, 50))
    s50 = c.rolling(50).mean(); s150 = c.rolling(150, min_periods=120).mean(); s200 = c.rolling(200, min_periods=150).mean()
    hi52 = h.rolling(252, min_periods=60).max(); lo52 = l.rolling(252, min_periods=60).min()
    f["ema20"], f["ema50"], f["sma150"], f["sma200"] = e20, e50, s150, s200
    f["pct_from_52w_high"] = c / hi52 - 1
    f["pct_above_52w_low"] = c / lo52 - 1
    k = kl.reindex(d.index).ffill()
    n = 126
    f["rs_6m_vs_klci"] = (c / c.shift(n) - 1) - (k / k.shift(n) - 1)
    tt = pd.DataFrame({
        "price>SMA150&200": (c > s150) & (c > s200),
        "SMA150>SMA200": s150 > s200,
        "SMA200 rising 1m": s200 > s200.shift(21),
        "SMA50>SMA150&200": (s50 > s150) & (s50 > s200),
        "price>SMA50": c > s50,
        ">=30% above 52w low": f.pct_above_52w_low >= 0.30,
        "within 25% of 52w high": f.pct_from_52w_high >= -0.25,
    })
    f["tt_pass"] = tt.sum(axis=1)
    f["tt_fail"] = tt.apply(lambda r: ", ".join(k_ for k_, ok in r.items() if not ok), axis=1)
    slope = s150 / s150.shift(21) - 1
    f["sma150_slope_1m"] = slope
    above = c > s150
    f["stage"] = np.select([slope.isna(), above & (slope > 0.01), ~above & (slope < -0.01), above],
                           ["?", "Stage 2", "Stage 4", "Stage 1→2 / 3 (flat)"], "Stage 1 (base)")
    rng = lambda n_: h.rolling(n_).max() / l.rolling(n_).min() - 1
    f["range_40d"], f["range_20d"], f["range_10d"] = rng(40), rng(20), rng(10)
    f["contracting"] = (f.range_40d > f.range_20d) & (f.range_20d > f.range_10d)
    f["vol_dryup"] = v.rolling(10).mean() / vol50.replace(0, np.nan)
    bo = (c > h.shift(1).rolling(60).max()) & (v >= 1.5 * vol50.shift(1))
    f["breakout_3d"] = bo.rolling(3).max().fillna(0).astype(bool)
    f["ext_ema50"] = c / e50 - 1
    f["dist_ema20"] = c / e20 - 1
    f["pullback"] = f.dist_ema20.between(-0.03, 0.03) & (c > e50) & (f.vol_dryup < 0.9)
    # IPO / young listing view: trend from EMA20/50 and highs/lows since listing
    e50_up = e50 > e50.shift(10)
    f["ipo_ok"] = (c > e20) & (e20 > e50) & e50_up & (c / h.cummax() - 1 >= -0.25) & (c / l.cummin() - 1 >= 0.30)
    f["pivot"] = h.rolling(15).max()
    f["stop"] = np.minimum(l.rolling(10).min(), e20 * 0.97)

    # ---- High Tight Flag ----
    H, L, C, Vv, VB = h.values, l.values, c.values, v.values, vol50.values
    htf_state = np.array([""] * len(d), dtype=object)
    htf_top = np.full(len(d), np.nan); htf_low = np.full(len(d), np.nan); htf_pole = np.full(len(d), np.nan)
    lo_b, hi_b = HTF_FLAG_BARS
    for t in range(60, len(d)):
        a, b = t - hi_b, t - lo_b + 1            # candidate pole-top positions
        top_i = a + int(np.argmax(H[a:b]))
        top = H[top_i]
        # a close above the top inside the flag means it already broke out (intraday pokes are allowed)
        if C[top_i + 1:t].size and C[top_i + 1:t].max() > top:
            continue
        p0 = max(0, top_i - HTF_POLE_MAX_BARS)
        pole_low = L[p0:top_i + 1].min()
        gain = top / pole_low - 1
        if gain < HTF_MIN_POLE:
            continue
        flag_low = L[top_i + 1:t + 1].min()
        depth = 1 - flag_low / top
        if depth > HTF_MAX_DEPTH or C[t] < flag_low:
            continue
        flag_vol = Vv[top_i + 1:t].mean() if t - top_i > 1 else np.nan
        pole_vol = Vv[max(p0, top_i - 10):top_i + 1].mean()
        if not (flag_vol < pole_vol):
            continue
        # stop under the last tight part of the flag (7 bars before today), never below the flag low
        handle_low = max(flag_low, L[max(top_i + 1, t - 7):t].min()) if t - top_i > 1 else flag_low
        pole_lr = np.log(C[p0 + 1:top_i + 1] / C[p0:top_i])
        one_day = pole_lr.max() / np.log(1 + gain) if pole_lr.size and gain > 0 else 0
        if one_day > HTF_MAX_ONE_DAY:
            continue
        htf_top[t], htf_low[t], htf_pole[t] = top, handle_low, gain
        if C[t] > top and VB[t - 1] > 0 and Vv[t] >= 1.5 * VB[t - 1]:
            htf_state[t] = "breakout"
        elif C[t] <= top:
            htf_state[t] = "forming"
    f["htf_state"], f["htf_top"], f["htf_low"], f["htf_pole_gain"] = htf_state, htf_top, htf_low, htf_pole
    # a breakout stays actionable for 3 bars after the breakout day, if price holds above the top
    s = pd.Series(htf_state, index=d.index)
    recent_bo = (s == "breakout").rolling(3).max().fillna(0).astype(bool)
    top_ff = pd.Series(htf_top, index=d.index).where(s == "breakout").ffill(limit=2)
    low_ff = pd.Series(htf_low, index=d.index).where(s == "breakout").ffill(limit=2)
    pole_ff = pd.Series(htf_pole, index=d.index).where(s == "breakout").ffill(limit=2)
    keep = recent_bo & (s != "breakout") & (c > top_ff)
    f.loc[keep, "htf_state"] = "breakout"
    f.loc[keep, "htf_top"] = top_ff[keep]; f.loc[keep, "htf_low"] = low_ff[keep]; f.loc[keep, "htf_pole_gain"] = pole_ff[keep]
    return f


def decide(r, P):
    if pd.isna(r.close):
        return "IGNORE", "Tiada data harga", np.nan, "", np.nan, np.nan
    ipo = False
    young = r.bars < 200 if P.get("ipo") else r.bars < 120
    if young:
        if not P.get("ipo") or r.bars < IPO_MIN_BARS:
            return "IGNORE", f"Data harga tidak mencukupi ({int(r.bars)} hari)", np.nan, "", np.nan, np.nan
        if not r.ipo_ok:
            return "IGNORE", f"Saham muda ({int(r.bars)} hari): belum dalam trend naik (harga > EMA20 > EMA50, dekat paras tertinggi)", np.nan, "", r.pivot, r.stop
        ipo = True
        r = r.copy(); r["tt_pass"], r["tt_fail"], r["stage"] = 7, "", "Stage 2"
        r["pct_from_52w_high"] = 0 if pd.isna(r.pct_from_52w_high) else r.pct_from_52w_high
    min_value = P["min_value"] or P["position_rm"] / P["max_pct_adv"]
    ign, why = [], []
    liq = r.med_value_20d if P.get("quality") else r.avg_value_20d
    if liq < min_value:
        ign.append(f"Tidak cair: {'median' if P.get('quality') else 'purata'} dagangan RM{liq/1e3:,.0f}k/hari (perlu ≥ RM{min_value/1e3:,.0f}k)")
    if P.get("quality"):
        if r.gaps_60 > MAX_GAPS_60:
            ign.append(f"Harga melompat: {int(r.gaps_60)} gap ≥ 8% dalam 60 hari")
        if r.tails_40 > MAX_TAILS_40:
            ign.append(f"Ekor panjang: {int(r.tails_40)} hari dengan ekor ≥ 6% dalam 40 hari")
    if r.zero_vol_days_20 > MAX_ZERO_DAYS:
        ign.append(f"{int(r.zero_vol_days_20)} hari volume 0 (20 hari)")
    if r.stage in ("Stage 4", "Stage 1 (base)"):
        ign.append(f"{r.stage}: harga bawah SMA150")
    if r.tt_pass <= 4:
        ign.append(f"Trend Template lemah ({r.tt_pass}/7)")
    elif r.pct_from_52w_high < -0.25:
        ign.append(f"{r.pct_from_52w_high:.0%} dari paras tertinggi 52 minggu: trend dah patah")
    elif "price>SMA150&200" in r.tt_fail or "SMA200 rising" in r.tt_fail:
        ign.append(f"Trend jangka panjang belum sah (gagal: {r.tt_fail})")
    if r.close < 0.10:
        ign.append("Saham penny (< RM0.10)")
    if r.range_20d < 0.02:
        ign.append(f"Harga terkunci: julat 20 hari hanya {r.range_20d:.1%} (semak tawaran ambil alih / korporat)")
    rs = 0.5 if pd.isna(r.get("rs_pct")) else r.rs_pct
    score = r.tt_pass / 7 * 40 + rs * 20
    score += 15 if r.contracting else (7 if r.range_10d < 0.10 else 0)
    score += 15 if r.breakout_3d else 15 * max(0, min(1, (1.2 - r.vol_dryup) / 0.6)) if not pd.isna(r.vol_dryup) else 0
    score += 10 * max(0, 1 + r.pct_from_52w_high / 0.25)
    htf = P["htf"] and r.htf_state in ("breakout", "forming")
    if r.ext_ema50 > EXT_EMA50 and not htf:
        score -= 15
    if htf:
        score += 10
    score = round(max(0, min(100, score)))
    pivot, stop = r.pivot, r.stop
    if ign:
        return "IGNORE", "; ".join(ign), score, "", pivot, stop
    if P["htf"] and r.htf_state == "breakout":
        pivot, stop = r.htf_top, r.htf_low
        risk = (pivot - stop) / pivot
        setup = f"High Tight Flag breakout (tiang +{r.htf_pole_gain:.0%})"
        if r.close > pivot * 1.10:
            return "MONITOR", setup + f"; harga dah {r.close/pivot-1:.0%} atas pivot, jangan kejar", score, setup, pivot, stop
        if risk <= HTF_MAX_RISK:
            return "ENTRY", setup + f"; stop bawah handle flag, risiko {risk:.0%}", score, setup, pivot, stop
        return "MONITOR", setup + f"; flag terlalu dalam, risiko {risk:.0%}", score, setup, pivot, stop
    if P["htf"] and r.htf_state == "forming":
        pivot, stop = r.htf_top, r.htf_low
        setup = f"High Tight Flag sedang terbentuk (tiang +{r.htf_pole_gain:.0%})"
        return "MONITOR", setup + f"; entry bila tutup atas {pivot:.3f} dengan volume, stop {stop:.3f}", score, setup, pivot, stop
    setup = ""
    risk = (pivot - stop) / pivot
    dist = pivot / r.close - 1
    if r.breakout_3d:
        setup = "Breakout + volume"
    elif r.contracting and dist <= 0.05 and r.vol_dryup < 1.0:
        setup = "Base ketat (VCP) dekat pivot"
    elif r.pullback:
        setup = "Pullback ke EMA20, volume kering"
    if r.ext_ema50 > EXT_EMA50:
        why.append(f"Terlalu jauh: {r.ext_ema50:.0%} atas EMA50, tunggu rehat")
    if r.tt_pass < 6:
        why.append(f"Trend Template {r.tt_pass}/7 (gagal: {r.tt_fail})")
    if risk > MAX_RISK:
        why.append(f"Risiko ke stop {risk:.0%} terlalu besar")
    if r.avg_value_20d < 1_000_000:
        why.append(f"Kecairan sederhana (RM{r.avg_value_20d/1e6:.2f}j/hari)")
    if setup and ipo:
        setup = "IPO: " + setup
    if setup and r.tt_pass >= 6 and r.ext_ema50 <= EXT_EMA50 and risk <= MAX_RISK and r.stage == "Stage 2":
        return "ENTRY", setup + ("; " + "; ".join(why) if why else ""), score, setup, pivot, stop
    if not setup:
        why.insert(0, "Belum ada setup (tiada breakout / base ketat / pullback)")
    return "MONITOR", "; ".join(why) if why else setup, score, setup, pivot, stop


# ---------------- v4: rules chosen from the 3-year feature study (2023-2025), checked on 2026 ----------------
V4_MIN_VALUE = 150_000     # median traded value 20d (RM), = RM15k position / 10%
V4_NEAR_HIGH = -0.05       # within 5% of 52-week high
V4_MAX_TAILS = 1           # <= 1 long-tail day in 40 days
V4_MAX_SLOPE = 0.085       # SMA150 rising < 8.5% a month (not parabolic)


def decide_v4(r):
    """ENTRY = Trend Template 7/7 + near 52w high + clean chart + breakout on volume (v4b).
    MONITOR = same without the breakout yet (v4a). Returns decision, reason, score, setup, pivot, stop."""
    if pd.isna(r.close) or r.bars < 200:
        return "IGNORE", "Data < 200 hari (v4 belum menilai saham muda)", np.nan, "", np.nan, np.nan
    stop = min(r.low_10d, r.ema20 * 0.97) if "low_10d" in r else r.stop
    fails = []
    if r.med_value_20d < V4_MIN_VALUE: fails.append(f"Tidak cair (median RM{r.med_value_20d/1e3:,.0f}k/hari)")
    if r.close < 0.10: fails.append("Saham penny")
    if r.tt_pass < 7: fails.append(f"Trend Template {int(r.tt_pass)}/7 (gagal: {r.tt_fail})")
    if r.tails_40 > V4_MAX_TAILS: fails.append(f"Ekor panjang ({int(r.tails_40)} hari dalam 40)")
    if r.range_20d < 0.02: fails.append(f"Harga terkunci (julat 20 hari {r.range_20d:.1%}); semak tawaran ambil alih")
    if r.sma150_slope_1m > V4_MAX_SLOPE: fails.append(f"Terlalu parabolik (SMA150 naik {r.sma150_slope_1m:.0%} sebulan)")
    far = r.pct_from_52w_high < V4_NEAR_HIGH
    rs = 0.5 if pd.isna(r.get("rs_pct")) else r.rs_pct
    score = round(50 + 25 * max(0, 1 + r.pct_from_52w_high / 0.10) + 15 * min(1, max(0, (r.vol_dryup - 0.7) / 1.0)) + 10 * rs
                  - 25 * (r.tt_pass < 7) - 15 * (r.tails_40 > V4_MAX_TAILS))
    score = int(max(0, min(100, score)))
    if fails:
        return "IGNORE", "; ".join(fails), score, "", r.pivot, stop
    if far:
        return "MONITOR", f"Trend sihat tetapi {r.pct_from_52w_high:.0%} dari paras tertinggi 52 minggu; tunggu dekat ≤ 5%", score, "", r.pivot, stop
    if r.breakout_3d:
        risk = (r.close - stop) / r.close
        return "ENTRY", f"Breakout bervolume dekat paras tertinggi; risiko ke stop {risk:.0%}", score, "Breakout bervolume (v4)", r.pivot, stop
    return "MONITOR", f"Dekat paras tertinggi ({r.pct_from_52w_high:.0%}) dan carta bersih; entry bila tutup atas {r.pivot:.3f} dengan volume ≥ 1.5×", score, "Tunggu breakout", r.pivot, stop


# ---------------- v4.1: v4 entries + exit rules chosen from the exit study ----------------
V41_CUT_LOSS = 0.05        # cut loss 5% below the entry price, no exceptions
V41_EXIT_EMA = 20          # take profit / exit when the daily close is below EMA20 (sell next open)


def exit_plan_v41(entry_price):
    """Return the fixed cut-loss price for a v4.1 trade. The profit exit is dynamic: close < EMA20."""
    return round(entry_price * (1 - V41_CUT_LOSS), 3)


# ---------------- v4.1-US: separate rules for US shariah stocks (backtest 2023-2025 + check on 2026) ----------------
US_MIN_DOLLAR_VOL = 1_000_000   # median daily dollar volume, 20 days
US_MIN_PRICE = 5.0
US_MIN_MCAP_M = 10_000          # USD millions: ENTRY only for large caps (small caps lagged SPY in the backtest)
US_MAX_TAILS_ATR = 1            # <= 1 day in 40 with a wick > 1.5x ATR
US_MAX_GAPS_ATR = 1             # <= 1 gap > 2x ATR in 60 days for ENTRY
US_MAX_GAPS_MONITOR = 2         # MONITOR tolerates 2 (earnings gaps are common in the US; backtest 2026-12-29)
US_MAX_VOL_RATIO = 0.9          # 10-day volume <= 0.9x the 50-day average (quiet, not chased)
US_STOP = 0.15                  # safety stop 15% below entry
US_HOLD_DAYS = 60               # time exit: sell at the close of the 60th trading day


def us_extras(d: pd.DataFrame) -> dict:
    """ATR-relative tails/gaps for the latest bar (the US version of the Bursa 6% / 8% rules)."""
    c, h, l, o = d.close, d.high, d.low, d.open
    pc = c.shift(1)
    tr = pd.concat([h - l, (h - pc).abs(), (l - pc).abs()], axis=1).max(axis=1)
    atr = tr.rolling(14).mean()
    wick = np.maximum(h - np.maximum(o, c), np.minimum(o, c) - l)
    tails = (wick > 1.5 * atr.shift(1)).rolling(40, min_periods=20).sum()
    gaps = ((o - pc).abs() > 2.0 * atr.shift(1)).rolling(60, min_periods=20).sum()
    return dict(atr_pct=float(atr.iloc[-1] / c.iloc[-1]), tails_atr_40=float(tails.iloc[-1]), gaps_atr_60=float(gaps.iloc[-1]))


def decide_us(r):
    """ENTRY = Trend Template 7/7 + clean chart + large cap + quiet volume. MONITOR = clean uptrend that is
    small cap or not quiet yet. Returns decision, reason, score, setup, pivot, stop."""
    if pd.isna(r.close) or r.bars < 200:
        return "IGNORE", "Data < 200 hari", np.nan, "", np.nan, np.nan
    fails = []
    # "Awal Stage 2": Trend Template 6/7 where only SMA150>SMA200 fails (long-term trend still turning up)
    early = r.tt_pass == 6 and str(r.tt_fail).strip() == "SMA150>SMA200"
    gaps2 = r.gaps_atr_60 == US_MAX_GAPS_MONITOR
    if r.med_value_20d < US_MIN_DOLLAR_VOL: fails.append(f"Tidak cair (median ${r.med_value_20d/1e6:,.2f}j/hari)")
    if r.close < US_MIN_PRICE: fails.append("Harga < $5")
    if r.tt_pass < 7 and not early: fails.append(f"Trend Template {int(r.tt_pass)}/7 (gagal: {r.tt_fail})")
    if r.tails_atr_40 > US_MAX_TAILS_ATR: fails.append(f"Ekor panjang ({int(r.tails_atr_40)} hari dalam 40)")
    if r.gaps_atr_60 > US_MAX_GAPS_MONITOR: fails.append(f"Harga melompat ({int(r.gaps_atr_60)} gap besar dalam 60 hari)")
    mcap = r.get("mcap")
    big = mcap is not None and not pd.isna(mcap) and float(mcap) >= US_MIN_MCAP_M
    quiet = r.vol_dryup <= US_MAX_VOL_RATIO
    rs = 0.5 if pd.isna(r.get("rs_pct")) else r.rs_pct
    score = int(max(0, min(100, round(40 + 20 * big + 15 * quiet + 15 * rs + 10 * max(0, 1 + r.pct_from_52w_high / 0.25) - 30 * bool(fails)))))
    if fails:
        return "IGNORE", "; ".join(fails), score, "", r.pivot, np.nan
    if early:
        size = "saham besar" if big else "saham kecil"
        return "MONITOR", (f"Awal Stage 2 ({size}): trend pendek kukuh, SMA150 belum atas SMA200; dalam backtest kumpulan ini "
                           "mengatasi SPY secara purata tetapi tidak setiap tahun"), score, "Awal Stage 2", r.pivot, np.nan
    if gaps2:
        return "MONITOR", "Trend 7/7 tetapi 2 gap besar dalam 60 hari (biasanya selepas keputusan suku tahunan); tunggu carta lebih tenang", score, "Gap selepas keputusan", r.pivot, np.nan
    if big and quiet:
        return "ENTRY", "Trend sihat, saham besar, carta bersih, volume reda; pegang 60 hari, stop 15%", score, "Uptrend besar + volume kering (v4.1-US)", r.pivot, np.nan
    if not big:
        cap = "tiada data" if mcap is None or pd.isna(mcap) else f"${float(mcap)/1000:,.1f}B"
        return "MONITOR", f"Carta bersih tetapi saham kecil ({cap}); dalam backtest saham < $10B purata bawah SPY, risiko lebih tinggi", score, "Saham kecil", r.pivot, np.nan
    return "MONITOR", f"Saham besar dan carta bersih; tunggu volume reda (10h/50h = {r.vol_dryup:.2f}, perlu ≤ {US_MAX_VOL_RATIO})", score, "Tunggu volume reda", r.pivot, np.nan
