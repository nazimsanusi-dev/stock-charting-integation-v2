"use client";

import { useState, useEffect, useMemo } from "react";
import { api, MarketType } from "@/lib/api";
import { useChartData } from "@/hooks/useChartData";
import type { SubsectorRank, SubsectorStockItem, ChartData } from "@/lib/types";
import dynamic from "next/dynamic";