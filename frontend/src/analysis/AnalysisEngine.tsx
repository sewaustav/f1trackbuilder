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

import { useLayoutEffect, useMemo, useRef } from "react";

import { useProjectStore } from "../editor/store";
import { cachedAnalysis, useAnalysisStore } from "./analysisStore";
import {
  analysisInputFromState,
  analysisSignature,
  analyzeInput,
} from "./input";
import { analyzeAsync } from "./workerClient";

/** Coalesce rapid edits (dragging a point) into a single worker request. */
const WORKER_DEBOUNCE_MS = 90;

/**
 * Single owner of track analysis. It subscribes to the project state once,
 * shares the result through `analysisStore`, and keeps the expensive solver
 * out of every component that needs the numbers.
 *
 * The first result is computed synchronously so the UI never renders with an
 * empty analysis. Later edits go to a Web Worker; the last completed result
 * stays visible while a newer one is pending.
 */
export function AnalysisEngine() {
  const points = useProjectStore((state) => state.points);
  const closed = useProjectStore((state) => state.closed);
  const car = useProjectStore((state) => state.car);
  const terrainSamples = useProjectStore((state) => state.terrainSamples);
  const startS = useProjectStore((state) => state.startS);
  const finishS = useProjectStore((state) => state.finishS);
  const kerbs = useProjectStore((state) => state.kerbs);
  const runoffs = useProjectStore((state) => state.runoffs);
  const structures = useProjectStore((state) => state.structures);
  const segments = useProjectStore((state) => state.segments);
  const lineSettings = useProjectStore((state) => state.lineSettings);

  const input = useMemo(
    () =>
      analysisInputFromState({
        points,
        closed,
        car,
        terrainSamples,
        startS,
        finishS,
        kerbs,
        runoffs,
        structures,
        segments,
        lineSettings,
      }),
    [
      points,
      closed,
      car,
      terrainSamples,
      startS,
      finishS,
      kerbs,
      runoffs,
      structures,
      segments,
      lineSettings,
    ],
  );

  const signature = analysisSignature(input);
  const inputRef = useRef(input);
  inputRef.current = input;
  const latestSignature = useRef(signature);
  latestSignature.current = signature;
  const hasComputed = useRef(false);

  useLayoutEffect(() => {
    const cached = cachedAnalysis(signature);
    if (cached) {
      hasComputed.current = true;
      useAnalysisStore.getState().apply(signature, cached);
      return;
    }

    // Synchronous first pass: no empty-analysis frame on load or import.
    if (!hasComputed.current) {
      hasComputed.current = true;
      useAnalysisStore.getState().apply(signature, analyzeInput(inputRef.current));
      return;
    }

    const requestedInput = inputRef.current;
    const requestedSignature = signature;
    useAnalysisStore.getState().markComputing();

    const timer = setTimeout(() => {
      analyzeAsync(requestedInput)
        .then((analysis) => {
          if (latestSignature.current !== requestedSignature) return;
          useAnalysisStore.getState().apply(requestedSignature, analysis);
        })
        .catch(() => {
          // Worker failure must not leave the UI stuck on stale numbers.
          if (latestSignature.current !== requestedSignature) return;
          useAnalysisStore
            .getState()
            .apply(requestedSignature, analyzeInput(requestedInput));
        });
    }, WORKER_DEBOUNCE_MS);

    return () => clearTimeout(timer);
  }, [signature]);

  return null;
}
