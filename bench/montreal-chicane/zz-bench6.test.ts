import { describe, it } from "vitest";

import { DEFAULT_CAR, type LatLon, type TrackPoint } from "../model/types";
import { analyzeTrack } from "./analyze";

const LAT0 = 47.57, LON0 = 19.04;
const KX = 111320 * Math.cos((LAT0 * Math.PI) / 180), KY = 110540;
function ll(x: number, y: number): LatLon { return { lat: LAT0 + y / KY, lon: LON0 + x / KX }; }
function ctrl(p: LatLon, i: number): TrackPoint {
  return { id: `v${i}`, lat: p.lat, lon: p.lon, type: "smooth", eleMode: "terrain", eleManual: null, bankingDeg: 0, widthM: 12, locked: false };
}

/**
 * Montreal-style sparse polygon chicane: only vertex CPs (25 m link,
 * +-50 deg heading changes), straight CPs far away. Catmull-Rom
 * concentrates each turn at its vertex.
 */
function sparseVertexChicane(linkM: number, turnDeg: number) {
  const t = (turnDeg * Math.PI) / 180;
  const v1 = { x: 0, y: 0 };
  const v2 = { x: v1.x + linkM * Math.cos(t), y: v1.y + linkM * Math.sin(t) };
  const ptsXY = [
    { x: -1200, y: 0 }, { x: -400, y: 0 }, { x: -80, y: 0 },
    v1, v2,
    { x: v2.x + 80, y: v2.y }, { x: v2.x + 400, y: v2.y }, { x: v2.x + 1200, y: v2.y },
  ];
  return ptsXY.map((p, i) => ctrl(ll(p.x, p.y), i));
}

describe("zz-bench6 sparse-vertex chicane synthetic", () => {
  it("sparse vertex chicane variants", () => {
    for (const [link, turn] of [[25, 50], [25, 55], [40, 50], [15, 50]] as const) {
      const a: any = analyzeTrack(sparseVertexChicane(link, turn), false, DEFAULT_CAR, {
        lineSettings: { mode: "curvature", seed: 0, iterations: 64 },
      });
      // zone: around the two vertices. Find station nearest to s of V1 by cumulative length approx: vertices at x=0 and x=link*cos.
      // Use min speed in s window where stations are within the chicane vicinity: take stations with s between (entry straight end) and exit.
      // Entry straight CP at -80 (s~1120 from -1200), exit straight resumes at v2+80.
      let minV = Infinity, minVAt = 0, minR = Infinity, minRAt = 0;
      a.profile.stations.forEach((st: any, i: number) => {
        if (st.s >= 1050 && st.s <= 1400) {
          if (a.speedKph[i] < minV) { minV = a.speedKph[i]; minVAt = st.s; }
          const R = Math.abs(a.lineCurvature[i]) > 1e-9 ? 1 / Math.abs(a.lineCurvature[i]) : 9999;
          if (R < minR) { minR = R; minRAt = st.s; }
        }
      });
      console.log(`SPARSE link=${link} turn=${turn}: zoneMinV=${minV.toFixed(0)}@${minVAt.toFixed(0)} zoneMinRwin=${minR.toFixed(0)}@${minRAt.toFixed(0)} lapLen=${a.profile.lengthM.toFixed(0)}`);
    }
  }, 300000);
});
