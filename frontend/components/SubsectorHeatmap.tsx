"use client";

import React, { useMemo } from "react";
import type { SubsectorHeatmapItem } from "@/lib/types";

interface Props {
  data: SubsectorHeatmapItem[];
  onSelectSubsector?: (subsectorId: number) => void;
  market?: "MY" | "US";
}

/**
 * Diverging scale (green up / red down) graded by magnitude, with a neutral
 * gray at 0. Previously -0.3% and -9% painted the same saturated red, so the
 * size of a move was invisible. Every step keeps white text at >= 4.5:1.
 */
const STEPS: { min: number; bg: string; label: string }[] = [
  { min: 3, bg: "#0e7a62", label: "≥ +3%" },
  { min: 1, bg: "#186453", label: "+1 – 3%" },
  { min: 0.25, bg: "#1d4f45", label: "+0.25 – 1%" },
  { min: 0.0001, bg: "#243b37", label: "0 – 0.25%" },
  { min: -0.0001, bg: "#374151", label: "0%" },
  { min: -0.25, bg: "#3d2a30", label: "0 – -0.25%" },
  { min: -1, bg: "#5e2633", label: "-0.25 – -1%" },
  { min: -3, bg: "#862438", label: "-1 – -3%" },
  { min: -Infinity, bg: "#b4233c", label: "≤ -3%" },
];

function stepFor(v: number) {
  if (v > 0) return STEPS.find((s) => s.min > 0 && v >= s.min) ?? STEPS[3];
  if (v === 0 || Math.abs(v) < 0.0001) return STEPS[4];
  return STEPS.slice(5).find((s) => v > s.min) ?? STEPS[STEPS.length - 1];
}

const fmt = (v: number) => `${v > 0 ? "+" : ""}${v.toFixed(2)}%`;

export function SubsectorHeatmap({ data, onSelectSubsector, market = "MY" }: Props) {
  const isUS = market === "US";

  // Sectors ordered by average 5D return (strongest first); tiles inside a
  // sector ordered the same way, so leaders and laggards are easy to scan.
  const sectors = useMemo(() => {
    if (!data) return [];
    const groups = data.reduce((acc, item) => {
      const sector = item.sector_name || (isUS ? "Other" : "Lain-lain");
      (acc[sector] ||= []).push({ ...item, return_5d: Number(item.return_5d) || 0 });
      return acc;
    }, {} as Record<string, SubsectorHeatmapItem[]>);

    return Object.entries(groups)
      .map(([name, items]) => {
        const sorted = [...items].sort((a, b) => b.return_5d - a.return_5d);
        const avg = sorted.reduce((s, i) => s + i.return_5d, 0) / (sorted.length || 1);
        return { name, items: sorted, avg };
      })
      .sort((a, b) => b.avg - a.avg);
  }, [data, isUS]);

  if (!data || data.length === 0) {
    return (
      <div className="p-8 text-center text-gray-400 text-sm">
        {isUS ? "No industry heatmap data found." : "Tiada data heatmap subsektor ditemui."}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Legend */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[11px] text-gray-500 dark:text-gray-400">
          {isUS
            ? "Colour = 5-day return. Sorted strongest first. Hover a tile for details."
            : "Warna = pulangan 5 hari. Disusun dari terkuat. Hover petak untuk butiran."}
        </p>
        <div className="flex items-center gap-0.5" aria-label="Legend">
          <span className="text-[10px] text-gray-500 dark:text-gray-400 mr-1 tabular-nums">-3%</span>
          {[...STEPS].reverse().map((s) => (
            <span
              key={s.label}
              title={s.label}
              className="h-3 w-5 first:rounded-l last:rounded-r"
              style={{ background: s.bg }}
            />
          ))}
          <span className="text-[10px] text-gray-500 dark:text-gray-400 ml-1 tabular-nums">+3%</span>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
        {sectors.map(({ name, items, avg }) => (
          <div
            key={name}
            className="p-3 rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-950 flex flex-col gap-2"
          >
            <div className="flex items-baseline justify-between gap-2 border-b border-gray-100 dark:border-gray-800 pb-1.5">
              <h3 className="text-xs font-bold uppercase tracking-wide text-gray-600 dark:text-gray-400 truncate">
                {name}
              </h3>
              <span
                className={`shrink-0 text-[11px] font-semibold tabular-nums ${
                  avg > 0 ? "text-[#26A69A]" : avg < 0 ? "text-[#EF5350]" : "text-gray-400"
                }`}
                title={isUS ? "Average 5D return" : "Purata pulangan 5H"}
              >
                {isUS ? "avg" : "purata"} {fmt(avg)}
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 content-start">
              {items.map((sub) => {
                const step = stepFor(sub.return_5d);
                const r20 = Number(sub.return_20d);
                const tip = [
                  sub.subsector_name,
                  `5D: ${fmt(sub.return_5d)}`,
                  !isNaN(r20) ? `20D: ${fmt(r20)}` : null,
                  `Score: ${sub.score}`,
                  `${sub.num_stocks} ${isUS ? "stocks" : "saham"}`,
                ]
                  .filter(Boolean)
                  .join("\n");
                return (
                  <button
                    key={sub.subsector_id}
                    type="button"
                    onClick={() => onSelectSubsector?.(sub.subsector_id)}
                    style={{ background: step.bg }}
                    className="min-h-[64px] p-2 rounded-md flex flex-col justify-between text-left text-white ring-inset hover:ring-2 hover:ring-white/40 transition-shadow"
                    title={tip}
                    aria-label={`${sub.subsector_name}, 5D ${fmt(sub.return_5d)}, ${sub.num_stocks} ${isUS ? "stocks" : "saham"}`}
                  >
                    <span className="text-[11px] font-semibold leading-tight line-clamp-2">
                      {sub.subsector_name}
                    </span>
                    <span className="flex items-end justify-between mt-1.5 gap-1">
                      <span className="text-[13px] font-bold tabular-nums">{fmt(sub.return_5d)}</span>
                      <span className="text-[10px] text-white/75 tabular-nums">
                        {sub.num_stocks} {isUS ? "stk" : "sh"}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
