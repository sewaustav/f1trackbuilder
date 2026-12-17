import { describe, expect, it } from "vitest";

import type { TrackPoint } from "../model/types";
import { useProjectStore } from "./store";

function point(id: string, lat: number, lon: number): TrackPoint {
  return {
    id,
    lat,
    lon,
    type: "smooth",
    eleMode: "terrain",
    eleManual: null,
    bankingDeg: 0,
    widthM: 12,
    locked: false,
  };
}

describe("applySurfaceToTrack", () => {
  it("sets the surface on every point and clears segment overrides", () => {
    useProjectStore.setState({
      points: [
        point("p1", 47.57, 19.04),
        { ...point("p2", 47.57, 19.05), surface: "asphalt_grippy" },
        point("p3", 47.58, 19.05),
      ],
      segments: [
        { fromId: "p1", toId: "p2", surface: "asphalt_worn", widthM: 14 },
      ],
      history: [],
      future: [],
    });

    useProjectStore.getState().applySurfaceToTrack("asphalt_worn");

    const state = useProjectStore.getState();
    expect(state.points.every((p) => p.surface === "asphalt_worn")).toBe(true);
    expect(state.segments[0].surface).toBeUndefined();
    expect(state.segments[0].widthM).toBe(14);
    expect(state.history.length).toBe(1);

    state.undo();
    const undone = useProjectStore.getState();
    expect(undone.points[1].surface).toBe("asphalt_grippy");
    expect(undone.segments[0].surface).toBe("asphalt_worn");
  });
});
