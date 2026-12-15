import { describe, it } from "vitest";

import { haversineM } from "../geometry/geo";
import { sampleTrack } from "../geometry/spline";
import { DEFAULT_CAR, type LatLon, type TrackPoint } from "../model/types";
import { analyzeTrack, cornerSpeed } from "./analyze";
import { curvatureSeries } from "./racing";

const LAT0 = 47.57, LON0 = 19.04;
const KX = 111320 * Math.cos((LAT0 * Math.PI) / 180), KY = 110540;
const DEG = Math.PI / 180;
function ll(x: number, y: number): LatLon { return { lat: LAT0 + y / KY, lon: LON0 + x / KX }; }
function ctrl(p: LatLon, i: number): TrackPoint {
  return { id: `q${i}`, lat: p.lat, lon: p.lon, type: "smooth", eleMode: "terrain", eleManual: null, bankingDeg: 0, widthM: 12, locked: false };
}
function dedupe(raw: LatLon[]): LatLon[] {
  const out: LatLon[] = [];
  for (const p of raw) { const prev = out[out.length - 1]; if (prev && haversineM(prev, p) < 1) continue; out.push(p); }
  return out;
}

interface CaseDef { points: TrackPoint[]; zone: [number, number]; label: string; intendedR: number; }

function denseChicane(linkM: number, step: number): CaseDef {
  const raw: LatLon[] = [];
  const line = (x0: number, y0: number, dx: number, dy: number, len: number) => {
    const n = Math.max(1, Math.round(len / step));
    for (let i = 0; i <= n; i++) raw.push(ll(x0 + (dx * len * i) / n, y0 + (dy * len * i) / n));
    return { x: x0 + dx * len, y: y0 + dy * len };
  };
  const arc = (cx: number, cy: number, r: number, a0: number, sweep: number) => {
    const len = Math.abs((sweep * DEG) * r);
    const nn = Math.max(2, Math.round(len / step));
    for (let i = 1; i <= nn; i++) { const a = (a0 + (sweep * i) / nn) * DEG; raw.push(ll(cx + r * Math.cos(a), cy + r * Math.sin(a))); }
    const a = (a0 + sweep) * DEG;
    return { end: { x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) }, len };
  };
  line(-200, 0, 1, 0, 200);
  const a1 = arc(0, -70, 70, 90, -50);
  const hd = -50 * DEG;
  const le = line(a1.end.x, a1.end.y, Math.cos(hd), Math.sin(hd), linkM);
  const ln = { x: Math.cos((-50 + 90) * DEG), y: Math.sin((-50 + 90) * DEG) };
  const c2 = { x: le.x + 70 * ln.x, y: le.y + 70 * ln.y };
  const sa = Math.atan2(le.y - c2.y, le.x - c2.x) / DEG;
  const a2 = arc(c2.x, c2.y, 70, sa, 50);
  line(a2.end.x, a2.end.y, 1, 0, 200);
  const entryS = 200, exitS = 200 + a1.len + linkM + a2.len;
  return { points: dedupe(raw).map((p, i) => ctrl(p, i)), zone: [entryS - 20, exitS + 20], label: `dense link=${linkM} step=${step}`, intendedR: 70 };
}

function sparseChicane(linkM: number, step: number): CaseDef {
  const t = 50 * DEG;
  const v1 = { x: 0, y: 0 };
  const v2 = { x: v1.x + linkM * Math.cos(t), y: v1.y + linkM * Math.sin(t) };
  const poly = [
    { x: -1200, y: 0 }, { x: -400, y: 0 }, { x: -80, y: 0 },
    v1, v2,
    { x: v2.x + 80, y: v2.y }, { x: v2.x + 400, y: v2.y }, { x: v2.x + 1200, y: v2.y },
  ];
  // intended radius: circumradius of (prev CP, V1, V2) on the intended polygon
  const A = poly[2], B = v1, C = v2;
  const aSide = Math.hypot(B.x - C.x, B.y - C.y), bSide = Math.hypot(A.x - C.x, A.y - C.y), cSide = Math.hypot(A.x - B.x, A.y - B.y);
  const area2 = Math.abs((B.x - A.x) * (C.y - A.y) - (C.x - A.x) * (B.y - A.y));
  const Rcirc = (aSide * bSide * cSide) / (2 * area2);
  const raw: LatLon[] = [];
  poly.forEach((p, pi) => {
    const next = poly[(pi + 1) % poly.length];
    if (pi === poly.length - 1) { raw.push(ll(p.x, p.y)); return; }
    const len = Math.hypot(next.x - p.x, next.y - p.y);
    const nn = Math.max(1, Math.round(len / step));
    for (let i = 0; i < nn; i++) raw.push(ll(p.x + ((next.x - p.x) * i) / nn, p.y + ((next.y - p.y) * i) / nn));
  });
  const points = dedupe(raw).map((p, i) => ctrl(p, i));
  return { points, zone: [1200 - 90, 1200 + 220], label: `sparse link=${linkM} step=${step}`, intendedR: Rcirc };
}

