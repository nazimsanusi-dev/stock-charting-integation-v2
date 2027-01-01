"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { Sidebar, NAV_TABS } from "@/components/Sidebar";
import { StockChart } from "@/components/StockChart";
import { GridView } from "@/components/GridView";
import { TableView } from "@/components/TableView";
import { IndexChart } from "@/components/IndexChart";
import { CommodityPage } from "@/components/CommodityPage";
import { AutotradePage } from "@/components/AutotradePage";
import { OHLCSummary } from "@/components/OHLCSummary";
import { RankingTable } from "@/components/RankingTable";
import { SubsectorRotation } from "@/components/SubsectorRotation";
import { SubsectorHeatmap } from "@/components/SubsectorHeatmap";
import { SubsectorChartGrid } from "@/components/SubsectorChartGrid";
import { SubsectorStocksTable } from "@/components/SubsectorStocksTable";
import { MarketSummary } from "@/components/MarketSummary";
import { CollapsibleSection } from "@/components/ui/CollapsibleSection";

import { api, MarketType } from "@/lib/api";
import { useChartData } from "@/hooks/useChartData";
import type {
  SidebarParams,
  SubsectorRank,
  SubsectorRotationRow,
  SubsectorHeatmapItem,
  SubsectorBulkOHLC,
} from "@/lib/types";

export interface ExtendedSidebarParams extends SidebarParams {
  activeTab?: "subsector" | "sheets" | "monitoring" | "us_subsector" | "commodity" | "autotrade" | "autotrade_us";
}

// Seksyen papan pemuka. Keadaan buka/tutup diingat dalam localStorage.
type SectionKey = "heatmap" | "ranking" | "rotation" | "stocks" | "charts" | "index";
const SECTION_STORAGE_KEY = "nas.sections.v1";
const DEFAULT_SECTIONS: Record<SectionKey, boolean> = {
  heatmap: true, // ringan & paling berguna sebagai paparan pertama
  ranking: false,
  rotation: false,
  stocks: false,
  charts: false,
  index: false,
};

const DEFAULT_PARAMS: ExtendedSidebarParams = {
  activeTab: "subsector",
  selectedSheet: null,
  worksheet: "Sheet1",
  allStocks: [],
  theme: "dark",
  selectedStocks: [],
  viewMode: "table",
  timeframe: "1d",
  period: "1y",
  isCombineTimeframe: false,
  secondaryTimeframe: "1wk",
  gridColumns: 2,
  chartConfig: {
    emaPeriods: [5, 10, 20, 50, 100, 200],
    showVolume: true,
    showRsi: false,
    showMacd: true,
    showCvd: false,
    showCmf: true,
  },
};

function SingleView({ params }: { params: ExtendedSidebarParams }) {
  const stock = params.selectedStocks[0] ?? null;

  const primary = useChartData(
    stock?.ticker ?? null,
    params.period,
    params.timeframe,
    params.chartConfig.emaPeriods
  );

  const secondary = useChartData(
    params.isCombineTimeframe && stock?.ticker ? stock.ticker : null,
    params.period,
    params.secondaryTimeframe,
    params.chartConfig.emaPeriods
  );

  if (!stock) {
    return (
      <div className="flex flex-1 items-center justify-center text-gray-400 text-sm">
        Select a stock from the sidebar
      </div>
    );
  }

  return (
    <div className="flex flex-col flex-1 min-w-0 h-full">
      <div className="px-4 pt-3 flex justify-between items-center">
        <div>
          <span className="text-base font-semibold text-gray-800 dark:text-gray-100">
            {stock.name}
          </span>
          <span className="ml-2 text-sm text-gray-400 dark:text-gray-500">
            {stock.ticker}
          </span>
        </div>
      </div>

      <div className="flex-1 px-2 pt-1 min-h-0">
        {params.isCombineTimeframe ? (
          <div className="grid grid-cols-2 gap-3 h-full">
            <div className="flex flex-col h-full">
              <span className="text-xs font-bold text-blue-600 mb-1">
                TF 1: {params.timeframe.toUpperCase()}
              </span>
              {primary.loading ? (
                <div className="flex-1 flex items-center justify-center text-gray-400 text-sm">
                  Loading...
                </div>
              ) : primary.data ? (
                <StockChart
                  data={primary.data}
                  config={params.chartConfig}
                  ticker={stock.ticker}
                  theme={params.theme}
                />
              ) : null}
            </div>

            <div className="flex flex-col h-full">
              <span className="text-xs font-bold text-purple-600 mb-1">
                TF 2: {params.secondaryTimeframe.toUpperCase()}
              </span>
              {secondary.loading ? (
                <div className="flex-1 flex items-center justify-center text-gray-400 text-sm">
                  Loading...
                </div>
              ) : secondary.data ? (
                <StockChart
                  data={secondary.data}
                  config={params.chartConfig}
                  ticker={stock.ticker}
                  theme={params.theme}
                />
              ) : null}
            </div>
          </div>
        ) : (
          <div className="h-full">
            {primary.loading ? (
              <div className="flex-1 flex items-center justify-center text-gray-400 text-sm">
                Loading...
              </div>
            ) : primary.data ? (
              <StockChart
                data={primary.data}
                config={params.chartConfig}
                ticker={stock.ticker}
                theme={params.theme}
              />
            ) : null}
          </div>
        )}
      </div>

      {primary.data && (
        <OHLCSummary
          bar={primary.data.ohlcv[primary.data.ohlcv.length - 1] ?? null}
          ticker={stock.ticker}
        />
      )}
    </div>
  );
}

