import { existsSync, readFileSync, writeFileSync } from "fs";
import { describe, it } from "vitest";

import { analyzeTrack } from "./analyze";
import { buildDisplayCorners } from "./corners";

const DIR = "/tmp/opencode/montreal-bench";

function load(name: string) { return JSON.parse(readFileSync(`${DIR}/${name}.json`, "utf8")); }
function terrain(name: string) { return JSON.parse(readFileSync(`${DIR}/terrain-${name}.json`, "utf8")); }

function wrapDist(a: number, b: number, L: number) {
  let d = Math.abs(a - b) % L;
  return Math.min(d, L - d);
}
function winMinAbs(a: any, center: number, half: number) {
  const L = a.profile.lengthM;
  let m = Infinity, at = 0;
  a.profile.stations.forEach((st: any, i: number) => {
    if (wrapDist(st.s, center, L) <= half && a.speedKph[i] < m) { m = a.speedKph[i]; at = st.s; }
  });
  return { v: m, at };
}
function winMinLap(a: any, lapCenter: number, half: number) {
  const L = a.profile.lengthM;
  const origin = a.lapOriginS;
  let m = Infinity, at = 0;
  a.profile.stations.forEach((st: any, i: number) => {
    const lap = ((st.s - origin) % L + L) % L;
    let d = Math.abs(lap - lapCenter); d = Math.min(d, L - d);
    if (d <= half && a.speedKph[i] < m) { m = a.speedKph[i]; at = lap; }
  });
  return { v: m, at };
}

const GUARDS: Record<string, { label: string; kind: "abs" | "lap"; at: number }[]> = {
  "спа": [
    { label: "Spa2445", kind: "abs", at: 2445 },
    { label: "Spa3070", kind: "abs", at: 3070 },
    { label: "Spa4530", kind: "abs", at: 4530 },
    { label: "Spa6805", kind: "abs", at: 6805 },
    { label: "Spa390LaSource", kind: "abs", at: 390 },
    { label: "SpaBusStop6780", kind: "abs", at: 6780 },
  ],
  "Мадринг": [
    { label: "Mad1945", kind: "lap", at: 1945 },
    { label: "Mad4035", kind: "lap", at: 4035 },
    { label: "Mad5285", kind: "lap", at: 5285 },
    { label: "MadT5T6zone", kind: "lap", at: 1625 },
  ],
  "Монреаль": [
    { label: "MonT13", kind: "abs", at: 3921 },
    { label: "MonT14", kind: "abs", at: 3952 },
    { label: "MonChiMin3910-3990", kind: "abs", at: 3950 },
  ],
};

describe("zz-bench4 guards+delta", () => {
  it("all tracks summary vs baseline snapshot", () => {
    const snapPath = `${DIR}/baseline-speeds.json`;
    const haveSnap = existsSync(snapPath);
    const snap: any = haveSnap ? JSON.parse(readFileSync(snapPath, "utf8")) : {};
    const newSnap: any = {};
    for (const name of ["Монреаль", "Мадринг", "спа"]) {
      const p = load(name);
      const a: any = analyzeTrack(p.points, p.closed, p.car, {
        terrain: terrain(name), startS: p.startS ?? null, finishS: p.finishS ?? null,
        kerbs: p.kerbs ?? [], straightSections: p.straightSections ?? [], runoffs: p.runoffs ?? [],
        structures: p.structures ?? [], segments: p.segments ?? [], lineSettings: p.lineSettings,
      });
      newSnap[name] = a.speedKph;
      console.log(`\n## ${name} lap=${a.lapTimeS.toFixed(2)} top=${a.topSpeedKph.toFixed(0)}`);
      for (const g of GUARDS[name]) {
        const r = g.kind === "abs" ? winMinAbs(a, g.at, 40) : winMinLap(a, g.at, 40);
        console.log(` ${g.label}: min40=${r.v.toFixed(1)}@${r.at.toFixed(0)}`);
      }
      const disp = buildDisplayCorners(a, p.corners ?? []);
      console.log(" manual: " + disp.map((c: any) => `T${c.number}=${c.minSpeedKph?.toFixed(0) ?? "-"}`).join(" "));
      if (haveSnap && snap[name]) {
        const base = snap[name] as number[];
        let maxD = 0, maxAt = 0, n2 = 0, n5 = 0;
        const n = Math.min(base.length, a.speedKph.length);
        for (let i = 0; i < n; i++) {
          const d = Math.abs(a.speedKph[i] - base[i]);
          if (d > maxD) { maxD = d; maxAt = a.profile.stations[i].s; }
          if (d > 2) n2++;
          if (d > 5) n5++;
        }
        console.log(` DELTA vs baseline: max|Δ|=${maxD.toFixed(1)}@${maxAt.toFixed(0)} lapΔ=${(a.lapTimeS - snap[`${name}__lap`]).toFixed(2)}s stations>2:${n2} >5:${n5}`);
      }
    }
    if (!haveSnap) {
      for (const name of ["Монреаль", "Мадринг", "спа"]) {
        const p = load(name);
        const a: any = analyzeTrack(p.points, p.closed, p.car, {
          terrain: terrain(name), startS: p.startS ?? null, finishS: p.finishS ?? null,
          kerbs: p.kerbs ?? [], straightSections: p.straightSections ?? [], runoffs: p.runoffs ?? [],
          structures: p.structures ?? [], segments: p.segments ?? [], lineSettings: p.lineSettings,
        });
        newSnap[`${name}__lap`] = a.lapTimeS;
      }
      writeFileSync(snapPath, JSON.stringify(newSnap));
      console.log("\n[baseline snapshot written]");
    }
  }, 300000);
});
