"use client";

import { useState } from "react";
import { StockChart } from "@/components/StockChart";
import { useChartData } from "@/hooks/useChartData";
import type { MarketType } from "@/lib/api";

interface IndexChartProps {
  market: MarketType;
  theme?: "light" | "dark";
}

const MY_INDEX = [
  { name: "FTSE Bursa Malaysia KLCI", ticker: "^KLSE" },
];

const US_INDEXES = [
  { name: "NASDAQ Composite", ticker: "^IXIC" },
  { name: "Dow Jones Industrial Average", ticker: "^DJI" },
  { name: "S&P 500 Index", ticker: "^GSPC" },
];

const CHART_CONFIG = {
  emaPeriods: [10, 20, 50, 200],
  showVolume: true,
  showRsi: false,
  showMacd: true,
  showCvd: false,
  showCmf: false,
};

function SingleIndexCard({
  item,
  period,
  interval,
  theme,
}: {
  item: { name: string; ticker: string };
  period: string;
  interval: string;
  theme: "light" | "dark";
}) {
  const { data, loading, error, refetch } = useChartData(
    item.ticker,
    period,
    interval,
    CHART_CONFIG.emaPeriods
  );

  return (
    <div className="flex flex-col border border-gray-200 dark:border-gray-800 rounded-xl bg-white dark:bg-[#121722] overflow-hidden shadow-xs h-[480px]">
      {/* Header Kad */}
      <div className="flex items-center justify-between px-3 py-2 bg-gray-50/80 dark:bg-[#18202f] border-b border-gray-200 dark:border-gray-800 shrink-0">
        <div className="flex items-center gap-2">
          <span className="text-xs font-bold text-gray-900 dark:text-gray-100 truncate">
            {item.name}
          </span>
          <span className="font-mono text-xs font-bold text-amber-500">
            {item.ticker}
          </span>
        </div>
        <span className="text-[10px] font-mono font-semibold px-2 py-0.5 rounded bg-teal-500/10 text-teal-600 dark:text-teal-400 border border-teal-500/30">
          {interval.toUpperCase()}
        </span>
      </div>

      {/* Badan Carta */}
      <div className="flex-1 min-h-0 w-full p-1 relative">
        {loading ? (
          <div className="h-full flex items-center justify-center text-xs text-gray-400">
            <span className="w-3 h-3 border-2 border-teal-500 border-t-transparent rounded-full animate-spin" />  Memuatkan carta {item.name}...
          </div>
        ) : error ? (
          <div className="h-full flex flex-col items-center justify-center p-4 text-center space-y-2">
            <p className="text-xs text-rose-500">Data carta tidak tersedia ({item.ticker})</p>
            <button
              type="button"
              onClick={refetch}
              className="px-2.5 py-1 bg-rose-600 hover:bg-rose-700 text-white rounded text-[11px]"
            >
              🔄 Cuba Semula
            </button>
          </div>
        ) : data ? (
          <StockChart
            data={data}
            ticker={item.ticker}
            config={CHART_CONFIG}
            theme={theme}
          />
        ) : (
          <div className="h-full flex items-center justify-center text-xs text-gray-400">
            Tiada data didapati.
          </div>
        )}
      </div>
    </div>
  );
}

export function IndexChart({ market, theme = "dark" }: IndexChartProps) {
  const [interval, setInterval] = useState<"1d" | "1wk">("1d");
  const period = "2y";

  const indexes = market === "US" ? US_INDEXES : MY_INDEX;

  return (
    <div className="p-3 space-y-3">
      {/* Timeframe Bar */}
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-gray-500 dark:text-gray-400">
          {market === "US" ? "Major US Indices Overview" : "Indeks Utama Bursa Malaysia"}
        </span>

        <div className="inline-flex items-center rounded-lg bg-gray-100 dark:bg-gray-800 p-0.5 border border-gray-200 dark:border-gray-700">
          <button
            type="button"
            onClick={() => setInterval("1d")}
            className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-all ${
              interval === "1d"
                ? "bg-[#26A69A] text-white shadow-xs"
                : "text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white"
            }`}
          >
            Daily (1D)
          </button>
          <button
            type="button"
            onClick={() => setInterval("1wk")}
            className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-all ${
              interval === "1wk"
                ? "bg-[#26A69A] text-white shadow-xs"
                : "text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white"
            }`}
          >
            Weekly (1W)
          </button>
        </div>
      </div>

      {/* Senarai Kad Carta */}
      <div
        className={`grid gap-4 w-full ${
          market === "US" ? "grid-cols-1 md:grid-cols-2 xl:grid-cols-3" : "grid-cols-1"
        }`}
      >
        {indexes.map((idx) => (
          <SingleIndexCard
            key={idx.ticker}
            item={idx}
            period={period}
            interval={interval}
            theme={theme}
          />
        ))}
      </div>
    </div>
  );
}