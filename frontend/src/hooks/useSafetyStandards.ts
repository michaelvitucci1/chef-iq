import { useEffect, useState } from 'react';
import { safetyAPI } from '../services/api';
import type { SafetyStandard, SafetyStandardsResponse } from '../types';

let cache: SafetyStandardsResponse | null = null;
let pending: Promise<SafetyStandardsResponse> | null = null;

/** FSIS lethality tables from the backend (fetched once per page load). */
export const useSafetyStandards = (): SafetyStandardsResponse | null => {
  const [data, setData] = useState(cache);
  useEffect(() => {
    if (cache) return;
    pending ??= safetyAPI.standards().then((r) => (cache = r.data));
    pending.then(setData).catch((err) => console.error('Error loading safety standards:', err));
  }, []);
  return data;
};

/** Dwell seconds needed at tempF (rounded down to the table row); null if below the table. */
export const holdSeconds = (
  data: SafetyStandardsResponse,
  standard: SafetyStandard,
  tempF: number,
  fatPct: number | null
): number | null => {
  const s = data.standards.find((x) => x.key === standard);
  if (!s) return null;
  const rows = Object.keys(s.table).map(Number);
  const row = Math.min(Math.floor(tempF), Math.max(...rows));
  if (row < s.min_temp) return null;
  const v = s.table[String(row)];
  return Array.isArray(v) ? v[(fatPct ?? data.unknown_fat_pct) - 1] : v;
};
