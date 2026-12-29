"use client";

import { useState, useEffect, useMemo, useRef } from "react";
import { api, MarketType } from "@/lib/api";
import { useChartData } from "@/hooks/useChartData";
import type { SubsectorRank, SubsectorStockItem, ChartData } from "@/lib/types";
import dynamic from "next/dynamic";
import { TIMEFRAMES, DEFAULT_TIMEFRAME, periodForTimeframe, timeframeLabel, type Timeframe } from "@/lib/timeframes";

const StockChart = dynamic(
  () => import("@/components/StockChart").then((mod) => mod.StockChart),
  {
    ssr: false,
    loading: () => (
      <div className="h-full min-h-[300px] flex items-center justify-center text-xs text-gray-400">
        <span className="w-3 h-3 border-2 border-teal-500 border-t-transparent rounded-full animate-spin" /> Memuatkan carta...
      </div>
    ),
  }
);

type SetupFilter = "ENTRY_MONITOR" | "ENTRY" | "MONITOR" | "IGNORE" | "ALL";

function matchesSetupFilter(s: SubsectorStockItem, f: SetupFilter): boolean {
  const d = s.Setup_Decision;
  if (f === "ALL") return true;
  if (f === "ENTRY_MONITOR") return d === "ENTRY" || d === "MONITOR";
  if (f === "IGNORE") return d !== "ENTRY" && d !== "MONITOR";
  return d === f;
}

const SETUP_STYLE: Record<string, string> = {
  ENTRY: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/40",
  MONITOR: "bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/40",
  IGNORE: "bg-gray-500/10 text-gray-500 dark:text-gray-400 border-gray-500/30",
};

function SetupBadge({ decision, compact = false }: { decision?: string | null; compact?: boolean }) {
  if (!decision) return null;
  const label = compact ? (decision === "ENTRY" ? "E" : decision === "MONITOR" ? "M" : "–") : decision;
  return (
    <span
      title={`Label enjin: ${decision}`}
      className={`inline-flex items-center justify-center mr-1.5 px-1 rounded border text-[9px] font-bold align-middle ${compact ? "min-w-[16px]" : "py-0.5"} ${SETUP_STYLE[decision] ?? SETUP_STYLE.IGNORE}`}
    >
      {label}
    </span>
  );
}

function ScoreCell({ score }: { score?: number | string | null }) {
  const n = score === null || score === undefined || score === "" ? NaN : Number(score);
  if (isNaN(n)) return <span className="text-gray-400">–</span>;
  const cls = n >= 80 ? "text-emerald-500" : n >= 60 ? "text-amber-500" : "text-gray-500 dark:text-gray-400";
  return <span className={cls}>{Math.round(n)}</span>;
}

interface FocusRequest { name: string; nonce: number }

interface Props {
  subsectors: SubsectorRank[];
  theme?: "dark" | "light";
  market?: MarketType;
  // Permintaan dari Ranking / Rotation: tapis senarai ke subsektor ini (nonce baru = permintaan baru)
  focusSubsector?: FocusRequest | null;
}

// Konfigurasi carta paparan penuh (Split View)
const DEFAULT_CHART_CONFIG = {
  emaPeriods: [5, 10, 20, 50, 100, 200],
  showVolume: true,
  showRsi: false,
  showMacd: true,
  showCvd: false,
  showCmf: true,
};

// Konfigurasi ringkas & kemas khas untuk paparan Grid / Combine
const GRID_CHART_CONFIG = {
  emaPeriods: [5, 10, 20, 50, 100, 200],
  showVolume: true,
  showRsi: false,
  showMacd: true,
  showCvd: false,
  showCmf: false,
};

function renderRecommendationBadge(rec: string | null | undefined) {
  if (!rec || rec === "-" || rec === "None") {
    return <span className="text-gray-400 text-[10px]">-</span>;
  }
  const clean = rec.trim();
  const lower = clean.toLowerCase();

  let colorClass = "bg-gray-500/10 text-gray-400 border-gray-500/30";
  if (lower.includes("buy")) {
    colorClass = "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30 font-bold";
  } else if (lower.includes("hold") || lower.includes("neutral")) {
    colorClass = "bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30 font-medium";
  } else if (lower.includes("sell") || lower.includes("underperform")) {
    colorClass = "bg-rose-500/15 text-rose-600 dark:text-rose-400 border-rose-500/30 font-bold";
  }

  return (
    <span className={`px-1.5 py-0.5 rounded text-[10px] border ${colorClass}`}>
      {clean}
    </span>
  );
}

function renderCapClassBadge(capClass: string | null | undefined) {
  if (!capClass || capClass === "-" || capClass === "None") {
    return <span className="text-gray-400 text-[10px]">-</span>;
  }
  const formatted = capClass.replace(/_/g, " ").trim();
  const lower = formatted.toLowerCase();

  let colorClass = "bg-slate-500/10 text-slate-500 dark:text-slate-400 border-slate-500/20";
  if (lower.includes("mega") || lower.includes("large")) {
    colorClass = "bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 border-indigo-500/30 font-semibold";
  } else if (lower.includes("mid")) {
    colorClass = "bg-cyan-500/15 text-cyan-600 dark:text-cyan-400 border-cyan-500/30";
  } else if (lower.includes("small") || lower.includes("micro") || lower.includes("nano")) {
    colorClass = "bg-purple-500/15 text-purple-600 dark:text-purple-400 border-purple-500/30";
  }

  return (
    <span className={`px-1.5 py-0.5 rounded text-[9px] border whitespace-nowrap ${colorClass}`}>
      {formatted}
    </span>
  );
}

function SortIcon({
  field,
  currentField,
  direction,
}: {
  field: string;
  currentField: string;
  direction: "asc" | "desc";
}) {
  if (field !== currentField) {
    return <span className="text-gray-400/40 ml-1">↕</span>;
  }
  return (
    <span className="text-amber-500 ml-1 font-bold">
      {direction === "asc" ? "▲" : "▼"}
    </span>
  );
}

// ─────────────────────────────────────────────────────────────
// Sub-Komponen Kad Carta Individu (Grid View)
// ─────────────────────────────────────────────────────────────
/** Mount children only when the box nears the viewport (and keep them mounted afterwards),
 *  so Full Mode does not fetch and draw every chart at once. */
function LazyMount({ children, className, label }: { children: React.ReactNode; className: string; label: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || visible) return;
    if (typeof IntersectionObserver === "undefined") { setVisible(true); return; }
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) { setVisible(true); io.disconnect(); }
    }, { rootMargin: "400px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, [visible]);
  if (visible) return <>{children}</>;
  return (
    <div ref={ref} className={`${className} rounded-xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900/30 flex items-center justify-center`}>
      <span className="text-[11px] text-gray-400 font-mono">{label}</span>
    </div>
  );
}

