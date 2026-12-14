import type { TrackAnalysis } from "../analysis/analyze";
import {
  buildCornerMarkers,
  buildKerbs,
  buildRunoffs,
  buildStraightSections,
  buildTimingLine,
  buildTrackPolygon,
} from "../geometry/trackShape";
import type { TrackProject } from "../model/types";
import { SPEED_COLOR_STOPS, speedColorHex } from "../utils/speedColors";

export interface ExportImageInput {
  project: TrackProject;
  analysis: TrackAnalysis;
}

export interface SvgTrackResult {
  svg: string;
  width: number;
  height: number;
}

const KERB_FILL: Record<string, string> = {
  painted: "#e10600",
  standard: "#e5e7eb",
  flat: "#9ca3af",
  raised: "#f8fafc",
  sausage: "#facc15",
  high: "#fb923c",
  negative: "#38bdf8",
  sawtooth: "#fde047",
};

const RUNOFF_FILL: Record<string, string> = {
  asphalt: "#4b5563",
  grass: "#3f6212",
  sand: "#d9c48f",
  gravel: "#97796a",
  dirt: "#8b5e3c",
};

function escapeXml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function formatLapTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "—";
  const minutes = Math.floor(seconds / 60);
  const rest = seconds - minutes * 60;
  return `${minutes}:${rest.toFixed(3).padStart(6, "0")}`;
}

/**
 * Poster-style SVG of the track: surface, runoffs, kerbs, SM sections,
 * centerline, speed-colored racing line, start/finish and corner labels
 * on a dark background. Coordinates are local metres (north-up).
 */
