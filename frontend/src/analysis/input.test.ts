import { describe, expect, it } from "vitest";

import {
  analysisInputFromState,
  analysisSignature,
  type AnalysisSource,
} from "./input";
import {
  DEFAULT_CAR,
  DEFAULT_LINE_SETTINGS,
  DEFAULT_PIT_LANE,
  type TrackPoint,
} from "../model/types";

function point(id: string): TrackPoint {
  return {
    id,
    lat: 47.57,
    lon: 19.04,
    type: "smooth",
    eleMode: "terrain",
    eleManual: null,
    bankingDeg: 0,
    widthM: 12,
    locked: false,
  };
}

function source(overrides: Partial<AnalysisSource> = {}): AnalysisSource {
  return {
    points: [point("p1"), point("p2")],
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
    ...overrides,
  };
}

describe("analysisSignature", () => {
  it("is stable for the same object references", () => {
    const state = source();
    expect(analysisSignature(analysisInputFromState(state))).toBe(
      analysisSignature(analysisInputFromState(state)),
    );
  });

  it("changes when an edited array gets a new reference", () => {
    const state = source();
    const before = analysisSignature(analysisInputFromState(state));
    const after = analysisSignature(
      analysisInputFromState({
        ...state,
        points: [...state.points, point("p3")],
      }),
    );
    expect(after).not.toBe(before);
  });

  it("changes when a primitive option changes", () => {
    const state = source({ startS: 10, finishS: 20 });
    const before = analysisSignature(analysisInputFromState(state));
    const after = analysisSignature(
      analysisInputFromState({ ...state, startS: 11 }),
    );
    expect(after).not.toBe(before);

    const closed = analysisSignature(analysisInputFromState(state));
    const reopened = analysisSignature(
      analysisInputFromState({ ...state, closed: true }),
    );
    expect(reopened).not.toBe(closed);
  });

  it("ignores fields that do not participate in analysis", () => {
    const state = source();
    const withExtraFields = { ...state, pitLane: DEFAULT_PIT_LANE };
    const before = analysisSignature(analysisInputFromState(state));
    const after = analysisSignature(analysisInputFromState(withExtraFields));
    expect(after).toBe(before);
  });
});
