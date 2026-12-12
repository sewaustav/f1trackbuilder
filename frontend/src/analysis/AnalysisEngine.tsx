import { useLayoutEffect, useMemo, useRef } from "react";

import { useProjectStore } from "../editor/store";
import { cachedAnalysis, useAnalysisStore } from "./analysisStore";
import {
  analysisInputFromState,
  analysisSignature,
  analyzeInput,
} from "./input";

/**
 * Single owner of track analysis. It subscribes to the project state once,
 * shares the result through `analysisStore`, and keeps the expensive solver
 * out of every component that needs the numbers.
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

  useLayoutEffect(() => {
    const cached = cachedAnalysis(signature);
    if (cached) {
      useAnalysisStore.getState().apply(signature, cached);
      return;
    }
    useAnalysisStore.getState().apply(signature, analyzeInput(inputRef.current));
  }, [signature]);

  return null;
}
