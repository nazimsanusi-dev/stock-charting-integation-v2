"use client";

import { useMemo } from "react";
import type { SubsectorHeatmapItem, SubsectorRank } from "@/lib/types";
import type { MarketType } from "@/lib/api";

interface Props {
  market: MarketType;
  ranks: SubsectorRank[];
  heatmap: SubsectorHeatmapItem[];
}

const fmtPct = (v: number) => `${v > 0 ? "+" : ""}${v.toFixed(2)}%`;

/**
 * At-a-glance strip shown above the collapsible sections, so the page says
 * something useful before the user opens anything.
 */
export function MarketSummary({ market, ranks, heatmap }: Props) {
  const isUS = market === "US";
  const t = isUS
    ? {
        date: "Data date",
        breadth: "Industries up / down (5D)",
        best: "Strongest (5D)",
        worst: "Weakest (5D)",
        stocks: "Stocks covered",
        industries: "industries",
        up: "up",
        down: "down",
      }
    : {
        date: "Tarikh data",
        breadth: "Subsektor naik / turun (5H)",
        best: "Terkuat (5H)",
        worst: "Terlemah (5H)",
        stocks: "Saham diliputi",
        industries: "subsektor",
        up: "naik",
        down: "turun",
      };

  const stats = useMemo(() => {
    const items = (heatmap || []).filter((h) => typeof h?.return_5d === "number" || h?.return_5d);
    const vals = items.map((h) => ({ ...h, r5: Number(h.return_5d) })).filter((h) => !isNaN(h.r5));
    const up = vals.filter((h) => h.r5 > 0).length;
    const down = vals.filter((h) => h.r5 < 0).length;
    const flat = vals.length - up - down;
    const sorted = [...vals].sort((a, b) => b.r5 - a.r5);
    const stocks = vals.reduce((s, h) => s + (Number(h.num_stocks) || 0), 0);
    const date = ranks?.[0]?.date ? String(ranks[0].date) : null;
    return { up, down, flat, total: vals.length, best: sorted[0], worst: sorted[sorted.length - 1], stocks, date };
  }, [heatmap, ranks]);

  if (!stats.total) return null;

  const upPct = (stats.up / stats.total) * 100;
  const downPct = (stats.down / stats.total) * 100;

  return (
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3" role="region" aria-label={t.breadth}>
      {/* Breadth */}
      <div className="col-span-2 lg:col-span-1 rounded-xl border border-gray-200 dark:border-gray-800 bg-gray-50 dark:bg-gray-900 p-3.5">
        <p className="text-[11px] font-medium text-gray-500 dark:text-gray-400">{t.breadth}</p>
        <p className="mt-1 text-xl font-bold tabular-nums text-gray-900 dark:text-gray-100">
          <span className="text-[#26A69A]">{stats.up}</span>
          <span className="text-gray-400 dark:text-gray-600 mx-1">/</span>
          <span className="text-[#EF5350]">{stats.down}</span>
          <span className="ml-1.5 text-xs font-normal text-gray-500 dark:text-gray-400">
            {t.industries}
          </span>
        </p>
        <div
          className="mt-2 flex h-1.5 w-full gap-0.5 overflow-hidden rounded-full bg-gray-200 dark:bg-gray-800"
          aria-label={`${stats.up} ${t.up}, ${stats.down} ${t.down}`}
        >
          <span className="h-full rounded-l-full bg-[#26A69A]" style={{ width: `${upPct}%` }} />
          <span className="h-full flex-1 bg-gray-400/40" />
          <span className="h-full rounded-r-full bg-[#EF5350]" style={{ width: `${downPct}%` }} />
        </div>
      </div>

      {/* Strongest */}
      <StatTile
        label={t.best}
        value={stats.best?.subsector_name ?? "-"}
        delta={stats.best ? fmtPct(stats.best.r5) : undefined}
        positive={(stats.best?.r5 ?? 0) >= 0}
      />

      {/* Weakest */}
      <StatTile
        label={t.worst}
        value={stats.worst?.subsector_name ?? "-"}
        delta={stats.worst ? fmtPct(stats.worst.r5) : undefined}
        positive={(stats.worst?.r5 ?? 0) >= 0}
      />

      {/* Coverage + date */}
      <div className="col-span-2 lg:col-span-1 rounded-xl border border-gray-200 dark:border-gray-800 bg-gray-50 dark:bg-gray-900 p-3.5">
        <p className="text-[11px] font-medium text-gray-500 dark:text-gray-400">{t.stocks}</p>
        <p className="mt-1 text-xl font-bold tabular-nums text-gray-900 dark:text-gray-100">
          {stats.stocks.toLocaleString()}
        </p>
        {stats.date && (
          <p className="mt-1 text-[11px] text-gray-500 dark:text-gray-400">
            {t.date}: <span className="font-mono text-gray-700 dark:text-gray-300">{stats.date}</span>
          </p>
        )}
      </div>
    </div>
  );
}

function StatTile({
  label,
  value,
  delta,
  positive,
}: {
  label: string;
  value: string;
  delta?: string;
  positive: boolean;
}) {
  return (
    <div className="rounded-xl border border-gray-200 dark:border-gray-800 bg-gray-50 dark:bg-gray-900 p-3.5 min-w-0">
      <p className="text-[11px] font-medium text-gray-500 dark:text-gray-400">{label}</p>
      <p className="mt-1 text-sm font-semibold text-gray-900 dark:text-gray-100 truncate" title={value}>
        {value}
      </p>
      {delta && (
        <p
          className={`mt-0.5 text-lg font-bold tabular-nums ${
            positive ? "text-[#26A69A]" : "text-[#EF5350]"
          }`}
        >
          {positive ? "▲" : "▼"} {delta}
        </p>
      )}
    </div>
  );
}
