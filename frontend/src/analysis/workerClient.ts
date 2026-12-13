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

import { analyzeInput, type AnalysisInput } from "./input";
import type { TrackAnalysis } from "./analyze";

interface AnalysisResponse {
  id: number;
  analysis?: TrackAnalysis;
  error?: string;
}

interface PendingRequest {
  resolve: (analysis: TrackAnalysis) => void;
  reject: (error: Error) => void;
}

let worker: Worker | null = null;
let unavailable = false;
let nextId = 1;
const pending = new Map<number, PendingRequest>();

function rejectPending(error: Error): void {
  for (const request of pending.values()) request.reject(error);
  pending.clear();
}

function disposeWorker(): void {
  worker?.terminate();
  worker = null;
}

function getWorker(): Worker | null {
  if (unavailable || typeof Worker === "undefined") return null;
  if (worker) return worker;

  try {
    worker = new Worker(new URL("./analysis.worker.ts", import.meta.url), {
      type: "module",
    });
  } catch {
    unavailable = true;
    return null;
  }

  worker.onmessage = (event: MessageEvent<AnalysisResponse>) => {
    const request = pending.get(event.data.id);
    if (!request) return;
    pending.delete(event.data.id);
    if (event.data.error) request.reject(new Error(event.data.error));
    else if (event.data.analysis) request.resolve(event.data.analysis);
    else request.reject(new Error("Worker returned no analysis"));
  };

  const fail = () => {
    unavailable = true;
    disposeWorker();
    rejectPending(new Error("Analysis worker failed"));
  };
  worker.onerror = fail;
  worker.onmessageerror = fail;

  return worker;
}

/**
 * Run the solver in a dedicated worker when the environment supports it.
 * Without a worker (tests, older browsers) the calculation falls back to the
 * main thread so callers always get a result.
 */
export function analyzeAsync(input: AnalysisInput): Promise<TrackAnalysis> {
  const active = getWorker();
  if (!active) {
    return Promise.resolve().then(() => analyzeInput(input));
  }

  const id = nextId++;
  return new Promise<TrackAnalysis>((resolve, reject) => {
    pending.set(id, { resolve, reject });
    try {
      active.postMessage({ id, input });
    } catch (error) {
      pending.delete(id);
      reject(error instanceof Error ? error : new Error(String(error)));
    }
  });
}
