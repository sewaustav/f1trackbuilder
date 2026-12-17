import { existsSync, readFileSync, writeFileSync } from "fs";
import { describe, it } from "vitest";

import { haversineM } from "../geometry/geo";
import { analyzeTrack, cornerSpeed, type TrackAnalysis } from "./analyze";
import { buildDisplayCorners } from "./corners";
import { buildTerrainQuery } from "./terrain";
import { curvatureSeries } from "./racing";

const DIR = "/tmp/opencode/montreal-bench";
const NAMES = ["Монреаль", "Мадринг", "спа"];

interface Proj {
  name: string;
  points: any[];
  closed: boolean;
  car: any;
  lineSettings: any;
  startS: number | null;
  finishS: number | null;
  kerbs: any[];
  straightSections: any[];
  runoffs: any[];
  structures: any[];
  segments: any[];
  corners: any[];
}

function load(name: string): Proj {
  return JSON.parse(readFileSync(`${DIR}/${name}.json`, "utf8"));
}

async function terrainFor(p: Proj) {
  const cache = `${DIR}/terrain-${p.name}.json`;
  if (existsSync(cache)) return JSON.parse(readFileSync(cache, "utf8"));
  const q = buildTerrainQuery(p.points, p.closed);
  const pts: { lat: number; lon: number }[] = [];
  const out: any[] = [];
  for (let i = 0; i < q.length; i += 400) {
    const slice = q.slice(i, i + 400);
    const res = await fetch("http://localhost:8080/api/v1/elevation/batch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ points: slice.map((x) => ({ lat: x.lat, lon: x.lon })) }),
    });
    const data: any = await res.json();
    slice.forEach((x, j) => out.push({ s: x.s, lat: x.lat, lon: x.lon, ele: data.elevations?.[j] ?? 0 }));
    pts.push();
  }
  writeFileSync(cache, JSON.stringify(out));
  return out;
}

function optsFor(p: Proj, terrain: any[]) {
  return {
    terrain,
    startS: p.startS ?? null,
    finishS: p.finishS ?? null,
    kerbs: p.kerbs ?? [],
    straightSections: p.straightSections ?? [],
    runoffs: p.runoffs ?? [],
    structures: p.structures ?? [],
    segments: p.segments ?? [],
    lineSettings: p.lineSettings,
  };
}

function wrapDist(a: number, b: number, L: number) {
  let d = Math.abs(a - b) % L;
  return Math.min(d, L - d);
}
function signedWrap(from: number, to: number, L: number) {
  let d = (to - from) % L;
  if (d > L / 2) d -= L;
  if (d < -L / 2) d += L;
  return d;
}

function summarize(p: Proj, a: TrackAnalysis, label: string) {
  const L = a.profile.lengthM;
  const st = a.profile.stations;
  const disp = buildDisplayCorners(a, p.corners ?? []);
  console.log(`\n=== ${label} ${p.name} len=${L.toFixed(0)} lap=${a.lapTimeS.toFixed(2)}s top=${a.topSpeedKph.toFixed(0)} nPts=${p.points.length} nSt=${st.length} ===`);
  for (const c of disp) {
    let winMin = Infinity, winMinS = 0, winMinR = Infinity, winMinRs = 0;
    let winMinC = Infinity;
    for (let i = 0; i < st.length; i++) {
      if (wrapDist(st[i].s, c.apexS, L) <= 45) {
        if (a.speedKph[i] < winMin) { winMin = a.speedKph[i]; winMinS = st[i].s; }
        const r = 1 / Math.max(1e-9, Math.abs(a.lineCurvature[i]));
        if (r < winMinR) { winMinR = r; winMinRs = st[i].s; }
        const rc = 1 / Math.max(1e-9, Math.abs(st[i].curvature));
        winMinC = Math.min(winMinC, rc);
      }
    }
    console.log(
      `T${c.number} apexS=${c.apexS.toFixed(0)} lap=${c.lapApexS.toFixed(0)} dir=${c.direction ?? "-"} autoMin=${c.minSpeedKph?.toFixed(0) ?? "-"} win45Min=${winMin.toFixed(0)}@${winMinS.toFixed(0)} RlineWin=${winMinR.toFixed(0)}@${winMinRs.toFixed(0)} RcenterWin=${winMinC.toFixed(0)}`,
    );
  }
  return disp;
}

