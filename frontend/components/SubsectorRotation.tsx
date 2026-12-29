"use client";

import { useMemo, useState } from "react";
import type { MarketType } from "@/lib/api";
import type { RotationQuadrant, SubsectorRotationRow } from "@/lib/types";
import { QUADRANT_META, quadrantMeta } from "@/lib/rotation";

interface Props {
  rows: SubsectorRotationRow[];
  market?: MarketType;
  loading?: boolean;
  onFocusSubsector?: (name: string) => void;
}

const pct = (v: number | null | undefined, d = 1) => (v == null || isNaN(v) ? "–" : `${v > 0 ? "+" : ""}${(v * 100).toFixed(d)}%`);
const QUADS = ["Leading", "Improving", "Weakening", "Lagging"] as const;

/* ───────────────────────── RRG scatter (SVG) ───────────────────────── */
function RRGChart({ rows, tailWeeks, visible, onFocus, us, allTails }: {
  rows: SubsectorRotationRow[]; tailWeeks: number; visible: Set<string>; onFocus?: (n: string) => void; us: boolean; allTails: boolean;
}) {
  const [hover, setHover] = useState<string | null>(null);
  const W = 560, H = 420, P = 36;
  const pts = rows.filter((r) => r.rs_ratio != null && r.rs_mom != null && visible.has(r.quadrant));
  // Skala simetri di sekeliling 100, ikut ~90% titik semasa (bukan yang paling ekstrem) supaya
  // kelompok di tengah tidak terhimpit; titik/ekor di luar dipotong di tepi carta
  const q90 = (v: number[]) => { const a = [...v].sort((x, y) => x - y); return a.length ? a[Math.floor(0.9 * (a.length - 1))] : 1; };
  const spanX = Math.max(1.2, q90(pts.map((r) => Math.abs(r.rs_ratio! - 100))) * 1.35);
  const spanY = Math.max(0.8, q90(pts.map((r) => Math.abs(r.rs_mom! - 100))) * 1.35);
  const clampX = (x: number) => Math.max(100 - spanX, Math.min(100 + spanX, x));
  const clampY = (y: number) => Math.max(100 - spanY, Math.min(100 + spanY, y));
  const sx = (x: number) => P + ((clampX(x) - (100 - spanX)) / (2 * spanX)) * (W - 2 * P);
  const sy = (y: number) => H - P - ((clampY(y) - (100 - spanY)) / (2 * spanY)) * (H - 2 * P);
  const cx = sx(100), cy = sy(100);
  const hovered = pts.find((r) => r.subsector_name === hover);
  // Label hanya untuk subsektor yang paling jauh dari tengah (elak bertindih), ditambah yang di-hover
  const labelled = new Set(
    [...pts].sort((a, b) => Math.hypot(b.rs_ratio! - 100, b.rs_mom! - 100) - Math.hypot(a.rs_ratio! - 100, a.rs_mom! - 100)).slice(0, 8).map((r) => r.subsector_name)
  );

  return (
    <div className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto select-none" role="img" aria-label="Peta rotation subsektor">
        {/* kuadran */}
        <rect x={cx} y={P} width={W - P - cx} height={cy - P} fill={QUADRANT_META.Leading.color} opacity={0.07} />
        <rect x={P} y={P} width={cx - P} height={cy - P} fill={QUADRANT_META.Improving.color} opacity={0.07} />
        <rect x={cx} y={cy} width={W - P - cx} height={H - P - cy} fill={QUADRANT_META.Weakening.color} opacity={0.07} />
        <rect x={P} y={cy} width={cx - P} height={H - P - cy} fill={QUADRANT_META.Lagging.color} opacity={0.07} />
        <line x1={cx} y1={P} x2={cx} y2={H - P} stroke="currentColor" className="text-gray-400 dark:text-gray-600" strokeDasharray="3 3" />
        <line x1={P} y1={cy} x2={W - P} y2={cy} stroke="currentColor" className="text-gray-400 dark:text-gray-600" strokeDasharray="3 3" />
        {([["Improving", P + 6, P + 14, "start"], ["Leading", W - P - 6, P + 14, "end"], ["Lagging", P + 6, H - P - 6, "start"], ["Weakening", W - P - 6, H - P - 6, "end"]] as const).map(([q, x, y, a]) => (
          <text key={q} x={x} y={y} textAnchor={a} fontSize={11} fontWeight={700} fill={QUADRANT_META[q].color}>{q}</text>
        ))}
        <text x={W / 2} y={H - 8} textAnchor="middle" fontSize={10} className="fill-gray-500">Kekuatan relatif berbanding {us ? "SPY" : "KLCI"} →</text>
        <text x={12} y={H / 2} textAnchor="middle" fontSize={10} className="fill-gray-500" transform={`rotate(-90 12 ${H / 2})`}>Momentum kekuatan →</text>

        {pts.map((r) => {
          const qm = quadrantMeta(r.quadrant)!;
          const tail = [...r.tail.slice(-(tailWeeks + 1)), [r.rs_ratio!, r.rs_mom!]] as [number, number][];
          const isH = hover === r.subsector_name;
          const dim = hover && !isH;
          return (
            <g key={r.subsector_id} opacity={dim ? 0.18 : 1} style={{ cursor: "pointer" }}
              onMouseEnter={() => setHover(r.subsector_name)} onMouseLeave={() => setHover(null)} onClick={() => onFocus?.(r.subsector_name)}>
              {(allTails || isH || labelled.has(r.subsector_name)) && (
                <>
                  <polyline points={tail.map(([x, y]) => `${sx(x)},${sy(y)}`).join(" ")} fill="none" stroke={qm.color} strokeWidth={isH ? 2 : 1.1} opacity={isH ? 0.9 : 0.45} />
                  {tail.slice(0, -1).map(([x, y], i) => <circle key={i} cx={sx(x)} cy={sy(y)} r={1.5} fill={qm.color} opacity={isH ? 0.9 : 0.45} />)}
                </>
              )}
              <circle cx={sx(r.rs_ratio!)} cy={sy(r.rs_mom!)} r={isH ? 6 : 4.5} fill={qm.color} stroke="white" strokeWidth={1.2} />
              <circle cx={sx(r.rs_ratio!)} cy={sy(r.rs_mom!)} r={12} fill="transparent" />
              {(labelled.has(r.subsector_name) || isH) && (
                <text x={sx(r.rs_ratio!) > W * 0.7 ? sx(r.rs_ratio!) - 7 : sx(r.rs_ratio!) + 7} y={sy(r.rs_mom!) - 6}
                  textAnchor={sx(r.rs_ratio!) > W * 0.7 ? "end" : "start"} fontSize={10} fontWeight={600} className="fill-gray-700 dark:fill-gray-200">
                  {r.subsector_name.length > 26 ? r.subsector_name.slice(0, 25) + "…" : r.subsector_name}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      {hovered && (
        <div className="absolute top-2 left-2 rounded-lg border border-gray-200 dark:border-gray-700 bg-white/95 dark:bg-gray-900/95 px-3 py-2 text-[11px] shadow-lg pointer-events-none">
          <div className="font-bold text-gray-900 dark:text-gray-100">{hovered.subsector_name}</div>
          <div style={{ color: quadrantMeta(hovered.quadrant)?.color }} className="font-semibold">{hovered.quadrant}{hovered.quadrant_1w && hovered.quadrant_1w !== hovered.quadrant ? ` (minggu lalu ${hovered.quadrant_1w})` : ""}</div>
          <div className="text-gray-600 dark:text-gray-300">RS {hovered.rs_ratio?.toFixed(2)} · Momentum {hovered.rs_mom?.toFixed(2)}</div>
          <div className="text-gray-600 dark:text-gray-300">1M {pct(hovered.ret_1m)} · 3M {pct(hovered.ret_3m)} · Breadth {hovered.pct_above_ema50 == null ? "–" : `${Math.round(hovered.pct_above_ema50 * 100)}%`}</div>
          <div className="text-gray-500">Klik untuk tapis senarai saham</div>
        </div>
      )}
    </div>
  );
}

/* ───────────────────────── Panel pergerakan ───────────────────────── */
function MoveList({ title, items, render, onFocus }: {
  title: string; items: SubsectorRotationRow[]; render: (r: SubsectorRotationRow) => React.ReactNode; onFocus?: (n: string) => void;
}) {
  return (
    <div>
      <div className="text-[11px] font-semibold uppercase tracking-wide text-gray-500 dark:text-slate-400 mb-1">{title}</div>
      {items.length === 0 ? (
        <div className="text-xs text-gray-400">Tiada</div>
      ) : (
        <ul className="space-y-0.5">
          {items.map((r) => (
            <li key={r.subsector_id}>
              <button type="button" onClick={() => onFocus?.(r.subsector_name)}
                className="w-full flex items-center justify-between gap-2 text-left text-xs py-0.5 px-1 rounded hover:bg-gray-100 dark:hover:bg-gray-800/60">
                <span className="truncate text-gray-800 dark:text-gray-200">{r.subsector_name}</span>
                <span className="shrink-0 font-mono">{render(r)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/* ───────────────────────── Heatmap sejarah ranking ───────────────────────── */
function RankHeatmap({ rows, total }: { rows: SubsectorRotationRow[]; total: number }) {
  const [showAll, setShowAll] = useState(false);
  const sorted = [...rows].filter((r) => r.rank_hist.length).sort((a, b) => (a.rank_calc ?? 999) - (b.rank_calc ?? 999));
  const list = showAll ? sorted : sorted.slice(0, 20);
  const dates = sorted[0]?.rank_hist.map(([d]) => d) ?? [];
  // Warna berurutan satu hue: kedudukan atas = hijau pekat, bawah = pudar
  const cell = (rank: number) => {
    const t = 1 - (rank - 1) / Math.max(1, total - 1);
    return `rgba(38,166,154,${(0.08 + 0.85 * t * t).toFixed(3)})`;
  };
  if (!dates.length) return null;
  return (
    <div>
      <div className="flex items-center justify-between mb-1">
        <div className="text-[11px] font-semibold uppercase tracking-wide text-gray-500 dark:text-slate-400">Sejarah kedudukan (mingguan, dikira semula dengan formula skor yang sama)</div>
        <button type="button" onClick={() => setShowAll((v) => !v)} className="text-[11px] text-gray-500 hover:text-gray-900 dark:hover:text-gray-200 underline">
          {showAll ? "Tunjuk 20 teratas" : `Tunjuk semua (${sorted.length})`}
        </button>
      </div>
      <div className="overflow-x-auto">
        <table className="text-[10px] border-separate" style={{ borderSpacing: 2 }}>
          <thead>
            <tr>
              <th className="text-left pr-2 font-medium text-gray-500 sticky left-0 bg-white dark:bg-[#0b1220]" />
              {dates.map((d) => <th key={d} className="font-normal text-gray-500 px-0.5 whitespace-nowrap">{d.slice(5)}</th>)}
            </tr>
          </thead>
          <tbody>
            {list.map((r) => (
              <tr key={r.subsector_id}>
                <td className="pr-2 text-gray-700 dark:text-gray-300 whitespace-nowrap max-w-[200px] truncate sticky left-0 bg-white dark:bg-[#0b1220]" title={r.subsector_name}>{r.subsector_name}</td>
                {r.rank_hist.map(([d, rank]) => (
                  <td key={d} title={`${r.subsector_name} · ${d}: #${rank}`} className="w-8 h-5 text-center font-mono rounded-sm text-gray-900 dark:text-gray-100" style={{ background: cell(rank) }}>
                    {rank}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function SubsectorRotation({ rows, market = "MY", loading = false, onFocusSubsector }: Props) {
  const us = market === "US";
  const [tailWeeks, setTailWeeks] = useState(4);
  const [allTails, setAllTails] = useState(false);
  const [visible, setVisible] = useState<Set<string>>(new Set(QUADS));

  const moves = useMemo(() => {
    const entered = (q: RotationQuadrant) => rows.filter((r) => r.quadrant === q && r.quadrant_1w && r.quadrant_1w !== q);
    const byDelta = [...rows].filter((r) => r.delta_4w != null);
    return {
      leading: entered("Leading"),
      improving: entered("Improving"),
      weakening: rows.filter((r) => r.quadrant === "Weakening" && r.quadrant_1w === "Leading"),
      up: byDelta.sort((a, b) => (b.delta_4w ?? 0) - (a.delta_4w ?? 0)).slice(0, 5).filter((r) => (r.delta_4w ?? 0) > 0),
      down: [...byDelta].sort((a, b) => (a.delta_4w ?? 0) - (b.delta_4w ?? 0)).slice(0, 5).filter((r) => (r.delta_4w ?? 0) < 0),
      accel: [...rows].filter((r) => r.accel != null).sort((a, b) => (b.accel ?? 0) - (a.accel ?? 0)).slice(0, 5),
    };
  }, [rows]);

  if (loading && rows.length === 0) return <div className="py-10 text-center text-xs text-gray-400">Memuatkan data rotation…</div>;
  if (rows.length === 0) return <div className="py-10 text-center text-xs text-gray-400">Data rotation belum tersedia. Ia dikemas kini setiap hari oleh job enjin.</div>;
  const counts = QUADS.map((q) => [q, rows.filter((r) => r.quadrant === q).length] as const);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        {counts.map(([q, n]) => {
          const on = visible.has(q);
          return (
            <button key={q} type="button" aria-pressed={on} title={QUADRANT_META[q].hint}
              onClick={() => setVisible((s) => { const t = new Set(s); if (t.has(q)) t.delete(q); else t.add(q); return t; })}
              className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-full border font-semibold transition ${on ? QUADRANT_META[q].badge : "border-gray-300 dark:border-gray-700 text-gray-400"}`}>
              <span className="w-2 h-2 rounded-full" style={{ background: QUADRANT_META[q].color, opacity: on ? 1 : 0.3 }} />{q} {n}
            </button>
          );
        })}
        <span className="ml-auto inline-flex items-center gap-1 text-gray-500">
          Ekor:
          {[4, 8].map((w) => (
            <button key={w} type="button" onClick={() => setTailWeeks(w)}
              className={`px-2 py-0.5 rounded border ${tailWeeks === w ? "border-[#26A69A] text-[#26A69A] font-bold" : "border-gray-300 dark:border-gray-700"}`}>{w} minggu</button>
          ))}
        </span>
        <label className="inline-flex items-center gap-1 text-gray-500 cursor-pointer">
          <input type="checkbox" checked={allTails} onChange={(e) => setAllTails(e.target.checked)} className="accent-[#26A69A]" /> Semua ekor
        </label>
        <span className="text-[10px] text-gray-400 font-mono">{rows[0]?.date}</span>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <div className="xl:col-span-7 rounded-xl border border-gray-200 dark:border-gray-800 p-2">
          <RRGChart rows={rows} tailWeeks={tailWeeks} visible={visible} onFocus={onFocusSubsector} us={us} allTails={allTails} />
          <p className="px-2 pb-1 text-[10px] text-gray-500">
            Subsektor biasanya berputar ikut arah jam: Improving → Leading → Weakening → Lagging. Ekor menunjukkan arah pergerakan {tailWeeks} minggu lalu (untuk 8 subsektor paling jauh dari tengah; hover untuk yang lain). Titik di luar skala diletak di tepi carta.
          </p>
        </div>
        <div className="xl:col-span-5 rounded-xl border border-gray-200 dark:border-gray-800 p-3 grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-1 gap-3 content-start">
          <MoveList title="🟢 Baru masuk Leading" items={moves.leading} onFocus={onFocusSubsector} render={(r) => <span className="text-gray-500">{pct(r.ret_1m)}</span>} />
          <MoveList title="🔵 Baru masuk Improving (calon rotation)" items={moves.improving} onFocus={onFocusSubsector} render={(r) => <span className="text-gray-500">{pct(r.ret_1m)}</span>} />
          <MoveList title="🟡 Mula letih (Leading → Weakening)" items={moves.weakening} onFocus={onFocusSubsector} render={(r) => <span className="text-gray-500">{pct(r.ret_1m)}</span>} />
          <MoveList title="Naik tangga terbesar (1 bulan)" items={moves.up} onFocus={onFocusSubsector} render={(r) => <span className="text-emerald-500 font-bold">▲{r.delta_4w}</span>} />
          <MoveList title="Turun tangga terbesar (1 bulan)" items={moves.down} onFocus={onFocusSubsector} render={(r) => <span className="text-rose-500 font-bold">▼{Math.abs(r.delta_4w ?? 0)}</span>} />
          <MoveList title="Paling memecut (1M berbanding purata 3M)" items={moves.accel} onFocus={onFocusSubsector} render={(r) => <span className="text-[#26A69A] font-bold">{pct(r.accel)}</span>} />
        </div>
      </div>

      <div className="rounded-xl border border-gray-200 dark:border-gray-800 p-3">
        <RankHeatmap rows={rows} total={rows.length} />
      </div>
      <p className="text-[10px] text-gray-500">
        Rotation diukur berbanding {us ? "SPY" : "KLCI"} (RS-Ratio = EMA10/EMA40 kekuatan relatif; momentum = perubahan RS-Ratio 2 minggu). Breadth dan kiraan setup datang dari job enjin harian. Maklumat analisis, bukan nasihat pelaburan.
      </p>
    </div>
  );
}
