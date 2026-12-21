// Timeframe carta: nilai `val` dihantar ke /api/chart sebagai interval,
// `period` ialah julat sejarah yang diminta (dihadkan oleh Yahoo untuk intraday).
export const TIMEFRAMES = [
  { val: "1m", label: "1m", name: "1 Minit", period: "5d" },
  { val: "5m", label: "5m", name: "5 Minit", period: "1mo" },
  { val: "30m", label: "30m", name: "30 Minit", period: "1mo" },
  { val: "60m", label: "1H", name: "1 Jam", period: "6mo" },
  { val: "4h", label: "4H", name: "4 Jam", period: "1y" },
  { val: "1d", label: "1D", name: "Harian", period: "2y" },
  { val: "1wk", label: "1W", name: "Mingguan", period: "2y" },
  { val: "1mo", label: "1M", name: "Bulanan", period: "5y" },
] as const;

export type Timeframe = (typeof TIMEFRAMES)[number]["val"];

export const DEFAULT_TIMEFRAME: Timeframe = "1d";

export function periodForTimeframe(tf: Timeframe): string {
  return TIMEFRAMES.find((t) => t.val === tf)?.period ?? "2y";
}

export function timeframeLabel(tf: Timeframe): string {
  return TIMEFRAMES.find((t) => t.val === tf)?.label ?? tf;
}
