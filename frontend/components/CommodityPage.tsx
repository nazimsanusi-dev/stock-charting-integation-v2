"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { StockChart } from "@/components/StockChart";
import { useChartData } from "@/hooks/useChartData";
import { api, type CommodityChartData, type NewsItem, type NewsTopic } from "@/lib/api";
import { TIMEFRAMES, DEFAULT_TIMEFRAME, periodForTimeframe, type Timeframe } from "@/lib/timeframes";

const CPO_CHART_CONFIG = {
  emaPeriods: [10, 20, 50, 100, 200],
  showVolume: false,
  showRsi: true,
  showMacd: true,
  showCvd: false,
  showCmf: false,
};

const RELATED_CHART_CONFIG = {
  emaPeriods: [10, 20, 50, 200],
  showVolume: true,
  showRsi: false,
  showMacd: true,
  showCvd: false,
  showCmf: false,
};

// Pasaran yang paling mempengaruhi harga FCPO
const RELATED = [
  { ticker: "ZL=F", name: "Minyak Soya (CBOT)", why: "Pesaing utama minyak sawit; harga soya naik biasanya tarik CPO naik." },
  { ticker: "CL=F", name: "Minyak Mentah WTI", why: "Mempengaruhi permintaan biodiesel; minyak mentah mahal = sawit lebih menarik sebagai bahan api." },
  { ticker: "MYR=X", name: "USD/MYR", why: "Ringgit lemah menjadikan FCPO (dalam RM) lebih murah untuk pembeli asing dan menaikkan harga dalam RM." },
  { ticker: "5285.KL", name: "SD Guthrie", why: "Peladang terbesar Bursa; prestasi saham sering mengikut trend CPO." },
  { ticker: "2445.KL", name: "KL Kepong", why: "Peladang utama; ukur sentimen pelabur terhadap sektor perladangan." },
  { ticker: "1961.KL", name: "IOI Corp", why: "Peladang dan penapis; terdedah kepada harga CPO dan margin penapisan." },
];

const NEWS_TOPICS: { key: NewsTopic; label: string }[] = [
  { key: "palm", label: "Semua sawit" },
  { key: "mpob", label: "MPOB / Stok" },
  { key: "export", label: "Eksport" },
  { key: "indonesia", label: "Indonesia" },
  { key: "plantation", label: "Saham perladangan" },
];

// Faktor fundamental & bila data biasanya keluar
const DRIVERS = [
  { title: "Laporan bulanan MPOB", when: "Sekitar 10hb setiap bulan", detail: "Stok akhir bulan, pengeluaran dan eksport Malaysia. Stok naik melebihi jangkaan biasanya menekan harga; stok turun menyokong harga." },
  { title: "Data eksport (ITS, AmSpec)", when: "10hb, 15hb, 20hb, 25hb & akhir bulan", detail: "Anggaran eksport separa bulan oleh syarikat pemeriksa kargo. Eksport kukuh = permintaan kuat." },
  { title: "Dasar Indonesia", when: "Tidak menentu", detail: "Levi eksport, rujukan harga dan mandat biodiesel (B40/B50). Indonesia pengeluar terbesar dunia; dasar mereka menggerakkan bekalan global." },
  { title: "Musim pengeluaran", when: "Puncak Sep–Nov, rendah Jan–Mac", detail: "Pengeluaran bermusim: bekalan meningkat pada suku ketiga, menurun awal tahun selepas musim tengkujuh." },
  { title: "Cuaca (El Niño / La Niña)", when: "Kesan 6–12 bulan kemudian", detail: "Kemarau mengurangkan hasil buah tandan segar beberapa bulan kemudian; banjir mengganggu tuaian serta-merta." },
  { title: "Permintaan India & China", when: "Ikut musim perayaan & duti import", detail: "Dua pembeli terbesar. Perubahan duti import India sangat mempengaruhi permintaan jangka pendek." },
];

function pctChange(bars: CommodityChartData["ohlcv"], back: number): number | null {
  if (bars.length <= back) return null;
  const now = bars[bars.length - 1].close;
  const then = bars[bars.length - 1 - back].close;
  return then ? ((now - then) / then) * 100 : null;
}

function fmtPct(v: number | null) {
  if (v === null || isNaN(v)) return "-";
  return `${v > 0 ? "+" : ""}${v.toFixed(2)}%`;
}

