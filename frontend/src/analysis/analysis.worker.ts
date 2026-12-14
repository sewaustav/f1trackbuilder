import { analyzeInput, type AnalysisInput } from "./input";
import type { TrackAnalysis } from "./analyze";

interface AnalysisRequest {
  id: number;
  input: AnalysisInput;
}

interface AnalysisResponse {
  id: number;
  analysis?: TrackAnalysis;
  error?: string;
}

/**
 * The DOM lib types `self` as `Window`, but this module runs as a dedicated
 * worker where `postMessage` takes a single argument.
 */
interface WorkerScope {
  onmessage: ((event: MessageEvent<AnalysisRequest>) => void) | null;
  postMessage: (message: AnalysisResponse) => void;
}

const scope = self as unknown as WorkerScope;

scope.onmessage = (event) => {
  const { id, input } = event.data;
  try {
    scope.postMessage({ id, analysis: analyzeInput(input) });
  } catch (error) {
    scope.postMessage({
      id,
      error: error instanceof Error ? error.message : String(error),
    });
  }
};
