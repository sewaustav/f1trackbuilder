/*
 * Copyright (C) 2026 Vsevolod Ustav
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <https://www.gnu.org/licenses/>.
 */

import { describe, expect, it } from "vitest";

import { haversineM } from "../geometry/geo";
import {
  DEFAULT_CAR,
  type LatLon,
  type TrackPoint,
} from "../model/types";
import { analyzeTrack } from "./analyze";

/**
 * Characterization tests for the racing-line solver on synthetic corners.
 *
 * These pin the CURRENT solver behaviour so a future replacement fails
 * loudly here instead of silently changing every track. Measured values
 * (2026-12, see docs/LINE_SOLVER_DIAGNOSTICS.md):
 * - the solver does not pre-position outside before a corner (entry offset
 *   near 0 instead of the corridor limit), so transitions happen inside
 *   the arc and the direct line radius ends up at/below the centreline
 *   radius instead of the theoretical outside-inside-outside optimum;
 * - the app curvature window measures much larger radii than the direct
 *   line geometry (and nets opposite arcs of an S-bend away);
 * - results depend on control-point spacing (spline input changes).
 *
 * Acceptance criteria for a replacement solver (direct radius, corridor
 * ±4.4 m on R70: 40° >= 150 m, 90° >= 85 m, 180° >= 70 m, S > 70 m;
 * ±7.4 m on 90° >= 100 m) are documented in
 * docs/LINE_SOLVER_DIAGNOSTICS.md. When the solver is replaced, flip these
 * expectations to the criteria and update the doc.
 */

const LAT0 = 47.57;
const LON0 = 19.04;
const KX = 111320 * Math.cos((LAT0 * Math.PI) / 180);
const KY = 110540;

function ll(x: number, y: number): LatLon {
  return { lat: LAT0 + y / KY, lon: LON0 + x / KX };
}

interface SyntheticCase {
  points: TrackPoint[];
  /** arc-length marks along the nominal path: entry, apex/junction, exit */
  entryS: number;
  apexS: number;
  exitS: number;
  extraMarks?: { label: string; s: number }[];
}

function dedupe(raw: LatLon[]): LatLon[] {
  const out: LatLon[] = [];
  for (const p of raw) {
    const prev = out[out.length - 1];
    if (prev && haversineM(prev, p) < 1) continue;
    out.push(p);
  }
  return out;
}

function buildCase(kind: "90" | "40" | "180" | "S", widthM: number, step = 10): SyntheticCase {
  const raw: LatLon[] = [];
  const line = (x0: number, y0: number, dx: number, dy: number, len: number) => {
    const n = Math.round(len / step);
    for (let i = 0; i <= n; i++) raw.push(ll(x0 + dx * (len * i) / n, y0 + dy * (len * i) / n));
    return { x: x0 + dx * len, y: y0 + dy * len };
  };
  const arc = (cx: number, cy: number, r: number, a0deg: number, sweepdeg: number) => {
    const len = Math.abs((sweepdeg * Math.PI) / 180) * r;
    const n = Math.max(2, Math.round(len / step));
    for (let i = 1; i <= n; i++) {
      const a = ((a0deg + (sweepdeg * i) / n) * Math.PI) / 180;
      raw.push(ll(cx + r * Math.cos(a), cy + r * Math.sin(a)));
    }
    const a = ((a0deg + sweepdeg) * Math.PI) / 180;
    return { end: { x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) }, len };
  };

  if (kind === "S") {
    line(-200, 0, 1, 0, 200);
    const first = arc(0, 70, 70, -90, 60);
    const a60 = (60 * Math.PI) / 180;
    const c2 = { x: first.end.x + 70 * Math.sin(a60), y: first.end.y - 70 * Math.cos(a60) };
    const second = arc(c2.x, c2.y, 70, 150, -60);
    line(second.end.x, second.end.y, 1, 0, 200);
    return {
      points: dedupe(raw).map((p) => ctrlPointFrom(p, widthM)),
      entryS: 200,
      apexS: 200 + first.len,
      exitS: 200 + first.len + second.len,
      extraMarks: [
        { label: "arc1Apex", s: 200 + first.len / 2 },
        { label: "arc2Apex", s: 200 + first.len + second.len / 2 },
      ],
    };
  }

  const sweep = kind === "90" ? -90 : kind === "180" ? -180 : -40;
  line(-200, 0, 1, 0, 200);
  const result = arc(0, -70, 70, 90, sweep);
  const hd = (sweep * Math.PI) / 180;
  line(result.end.x, result.end.y, Math.cos(hd), Math.sin(hd), 200);
  return {
    points: dedupe(raw).map((p) => ctrlPointFrom(p, widthM)),
    entryS: 200,
    apexS: 200 + result.len / 2,
    exitS: 200 + result.len,
  };
}

