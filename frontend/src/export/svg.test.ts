import { describe, expect, it } from "vitest";

import { analyzeTrack } from "../analysis/analyze";
import {
  DEFAULT_CAR,
  type TrackPoint,
  type TrackProject,
} from "../model/types";
import { buildSvgTrack } from "./svg";
import { pngSize } from "./png";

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

describe("buildSvgTrack", () => {
  it("renders a poster SVG with track, colored line and title", () => {
    const points = [
      point("p1", 47.57, 19.04),
      point("p2", 47.57, 19.06),
      point("p3", 47.59, 19.06),
      point("p4", 47.59, 19.04),
    ];
    const analysis = analyzeTrack(points, true, DEFAULT_CAR, { startS: 0 });
    const project = {
      id: "11111111-1111-4111-8111-111111111111",
      schemaVersion: 1,
      name: "Test & <Ring>",
      closed: true,
      points,
      car: DEFAULT_CAR,
      startS: 0,
      finishS: null,
      kerbs: [{ id: "k1", type: "standard", side: "both", startS: 0, endS: 500 }],
      straightSections: [{ id: "s1", startS: 100, endS: 600 }],
      runoffs: [],
      structures: [],
      segments: [],
      barriers: [],
      trackside: [],
      corners: [],
      pitLane: undefined,
      lineSettings: undefined,
      units: "metric",
    } as unknown as TrackProject;

    const { svg, width, height } = buildSvgTrack({ project, analysis });

    expect(svg).toContain("<svg");
    expect(svg).toContain("viewBox=");
    // XML-escaped project name in the title.
    expect(svg).toContain("Test &amp; &lt;Ring&gt;");
    // Speed-colored racing line segments and SM band are present.
    expect(svg).toContain('stroke="#22d3ee"');
    expect(svg).toContain("км/ч");
    expect(width).toBeGreaterThan(0);
    expect(height).toBeGreaterThan(0);
  });
});

describe("pngSize", () => {
  it("scales proportionally to the target width", () => {
    expect(pngSize(7000, 5000, 1920)).toEqual({ width: 1920, height: 1371 });
    expect(pngSize(1000, 1000, 800)).toEqual({ width: 800, height: 800 });
  });
});
