import type { TrackAnalysis } from "../analysis/analyze";
import {
  buildBarriers,
  buildKerbs,
  buildRunoffs,
  buildStructures,
  buildTimingLine,
  buildTrackPolygon,
  buildTrackside,
  buildTracksideBuildings,
} from "../geometry/trackShape";
import { buildPitLaneLine } from "../geometry/pitLane";
import {
  isTracksideBuildingKind,
  type TracksideBuildingObject,
  type TracksidePointObject,
} from "../model/types";
import type { TrackProject } from "../model/types";

/**
 * Export extension point. Adding a format is a matter of adding an entry here
 * and implementing the matching branch in `exportTrack`.
 */
export type ExportFormat = "geojson" | "gpx" | "kml" | "svg" | "obj" | "f1tb";

export interface ExportFormatInfo {
  id: ExportFormat;
  label: string;
  extension: string;
  mime: string;
  description: string;
  ready: boolean;
}

export const EXPORT_FORMATS: ExportFormatInfo[] = [
  {
    id: "geojson",
    label: "GeoJSON",
    extension: ".geojson",
    mime: "application/geo+json",
    description: "Трасса, поребрики, зоны вылета, сооружения, барьеры, инфраструктура и пит-лейн слоями.",
    ready: true,
  },
  {
    id: "gpx",
    label: "GPX",
    extension: ".gpx",
    mime: "application/gpx+xml",
    description: "Трек для GPS-устройств и симуляторов.",
    ready: false,
  },
  {
    id: "kml",
    label: "KML",
    extension: ".kml",
    mime: "application/vnd.google-earth.kml+xml",
    description: "Просмотр в Google Earth.",
    ready: false,
  },
  {
    id: "svg",
    label: "SVG",
    extension: ".svg",
    mime: "image/svg+xml",
    description: "Векторная схема трассы для печати и презентаций.",
    ready: false,
  },
  {
    id: "obj",
    label: "OBJ",
    extension: ".obj",
    mime: "model/obj",
    description: "3D-меш поверхности трассы для рендера.",
    ready: false,
  },
  {
    id: "f1tb",
    label: "Проект F1TB",
    extension: ".f1tb.json",
    mime: "application/json",
    description: "Полный проект со всеми параметрами редактора.",
    ready: false,
  },
];

export interface ExportInput {
  project: TrackProject;
  analysis: TrackAnalysis;
}

interface GeoJsonFeature {
  type: "Feature";
  properties: Record<string, unknown>;
  geometry: unknown;
}

