"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { api, type AutotradeData, type AutotradeTrade } from "@/lib/api";

const pct = (v: number | null | undefined, digits = 1) =>
  v === null || v === undefined || isNaN(v) ? "–" : `${v > 0 ? "+" : ""}${(v * 100).toFixed(digits)}%`;
let CCY = "RM";
const rm = (v: number | null | undefined) =>
  v === null || v === undefined || isNaN(v) ? "–" : `${CCY}${v.toLocaleString("en-MY", { maximumFractionDigits: 0 })}`;
const px = (v: number | null | undefined) => (v === null || v === undefined || isNaN(v) ? "–" : v.toFixed(3));
const tone = (v: number | null | undefined) =>
  v === null || v === undefined || isNaN(v) || v === 0 ? "text-gray-500 dark:text-slate-400" : v > 0 ? "text-emerald-500" : "text-rose-500";

function Kpi({ label, value, sub, valueClass = "" }: { label: string; value: string; sub?: string; valueClass?: string }) {
  return (
    <div className="rounded-xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-[#111827] px-4 py-3">
      <div className="text-[11px] font-semibold uppercase tracking-wide text-gray-500 dark:text-slate-400">{label}</div>
      <div className={`mt-1 text-xl font-bold font-mono ${valueClass || "text-gray-900 dark:text-gray-100"}`}>{value}</div>
      {sub && <div className="mt-0.5 text-[11px] text-gray-500 dark:text-slate-400">{sub}</div>}
    </div>
  );
}

function EquityChart({ data, theme }: { data: AutotradeData; theme: "light" | "dark" }) {
  const ref = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<{ date: string; equity?: number; klci?: number } | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || data.equity.length === 0) return;
    let chart: any = null; let ro: ResizeObserver | null = null; let dead = false;
    const dark = theme === "dark";
    import("lightweight-charts").then(({ createChart, ColorType, LineSeries, LineStyle }) => {
      if (dead) return;
      chart = createChart(el, {
        width: el.clientWidth, height: 280,
        layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: dark ? "#94a3b8" : "#475569", fontSize: 11 },
        grid: { vertLines: { visible: false }, horzLines: { color: dark ? "rgba(148,163,184,0.08)" : "rgba(15,23,42,0.06)" } },
        rightPriceScale: { borderColor: "transparent" },
        timeScale: { borderColor: "transparent" },
      });
      const eq = chart.addSeries(LineSeries, { color: "#26A69A", lineWidth: 2, priceLineVisible: false });
      const k = chart.addSeries(LineSeries, { color: dark ? "#64748b" : "#94a3b8", lineWidth: 2, lineStyle: LineStyle.Dashed, priceLineVisible: false });
      const base = data.equity.find((e) => e.klci_close)?.klci_close ?? null;
      eq.setData(data.equity.filter((e) => e.equity != null).map((e) => ({ time: e.date, value: e.equity })));
      if (base) k.setData(data.equity.filter((e) => e.klci_close).map((e) => ({ time: e.date, value: (e.klci_close! / base) * data.summary.capital })));
      chart.timeScale().fitContent();
      chart.subscribeCrosshairMove((p: any) => {
        if (!p?.time) { setHover(null); return; }
        setHover({ date: String(p.time), equity: p.seriesData.get(eq)?.value, klci: p.seriesData.get(k)?.value });
      });
      ro = new ResizeObserver(() => chart?.applyOptions({ width: el.clientWidth }));
      ro.observe(el);
    });
    return () => { dead = true; ro?.disconnect(); chart?.remove(); };
  }, [data, theme]);

  if (data.equity.length === 0) {
    return <div className="h-[280px] flex items-center justify-center text-sm text-gray-500 dark:text-slate-400">Lengkung ekuiti akan muncul selepas hari dagangan pertama paper trading.</div>;
  }
  return (
    <div>
      <div className="flex flex-wrap items-center gap-4 text-[11px] text-gray-500 dark:text-slate-400 mb-1">
        <span className="inline-flex items-center gap-1.5"><span className="w-4 h-0.5 bg-[#26A69A] inline-block" /> Akaun model {data.summary.engine_version ?? "v4.1"}</span>
        <span className="inline-flex items-center gap-1.5"><span className="w-4 border-t-2 border-dashed border-slate-400 inline-block" /> {data.summary.benchmark ?? "KLCI"} (dinormalkan ke {CCY}10k)</span>
        {hover && (
          <span className="ml-auto font-mono">
            {hover.date} · Akaun {rm(hover.equity)} · {data.summary.benchmark ?? "KLCI"} {rm(hover.klci)}
          </span>
        )}
      </div>
      <div ref={ref} className="w-full" />
    </div>
  );
}

