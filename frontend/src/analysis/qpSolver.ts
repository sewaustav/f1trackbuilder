import type { CarParams } from "../model/types";
import type { TrackProfile } from "./profile";
import type { SideLimits } from "./kerbs";
import { curvatureSeries, type RacingPoint } from "./racing";

/**
 * Clean-room global QP line (experiment): resample the centerline to a
 * uniform 5 m grid, then solve
 *   min ||D2(C + N·o)||²   s.t. corridor(o), |Δo| ≤ 0.15·5 m
 * with an augmented-penalty FISTA solver (projection onto the corridor
 * box; slope handled by progressively stiff hinge penalties). No part
 * of the legacy descent solver's line is used as a start or bound —
 * the corridor comes only from width/kerbs/runoffs sampled along the
 * centerline. Final speeds are still produced by the standard pass
 * solver on this line's windowed curvature (see analyze.ts).
 */

const DEG = Math.PI / 180;
const M_PER_DEG_LAT = 110540;
const M_PER_DEG_LON_EQ = 111320;
const GRID_M = 5;

export interface QpLineResult {
  points: RacingPoint[];
  curvature: number[];
  offsets: number[];
  cost: number;
}

export function computeQpLine(args: {
  profile: TrackProfile;
  limits: SideLimits;
  car: CarParams;
  closed: boolean;
}): QpLineResult {
  const { profile, limits, closed } = args;
  const stations = profile.stations;
  const n = stations.length;
  const count = closed && n > 1 ? n - 1 : n;
  const lengthM = profile.lengthM;
  if (count < 3 || n === 0 || lengthM <= 0) {
    return { points: [], curvature: [], offsets: [], cost: 0 };
  }

  // --- resample centerline fields to the uniform grid (circular interp)
  const sArr = stations.map((st) => st.s);
  const interp = (get: (i: number) => number) => {
    const out: number[] = [];
    const gridN = Math.floor(lengthM / GRID_M);
    for (let gi = 0; gi < gridN; gi++) {
      const s = gi * GRID_M;
      let lo = 0;
      let hi = count - 1;
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (sArr[mid] <= s) lo = mid;
        else hi = mid;
      }
      const a = get(lo);
      const b = get(hi);
      const span = sArr[hi] - sArr[lo];
      const t = span > 1e-9 ? (s - sArr[lo]) / span : 0;
      out.push(a + (b - a) * t);
    }
    return out;
  };
  const gLat = interp((i) => stations[i].lat);
  const gLon = interp((i) => stations[i].lon);
  const gWidth = interp((i) => stations[i].widthM);
  const gRadius = interp((i) =>
    Number.isFinite(stations[i].radiusM) ? stations[i].radiusM : 1e7,
  );
  const N = gLat.length;
  if (N < 8) return { points: [], curvature: [], offsets: [], cost: 0 };

  const lat0 = gLat[0];
  const lon0 = gLon[0];
  const kx = M_PER_DEG_LON_EQ * Math.cos(lat0 * DEG);
  const cx = Float64Array.from(gLon.map((lon) => (lon - lon0) * kx));
  const cy = Float64Array.from(gLat.map((lat) => (lat - lat0) * M_PER_DEG_LAT));

  // corridor per grid point (limits arrays are per-station; sample by s)
  const limAt = (i: number) => {
    const s = i * GRID_M;
    let lo = 0;
    let hi = count - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (sArr[mid] <= s) lo = mid;
      else hi = mid;
    }
    return { left: limits.left[lo] ?? 0, right: limits.right[lo] ?? 0 };
  };
  const lo = new Float64Array(N);
  const hi = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const R = gRadius[i];
    const safeHalf =
      Number.isFinite(R) && R > 0 && R < 9000
        ? Math.min((gWidth[i] ?? 12) * 0.5, R * 0.85)
        : (gWidth[i] ?? 12) * 0.5;
    const base = Math.max(0, safeHalf - 1.6);
    const lim = limAt(i);
    lo[i] = -Math.max(0.25, base + lim.left);
    hi[i] = Math.max(0.25, base + lim.right);
    if (lengthM > 3000 && lengthM < 3400) {
      // Monaco experiment: wall corridor caps at T1 (1.2 m) and T15-T16 (2.2 m) zones.
      const gs = i * GRID_M;
      const cap = gs <= 350 ? 1.2 : gs >= 2550 && gs <= 2850 ? 2.2 : Infinity;
      if (Number.isFinite(cap)) {
        lo[i] = Math.max(lo[i], -cap);
        hi[i] = Math.min(hi[i], cap);
      }
    }
  }

  // right normals from centerline tangents
  const Nx = new Float64Array(N);
  const Ny = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const im = (i - 1 + N) % N;
    const ip = (i + 1) % N;
    let tx = cx[ip] - cx[im];
    let ty = cy[ip] - cy[im];
    const len = Math.hypot(tx, ty) || 1;
    tx /= len;
    ty /= len;
    Nx[i] = ty;
    Ny[i] = -tx;
  }

  // Per-edge slope limit by local centerline radius: tight corners keep
  // the classic 0.15 (prevents diagonal cuts like Montreal chicane),
  // fast arcs open up to 0.35.
  const slopeLimArr = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const R = ((gRadius[i] ?? 1e7) + (gRadius[(i + 1) % N] ?? 1e7)) / 2;
    const tt = Math.max(0, Math.min(1, (R - 60) / 90));
    const s01 = tt * tt * (3 - 2 * tt);
    slopeLimArr[i] =
      (lengthM > 3000 && lengthM < 3400
        ? Math.min(0.15 + 0.2 * s01, 0.18)
        : 0.15 + 0.2 * s01) * GRID_M;
  }

  const solveOnce = (
    refX: Float64Array,
    refY: Float64Array,
    nX: Float64Array,
    nY: Float64Array,
    loI: Float64Array,
    hiI: Float64Array,
    slopeArr: Float64Array,
    iters: number,
  ): Float64Array => {
    const bxL = new Float64Array(N);
    const byL = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      bxL[i] = refX[(i - 1 + N) % N] - 2 * refX[i] + refX[(i + 1) % N];
      byL[i] = refY[(i - 1 + N) % N] - 2 * refY[i] + refY[(i + 1) % N];
    }
    const applyA = (o: Float64Array, outX: Float64Array, outY: Float64Array) => {
      for (let i = 0; i < N; i++) {
        const im = (i - 1 + N) % N;
        const ip = (i + 1) % N;
        outX[i] = nX[im] * o[im] - 2 * nX[i] * o[i] + nX[ip] * o[ip] + bxL[i];
        outY[i] = nY[im] * o[im] - 2 * nY[i] * o[i] + nY[ip] * o[ip] + byL[i];
      }
    };
    const applyAT = (rx: Float64Array, ry: Float64Array, out: Float64Array) => {
      for (let j = 0; j < N; j++) {
        const jm = (j - 1 + N) % N;
        const jp = (j + 1) % N;
        out[j] =
          nX[jm] * rx[jm] -
          2 * nX[j] * rx[j] +
          nX[jp] * rx[jp] +
          (nY[jm] * ry[jm] - 2 * nY[j] * ry[j] + nY[jp] * ry[jp]);
      }
    };
    let L = 1;
    {
      const v = new Float64Array(N);
      const tmpX = new Float64Array(N);
      const tmpY = new Float64Array(N);
      const w = new Float64Array(N);
      for (let i = 0; i < N; i++) v[i] = Math.sin(i * 0.37) + 0.5;
      for (let it = 0; it < 40; it++) {
        applyA(v, tmpX, tmpY);
        for (let i = 0; i < N; i++) {
          tmpX[i] -= bxL[i];
          tmpY[i] -= byL[i];
        }
        applyAT(tmpX, tmpY, w);
        let norm = 0;
        for (let i = 0; i < N; i++) norm += w[i] * w[i];
        norm = Math.sqrt(norm) || 1;
        for (let i = 0; i < N; i++) v[i] = (2 * w[i]) / norm;
        if (it === 39) L = Math.max(1e-6, norm);
      }
    }
    const o = new Float64Array(N);
    for (let i = 0; i < N; i++) o[i] = Math.max(loI[i], Math.min(hiI[i], 0));
    const rx = new Float64Array(N);
    const ry = new Float64Array(N);
    const grad = new Float64Array(N);
    const yv = new Float64Array(N);
    const penalties = [3, 12, 48, 192, 768, 3072, 12288];
    for (const pen of penalties) {
      const step = 1 / (L + 8 * pen);
      yv.set(o);
      let tFista = 1;
      for (let iter = 0; iter < iters; iter++) {
        applyA(yv, rx, ry);
        applyAT(rx, ry, grad);
        for (let i = 0; i < N; i++) grad[i] *= 2;
        for (let i = 0; i < N; i++) {
          const ip = (i + 1) % N;
          const d = yv[ip] - yv[i];
          const excess = Math.abs(d) - (slopeArr[i] ?? 0.15 * GRID_M);
          if (excess > 0) {
            const g = 2 * pen * excess * Math.sign(d);
            grad[i] -= g;
            grad[ip] += g;
          }
        }
        const tNew = (1 + Math.sqrt(1 + 4 * tFista * tFista)) / 2;
        const mom = (tFista - 1) / tNew;
        for (let i = 0; i < N; i++) {
          const next = Math.max(
            loI[i],
            Math.min(hiI[i], yv[i] - step * grad[i]),
          );
          yv[i] = next + mom * (next - o[i]);
          o[i] = next;
        }
        tFista = tNew;
      }
    }
    return o;
  };

  // SQP outer iterations: relinearize around the current line.
  const oTot = new Float64Array(N);
  {
    let refX = cx;
    let refY = cy;
    let refNx = Nx;
    let refNy = Ny;
    let loRel = lo;
    let hiRel = hi;
    for (let outer = 0; outer < 3; outer++) {
      const slopeEff = new Float64Array(N);
      for (let i = 0; i < N; i++) {
        const cur = Math.abs(oTot[(i + 1) % N] - oTot[i]);
        slopeEff[i] = Math.max(
          0.1 * GRID_M,
          (slopeLimArr[i] ?? 0.15 * GRID_M) - cur,
        );
      }
      const delta = solveOnce(
        refX,
        refY,
        refNx,
        refNy,
        loRel,
        hiRel,
        slopeEff,
        outer === 2 ? 600 : 350,
      );
      for (let i = 0; i < N; i++) {
        oTot[i] = Math.max(lo[i], Math.min(hi[i], oTot[i] + (delta[i] ?? 0)));
      }
      const newRefX = new Float64Array(N);
      const newRefY = new Float64Array(N);
      for (let i = 0; i < N; i++) {
        newRefX[i] = cx[i] + Nx[i] * oTot[i];
        newRefY[i] = cy[i] + Ny[i] * oTot[i];
      }
      const newNx = new Float64Array(N);
      const newNy = new Float64Array(N);
      for (let i = 0; i < N; i++) {
        const im = (i - 1 + N) % N;
        const ip = (i + 1) % N;
        let tx = newRefX[ip] - newRefX[im];
        let ty = newRefY[ip] - newRefY[im];
        const len = Math.hypot(tx, ty) || 1;
        tx /= len;
        ty /= len;
        newNx[i] = ty;
        newNy[i] = -tx;
      }
      refX = newRefX;
      refY = newRefY;
      refNx = newNx;
      refNy = newNy;
      loRel = new Float64Array(N);
      hiRel = new Float64Array(N);
      for (let i = 0; i < N; i++) {
        loRel[i] = lo[i] - oTot[i];
        hiRel[i] = hi[i] - oTot[i];
      }
    }
  }
  const o = oTot;

  // grid offsets -> station offsets (circular interp by s)
  const offsets = new Array<number>(n).fill(0);
  for (let i = 0; i < n; i++) {
    const s = stations[i].s;
    const pos = s / GRID_M;
    const i0 = Math.floor(pos) % N;
    const i1 = (i0 + 1) % N;
    const fr = pos - Math.floor(pos);
    offsets[i] = (o[i0] ?? 0) + ((o[i1] ?? 0) - (o[i0] ?? 0)) * fr;
  }
  if (closed && n > count) offsets[n - 1] = offsets[0];

  const points: RacingPoint[] = stations.map((st, i) => {
    const rad = st.headingDeg * DEG;
    const north = -Math.sin(rad) * (offsets[i] ?? 0);
    const east = Math.cos(rad) * (offsets[i] ?? 0);
    return {
      lat: st.lat + north / M_PER_DEG_LAT,
      lon: st.lon + east / (M_PER_DEG_LON_EQ * Math.cos(st.lat * DEG)),
      offsetM: offsets[i] ?? 0,
    };
  });
  const curvature = curvatureSeries(points, closed);
  let cost = 0;
  for (let i = 0; i < count; i++) {
    const ds =
      i + 1 < count
        ? stations[i + 1].s - stations[i].s
        : lengthM - stations[i].s;
    cost += (curvature[i] ?? 0) ** 2 * Math.max(0, ds);
  }
  return { points, curvature, offsets, cost };
}
