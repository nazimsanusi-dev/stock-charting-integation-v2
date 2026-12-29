"use client";

import { useState, useEffect, useMemo } from "react";
import { api, MarketType } from "@/lib/api";
import type { SubsectorRank, ChartData, IndicatorData, SubsectorRotationRow } from "@/lib/types";
import { quadrantMeta } from "@/lib/rotation";
import dynamic from "next/dynamic";

const StockChart = dynamic(
  () => import("@/components/StockChart").then((mod) => mod.StockChart),
  {
    ssr: false,
    loading: () => (
      <div className="h-full min-h-[500px] flex items-center justify-center text-xs text-gray-400">
        <span className="w-3 h-3 border-2 border-teal-500 border-t-transparent rounded-full animate-spin" />  Memuatkan carta...
      </div>
    ),
  }
);

interface Props {
  data: SubsectorRank[];
  theme?: "light" | "dark";
  market?: MarketType;
  // Rotation + breadth (dari job enjin harian), dipadankan ikut nama subsektor
  rotation?: SubsectorRotationRow[];
  // Klik bilangan ENTRY/MONITOR: tapis senarai saham ke subsektor itu
  onFocusSubsector?: (name: string) => void;
}

type SortField =
  | "rank"
  | "subsector_name"
  | "status"
  | "score"
  | "return_5d"
  | "return_20d"
  | "close_index"
  | "num_stocks"
  | "delta_4w"
  | "quadrant_order"
  | "pct_above_ema50"
  | "setup_n";

type SortDirection = "asc" | "desc";

const DEFAULT_CHART_CONFIG = {
  emaPeriods: [5, 10, 20, 50, 100],
  showVolume: false,
  showRsi: false,
  showMacd: true,
  showCvd: false,
  showCmf: true,
};

function formatNum(val: any, decimals: number = 2): string {
  if (val === null || val === undefined || val === "") return "-";
  const num = typeof val === "number" ? val : parseFloat(val);
  return isNaN(num) ? "-" : num.toFixed(decimals);
}

function parseNum(val: any): number {
  if (val === null || val === undefined) return 0;
  const num = typeof val === "number" ? val : parseFloat(val);
  return isNaN(num) ? 0 : num;
}

function computeClientIndicators(ohlcv: any[]): IndicatorData {
  const emptyIndicators: IndicatorData = {
    ema: {},
    macd: [],
    macd_signal: [],
    macd_histogram: [],
    rsi: [],
    cvd: [],
    cmf: [],
  } as unknown as IndicatorData;

  if (!ohlcv || ohlcv.length === 0) return emptyIndicators;

  const closes = ohlcv.map((b) => Number(b.close || 0));
  const n = closes.length;

  const calcEMA = (period: number): (number | null)[] => {
    if (n < period) return new Array(n).fill(null);
    const k = 2 / (period + 1);
    const result: (number | null)[] = new Array(period - 1).fill(null);

    let sma = 0;
    for (let i = 0; i < period; i++) sma += closes[i];
    sma = sma / period;
    result.push(Number(sma.toFixed(4)));

    let current = sma;
    for (let i = period; i < n; i++) {
      current = closes[i] * k + current * (1 - k);
      result.push(Number(current.toFixed(4)));
    }
    return result;
  };

  const ema10 = calcEMA(10);
  const ema20 = calcEMA(20);
  const ema50 = calcEMA(50);
  const ema100 = calcEMA(100);

  const ema12 = calcEMA(12);
  const ema26 = calcEMA(26);

  const macdLine: (number | null)[] = [];
  for (let i = 0; i < n; i++) {
    if (ema12[i] !== null && ema26[i] !== null) {
      macdLine.push(Number(((ema12[i] as number) - (ema26[i] as number)).toFixed(4)));
    } else {
      macdLine.push(null);
    }
  }

  const validMacd = macdLine.filter((v): v is number => v !== null);
  const signalLine: (number | null)[] = new Array(n).fill(null);

  if (validMacd.length >= 9) {
    const k9 = 2 / (9 + 1);
    let sma9 = 0;
    for (let i = 0; i < 9; i++) sma9 += validMacd[i];
    sma9 = sma9 / 9;

    const firstValidIdx = macdLine.findIndex((v) => v !== null);
    const firstSignalIdx = firstValidIdx + 8;
    signalLine[firstSignalIdx] = Number(sma9.toFixed(4));

    let currentSig = sma9;
    for (let i = firstSignalIdx + 1; i < n; i++) {
      const macdVal = macdLine[i];
      if (macdVal !== null) {
        currentSig = macdVal * k9 + currentSig * (1 - k9);
        signalLine[i] = Number(currentSig.toFixed(4));
      }
    }
  }

  const macdHist: (number | null)[] = [];
  for (let i = 0; i < n; i++) {
    if (macdLine[i] !== null && signalLine[i] !== null) {
      macdHist.push(Number(((macdLine[i] as number) - (signalLine[i] as number)).toFixed(4)));
    } else {
      macdHist.push(null);
    }
  }

  return {
    ema: {
      "10": ema10,
      "20": ema20,
      "50": ema50,
      "100": ema100,
    },
    macd: macdLine,
    macd_signal: signalLine,
    macd_histogram: macdHist,
    rsi: [],
    cvd: [],
    cmf: [],
  } as unknown as IndicatorData;
}