function TradeTable({ rows, kind, holdLabel, stopLabel }: { rows: AutotradeTrade[]; kind: "open" | "closed" | "pending"; holdLabel: string; stopLabel: string }) {
  if (rows.length === 0) {
    const empty = { open: "Tiada posisi terbuka.", closed: "Belum ada trade ditutup.", pending: "Tiada isyarat menunggu." }[kind];
    return <div className="px-4 py-6 text-sm text-gray-500 dark:text-slate-400">{empty}</div>;
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-xs">
        <thead className="text-[11px] uppercase text-gray-500 dark:text-slate-400 border-b border-gray-200 dark:border-gray-800">
          <tr>
            <th className="text-left py-2 px-3">Saham</th>
            {kind === "pending" ? (
              <>
                <th className="text-left py-2 px-3">Tarikh isyarat</th>
                <th className="text-right py-2 px-3">Harga isyarat</th>
                <th className="text-right py-2 px-3">Skor</th>
                <th className="text-left py-2 px-3">Tindakan</th>
              </>
            ) : (
              <>
                <th className="text-left py-2 px-3">Entry</th>
                <th className="text-right py-2 px-3">Harga entry</th>
                <th className="text-right py-2 px-3">{stopLabel}</th>
                <th className="text-right py-2 px-3">{kind === "open" ? "Harga terkini" : "Harga keluar"}</th>
                <th className="text-right py-2 px-3">{kind === "open" ? "Untung/rugi" : "Hasil"}</th>
                <th className="text-right py-2 px-3">Hari</th>
                <th className="text-right py-2 px-3">Akaun model</th>
                <th className="text-left py-2 px-3">{kind === "open" ? "Status" : "Sebab keluar"}</th>
              </>
            )}
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-100 dark:divide-gray-800/70">
          {rows.map((t) => (
            <tr key={t.trade_id} className="hover:bg-gray-50 dark:hover:bg-gray-800/40">
              <td className="py-2 px-3">
                <div className="font-semibold text-gray-900 dark:text-gray-100">{t.name}</div>
                <div className="font-mono text-[10px] text-gray-500">{t.code}{t.subsector ? ` · ${t.subsector}` : ""}</div>
              </td>
              {kind === "pending" ? (
                <>
                  <td className="py-2 px-3 font-mono whitespace-nowrap">{t.signal_date}</td>
                  <td className="py-2 px-3 text-right font-mono">{px(t.signal_close ?? null)}</td>
                  <td className="py-2 px-3 text-right font-mono">{t.score ?? "–"}</td>
                  <td className="py-2 px-3 text-emerald-600 dark:text-emerald-400">Beli pada harga buka hari dagangan seterusnya</td>
                </>
              ) : (
                <>
                  <td className="py-2 px-3 font-mono whitespace-nowrap">{t.entry_date}</td>
                  <td className="py-2 px-3 text-right font-mono">{px(t.entry_price)}</td>
                  <td className="py-2 px-3 text-right font-mono text-rose-500">{px(t.cut_loss)}</td>
                  <td className="py-2 px-3 text-right font-mono">{px(kind === "open" ? t.last_close : t.exit_price)}</td>
                  <td className={`py-2 px-3 text-right font-mono font-bold ${tone(t.ret_pct)}`}>{pct(t.ret_pct)}</td>
                  <td className="py-2 px-3 text-right font-mono">{t.days_held ?? "–"}</td>
                  <td className="py-2 px-3 text-right font-mono">
                    {t.in_portfolio ? (kind === "closed" ? <span className={tone(t.pnl_rm)}>{t.pnl_rm == null ? "–" : `${t.pnl_rm >= 0 ? "+" : ""}${rm(t.pnl_rm)}`}</span> : rm(t.alloc_rm)) : <span className="text-gray-400">luar akaun</span>}
                  </td>
                  <td className="py-2 px-3">
                    {kind === "open"
                      ? t.exit_pending
                        ? <span className="text-amber-600 dark:text-amber-400">Jual esok: tutup bawah EMA20</span>
                        : <span className="text-gray-500 dark:text-slate-400">{holdLabel}</span>
                      : <span className="text-gray-600 dark:text-slate-300 whitespace-nowrap">{t.exit_reason} · {t.exit_date}</span>}
                  </td>
                </>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Panel({ title, sub, children }: { title: string; sub?: string; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-[#111827] overflow-hidden">
      <div className="px-4 py-3 border-b border-gray-200 dark:border-gray-800">
        <h3 className="text-sm font-bold text-gray-900 dark:text-gray-100">{title}</h3>
        {sub && <p className="text-[11px] text-gray-500 dark:text-slate-400 mt-0.5">{sub}</p>}
      </div>
      <div className="p-3">{children}</div>
    </section>
  );
}

const MARKET_COPY = {
  MY: {
    title: "🤖 Autotrade Monitoring",
    rules: "Paper trading automatik enjin v4.1: entry v4 (breakout bervolume dekat paras tertinggi), cut loss 5%, keluar bila harga tutup bawah EMA20.",
    schedule: "Dikemas kini setiap hari dagangan Bursa pukul 7 malam.",
    open: "Cut loss 5% bawah harga entry. Jual pada harga buka esok bila harga tutup bawah EMA20.",
    hold: "Pegang (atas EMA20)",
    streak: "biasa sehingga 15–18 dalam backtest",
    stop: "Cut loss",
  },
  US: {
    title: "🇺🇸 Autotrade Monitoring (US)",
    rules: "Paper trading automatik enjin v4.1-US: saham shariah US dalam uptrend (Trend Template 7/7), saham besar (≥ $10B), carta bersih dan volume reda. Stop 15%, jual selepas 60 hari dagangan.",
    schedule: "Dikemas kini selepas pasaran US tutup, pukul 7 pagi waktu Malaysia (Selasa–Sabtu).",
    open: "Stop 15% bawah harga entry. Dijual pada harga tutup hari dagangan ke-60.",
    hold: "Pegang sehingga hari ke-60",
    streak: "backtest: ~53% trade menang",
    stop: "Stop",
  },
} as const;

export function AutotradePage({ theme = "dark", market = "MY" }: { theme?: "light" | "dark"; market?: "MY" | "US" }) {
  const copy = MARKET_COPY[market];
  CCY = market === "US" ? "$" : "RM";
  const [data, setData] = useState<AutotradeData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = () => {
    setLoading(true); setError(null);
    api.autotrade(market).then(setData).catch((e) => setError(String(e?.message ?? e))).finally(() => setLoading(false));
  };
  useEffect(load, [market]);

  const groups = useMemo(() => {
    const t = data?.trades ?? [];
    return {
      open: t.filter((x) => x.status === "OPEN"),
      pending: t.filter((x) => x.status === "PENDING"),
      closed: t.filter((x) => x.status === "CLOSED").sort((a, b) => String(b.exit_date).localeCompare(String(a.exit_date))),
    };
  }, [data]);

  if (loading && !data) return <div className="p-8 text-sm text-gray-500 dark:text-slate-400">Memuatkan prestasi enjin…</div>;
  if (error) return (
    <div className="p-8 text-sm text-rose-500">
      Gagal memuatkan data autotrade: {error}{" "}
      <button onClick={load} className="underline">Cuba lagi</button>
    </div>
  );
  if (!data) return null;
  const s = data.summary; const b = data.backtest;
  const today = new Date().toISOString().slice(0, 10);
  const notStarted = today < s.start_date && data.trades.length === 0;

  return (
    <div className="w-full space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-gray-900 dark:text-gray-100">{copy.title}</h2>
          <p className="text-xs text-gray-500 dark:text-slate-400 mt-0.5">
            {copy.rules} Akaun model {CCY}{s.capital.toLocaleString()} dengan 5 slot. {copy.schedule}
          </p>
        </div>
        <div className="text-right text-[11px] text-gray-500 dark:text-slate-400">
          <div>Label terkini: <span className="font-mono text-gray-800 dark:text-gray-200">{s.last_signal_date ?? "–"}</span></div>
          <div>Hari ini: <span className="text-emerald-500 font-semibold">{s.today_entry ?? 0} ENTRY</span> · <span className="text-amber-500 font-semibold">{s.today_monitor ?? 0} MONITOR</span></div>
          <button onClick={load} className="mt-1 underline hover:text-gray-800 dark:hover:text-gray-200">Muat semula</button>
        </div>
      </div>

      {notStarted && (
        <div className="rounded-xl border border-amber-400/40 bg-amber-500/10 px-4 py-3 text-xs text-amber-700 dark:text-amber-300">
          Paper trading bermula pada <strong>{s.start_date}</strong>. Sehingga itu enjin hanya melabel saham setiap hari (lihat dropdown Setup dalam EMA Screener {market === "US" ? "US" : "Bursa"}).
          Isyarat ENTRY pertama selepas tarikh itu akan dibeli pada harga buka hari berikutnya dan muncul di sini.
        </div>
      )}

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Kpi label="Ekuiti akaun model" value={rm(s.equity)} sub={`${pct(s.total_return)} sejak mula · ${s.benchmark ?? "KLCI"} ${pct(s.klci_return)}`} valueClass={tone(s.total_return)} />
        <Kpi label="Kadar menang" value={s.win_rate == null ? "–" : `${(s.win_rate * 100).toFixed(0)}%`} sub={`Backtest: ${(b.win_rate * 100).toFixed(0)}%`} />
        <Kpi label="Purata menang / rugi" value={`${pct(s.avg_win)} / ${pct(s.avg_loss)}`} sub={`Backtest: ${pct(b.avg_win)} / ${pct(b.avg_loss)}`} />
        <Kpi label="Purata setiap trade" value={pct(s.avg_ret, 2)} sub={`Backtest: ${pct(b.avg_ret, 1)} · ${s.avg_days == null ? "–" : s.avg_days.toFixed(0)} hari dipegang`} valueClass={tone(s.avg_ret)} />
        <Kpi label="Drawdown maksimum" value={pct(s.max_drawdown)} sub="Dari puncak ekuiti akaun model" valueClass={s.max_drawdown < 0 ? "text-rose-500" : ""} />
        <Kpi label="Trade" value={`${s.closed} ditutup`} sub={`${s.open} terbuka · ${s.pending} menunggu beli`} />
        <Kpi label="Rugi berturut" value={`${s.current_losing_streak} sekarang`} sub={`Terpanjang ${s.longest_losing_streak} · ${copy.streak}`} />
        <Kpi label="Terbaik / terburuk" value={`${pct(s.best, 0)} / ${pct(s.worst, 0)}`} sub="Satu trade" />
      </div>

      <Panel title="Lengkung ekuiti" sub={`Akaun model ${CCY}10k berbanding ${s.benchmark ?? "KLCI"} pada skala yang sama. Untung dilabur semula.`}>
        <EquityChart data={data} theme={theme} />
      </Panel>

      <Panel title={`Posisi terbuka (${groups.open.length})`} sub={copy.open}>
        <TradeTable rows={groups.open} kind="open" holdLabel={copy.hold} stopLabel={copy.stop} />
      </Panel>

      {groups.pending.length > 0 && (
        <Panel title={`Menunggu beli (${groups.pending.length})`} sub="Isyarat ENTRY hari ini.">
          <TradeTable rows={groups.pending} kind="pending" holdLabel={copy.hold} stopLabel={copy.stop} />
        </Panel>
      )}

      <Panel title={`Trade ditutup (${groups.closed.length})`}>
        <TradeTable rows={groups.closed} kind="closed" holdLabel={copy.hold} stopLabel={copy.stop} />
      </Panel>

      <p className="text-[11px] text-gray-500 dark:text-slate-400">
        Paper trading: tiada wang sebenar, tanpa fee, spread dan slippage. Bandingkan dengan backtest 2023–2025 untuk menilai sama ada enjin berprestasi seperti dijangka;
        elakkan menukar peraturan sebelum ~50 trade.{market === "US" ? " Nota: dalam backtest, enjin US hanya sedikit mengatasi SPY; ukur prestasi berbanding SPY, bukan berbanding sifar." : ""} Analisis sistem, bukan nasihat pelaburan.
      </p>
    </div>
  );
}
