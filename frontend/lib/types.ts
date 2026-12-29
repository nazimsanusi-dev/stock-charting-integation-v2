export interface SheetEntry {
  url: string;
  label: string;
}

export interface Stock {
  name: string;
  ticker: string;
  change: number | string;
}

export interface OHLCVBar {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface CvdCandle {
  open: number;
  high: number;
  low: number;
  close: number;
}

export interface IndicatorData {
  ema: Record<string, (number | null)[]>;
  rsi: (number | null)[];
  macd: (number | null)[];
  macd_signal: (number | null)[];
  macd_histogram: (number | null)[];
  cvd: CvdCandle[];
  cmf: (number | null)[];
}

export interface ChartData {
  ticker: string;
  ohlcv: OHLCVBar[];
  indicators: IndicatorData;
}

export interface ChartConfig {
  emaPeriods: number[];
  showVolume: boolean;
  showRsi: boolean;
  showMacd: boolean;
  showCvd: boolean;
  showCmf: boolean;
}

export interface TableData {
  headers: string[];
  rows: string[][];
}

export interface SidebarParams {
  selectedSheet: SheetEntry | null;
  worksheet: string;
  allStocks: Stock[];
  selectedStocks: Stock[];
  viewMode: "single" | "grid" | "table";
  gridColumns: number;               // 1 | 2 | 3 | 4;
  timeframe: string;                 //"1d" | "1wk" | "1mo";
  period: string;
  isCombineTimeframe: boolean;       // Status Feature Combine Timeframe
  secondaryTimeframe: string;        // Timeframe Kedua (cth: "1w" atau "1m")
  chartConfig: ChartConfig;
  theme: "light" | "dark";           // Tambah tetapan tema
}

// ==============================================================================
// SUBSECTOR ANALYSIS TYPES (BIGQUERY)
// ==============================================================================

export interface SubsectorRank {
  date: string;
  rank: number;
  subsector_id: number;
  subsector_name: string;
  score: number;
  status: string;
  return_20d: number;
  return_5d: number;
  close_index: number;
  num_stocks: number;
}

export type RotationQuadrant = "Leading" | "Weakening" | "Lagging" | "Improving" | "";

export interface SubsectorRotationRow {
  date: string;
  subsector_id: string;
  subsector_name: string;
  score_calc: number | null;
  rank_calc: number | null;
  rank_1w: number | null;
  rank_4w: number | null;
  delta_1w: number | null; // + = naik tangga
  delta_4w: number | null;
  rs_ratio: number | null;
  rs_mom: number | null;
  quadrant: RotationQuadrant;
  quadrant_1w: RotationQuadrant;
  ret_1m: number | null;
  ret_3m: number | null;
  ret_6m: number | null;
  accel: number | null;
  n_stocks: number | null;
  pct_above_ema50: number | null;
  pct_above_sma200: number | null;
  pct_near_high: number | null;
  n_entry: number | null;
  n_monitor: number | null;
  tail: [number, number][];
  rank_hist: [string, number][];
}

export interface SubsectorOHLC {
  subsector_id: number;
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
}

export type SubsectorBulkOHLC = Record<string | number, SubsectorOHLC[]>;

export interface SubsectorHeatmapItem {
  subsector_id: number;
  subsector_name: string;
  sector_name: string;
  score: number;
  return_5d: number;
  return_20d: number;
  num_stocks: number;
}

export interface SubsectorStockItem {
  Name: string;
  Code: string;
  Shariah: string;
  Price: string;
  Change: string;
  Change_Percent: string;
  Volume: string;
  MCap_M: string;
  PE: string;
  ROE: string;
  DY: string;
  Scraped_Sector: string;
  Scraped_Subsector: string;
  marketCapClassification: string;
  recommendation: string;
  ema_bullish: boolean;
  // Label enjin v4.1 (hanya bila EMA Screener aktif, pasaran MY)
  Setup_Decision?: "ENTRY" | "MONITOR" | "IGNORE" | null;
  Setup_Score?: number | string | null;
  Setup_Name?: string | null;
  Setup_Reason?: string | null;
  Setup_Pivot?: number | string | null;
  Setup_Cut_Loss?: number | string | null;
  Setup_Date?: string | null;
}

export interface AddMonitoringPayload {
  code: string;
  name: string;
  price: string | number;
  sector?: string;
  subsector?: string;
  source_table?: string;
  market?: "MY" | "US";
}