export function RankingTable({ data, theme = "dark", market = "MY", rotation = [], onFocusSubsector }: Props) {
  const rotByName = useMemo(() => {
    const m = new Map<string, SubsectorRotationRow>();
    for (const r of rotation) m.set((r.subsector_name || "").trim(), r);
    return m;
  }, [rotation]);
  const hasRotation = rotation.length > 0;
  const [selectedSubsector, setSelectedSubsector] = useState<SubsectorRank | null>(null);
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [currentPage, setCurrentPage] = useState<number>(1);
  const pageSize = 12;

  // Sorting State
  const [sortField, setSortField] = useState<SortField | null>(null);
  const [sortDirection, setSortDirection] = useState<SortDirection>("asc");

  const [chartData, setChartData] = useState<ChartData | null>(null);
  const [chartLoading, setChartLoading] = useState<boolean>(false);
  const [chartError, setChartError] = useState<string | null>(null);

  // Set default selection when data changes
  useEffect(() => {
    if (data && data.length > 0) {
      setSelectedSubsector(data[0]);
    } else {
      setSelectedSubsector(null);
    }
    setCurrentPage(1);
  }, [data, market]);

  useEffect(() => {
    if (!selectedSubsector) return;

    let isMounted = true;
    setChartLoading(true);
    setChartError(null);

    api
      .subsectorSingleOHLC(selectedSubsector.subsector_id, market)
      .then((res: any) => {
        if (!isMounted) return;

        const rawBars = Array.isArray(res) ? res : res.ohlcv || [];
        const formattedOhlcv = rawBars.map((b: any) => ({
          time: b.date || b.time,
          open: Number(b.open),
          high: Number(b.high),
          low: Number(b.low),
          close: Number(b.close),
          volume: Number(b.volume || 0),
        }));

        const calculatedIndicators = computeClientIndicators(formattedOhlcv);

        setChartData({
          ticker: selectedSubsector.subsector_name,
          ohlcv: formattedOhlcv,
          indicators: calculatedIndicators,
        });
      })
      .catch((err) => {
        if (isMounted) {
          console.error("Gagal memuatkan carta subsektor:", err);
          setChartError("Gagal memuatkan data carta.");
          setChartData(null);
        }
      })
      .finally(() => {
        if (isMounted) setChartLoading(false);
      });

    return () => {
      isMounted = false;
    };
  }, [selectedSubsector, market]);

  const handleSort = (field: SortField) => {
    if (sortField === field) {
      if (sortDirection === "asc") {
        setSortDirection("desc");
      } else {
        setSortField(null);
        setSortDirection("asc");
      }
    } else {
      setSortField(field);
      setSortDirection(field === "rank" || field === "quadrant_order" ? "asc" : "desc");
    }
    setCurrentPage(1);
  };

  const processedData = useMemo(() => {
    let result = (data || []).map((item) => {
      const r = rotByName.get((item.subsector_name || "").trim());
      return {
        ...item,
        _rot: r,
        delta_4w: r?.delta_4w ?? null,
        quadrant_order: quadrantMeta(r?.quadrant)?.order ?? 9,
        pct_above_ema50: r?.pct_above_ema50 ?? null,
        setup_n: r ? (r.n_entry ?? 0) * 100 + (r.n_monitor ?? 0) : null,
      };
    }).filter((item) =>
      (item?.subsector_name || "")
        .toLowerCase()
        .includes(searchQuery.trim().toLowerCase())
    );

    if (sortField) {
      result = [...result].sort((a: any, b: any) => {
        let valA = a[sortField];
        let valB = b[sortField];

        if (
          [
            "rank",
            "score",
            "return_5d",
            "return_20d",
            "close_index",
            "num_stocks",
            "delta_4w",
            "quadrant_order",
            "pct_above_ema50",
            "setup_n",
          ].includes(sortField)
        ) {
          valA = parseNum(valA);
          valB = parseNum(valB);
        } else {
          valA = String(valA || "").toLowerCase();
          valB = String(valB || "").toLowerCase();
        }

        if (valA < valB) return sortDirection === "asc" ? -1 : 1;
        if (valA > valB) return sortDirection === "asc" ? 1 : -1;
        return 0;
      });
    }

    return result;
  }, [data, searchQuery, sortField, sortDirection, rotByName]);

  const totalPages = Math.ceil(processedData.length / pageSize) || 1;
  const startIndex = (currentPage - 1) * pageSize;
  const paginatedData = processedData.slice(startIndex, startIndex + pageSize);

  const renderSortIndicator = (field: SortField) => {
    if (sortField !== field) {
      return <span className="text-gray-400 dark:text-gray-600 ml-1">↕</span>;
    }
    return (
      <span className="text-blue-500 font-bold ml-1">
        {sortDirection === "asc" ? "▲" : "▼"}
      </span>
    );
  };

  return (
    <div className="space-y-4">
      {/* Search & Sort Controls Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-gray-100/60 dark:bg-gray-800/40 p-2.5 rounded-xl border border-gray-200 dark:border-gray-800">
        <div className="flex items-center gap-2">
          <input
            type="text"
            placeholder={
              market === "US"
                ? "Find US industry name..."
                : "Cari nama subsektor..."
            }
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              setCurrentPage(1);
            }}
            className="text-xs py-1.5 px-3 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-800 dark:text-gray-100 placeholder-gray-400 focus:outline-none focus:ring-1 focus:ring-blue-500 w-48 sm:w-64"
          />
          <span className="text-xs text-gray-500 dark:text-gray-400">
            {market === "US" ? "Total" : "Jumlah"} {processedData.length}{" "}
            {market === "US" ? "industry" : "subsektor"}
          </span>
        </div>

        {sortField && (
          <button
            type="button"
            onClick={() => {
              setSortField(null);
              setSortDirection("asc");
            }}
            className="text-xs text-gray-500 hover:text-gray-700 dark:hover:text-gray-300 underline"
          >
            Reset Susunan
          </button>
        )}
      </div>

      {/* 2-Column Split View */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        {/* Bahagian Kiri: Jadual Ranking */}
        <div className="xl:col-span-6 flex flex-col space-y-2">
          <div className="overflow-hidden rounded-xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900/40 shadow-sm">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs whitespace-nowrap">
                <thead className="bg-gray-100 dark:bg-gray-800/80 text-gray-600 dark:text-gray-400 uppercase tracking-wider font-semibold border-b border-gray-200 dark:border-gray-800 select-none">
                  <tr>
                    <th
                      onClick={() => handleSort("rank")}
                      className="py-2.5 px-3 text-center cursor-pointer hover:bg-gray-200 dark:hover:bg-gray-700/60 transition-colors"
                    >
                      Rank {renderSortIndicator("rank")}
                    </th>
                    <th
                      onClick={() => handleSort("subsector_name")}
                      className="py-2.5 px-3 text-left cursor-pointer hover:bg-gray-200 dark:hover:bg-gray-700/60 transition-colors"
                    >
                      {market === "US" ? "Industri" : "Subsektor"}{" "}
                      {renderSortIndicator("subsector_name")}
                    </th>
                    <th
                      onClick={() => handleSort("status")}
                      className="py-2.5 px-3 text-center cursor-pointer hover:bg-gray-200 dark:hover:bg-gray-700/60 transition-colors"
                    >
                      Status {renderSortIndicator("status")}
                    </th>
                    <th
                      onClick={() => handleSort("score")}
                      className="py-2.5 px-3 text-right cursor-pointer hover:bg-gray-200 dark:hover:bg-gray-700/60 transition-colors"
                    >
                      Score {renderSortIndicator("score")}
                    </th>
                    {hasRotation && (
                      <>
                        <th onClick={() => handleSort("delta_4w")} title="Perubahan kedudukan dalam 4 minggu (+ = naik tangga)"
                          className="py-2.5 px-3 text-right cursor-pointer hover:bg-gray-200 dark:hover:bg-gray-700/60 transition-colors">
                          Δ1M {renderSortIndicator("delta_4w")}
                        </th>
                        <th onClick={() => handleSort("quadrant_order")} title="Kuadran rotation berbanding indeks (RRG)"
                          className="py-2.5 px-3 text-left cursor-pointer hover:bg-gray-200 dark:hover:bg-gray-700/60 transition-colors">
                          {market === "US" ? "Phase" : "Fasa"} {renderSortIndicator("quadrant_order")}
                        </th>
                        <th onClick={() => handleSort("pct_above_ema50")} title="% saham dalam subsektor yang berada di atas EMA50"
                          className="py-2.5 px-3 text-right cursor-pointer hover:bg-gray-200 dark:hover:bg-gray-700/60 transition-colors">
                          Breadth {renderSortIndicator("pct_above_ema50")}
                        </th>
                        <th onClick={() => handleSort("setup_n")} title="Bilangan saham ENTRY (E) dan MONITOR (M) dari enjin setup. Klik untuk tapis senarai saham."
                          className="py-2.5 px-3 text-right cursor-pointer hover:bg-gray-200 dark:hover:bg-gray-700/60 transition-colors">
                          Setup {renderSortIndicator("setup_n")}
                        </th>
                      </>
                    )}
                    <th
                      onClick={() => handleSort("return_5d")}
                      className="py-2.5 px-3 text-right cursor-pointer hover:bg-gray-200 dark:hover:bg-gray-700/60 transition-colors"
                    >
                      5D % {renderSortIndicator("return_5d")}
                    </th>
                    <th
                      onClick={() => handleSort("return_20d")}
                      className="py-2.5 px-3 text-right cursor-pointer hover:bg-gray-200 dark:hover:bg-gray-700/60 transition-colors"
                    >
                      20D % {renderSortIndicator("return_20d")}
                    </th>
                    {!hasRotation && <th
                      onClick={() => handleSort("close_index")}
                      className="py-2.5 px-3 text-right cursor-pointer hover:bg-gray-200 dark:hover:bg-gray-700/60 transition-colors"
                    >
                      Close {renderSortIndicator("close_index")}
                    </th>}
                    <th
                      onClick={() => handleSort("num_stocks")}
                      className="py-2.5 px-3 text-right cursor-pointer hover:bg-gray-200 dark:hover:bg-gray-700/60 transition-colors"
                    >
                      Saham {renderSortIndicator("num_stocks")}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-200 dark:divide-gray-800/60">
                  {paginatedData.map((item) => {
                    const isSelected =
                      selectedSubsector?.subsector_id === item.subsector_id;
                    const r5d = parseNum(item.return_5d);
                    const r20d = parseNum(item.return_20d);
                    const is5dPos = r5d >= 0;
                    const is20dPos = r20d >= 0;

                    return (
                      <tr
                        key={item.subsector_id}
                        onClick={() => setSelectedSubsector(item)}
                        className={`cursor-pointer transition-colors ${
                          isSelected
                            ? "bg-blue-500/15 dark:bg-blue-500/20 font-semibold"
                            : "hover:bg-gray-100/70 dark:hover:bg-gray-800/50"
                        }`}
                      >
                        <td className="py-2.5 px-3 text-center font-bold">
                          <span
                            className={`inline-block px-1.5 py-0.5 rounded text-[10px] ${
                              item.rank <= 3
                                ? "bg-amber-500 text-white font-black"
                                : item.rank <= 10
                                ? "bg-blue-500/20 text-blue-600 dark:text-blue-400 font-bold"
                                : "text-gray-500"
                            }`}
                          >
                            #{item.rank}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 font-medium text-gray-900 dark:text-gray-100 whitespace-normal min-w-[130px] leading-snug">
                          {isSelected && (
                            <span className="text-blue-500 mr-1">▶</span>
                          )}
                          {item.subsector_name}
                        </td>
                        <td className="py-2 px-2 max-w-[170px]" title={item.status || ""}>
                          {/* Status panjang (cth "SUPER BULLISH (...) | MACD ...") dipecah jadi
                              cip yang dibalut, supaya lajur skor & pulangan kekal kelihatan */}
                          <span className="flex flex-wrap gap-1">
                            {(item.status || "-")
                              .split("|")
                              .map((part) => part.trim())
                              .filter(Boolean)
                              .map((part) => {
                                const up = part.toUpperCase();
                                const tone = up.includes("BEAR")
                                  ? "bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/30"
                                  : up.includes("BULL")
                                  ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30"
                                  : "bg-gray-500/10 text-gray-500 dark:text-gray-400 border-gray-500/20";
                                return (
                                  <span
                                    key={part}
                                    className={`max-w-full truncate px-1.5 py-0.5 rounded border text-[10px] font-semibold ${tone}`}
                                  >
                                    {part}
                                  </span>
                                );
                              })}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-bold text-gray-800 dark:text-gray-200">
                          {formatNum(item.score)}
                        </td>
                        {hasRotation && (() => {
                          const r = (item as any)._rot as SubsectorRotationRow | undefined;
                          const qm = quadrantMeta(r?.quadrant);
                          const d = r?.delta_4w;
                          const b = r?.pct_above_ema50;
                          return (
                            <>
                              <td className={`py-2.5 px-3 text-right font-mono font-bold ${d == null || d === 0 ? "text-gray-400" : d > 0 ? "text-emerald-500" : "text-rose-500"}`}
                                title={r ? `Kedudukan dikira semula: #${r.rank_4w ?? "-"} → #${r.rank_calc ?? "-"} (4 minggu); 1 minggu: ${r.delta_1w ?? 0}` : ""}>
                                {d == null ? "–" : d === 0 ? "0" : `${d > 0 ? "▲" : "▼"}${Math.abs(d)}`}
                              </td>
                              <td className="py-2 px-3" title={qm ? `${qm.hint}${r?.quadrant_1w && r.quadrant_1w !== r.quadrant ? ` (minggu lalu: ${r.quadrant_1w})` : ""}` : ""}>
                                {qm ? (
                                  <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-bold ${qm.badge}`}>
                                    {qm.label}{r?.quadrant_1w && r.quadrant_1w !== r.quadrant ? " •" : ""}
                                  </span>
                                ) : "–"}
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono"
                                title={r ? `Atas SMA200: ${Math.round((r.pct_above_sma200 ?? 0) * 100)}% · dekat paras tertinggi 52m: ${Math.round((r.pct_near_high ?? 0) * 100)}% · ${r.n_stocks ?? 0} saham` : ""}>
                                {b == null ? "–" : (
                                  <span className={b >= 0.6 ? "text-emerald-500" : b >= 0.4 ? "text-amber-500" : "text-rose-500"}>{Math.round(b * 100)}%</span>
                                )}
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono">
                                {r && ((r.n_entry ?? 0) > 0 || (r.n_monitor ?? 0) > 0) ? (
                                  <button type="button"
                                    onClick={(e) => { e.stopPropagation(); onFocusSubsector?.(item.subsector_name); }}
                                    className="hover:underline" title="Tapis senarai saham ke subsektor ini">
                                    <span className="text-emerald-500 font-bold">{r.n_entry ?? 0}E</span>{" "}
                                    <span className="text-amber-500 font-bold">{r.n_monitor ?? 0}M</span>
                                  </button>
                                ) : <span className="text-gray-400">–</span>}
                              </td>
                            </>
                          );
                        })()}
                        <td
                          className={`py-2.5 px-3 text-right font-mono font-medium ${
                            is5dPos ? "text-emerald-500" : "text-rose-500"
                          }`}
                        >
                          {item.return_5d !== undefined &&
                          item.return_5d !== null
                            ? `${is5dPos ? "+" : ""}${formatNum(
                                item.return_5d
                              )}%`
                            : "-"}
                        </td>
                        <td
                          className={`py-2.5 px-3 text-right font-mono ${
                            is20dPos ? "text-emerald-500" : "text-rose-500"
                          }`}
                        >
                          {item.return_20d !== undefined &&
                          item.return_20d !== null
                            ? `${is20dPos ? "+" : ""}${formatNum(
                                item.return_20d
                              )}%`
                            : "-"}
                        </td>
                        {!hasRotation && <td className="py-2.5 px-3 text-right font-mono text-gray-600 dark:text-gray-300">
                          {formatNum(item.close_index)}
                        </td>}
                        <td className="py-2.5 px-3 text-right font-mono text-gray-500 dark:text-gray-400">
                          {item.num_stocks ?? "-"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Pagination */}
            {processedData.length > pageSize && (
              <div className="flex items-center justify-between px-3 py-2 bg-gray-50 dark:bg-gray-900/90 border-t border-gray-200 dark:border-gray-800 text-[11px] text-gray-500 dark:text-gray-400">
                <div>
                  {startIndex + 1}–
                  {Math.min(startIndex + pageSize, processedData.length)} dari{" "}
                  {processedData.length} {market === "US" ? "industri" : "subsektor"}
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
                    onClick={() =>
                      setCurrentPage((p) => Math.min(totalPages, p + 1))
                    }
                    disabled={currentPage === totalPages}
                    className="px-2 py-0.5 rounded border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    Next ▶
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Bahagian Kanan: Carta Indeks Subsektor */}
        <div className="xl:col-span-6 flex flex-col bg-white dark:bg-[#121722] border border-gray-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-sm min-h-[580px]">
          {selectedSubsector ? (
            <>
              <div className="p-3 bg-gray-50 dark:bg-slate-900/70 border-b border-gray-200 dark:border-slate-800 flex items-center justify-between">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="px-1.5 py-0.5 rounded bg-blue-500/10 text-blue-600 dark:text-blue-400 font-bold text-xs">
                      #{selectedSubsector.rank}
                    </span>
                    <h3 className="text-sm font-bold text-gray-900 dark:text-gray-100">
                      {selectedSubsector.subsector_name}
                    </h3>
                  </div>
                  <div className="flex items-center gap-2 text-xs text-gray-500 dark:text-slate-400 mt-0.5">
                    <span>
                      Score:{" "}
                      <strong className="text-gray-800 dark:text-gray-200">
                        {formatNum(selectedSubsector.score)}
                      </strong>
                    </span>
                    <span>•</span>
                    <span>
                      Close:{" "}
                      <strong className="text-gray-800 dark:text-gray-200">
                        {formatNum(selectedSubsector.close_index)}
                      </strong>
                    </span>
                    <span>•</span>
                    <span>{selectedSubsector.num_stocks ?? 0} saham</span>
                  </div>
                </div>

                {/* Legend Mini Penunjuk Changes (5D & 20D) */}
                <div className="flex items-center gap-3 text-[11px] font-mono">
                  <span>
                    5D:{" "}
                    <strong
                      className={
                        parseNum(selectedSubsector.return_5d) >= 0
                          ? "text-emerald-500"
                          : "text-rose-500"
                      }
                    >
                      {parseNum(selectedSubsector.return_5d) >= 0 ? "+" : ""}
                      {formatNum(selectedSubsector.return_5d)}%
                    </strong>
                  </span>

                  <span className="text-gray-300 dark:text-gray-700">•</span>

                  <span>
                    20D:{" "}
                    <strong
                      className={
                        parseNum(selectedSubsector.return_20d) >= 0
                          ? "text-emerald-500"
                          : "text-rose-500"
                      }
                    >
                      {parseNum(selectedSubsector.return_20d) >= 0 ? "+" : ""}
                      {formatNum(selectedSubsector.return_20d)}%
                    </strong>
                  </span>
                </div>
              </div>

              <div className="flex-1 p-2 min-h-[520px]">
                {chartLoading ? (
                  <div className="h-full flex items-center justify-center text-xs text-gray-400">
                    <span className="w-3 h-3 border-2 border-teal-500 border-t-transparent rounded-full animate-spin" />{" "}
                    Memuatkan carta indeks...
                  </div>
                ) : chartError ? (
                  <div className="h-full flex items-center justify-center text-xs text-rose-500">
                    {chartError}
                  </div>
                ) : chartData ? (
                  <StockChart
                    data={chartData}
                    ticker={selectedSubsector.subsector_name}
                    config={DEFAULT_CHART_CONFIG}
                    theme={theme}
                  />
                ) : (
                  <div className="h-full flex items-center justify-center text-xs text-gray-400">
                    Tiada data carta didapati.
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="h-full min-h-[450px] flex items-center justify-center text-xs text-gray-400 p-8 text-center">
              Pilih mana-mana baris di sebelah kiri untuk melihat carta.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}