function ctrlPointFrom(p: LatLon, widthM: number): TrackPoint {
  return {
    id: `p-${p.lat.toFixed(6)}-${p.lon.toFixed(6)}-${widthM}`,
    lat: p.lat,
    lon: p.lon,
    type: "smooth",
    eleMode: "terrain",
    eleManual: null,
    bankingDeg: 0,
    widthM,
    locked: false,
  };
}

interface Measured {
  offsetAt: (s: number) => number;
  radiusDirectM: number;
  radiusWindowM: number;
  minSpeedKph: number;
}

function measure(c: SyntheticCase): Measured {
  const analysis = analyzeTrack(c.points, false, DEFAULT_CAR, {
    lineSettings: { mode: "curvature", seed: 0, iterations: 64 },
  });
  const stations = analysis.profile.stations;
  const line = analysis.line;
  const offsetAt = (s: number) => {
    let best = stations[0];
    let bestD = Math.abs(stations[0].s - s);
    stations.forEach((st) => {
      const d = Math.abs(st.s - s);
      if (d < bestD) { bestD = d; best = st; }
    });
    const idx = stations.indexOf(best);
    return line[idx]?.offsetM ?? 0;
  };

  let maxWindow = 0;
  stations.forEach((st, i) => {
    if (st.s >= c.entryS - 30 && st.s <= c.exitS + 30) {
      maxWindow = Math.max(maxWindow, Math.abs(analysis.lineCurvature[i]));
    }
  });
  const radiusWindowM = 1 / Math.max(1e-9, maxWindow);

  // Direct radius: resample the line to 3 m, circumcircle curvature smoothed +-9 m.
  const xy = line.map((p) => [(p.lon - line[0].lon) * KX, (p.lat - line[0].lat) * KY] as const);
  const cum = [0];
  for (let i = 1; i < xy.length; i++) cum.push(cum[i - 1] + Math.hypot(xy[i][0] - xy[i - 1][0], xy[i][1] - xy[i - 1][1]));
  const total = cum[cum.length - 1];
  const rs: [number, number][] = [];
  for (let s = 0; s <= total; s += 3) {
    let lo = 0;
    let hi = cum.length - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (cum[mid] <= s) lo = mid; else hi = mid; }
    const segLen = cum[hi] - cum[lo] || 1;
    const t = (s - cum[lo]) / segLen;
    rs.push([xy[lo][0] + (xy[hi][0] - xy[lo][0]) * t, xy[lo][1] + (xy[hi][1] - xy[lo][1]) * t]);
  }
  const curv = rs.map((p, i) => {
    if (i === 0 || i === rs.length - 1) return 0;
    const a = rs[i - 1]; const b = p; const d = rs[i + 1];
    const abx = b[0] - a[0]; const aby = b[1] - a[1];
    const bcx = d[0] - b[0]; const bcy = d[1] - b[1];
    const den = Math.hypot(abx, aby) * Math.hypot(bcx, bcy) * Math.hypot(d[0] - a[0], d[1] - a[1]);
    return den > 1e-9 ? (2 * (abx * bcy - aby * bcx)) / den : 0;
  });
  const smoothed = curv.map((_, i) => {
    let sum = 0; let wsum = 0;
    for (let k = -3; k <= 3; k++) {
      const j = Math.min(rs.length - 1, Math.max(0, i + k));
      const w = 4 - Math.abs(k);
      sum += curv[j] * w; wsum += w;
    }
    return sum / wsum;
  });
  let maxDirect = 0;
  smoothed.forEach((k, i) => {
    const s = i * 3;
    if (s >= c.entryS - 30 && s <= c.exitS + 30) maxDirect = Math.max(maxDirect, Math.abs(k));
  });
  let minSpeedKph = Infinity;
  stations.forEach((st, i) => {
    if (st.s >= c.entryS - 30 && st.s <= c.exitS + 30) {
      minSpeedKph = Math.min(minSpeedKph, analysis.speedKph[i]);
    }
  });
  return { offsetAt, radiusDirectM: 1 / Math.max(1e-9, maxDirect), radiusWindowM, minSpeedKph };
}

/** Genuine tight hairpin: straights with a 180° arc of the given radius. */
function buildHairpinCase(radiusM: number, widthM: number, step = 5): SyntheticCase {
  const raw: LatLon[] = [];
  const line = (x0: number, y0: number, dx: number, dy: number, len: number) => {
    const n = Math.round(len / step);
    for (let i = 0; i <= n; i++) raw.push(ll(x0 + dx * (len * i) / n, y0 + dy * (len * i) / n));
    return { x: x0 + dx * len, y: y0 + dy * len };
  };
  line(-200, 0, 1, 0, 200);
  const arcLen = Math.PI * radiusM;
  const n = Math.max(2, Math.round(arcLen / step));
  for (let i = 1; i <= n; i++) {
    const a = ((90 - (180 * i) / n) * Math.PI) / 180;
    raw.push(ll(radiusM * Math.cos(a), -radiusM + radiusM * Math.sin(a)));
  }
  line(0, -2 * radiusM, -1, 0, 200);
  return {
    points: dedupe(raw).map((p) => ctrlPointFrom(p, widthM)),
    entryS: 200,
    apexS: 200 + arcLen / 2,
    exitS: 200 + arcLen,
  };
}