/** Ready-to-use GeoJSON export. Other formats plug into the same switch. */
export function exportTrack(format: ExportFormat, input: ExportInput): string {
  if (format !== "geojson") {
    const info = EXPORT_FORMATS.find((item) => item.id === format);
    throw new Error(`Формат ${info?.label ?? format} пока не реализован`);
  }

  const { project, analysis } = input;
  const stations = analysis.profile.stations;
  const closed = project.closed;
  const features: GeoJsonFeature[] = [];

  for (const [index, point] of project.points.entries()) {
    features.push({
      type: "Feature",
      properties: {
        layer: "control-point",
        index,
        name: `P${index + 1}`,
        type: point.type,
        eleMode: point.eleMode,
        eleManual: point.eleManual,
        bankingDeg: point.bankingDeg,
        widthM: point.widthM,
        locked: point.locked,
      },
      geometry: {
        type: "Point",
        coordinates: [point.lon, point.lat],
      },
    });
  }

  if (stations.length >= 2) {
    const ring = buildTrackPolygon(stations, closed);
    if (ring.length >= 4) {
      features.push({
        type: "Feature",
        properties: { layer: "track-surface", lengthM: analysis.profile.lengthM },
        geometry: { type: "Polygon", coordinates: [ring] },
      });
    }
    features.push({
      type: "Feature",
      properties: { layer: "track-centerline", lengthM: analysis.profile.lengthM, closed },
      geometry: {
        type: "LineString",
        coordinates: stations.map((station) => [station.lon, station.lat]),
      },
    });
  }

  const kerbsById = new Map((project.kerbs ?? []).map((kerb) => [kerb.id, kerb]));
  for (const feature of buildKerbs(stations, project.kerbs ?? [], closed).features) {
    const source = kerbsById.get(String(feature.properties?.id ?? ""));
    features.push({
      ...feature,
      properties: {
        layer: "kerb",
        ...feature.properties,
        ...(source ? { startS: source.startS, endS: source.endS } : {}),
      },
    });
  }
  const runoffsById = new Map((project.runoffs ?? []).map((runoff) => [runoff.id, runoff]));
  for (const feature of buildRunoffs(stations, project.runoffs ?? [], closed).features) {
    const source = runoffsById.get(String(feature.properties?.id ?? ""));
    const side = feature.properties?.side;
    const edge = source && side ? source[side] : undefined;
    features.push({
      ...feature,
      properties: {
        layer: "runoff",
        ...feature.properties,
        ...(source ? { startS: source.startS, endS: source.endS } : {}),
        ...(edge ? { widthM: edge.widthM } : {}),
      },
    });
  }
  const structuresById = new Map(
    (project.structures ?? []).map((structure) => [structure.id, structure]),
  );
  for (const feature of buildStructures(stations, project.structures ?? [], closed).features) {
    const source = structuresById.get(String(feature.properties?.id ?? ""));
    features.push({
      ...feature,
      properties: {
        layer: "structure",
        ...feature.properties,
        ...(source
          ? {
              startS: source.startS,
              endS: source.endS,
              clearanceM: source.clearanceM,
            }
          : {}),
      },
    });
  }

  const barriersById = new Map((project.barriers ?? []).map((barrier) => [barrier.id, barrier]));
  for (const feature of buildBarriers(project.barriers ?? []).features) {
    const source = barriersById.get(String(feature.properties?.id ?? ""));
    features.push({
      ...feature,
      properties: {
        layer: "barrier",
        ...feature.properties,
        ...(source ? { type: source.type, points: source.points } : {}),
      },
    });
  }

  const tracksideById = new Map(
    (project.trackside ?? []).map((object) => [object.id, object]),
  );
  const buildingsById = new Map(
    (project.trackside ?? [])
      .filter((object): object is TracksideBuildingObject => isTracksideBuildingKind(object.kind))
      .map((object) => [object.id, object]),
  );
  for (const feature of buildTracksideBuildings(project.trackside ?? []).features) {
    const source = buildingsById.get(String(feature.properties?.id ?? ""));
    features.push({
      ...feature,
      properties: {
        layer: "trackside-building",
        ...feature.properties,
        ...(source ? { kind: source.kind, points: source.points } : {}),
      },
    });
  }
  for (const feature of buildTrackside(project.trackside ?? []).features) {
    const source = tracksideById.get(String(feature.properties?.id ?? "")) as
      | TracksidePointObject
      | undefined;
    features.push({
      ...feature,
      properties: {
        layer: "trackside",
        ...feature.properties,
        ...(source ? { lat: source.lat, lon: source.lon, capacity: source.capacity ?? null } : {}),
      },
    });
  }

  const startLine = buildTimingLine(stations, closed, project.startS ?? null);
  for (const feature of startLine.features) {
    features.push({
      ...feature,
      properties: { layer: "start-line", s: project.startS ?? null },
    });
  }
  const finishLine = buildTimingLine(stations, closed, project.finishS ?? null);
  for (const feature of finishLine.features) {
    features.push({
      ...feature,
      properties: { layer: "finish-line", s: project.finishS ?? null },
    });
  }

  if (project.pitLane) {
    for (const feature of buildPitLaneLine(project.pitLane).features) {
      features.push({
        ...feature,
        properties: {
          layer: "pit-lane",
          speedLimitKph: project.pitLane.speedLimitKph,
          limiterStartM: project.pitLane.limiterStartM,
        },
      });
    }
    if (project.pitLane.limiterStartM !== null) {
      features.push({
        type: "Feature",
        properties: {
          layer: "pit-limiter",
          speedLimitKph: project.pitLane.speedLimitKph,
          limiterStartM: project.pitLane.limiterStartM,
        },
        geometry: {
          type: "LineString",
          coordinates: project.pitLane.points.map((point) => [point.lon, point.lat]),
        },
      });
    }
  }

  if (analysis.line.length >= 2) {
    features.push({
      type: "Feature",
      properties: {
        layer: "racing-line",
        cost: analysis.lineCost,
        mode: analysis.lineMode,
      },
      geometry: {
        type: "LineString",
        coordinates: analysis.line.map((point) => [point.lon, point.lat]),
      },
    });
  }

  return JSON.stringify(
    {
      type: "FeatureCollection",
      name: project.name,
      f1tb: {
        version: 1,
        savedAt: new Date().toISOString(),
        project,
      },
      features,
    },
    null,
    2,
  );
}
