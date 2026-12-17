import { readFileSync } from "fs";
import { describe, it } from "vitest";

import { bearingDeg, haversineM } from "../geometry/geo";
import { analyzeTrack } from "./analyze";
import { computeRacingLine } from "./racing";

const DIR = "/tmp/opencode/montreal-bench";
const DEG = Math.PI / 180;

function load(name: string) {
  return JSON.parse(readFileSync(`${DIR}/${name}.json`, "utf8"));
}
function terrain(name: string) {
  return JSON.parse(readFileSync(`${DIR}/terrain-${name}.json`, "utf8"));
}

// Replica of curvatureSeries adaptive window with tracing.
function traceWindow(points: { lat: number; lon: number }[], closed: boolean, i: number) {
  const n = points.length;
  const count = closed && n > 1 ? n - 1 : n;
  const stepBack = (j: number) => (closed ? (j - 1 + count) % count : Math.max(0, j - 1));
  const stepForward = (j: number) => (closed ? (j + 1) % count : Math.min(count - 1, j + 1));
  const turnAt = (prev: number, ii: number, next: number) =>
    ((bearingDeg(points[ii], points[next]) - bearingDeg(points[prev], points[ii]) + 540) % 360) - 180;

  let jPrev = i, jNext = i, dPrev = 0, dNext = 0, dTheta = 0;
  let prevDone = false, nextDone = false;
  const TARGET = 90, MAXW = 55, MINW = 30;
  for (let guard = 0; guard < count; guard++) {
    const arc = (dPrev + dNext) * 0.5;
    if (dPrev > 0 && dNext > 0 && (Math.abs(dTheta) >= TARGET || arc >= MAXW || (prevDone && nextDone))) break;
    const prevIndex = stepBack(jPrev);
    const nextIndex = stepForward(jNext);
    let canPrev = !prevDone && prevIndex !== jPrev && !(dNext > 0 && prevIndex === jNext);
    let canNext = !nextDone && nextIndex !== jNext && !(dPrev > 0 && nextIndex === jPrev);
    if (!canPrev && !canNext) break;
    let grew = false;
    const tryPrevFirst = canPrev && (!canNext || dPrev <= dNext);
    for (let attempt = 0; attempt < 2 && !grew; attempt++) {
      const usePrev = attempt === 0 ? tryPrevFirst : !tryPrevFirst;
      if (usePrev) {
        if (!canPrev) continue;
        const candidate = turnAt(prevIndex, i, jNext);
        if (dPrev > 0 && dNext > 0 && arc >= MINW && Math.abs(candidate) < Math.abs(dTheta) - 1e-9) {
          prevDone = true; canPrev = false; continue;
        }
        dPrev += haversineM(points[jPrev], points[prevIndex]);
        jPrev = prevIndex; dTheta = candidate; grew = true;
      } else {
        if (!canNext) continue;
        const candidate = turnAt(jPrev, i, nextIndex);
        if (dPrev > 0 && dNext > 0 && arc >= MINW && Math.abs(candidate) < Math.abs(dTheta) - 1e-9) {
          nextDone = true; canNext = false; continue;
        }
        dNext += haversineM(points[jNext], points[nextIndex]);
        jNext = nextIndex; dTheta = candidate; grew = true;
      }
    }
    if (!grew) break;
  }
  const arc = (dPrev + dNext) * 0.5;
  // fixed windows for comparison
  const fixed = (windowM: number) => {
    let a = i, b = i, da = 0, db = 0, th = 0;
    for (let g = 0; g < count; g++) {
      const ar = (da + db) * 0.5;
      if (da > 0 && db > 0 && ar >= windowM) break;
      const pI = stepBack(a), nI = stepForward(b);
      const cP = pI !== a && !(db > 0 && pI === b);
      const cN = nI !== b && !(da > 0 && nI === a);
      if (!cP && !cN) break;
      if (cP && (!cN || da <= db)) { da += haversineM(points[a], points[pI]); a = pI; }
      else if (cN) { db += haversineM(points[b], points[nI]); b = nI; }
      else break;
      th = turnAt(a, i, b);
    }
    const ar = (da + db) * 0.5;
    return { th, da, db, R: ar >= 0.05 ? ar / Math.abs(th * DEG || 1e-9) : Infinity };
  };
  return { dPrev, dNext, dTheta, arc, prevDone, nextDone, jPrev, jNext, fixed40: fixed(40), fixed60: fixed(60), fixed70: fixed(70) };
}

describe("zz-bench2 window trace", () => {
  it("montreal T13-14 + madring T5-6 window trace", async () => {
    for (const [name, s0, s1] of [["Монреаль", 3880, 4020], ["Мадринг", 1430, 1560]] as const) {
      const p = load(name);
      const a = analyzeTrack(p.points, p.closed, p.car, {
        terrain: terrain(name), startS: p.startS ?? null, finishS: p.finishS ?? null,
        kerbs: p.kerbs ?? [], straightSections: p.straightSections ?? [], runoffs: p.runoffs ?? [],
        structures: p.structures ?? [], segments: p.segments ?? [], lineSettings: p.lineSettings,
      });
      const st = a.profile.stations;
      const line = a.line;
      console.log(`\n=== TRACE ${name} s ${s0}..${s1} heading(at station, line chord) ===`);
      for (let i = 0; i < st.length - 1; i++) {
        if (st[i].s < s0 || st[i].s > s1) continue;
        const t = traceWindow(line, true, i);
        const R = t.arc > 0.05 ? t.arc / Math.abs(t.dTheta * DEG || 1e-9) : 9999;
        console.log(
          `s=${st[i].s.toFixed(0)} v=${a.speedKph[i].toFixed(0)} off=${line[i].offsetM.toFixed(1)} Rwin=${R.toFixed(0)} dTh=${t.dTheta.toFixed(0)} dPrev=${t.dPrev.toFixed(0)}${t.prevDone ? "!" : ""} dNext=${t.dNext.toFixed(0)}${t.nextDone ? "!" : ""} | fixed40 R=${t.fixed40.R.toFixed(0)}(th${t.fixed40.th.toFixed(0)},${t.fixed40.da.toFixed(0)}/${t.fixed40.db.toFixed(0)}) fixed60 R=${t.fixed60.R.toFixed(0)}(th${t.fixed60.th.toFixed(0)}) fixed70 R=${t.fixed70.R.toFixed(0)}(th${t.fixed70.th.toFixed(0)})`,
        );
      }
    }
  }, 120000);
});