describe("racing-line solver on synthetic corners (characterization)", () => {
  it("90° R70 corridor ±4.4: saturates inside, never pre-positions outside", () => {
    const m = measure(buildCase("90", 12));
    expect(m.offsetAt(255)).toBeGreaterThan(3.5); // apex inside ~+4.3
    expect(m.offsetAt(200)).toBeGreaterThan(-2); // entry: no outside positioning (known limitation)
    expect(m.radiusDirectM).toBeGreaterThanOrEqual(50);
    expect(m.radiusDirectM).toBeLessThanOrEqual(66);
    expect(m.radiusWindowM).toBeGreaterThanOrEqual(72);
    expect(m.radiusWindowM).toBeLessThanOrEqual(88);
    expect(m.radiusDirectM).toBeLessThan(85); // below acceptance criterion 85 (theory 95.6)
  });

  it("40°: barely offsets, direct radius far below window radius", () => {
    const m = measure(buildCase("40", 12));
    expect(Math.abs(m.offsetAt(224))).toBeLessThan(2.5); // apex only ~+1.3 of 4.4
    expect(m.radiusDirectM).toBeGreaterThanOrEqual(70);
    expect(m.radiusDirectM).toBeLessThanOrEqual(88);
    expect(m.radiusWindowM).toBeGreaterThanOrEqual(95);
    expect(m.radiusWindowM).toBeLessThanOrEqual(115);
  });

  it("180° hairpin: inside saturates, direct radius ~56 m", () => {
    const m = measure(buildCase("180", 12));
    expect(m.offsetAt(310)).toBeGreaterThan(3.5);
    expect(m.radiusDirectM).toBeGreaterThanOrEqual(48);
    expect(m.radiusDirectM).toBeLessThanOrEqual(64);
    expect(m.radiusWindowM).toBeGreaterThanOrEqual(58);
    expect(m.radiusWindowM).toBeLessThanOrEqual(74);
  });

  it("S-bend: window nets the two arcs away (100 m) vs direct ~59 m", () => {
    const c = buildCase("S", 12);
    const m = measure(c);
    const arc1 = c.extraMarks?.find((x) => x.label === "arc1Apex");
    const arc2 = c.extraMarks?.find((x) => x.label === "arc2Apex");
    expect(arc1 && arc2).toBeTruthy();
    expect(m.offsetAt(arc1!.s)).toBeLessThan(-3);
    expect(m.offsetAt(arc2!.s)).toBeGreaterThan(3);
    expect(m.radiusDirectM).toBeGreaterThanOrEqual(51);
    expect(m.radiusDirectM).toBeLessThanOrEqual(67);
    expect(m.radiusWindowM).toBeGreaterThanOrEqual(92);
    expect(m.radiusWindowM).toBeLessThanOrEqual(108);
    expect(m.radiusWindowM).toBeGreaterThan(m.radiusDirectM + 25);
  });

  it("90° at 1.5x width: direct radius does not grow", () => {
    const narrow = measure(buildCase("90", 12));
    const wide = measure(buildCase("90", 18));
    expect(wide.offsetAt(255)).toBeGreaterThan(6);
    expect(wide.radiusDirectM).toBeLessThanOrEqual(narrow.radiusDirectM + 8);
    expect(wide.radiusDirectM).toBeLessThan(100); // below acceptance criterion 100 (theory 113)
  });

  it("depends on control-point spacing: 40 m spacing measures tighter than 5 m", () => {
    const dense = measure(buildCase("90", 12, 10));
    const sparse = measure(buildCase("90", 12, 40));
    expect(sparse.radiusDirectM).toBeLessThan(dense.radiusDirectM);
  });

  // Tight-window override (radius < 25 m -> fixed 60 m window): a genuine
  // R18 hairpin must not be inflated into a fast sweeper by the long window.
  it.each([5, 40])(
    "genuine R18 hairpin stays tight at control spacing %im (long-window override)",
    (step) => {
      const m = measure(buildHairpinCase(18, 12, step));
      expect(m.radiusWindowM).toBeLessThanOrEqual(26);
      expect(m.minSpeedKph).toBeLessThanOrEqual(85);
      expect(m.minSpeedKph).toBeGreaterThanOrEqual(45);
    },
  );
});
