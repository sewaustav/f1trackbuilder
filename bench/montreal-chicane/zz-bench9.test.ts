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
function mins(points: any[]) {
  const { p, terrain } = loadMontreal();
  const a: any = analyzeTrack(points, p.closed, p.car, {
    terrain, startS: p.startS ?? null, finishS: p.finishS ?? null, kerbs: p.kerbs ?? [],
    straightSections: p.straightSections ?? [], runoffs: p.runoffs ?? [], structures: p.structures ?? [],
    segments: p.segments ?? [], lineSettings: p.lineSettings,
  });
  const win = (lo: number, hi: number) => {
    let m = Infinity;
    a.profile.stations.forEach((st: any, i: number) => { if (st.s >= lo && st.s <= hi) m = Math.min(m, a.speedKph[i]); });
    return m;
  };
  return { complex: win(3880, 4020), t14: win(3935, 3975), t13: win(3895, 3935) };
}
function shifted(points: any[], shifts: Map<number, [number, number]>) {
  return points.map((pt, i) => {
    const sh = shifts.get(i);
    if (!sh) return pt;
    const [dx, dy] = sh;
    const kx = 111320 * Math.cos((pt.lat * Math.PI) / 180);
    return { ...pt, lat: pt.lat + dy / KY, lon: pt.lon + dx / kx };
  });
}

describe("zz-bench9 1m shifts", () => {
  it("1m shifts of CP60/CP61", () => {
    const { p } = loadMontreal();
    const base = mins(p.points);
    console.log(`P9 base complex=${base.complex.toFixed(1)} t13=${base.t13.toFixed(1)} t14=${base.t14.toFixed(1)}`);
    const dirs: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7], [-0.7, -0.7], [0.7, -0.7], [-0.7, 0.7]];
    const rows: { label: string; c: number; t14: number }[] = [];
    for (const cp of [60, 61]) {
      for (const v of dirs) {
        const r = mins(shifted(p.points, new Map([[cp, v]])));
        rows.push({ label: `cp${cp}(${v[0]},${v[1]})`, c: r.complex, t14: r.t14 });
        console.log(`P9 cp${cp}(${v[0]},${v[1]}): complex=${r.complex.toFixed(1)} (d=${(r.complex - base.complex).toFixed(1)}) t14=${r.t14.toFixed(1)} (d=${(r.t14 - base.t14).toFixed(1)})`);
      }
    }
    for (const [label, map] of [
      ["opp60(1,0)61(-1,0)", new Map<number, [number, number]>([[60, [1, 0]], [61, [-1, 0]]])],
      ["opp60(-1,0)61(1,0)", new Map<number, [number, number]>([[60, [-1, 0]], [61, [1, 0]]])],
      ["both(0,1)", new Map<number, [number, number]>([[60, [0, 1]], [61, [0, 1]]])],
      ["both(1,0)", new Map<number, [number, number]>([[60, [1, 0]], [61, [1, 0]]])],
    ] as const) {
      const r = mins(shifted(p.points, map));
      rows.push({ label, c: r.complex, t14: r.t14 });
      console.log(`P9 ${label}: complex=${r.complex.toFixed(1)} (d=${(r.complex - base.complex).toFixed(1)}) t14=${r.t14.toFixed(1)} (d=${(r.t14 - base.t14).toFixed(1)})`);
    }
    const cs = rows.map((r) => r.c), t14s = rows.map((r) => r.t14);
    console.log(`P9 SUMMARY complex span=${(Math.max(...cs) - Math.min(...cs)).toFixed(1)} [${Math.min(...cs).toFixed(1)}..${Math.max(...cs).toFixed(1)}] maxDev=${Math.max(...cs.map((v) => Math.abs(v - base.complex))).toFixed(1)} | t14 span=${(Math.max(...t14s) - Math.min(...t14s)).toFixed(1)} [${Math.min(...t14s).toFixed(1)}..${Math.max(...t14s).toFixed(1)}] maxDev=${Math.max(...t14s.map((v) => Math.abs(v - base.t14))).toFixed(1)}`);
  }, 900000);
});
