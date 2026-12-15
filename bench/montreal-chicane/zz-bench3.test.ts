import { readFileSync } from "fs";
import { describe, it } from "vitest";

import { bearingDeg, haversineM } from "../geometry/geo";
import { analyzeTrack } from "./analyze";

const DIR = "/tmp/opencode/montreal-bench";
const DEG = Math.PI / 180;

function load(name: string) { return JSON.parse(readFileSync(`${DIR}/${name}.json`, "utf8")); }
function terrain(name: string) { return JSON.parse(readFileSync(`${DIR}/terrain-${name}.json`, "utf8")); }

function directRadiusProfile(pts: { lat: number; lon: number }[], closed: boolean) {
  const count = closed ? pts.length - 1 : pts.length;
  const kx = 111320 * Math.cos(pts[0].lat * Math.PI / 180), ky = 110540;
  const xy = pts.slice(0, count).map((p) => [(p.lon - pts[0].lon) * kx, (p.lat - pts[0].lat) * ky] as const);
  // resample 3m
  const cum = [0];
  for (let i = 1; i <= count; i++) {
    const a = xy[i - 1], b = xy[i % count];
    cum.push(cum[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1]));
  }
  const total = cum[cum.length - 1];
  const rs: [number, number][] = [];
  for (let s = 0; s <= total; s += 3) {
    let lo = 0, hi = cum.length - 1;
    while (hi - lo > 1) { const mid = (hi + lo) >> 1; if (cum[mid] <= s) lo = mid; else hi = mid; }
    const seg = cum[hi] - cum[lo] || 1;
    const t = (s - cum[lo]) / seg;
    const a = xy[lo % count], b = xy[hi % count];
    rs.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
  }
  const curv = rs.map((p, i) => {
    const a = rs[(i - 1 + rs.length) % rs.length], b = p, d = rs[(i + 1) % rs.length];
    const abx = b[0] - a[0], aby = b[1] - a[1], bcx = d[0] - b[0], bcy = d[1] - b[1];
    const den = Math.hypot(abx, aby) * Math.hypot(bcx, bcy) * Math.hypot(d[0] - a[0], d[1] - a[1]);
    return den > 1e-9 ? (2 * (abx * bcy - aby * bcx)) / den : 0;
  });
  const smoothed = curv.map((_, i) => {
    let sum = 0, wsum = 0;
    for (let k = -3; k <= 3; k++) {
      const j = (i + k + rs.length) % rs.length;
      const w = 4 - Math.abs(k);
      sum += curv[j] * w; wsum += w;
    }
    return sum / wsum;
  });
  return { rsS: rs.map((_, i) => i * 3), directK: smoothed, total };
}

interface Trace { dPrev: number; dNext: number; dTheta: number; arc: number; prevDone: boolean; nextDone: boolean; }
function traceWindow(points: { lat: number; lon: number }[], closed: boolean, i: number): Trace {
  const n = points.length;
  const count = closed && n > 1 ? n - 1 : n;
  const stepBack = (j: number) => (closed ? (j - 1 + count) % count : Math.max(0, j - 1));
  const stepForward = (j: number) => (closed ? (j + 1) % count : Math.min(count - 1, j + 1));
  const turnAt = (prev: number, ii: number, next: number) =>
    ((bearingDeg(points[ii], points[next]) - bearingDeg(points[prev], points[ii]) + 540) % 360) - 180;
  let jPrev = i, jNext = i, dPrev = 0, dNext = 0, dTheta = 0;
  let prevDone = false, nextDone = false;
  for (let guard = 0; guard < count; guard++) {
    const arc = (dPrev + dNext) * 0.5;
    if (dPrev > 0 && dNext > 0 && (Math.abs(dTheta) >= 90 || arc >= 55 || (prevDone && nextDone))) break;
    const prevIndex = stepBack(jPrev), nextIndex = stepForward(jNext);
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
        if (dPrev > 0 && dNext > 0 && arc >= 30 && Math.abs(candidate) < Math.abs(dTheta) - 1e-9) { prevDone = true; canPrev = false; continue; }
        dPrev += haversineM(points[jPrev], points[prevIndex]); jPrev = prevIndex; dTheta = candidate; grew = true;
      } else {
        if (!canNext) continue;
        const candidate = turnAt(jPrev, i, nextIndex);
        if (dPrev > 0 && dNext > 0 && arc >= 30 && Math.abs(candidate) < Math.abs(dTheta) - 1e-9) { nextDone = true; canNext = false; continue; }
        dNext += haversineM(points[jNext], points[nextIndex]); jNext = nextIndex; dTheta = candidate; grew = true;
      }
    }
    if (!grew) break;
  }
  return { dPrev, dNext, dTheta, arc: (dPrev + dNext) * 0.5, prevDone, nextDone };
}