function dumpWindow(p: Proj, a: TrackAnalysis, centerNumber: string, half = 180) {
  const L = a.profile.lengthM;
  const st = a.profile.stations;
  const disp = buildDisplayCorners(a, p.corners ?? []);
  const c = disp.find((x) => x.number === centerNumber);
  if (!c) return;
  console.log(`\n--- DUMP ${p.name} around T${centerNumber} apexS=${c.apexS.toFixed(1)} every ~10m (s,speed,Rline,Rcenter,offset,width,bank,grip,surf) ---`);
  // resample by station stride to approx 8-10m
  let lastPrint = -1e9;
  for (let i = 0; i < st.length; i++) {
    const rel = signedWrap(c.apexS, st[i].s, L);
    if (Math.abs(rel) > half) continue;
    if (st[i].s - lastPrint < 8 && rel > -half + 8) continue;
    if (Math.abs(st[i].s - lastPrint) < 8) continue;
    lastPrint = st[i].s;
    const rl = a.lineCurvature[i] !== 0 ? 1 / Math.abs(a.lineCurvature[i]) : 9999;
    const rc = st[i].curvature !== 0 ? 1 / Math.abs(st[i].curvature) : 9999;
    console.log(
      `s=${st[i].s.toFixed(0).padStart(5)} rel=${rel.toFixed(0).padStart(4)} v=${a.speedKph[i].toFixed(0).padStart(3)} Rline=${rl.toFixed(0).padStart(4)}${a.lineCurvature[i] >= 0 ? "R" : "L"} Rcent=${rc.toFixed(0).padStart(4)} off=${(a.line[i]?.offsetM ?? 0).toFixed(1).padStart(5)} w=${st[i].widthM.toFixed(1)} bank=${st[i].bankingDeg.toFixed(1)} grip=${st[i].surfaceGripFactor.toFixed(2)} ctrl=${st[i].controlIndex ?? "-"} seg=${st[i].segmentIndex}`,
    );
  }
  // control points near window
  console.log(`control points near T${centerNumber}:`);
  const ctrlS = a.profile.controlS;
  p.points.forEach((pt, idx) => {
    const rel = signedWrap(c.apexS, ctrlS[idx], L);
    if (Math.abs(rel) <= half + 60) {
      console.log(` ctrl#${idx} S=${ctrlS[idx].toFixed(0)} rel=${rel.toFixed(0)} type=${pt.type} w=${pt.widthM} ${pt.lat.toFixed(5)},${pt.lon.toFixed(5)}`);
    }
  });
  console.log(`kerbs near: ${JSON.stringify((p.kerbs ?? []).filter((k: any) => Math.abs(signedWrap(c.apexS, k.startS, L)) <= half + 100 || Math.abs(signedWrap(c.apexS, k.endS, L)) <= half + 100))}`);
}

function extraCurvatures(p: Proj, a: TrackAnalysis) {
  // direct (3-point circumcircle on ~4m resample) vs window, for line points near montage T13/14 & madring T5/6
  const line = a.line;
  const count = line.length - 1;
  const direct = new Array<number>(count).fill(0);
  for (let i = 0; i < count; i++) {
    const prev = line[(i - 1 + count) % count], cur = line[i], nxt = line[(i + 1) % count];
    const ax = prev.lon, ay = prev.lat, bx = cur.lon, by = cur.lat, cx = nxt.lon, cy = nxt.lat;
    // use haversine lengths + cross approx via bearings
    const ab = haversineM(prev, cur), bc = haversineM(cur, nxt), ca = haversineM(nxt, prev);
    // turn angle via heron? use coords scaled
    const kx = 111320 * Math.cos(cur.lat * Math.PI / 180), ky = 110540;
    const abx = (bx - ax) * kx, aby = (by - ay) * ky;
    const bcx = (cx - bx) * kx, bcy = (cy - by) * ky;
    const cax = (ax - cx) * kx, cay = (ay - cy) * ky;
    const cross = abx * bcy - aby * bcx;
    const den = ab * bc * ca;
    direct[i] = den > 1e-9 ? (2 * cross) / den : 0;
  }
  return direct;
}

describe("zz-bench baseline", () => {
  it("montreal+madring+spa baseline", async () => {
    for (const name of NAMES) {
      const p = load(name);
      const terrain = await terrainFor(p);
      const a = analyzeTrack(p.points, p.closed, p.car, optsFor(p, terrain));
      summarize(p, a, "BASE");
      if (name === "Монреаль") {
        dumpWindow(p, a, "13", 200);
        dumpWindow(p, a, "14", 200);
        const direct = extraCurvatures(p, a);
        const st = a.profile.stations;
        const L = a.profile.lengthM;
        const disp = buildDisplayCorners(a, p.corners ?? []);
        for (const num of ["13", "14", "12"]) {
          const c = disp.find((x) => x.number === num)!;
          let minRw = Infinity, minRd = Infinity, atW = 0, atD = 0;
          for (let i = 0; i < st.length - 1; i++) {
            if (wrapDist(st[i].s, c.apexS, L) <= 60) {
              const rw = 1 / Math.max(1e-9, Math.abs(a.lineCurvature[i]));
              const rd = 1 / Math.max(1e-9, Math.abs(direct[i]));
              if (rw < minRw) { minRw = rw; atW = st[i].s; }
              if (rd < minRd) { minRd = rd; atD = st[i].s; }
            }
          }
          console.log(`CURV T${num}: minR window=${minRw.toFixed(1)}@${atW.toFixed(0)} direct3pt=${minRd.toFixed(1)}@${atD.toFixed(0)}`);
        }
        // also centreline direct curvatures of the spline itself (stations curvature is 3pt on samples)
      }
      if (name === "Мадринг") {
        dumpWindow(p, a, "5", 200);
        dumpWindow(p, a, "6", 200);
      }
    }
  }, 180000);
});
