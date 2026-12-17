import { describe, expect, it } from "vitest";

import type { TrackPoint } from "../model/types";
import { useProjectStore } from "./store";

function point(id: string, lat: number, lon: number, widthM: number): TrackPoint {
  return {
    id,
    lat,
    lon,
    type: "smooth",
    eleMode: "terrain",
    eleManual: null,
    bankingDeg: 0,
    widthM,
    locked: false,
  };
}

describe("setDefaultWidthM", () => {
  it("shifts explicitly widened sections together with the default", () => {
    useProjectStore.setState({
      points: [
        point("p1", 47.57, 19.04, 12),
        point("p2", 47.57, 19.05, 14),
        point("p3", 47.58, 19.05, 12),
      ],
      defaultWidthM: undefined,
      history: [],
      future: [],
    });

    useProjectStore.getState().setDefaultWidthM(11);
    let state = useProjectStore.getState();
    expect(state.defaultWidthM).toBe(11);
    expect(state.points.map((p) => p.widthM)).toEqual([11, 13, 11]);
    expect(state.points.map((p) => p.widthDeltaM)).toEqual([0, 2, 0]);

    useProjectStore.getState().setDefaultWidthM(12);
    state = useProjectStore.getState();
    expect(state.points.map((p) => p.widthM)).toEqual([12, 14, 12]);
  });

  it("records width edits as deltas once a default exists", () => {
    useProjectStore.setState({
      points: [
        point("p1", 47.57, 19.04, 11),
        point("p2", 47.57, 19.05, 11),
      ],
      defaultWidthM: 11,
      history: [],
      future: [],
    });

    useProjectStore.getState().updatePoint("p2", { widthM: 15 });
    let state = useProjectStore.getState();
    expect(state.points[1].widthDeltaM).toBe(4);

    useProjectStore.getState().setDefaultWidthM(10);
    state = useProjectStore.getState();
    expect(state.points.map((p) => p.widthM)).toEqual([11, 14]);
  });
});