export default function Home() {
  const [params, setParams] = useState<ExtendedSidebarParams>(DEFAULT_PARAMS);

  const patchParams = useCallback((patch: Partial<ExtendedSidebarParams>) => setParams((p) => ({ ...p, ...patch })), []);
  // Each page has its own URL (?view=...), so sidebar links can open in a new tab and Back/Forward work.
  type View = NonNullable<ExtendedSidebarParams["activeTab"]>;
  const initialViewRef = useRef<View | null>(null);
  useEffect(() => {
    const readView = (): View => {
      const v = new URLSearchParams(window.location.search).get("view");
      return (NAV_TABS.find((t) => t.key === v)?.key ?? "subsector") as View;
    };
    const v = readView();
    initialViewRef.current = v;
    if (v !== "subsector") setParams((p) => ({ ...p, activeTab: v }));
    const onPop = () => setParams((p) => ({ ...p, activeTab: readView() }));
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  useEffect(() => {
    const tab = (params.activeTab ?? "subsector") as View;
    if (initialViewRef.current) {
      if (tab !== initialViewRef.current) return;   // still applying the view from the URL
      initialViewRef.current = null;
    }
    const url = new URL(window.location.href);
    if ((url.searchParams.get("view") ?? "subsector") === tab) return;
    url.searchParams.set("view", tab);
    window.history.pushState(null, "", url);
  }, [params.activeTab]);

  // States untuk Subsector Analysis (Bursa & US)
  const [ranksData, setRanksData] = useState<SubsectorRank[]>([]);
  // Rotation + breadth subsektor (job enjin harian) dan "fokus" senarai saham ke satu subsektor
  const [rotationData, setRotationData] = useState<SubsectorRotationRow[]>([]);
  const [rotationLoading, setRotationLoading] = useState<boolean>(false);
  const [stocksFocus, setStocksFocus] = useState<{ name: string; nonce: number } | null>(null);
  const [heatmapData, setHeatmapData] = useState<SubsectorHeatmapItem[]>([]);
  const [ohlcBulkData, setOhlcBulkData] = useState<SubsectorBulkOHLC>({});
  const [loadingSubsector, setLoadingSubsector] = useState<boolean>(true);
  const [subsectorError, setSubsectorError] = useState<string | null>(null);

  // Buka/Tutup seksyen (diingat antara lawatan)
  const [sections, setSections] = useState<Record<SectionKey, boolean>>(DEFAULT_SECTIONS);
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(SECTION_STORAGE_KEY) || "null");
      if (saved && typeof saved === "object") setSections({ ...DEFAULT_SECTIONS, ...saved });
    } catch {
      /* abaikan storan rosak */
    }
  }, []);
  const setSection = (key: SectionKey, open: boolean) => {
    setSections((prev) => {
      const next = { ...prev, [key]: open };
      try {
        localStorage.setItem(SECTION_STORAGE_KEY, JSON.stringify(next));
      } catch {
        /* storan penuh / disekat */
      }
      return next;
    });
  };
  const toggleSection = (key: SectionKey) => setSection(key, !sections[key]);
  // Cip navigasi: buka seksyen dan skrol ke situ
  const jumpToSection = (key: SectionKey) => {
    setSection(key, true);
    requestAnimationFrame(() =>
      document.getElementById(`section-${key}`)?.scrollIntoView({ behavior: "smooth", block: "start" })
    );
  };

  // Klik subsektor (Ranking / Rotation): buka senarai saham, tapis ke subsektor itu dan skrol ke situ
  const focusSubsector = (name: string) => {
    setStocksFocus({ name, nonce: Date.now() });
    jumpToSection("stocks");
  };

  // State & Ref untuk Scroll Position Memory
  const [scrollMode, setScrollMode] = useState<"hidden" | "up" | "down">("hidden");
  const [lastScrollPos, setLastScrollPos] = useState<number | null>(null);
  const mainRef = useRef<HTMLElement>(null);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", params.theme === "dark");
  }, [params.theme]);

  const activeTab = params.activeTab ?? "subsector";
  const currentMarket: MarketType = activeTab === "us_subsector" ? "US" : "MY";
  const isSubsectorView = activeTab === "subsector" || activeTab === "us_subsector";

  // Fungsi Panggilan API Subsektor Dinamik mengikut Pasaran (MY / US)
  const subsectorRequestRef = useRef(0);
  const fetchSubsectorData = useCallback(async () => {
    const requestId = ++subsectorRequestRef.current;
    setLoadingSubsector(true);
    setSubsectorError(null);

    // Rotation dimuatkan berasingan: kalau gagal, papan pemuka lain tidak terjejas
    setRotationLoading(true);
    setRotationData([]);
    api
      .subsectorRotation(currentMarket)
      .then((rows) => { if (requestId === subsectorRequestRef.current) setRotationData(rows); })
      .catch((err) => console.error("Gagal memuatkan rotation subsektor:", err))
      .finally(() => { if (requestId === subsectorRequestRef.current) setRotationLoading(false); });

    try {
      const [ranks, heatmap, ohlcBulk] = await Promise.all([
        api.subsectorRanks(currentMarket),
        api.subsectorHeatmap(currentMarket),
        api.subsectorBulkOHLC(currentMarket),
      ]);
      // Pengguna dah tukar pasaran semasa menunggu: abaikan data lama
      if (requestId !== subsectorRequestRef.current) return;

      setRanksData(Array.isArray(ranks) ? ranks : []);
      setHeatmapData(Array.isArray(heatmap) ? heatmap : []);
      setOhlcBulkData(ohlcBulk && typeof ohlcBulk === "object" ? ohlcBulk : {});
    } catch (err: any) {
      if (requestId !== subsectorRequestRef.current) return;
      console.error(`Failed to fetch ${currentMarket} subsector data:`, err);
      setSubsectorError(
        err?.message || `Gagal mengambil data pasaran ${currentMarket} dari server. Sila semak sambungan API.`
      );
    } finally {
      if (requestId === subsectorRequestRef.current) setLoadingSubsector(false);
    }
  }, [currentMarket]);

  useEffect(() => {
    if (isSubsectorView) {
      fetchSubsectorData();
    }
  }, [isSubsectorView, fetchSubsectorData]);

  // Pantau Posisi Skrol
  const handleScroll = () => {
    if (!mainRef.current) return;
    const currentScroll = mainRef.current.scrollTop;

    if (currentScroll > 300) {
      setScrollMode("up");
    } else if (currentScroll <= 50 && lastScrollPos && lastScrollPos > 300) {
      setScrollMode("down");
    } else if (!lastScrollPos) {
      setScrollMode("hidden");
    }
  };

  // Fungsi Toggle: Naik ke Atas / Kembali ke Posisi Terakhir
  const handleScrollToggle = () => {
    if (!mainRef.current) return;

    if (scrollMode === "up") {
      setLastScrollPos(mainRef.current.scrollTop);
      mainRef.current.scrollTo({ top: 0, behavior: "smooth" });
    } else if (scrollMode === "down" && lastScrollPos) {
      mainRef.current.scrollTo({ top: lastScrollPos, behavior: "smooth" });
      setLastScrollPos(null);
    }
  };

  const isUS = currentMarket === "US";
  const sectionDefs: {
    key: SectionKey;
    title: string;
    short: string;
    subtitle: string;
    dot: string;
    render: () => React.ReactNode;
  }[] = [
    {
      key: "heatmap",
      title: isUS ? "Industry Heatmap" : "Peta Haba Subsektor",
      short: isUS ? "Heatmap" : "Peta Haba",
      subtitle: isUS ? "5-day return by industry, grouped by sector" : "Pulangan 5 hari mengikut subsektor, dikumpul ikut sektor",
      dot: "bg-emerald-500",
      render: () => <SubsectorHeatmap data={heatmapData} market={currentMarket} />,
    },
    {
      key: "ranking",
      title: isUS ? "Industry Ranking" : "Kedudukan Prestasi Subsektor",
      short: isUS ? "Ranking" : "Kedudukan",
      subtitle: isUS ? "Score, trend status and index chart" : "Skor, status trend dan carta indeks",
      dot: "bg-blue-500",
      render: () => <RankingTable data={ranksData} theme={params.theme} market={currentMarket} rotation={rotationData} onFocusSubsector={focusSubsector} />,
    },
    {
      key: "rotation",
      title: isUS ? "Industry Rotation" : "Rotation Subsektor",
      short: isUS ? "Rotation" : "Rotation",
      subtitle: isUS ? "Which industries are leading, improving, weakening or lagging vs SPY" : "Subsektor mana yang Leading, Improving, Weakening atau Lagging berbanding KLCI",
      dot: "bg-fuchsia-500",
      render: () => <SubsectorRotation rows={rotationData} market={currentMarket} loading={rotationLoading} onFocusSubsector={focusSubsector} />,
    },
    {
      key: "stocks",
      title: isUS ? "Stocks by Industry" : "Senarai Saham Mengikut Subsektor",
      short: isUS ? "Stocks" : "Saham",
      subtitle: isUS ? "Filter, chart and add to monitoring" : "Tapis, lihat carta dan tambah ke pemantauan",
      dot: "bg-amber-500",
      render: () => <SubsectorStocksTable subsectors={ranksData} theme={params.theme} market={currentMarket} focusSubsector={stocksFocus} />,
    },
    {
      key: "charts",
      title: isUS ? "Industry Index Charts" : "Carta Indeks Subsektor",
      short: isUS ? "Charts" : "Carta",
      subtitle: isUS ? "Every industry index side by side" : "Semua indeks subsektor sebelah-menyebelah",
      dot: "bg-indigo-500",
      render: () => <SubsectorChartGrid ranks={ranksData} ohlcData={ohlcBulkData} theme={params.theme} />,
    },
    {
      key: "index",
      title: isUS ? "Major US Indices (NASDAQ, DOW, S&P 500)" : "Carta Indeks Utama Pasaran (FBMKLCI)",
      short: isUS ? "Indices" : "Indeks",
      subtitle: isUS ? "Benchmark context" : "Konteks penanda aras",
      dot: "bg-teal-500",
      render: () => <IndexChart market={currentMarket} theme={params.theme} />,
    },
  ];

  return (
    <div className="flex h-screen overflow-hidden bg-white dark:bg-gray-950 relative">
      <Sidebar params={params} onChange={setParams} onPatch={patchParams} />

      <main
        ref={mainRef}
        onScroll={handleScroll}
        className="flex flex-col flex-1 min-w-0 overflow-y-auto bg-white dark:bg-gray-950 p-4 sm:p-6 space-y-6 scroll-smooth"
      >
        {isSubsectorView ? (
          /* ================================================================
              MAIN PAGE: SUBSECTOR ANALYSIS (BURSA & US SHARIAH)
             ================================================================ */
          <div className="space-y-6 w-full">
            <header className="border-b border-gray-200 dark:border-gray-800 pb-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
              <div>
                <h1 className="text-xl sm:text-2xl font-bold text-gray-900 dark:text-gray-100 flex items-center gap-2">
                  <img
                    src={
                      currentMarket === "US"
                        ? "https://flagcdn.com/w40/us.png"
                        : "https://flagcdn.com/w40/my.png"
                    }
                    alt={currentMarket}
                    className="w-5 h-3.5 object-cover rounded shadow-xs inline-block"
                    loading="lazy"
                  />
                  <span>
                    {currentMarket === "US" ? "Performance US Industry" : "Prestasi Bursa Subsektor"}
                  </span>
                </h1>
                <p className="text-sm text-gray-500 dark:text-gray-400">
                  {currentMarket === "US"
                    ? "Source : Musaffa.com | Shariah Compliant Option"
                    : "Sumber : KLSEscreener.com | Data Bursa Terkini"}
                </p>
              </div>

              {/* Butang Refresh Top Header */}
              <button
                onClick={fetchSubsectorData}
                disabled={loadingSubsector}
                // title="Segarkan data terkini"
                className="inline-flex items-center gap-2 px-3 py-1.5 text-xs font-medium bg-gray-100 hover:bg-gray-200 dark:bg-gray-800 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-200 rounded-lg border border-gray-300 dark:border-gray-700 transition disabled:opacity-50 w-fit shadow-sm"
              >
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  className={`h-4 w-4 ${loadingSubsector ? "animate-spin text-blue-500" : ""}`}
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
                <span>
                  {currentMarket === "US"
                    ? loadingSubsector
                      ? "Loading..."
                      : "Refresh Data"
                    : loadingSubsector
                    ? "Memuatkan..."
                    : "Segarkan Data"}
                </span>
              </button>
            </header>

            {loadingSubsector ? (
              <div className="flex flex-col items-center justify-center p-16 space-y-4">
                <style>{`
                  @keyframes loadProgress35 {
                    0% { width: 0%; }
                    30% { width: 35%; }
                    70% { width: 75%; }
                    100% { width: 98%; }
                  }
                `}</style>

                <div className="w-full max-w-sm space-y-2.5">
                  <div className="flex justify-between items-center text-xs font-semibold text-gray-600 dark:text-gray-400">
                    <span className="flex items-center gap-1.5">
                      <span className="h-2 w-2 rounded-full bg-blue-500 animate-ping"></span>
                     {currentMarket === "US" ? `Loading data US Industry...` : `Memuatkan Data Subsektor Bursa...`}
                    </span>
                    <span className="animate-pulse text-[10px] font-mono tracking-wider text-teal-600 dark:text-teal-400 bg-teal-500/10 border border-teal-500/30 px-2 py-0.5 rounded shadow-sm shadow-teal-500/10">
                      QUERY ENGINE API
                    </span>
                  </div>

                  {/* Progress Bar Container */}
                  <div className="w-full bg-gray-200 dark:bg-gray-800 rounded-full h-2 overflow-hidden relative">
                    <div
                      className="bg-gradient-to-r from-blue-500 via-indigo-500 to-purple-600 h-full rounded-full"
                      style={{
                        animation: "loadProgress35 3.0s ease-out forwards",
                      }}
                    />
                  </div>
                </div>

                <p className="text-[11px] text-gray-400 dark:text-gray-500 text-center max-w-xs leading-relaxed">
                  {currentMarket === "US"
                    ? `Compiling ranking, Base 100 index & candlestick data for ${currentMarket}.`
                    : `Menyusun ranking, indeks Base 100 &  pasaran ${currentMarket}.`
                  }
                </p>
              </div>
            ) : subsectorError ? (
              <div className="flex flex-col items-center justify-center p-8 rounded-xl bg-rose-500/10 border border-rose-500/30 text-center space-y-3">
                <div className="text-3xl">⚠️</div>
                <div className="text-rose-600 dark:text-rose-400 font-semibold text-base">
                  {currentMarket === "US" ? "Error Loading Data Industry US" : "Ralat Memuatkan Data Subsektor"}
                </div>
                <p className="text-xs sm:text-sm text-gray-600 dark:text-gray-300 max-w-md">
                  {subsectorError}
                </p>
                <button
                  onClick={fetchSubsectorData}
                  className="mt-2 inline-flex items-center gap-2 px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white text-xs sm:text-sm font-medium rounded-lg shadow-sm transition"
                >
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    className="h-4 w-4"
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
                  <span>Cuba Semula (Retry)</span>
                </button>
              </div>
            ) : (
              <>
                <MarketSummary market={currentMarket} ranks={ranksData} heatmap={heatmapData} />

                {/* Cip navigasi pantas ke setiap seksyen */}
                <nav
                  aria-label={isUS ? "Sections" : "Seksyen"}
                  className="sticky -top-4 sm:-top-6 z-20 -mx-4 sm:-mx-6 px-4 sm:px-6 py-2 bg-white/85 dark:bg-gray-950/85 backdrop-blur border-b border-gray-200/70 dark:border-gray-800/70 flex gap-2 overflow-x-auto [scrollbar-width:none]"
                >
                  {sectionDefs.map((sec) => (
                    <button
                      key={sec.key}
                      type="button"
                      onClick={() => jumpToSection(sec.key)}
                      className={`shrink-0 inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                        sections[sec.key]
                          ? "border-gray-300 dark:border-gray-600 bg-gray-100 dark:bg-gray-800 text-gray-900 dark:text-gray-100"
                          : "border-gray-200 dark:border-gray-800 text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-gray-200"
                      }`}
                    >
                      <span className={`h-1.5 w-1.5 rounded-full ${sec.dot}`} aria-hidden />
                      {sec.short}
                    </button>
                  ))}
                </nav>

                {sectionDefs.map((sec) => (
                  <CollapsibleSection
                    key={sec.key}
                    id={`section-${sec.key}`}
                    title={sec.title}
                    subtitle={sec.subtitle}
                    dotClass={sec.dot}
                    open={sections[sec.key]}
                    onToggle={() => toggleSection(sec.key)}
                    openLabel={isUS ? "Open" : "Buka"}
                    closeLabel={isUS ? "Close" : "Tutup"}
                    flush={sec.key === "index"}
                  >
                    {sec.render()}
                  </CollapsibleSection>
                ))}
              </>
            )}
          </div>
        ) : activeTab === "commodity" ? (
          <CommodityPage theme={params.theme} />
        ) : activeTab === "autotrade" ? (
          <AutotradePage key="MY" theme={params.theme} market="MY" />
        ) : activeTab === "autotrade_us" ? (
          <AutotradePage key="US" theme={params.theme} market="US" />
        ) : (
          /* ================================================================
              SECONDARY TAB: GOOGLE SHEETS & MONITORING TRACKER
             ================================================================ */
          <div className="w-full">
            {params.viewMode === "single" ? (
              <SingleView params={params} />
            ) : params.viewMode === "grid" ? (
              <GridView
                stocks={params.allStocks ?? []}
                period={params.period}
                timeframe={params.timeframe}
                secondaryTimeframe={params.secondaryTimeframe}
                isCombine={params.isCombineTimeframe}
                config={params.chartConfig}
                columns={params.gridColumns}
                theme={params.theme}
              />
            ) : params.activeTab === "monitoring" ? (
              <TableView
                selectedSheet={{ label: "Stock Monitoring (BigQuery)", url: "monitoring_db" }}
                worksheet="Active Watchlist"
              />
            ) : (
              <TableView
                selectedSheet={params.selectedSheet}
                worksheet={params.worksheet}
              />
            )}
          </div>
        )}
      </main>

      {/* BUTANG TOGGLE SCROLL MEMORY (UP / DOWN) */}
      {scrollMode !== "hidden" && (
        <button
          type="button"
          onClick={handleScrollToggle}
          className={`fixed bottom-6 right-6 z-50 p-3 rounded-full text-white shadow-xl hover:shadow-2xl transition-all duration-300 transform hover:scale-110 focus:outline-none flex items-center justify-center border border-white/20 ${
            scrollMode === "up"
              ? "bg-[#26A69A] hover:bg-[#208a80]"
              : "bg-indigo-600 hover:bg-indigo-700 animate-bounce"
          }`}
          aria-label={scrollMode === "up" ? "Scroll to top" : "Back to last position"}
          title={scrollMode === "up" ? "Naik ke atas" : "Kembali ke kedudukan terakhir"}
        >
          {scrollMode === "up" ? (
            <svg
              xmlns="http://www.w3.org/2000/svg"
              className="h-5 w-5"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth={2.5}
            >
              <path strokeLinecap="round" strokeLinejoin="round" d="M5 15l7-7 7 7" />
            </svg>
          ) : (
            <svg
              xmlns="http://www.w3.org/2000/svg"
              className="h-5 w-5"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth={2.5}
            >
              <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
            </svg>
          )}
        </button>
      )}
    </div>
  );
}