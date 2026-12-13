/*
 * Copyright (C) 2026 Vsevolod Ustav
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <https://www.gnu.org/licenses/>.
 */

import { lapDistanceS, type Corner, type TrackAnalysis } from "./analyze";
import { haversineM } from "../geometry/geo";
import type { CornerMarker } from "../model/types";

/**
 * A corner entry shown to the user. Manual markers replace automatic
 * detection whenever at least one marker exists; automatic corners become a
 * reference list rather than a second, competing numbering.
 */
export interface DisplayCorner {
  key: string;
  manual: boolean;
  id: string | null;
  number: string;
  name: string | null;
  apexS: number;
  /** apex distance from the start line (lap coordinates) */
  lapApexS: number;
  direction: Corner["direction"] | null;
  minRadiusM: number | null;
  minSpeedKph: number | null;
}

function nearestStationS(
  analysis: TrackAnalysis,
  lat: number,
  lon: number,
): number {
  const stations = analysis.profile.stations;
  if (stations.length === 0) return 0;
  let bestS = stations[0].s;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const station of stations) {
    const distance = haversineM(station, { lat, lon });
    if (distance < bestDistance) {
      bestDistance = distance;
      bestS = station.s;
    }
  }
  return bestS;
}

function nearestAutoCorner(
  corners: Corner[],
  apexS: number,
  lengthM = 0,
): Corner | null {
  let best: Corner | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const corner of corners) {
    const direct = Math.abs(corner.apexS - apexS);
    const distance =
      lengthM > 0 ? Math.min(direct, lengthM - direct) : direct;
    if (distance < bestDistance) {
      bestDistance = distance;
      best = corner;
    }
  }
  return bestDistance <= 150 ? best : null;
}

/** Manual markers override automatic corners; otherwise auto corners stay. */
export function buildDisplayCorners(
  analysis: TrackAnalysis,
  manual: CornerMarker[],
): DisplayCorner[] {
  const lengthM = analysis.profile?.lengthM ?? 0;
  const lapOriginS = analysis.lapOriginS ?? 0;
  const toLap = (apexS: number) => lapDistanceS(apexS, lapOriginS, lengthM);

  if (manual.length > 0) {
    const mapped = manual
      .map((marker): DisplayCorner => {
        const apexS = nearestStationS(analysis, marker.lat, marker.lon);
        const auto = nearestAutoCorner(analysis.corners, apexS, lengthM);
        return {
          key: `manual:${marker.id}`,
          manual: true,
          id: marker.id,
          number: marker.number.trim(),
          name: marker.name?.trim() || null,
          apexS,
          lapApexS: toLap(apexS),
          direction: auto?.direction ?? null,
          minRadiusM: auto?.minRadiusM ?? null,
          minSpeedKph: auto?.minSpeedKph ?? null,
        };
      })
      .sort((a, b) => a.lapApexS - b.lapApexS);

    return mapped.map((corner, index) => ({
      ...corner,
      number: corner.number || String(index + 1),
    }));
  }

  return analysis.corners.map((corner, index) => ({
    key: `auto:${corner.apexS}:${index}`,
    manual: false,
    id: null,
    number: String(index + 1),
    name: null,
    apexS: corner.apexS,
    lapApexS: toLap(corner.apexS),
    direction: corner.direction,
    minRadiusM: corner.minRadiusM,
    minSpeedKph: corner.minSpeedKph,
  }));
}
