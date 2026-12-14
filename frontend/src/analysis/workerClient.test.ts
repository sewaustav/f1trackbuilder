import { afterEach, describe, expect, it, vi } from "vitest";

import { analysisInputFromState, type AnalysisSource } from "./input";
import { analyzeAsync } from "./workerClient";
import { DEFAULT_CAR, DEFAULT_LINE_SETTINGS, type TrackPoint } from "../model/types";

function point(id: string, lon: number): TrackPoint {
  return {
    id,
    lat: 47.57,
    lon,
    type: "smooth",
    eleMode: "terrain",
    eleManual: null,
    bankingDeg: 0,
    widthM: 12,
    locked: false,
  };
}

const state: AnalysisSource = {
  points: [point("p1", 19.04), point("p2", 19.05)],
  closed: false,
  car: DEFAULT_CAR,
  terrainSamples: [],
  startS: null,
  finishS: null,
  kerbs: [],
  straightSections: [],
  runoffs: [],
  structures: [],
  segments: [],
  lineSettings: DEFAULT_LINE_SETTINGS,
};

describe("analyzeAsync", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("computes on the main thread when Worker is unavailable", async () => {
    vi.stubGlobal("Worker", undefined);

    const analysis = await analyzeAsync(analysisInputFromState(state));

    expect(analysis.profile.lengthM).toBeGreaterThan(0);
    expect(analysis.speedKph.length).toBeGreaterThan(0);
  });
});
