/*
 * Copyright (C) 2026 Vsevolod Ustav
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <https://www.gnu.org/licenses/>.
 */

import { create } from "zustand";

import { EMPTY_ANALYSIS, type TrackAnalysis } from "./analyze";

export type AnalysisStatus = "idle" | "computing" | "ready" | "error";

const CACHE_LIMIT = 4;
const cache = new Map<string, TrackAnalysis>();

/** Read a cached result and refresh its LRU position. */
export function cachedAnalysis(signature: string): TrackAnalysis | undefined {
  const analysis = cache.get(signature);
  if (!analysis) return undefined;
  cache.delete(signature);
  cache.set(signature, analysis);
  return analysis;
}

export function cacheAnalysis(signature: string, analysis: TrackAnalysis): void {
  cache.delete(signature);
  cache.set(signature, analysis);
  while (cache.size > CACHE_LIMIT) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

export function clearAnalysisCache(): void {
  cache.clear();
}

interface AnalysisStore {
  /** Latest completed analysis. Kept while a newer one is computing. */
  analysis: TrackAnalysis;
  /** Signature the current `analysis` was computed for. */
  signature: string | null;
  status: AnalysisStatus;
  error: string | null;
  apply: (signature: string, analysis: TrackAnalysis) => void;
  markComputing: () => void;
  markError: (message: string) => void;
}

export const useAnalysisStore = create<AnalysisStore>((set) => ({
  analysis: EMPTY_ANALYSIS,
  signature: null,
  status: "idle",
  error: null,
  apply: (signature, analysis) => {
    cacheAnalysis(signature, analysis);
    set({ analysis, signature, status: "ready", error: null });
  },
  markComputing: () => set({ status: "computing", error: null }),
  markError: (message) => set({ status: "error", error: message }),
}));