function SingleStockGridCard({
  item,
  market,
  theme,
  currencySymbol,
  onAddToMonitoring,
  monitorStatus,
  interval,
  isCombineTf,
}: {
  item: SubsectorStockItem;
  market: MarketType;
  theme: "dark" | "light";
  currencySymbol: string;
  onAddToMonitoring: (item: any) => void;
  monitorStatus: string;
  interval: Timeframe;
  isCombineTf: boolean;
}) {
  const [chartData, setChartData] = useState<ChartData | null>(null);
  const [weeklyChartData, setWeeklyChartData] = useState<ChartData | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const isDark = theme === "dark";

  const formattedTicker = item.Code
    ? market === "US"
      ? item.Code.replace(".KL", "").trim().toUpperCase()
      : item.Code.includes(".KL")
      ? item.Code
      : `${item.Code}.KL`
    : "";

  useEffect(() => {
    let isMounted = true;
    if (!formattedTicker) return;

    setLoading(true);
    setError(null);

    const chartPeriod = periodForTimeframe(interval);

    if (isCombineTf) {
      // Ambil kedua-dua data Daily dan Weekly serentak
      Promise.all([
        api.getChartData(formattedTicker, "2y", "1d", GRID_CHART_CONFIG.emaPeriods),
        api.getChartData(formattedTicker, "2y", "1wk", GRID_CHART_CONFIG.emaPeriods),
      ])
        .then(([dailyRes, weeklyRes]) => {
          if (isMounted) {
            setChartData(dailyRes);
            setWeeklyChartData(weeklyRes);
          }
        })
        .catch((err) => {
          if (isMounted) {
            console.error(`Gagal memuatkan carta combine ${formattedTicker}:`, err);
            setError("Data tidak tersedia");
          }
        })
        .finally(() => {
          if (isMounted) setLoading(false);
        });
    } else {
      // Ambil satu timeframe mengikut interval aktif
      api
        .getChartData(formattedTicker, chartPeriod, interval, GRID_CHART_CONFIG.emaPeriods)
        .then((res) => {
          if (isMounted) {
            setChartData(res);
            setWeeklyChartData(null);
          }
        })
        .catch((err) => {
          if (isMounted) {
            console.error(`Gagal memuatkan carta ${formattedTicker}:`, err);
            setError("Data tidak tersedia");
          }
        })
        .finally(() => {
          if (isMounted) setLoading(false);
        });
    }

    return () => {
      isMounted = false;
    };
  }, [formattedTicker, market, interval, isCombineTf]);

  return (
    <div
      className={`flex flex-col ${
        isCombineTf ? "h-[620px]" : "h-[480px] sm:h-[520px]"
      } rounded-xl overflow-hidden shadow-sm border transition-all ${
        isDark ? "bg-[#121722] border-gray-800" : "bg-white border-gray-200"
      }`}
    >
      {/* 1. Header Kad Saham */}
      <div
        className={`shrink-0 flex items-center justify-between px-3 py-2 border-b ${
          isDark
            ? "bg-[#18202f] border-gray-800 text-gray-100"
            : "bg-gray-100 border-gray-200 text-gray-800"
        }`}
      >
        <div className="flex items-center gap-1.5 truncate max-w-[65%]">
          <span className="font-mono font-bold text-xs text-amber-500">
            {item.Code}
          </span>
          <span
            className={`text-xs font-semibold truncate ${
              isDark ? "text-gray-200" : "text-gray-800"
            }`}
            title={item.Name}
          >
            {item.Name}
          </span>
          {item.Shariah === "Yes" && (
            <span className="px-1 py-0.2 text-[9px] font-bold rounded bg-emerald-500/10 text-emerald-600 border border-emerald-500/30">
              [S]
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <span
            className={`font-mono font-bold text-xs ${
              isDark ? "text-gray-100" : "text-gray-900"
            }`}
          >
            {currencySymbol}
            {item.Price !== null && item.Price !== undefined && !isNaN(Number(item.Price))
              ? Number(item.Price).toFixed(2)
              : "-"}
          </span>
          <button
            type="button"
            disabled={monitorStatus === "loading"}
            onClick={() => onAddToMonitoring(item)}
            className={`w-5 h-5 rounded flex items-center justify-center text-[10px] font-bold transition-all ${
              monitorStatus === "success"
                ? "bg-emerald-500 text-white"
                : monitorStatus === "loading"
                ? "bg-gray-200 dark:bg-slate-700 text-gray-400"
                : "bg-[#26A69A]/15 text-[#26A69A] hover:bg-[#26A69A] hover:text-white"
            }`}
            title="Tambah ke Stock Monitoring"
          >
            {monitorStatus === "loading" ? (
              <span className="w-2.5 h-2.5 border-2 border-teal-500 border-t-transparent rounded-full animate-spin" />
            ) : monitorStatus === "success" ? (
              "✓"
            ) : (
              "+"
            )}
          </button>
        </div>
      </div>

      {/* 2. Badan Carta */}
      <div className="flex-1 min-h-0 w-full p-1 relative overflow-hidden">
        {loading ? (
          <div className="h-full flex items-center justify-center text-xs text-gray-400">
                <span className="flex items-center gap-1.5">
                      <span className="h-2 w-2 rounded-full bg-blue-500 animate-ping"></span>{" "} Memuatkan {item.Code}...
                </span>
          </div>
        ) : error ? (
          <div className="h-full flex items-center justify-center text-xs text-rose-500">
            {error}
          </div>
        ) : isCombineTf ? (
          /* Paparan Berkembar (1D + 1W) di dalam Grid Card */
          <div className="flex flex-col gap-1.5 h-full">
            <div className="flex-1 min-h-0 flex flex-col rounded-lg border border-gray-200 dark:border-gray-800 bg-[#121722] overflow-hidden">
              <div className="px-2 py-0.5 bg-gray-100 dark:bg-[#18202f] border-b border-gray-200 dark:border-gray-800 text-[10px] font-bold text-teal-600 dark:text-teal-400">
                Daily (1D)
              </div>
              <div className="flex-1 min-h-0">
                {chartData ? (
                  <StockChart data={chartData} ticker={formattedTicker} config={GRID_CHART_CONFIG} theme={theme} />
                ) : (
                  <div className="h-full flex items-center justify-center text-xs text-gray-400">Tiada data carta</div>
                )}
              </div>
            </div>

            <div className="flex-1 min-h-0 flex flex-col rounded-lg border border-gray-200 dark:border-gray-800 bg-[#121722] overflow-hidden">
              <div className="px-2 py-0.5 bg-gray-100 dark:bg-[#18202f] border-b border-gray-200 dark:border-gray-800 text-[10px] font-bold text-amber-500">
                Weekly (1W)
              </div>
              <div className="flex-1 min-h-0">
                {weeklyChartData ? (
                  <StockChart data={weeklyChartData} ticker={formattedTicker} config={GRID_CHART_CONFIG} theme={theme} />
                ) : (
                  <div className="h-full flex items-center justify-center text-xs text-gray-400">Tiada data carta</div>
                )}
              </div>
            </div>
          </div>
        ) : chartData ? (
          <StockChart
            data={chartData}
            ticker={formattedTicker}
            config={GRID_CHART_CONFIG}
            theme={theme}
          />
        ) : (
          <div className="h-full flex items-center justify-center text-xs text-gray-400">
            Tiada data carta
          </div>
        )}
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────
// Komponen Utama SubsectorStocksTable
// ─────────────────────────────────────────────────────────────
export function SubsectorStocksTable({
  subsectors,
  theme = "dark",
  market = "MY",
  focusSubsector = null,
}: Props) {
  const [selectedSubsector, setSelectedSubsector] = useState<string>("");
  // Subsektor yang diminta semasa komponen mula dibuka (efek reset #2 akan menggunakannya)
  const mountFocusRef = useRef<string>(focusSubsector?.name ?? "");
  const lastFocusNonceRef = useRef<number | null>(focusSubsector?.nonce ?? null);
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [minPrice, setMinPrice] = useState<string>(market === "US" ? "1.0" : "0.3");
  const [isEmaBullish, setIsEmaBullish] = useState<boolean>(false);
  // Penapis label enjin v4.1 untuk senarai EMA Screener
  const [setupFilter, setSetupFilter] = useState<SetupFilter>("ENTRY_MONITOR");
  
  // Timeframe & Combine State (Default: 2y & 1d)
  const [interval, setInterval] = useState<Timeframe>(DEFAULT_TIMEFRAME);
  const [isCombineTf, setIsCombineTf] = useState<boolean>(false);
  // Senarai dikecilkan: jadual jadi paparan kompak (Nama, Harga, %) dan carta jadi lebih lebar
  const [listCollapsed, setListCollapsed] = useState<boolean>(false);

  const [stocks, setStocks] = useState<SubsectorStockItem[]>([]);
  // Pasaran yang memuatkan `stocks`. Sejurus selepas tukar pasaran, senarai lama
  // masih dalam state: jangan gabungkan kod MY dengan pasaran US (atau sebaliknya)
  const [stocksMarket, setStocksMarket] = useState<MarketType | null>(null);
  const isStocksForMarket = stocksMarket === market;
  const [selectedStock, setSelectedStock] = useState<SubsectorStockItem | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  // Mod Paparan
  const [viewMode, setViewMode] = useState<"split" | "grid">("split");

  // Pagination
  const [currentPage, setCurrentPage] = useState<number>(1);
  const pageSize = 16;
  const [gridPage, setGridPage] = useState<number>(1);
  const gridPageSize = 3; // 3 lajur x 1 baris setiap halaman
  // Full Mode: semua carta (ikut penapis) dalam satu halaman, dimuatkan bila ditatal
  const [gridFull, setGridFull] = useState<boolean>(false);

  // 1. Fungsi Utama Ambil Data
  // Hanya respons permintaan terakhir dipakai (elak data pasaran/penapis lama)
  const stocksRequestRef = useRef(0);
  const loadStocks = async (
    subName: string,
    search: string,
    minP: string,
    emaBullish: boolean = isEmaBullish,
    targetMarket: MarketType = market
  ) => {
    const requestId = ++stocksRequestRef.current;
    setLoading(true);
    setError(null);
    try {
      const data = await api.subsectorStocks(
        subName,
        search,
        minP,
        targetMarket,
        emaBullish
      );
      if (requestId !== stocksRequestRef.current) return;
      setStocks(data);
      setStocksMarket(targetMarket);
      setCurrentPage(1);
      setGridPage(1);
      if (data && data.length > 0) {
        const useSetup = emaBullish;
        setSelectedStock(useSetup ? data.find((d) => matchesSetupFilter(d, setupFilter)) ?? data[0] : data[0]);
      } else {
        setSelectedStock(null);
      }
    } catch (err: any) {
      if (requestId !== stocksRequestRef.current) return;
      setError("Gagal memuatkan senarai saham.");
      setSelectedStock(null);
    } finally {
      if (requestId === stocksRequestRef.current) setLoading(false);
    }
  };

  // 2. Bila Tukar Market (dan semasa mula): reset penapis dan muat dengan
  //    nilai baharu terus, bukan nilai penapis pasaran sebelumnya
  useEffect(() => {
    const defaultMinPrice = market === "US" ? "1.0" : "0.3";
    const initialSub = mountFocusRef.current;
    mountFocusRef.current = "";
    setSelectedSubsector(initialSub);
    setSearchQuery("");
    setMinPrice(defaultMinPrice);
    setIsEmaBullish(false);
    // Buang senarai & saham terpilih pasaran lama supaya carta tidak meminta
    // kod MY sebagai ticker US (atau sebaliknya) sementara menunggu data baharu
    setStocks([]);
    setSelectedStock(null);
    loadStocks(initialSub, "", defaultMinPrice, false, market);
  }, [market]);

  // 2b. Permintaan fokus baru dari Ranking / Rotation semasa komponen dah terbuka
  useEffect(() => {
    if (!focusSubsector || focusSubsector.nonce === lastFocusNonceRef.current) return;
    lastFocusNonceRef.current = focusSubsector.nonce;
    setSelectedSubsector(focusSubsector.name);
  }, [focusSubsector?.nonce]); // eslint-disable-line react-hooks/exhaustive-deps

  // 3. Auto Trigger bila Subsector / Filter EMA berubah (bukan semasa mula:
  //    efek #2 dah muatkan)
  const filtersMountedRef = useRef(false);
  useEffect(() => {
    if (!filtersMountedRef.current) {
      filtersMountedRef.current = true;
      return;
    }
    loadStocks(selectedSubsector, searchQuery, minPrice, isEmaBullish);
  }, [selectedSubsector, isEmaBullish]);

  // 4. Form Submit
  const handleFilterSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    loadStocks(selectedSubsector, searchQuery, minPrice, isEmaBullish);
  };

  const activeTicker = isStocksForMarket && selectedStock?.Code
    ? market === "US"
      ? selectedStock.Code.replace(".KL", "").trim().toUpperCase()
      : selectedStock.Code.includes(".KL")
      ? selectedStock.Code
      : `${selectedStock.Code}.KL`
    : null;

  // Kira Tempoh Bersesuaian Berdasarkan Interval
  const chartPeriod = periodForTimeframe(interval);

  // Carta Utama (Default 2y, mengikut timeframe aktif)
  const chart = useChartData(
    activeTicker,
    isCombineTf ? "2y" : chartPeriod,
    isCombineTf ? "1d" : interval,
    DEFAULT_CHART_CONFIG.emaPeriods
  );

  // Carta Mingguan (Khas untuk Paparan Combine 1D + 1W)
  const weeklyChart = useChartData(
    isCombineTf ? activeTicker : null,
    "2y",
    "1wk",
    DEFAULT_CHART_CONFIG.emaPeriods
  );

  // 1. State Sorting
  const [sortField, setSortField] = useState<string>("Change_Percent");
  const [sortDirection, setSortDirection] = useState<"asc" | "desc">("desc");

  const handleSort = (field: string) => {
    if (sortField === field) {
      setSortDirection((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSortField(field);
      setSortDirection("desc");
    }
  };

  // 2. Susun Data secara Dinamik
  const sortedStocks = useMemo(() => {
    if (!isStocksForMarket || !stocks || stocks.length === 0) return [];
    const useSetup = isEmaBullish;
    const visible = useSetup ? stocks.filter((s) => matchesSetupFilter(s, setupFilter)) : stocks;
    return [...visible].sort((a: any, b: any) => {
      let aVal = a[sortField];
      let bVal = b[sortField];

      if (typeof aVal === "string") {
        const cleanA = aVal.replace(/[%,+$,RM]/g, "").trim();
        const cleanB = String(bVal || "").replace(/[%,+$,RM]/g, "").trim();
        if (!isNaN(Number(cleanA)) && !isNaN(Number(cleanB)) && cleanA !== "" && cleanB !== "") {
          aVal = Number(cleanA);
          bVal = Number(cleanB);
        }
      }

      if (aVal === null || aVal === undefined || aVal === "-") return 1;
      if (bVal === null || bVal === undefined || bVal === "-") return -1;

      if (aVal < bVal) return sortDirection === "asc" ? -1 : 1;
      if (aVal > bVal) return sortDirection === "asc" ? 1 : -1;
      return 0;
    });
  }, [stocks, sortField, sortDirection, isStocksForMarket, isEmaBullish, market, setupFilter]);

  const setupCounts = useMemo(() => {
    const c = { ENTRY: 0, MONITOR: 0, IGNORE: 0, NONE: 0 };
    if (!isEmaBullish || !isStocksForMarket) return c;
    for (const s of stocks) {
      const d = s.Setup_Decision;
      if (d === "ENTRY" || d === "MONITOR" || d === "IGNORE") c[d] += 1;
      else c.NONE += 1;
    }
    return c;
  }, [stocks, isEmaBullish, market, isStocksForMarket]);
  const setupFilterLabel = { ENTRY_MONITOR: "ENTRY atau MONITOR", ENTRY: "ENTRY", MONITOR: "MONITOR", IGNORE: "IGNORE", ALL: "" }[setupFilter];
  const setupDate = useMemo(() => stocks.find((s) => s.Setup_Date)?.Setup_Date ?? null, [stocks]);

  // 3. Pagination Jadual
  const totalPages = Math.ceil(sortedStocks.length / pageSize) || 1;
  const startIndex = (currentPage - 1) * pageSize;
  const paginatedStocks = sortedStocks.slice(startIndex, startIndex + pageSize);

  // 4. Pagination Grid Carta
  const totalGridPages = Math.ceil(sortedStocks.length / gridPageSize) || 1;
  const paginatedGridStocks = useMemo(() => {
    const start = (gridPage - 1) * gridPageSize;
    return sortedStocks.slice(start, start + gridPageSize);
  }, [sortedStocks, gridPage]);

  const [monitorStatus, setMonitorStatus] = useState<Record<string, "idle" | "loading" | "success">>({});
  // Maklum balas yang kelihatan untuk tambah ke pemantauan (dulu ralat senyap)
  const [toast, setToast] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showToast = (kind: "ok" | "err", text: string) => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast({ kind, text });
    toastTimer.current = setTimeout(() => setToast(null), kind === "ok" ? 2500 : 4500);
  };
  useEffect(() => () => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
  }, []);

  const handleAddToMonitoring = async (item: any) => {
    const code = item.Code;
    if (monitorStatus[code] === "loading") return;

    setMonitorStatus((prev) => ({ ...prev, [code]: "loading" }));

    try {
      // Guna klien API berpusat supaya ikut NEXT_PUBLIC_API_URL (dev → backend dev)
      await api.addToMonitoring({
        code: item.Code,
        name: item.Name,
        price: item.Price,
        sector: item.Scraped_Sector || "-",
        subsector: item.Scraped_Subsector || "-",
        source_table: market === "US" ? "US Subsector Analysis" : "Subsector Analysis",
        market: market,
      });

      setMonitorStatus((prev) => ({ ...prev, [code]: "success" }));
      showToast(
        "ok",
        market === "US"
          ? `${item.Name || code} added to Stock Monitoring`
          : `${item.Name || code} ditambah ke Stock Monitoring`
      );

      setTimeout(() => {
        setMonitorStatus((prev) => ({ ...prev, [code]: "idle" }));
      }, 1500);
    } catch (err) {
      console.error("Gagal menambah ke database:", err);
      setMonitorStatus((prev) => ({ ...prev, [code]: "idle" }));
      const reason = err instanceof Error && err.message ? ` (${err.message})` : "";
      showToast(
        "err",
        market === "US"
          ? `Could not add ${item.Name || code}${reason}`
          : `Gagal menambah ${item.Name || code}${reason}`
      );
    }
  };

  const currencySymbol = market === "US" ? "$" : "RM";

  return (
    <div className="space-y-4">
      {/* ─────────────────────────────────────────────────────────────
          1. Header Bar & Bar Penapisan
      ───────────────────────────────────────────────────────────── */}
      <form
        onSubmit={handleFilterSubmit}
        className="flex flex-col xl:flex-row xl:items-center justify-between gap-3 bg-gray-100/60 dark:bg-gray-800/40 p-3 rounded-xl border border-gray-200 dark:border-gray-800"
      >
        <div className="flex flex-wrap items-center gap-2.5">
          {/* Dropdown Subsektor / Industri */}
          <div className="flex items-center gap-1.5 w-full sm:w-auto">
            <label className="text-xs font-semibold text-gray-700 dark:text-gray-300 shrink-0">
              {market === "US" ? "Industry:" : "Subsektor:"}
            </label>
            <select
              value={selectedSubsector}
              onChange={(e) => setSelectedSubsector(e.target.value)}
              disabled={loading}
              className="text-xs py-1.5 px-2.5 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-800 dark:text-gray-100 font-medium cursor-pointer flex-1 sm:flex-initial w-full sm:w-auto max-w-[200px] sm:max-w-[240px] md:max-w-xs truncate focus:outline-none focus:ring-1 focus:ring-[#26A69A]"
            >
              <option value="">#0 All Stock (Semua Saham)</option>
              {subsectors.map((s) => (
                <option key={s.subsector_id} value={s.subsector_name}>
                  #{s.rank} {s.subsector_name} ({s.num_stocks} saham)
                </option>
              ))}
            </select>
          </div>

          {/* Filter Min Price */}
          <div className="flex items-center gap-1.5">
            <label className="text-xs font-semibold text-gray-700 dark:text-gray-300 whitespace-nowrap">
              Min Price ({currencySymbol}):
            </label>
            <input
              type="number"
              step="0.01"
              min="0"
              placeholder={market === "US" ? "1.00" : "0.30"}
              value={minPrice}
              onChange={(e) => setMinPrice(e.target.value)}
              className="text-xs py-1.5 px-2.5 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-800 dark:text-gray-100 w-20 font-mono focus:outline-none focus:ring-1 focus:ring-[#26A69A]"
            />
          </div>

          {/* Search Bar */}
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              placeholder={market === "US" ? "Find Symbol / Company Name..." : "Cari Kod / Nama..."}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="text-xs py-1.5 px-2.5 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-800 dark:text-gray-100 placeholder-gray-400 focus:outline-none focus:ring-1 focus:ring-[#26A69A] w-36 sm:w-44"
            />
          </div>

          {/* Butang Tapis & Cari */}
          <button
            type="submit"
            disabled={loading}
            className="text-xs px-3 py-1.5 rounded-lg bg-[#26A69A] hover:bg-[#208a80] text-white font-medium transition shadow-sm inline-flex items-center gap-1.5 disabled:opacity-50"
          >
            {loading && (
              <span className="w-3 h-3 border-2 border-white border-t-transparent rounded-full animate-spin" />
            )}
            <span>
              {market === "US"
                ? loading
                  ? "Filtering..."
                  : "Find & Filter"
                : loading
                ? "Menapis..."
                : "Tapis & Cari"}
            </span>
          </button>

          {/* ⭐ Timeframe & Combine Controls */}
          <div className="inline-flex items-center rounded-lg bg-white dark:bg-gray-900 p-0.5 border border-gray-300 dark:border-gray-700 shadow-sm">
            <label className="sr-only" htmlFor="tf-select">Timeframe</label>
            <select
              id="tf-select"
              value={isCombineTf ? "" : interval}
              onChange={(e) => {
                setIsCombineTf(false);
                setInterval(e.target.value as Timeframe);
              }}
              title="Pilih timeframe carta"
              className={`text-xs font-semibold rounded-md pl-2 pr-1 py-1 cursor-pointer focus:outline-none focus:ring-1 focus:ring-[#26A69A] ${
                !isCombineTf
                  ? "bg-[#26A69A] text-white"
                  : "bg-transparent text-gray-600 dark:text-gray-400"
              }`}
            >
              {isCombineTf && <option value="">TF</option>}
              {TIMEFRAMES.map((tf) => (
                <option key={tf.val} value={tf.val} className="bg-white dark:bg-gray-900 text-gray-800 dark:text-gray-100">
                  {tf.label} · {tf.name}
                </option>
              ))}
            </select>

            <div className="w-[1px] h-3.5 bg-gray-300 dark:bg-gray-700 mx-1" />

            <button
              type="button"
              onClick={() => setIsCombineTf((prev) => !prev)}
              className={`px-2 py-1 text-xs font-bold rounded-md transition-all flex items-center gap-1 ${
                isCombineTf
                  ? "bg-amber-500 text-gray-950 shadow-sm"
                  : "text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white"
              }`}
              title="Paparan berganding Carta Harian (1D) dan Mingguan (1W)"
            >
              <span>1D | 1W</span>
              {isCombineTf && <span className="w-1.5 h-1.5 rounded-full bg-gray-950 animate-pulse" />}
            </button>
          </div>

          {/* ⭐ Butang Toggle EMA Screener */}
          <button
            type="button"
            disabled={loading}
            onClick={() => {
              const nextVal = !isEmaBullish;
              setIsEmaBullish(nextVal);
              loadStocks(selectedSubsector, searchQuery, minPrice, nextVal);
            }}
            className={`text-xs px-3 py-1.5 rounded-lg border font-medium transition shadow-sm inline-flex items-center gap-1.5 ${
              isEmaBullish
                ? "bg-amber-500 hover:bg-amber-600 text-gray-950 border-amber-400 font-bold shadow-[0_0_12px_rgba(245,158,11,0.35)]"
                : "bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-200 border-gray-300 dark:border-gray-700 hover:border-amber-500"
            }`}
            title="Tapis hanya kaunter yang menepati EMA 10 > 20 > 50 > 100"
          >
            <span>⚡</span>
            <span>EMA Screener</span>
          </button>

          {/* ⭐ Penapis label enjin v4.1 (muncul bila EMA Screener aktif) */}
          {isEmaBullish && (
            <label className="inline-flex items-center gap-1.5 text-xs" title={`Label enjin ${market === "US" ? "v4.1-US" : "v4.1"}${setupDate ? ` bertarikh ${setupDate}` : ""}`}>
              <span className="text-gray-500 dark:text-slate-400 font-medium">{market === "US" ? "Setup v4.1-US:" : "Setup v4.1:"}</span>
              <select
                id="setup-filter"
                value={setupFilter}
                onChange={(e) => {
                  const f = e.target.value as SetupFilter;
                  setSetupFilter(f);
                  setCurrentPage(1);
                  setGridPage(1);
                  // Pastikan carta di kanan sentiasa saham yang ada dalam senarai yang ditapis
                  if (selectedStock && !matchesSetupFilter(selectedStock, f)) {
                    setSelectedStock(stocks.find((x) => matchesSetupFilter(x, f)) ?? null);
                  }
                }}
                className="text-xs px-2 py-1.5 rounded-lg border border-amber-400/70 bg-white dark:bg-gray-800 text-gray-800 dark:text-gray-100 font-semibold focus:outline-none focus:ring-2 focus:ring-amber-500/40"
              >
                <option value="ENTRY_MONITOR">ENTRY + MONITOR ({setupCounts.ENTRY + setupCounts.MONITOR})</option>
                <option value="ENTRY">ENTRY ({setupCounts.ENTRY})</option>
                <option value="MONITOR">MONITOR ({setupCounts.MONITOR})</option>
                <option value="IGNORE">IGNORE ({setupCounts.IGNORE + setupCounts.NONE})</option>
                <option value="ALL">Semua ({stocks.length})</option>
              </select>
              {setupDate && <span className="text-[10px] text-gray-400 font-mono">{setupDate}</span>}
            </label>
          )}

          {/* ⭐ Butang Toggle Paparan Grid vs Jadual */}
          <button
            type="button"
            disabled={loading || stocks.length === 0}
            onClick={() => setViewMode((prev) => (prev === "split" ? "grid" : "split"))}
            className={`text-xs px-3 py-1.5 rounded-lg border font-medium transition shadow-sm flex items-center gap-1.5 ${
              viewMode === "grid"
                ? "bg-amber-500 hover:bg-amber-600 text-white border-amber-500"
                : "bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-200 border-gray-300 dark:border-gray-700 hover:border-amber-500"
            }`}
            title="Tukar paparan antara jadual dan grid semua carta"
          >
            {viewMode === "grid" ? (
              <>
                <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <rect width="18" height="18" x="3" y="3" rx="2" />
                  <path d="M3 9h18M9 21V9" />
                </svg>
                <span>{market === "US" ? (loading ? "Loading..." : "Table View") : (loading ? "Memuatkan..." : "Paparan Jadual")}</span>
              </>
            ) : (
              <>
                <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <rect width="7" height="7" x="3" y="3" rx="1" />
                  <rect width="7" height="7" x="14" y="3" rx="1" />
                  <rect width="7" height="7" x="14" y="14" rx="1" />
                  <rect width="7" height="7" x="3" y="14" rx="1" />
                </svg>
                <span>{market === "US" ? (loading ? "Loading..." : `Show All Charts (${sortedStocks.length})`) : (loading ? "Memuatkan..." : `Papar Semua Carta (${sortedStocks.length})`)}</span>
              </>
            )}
          </button>

          {/* ⭐ Full Mode: semua carta sekali gus (3 lajur), dimuatkan bila ditatal */}
          {viewMode === "grid" && (
            <button
              type="button"
              disabled={loading || sortedStocks.length === 0}
              onClick={() => setGridFull((v) => !v)}
              aria-pressed={gridFull}
              className={`text-xs px-3 py-1.5 rounded-lg border font-medium transition shadow-sm flex items-center gap-1.5 ${
                gridFull
                  ? "bg-[#26A69A] hover:bg-[#1f8c82] text-white border-[#26A69A]"
                  : "bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-200 border-gray-300 dark:border-gray-700 hover:border-[#26A69A]"
              }`}
              title={market === "US" ? "Show every chart on one page; charts load as you scroll" : "Papar semua carta dalam satu halaman; carta dimuatkan bila ditatal"}
            >
              <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                {gridFull ? <path d="M9 4H4v5M15 4h5v5M9 20H4v-5M15 20h5v-5" /> : <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />}
              </svg>
              <span>{gridFull ? (market === "US" ? "Exit Full Mode" : "Keluar Full Mode") : `Full Mode (${sortedStocks.length})`}</span>
            </button>
          )}
        </div>

        {/* Butang Refresh */}
        <button
          type="button"
          onClick={() => loadStocks(selectedSubsector, searchQuery, minPrice, isEmaBullish)}
          disabled={loading}
          className="text-xs text-gray-600 dark:text-gray-300 hover:text-gray-900 dark:hover:text-white inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 shadow-sm transition self-end xl:self-auto"
        >
          <svg
            xmlns="http://www.w3.org/2000/svg"
            className={`h-4 w-4 ${loading ? "animate-spin text-blue-500" : ""}`}
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"
            />
          </svg>
        </button>
      </form>

      {/* ─────────────────────────────────────────────────────────────
          2. Kandungan Utama (Mod Grid vs Mod Split)
      ───────────────────────────────────────────────────────────── */}
      {viewMode === "grid" ? (
        /* ═════════════════════════════════════════════════════════════
           MOD A: GRID SEMUA CARTA SAHAM
        ═════════════════════════════════════════════════════════════ */
        <div className="space-y-4">
          {loading ? (
            <div className="py-24 text-center text-xs text-gray-400 border border-gray-200 dark:border-gray-800 rounded-xl bg-white dark:bg-gray-900/30">
              <div className="relative flex items-center justify-center w-6 h-6">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#26A69A] opacity-20" />
                <span className="w-5 h-5 border-2 border-transparent border-t-[#26A69A] border-r-[#26A69A] rounded-full animate-spin" />
              </div>
              <span className="font-mono text-[11px]">{market === "US" ? "Loading US stock charts..." : "Memuatkan senarai carta..."}</span>
            </div>
          ) : error ? (
            <div className="p-4 bg-rose-500/10 border border-rose-500/20 text-rose-500 text-xs rounded-xl text-center">
              {error}
            </div>
          ) : sortedStocks.length === 0 ? (
            <div className="py-20 text-center text-xs text-gray-400 border border-gray-200 dark:border-gray-800 rounded-xl bg-white dark:bg-gray-900/30">
              {stocks.length > 0 ? `Tiada saham ${setupFilterLabel} dalam senarai EMA Screener hari ini.` : "Tiada saham melepasi kriteria penapisan."}
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                {(gridFull ? sortedStocks : paginatedGridStocks).map((item) => {
                  const card = (
                    <SingleStockGridCard
                      key={item.Code}
                      item={item}
                      market={market}
                      theme={theme}
                      currencySymbol={currencySymbol}
                      onAddToMonitoring={handleAddToMonitoring}
                      monitorStatus={monitorStatus[item.Code] || "idle"}
                      interval={interval}
                      isCombineTf={isCombineTf}
                    />
                  );
                  return gridFull ? (
                    <LazyMount key={item.Code} className={isCombineTf ? "h-[620px]" : "h-[480px] sm:h-[520px]"} label={`${item.Name} (${item.Code})`}>
                      {card}
                    </LazyMount>
                  ) : (
                    card
                  );
                })}
              </div>

              {gridFull && (
                <div className="px-3 py-2 text-center text-[11px] text-gray-500 dark:text-gray-400">
                  {market === "US" ? `${sortedStocks.length} charts · loaded as you scroll` : `${sortedStocks.length} carta · dimuatkan bila ditatal`}
                </div>
              )}

              {/* Pagination Grid */}
              {!gridFull && totalGridPages > 1 && (
                <div className="flex items-center justify-between px-3 py-2 bg-gray-50 dark:bg-gray-900/90 border border-gray-200 dark:border-gray-800 rounded-xl text-[11px] text-gray-500 dark:text-gray-400">
                  <div>
                    Menunjukkan {(gridPage - 1) * gridPageSize + 1}–
                    {Math.min(gridPage * gridPageSize, sortedStocks.length)} daripada {sortedStocks.length} carta saham
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setGridPage((p) => Math.max(1, p - 1))}
                      disabled={gridPage === 1}
                      className="px-2 py-0.5 rounded border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      ◀ Prev
                    </button>
                    <span className="font-medium text-gray-700 dark:text-gray-300">
                      {gridPage}/{totalGridPages}
                    </span>
                    <button
                      type="button"
                      onClick={() => setGridPage((p) => Math.min(totalGridPages, p + 1))}
                      disabled={gridPage === totalGridPages}
                      className="px-2 py-0.5 rounded border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      Next ▶
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      ) : (
        /* ═════════════════════════════════════════════════════════════
           MOD B: SPLIT VIEW (JADUAL KIRI + CARTA KANAN)
        ═════════════════════════════════════════════════════════════ */
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
          {/* Bahagian Kiri: Jadual Saham */}
          <div className={`${listCollapsed ? "xl:col-span-3" : "xl:col-span-6"} flex flex-col space-y-2 transition-all`}>
            {loading ? (
              <div className="py-24 text-center text-xs text-gray-400 border border-gray-200 dark:border-gray-800 rounded-xl bg-white dark:bg-gray-900/30">
                <div className="relative flex items-center justify-center w-6 h-6">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#26A69A] opacity-20" />
                  <span className="w-5 h-5 border-2 border-transparent border-t-[#26A69A] border-r-[#26A69A] rounded-full animate-spin" />
                </div>
                <span className="font-mono text-[11px]">{market === "US" ? "Loading US stock ..." : "Memuatkan senarai saham..."}</span>
              </div>
            ) : error ? (
              <div className="p-4 bg-rose-500/10 border border-rose-500/20 text-rose-500 text-xs rounded-xl text-center">
                {error} -{" "}
                <button
                  onClick={() => loadStocks(selectedSubsector, searchQuery, minPrice)}
                  className="underline font-bold"
                >
                  Cuba Lagi
                </button>
              </div>
            ) : sortedStocks.length === 0 ? (
              <div className="py-20 text-center text-xs text-gray-400 border border-gray-200 dark:border-gray-800 rounded-xl">
                {market === "US" ? "No stocks meet the filtering criteria (Min Price: " + currencySymbol + (minPrice || "0") + ")." : stocks.length > 0 ? `Tiada saham ${setupFilterLabel} dalam senarai EMA Screener hari ini.` : `Tiada saham melepasi kriteria penapisan (Min Harga: ${currencySymbol}${minPrice || "0"}).`}
              </div>
            ) : (
              <div className="overflow-hidden rounded-xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900/40 shadow-sm">
                {listCollapsed ? (
                  <table className="w-full text-left text-xs whitespace-nowrap border-collapse table-fixed">
                    <thead className="bg-gray-100 dark:bg-gray-800/80 text-gray-600 dark:text-gray-400 uppercase tracking-wider font-semibold border-b border-gray-200 dark:border-gray-800 select-none">
                      <tr>
                        <th onClick={() => handleSort("Name")} className="py-2.5 px-3 cursor-pointer hover:text-amber-500">
                          {market === "US" ? "Name" : "Nama"} <SortIcon field="Name" currentField={sortField} direction={sortDirection} />
                        </th>
                        {isEmaBullish && (
                          <th onClick={() => handleSort("Setup_Score")} className="py-2.5 px-2 text-right cursor-pointer hover:text-amber-500 w-[56px]">
                            {market === "US" ? "Score" : "Skor"} <SortIcon field="Setup_Score" currentField={sortField} direction={sortDirection} />
                          </th>
                        )}
                        <th onClick={() => handleSort("Price")} className="py-2.5 px-2 text-right cursor-pointer hover:text-amber-500 w-[72px]">
                          {market === "US" ? "Price" : "Harga"}
                        </th>
                        <th onClick={() => handleSort("Change_Percent")} className="py-2.5 px-3 text-right cursor-pointer hover:text-amber-500 w-[84px]">
                          % <SortIcon field="Change_Percent" currentField={sortField} direction={sortDirection} />
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-200 dark:divide-gray-800/60">
                      {paginatedStocks.map((item: any, idx: number) => {
                        const changePct =
                          typeof item.Change_Percent === "number"
                            ? item.Change_Percent
                            : parseFloat(String(item.Change_Percent || "").replace(/[+%\s]/g, ""));
                        const isSelected = selectedStock?.Code === item.Code;
                        return (
                          <tr
                            key={idx}
                            onClick={() => setSelectedStock(item)}
                            title={`${item.Name} (${item.Code})`}
                            className={`cursor-pointer transition-colors ${
                              isSelected
                                ? "bg-amber-500/15 dark:bg-amber-500/20 font-semibold"
                                : "hover:bg-gray-100/70 dark:hover:bg-gray-800/50"
                            }`}
                          >
                            <td className="py-2 px-3 truncate text-gray-800 dark:text-gray-200">
                              {isSelected && <span className="text-amber-500 mr-1">▶</span>}
                              {isEmaBullish && <SetupBadge decision={item.Setup_Decision} compact />}
                              {item.Name}
                            </td>
                            {isEmaBullish && (
                              <td className="py-2 px-2 text-right font-mono font-bold">
                                <ScoreCell score={item.Setup_Score} />
                              </td>
                            )}
                            <td className="py-2 px-2 text-right font-mono font-semibold text-gray-900 dark:text-gray-100">
                              {item.Price !== null && item.Price !== undefined && !isNaN(Number(item.Price))
                                ? Number(item.Price).toFixed(2)
                                : "-"}
                            </td>
                            <td
                              className={`py-2 px-3 text-right font-mono font-bold ${
                                changePct > 0 ? "text-emerald-500" : changePct < 0 ? "text-rose-500" : "text-gray-400"
                              }`}
                            >
                              {!isNaN(changePct) ? `${changePct > 0 ? "+" : ""}${changePct.toFixed(2)}%` : "-"}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                ) : (
                <div className="overflow-x-auto [&::-webkit-scrollbar]:h-1.5 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:bg-slate-300 dark:[&::-webkit-scrollbar-thumb]:bg-slate-700 [&::-webkit-scrollbar-thumb]:rounded-full">
                  <table className="w-full text-left text-xs whitespace-nowrap border-collapse">
                    <thead className="bg-gray-100 dark:bg-gray-800/80 text-gray-600 dark:text-gray-400 uppercase tracking-wider font-semibold border-b border-gray-200 dark:border-gray-800 select-none">
                      <tr>
                        {/* Nama */}
                        <th 
                          onClick={() => handleSort("Name")}
                          className="py-2.5 px-3 text-left cursor-pointer hover:text-amber-500 sticky left-0 z-20 bg-gray-100 dark:bg-gray-800 min-w-[130px] max-w-[130px] border-r border-gray-200 dark:border-gray-800 shadow-[2px_0_4px_-2px_rgba(0,0,0,0.12)]"
                        >
                          <div className="flex items-center justify-between">
                            <span>Nama</span>
                            <SortIcon field="Name" currentField={sortField} direction={sortDirection} />
                          </div>
                        </th>

                        {/* Kod / Symbol */}
                        <th 
                          onClick={() => handleSort("Code")}
                          className="py-2.5 px-3 text-left cursor-pointer hover:text-amber-500 bg-gray-100 dark:bg-gray-800 min-w-[75px] max-w-[75px]"
                        >
                          <div className="flex items-center justify-between">
                            <span>{market === "US" ? "Symbol" : "Kod"}</span>
                            <SortIcon field="Code" currentField={sortField} direction={sortDirection} />
                          </div>
                        </th>

                        {/* Skor enjin setup (hanya bila EMA Screener aktif) */}
                        {isEmaBullish && (
                          <th
                            onClick={() => handleSort("Setup_Score")}
                            className="py-2.5 px-2 text-right cursor-pointer hover:text-amber-500 bg-gray-100 dark:bg-gray-800 min-w-[64px]"
                            title={market === "US" ? "Skor enjin v4.1-US (0–100)" : "Skor enjin v4.1 (0–100)"}
                          >
                            <div className="flex items-center justify-end gap-1">
                              <span>{market === "US" ? "Score" : "Skor"}</span>
                              <SortIcon field="Setup_Score" currentField={sortField} direction={sortDirection} />
                            </div>
                          </th>
                        )}

                        {/* Syariah */}
                        <th 
                          onClick={() => handleSort("Shariah")}
                          className="py-2.5 px-2 text-center cursor-pointer hover:text-amber-500"
                        >
                          Syariah <SortIcon field="Shariah" currentField={sortField} direction={sortDirection} />
                        </th>

                        {/* Harga */}
                        <th 
                          onClick={() => handleSort("Price")}
                          className="py-2.5 px-3 text-right cursor-pointer hover:text-amber-500"
                        >
                          Harga <SortIcon field="Price" currentField={sortField} direction={sortDirection} />
                        </th>

                        {market === "US" ? (
                          <>
                            <th onClick={() => handleSort("Change")} className="py-2.5 px-3 text-right cursor-pointer hover:text-amber-500">
                              Change <SortIcon field="Change" currentField={sortField} direction={sortDirection} />
                            </th>
                            <th onClick={() => handleSort("Change_Percent")} className="py-2.5 px-3 text-right cursor-pointer hover:text-amber-500">
                              Change % <SortIcon field="Change_Percent" currentField={sortField} direction={sortDirection} />
                            </th>
                            <th onClick={() => handleSort("recommendation")} className="py-2.5 px-3 text-center cursor-pointer hover:text-amber-500">
                              Rec. <SortIcon field="recommendation" currentField={sortField} direction={sortDirection} />
                            </th>
                            <th onClick={() => handleSort("marketCapClassification")} className="py-2.5 px-3 text-center cursor-pointer hover:text-amber-500">
                              Cap Class <SortIcon field="marketCapClassification" currentField={sortField} direction={sortDirection} />
                            </th>
                            <th onClick={() => handleSort("MCap_M")} className="py-2.5 px-3 text-right cursor-pointer hover:text-amber-500">
                              MCap (M) <SortIcon field="MCap_M" currentField={sortField} direction={sortDirection} />
                            </th>
                            <th onClick={() => handleSort("Scraped_Sector")} className="py-2.5 px-3 text-left cursor-pointer hover:text-amber-500">
                              Sector <SortIcon field="Scraped_Sector" currentField={sortField} direction={sortDirection} />
                            </th>
                            <th onClick={() => handleSort("Scraped_Subsector")} className="py-2.5 px-3 text-left cursor-pointer hover:text-amber-500">
                              Industry <SortIcon field="Scraped_Subsector" currentField={sortField} direction={sortDirection} />
                            </th>
                          </>
                        ) : (
                          <>
                            <th onClick={() => handleSort("Change")} className="py-2.5 px-3 text-right cursor-pointer hover:text-amber-500">
                              Perubahan <SortIcon field="Change" currentField={sortField} direction={sortDirection} />
                            </th>
                            <th onClick={() => handleSort("Change_Percent")} className="py-2.5 px-3 text-right cursor-pointer hover:text-amber-500">
                              Change % <SortIcon field="Change_Percent" currentField={sortField} direction={sortDirection} />
                            </th>
                            <th onClick={() => handleSort("Volume")} className="py-2.5 px-3 text-right cursor-pointer hover:text-amber-500">
                              Volume <SortIcon field="Volume" currentField={sortField} direction={sortDirection} />
                            </th>
                            <th onClick={() => handleSort("MCap_M")} className="py-2.5 px-3 text-right cursor-pointer hover:text-amber-500">
                              MCap (M) <SortIcon field="MCap_M" currentField={sortField} direction={sortDirection} />
                            </th>
                            <th onClick={() => handleSort("Scraped_Sector")} className="py-2.5 px-3 text-left cursor-pointer hover:text-amber-500">
                              Sector <SortIcon field="Scraped_Sector" currentField={sortField} direction={sortDirection} />
                            </th>
                            <th onClick={() => handleSort("Scraped_Subsector")} className="py-2.5 px-3 text-left cursor-pointer hover:text-amber-500">
                              Subsector <SortIcon field="Scraped_Subsector" currentField={sortField} direction={sortDirection} />
                            </th>
                          </>
                        )}

                        <th className="py-2.5 px-2 text-center sticky right-0 z-20 bg-gray-100 dark:bg-gray-800 w-12 min-w-[48px] border-l border-gray-200 dark:border-gray-800">
                          Action
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-200 dark:divide-gray-800/60">
                      {paginatedStocks.map((item: any, idx: number) => {
                        // 1. Parsing Nilai Bersih untuk Change & Change_Percent
                        const changeVal =
                          typeof item.Change === "number"
                            ? item.Change
                            : parseFloat(String(item.Change || "").replace(/[+%\s]/g, ""));

                        const changePct =
                          typeof item.Change_Percent === "number"
                            ? item.Change_Percent
                            : parseFloat(String(item.Change_Percent || "").replace(/[+%\s]/g, ""));

                        // 2. Semak Status Positif / Negatif
                        const isPos = !isNaN(changeVal) ? changeVal > 0 : !isNaN(changePct) && changePct > 0;
                        const isNeg = !isNaN(changeVal) ? changeVal < 0 : !isNaN(changePct) && changePct < 0;

                        const isSelected = selectedStock?.Code === item.Code;
                        const status = monitorStatus[item.Code] || "idle";

                        const stickyBg = isSelected
                          ? "bg-amber-100/90 dark:bg-[#281e0f]"
                          : "bg-white dark:bg-[#111827] group-hover:bg-gray-100 dark:group-hover:bg-gray-800";

                        return (
                          <tr
                            key={idx}
                            onClick={() => setSelectedStock(item)}
                            className={`group cursor-pointer transition-colors ${
                              isSelected
                                ? "bg-amber-500/15 dark:bg-amber-500/20 font-semibold"
                                : "hover:bg-gray-100/70 dark:hover:bg-gray-800/50"
                            }`}
                          >
                            {/* Kolum Nama (Sticky Left) */}
                            <td
                              className={`py-2 px-3 text-gray-800 dark:text-gray-200 truncate min-w-[130px] max-w-[130px] sticky left-0 z-[5] border-r border-gray-200 dark:border-gray-800 shadow-[2px_0_4px_-2px_rgba(0,0,0,0.12)] ${stickyBg}`}
                            >
                              {isSelected && <span className="text-amber-500 mr-1">▶</span>}
                              {isEmaBullish && <SetupBadge decision={item.Setup_Decision} compact />}
                              {item.Name}
                            </td>

                            {/* Kolum Kod */}
                            <td className="py-2 px-3 font-mono font-bold text-gray-900 dark:text-gray-100 min-w-[75px] max-w-[75px]">
                              {item.Code}
                            </td>

                            {/* Kolum Skor enjin */}
                            {isEmaBullish && (
                              <td className="py-2 px-2 text-right font-mono font-bold">
                                <ScoreCell score={item.Setup_Score} />
                              </td>
                            )}

                            {/* Kolum Shariah */}
                            <td className="py-2 px-2 text-center">
                              {item.Shariah === "Yes" ? (
                                <span className="px-1 py-0.5 text-[9px] font-bold rounded bg-emerald-500/10 text-emerald-600 border border-emerald-500/30">
                                  [S]
                                </span>
                              ) : (
                                <span className="text-[10px] text-gray-400">-</span>
                              )}
                            </td>

                            {/* Kolum Harga Semasa */}
                            <td className="py-2 px-3 text-right font-mono font-semibold text-gray-900 dark:text-gray-100">
                              {item.Price !== null && item.Price !== undefined && !isNaN(Number(item.Price))
                                ? Number(item.Price).toFixed(2)
                                : "-"}
                            </td>

                            {/* Kolum Perubahan Nilai (Change) */}
                            <td
                              className={`py-2 px-3 text-right font-mono font-medium ${
                                isPos ? "text-emerald-500" : isNeg ? "text-rose-500" : "text-gray-400"
                              }`}
                            >
                              {!isNaN(changeVal)
                                ? `${changeVal > 0 ? "+" : ""}${changeVal.toFixed(2)}`
                                : "-"}
                            </td>

                            {/* Kolum Perubahan Peratus (Change %) */}
                            <td
                              className={`py-2 px-3 text-right font-mono font-bold ${
                                isPos ? "text-emerald-500" : isNeg ? "text-rose-500" : "text-gray-400"
                              }`}
                            >
                              {!isNaN(changePct)
                                ? `${changePct > 0 ? "+" : ""}${changePct.toFixed(2)}%`
                                : "-"}
                            </td>

                            {/* Kolum Tambahan Mengikut Pasaran */}
                            {market === "US" ? (
                              <>
                                <td className="py-2 px-3 text-center">
                                  {renderRecommendationBadge(item.recommendation)}
                                </td>
                                <td className="py-2 px-3 text-center">
                                  {renderCapClassBadge(item.marketCapClassification)}
                                </td>
                                <td className="py-2 px-3 text-right font-mono text-gray-600 dark:text-gray-300">
                                  {item.MCap_M !== null && item.MCap_M !== undefined
                                    ? Number(item.MCap_M).toLocaleString()
                                    : "-"}
                                </td>
                                <td className="py-2 px-3 text-left text-gray-500 dark:text-gray-400 truncate max-w-[110px]">
                                  {item.Scraped_Sector || "-"}
                                </td>
                                <td className="py-2 px-3 text-left text-gray-500 dark:text-gray-400 truncate max-w-[120px]">
                                  {item.Scraped_Subsector || "-"}
                                </td>
                              </>
                            ) : (
                              <>
                                <td className="py-2 px-3 text-right font-mono text-gray-500 dark:text-gray-400">
                                  {item.Volume !== null && item.Volume !== undefined
                                    ? Number(item.Volume).toLocaleString()
                                    : "-"}
                                </td>
                                <td className="py-2 px-3 text-right font-mono text-gray-600 dark:text-gray-300">
                                  {item.MCap_M !== null && item.MCap_M !== undefined
                                    ? Number(item.MCap_M).toLocaleString()
                                    : "-"}
                                </td>
                                <td className="py-2 px-3 text-left text-gray-500 dark:text-gray-400 truncate max-w-[110px]">
                                  {item.Scraped_Sector || "-"}
                                </td>
                                <td className="py-2 px-3 text-left text-gray-500 dark:text-gray-400 truncate max-w-[120px]">
                                  {item.Scraped_Subsector || "-"}
                                </td>
                              </>
                            )}

                            {/* Kolum Tindakan Monitoring (Sticky Right) */}
                            <td
                              className={`py-1.5 px-2 text-center sticky right-0 z-[5] w-12 min-w-[48px] border-l border-gray-200 dark:border-gray-800 ${stickyBg}`}
                            >
                              <button
                                type="button"
                                disabled={status === "loading"}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleAddToMonitoring(item);
                                }}
                                className={`w-6 h-6 rounded flex items-center justify-center text-xs font-bold transition-all mx-auto ${
                                  status === "success"
                                    ? "bg-emerald-500 text-white shadow-xs"
                                    : status === "loading"
                                    ? "bg-gray-200 dark:bg-slate-700 text-gray-400"
                                    : "bg-[#26A69A]/15 text-[#26A69A] hover:bg-[#26A69A] hover:text-white border border-[#26A69A]/30"
                                }`}
                                title="Tambah ke Stock Monitoring"
                              >
                                {status === "loading" ? (
                                  <span className="w-3 h-3 border-2 border-teal-500 border-t-transparent rounded-full animate-spin" />
                                ) : status === "success" ? (
                                  "✓"
                                ) : (
                                  "+"
                                )}
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                )}

                {/* Pagination Jadual */}
                {sortedStocks.length > pageSize && (
                  <div className="flex items-center justify-between px-3 py-2 bg-gray-50 dark:bg-gray-900/90 border-t border-gray-200 dark:border-gray-800 text-[11px] text-gray-500 dark:text-gray-400">
                    <div className={listCollapsed ? "hidden 2xl:block" : ""}>
                      {startIndex + 1}–{Math.min(startIndex + pageSize, sortedStocks.length)} {market === "US" ? "of" : "dari"} {sortedStocks.length} {market === "US" ? "stocks" : "saham"}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                        disabled={currentPage === 1}
                        className="px-2 py-0.5 rounded border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 disabled:opacity-40 disabled:cursor-not-allowed"
                      >
                        ◀ Prev
                      </button>
                      <span className="font-medium text-gray-700 dark:text-gray-300">
                        {currentPage}/{totalPages}
                      </span>
                      <button
                        type="button"
                        onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                        disabled={currentPage === totalPages}
                        className="px-2 py-0.5 rounded border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 disabled:opacity-40 disabled:cursor-not-allowed"
                      >
                        Next ▶
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Bahagian Kanan: Carta Saham Pilihan (Split View) */}
          <div className={`${listCollapsed ? "xl:col-span-9" : "xl:col-span-6"} flex flex-col bg-white dark:bg-[#121722] border border-gray-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-sm min-h-[560px] xl:min-h-[620px]`}>
            {selectedStock ? (
              <>
                <div className="p-3 bg-gray-50 dark:bg-slate-900/70 border-b border-gray-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
                  <div className="flex items-start gap-2.5 min-w-0">
                  <button
                    type="button"
                    onClick={() => setListCollapsed((v) => !v)}
                    aria-pressed={listCollapsed}
                    title={listCollapsed ? (market === "US" ? "Show full list" : "Tunjuk senarai penuh") : (market === "US" ? "Shrink list, widen chart" : "Kecilkan senarai, besarkan carta")}
                    className="hidden xl:inline-flex shrink-0 items-center justify-center w-7 h-7 rounded-md border border-gray-300 dark:border-slate-700 text-gray-600 dark:text-slate-300 hover:border-[#26A69A] hover:text-[#26A69A] transition"
                  >
                    <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
                      {listCollapsed ? <path d="M9 6l6 6-6 6" /> : <path d="M15 6l-6 6 6 6" />}
                    </svg>
                  </button>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <h3 className="text-sm font-bold text-gray-900 dark:text-gray-100">
                        {selectedStock.Name}
                      </h3>
                      <span className="text-xs font-mono font-bold text-amber-500 dark:text-amber-400">
                        {activeTicker}
                      </span>
                      <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#26A69A]/15 text-[#26A69A] border border-[#26A69A]/30">
                        {isCombineTf ? "1D | 1W" : timeframeLabel(interval)}
                      </span>
                      {selectedStock.Shariah === "Yes" && (
                        <span className="text-[9px] px-1 py-0.5 rounded bg-emerald-500/10 text-emerald-600 font-bold border border-emerald-500/30">
                          [S]
                        </span>
                      )}
                      {market === "US" && selectedStock.recommendation && (
                        renderRecommendationBadge(selectedStock.recommendation)
                      )}
                    </div>
                    {isEmaBullish && selectedStock.Setup_Decision && (
                      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-gray-600 dark:text-slate-300">
                        <SetupBadge decision={selectedStock.Setup_Decision} />
                        {selectedStock.Setup_Score != null && <span>Skor <strong>{selectedStock.Setup_Score}</strong></span>}
                        {selectedStock.Setup_Pivot != null && selectedStock.Setup_Decision !== "IGNORE" && (
                          <span>Pivot <strong className="font-mono">{Number(selectedStock.Setup_Pivot).toFixed(3)}</strong></span>
                        )}
                        {selectedStock.Setup_Cut_Loss != null && selectedStock.Setup_Decision !== "IGNORE" && (
                          <span>{market === "US" ? "Stop 15%" : "Cut loss 5%"} <strong className="font-mono text-rose-500">{Number(selectedStock.Setup_Cut_Loss).toFixed(3)}</strong></span>
                        )}
                        {selectedStock.Setup_Reason && <span className="basis-full text-gray-500 dark:text-slate-400">{selectedStock.Setup_Reason}</span>}
                      </div>
                    )}
                    <div className="flex items-center gap-2 text-xs text-gray-500 dark:text-slate-400 mt-0.5">
                      <span>{market === "US" ? "Price" : "Harga"}: <strong className="text-gray-800 dark:text-gray-200">{currencySymbol}{selectedStock.Price}</strong></span>
                      {market === "US" && selectedStock.marketCapClassification && (
                        <>
                          <span>•</span>
                          <span>Cap: <strong className="text-gray-800 dark:text-gray-200">{selectedStock.marketCapClassification.replace(/_/g, " ")}</strong></span>
                        </>
                      )}
                      {market !== "US" && selectedStock.Change_Percent && (
                        <>
                          <span>•</span>
                          <span
                            className={`font-semibold ${
                              parseFloat(String(selectedStock.Change_Percent)) >= 0 ? "text-emerald-500" : "text-rose-500"
                            }`}
                          >
                            {selectedStock.Change_Percent} ({selectedStock.Change ?? "-"})
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                  </div>

                  <div className="text-right text-[11px] text-gray-500 dark:text-slate-400 shrink-0">
                    {market !== "US" && (
                      <div>Vol: <span className="font-mono text-gray-700 dark:text-gray-300">{selectedStock.Volume ?? "-"}</span></div>
                    )}
                    <div>MCap: <span className="font-mono text-gray-700 dark:text-gray-300">{currencySymbol}{selectedStock.MCap_M ?? "-"}M</span></div>
                  </div>
                </div>

                <div className="flex-1 min-h-0 w-full p-2 relative overflow-hidden flex flex-col justify-center">
                  {isCombineTf ? (
                    /* ─── Paparan Berkembar (1D + 1W) ─── */
                    <div className="flex flex-col gap-2 h-full">
                      {/* Carta Daily (1D) */}
                      <div className="h-[280px] rounded-lg overflow-hidden border border-gray-200 dark:border-gray-800 bg-[#121722] flex flex-col">
                        <div className="px-2.5 py-1 bg-gray-100 dark:bg-[#18202f] border-b border-gray-200 dark:border-gray-800 text-[11px] font-bold text-teal-600 dark:text-teal-400 shrink-0">
                          {activeTicker} — Daily (1D)
                        </div>
                        <div className="flex-1 min-h-0">
                          {chart.loading ? (
                            <div className="h-full flex items-center justify-center text-xs text-gray-400">
                              <span className="flex items-center gap-1.5">
                                    <span className="h-2 w-2 rounded-full bg-blue-500 animate-ping"></span>{" "} Memuatkan Daily (1D)...
                              </span>
                            </div>
                          ) : chart.data ? (
                            <StockChart data={chart.data} ticker={activeTicker || ""} config={GRID_CHART_CONFIG} theme={theme} />
                          ) : (
                            <div className="h-full flex items-center justify-center text-xs text-gray-400">Tiada data carta</div>
                          )}
                        </div>
                      </div>

                      {/* Carta Weekly (1W) */}
                      <div className="h-[280px] rounded-lg overflow-hidden border border-gray-200 dark:border-gray-800 bg-[#121722] flex flex-col">
                        <div className="px-2.5 py-1 bg-gray-100 dark:bg-[#18202f] border-b border-gray-200 dark:border-gray-800 text-[11px] font-bold text-amber-500 shrink-0">
                          {activeTicker} — Weekly (1W)
                        </div>
                        <div className="flex-1 min-h-0">
                          {weeklyChart.loading ? (
                            <div className="h-full flex items-center justify-center text-xs text-gray-400">
                              <span className="flex items-center gap-1.5">
                                    <span className="h-2 w-2 rounded-full bg-blue-500 animate-ping"></span>{" "} Memuatkan Weekly (1W)...
                              </span>
                            </div>
                          ) : weeklyChart.data ? (
                            <StockChart data={weeklyChart.data} ticker={activeTicker || ""} config={GRID_CHART_CONFIG} theme={theme} />
                          ) : (
                            <div className="h-full flex items-center justify-center text-xs text-gray-400">Tiada data carta</div>
                          )}
                        </div>
                      </div>
                    </div>
                  ) : (
                    /* ─── Paparan Carta Tunggal ─── */
                    <>
                      {chart.loading ? (
                        <div className="h-full flex items-center justify-center text-xs text-gray-400">
                          <span className="w-3 h-3 border-2 border-teal-500 border-t-transparent rounded-full animate-spin" /> Memuatkan carta...
                        </div>
                      ) : chart.error ? (
                        <div className="h-full flex flex-col items-center justify-center p-6 text-center space-y-2">
                          <p className="text-xs text-rose-500">{chart.error}</p>
                          <button
                            type="button"
                            onClick={chart.refetch}
                            className="px-3 py-1.5 bg-rose-600 hover:bg-rose-700 text-white rounded text-xs"
                          >
                            🔄 Cuba Semula
                          </button>
                        </div>
                      ) : chart.data ? (
                        <StockChart
                          data={chart.data}
                          ticker={activeTicker || ""}
                          config={DEFAULT_CHART_CONFIG}
                          theme={theme}
                        />
                      ) : (
                        <div className="h-full flex items-center justify-center text-xs text-gray-400">
                          Tiada data carta didapati.
                        </div>
                      )}
                    </>
                  )}
                </div>
              </>
            ) : (
              <div className="h-full min-h-[450px] flex items-center justify-center text-xs text-gray-400 p-8 text-center">
                {market === "US" ? "Select any stock row on the left to view the chart." : "Pilih mana-mana baris saham di sebelah kiri untuk melihat carta."}
              </div>
            )}
          </div>
        </div>
      )}
      {toast && (
        <div
          role={toast.kind === "err" ? "alert" : "status"}
          className={`toast-in fixed bottom-6 left-1/2 -translate-x-1/2 z-50 max-w-[90vw] flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-medium shadow-xl border ${
            toast.kind === "ok"
              ? "bg-emerald-600 text-white border-emerald-500"
              : "bg-rose-600 text-white border-rose-500"
          }`}
        >
          <span aria-hidden>{toast.kind === "ok" ? "✓" : "!"}</span>
          <span className="truncate">{toast.text}</span>
        </div>
      )}
    </div>
  );
}