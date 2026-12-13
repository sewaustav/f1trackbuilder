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

import type { Map as MapLibreMap } from "maplibre-gl";

let current: MapLibreMap | null = null;

export function setMap(map: MapLibreMap | null) {
  current = map;
}

export function getMap(): MapLibreMap | null {
  return current;
}

export interface MapView {
  center: [number, number];
  zoom: number;
}

/** Current camera, persisted with the project so exports reopen in place. */
export function getMapView(): MapView | undefined {
  const map = getMap();
  if (!map) return undefined;
  const center = map.getCenter();
  return { center: [center.lng, center.lat], zoom: map.getZoom() };
}

/** Restore a saved camera when the map is ready; otherwise fall back to fit. */
export function focusProject(
  points: { lat: number; lon: number }[],
  view?: MapView,
): void {
  if (view) {
    const map = getMap();
    if (map) {
      map.jumpTo({ center: view.center, zoom: view.zoom });
      return;
    }
  }
  fitTrack(points);
}

export function fitTrack(points: { lat: number; lon: number }[]) {
  const map = getMap();
  if (!map || points.length === 0) return;
  if (points.length === 1) {
    map.easeTo({ center: [points[0].lon, points[0].lat], zoom: 16, duration: 600 });
    return;
  }
  let minLon = points[0].lon;
  let maxLon = points[0].lon;
  let minLat = points[0].lat;
  let maxLat = points[0].lat;
  for (const p of points) {
    minLon = Math.min(minLon, p.lon);
    maxLon = Math.max(maxLon, p.lon);
    minLat = Math.min(minLat, p.lat);
    maxLat = Math.max(maxLat, p.lat);
  }
  map.fitBounds(
    [
      [minLon, minLat],
      [maxLon, maxLat],
    ],
    { padding: 100, maxZoom: 16, duration: 600 },
  );
}