/** Corridor maximum (diagnostics section 10): Rmax = Ri + (Ro-Ri)/(1-cos(Delta/2)), Delta=50deg. */
function corridorCeilingV(rFit: number): number {
  const Ri = Math.max(4, rFit - 4.4);
  const Ro = rFit + 4.4;
  const Rmax = Ri + (Ro - Ri) / (1 - Math.cos(25 * DEG));
  return cornerSpeed(1 / Rmax, 0, DEFAULT_CAR) * 3.6;
}

/** Direct smoothed (+-9 m) circumradius profile of a polyline; returns min radius + its s in [z0,z1]. */
function directMinRadius(pts: LatLon[], zone: [number, number]) {
  const kx = 111320 * Math.cos(pts[0].lat * DEG), ky = 110540;
  const xy = pts.map((p) => [(p.lon - pts[0].lon) * kx, (p.lat - pts[0].lat) * ky] as const);
  const cum = [0];
  for (let i = 1; i < xy.length; i++) cum.push(cum[i - 1] + Math.hypot(xy[i][0] - xy[i - 1][0], xy[i][1] - xy[i - 1][1]));
  const total = cum[cum.length - 1];
  const rs: [number, number][] = [];
  for (let s = 0; s <= total; s += 3) {
    let lo = 0, hi = cum.length - 1;
    while (hi - lo > 1) { const mid = (hi + lo) >> 1; if (cum[mid] <= s) lo = mid; else hi = mid; }
    const seg = cum[hi] - cum[lo] || 1;
    const t = (s - cum[lo]) / seg;
    rs.push([xy[lo][0] + (xy[hi][0] - xy[lo][0]) * t, xy[lo][1] + (xy[hi][1] - xy[lo][1]) * t]);
  }
  const curv = rs.map((p, i) => {
    if (i === 0 || i === rs.length - 1) return 0;
    const a = rs[i - 1], b = p, d = rs[i + 1];
    const abx = b[0] - a[0], aby = b[1] - a[1], bcx = d[0] - b[0], bcy = d[1] - b[1];
    const den = Math.hypot(abx, aby) * Math.hypot(bcx, bcy) * Math.hypot(d[0] - a[0], d[1] - a[1]);
    return den > 1e-9 ? (2 * (abx * bcy - aby * bcx)) / den : 0;
  });
  const sm = curv.map((_, i) => {
    let sum = 0, w = 0;
    for (let k = -3; k <= 3; k++) {
      const j = Math.min(rs.length - 1, Math.max(0, i + k));
      const wt = 4 - Math.abs(k);
      sum += curv[j] * wt; w += wt;
    }
    return sum / w;
  });
  let minR = Infinity;
  sm.forEach((k, i) => {
    const s = i * 3;
    if (s >= zone[0] && s <= zone[1]) minR = Math.min(minR, 1 / Math.max(1e-9, Math.abs(k)));
  });
  return minR;
}

function measure(c: CaseDef) {
  const a: any = analyzeTrack(c.points, false, DEFAULT_CAR, { lineSettings: { mode: "curvature", seed: 0, iterations: 64 } });
  let minV = Infinity, minVAt = 0, minR = Infinity;
  a.profile.stations.forEach((st: any, i: number) => {
    if (st.s >= c.zone[0] && st.s <= c.zone[1]) {
      if (a.speedKph[i] < minV) { minV = a.speedKph[i]; minVAt = st.s; }
      const R = Math.abs(a.lineCurvature[i]) > 1e-9 ? 1 / Math.abs(a.lineCurvature[i]) : 9999;
      minR = Math.min(minR, R);
    }
  });
  const centre = sampleTrack(c.points, false);
  const RfitDir = directMinRadius(centre, c.zone);
  const winK = curvatureSeries(centre, false);
  let RfitWin = Infinity;
  a.profile.stations.forEach((st: any, i: number) => {
    if (st.s >= c.zone[0] && st.s <= c.zone[1]) {
      const k = Math.abs(winK[i]);
      if (k > 0) RfitWin = Math.min(RfitWin, 1 / k);
    }
  });
  return {
    minV, minVAt, minR, RfitDir, RfitWin,
    ceilDirV: corridorCeilingV(RfitDir),
    ceilWinV: corridorCeilingV(RfitWin),
    ceilIntendedV: corridorCeilingV(c.intendedR),
    intendedR: c.intendedR,
  };
}

describe("zz-bench7 synthetic matrix v3", () => {
  it("links x steps x styles with corridor ceilings", () => {
    for (const style of ["dense", "sparse"] as const) {
      for (const link of [15, 25, 30, 40]) {
        for (const step of [5, 40]) {
          const c = style === "dense" ? denseChicane(link, step) : sparseChicane(link, step);
          const m = measure(c);
          console.log(
            `SYN7 ${c.label}: V=${m.minV.toFixed(0)} Rwin=${m.minR.toFixed(0)} | RfitDir=${m.RfitDir.toFixed(0)} ceilDir=${m.ceilDirV.toFixed(0)} excDir=${(m.minV - m.ceilDirV).toFixed(0)} | RfitWin=${m.RfitWin.toFixed(0)} ceilWin=${m.ceilWinV.toFixed(0)} excWin=${(m.minV - m.ceilWinV).toFixed(0)} | intendedR=${m.intendedR.toFixed(0)} ceilInt=${m.ceilIntendedV.toFixed(0)} excInt=${(m.minV - m.ceilIntendedV).toFixed(0)}`,
          );
        }
      }
    }
  }, 1200000);
});
