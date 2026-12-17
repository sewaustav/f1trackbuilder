import { readFileSync, existsSync } from "fs";
import { describe, it } from "vitest";

import { haversineM } from "../geometry/geo";
import { DEFAULT_CAR, type LatLon, type TrackPoint } from "../model/types";
import { analyzeTrack } from "./analyze";

const DIR = "/tmp/opencode/montreal-bench";
const LAT0 = 47.57, LON0 = 19.04;
const KX = 111320 * Math.cos((LAT0 * Math.PI) / 180), KY = 110540;
function ll(x: number, y: number): LatLon { return { lat: LAT0 + y / KY, lon: LON0 + x / KX }; }
function dedupe(raw: LatLon[]): LatLon[] {
  const out: LatLon[] = [];
  for (const p of raw) { const prev = out[out.length - 1]; if (prev && haversineM(prev, p) < 1) continue; out.push(p); }
  return out;
}
function ctrl(p: LatLon): TrackPoint {
  return { id: `p${p.lat.toFixed(6)}${p.lon.toFixed(6)}`, lat: p.lat, lon: p.lon, type: "smooth", eleMode: "terrain", eleManual: null, bankingDeg: 0, widthM: 12, locked: false };
}

/** Straight - arc R70 (+50) - link straight L - arc R70 (-50) - straight. Marks entry/apex1/linkMid/apex2/exit s. */
function shortLinkChicane(linkM: number, step: number) {
  const raw: LatLon[] = [];
  const line = (x0: number, y0: number, dx: number, dy: number, len: number) => {
    const n = Math.round(len / step);
    for (let i = 0; i <= n; i++) raw.push(ll(x0 + (dx * len * i) / n, y0 + (dy * len * i) / n));
    return { x: x0 + dx * len, y: y0 + dy * len };
  };
  const arc = (cx: number, cy: number, r: number, a0: number, sweep: number) => {
    const len = Math.abs((sweep * Math.PI) / 180) * r;
    const nn = Math.max(2, Math.round(len / step));
    for (let i = 1; i <= nn; i++) { const a = ((a0 + (sweep * i) / nn) * Math.PI) / 180; raw.push(ll(cx + r * Math.cos(a), cy + r * Math.sin(a))); }
    const a = ((a0 + sweep) * Math.PI) / 180;
    return { end: { x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) }, len };
  };
  line(-200, 0, 1, 0, 200);
  const a1 = arc(0, -70, 70, 90, -50); // right turn (clockwise) like Montreal T13
  const hd = (-50 * Math.PI) / 180;
  const linkEnd = line(a1.end.x, a1.end.y, Math.cos(hd), Math.sin(hd), linkM);
  // second arc: centre is to the left of heading at linkEnd
  const headingDeg = -50;
  const leftNormal = { x: Math.cos((headingDeg + 90) * Math.PI / 180), y: Math.sin((headingDeg + 90) * Math.PI / 180) };
  const c2 = { x: linkEnd.x + 70 * leftNormal.x, y: linkEnd.y + 70 * leftNormal.y };
  const startAng = Math.atan2(linkEnd.y - c2.y, linkEnd.x - c2.x) * 180 / Math.PI;
  const a2 = arc(c2.x, c2.y, 70, startAng, 50); // left turn back to heading 0
  line(a2.end.x, a2.end.y, 1, 0, 200);
  return {
    points: dedupe(raw).map(ctrl),
    entryS: 200, apex1S: 200 + a1.len / 2, linkMidS: 200 + a1.len + linkM / 2,
    apex2S: 200 + a1.len + linkM + a2.len / 2, exitS: 200 + a1.len + linkM + a2.len,
  };
}

describe("zz-bench5 synthetic short-link + profile", () => {
  it("montreal profile with candidate", () => {
    const p = JSON.parse(readFileSync(`${DIR}/Монреаль.json`, "utf8"));
    const terrain = JSON.parse(readFileSync(`${DIR}/terrain-Монреаль.json`, "utf8"));
    const a: any = analyzeTrack(p.points, p.closed, p.car, {
      terrain, startS: p.startS ?? null, finishS: p.finishS ?? null, kerbs: p.kerbs ?? [],
      straightSections: p.straightSections ?? [], runoffs: p.runoffs ?? [], structures: p.structures ?? [],
      segments: p.segments ?? [], lineSettings: p.lineSettings,
    });
    console.log("\n=== PROFILE 3890-4010 (candidate) ===");
    let last = -1e9;
    a.profile.stations.forEach((st: any, i: number) => {
      if (st.s < 3890 || st.s > 4010 || st.s - last < 6) return;
      last = st.s;
      const R = a.lineCurvature[i] !== 0 ? 1 / Math.abs(a.lineCurvature[i]) : 9999;
      console.log(`s=${st.s.toFixed(0)} v=${a.speedKph[i].toFixed(0)} R=${R.toFixed(0)} off=${a.line[i].offsetM.toFixed(1)}`);
    });
    // delta ranges vs baseline
    const snap = JSON.parse(readFileSync(`${DIR}/baseline-speeds.json`, "utf8"));
    const base = snap["Монреаль"] as number[];
    const ranges: string[] = [];
    let rs = -1;
    for (let i = 0; i < a.speedKph.length; i++) {
      const d = Math.abs(a.speedKph[i] - (base[i] ?? a.speedKph[i]));
      if (d > 2 && rs < 0) rs = a.profile.stations[i].s;
      if (d <= 2 && rs >= 0) { ranges.push(`${rs.toFixed(0)}-${a.profile.stations[i - 1].s.toFixed(0)}`); rs = -1; }
    }
    if (rs >= 0) ranges.push(`${rs.toFixed(0)}-end`);
    console.log("DELTA>2 ranges Montreal: " + (ranges.join(", ") || "none"));
  });

  it("synthetic short-link chicane", () => {
    for (const [link, step] of [[25, 10], [25, 30], [60, 10], [0, 10]] as const) {
      const c = shortLinkChicane(link, step);
      const a: any = analyzeTrack(c.points, false, DEFAULT_CAR, { lineSettings: { mode: "curvature", seed: 0, iterations: 64 } });
      let minV = Infinity, minVAt = 0, minR = Infinity, minRAt = 0;
      a.profile.stations.forEach((st: any, i: number) => {
        if (st.s >= c.entryS - 20 && st.s <= c.exitS + 20) {
          if (a.speedKph[i] < minV) { minV = a.speedKph[i]; minVAt = st.s; }
          const R = Math.abs(a.lineCurvature[i]) > 1e-9 ? 1 / Math.abs(a.lineCurvature[i]) : 9999;
          if (R < minR) { minR = R; minRAt = st.s; }
        }
      });
      const vAt = (s: number) => { let b = 0, bd = 1e9; a.profile.stations.forEach((st: any, i: number) => { const d = Math.abs(st.s - s); if (d < bd) { bd = d; b = a.speedKph[i]; } }); return b; };
      console.log(`SYN link=${link} step=${step}: zoneMinV=${minV.toFixed(0)}@${minVAt.toFixed(0)} zoneMinRwin=${minR.toFixed(0)}@${minRAt.toFixed(0)} vApex1=${vAt(c.apex1S).toFixed(0)} vLink=${vAt(c.linkMidS).toFixed(0)} vApex2=${vAt(c.apex2S).toFixed(0)} (apex1S=${c.apex1S.toFixed(0)} link=${c.linkMidS.toFixed(0)} apex2=${c.apex2S.toFixed(0)})`);
    }
  }, 300000);
});