export function buildSvgTrack(input: ExportImageInput): SvgTrackResult {
  const { project, analysis } = input;
  const stations = analysis.profile.stations;
  const closed = project.closed;
  if (stations.length < 2) {
    throw new Error("Недостаточно данных для векторного экспорта");
  }

  const lat0 = stations[0].lat;
  const lon0 = stations[0].lon;
  const kx = 111320 * Math.cos((lat0 * Math.PI) / 180);
  const ky = 110540;
  const proj = (lat: number, lon: number): [number, number] => [
    (lon - lon0) * kx,
    -(lat - lat0) * ky,
  ];

  const polygon = buildTrackPolygon(stations, closed);
  const kerbs = buildKerbs(stations, project.kerbs ?? [], closed);
  const runoffs = buildRunoffs(stations, project.runoffs ?? [], closed);
  const straights = buildStraightSections(
    stations,
    project.straightSections ?? [],
    closed,
  );
  const startLine = buildTimingLine(stations, closed, project.startS ?? null);
  const finishLine = buildTimingLine(stations, closed, project.finishS ?? null);
  const markers = buildCornerMarkers(project.corners ?? []);

  const linePts = analysis.line.map((point) => proj(point.lat, point.lon));
  const centerPts = stations.map((station) => proj(station.lat, station.lon));

  const allPts: [number, number][] = [...polygon, ...linePts, ...centerPts];
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [x, y] of allPts) {
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }
  const spanX = Math.max(1, maxX - minX);
  const spanY = Math.max(1, maxY - minY);
  const pad = Math.max(spanX, spanY) * 0.04;
  const titleH = Math.max(spanX, spanY) * 0.09;
  const width = spanX + pad * 2;
  const height = spanY + pad * 2 + titleH;
  const ox = -minX + pad;
  const oy = -minY + pad + titleH;
  const P = (lat: number, lon: number): [number, number] => {
    const [x, y] = proj(lat, lon);
    return [x + ox, y + oy];
  };
  const fmt = (value: number) => value.toFixed(1);
  const pathFromCoords = (coords: [number, number][], close: boolean) =>
    coords
      .map(([x, y], index) => `${index === 0 ? "M" : "L"}${fmt(x)},${fmt(y)}`)
      .join(" ") + (close ? " Z" : "");

  const avgWidth =
    stations.reduce((sum, station) => sum + station.widthM, 0) / stations.length;
  const lineW = Math.max(0.3, avgWidth * 0.09);
  const titleSize = width * 0.026;
  const subSize = width * 0.0135;

  const parts: string[] = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${fmt(width)}" height="${fmt(height)}" viewBox="0 0 ${fmt(width)} ${fmt(height)}">`,
  );
  parts.push(
    `<defs><linearGradient id="speedgrad" x1="0" x2="1" y1="0" y2="0">` +
      SPEED_COLOR_STOPS.map((stop, index) => {
        const first = SPEED_COLOR_STOPS[0].speed;
        const last = SPEED_COLOR_STOPS[SPEED_COLOR_STOPS.length - 1].speed;
        const offset = ((stop.speed - first) / Math.max(1, last - first)) * 100;
        void index;
        return `<stop offset="${offset.toFixed(1)}%" stop-color="${stop.color}"/>`;
      }).join("") +
      `</linearGradient></defs>`,
  );
  parts.push(
    `<rect x="0" y="0" width="${fmt(width)}" height="${fmt(height)}" fill="#0b0d10"/>`,
  );

  for (const feature of runoffs.features) {
    if (feature.geometry.type !== "Polygon") continue;
    const ring = feature.geometry.coordinates[0].map(([lon, lat]) =>
      P(lat, lon),
    );
    const fill =
      RUNOFF_FILL[String(feature.properties.type ?? "asphalt")] ?? "#4b5563";
    parts.push(
      `<path d="${pathFromCoords(ring, true)}" fill="${fill}" fill-opacity="0.85"/>`,
    );
  }

  if (polygon.length >= 2) {
    const ring = polygon.map(([lon, lat]) => P(lat, lon));
    parts.push(
      `<path d="${pathFromCoords(ring, true)}" fill="#343a41" stroke="rgba(255,255,255,0.28)" stroke-width="${fmt(Math.max(0.2, width * 0.0009))}"/>`,
    );
  }

  for (const feature of kerbs.features) {
    if (feature.geometry.type !== "Polygon") continue;
    const ring = feature.geometry.coordinates[0].map(([lon, lat]) =>
      P(lat, lon),
    );
    const fill = KERB_FILL[String(feature.properties.type ?? "standard")] ?? "#e5e7eb";
    parts.push(
      `<path d="${pathFromCoords(ring, true)}" fill="${fill}" fill-opacity="0.95"/>`,
    );
  }

  for (const feature of straights.features) {
    if (feature.geometry.type !== "LineString") continue;
    const pts = feature.geometry.coordinates.map(([lon, lat]) => P(lat, lon));
    parts.push(
      `<path d="${pathFromCoords(pts, false)}" fill="none" stroke="#22d3ee" stroke-opacity="0.28" stroke-width="${fmt(avgWidth * 0.4)}" stroke-linecap="round" stroke-linejoin="round"/>`,
    );
  }

  parts.push(
    `<path d="${pathFromCoords(centerPts, closed)}" fill="none" stroke="rgba(255,255,255,0.35)" stroke-width="${fmt(Math.max(0.15, lineW * 0.35))}" stroke-dasharray="${fmt(lineW * 2.2)} ${fmt(lineW * 1.6)}"/>`,
  );

  // Racing line, grouped by quantized speed colour.
  const speeds = analysis.speedKph;
  let currentColor = "";
  let currentPath: string[] = [];
  const flushLine = () => {
    if (currentPath.length >= 2) {
      parts.push(
        `<path d="${currentPath.join(" ")}" fill="none" stroke="${currentColor}" stroke-width="${fmt(lineW)}" stroke-linecap="round" stroke-linejoin="round"/>`,
      );
    }
    currentPath = [];
  };
  for (let i = 0; i < linePts.length - 1; i++) {
    const avgSpeed = ((speeds[i] ?? 0) + (speeds[i + 1] ?? 0)) / 2;
    const color = speedColorHex(Math.round(avgSpeed / 10) * 10);
    const [x1, y1] = [linePts[i][0] + ox, linePts[i][1] + oy];
    const [x2, y2] = [linePts[i + 1][0] + ox, linePts[i + 1][1] + oy];
    if (color !== currentColor) {
      flushLine();
      currentColor = color;
      currentPath = [`M${fmt(x1)},${fmt(y1)}`];
    }
    currentPath.push(`L${fmt(x2)},${fmt(y2)}`);
  }
  flushLine();

  for (const [featureSet, stroke] of [
    [startLine, "#ffffff"],
    [finishLine, "#ef4444"],
  ] as const) {
    for (const feature of featureSet.features) {
      if (feature.geometry.type !== "LineString") continue;
      const pts = feature.geometry.coordinates.map(([lon, lat]) => P(lat, lon));
      parts.push(
        `<path d="${pathFromCoords(pts, false)}" fill="none" stroke="${stroke}" stroke-width="${fmt(lineW * 1.4)}" stroke-linecap="round"/>`,
      );
    }
  }

  const labelAt = (x: number, y: number, text: string) =>
    `<text x="${fmt(x)}" y="${fmt(y)}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="${fmt(width * 0.013)}" font-weight="700" fill="#facc15" stroke="#0b0d10" stroke-width="${fmt(width * 0.0016)}" paint-order="stroke">${escapeXml(text)}</text>`;
  if (markers.features.length > 0) {
    for (const feature of markers.features) {
      if (feature.geometry.type !== "Point") continue;
      const [lon, lat] = feature.geometry.coordinates;
      const [x, y] = P(lat, lon);
      parts.push(labelAt(x, y - width * 0.008, String(feature.properties.label)));
    }
  } else {
    analysis.corners.forEach((corner, index) => {
      const station = stations.reduce((best, candidate) =>
        Math.abs(candidate.s - corner.apexS) < Math.abs(best.s - corner.apexS)
          ? candidate
          : best,
      );
      const [x, y] = P(station.lat, station.lon);
      parts.push(labelAt(x, y - width * 0.008, `T${index + 1}`));
    });
  }

  const name = project.name || "Трасса";
  parts.push(
    `<text x="${fmt(pad)}" y="${fmt(titleH * 0.42)}" font-family="system-ui, sans-serif" font-size="${fmt(titleSize)}" font-weight="700" fill="#f3f4f6">${escapeXml(name)}</text>`,
  );
  const subtitle =
    `${Math.round(analysis.profile.lengthM)} м · круг ${formatLapTime(analysis.lapTimeS)}` +
    ` · топ ${Math.round(analysis.topSpeedKph)} км/ч`;
  parts.push(
    `<text x="${fmt(pad)}" y="${fmt(titleH * 0.72)}" font-family="system-ui, sans-serif" font-size="${fmt(subSize)}" fill="#9ca3af">${escapeXml(subtitle)}</text>`,
  );

  const legendW = width * 0.22;
  const legendH = Math.max(1, width * 0.006);
  const legendX = width - pad - legendW;
  const legendY = height - pad * 0.55;
  parts.push(
    `<rect x="${fmt(legendX)}" y="${fmt(legendY)}" width="${fmt(legendW)}" height="${fmt(legendH)}" fill="url(#speedgrad)"/>`,
  );
  const speedMin = Math.round(Math.min(...speeds));
  const speedMax = Math.round(Math.max(...speeds));
  parts.push(
    `<text x="${fmt(legendX)}" y="${fmt(legendY + legendH + subSize * 1.15)}" font-family="system-ui, sans-serif" font-size="${fmt(subSize)}" fill="#9ca3af">${speedMin} км/ч</text>`,
  );
  parts.push(
    `<text x="${fmt(width - pad)}" y="${fmt(legendY + legendH + subSize * 1.15)}" text-anchor="end" font-family="system-ui, sans-serif" font-size="${fmt(subSize)}" fill="#9ca3af">${speedMax} км/ч</text>`,
  );

  parts.push("</svg>");
  return { svg: parts.join("\n"), width, height };
}
