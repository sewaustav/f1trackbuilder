import { useAnalysisStore } from "./analysisStore";

/**
 * Shared track analysis: profile, racing line, speeds, lap time.
 *
 * The heavy calculation is owned by `AnalysisEngine`, so every consumer reads
 * the same result instead of running the solver again.
 */
export function useTrackAnalysis() {
  return useAnalysisStore((state) => state.analysis);
}
