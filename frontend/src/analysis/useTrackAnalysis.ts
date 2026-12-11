import { useMemo } from "react";

import { analyzeTrack } from "../analysis/analyze";
import { useProjectStore } from "../editor/store";

/** Memoized full track analysis: profile, racing line, speeds, lap time. */
export function useTrackAnalysis() {
  const points = useProjectStore((s) => s.points);
  const closed = useProjectStore((s) => s.closed);
  const car = useProjectStore((s) => s.car);
  const terrain = useProjectStore((s) => s.terrainSamples);
  const startS = useProjectStore((s) => s.startS);
  const finishS = useProjectStore((s) => s.finishS);
  const kerbs = useProjectStore((s) => s.kerbs);
  const runoffs = useProjectStore((s) => s.runoffs);
  const structures = useProjectStore((s) => s.structures);
  const segments = useProjectStore((s) => s.segments);
  const lineSettings = useProjectStore((s) => s.lineSettings);

  return useMemo(
    () =>
      analyzeTrack(points, closed, car, {
        terrain,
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
      terrain,
      startS,
      finishS,
      kerbs,
      runoffs,
      structures,
      segments,
      lineSettings,
    ],
  );
}