function timeAgo(sec: number | null): string {
  if (!sec) return "";
  const diff = Date.now() / 1000 - sec;
  if (diff < 3600) return `${Math.max(1, Math.round(diff / 60))} minit lalu`;
  if (diff < 86400) return `${Math.round(diff / 3600)} jam lalu`;
  return `${Math.round(diff / 86400)} hari lalu`;
}

function Card({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return (
    <section className={`rounded-xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900/40 shadow-sm ${className}`}>
      {children}
    </section>
  );
}

function CpoPanel({ theme }: { theme: "light" | "dark" }) {
  const [interval, setInterval] = useState<"1d" | "1wk">("1d");
  const [data, setData] = useState<CommodityChartData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    api
      .commodityCpo(interval)
      .then((d) => alive && setData(d))
      .catch((e) => alive && setError(e instanceof Error ? e.message : String(e)))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [interval]);

  useEffect(() => load(), [load]);

  const bars = data?.ohlcv ?? [];
  const last = bars[bars.length - 1];
  const isDaily = interval === "1d";
  const stats = [
    { label: "Harga anggaran", value: last ? `RM ${last.close.toLocaleString("en-MY", { maximumFractionDigits: 0 })}` : "-", sub: "setan" },
    { label: "Harga CME", value: last?.usd ? `USD ${last.usd.toLocaleString("en-US", { maximumFractionDigits: 2 })}` : "-", sub: "setan" },
    { label: "USD/MYR", value: last?.usdmyr ? last.usdmyr.toFixed(4) : "-", sub: "kadar digunakan" },
    { label: isDaily ? "1 hari" : "1 minggu", value: fmtPct(pctChange(bars, 1)), tone: pctChange(bars, 1) },
    { label: isDaily ? "1 minggu" : "1 bulan", value: fmtPct(pctChange(bars, isDaily ? 5 : 4)), tone: pctChange(bars, isDaily ? 5 : 4) },
    { label: isDaily ? "1 bulan" : "3 bulan", value: fmtPct(pctChange(bars, isDaily ? 21 : 13)), tone: pctChange(bars, isDaily ? 21 : 13) },
  ];

  return (
    <Card className="overflow-hidden">
      <div className="p-4 border-b border-gray-200 dark:border-gray-800 flex flex-col lg:flex-row lg:items-start lg:justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-gray-900 dark:text-gray-100 flex items-center gap-2">
            Minyak Sawit Mentah (CPO)
            <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-500 border border-amber-500/30">ANGGARAN</span>
          </h2>
          <p className="text-xs text-gray-500 dark:text-gray-400 mt-1 max-w-2xl leading-relaxed">
            Harga penyelesaian CME USD Malaysian CPO (CPO=F, berasaskan FCPO Bursa) ditukar ke RM dengan kadar USD/MYR harian.
            Ini bukan sebut harga FCPO1! secara langsung: tiada intraday, dan boleh berbeza sedikit dari harga kontrak bulan ketiga Bursa.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <div className="inline-flex rounded-lg bg-gray-100 dark:bg-gray-800 p-0.5 border border-gray-200 dark:border-gray-700">
            {(["1d", "1wk"] as const).map((tf) => (
              <button
                key={tf}
                type="button"
                onClick={() => setInterval(tf)}
                aria-pressed={interval === tf}
                className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors ${
                  interval === tf ? "bg-[#26A69A] text-white" : "text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white"
                }`}
              >
                {tf === "1d" ? "1D" : "1W"}
              </button>
            ))}
          </div>
          <a
            href="https://www.tradingview.com/chart/?symbol=MYX%3AFCPO1%21"
            target="_blank"
            rel="noopener noreferrer"
            className="text-xs px-3 py-1.5 rounded-lg border border-gray-300 dark:border-gray-700 text-gray-700 dark:text-gray-200 hover:border-[#26A69A] hover:text-[#26A69A] transition whitespace-nowrap"
          >
            FCPO1! di TradingView ↗
          </a>
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-px bg-gray-200 dark:bg-gray-800 border-b border-gray-200 dark:border-gray-800">
        {stats.map((s) => (
          <div key={s.label} className="bg-white dark:bg-gray-900 px-4 py-3">
            <div className="text-[11px] text-gray-500 dark:text-gray-400">{s.label}</div>
            <div
              className={`text-base font-bold font-mono tabular-nums mt-0.5 ${
                s.tone === undefined
                  ? "text-gray-900 dark:text-gray-100"
                  : s.tone === null || s.tone === 0
                  ? "text-gray-400"
                  : s.tone > 0
                  ? "text-emerald-500"
                  : "text-rose-500"
              }`}
            >
              {loading && !data ? "…" : s.value}
            </div>
            {s.sub && <div className="text-[10px] text-gray-400">{s.sub}</div>}
          </div>
        ))}
      </div>

      <div className="h-[560px] p-2 bg-white dark:bg-[#121722]">
        {loading && !data ? (
          <div className="h-full flex items-center justify-center text-xs text-gray-400 gap-2">
            <span className="w-3 h-3 border-2 border-teal-500 border-t-transparent rounded-full animate-spin" /> Memuatkan harga CPO...
          </div>
        ) : error ? (
          <div className="h-full flex flex-col items-center justify-center gap-2 text-center">
            <p className="text-xs text-rose-500">{error}</p>
            <button type="button" onClick={load} className="px-3 py-1.5 bg-rose-600 hover:bg-rose-700 text-white rounded text-xs">
              Cuba semula
            </button>
          </div>
        ) : data ? (
          <StockChart data={data} ticker={`CPO-${interval}`} config={CPO_CHART_CONFIG} theme={theme} />
        ) : null}
      </div>
    </Card>
  );
}

function RelatedPanel({ theme }: { theme: "light" | "dark" }) {
  const [selected, setSelected] = useState(RELATED[0]);
  const [tf, setTf] = useState<Timeframe>(DEFAULT_TIMEFRAME);
  const chart = useChartData(selected.ticker, periodForTimeframe(tf), tf, RELATED_CHART_CONFIG.emaPeriods);

  return (
    <Card className="overflow-hidden">
      <div className="p-4 border-b border-gray-200 dark:border-gray-800 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <h2 className="text-base font-bold text-gray-900 dark:text-gray-100">Pasaran berkaitan</h2>
          <select
            value={tf}
            onChange={(e) => setTf(e.target.value as Timeframe)}
            aria-label="Timeframe"
            className="text-xs font-semibold rounded-lg px-2 py-1.5 border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-800 dark:text-gray-100 focus:outline-none focus:ring-1 focus:ring-[#26A69A] self-start"
          >
            {TIMEFRAMES.map((t) => (
              <option key={t.val} value={t.val}>
                {t.label} · {t.name}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {RELATED.map((r) => (
            <button
              key={r.ticker}
              type="button"
              onClick={() => setSelected(r)}
              aria-pressed={selected.ticker === r.ticker}
              className={`text-xs px-2.5 py-1 rounded-full border transition ${
                selected.ticker === r.ticker
                  ? "bg-[#26A69A] text-white border-[#26A69A]"
                  : "border-gray-300 dark:border-gray-700 text-gray-600 dark:text-gray-300 hover:border-[#26A69A]"
              }`}
            >
              {r.name}
            </button>
          ))}
        </div>
        <p className="text-xs text-gray-500 dark:text-gray-400">
          <span className="font-mono font-bold text-amber-500 mr-1.5">{selected.ticker}</span>
          {selected.why}
        </p>
      </div>
      <div className="h-[480px] p-2 bg-white dark:bg-[#121722]">
        {chart.loading ? (
          <div className="h-full flex items-center justify-center text-xs text-gray-400 gap-2">
            <span className="w-3 h-3 border-2 border-teal-500 border-t-transparent rounded-full animate-spin" /> Memuatkan carta...
          </div>
        ) : chart.error ? (
          <div className="h-full flex flex-col items-center justify-center gap-2 text-center">
            <p className="text-xs text-rose-500">{chart.error}</p>
            <button type="button" onClick={chart.refetch} className="px-3 py-1.5 bg-rose-600 hover:bg-rose-700 text-white rounded text-xs">
              Cuba semula
            </button>
          </div>
        ) : chart.data ? (
          <StockChart data={chart.data} ticker={`${selected.ticker}-${tf}`} config={RELATED_CHART_CONFIG} theme={theme} />
        ) : null}
      </div>
    </Card>
  );
}

function NewsPanel() {
  const [topic, setTopic] = useState<NewsTopic>("palm");
  const [items, setItems] = useState<NewsItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    api
      .commodityNews(topic)
      .then((r) => alive && setItems(r.items))
      .catch((e) => alive && setError(e instanceof Error ? e.message : String(e)))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [topic]);

  return (
    <Card className="flex flex-col min-h-0">
      <div className="p-4 border-b border-gray-200 dark:border-gray-800 space-y-3">
        <h2 className="text-base font-bold text-gray-900 dark:text-gray-100">Berita (30 hari)</h2>
        <div className="flex flex-wrap gap-1.5" role="tablist">
          {NEWS_TOPICS.map((t) => (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={topic === t.key}
              onClick={() => setTopic(t.key)}
              className={`text-xs px-2.5 py-1 rounded-full border transition ${
                topic === t.key
                  ? "bg-[#26A69A] text-white border-[#26A69A]"
                  : "border-gray-300 dark:border-gray-700 text-gray-600 dark:text-gray-300 hover:border-[#26A69A]"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>
      <ul className="divide-y divide-gray-200 dark:divide-gray-800 overflow-y-auto max-h-[640px]">
        {loading ? (
          <li className="p-6 text-center text-xs text-gray-400">Memuatkan berita...</li>
        ) : error ? (
          <li className="p-6 text-center text-xs text-rose-500">{error}</li>
        ) : items.length === 0 ? (
          <li className="p-6 text-center text-xs text-gray-400">Tiada berita untuk topik ini.</li>
        ) : (
          items.map((n) => (
            <li key={n.link}>
              <a
                href={n.link.startsWith("http") ? n.link : "#"}
                target="_blank"
                rel="noopener noreferrer"
                className="block px-4 py-3 hover:bg-gray-50 dark:hover:bg-gray-800/50 transition"
              >
                <div className="text-sm text-gray-800 dark:text-gray-100 leading-snug">{n.title}</div>
                <div className="text-[11px] text-gray-500 dark:text-gray-400 mt-1">
                  {n.source}
                  {n.published ? ` · ${timeAgo(n.published)}` : ""}
                </div>
              </a>
            </li>
          ))
        )}
      </ul>
    </Card>
  );
}

function DriversPanel() {
  return (
    <Card>
      <div className="p-4 border-b border-gray-200 dark:border-gray-800">
        <h2 className="text-base font-bold text-gray-900 dark:text-gray-100">Faktor fundamental FCPO</h2>
        <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">Apa yang menggerakkan harga, dan bila data biasanya keluar.</p>
      </div>
      <ul className="divide-y divide-gray-200 dark:divide-gray-800">
        {DRIVERS.map((d) => (
          <li key={d.title} className="px-4 py-3">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3">
              <span className="text-sm font-semibold text-gray-800 dark:text-gray-100">{d.title}</span>
              <span className="text-[11px] text-amber-500 font-medium">{d.when}</span>
            </div>
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-1 leading-relaxed">{d.detail}</p>
          </li>
        ))}
      </ul>
      <div className="px-4 py-3 border-t border-gray-200 dark:border-gray-800 flex flex-wrap gap-x-4 gap-y-1 text-xs">
        <a href="https://bepi.mpob.gov.my/" target="_blank" rel="noopener noreferrer" className="text-[#26A69A] hover:underline">
          Statistik MPOB ↗
        </a>
        <a
          href="https://www.bursamalaysia.com/trade/our_products_services/derivatives/commodity_derivatives/crude_palm_oil_futures"
          target="_blank"
          rel="noopener noreferrer"
          className="text-[#26A69A] hover:underline"
        >
          Spesifikasi kontrak FCPO ↗
        </a>
      </div>
    </Card>
  );
}

export function CommodityPage({ theme = "dark" }: { theme?: "light" | "dark" }) {
  const today = useMemo(() => new Date(), []);
  return (
    <div className="space-y-6 w-full">
      <header className="border-b border-gray-200 dark:border-gray-800 pb-4">
        <h1 className="text-xl sm:text-2xl font-bold text-gray-900 dark:text-gray-100 flex items-center gap-2">
          <span aria-hidden>🌴</span> Komoditi: Minyak Sawit
        </h1>
        <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
          Harga CPO, pasaran yang mempengaruhinya, faktor fundamental dan berita terkini ·{" "}
          {today.toLocaleDateString("ms-MY", { day: "numeric", month: "long", year: "numeric" })}
        </p>
      </header>

      <CpoPanel theme={theme} />

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <div className="xl:col-span-7 space-y-6">
          <RelatedPanel theme={theme} />
          <DriversPanel />
        </div>
        <div className="xl:col-span-5">
          <NewsPanel />
        </div>
      </div>
    </div>
  );
}
