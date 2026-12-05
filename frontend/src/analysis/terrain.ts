import { haversineM } from "../geometry/geo";
import { CATMULL_SAMPLES, sampleTrack } from "../geometry/spline";
import type { TrackPoint } from "../model/types";

export interface TerrainQueryPoint {
  s: number;
  lat: number;
  lon: number;
}

/**
 * Picks points along the centerline for a DEM batch request: every
 * `spacingM` meters plus every control point. Deterministic for a given track.
 */
export function buildTerrainQuery(
  points: TrackPoint[],
  closed: boolean,
  spacingM = 35,
): TerrainQueryPoint[] {
  const samples = sampleTrack(points, closed);
  const n = samples.length;
  if (n === 0) return [];

  const distances = new Array<number>(n);
  distances[0] = 0;
  for (let i = 1; i < n; i++) {
    distances[i] = distances[i - 1] + haversineM(samples[i - 1], samples[i]);
  }

  const controlIndices = new Set<number>();
  points.forEach((_, i) => controlIndices.add(Math.min(i * CATMULL_SAMPLES, n - 1)));

  const out: TerrainQueryPoint[] = [];
  let lastS = -Infinity;
  for (let i = 0; i < n; i++) {
    const isControl = controlIndices.has(i);
    const isLast = i === n - 1;
    if (i === 0 || isControl || isLast || distances[i] - lastS >= spacingM) {
      out.push({ s: distances[i], lat: samples[i].lat, lon: samples[i].lon });
      lastS = distances[i];
    }
  }
  return out;
}

export function terrainSignature(points: TrackPoint[], closed: boolean): string {
  return `${closed ? "C" : "O"}|${points
    .map((p) => `${p.lat.toFixed(5)},${p.lon.toFixed(5)}`)
    .join(";")}`;
}
