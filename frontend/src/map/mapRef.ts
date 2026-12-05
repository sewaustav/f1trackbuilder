import type { Map as MapLibreMap } from "maplibre-gl";

let current: MapLibreMap | null = null;

export function setMap(map: MapLibreMap | null) {
  current = map;
}

export function getMap(): MapLibreMap | null {
  return current;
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