function analyze(name: string) {
  const p = load(name);
  return { p, a: analyzeTrack(p.points, p.closed, p.car, {
    terrain: terrain(name), startS: p.startS ?? null, finishS: p.finishS ?? null,
    kerbs: p.kerbs ?? [], straightSections: p.straightSections ?? [], runoffs: p.runoffs ?? [],
    structures: p.structures ?? [], segments: p.segments ?? [], lineSettings: p.lineSettings,
  }) };
}

describe("zz-bench3 direct radius + both-stop catalogue", () => {
  it("direct smoothed radius around zones", () => {
    const zones: Record<string, [number, number][]> = {
      "Монреаль": [[3860, 4030]],
      "Мадринг": [[1400, 1580]],
      "спа": [[6650, 6900], [340, 430]],
    };
    for (const name of Object.keys(zones)) {
      const { a } = analyze(name);
      const prof = directRadiusProfile(a.line, true);
      const st = a.profile.stations;
      console.log(`\n=== DIRECT ${name} (line, smoothed +-9m) ===`);
      for (const [s0, s1] of zones[name]) {
        let minR = Infinity, minS = 0;
        // profile s is along line length; station s along centreline - approximately aligned (start same origin?) line length differs slightly.
        // Instead map by nearest line point index fraction.
        for (let i = 0; i < prof.rsS.length; i++) {
          const frac = prof.total > 0 ? prof.rsS[i] / prof.total : 0;
          const sApprox = frac * a.profile.lengthM;
          if (sApprox >= s0 && sApprox <= s1) {
            const R = 1 / Math.max(1e-9, Math.abs(prof.directK[i]));
            if (R < minR) { minR = R; minS = sApprox; }
          }
        }
        console.log(`zone ${s0}-${s1}: directRmin=${minR.toFixed(1)} @~${minS.toFixed(0)}`);
        // print profile every ~15m
        let last = -1e9;
        for (let i = 0; i < prof.rsS.length; i++) {
          const frac = prof.total > 0 ? prof.rsS[i] / prof.total : 0;
          const sApprox = frac * a.profile.lengthM;
          if (sApprox < s0 || sApprox > s1 || sApprox - last < 15) continue;
          last = sApprox;
          const R = 1 / Math.max(1e-9, Math.abs(prof.directK[i]));
          console.log(`  s~${sApprox.toFixed(0)} directR=${R.toFixed(0)}${prof.directK[i] >= 0 ? "R" : "L"}`);
        }
      }
      void st;
    }
  }, 120000);

  it("both-stop catalogue per track", () => {
    for (const name of ["Монреаль", "Мадринг", "спа"]) {
      const { a } = analyze(name);
      const st = a.profile.stations;
      const line = a.line;
      const count = line.length - 1;
      type Run = { start: number; end: number; minR: number; minV: number };
      const runs: Run[] = [];
      let cur: Run | null = null;
      for (let i = 0; i < count; i++) {
        const t = traceWindow(line, true, i);
        const R = t.arc > 0.05 && Math.abs(t.dTheta) > 1 ? t.arc / Math.abs(t.dTheta * DEG) : Infinity;
        const both = t.prevDone && t.nextDone && t.arc <= 40 && R < 90;
        if (both) {
          if (!cur) cur = { start: st[i].s, end: st[i].s, minR: R, minV: a.speedKph[i] };
          cur.end = st[i].s; cur.minR = Math.min(cur.minR, R); cur.minV = Math.min(cur.minV, a.speedKph[i]);
        } else {
          if (cur) { runs.push(cur); cur = null; }
        }
      }
      if (cur) runs.push(cur);
      console.log(`\n=== BOTH-STOP ${name}: ${runs.length} runs (arc<=40,Rwin<90) ===`);
      for (const r of runs) {
        console.log(` s ${r.start.toFixed(0)}..${r.end.toFixed(0)} len=${(r.end - r.start).toFixed(0)} minRwin=${r.minR.toFixed(0)} minV=${r.minV.toFixed(0)}`);
      }
    }
  }, 300000);
});
