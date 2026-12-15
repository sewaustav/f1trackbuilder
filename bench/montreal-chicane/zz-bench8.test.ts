import { readFileSync } from "fs";
import { describe, it } from "vitest";

import { analyzeTrack } from "./analyze";

const DIR = "/tmp/opencode/montreal-bench";
const KY = 110540;

function loadMontreal() {
  const p = JSON.parse(readFileSync(`${DIR}/Монреаль.json`, "utf8"));
  const terrain = JSON.parse(readFileSync(`${DIR}/terrain-Монреаль.json`, "utf8"));
  return { p, terrain };
}

function runChicaneMin(points: any[]) {
  const { p, terrain } = loadMontreal();
  const a: any = analyzeTrack(points, p.closed, p.car, {
    terrain, startS: p.startS ?? null, finishS: p.finishS ?? null, kerbs: p.kerbs ?? [],
    straightSections: p.straightSections ?? [], runoffs: p.runoffs ?? [], structures: p.structures ?? [],
    segments: p.segments ?? [], lineSettings: p.lineSettings,
  });
  let minV = Infinity, minAt = 0;
  a.profile.stations.forEach((st: any, i: number) => {
    if (st.s >= 3880 && st.s <= 4020 && a.speedKph[i] < minV) { minV = a.speedKph[i]; minAt = st.s; }
  });
  return { minV, minAt, lap: a.lapTimeS };
}

function shifted(points: any[], shifts: Map<number, [number, number]>) {
  return points.map((pt, i) => {
    const sh = shifts.get(i);
    if (!sh) return pt;
    const [dx, dy] = sh; // dx east m, dy north m
    const kx = 111320 * Math.cos((pt.lat * Math.PI) / 180);
    return { ...pt, lat: pt.lat + dy / KY, lon: pt.lon + dx / kx };
  });
}

describe("zz-bench8 montreal perturbation robustness", () => {
  it("shift chicane CPs 59-62 by 1-2 m", () => {
    const { p } = loadMontreal();
    const base = runChicaneMin(p.points);
    console.log(`PERT base: min=${base.minV.toFixed(1)}@${base.minAt.toFixed(0)} lap=${base.lap.toFixed(2)}`);
    const results: { label: string; minV: number }[] = [];
    const vecs: [number, number][] = [[2, 0], [-2, 0], [0, 2], [0, -2], [1.5, 1.5], [-1.5, -1.5], [2, 1], [-1, 2], [1, -2], [-2, -1]];
    for (const cp of [60, 61]) {
      for (const v of vecs) {
        const pts = shifted(p.points, new Map([[cp, v]]));
        const r = runChicaneMin(pts);
        results.push({ label: `cp${cp}(${v[0]},${v[1]})`, minV: r.minV });
        console.log(`PERT cp${cp} shift(${v[0]},${v[1]}): min=${r.minV.toFixed(1)}@${r.minAt.toFixed(0)} d=${(r.minV - base.minV).toFixed(1)}`);
      }
    }
    // joint shifts of both apexes
    const joints: { label: string; map: Map<number, [number, number]> }[] = [
      { label: "both60+61 (2,0)", map: new Map([[60, [2, 0]], [61, [2, 0]]]) },
      { label: "both60+61 (0,-2)", map: new Map([[60, [0, -2]], [61, [0, -2]]]) },
      { label: "both60+61 (1.5,1.5)", map: new Map([[60, [1.5, 1.5]], [61, [1.5, 1.5]]]) },
      { label: "opp 60(2,0) 61(-2,0)", map: new Map([[60, [2, 0]], [61, [-2, 0]]]) },
      { label: "opp 60(-2,0) 61(2,0)", map: new Map([[60, [-2, 0]], [61, [2, 0]]]) },
      { label: "opp 60(0,2) 61(0,-2)", map: new Map([[60, [0, 2]], [61, [0, -2]]]) },
      { label: "opp 60(0,-2) 61(0,2)", map: new Map([[60, [0, -2]], [61, [0, 2]]]) },
      { label: "cp59 (2,0)", map: new Map([[59, [2, 0]]]) },
      { label: "cp59 (0,-2)", map: new Map([[59, [0, -2]]]) },
      { label: "cp62 (2,0)", map: new Map([[62, [2, 0]]]) },
      { label: "cp62 (0,2)", map: new Map([[62, [0, 2]]]) },
      { label: "all59-62 (1,1)", map: new Map([[59, [1, 1]], [60, [1, 1]], [61, [1, 1]], [62, [1, 1]]]) },
      { label: "all59-62 (-1.5,-1)", map: new Map([[59, [-1.5, -1]], [60, [-1.5, -1]], [61, [-1.5, -1]], [62, [-1.5, -1]]]) },
    ];
    for (const j of joints) {
      const pts = shifted(p.points, j.map);
      const r = runChicaneMin(pts);
      results.push({ label: j.label, minV: r.minV });
      console.log(`PERT ${j.label}: min=${r.minV.toFixed(1)}@${r.minAt.toFixed(0)} d=${(r.minV - base.minV).toFixed(1)}`);
    }
    const vals = results.map((r) => r.minV);
    const lo = Math.min(...vals), hi = Math.max(...vals);
    const loR = results.find((r) => r.minV === lo)!, hiR = results.find((r) => r.minV === hi)!;
    console.log(`PERT SUMMARY: base=${base.minV.toFixed(1)} perturbed range=[${lo.toFixed(1)} (${loR.label}) .. ${hi.toFixed(1)} (${hiR.label})] span=${(hi - lo).toFixed(1)} maxAbsDevFromBase=${Math.max(Math.abs(lo - base.minV), Math.abs(hi - base.minV)).toFixed(1)} n=${vals.length}`);
  }, 900000);
});
