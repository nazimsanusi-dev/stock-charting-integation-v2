"use client";

import { useState, useEffect, useCallback } from "react";
import { api } from "@/lib/api";
import type { ChartData } from "@/lib/types";

const DEFAULT_EMA_PERIODS = [5, 10, 20, 50, 100, 200];

export function useChartData(
  ticker: string | null,
  period: string = "1y",
  interval: string = "1d",
  emaPeriods: number[] = DEFAULT_EMA_PERIODS
) {
  const [data, setData] = useState<ChartData | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const emaKey = emaPeriods.join(",");

  const fetch = useCallback(async () => {
    if (!ticker) {
      setData(null);
      setError(null);
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const result = await api.getChartData(ticker, period, interval, emaPeriods);
      setData(result);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [ticker, period, interval, emaKey]);

  useEffect(() => {
    fetch();
  }, [fetch]);

  return { data, loading, error, refetch: fetch };
}