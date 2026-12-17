import { useEffect, useMemo, useRef, useState } from "react";
import maplibregl, { type GeoJSONSource, type MapMouseEvent } from "maplibre-gl";
import type { FeatureCollection, LineString, Point, Polygon } from "geojson";

import { useProjectStore } from "../editor/store";
import { closestInsert } from "../geometry/spline";
import { checkStraightSection } from "../analysis/straightSections";
import { bearingDeg, haversineM } from "../geometry/geo";
import {
  buildBankingTicks,
  buildGradeChevrons,
  buildGradeLabels,
  buildKerbs,
  buildStraightSections,
  buildLowEdge,
  buildRunoffs,
  buildStructures,
  buildTimingLine,
  buildTimingMarkers,
  buildTrackPolygon,
  buildTrackSegments,
  buildBarriers,
  buildTrackside,
  buildCornerMarkers,
  moveLatLon,
  safeHalfWidth,
  type ShapeStation,
} from "../geometry/trackShape";
import {
  buildPitLaneLine,
  buildPitLimiterMarker,
  nearestPitDistance,
  pitLaneLengthM,
  pointAlongPitLane,
} from "../geometry/pitLane";
import { useTrackAnalysis } from "../analysis/useTrackAnalysis";
import { useUiStore } from "../app/uiStore";
import {
  DEFAULT_STRUCTURE_CLEARANCE,
  MAX_TRACKSIDE_POINTS,
  MIN_TRACKSIDE_POINTS,
  RUNOFF_SPECS,
  tracksideHasCapacity,
  type KerbSection,
  type KerbSide,
  type RunOffSection,
  type TrackStructure,
  type TracksideKind,
} from "../model/types";
import { buildStyle } from "./style";
import { setMap } from "./mapRef";
import { SPEED_COLOR_STOPS } from "../utils/speedColors";

const TRACK_SOURCE = "track-surface";
const SEGMENT_SOURCE = "track-segments";
const SEGMENT_SELECTION_SOURCE = "track-segment-selection";
const DRAFT_SOURCE = "draft-line";
const POINTS_SOURCE = "track-points";
const SELECTED_SOURCE = "selected-point";
const PROFILE_HOVER_SOURCE = "profile-hover";
const START_SOURCE = "start-line";
const FINISH_SOURCE = "finish-line";
const TIMING_MARKER_SOURCE = "timing-markers";
const RACING_SOURCE = "racing-line";
const GRADE_CHEVRON_SOURCE = "grade-chevrons";
const GRADE_LABEL_SOURCE = "grade-labels";
const BANK_TICK_SOURCE = "banking-ticks";
const BANK_LOW_SOURCE = "banking-low-edge";
const KERB_SOURCE = "kerbs";
const STRAIGHT_SOURCE = "straight-sections";
const KERB_DRAFT_SOURCE = "section-draft";
const RUNOFF_SOURCE = "runoffs";
const STRUCTURE_SOURCE = "structures";
const PIT_SOURCE = "pit-lane";
const PIT_LIMITER_SOURCE = "pit-limiter";
const BARRIER_SOURCE = "barriers";
const TRACKSIDE_SOURCE = "trackside";
const TRACKSIDE_DRAFT_SOURCE = "trackside-draft";
const CORNER_SOURCE = "corner-markers";

const OVERLAY_LAYERS = [
  "elevation-fill",
  "elevation-chevrons",
  "elevation-labels",
  "banking-fill",
  "banking-ticks",
  "banking-low-edge",
];

function emptyCollection(): FeatureCollection {
  return { type: "FeatureCollection", features: [] };
}

function draftLine(coordinates: [number, number][]): FeatureCollection<LineString> {
  if (coordinates.length < 2) return { type: "FeatureCollection", features: [] };
  return {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: {},
        geometry: { type: "LineString", coordinates },
      },
    ],
  };
}

/**
 * Draft outline plus vertex markers. The first vertex is flagged so the map can
 * highlight it as the click target that closes the polygon.
 */
function tracksideDraftCollection(
  points: { lat: number; lon: number }[],
): FeatureCollection {
  if (points.length === 0) return { type: "FeatureCollection", features: [] };
  return {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: {},
        geometry: {
          type: "LineString",
          coordinates: points.map((p) => [p.lon, p.lat] as [number, number]),
        },
      },
      ...points.map((point, index) => ({
        type: "Feature" as const,
        properties: { first: index === 0 },
        geometry: {
          type: "Point" as const,
          coordinates: [point.lon, point.lat] as [number, number],
        },
      })),
    ],
  };
}

function polygonFeature(coords: [number, number][]): FeatureCollection<Polygon> {
  if (coords.length < 4) return emptyCollection() as FeatureCollection<Polygon>;
  return {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: {},
        geometry: { type: "Polygon", coordinates: [coords] },
      },
    ],
  };
}

function nearestStation(
  stations: ShapeStation[],
  count: number,
  lat: number,
  lon: number,
): { station: ShapeStation; distanceM: number } | null {
  if (stations.length === 0 || count <= 0) return null;
  let best = stations[0];
  let bestDistance = Number.POSITIVE_INFINITY;
  for (let i = 0; i < count; i++) {
    const distance = haversineM(stations[i], { lat, lon });
    if (distance < bestDistance) {
      bestDistance = distance;
      best = stations[i];
    }
  }
  return { station: best, distanceM: bestDistance };
}

/** Clicks closer than this to the first draft vertex close the trackside ring. */
const TRACKSIDE_CLOSE_M = 30;

/**
 * Barriers may not sit on the track surface. A click landing inside the track
 * envelope is moved onto the nearest edge (the run-off side) before placement.
 */
function snapOffTrack(
  analysis: { profile: { stations: ShapeStation[] } },
  lat: number,
  lon: number,
): { lat: number; lon: number } | null {
  const stations = analysis.profile.stations;
  let best: ShapeStation | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const station of stations) {
    const distance = haversineM(station, { lat, lon });
    if (distance < bestDistance) {
      bestDistance = distance;
      best = station;
    }
  }
  const station = best;
  if (!station) return null;
  const half = safeHalfWidth(station);
  if (bestDistance > half) return null;
  const bearing = bearingDeg(
    { lat: station.lat, lon: station.lon },
    { lat, lon },
  );
  const snapped = moveLatLon(station.lat, station.lon, bearing, half);
  return { lat: snapped.lat, lon: snapped.lon };
}

/** Which side of the direction of travel a point lies on. */
function sideOfStation(
  station: ShapeStation,
  lat: number,
  lon: number,
): "left" | "right" {
  const north = (lat - station.lat) * 110540;
  const east =
    (lon - station.lon) * 111320 * Math.cos((station.lat * Math.PI) / 180);
  const heading = (station.headingDeg * Math.PI) / 180;
  const dot = east * Math.cos(heading) - north * Math.sin(heading);
  return dot >= 0 ? "right" : "left";
}

type SectionTool = "kerb" | "runoff" | "structure" | "straight";

interface SectionDraft {
  tool: SectionTool;
  startS: number;
  side: KerbSide;
}

export function MapView() {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const [ready, setReady] = useState(false);
  const dragRef = useRef<{ id: string; moved: boolean } | null>(null);
  const cornerDragRef = useRef<{ id: string; moved: boolean } | null>(null);
  const suppressClickRef = useRef(false);
  const sectionDraftRef = useRef<SectionDraft | null>(null);

  const points = useProjectStore((s) => s.points);
  const closed = useProjectStore((s) => s.closed);
  const startS = useProjectStore((s) => s.startS);
  const finishS = useProjectStore((s) => s.finishS);
  const kerbs = useProjectStore((s) => s.kerbs);
  const straightSections = useProjectStore((s) => s.straightSections);
  const selectedStraightId = useProjectStore((s) => s.selectedStraightId);
  const runoffs = useProjectStore((s) => s.runoffs);
  const structures = useProjectStore((s) => s.structures);
  const barriers = useProjectStore((s) => s.barriers);
  const trackside = useProjectStore((s) => s.trackside);
  const corners = useProjectStore((s) => s.corners);
  const pitLane = useProjectStore((s) => s.pitLane);
  const selectedKerbId = useProjectStore((s) => s.selectedKerbId);
  const selectedRunoffId = useProjectStore((s) => s.selectedRunoffId);
  const selectedStructureId = useProjectStore((s) => s.selectedStructureId);
  const selectedSegment = useProjectStore((s) => s.selectedSegment);
  const selectedBarrierId = useProjectStore((s) => s.selectedBarrierId);
  const selectedTracksideObjectId = useProjectStore((s) => s.selectedTracksideObjectId);
  const selectedCornerId = useProjectStore((s) => s.selectedCornerId);
  const selectedPointId = useProjectStore((s) => s.selectedPointId);
  const tool = useProjectStore((s) => s.tool);
  const baseLayer = useUiStore((s) => s.baseLayer);
  const showRacingLine = useUiStore((s) => s.showRacingLine);
  const showPoints = useUiStore((s) => s.showPoints);
  const showElevation = useUiStore((s) => s.showElevation);
  const showBanking = useUiStore((s) => s.showBanking);
  const tracksideDraft = useUiStore((s) => s.tracksideDraft);
  const barrierDraft = useUiStore((s) => s.barrierDraft);
  const profileHover = useUiStore((s) => s.profileHover);

  const analysis = useTrackAnalysis();
  const analysisRef = useRef(analysis);
  analysisRef.current = analysis;

  const sources = useMemo(() => {
    const stations = analysis.profile.stations;
    const rect = buildTrackPolygon(stations, closed);
    const segments = buildTrackSegments(
      stations,
      closed,
      points.map((point) => point.id),
    );
    const segmentSelection = selectedSegment
      ? {
          type: "FeatureCollection" as const,
          features: segments.features.filter(
            (feature) =>
              feature.properties.fromId === selectedSegment.fromId &&
              feature.properties.toId === selectedSegment.toId,
          ),
        }
      : emptyCollection();
    return {
      polygon: polygonFeature(rect),
      segments,
      segmentSelection,
      chevrons: buildGradeChevrons(stations, closed),
      gradeLabels: buildGradeLabels(stations, closed),
      bankingTicks: buildBankingTicks(stations, closed),
      lowEdge: buildLowEdge(stations, closed),
      kerbs: buildKerbs(stations, kerbs, closed),
      straight: buildStraightSections(stations, straightSections, closed),
      runoffs: buildRunoffs(stations, runoffs, closed),
      structures: buildStructures(stations, structures, closed),
      barriers: buildBarriers(barriers),
      trackside: buildTrackside(trackside),
      corners: buildCornerMarkers(corners),
      tracksideDraft: tracksideDraftCollection(tracksideDraft),
      startLine: buildTimingLine(stations, closed, startS),
      finishLine: buildTimingLine(stations, closed, finishS),
      timingMarkers: buildTimingMarkers(stations, closed, startS, finishS),
      pitLine: buildPitLaneLine(pitLane),
      pitLimiter: buildPitLimiterMarker(pitLane),
    };
  }, [
    analysis,
    closed,
    startS,
    finishS,
    points,
    selectedSegment,
    kerbs,
    straightSections,
    runoffs,
    structures,
    barriers,
    trackside,
    corners,
    pitLane,
    tracksideDraft,
  ]);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const container = containerRef.current;
    const map = new maplibregl.Map({
      container,
      style: buildStyle(),
      center: [37.6208, 55.7539],
      zoom: 13,
      maxZoom: 19,
      attributionControl: false,
      dragRotate: false,
      pitchWithRotate: false,
    });
    mapRef.current = map;
    setMap(map);
    if (import.meta.env.DEV) {
      (window as unknown as Record<string, unknown>).__f1tb = { map, store: useProjectStore };
    }

    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "bottom-right");
    map.addControl(new maplibregl.ScaleControl({ unit: "metric" }), "bottom-left");
    map.addControl(new maplibregl.AttributionControl({ compact: true }), "bottom-right");

    const resizeObserver = new ResizeObserver(() => map.resize());
    resizeObserver.observe(container);

    // A single missing tile (often at the edge of coverage) must not knock the
    // whole map out of satellite mode. Only fall back near the native max zoom,
    // and only after several errors in a short window.
    let satelliteErrorTimes: number[] = [];
    map.on("error", (event) => {
      const sourceId = (event as unknown as { sourceId?: string }).sourceId;
      if (sourceId !== "satellite") return;
      if (useUiStore.getState().baseLayer !== "satellite") return;
      if (map.getZoom() < 18.5) return;
      const now = performance.now();
      satelliteErrorTimes = [...satelliteErrorTimes, now].filter(
        (t) => now - t < 5000,
      );
      if (satelliteErrorTimes.length < 3) return;
      satelliteErrorTimes = [];
      useUiStore.getState().setBaseLayer("street");
      useUiStore
        .getState()
        .showNotice("Спутник недоступен на максимальном зуме — включена схема. Максимум z19.");
    });

    map.on("load", () => {
      map.addSource(TRACK_SOURCE, { type: "geojson", data: emptyCollection() });
      map.addSource(SEGMENT_SOURCE, { type: "geojson", data: emptyCollection() });
      map.addSource(SEGMENT_SELECTION_SOURCE, {
        type: "geojson",
        data: emptyCollection(),
      });
      map.addSource(DRAFT_SOURCE, { type: "geojson", data: emptyCollection() });
      map.addSource(POINTS_SOURCE, { type: "geojson", data: emptyCollection() });
      map.addSource(SELECTED_SOURCE, { type: "geojson", data: emptyCollection() });
      map.addSource(PROFILE_HOVER_SOURCE, { type: "geojson", data: emptyCollection() });
      map.addSource(START_SOURCE, { type: "geojson", data: emptyCollection() });
      map.addSource(FINISH_SOURCE, { type: "geojson", data: emptyCollection() });
      map.addSource(TIMING_MARKER_SOURCE, { type: "geojson", data: emptyCollection() });
      map.addSource(RACING_SOURCE, { type: "geojson", data: emptyCollection() });
      map.addSource(GRADE_CHEVRON_SOURCE, { type: "geojson", data: emptyCollection() });
      map.addSource(GRADE_LABEL_SOURCE, { type: "geojson", data: emptyCollection() });
      map.addSource(BANK_TICK_SOURCE, { type: "geojson", data: emptyCollection() });
      map.addSource(BANK_LOW_SOURCE, { type: "geojson", data: emptyCollection() });
      map.addSource(KERB_SOURCE, { type: "geojson", data: emptyCollection() });
      map.addSource(STRAIGHT_SOURCE, { type: "geojson", data: emptyCollection() });
      map.addSource(KERB_DRAFT_SOURCE, { type: "geojson", data: emptyCollection() });
      map.addSource(RUNOFF_SOURCE, { type: "geojson", data: emptyCollection() });
      map.addSource(STRUCTURE_SOURCE, { type: "geojson", data: emptyCollection() });
      map.addSource(PIT_SOURCE, { type: "geojson", data: emptyCollection() });
      map.addSource(PIT_LIMITER_SOURCE, { type: "geojson", data: emptyCollection() });
      map.addSource(BARRIER_SOURCE, { type: "geojson", data: emptyCollection() });
      map.addSource(TRACKSIDE_SOURCE, { type: "geojson", data: emptyCollection() });
      map.addSource(TRACKSIDE_DRAFT_SOURCE, { type: "geojson", data: emptyCollection() });
      map.addSource(CORNER_SOURCE, { type: "geojson", data: emptyCollection() });

      map.addLayer({
        id: "track-surface",
        type: "fill",
        source: TRACK_SOURCE,
        paint: { "fill-color": "#343a41", "fill-opacity": 0.94 },
      });
      // Transparent hit target used to resolve a click to a control-point pair.
      map.addLayer({
        id: "segment-hit",
        type: "fill",
        source: SEGMENT_SOURCE,
        paint: { "fill-color": "#000000", "fill-opacity": 0.01 },
      });
      map.addLayer({
        id: "track-outline",
        type: "line",
        source: TRACK_SOURCE,
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#e10600", "line-width": 1.4, "line-opacity": 0.9 },
      });
      map.addLayer({
        id: "runoffs-fill",
        type: "fill",
        source: RUNOFF_SOURCE,
        paint: {
          "fill-color": [
            "match",
            ["get", "type"],
            "asphalt",
            "#4b5563",
            "grass",
            "#3f6212",
            "sand",
            "#d9c48f",
            "gravel",
            "#c2a878",
            "dirt",
            "#8b5e3c",
            "#4b5563",
          ],
          "fill-opacity": 0.72,
        },
      });
      map.addLayer({
        id: "runoffs-outline",
        type: "line",
        source: RUNOFF_SOURCE,
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": "rgba(11,13,16,0.65)",
          "line-width": 1,
          "line-dasharray": [3, 2],
          "line-opacity": 0.8,
        },
      });
      map.addLayer({
        id: "kerbs-fill",
        type: "fill",
        source: KERB_SOURCE,
        paint: {
          // Per-type kerb colors (keep in sync with KERB_SPECS in model/types).
          "fill-color": [
            "match",
            ["get", "type"],
            "painted",
            "#dc2626",
            "standard",
            "#f8fafc",
            "flat",
            "#94a3b8",
            "raised",
            "#fb923c",
            "sausage",
            "#facc15",
            "high",
            "#e879f9",
            "negative",
            "#38bdf8",
            "sawtooth",
            "#34d399",
            "#e5e7eb",
          ],
          "fill-opacity": 0.92,
        },
      });
      map.addLayer({
        id: "kerbs-outline",
        type: "line",
        source: KERB_SOURCE,
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": "rgba(11,13,16,0.9)",
          "line-width": 1.2,
          "line-opacity": 0.85,
        },
      });
      map.addLayer({
        id: "kerbs-stripes-standard",
        type: "line",
        source: KERB_SOURCE,
        filter: ["==", ["get", "type"], "standard"],
        layout: { "line-cap": "butt", "line-join": "round" },
        paint: {
          "line-color": "#dc2626",
          "line-width": 1.3,
          "line-dasharray": [1.4, 1.4],
          "line-opacity": 0.95,
        },
      });
      map.addLayer({
        id: "kerbs-stripes",
        type: "line",
        source: KERB_SOURCE,
        filter: ["==", ["get", "type"], "painted"],
        layout: { "line-cap": "butt", "line-join": "round" },
        paint: {
          "line-color": "#ffffff",
          "line-width": 1.3,
          "line-dasharray": [1.4, 1.4],
          "line-opacity": 0.95,
        },
      });
      map.addLayer({
        id: "kerb-selected",
        type: "line",
        source: KERB_SOURCE,
        filter: ["==", ["get", "id"], ""],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": "#22d3ee",
          "line-width": 2.8,
          "line-opacity": 0.95,
        },
      });
      map.addLayer({
        id: "kerb-draft",
        type: "line",
        source: KERB_DRAFT_SOURCE,
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": "#facc15",
          "line-width": 2,
          "line-dasharray": [1.6, 1.2],
          "line-opacity": 0.95,
        },
      });
      map.addLayer({
        id: "straight-line",
        type: "line",
        source: STRAIGHT_SOURCE,
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": "#22d3ee",
          "line-width": 9,
          "line-opacity": 0.5,
        },
      });
      map.addLayer({
        id: "straight-selected",
        type: "line",
        source: STRAIGHT_SOURCE,
        filter: ["==", ["get", "id"], ""],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": "#a5f3fc",
          "line-width": 3,
          "line-opacity": 0.95,
        },
      });
      map.addLayer({
        id: "elevation-fill",
        type: "fill",
        source: SEGMENT_SOURCE,
        layout: { visibility: "none" },
        paint: {
          "fill-color": [
            "interpolate",
            ["linear"],
            ["get", "grade"],
            -12,
            "#1d4ed8",
            -6,
            "#38bdf8",
            -1.5,
            "#94a3b8",
            0,
            "#94a3b8",
            1.5,
            "#f59e0b",
            6,
            "#f97316",
            12,
            "#dc2626",
          ],
          "fill-opacity": 0.85,
        },
      });
      map.addLayer({
        id: "elevation-chevrons",
        type: "line",
        source: GRADE_CHEVRON_SOURCE,
        layout: { visibility: "none", "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": [
            "interpolate",
            ["linear"],
            ["get", "grade"],
            -12,
            "#dbeafe",
            -2,
            "#93c5fd",
            2,
            "#fde68a",
            12,
            "#7f1d1d",
          ],
          "line-width": 2,
          "line-opacity": 0.95,
        },
      });
      map.addLayer({
        id: "elevation-labels",
        type: "symbol",
        source: GRADE_LABEL_SOURCE,
        layout: {
          visibility: "none",
          "text-field": ["get", "label"],
          "text-font": ["Open Sans Semibold"],
          "text-size": 11,
          "text-allow-overlap": true,
        },
        paint: {
          "text-color": "#ffffff",
          "text-halo-color": "rgba(11,13,16,0.9)",
          "text-halo-width": 2,
        },
      });
      map.addLayer({
        id: "banking-fill",
        type: "fill",
        source: SEGMENT_SOURCE,
        layout: { visibility: "none" },
        paint: {
          "fill-color": [
            "interpolate",
            ["linear"],
            ["get", "banking"],
            -18,
            "#1d4ed8",
            -6,
            "#60a5fa",
            0,
            "#94a3b8",
            6,
            "#fbbf24",
            18,
            "#dc2626",
          ],
          "fill-opacity": 0.85,
        },
      });
      map.addLayer({
        id: "banking-ticks",
        type: "line",
        source: BANK_TICK_SOURCE,
        layout: { visibility: "none" },
        paint: {
          "line-color": "rgba(255,255,255,0.62)",
          "line-width": 1,
          "line-opacity": 0.75,
        },
      });
      map.addLayer({
        id: "banking-low-edge",
        type: "line",
        source: BANK_LOW_SOURCE,
        layout: { visibility: "none" },
        paint: {
          "line-color": "#0b0d10",
          "line-width": 2,
          "line-dasharray": [2, 1.6],
          "line-opacity": 0.8,
        },
      });
      map.addLayer({
        id: "runoff-selected",
        type: "line",
        source: RUNOFF_SOURCE,
        filter: ["==", ["get", "id"], ""],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": "#22d3ee",
          "line-width": 2.6,
          "line-opacity": 0.95,
        },
      });
      map.addLayer({
        id: "structures-fill",
        type: "fill",
        source: STRUCTURE_SOURCE,
        paint: {
          "fill-color": [
            "match",
            ["get", "kind"],
            "bridge",
            "#38bdf8",
            "tunnel",
            "#0f172a",
            "#38bdf8",
          ],
          "fill-opacity": [
            "match",
            ["get", "kind"],
            "bridge",
            0.3,
            "tunnel",
            0.55,
            0.3,
          ],
        },
      });
      map.addLayer({
        id: "structures-outline",
        type: "line",
        source: STRUCTURE_SOURCE,
        filter: ["==", ["get", "kind"], "bridge"],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": "#7dd3fc",
          "line-width": 2,
          "line-dasharray": [4, 1.6],
          "line-opacity": 0.95,
        },
      });
      map.addLayer({
        id: "structures-outline-tunnel",
        type: "line",
        source: STRUCTURE_SOURCE,
        filter: ["==", ["get", "kind"], "tunnel"],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": "#f59e0b",
          "line-width": 2,
          "line-dasharray": [1.4, 1.8],
          "line-opacity": 0.95,
        },
      });
      map.addLayer({
        id: "structures-labels",
        type: "symbol",
        source: STRUCTURE_SOURCE,
        layout: {
          "text-field": ["get", "label"],
          "text-font": ["Open Sans Semibold"],
          "text-size": 10,
          "text-allow-overlap": false,
          "text-padding": 2,
        },
        paint: {
          "text-color": [
            "match",
            ["get", "kind"],
            "bridge",
            "#bae6fd",
            "tunnel",
            "#fcd34d",
            "#ffffff",
          ],
          "text-halo-color": "rgba(11,13,16,0.92)",
          "text-halo-width": 2,
        },
      });
      map.addLayer({
        id: "structure-selected",
        type: "line",
        source: STRUCTURE_SOURCE,
        filter: ["==", ["get", "id"], ""],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": "#22d3ee",
          "line-width": 3,
          "line-opacity": 0.95,
        },
      });
      map.addLayer({
        id: "section-draft-fill",
        type: "fill",
        source: KERB_DRAFT_SOURCE,
        paint: { "fill-color": "#facc15", "fill-opacity": 0.28 },
      });
      map.addLayer({
        id: "draft-line",
        type: "line",
        source: DRAFT_SOURCE,
        paint: {
          "line-color": "#ffffff",
          "line-width": 2,
          "line-dasharray": [2, 2],
        },
      });
      map.addLayer({
        id: "racing-line",
        type: "line",
        source: RACING_SOURCE,
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": [
            "interpolate",
            ["linear"],
            ["get", "speed"],
            ...SPEED_COLOR_STOPS.flatMap((stop) => [stop.speed, stop.color]),
          ],
          "line-width": 3,
          "line-opacity": 0.95,
        },
      });
      map.addLayer({
        id: "pit-lane-underlay",
        type: "line",
        source: PIT_SOURCE,
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": "rgba(11,13,16,0.85)",
          "line-width": 8,
          "line-opacity": 0.8,
        },
      });
      map.addLayer({
        id: "pit-lane-line",
        type: "line",
        source: PIT_SOURCE,
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": "#f8fafc",
          "line-width": 4,
          "line-dasharray": [3, 1.6],
          "line-opacity": 0.95,
        },
      });
      map.addLayer({
        id: "pit-limiter",
        type: "circle",
        source: PIT_LIMITER_SOURCE,
        paint: {
          "circle-radius": 7,
          "circle-color": "#f59e0b",
          "circle-stroke-color": "#0b0d10",
          "circle-stroke-width": 2,
        },
      });
      map.addLayer({
        id: "barriers",
        type: "line",
        source: BARRIER_SOURCE,
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": [
            "match",
            ["get", "type"],
            "tire",
            "#facc15",
            "wall",
            "#dc2626",
            "tecpro",
            "#f97316",
            "#e10600",
          ],
          "line-width": 3,
          "line-opacity": 0.95,
        },
      });
      map.addLayer({
        id: "trackside",
        type: "fill",
        source: TRACKSIDE_SOURCE,
        paint: {
          "fill-color": [
            "match",
            ["get", "kind"],
            "stand",
            "#38bdf8",
            "generalAdmission",
            "#facc15",
            "pitBuilding",
            "#a78bfa",
            "teamBuilding",
            "#22c55e",
            "mediaCenter",
            "#fb923c",
            "serviceBuilding",
            "#94a3b8",
            "#94a3b8",
          ],
          "fill-opacity": 0.55,
        },
      });
      map.addLayer({
        id: "trackside-labels",
        type: "symbol",
        source: TRACKSIDE_SOURCE,
        layout: {
          "text-field": ["get", "label"],
          "text-font": ["Open Sans Semibold"],
          "text-size": 11,
          "text-allow-overlap": false,
        },
        paint: {
          "text-color": "#ffffff",
          "text-halo-color": "rgba(11,13,16,0.9)",
          "text-halo-width": 2,
        },
      });
      map.addLayer({
        id: "barrier-selected",
        type: "line",
        source: BARRIER_SOURCE,
        layout: { "line-cap": "round", "line-join": "round" },
        filter: ["==", ["get", "id"], ""],
        paint: {
          "line-color": "#22d3ee",
          "line-width": 5,
          "line-opacity": 0.95,
        },
      });
      map.addLayer({
        id: "trackside-selected",
        type: "fill",
        source: TRACKSIDE_SOURCE,
        filter: ["==", ["get", "id"], ""],
        paint: {
          "fill-color": "#22d3ee",
          "fill-opacity": 0.35,
        },
      });
      map.addLayer({
        id: "trackside-draft",
        type: "line",
        source: TRACKSIDE_DRAFT_SOURCE,
        filter: ["==", ["geometry-type"], "LineString"],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#22d3ee", "line-width": 2, "line-dasharray": [4, 3] },
      });
      map.addLayer({
        id: "trackside-draft-points",
        type: "circle",
        source: TRACKSIDE_DRAFT_SOURCE,
        filter: ["==", ["geometry-type"], "Point"],
        paint: {
          "circle-radius": ["case", ["get", "first"], 7, 4],
          "circle-color": ["case", ["get", "first"], "#22d3ee", "#ffffff"],
          "circle-stroke-width": 2,
          "circle-stroke-color": "#0b0d10",
        },
      });
      map.addLayer({
        id: "corner-markers",
        type: "circle",
        source: CORNER_SOURCE,
        paint: {
          "circle-radius": 9,
          "circle-color": "#e10600",
          "circle-stroke-color": "#ffffff",
          "circle-stroke-width": 2,
        },
      });
      map.addLayer({
        id: "corner-labels",
        type: "symbol",
        source: CORNER_SOURCE,
        layout: {
          "text-field": ["get", "label"],
          "text-font": ["Open Sans Semibold"],
          "text-size": 12,
          "text-offset": [0, 1.4],
          "text-anchor": "top",
          "text-allow-overlap": true,
        },
        paint: {
          "text-color": "#ffffff",
          "text-halo-color": "rgba(11,13,16,0.9)",
          "text-halo-width": 2,
        },
      });
      map.addLayer({
        id: "corner-selected",
        type: "circle",
        source: CORNER_SOURCE,
        filter: ["==", ["get", "id"], ""],
        paint: {
          "circle-radius": 13,
          "circle-color": "rgba(34,211,238,0.25)",
          "circle-stroke-color": "#22d3ee",
          "circle-stroke-width": 2,
        },
      });
      map.addLayer({
        id: "start-line-base",
        type: "line",
        source: START_SOURCE,
        layout: { "line-cap": "butt" },
        paint: { "line-color": "#ffffff", "line-width": 9 },
      });
      map.addLayer({
        id: "start-line-dash",
        type: "line",
        source: START_SOURCE,
        layout: { "line-cap": "butt" },
        paint: {
          "line-color": "#0b0d10",
          "line-width": 9,
          "line-dasharray": [1.2, 1.2],
        },
      });
      map.addLayer({
        id: "finish-line-base",
        type: "line",
        source: FINISH_SOURCE,
        layout: { "line-cap": "butt" },
        paint: { "line-color": "#ffffff", "line-width": 9 },
      });
      map.addLayer({
        id: "finish-line-dash",
        type: "line",
        source: FINISH_SOURCE,
        layout: { "line-cap": "butt" },
        paint: {
          "line-color": "#e10600",
          "line-width": 9,
          "line-dasharray": [1.2, 1.2],
        },
      });
      map.addLayer({
        id: "timing-markers",
        type: "circle",
        source: TIMING_MARKER_SOURCE,
        paint: {
          "circle-radius": 6,
          "circle-color": [
            "match",
            ["get", "kind"],
            "start",
            "#22c55e",
            "finish",
            "#e10600",
            "#22c55e",
          ],
          "circle-stroke-color": "#ffffff",
          "circle-stroke-width": 2,
        },
      });
      map.addLayer({
        id: "segment-selection",
        type: "fill",
        source: SEGMENT_SELECTION_SOURCE,
        paint: { "fill-color": "#facc15", "fill-opacity": 0.42 },
      });
      map.addLayer({
        id: "segment-selection-outline",
        type: "line",
        source: SEGMENT_SELECTION_SOURCE,
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#fde047", "line-width": 2.5 },
      });
      map.addLayer({
        id: "track-points",
        type: "circle",
        source: POINTS_SOURCE,
        paint: {
          "circle-radius": 5.5,
          "circle-color": "#ffffff",
          "circle-stroke-color": "#e10600",
          "circle-stroke-width": 2,
        },
      });
      map.addLayer({
        id: "selected-point",
        type: "circle",
        source: SELECTED_SOURCE,
        paint: {
          "circle-radius": 11,
          "circle-color": "rgba(255,255,255,0.12)",
          "circle-stroke-color": "#ffffff",
          "circle-stroke-width": 2,
        },
      });
      map.addLayer({
        id: "profile-hover-point",
        type: "circle",
        source: PROFILE_HOVER_SOURCE,
        paint: {
          "circle-radius": 9,
          "circle-color": "rgba(56,189,248,0.18)",
          "circle-stroke-color": "#38bdf8",
          "circle-stroke-width": 2,
        },
      });

      setReady(true);
    });

    const store = useProjectStore.getState;

    const firstPointDistance = (e: MapMouseEvent) => {
      const first = store().points[0];
      if (!first) return Number.POSITIVE_INFINITY;
      const projected = map.project([first.lon, first.lat]);
      return Math.hypot(projected.x - e.point.x, projected.y - e.point.y);
    };

    /** Normalizes a two-click section, handling the wrap through the finish. */
    const resolveSectionRange = (
      fromS: number,
      toS: number,
      length: number,
      isClosed: boolean,
    ): { startS: number; endS: number; span: number } => {
      let startS = fromS;
      let endS = toS;
      let span = endS - startS;
      if (span < 0) {
        if (isClosed) span += length;
        else {
          [startS, endS] = [endS, startS];
          span = -span;
        }
      }
      if (span < 8) {
        // Too short to be intentional: extend 40 m in the direction of travel.
        endS = startS + 40;
        if (endS > length) {
          if (isClosed) endS -= length;
          else endS = length;
        }
        span = endS >= startS ? endS - startS : endS - startS + length;
      }
      return { startS, endS, span };
    };

    const clearSectionDraft = () => {
      sectionDraftRef.current = null;
      (map.getSource(KERB_DRAFT_SOURCE) as GeoJSONSource | undefined)?.setData(
        emptyCollection(),
      );
    };

    const sectionLabel = (kind: SectionTool): string =>
      kind === "kerb"
        ? "поребрика"
        : kind === "runoff"
          ? "зоны вылета"
          : kind === "straight"
            ? "SM-участка"
            : "сооружения";

    map.on("click", (e) => {
      if (suppressClickRef.current) {
        suppressClickRef.current = false;
        return;
      }
      const state = store();
      if (state.tool === "draw") {
        if (!state.closed) state.addPoint(e.lngLat.lat, e.lngLat.lng);
        return;
      }
      if (state.tool === "insert") {
        const candidate = closestInsert(state.points, state.closed, {
          lat: e.lngLat.lat,
          lon: e.lngLat.lng,
        });
        if (!candidate) {
          useUiStore.getState().showNotice("Сначала поставь хотя бы две точки");
          return;
        }
        const projected = map.project([candidate.lon, candidate.lat]);
        if (Math.hypot(projected.x - e.point.x, projected.y - e.point.y) > 40) {
          useUiStore.getState().showNotice("Кликни ближе к линии трассы, чтобы вставить точку");
          return;
        }
        if (!state.insertPoint(e.lngLat.lat, e.lngLat.lng)) {
          useUiStore.getState().showNotice("Не удалось вставить точку");
        }
        return;
      }
      if (state.tool === "close") {
        if (state.closed) return;
        if (state.points.length < 3) {
          useUiStore.getState().showNotice("Для замыкания нужно минимум 3 точки");
          return;
        }
        if (firstPointDistance(e) > 28) {
          useUiStore.getState().showNotice("Кликни по первой (зелёной) точке, чтобы замкнуть");
          return;
        }
        state.closeTrack();
        return;
      }
      if (state.tool === "start" || state.tool === "finish") {
        if (!state.closed) {
          useUiStore.getState().showNotice("Сначала замкни трассу");
          return;
        }
        const stations = analysisRef.current.profile.stations;
        const count = state.closed && stations.length > 1 ? stations.length - 1 : stations.length;
        if (count === 0) return;
        let bestS = 0;
        let bestD = Infinity;
        let bestStation = stations[0];
        for (let i = 0; i < count; i++) {
          const distance = haversineM(stations[i], {
            lat: e.lngLat.lat,
            lon: e.lngLat.lng,
          });
          if (distance < bestD) {
            bestD = distance;
            bestS = stations[i].s;
            bestStation = stations[i];
          }
        }
        const projected = map.project([bestStation.lon, bestStation.lat]);
        if (Math.hypot(projected.x - e.point.x, projected.y - e.point.y) > 45) {
          useUiStore.getState().showNotice("Кликни по трассе, чтобы поставить линию");
          return;
        }
        if (state.tool === "start") {
          state.setStartS(bestS);
          useUiStore.getState().showNotice(`Старт: ${Math.round(bestS)} м от первой точки`);
        } else {
          state.setFinishS(bestS);
          useUiStore.getState().showNotice(`Финиш: ${Math.round(bestS)} м от первой точки`);
        }
        return;
      }
      if (state.tool === "barrier") {
        const ui = useUiStore.getState();
        const snapped = snapOffTrack(analysisRef.current, e.lngLat.lat, e.lngLat.lng);
        const point = snapped ?? { lat: e.lngLat.lat, lon: e.lngLat.lng };
        const draft = ui.barrierDraft;
        const last = draft[draft.length - 1];
        if (last && haversineM(last, point) < 1) return;
        ui.addBarrierDraftPoint(point);
        ui.showNotice(
          draft.length === 0
            ? "Барьер: кликни следующую точку. Enter — завершить цепочку."
            : `Барьер: ${draft.length + 1} точек. Кликай дальше или Enter — завершить.`,
        );
        return;
      }
      if (state.tool === "trackside") {
        const ui = useUiStore.getState();
        const draft = ui.tracksideDraft;
        const candidate = { lat: e.lngLat.lat, lon: e.lngLat.lng };
        const first = draft[0];
        const closeToFirst =
          draft.length >= MIN_TRACKSIDE_POINTS &&
          first !== undefined &&
          haversineM(first, candidate) < TRACKSIDE_CLOSE_M;
        if (closeToFirst) {
          const ring = [...draft];
          if (ring.length > 1 && haversineM(ring[ring.length - 1], candidate) < 1) {
            ring.pop();
          }
          const kind: TracksideKind = ui.tracksideKind;
          state.addTracksideObject({
            kind,
            points: ring.map((p) => ({ ...p })),
            ...(tracksideHasCapacity(kind) ? { capacity: 5000 } : {}),
          });
          ui.clearTracksideDraft();
          useUiStore
            .getState()
            .showNotice("Объект поставлен. Кликни по карте, чтобы нарисовать следующий.");
          return;
        }
        if (draft.length >= MAX_TRACKSIDE_POINTS) {
          ui.showNotice(
            `Максимум ${MAX_TRACKSIDE_POINTS} вершин. Замкни контур кликом по первой вершине или Enter.`,
          );
          return;
        }
        ui.addTracksideDraftPoint(candidate);
        ui.showNotice(
          `Вершин: ${draft.length + 1}. Замкни контур кликом по первой вершине или Enter.`,
        );
        return;
      }
      if (state.tool === "corner") {
        const ui = useUiStore.getState();
        const stations = analysisRef.current.profile.stations;
        const count =
          state.closed && stations.length > 1 ? stations.length - 1 : stations.length;
        const found = count > 0
          ? nearestStation(stations, count, e.lngLat.lat, e.lngLat.lng)
          : null;
        const onTrack = found
          ? Math.hypot(
              map.project([found.station.lon, found.station.lat]).x - e.point.x,
              map.project([found.station.lon, found.station.lat]).y - e.point.y,
            ) <= 60
          : false;
        const position = onTrack && found
          ? { lat: found.station.lat, lon: found.station.lon }
          : { lat: e.lngLat.lat, lon: e.lngLat.lng };
        const typedNumber = ui.cornerNumber.trim();
        let number = typedNumber;
        if (!number) {
          let maxNumber = 0;
          for (const corner of state.corners) {
            const parsed = Number.parseInt(corner.number, 10);
            if (Number.isFinite(parsed) && parsed > maxNumber) maxNumber = parsed;
          }
          number = String(maxNumber + 1);
        }
        const corner = state.addCorner({
          ...position,
          number,
          ...(ui.cornerName.trim() ? { name: ui.cornerName.trim() } : {}),
        });
        state.selectCorner(corner);
        ui.setCornerNumber("");
        ui.setCornerName("");
        ui.showNotice(
          onTrack
            ? `Поворот T${number} поставлен на осевой. Кликни следующий маркер.`
            : `Поворот T${number} поставлен свободно. Кликни следующий маркер.`,
        );
        return;
      }
      if (
        state.tool === "kerb" ||
        state.tool === "runoff" ||
        state.tool === "structure" ||
        state.tool === "straight"
      ) {
        const stations = analysisRef.current.profile.stations;
        const count =
          state.closed && stations.length > 1 ? stations.length - 1 : stations.length;
        const length = stations.length > 0 ? stations[stations.length - 1].s : 0;
        const found = nearestStation(stations, count, e.lngLat.lat, e.lngLat.lng);
        if (!found || count < 2) {
          useUiStore.getState().showNotice("Сначала поставь хотя бы две точки");
          return;
        }
        const projected = map.project([found.station.lon, found.station.lat]);
        if (Math.hypot(projected.x - e.point.x, projected.y - e.point.y) > 48) {
          useUiStore.getState().showNotice("Кликни по трассе, чтобы разметить участок");
          return;
        }
        const side = sideOfStation(found.station, e.lngLat.lat, e.lngLat.lng);
        const draft = sectionDraftRef.current;
        if (!draft || draft.tool !== state.tool) {
          sectionDraftRef.current = { tool: state.tool, startS: found.station.s, side };
          useUiStore
            .getState()
            .showNotice(
              `Начало ${sectionLabel(state.tool)}: ${Math.round(found.station.s)} м. Кликни второй раз, чтобы закончить.`,
            );
          return;
        }
        const range = resolveSectionRange(draft.startS, found.station.s, length, state.closed);
        if (range.span < 1) {
          useUiStore.getState().showNotice("Слишком короткий участок — кликни дальше по трассе");
          clearSectionDraft();
          return;
        }
        const finalSide = side === draft.side ? draft.side : "both";
        const ui = useUiStore.getState();
        if (state.tool === "kerb") {
          state.addKerb({
            type: ui.kerbType,
            side: finalSide,
            startS: range.startS,
            endS: range.endS,
          });
          useUiStore
            .getState()
            .showNotice(`Поребрик: ${Math.round(range.startS)}–${Math.round(range.endS)} м`);
        } else if (state.tool === "runoff") {
          const edge = {
            type: ui.runoffType,
            widthM: RUNOFF_SPECS[ui.runoffType].widthM,
          };
          state.addRunoff({
            startS: range.startS,
            endS: range.endS,
            ...(finalSide === "left" || finalSide === "both" ? { left: { ...edge } } : {}),
            ...(finalSide === "right" || finalSide === "both"
              ? { right: { ...edge } }
              : {}),
          });
          useUiStore
            .getState()
            .showNotice(`Зона вылета: ${Math.round(range.startS)}–${Math.round(range.endS)} м`);
        } else if (state.tool === "straight") {
          const thresholdM = state.car.straightMode?.radiusM ?? 250;
          const check = checkStraightSection(
            stations,
            analysisRef.current.lineCurvature,
            { startS: range.startS, endS: range.endS },
            state.closed,
            thresholdM,
          );
          if (!check.ok) {
            useUiStore
              .getState()
              .showNotice(
                `SM сюда нельзя: в участке поворот (мин. радиус ${Math.round(
                  check.minRadiusM,
                )} м на ${Math.round(check.minRadiusS)} м, порог ${Math.round(
                  thresholdM,
                )} м). Выдели только прямую.`,
              );
            clearSectionDraft();
            return;
          }
          if (!state.car.straightMode) {
            state.updateCar({
              straightMode: {
                drag: 0.9,
                radiusM: 250,
                lookaheadM: 150,
                transitionM: 30,
              },
            });
          }
          state.addStraightSection({
            startS: range.startS,
            endS: range.endS,
          });
          useUiStore
            .getState()
            .showNotice(
              `SM-участок: ${Math.round(range.startS)}–${Math.round(range.endS)} м`,
            );
        } else {
          state.addStructure({
            kind: ui.structureKind,
            startS: range.startS,
            endS: range.endS,
            clearanceM: DEFAULT_STRUCTURE_CLEARANCE[ui.structureKind],
          });
          useUiStore
            .getState()
            .showNotice(
              `${ui.structureKind === "bridge" ? "Мост" : "Тоннель"}: ${Math.round(
                range.startS,
              )}–${Math.round(range.endS)} м`,
            );
        }
        clearSectionDraft();
        return;
      }
      if (state.tool === "pit") {
        if (state.points.length < 2) {
          useUiStore.getState().showNotice("Сначала поставь хотя бы две точки трассы");
          return;
        }
        state.addPitPoint(e.lngLat.lat, e.lngLat.lng);
        const next = store().pitLane;
        useUiStore
          .getState()
          .showNotice(
            `Пит-лейн: ${next.points.length} точек · ${Math.round(pitLaneLengthM(next))} м`,
          );
        return;
      }
      if (state.tool === "pitLimit") {
        const hit = nearestPitDistance(state.pitLane, e.lngLat.lat, e.lngLat.lng);
        if (!hit) {
          useUiStore.getState().showNotice("Сначала нарисуй линию пит-лейна");
          return;
        }
        const point = pointAlongPitLane(state.pitLane, hit.distanceM);
        if (!point) return;
        const projected = map.project([point.lon, point.lat]);
        if (Math.hypot(projected.x - e.point.x, projected.y - e.point.y) > 40) {
          useUiStore.getState().showNotice("Кликни по линии пит-лейна");
          return;
        }
        state.setPitLimiterStart(hit.distanceM);
        useUiStore
          .getState()
          .showNotice(`Лимитатор: ${Math.round(hit.distanceM)} м от начала пит-лейна`);
        return;
      }
      if (state.tool === "select") {
        const pointHits = map.queryRenderedFeatures(e.point, { layers: ["track-points"] });
        if (pointHits.length) return;
        const straightHits = map.queryRenderedFeatures(e.point, {
          layers: ["straight-line"],
        });
        if (straightHits.length) {
          state.selectStraight(String(straightHits[0].properties?.id ?? ""));
          state.selectPoint(null);
          state.selectKerb(null);
          state.selectRunoff(null);
          state.selectStructure(null);
          state.selectBarrier(null);
          state.selectTracksideObject(null);
          state.selectCorner(null);
          return;
        }
        const kerbHits = map.queryRenderedFeatures(e.point, { layers: ["kerbs-fill"] });
        if (kerbHits.length) {
          state.selectKerb(String(kerbHits[0].properties?.id ?? ""));
          state.selectPoint(null);
          state.selectRunoff(null);
          state.selectStructure(null);
          state.selectBarrier(null);
          state.selectTracksideObject(null);
          state.selectCorner(null);
          return;
        }
        const runoffHits = map.queryRenderedFeatures(e.point, {
          layers: ["runoffs-fill"],
        });
        if (runoffHits.length) {
          state.selectRunoff(String(runoffHits[0].properties?.id ?? ""));
          state.selectPoint(null);
          state.selectKerb(null);
          state.selectStructure(null);
          state.selectBarrier(null);
          state.selectTracksideObject(null);
          state.selectCorner(null);
          return;
        }
        const structureHits = map.queryRenderedFeatures(e.point, {
          layers: ["structures-fill"],
        });
        if (structureHits.length) {
          state.selectStructure(String(structureHits[0].properties?.id ?? ""));
          state.selectPoint(null);
          state.selectKerb(null);
          state.selectRunoff(null);
          state.selectBarrier(null);
          state.selectTracksideObject(null);
          state.selectCorner(null);
          return;
        }
        const barrierHits = map.queryRenderedFeatures(e.point, {
          layers: ["barriers"],
        });
        if (barrierHits.length) {
          state.selectBarrier(String(barrierHits[0].properties?.id ?? ""));
          state.selectPoint(null);
          state.selectKerb(null);
          state.selectRunoff(null);
          state.selectStructure(null);
          state.selectTracksideObject(null);
          state.selectCorner(null);
          return;
        }
        const cornerHits = map.queryRenderedFeatures(e.point, {
          layers: ["corner-markers"],
        });
        if (cornerHits.length) {
          state.selectCorner(String(cornerHits[0].properties?.id ?? ""));
          state.selectPoint(null);
          state.selectKerb(null);
          state.selectRunoff(null);
          state.selectStructure(null);
          state.selectBarrier(null);
          state.selectTracksideObject(null);
          return;
        }
        const tracksideHits = map.queryRenderedFeatures(e.point, {
          layers: ["trackside"],
        });
        if (tracksideHits.length) {
          state.selectTracksideObject(String(tracksideHits[0].properties?.id ?? ""));
          state.selectPoint(null);
          state.selectKerb(null);
          state.selectRunoff(null);
          state.selectStructure(null);
          state.selectBarrier(null);
          state.selectCorner(null);
          return;
        }
        const segmentHits = map.queryRenderedFeatures(e.point, {
          layers: ["segment-hit"],
        });
        if (segmentHits.length) {
          const fromId = String(segmentHits[0].properties?.fromId ?? "");
          const toId = String(segmentHits[0].properties?.toId ?? "");
          if (fromId && toId) {
            state.selectSegment({ fromId, toId });
            return;
          }
        }
        state.selectPoint(null);
        state.selectKerb(null);
        state.selectRunoff(null);
        state.selectStructure(null);
        state.selectBarrier(null);
        state.selectTracksideObject(null);
        state.selectCorner(null);
        state.selectSegment(null);
      }
    });

    map.on("mousedown", (e) => {
      const state = store();
      if (state.tool !== "select") return;
      const cornerHits = map.queryRenderedFeatures(e.point, {
        layers: ["corner-markers"],
      });
      const cornerId = cornerHits[0]?.properties?.id as string | undefined;
      if (cornerId) {
        state.selectCorner(cornerId);
        e.preventDefault();
        cornerDragRef.current = { id: cornerId, moved: false };
        map.dragPan.disable();
        map.getCanvas().style.cursor = "grabbing";
        return;
      }
      const hits = map.queryRenderedFeatures(e.point, { layers: ["track-points"] });
      const id = hits[0]?.properties?.id as string | undefined;
      if (!id) return;
      state.selectPoint(id);
      const point = state.points.find((p) => p.id === id);
      if (!point || point.locked) return;
      e.preventDefault();
      dragRef.current = { id, moved: false };
      map.dragPan.disable();
      map.getCanvas().style.cursor = "grabbing";
    });

    map.on("mousemove", (e) => {
      const state = store();
      if (cornerDragRef.current) {
        if (!cornerDragRef.current.moved) {
          cornerDragRef.current.moved = true;
          suppressClickRef.current = true;
          state.pushHistory();
        }
        const stations = analysisRef.current.profile.stations;
        const count =
          state.closed && stations.length > 1 ? stations.length - 1 : stations.length;
        const found =
          count > 0
            ? nearestStation(stations, count, e.lngLat.lat, e.lngLat.lng)
            : null;
        state.moveCorner(
          cornerDragRef.current.id,
          found ? found.station.lat : e.lngLat.lat,
          found ? found.station.lon : e.lngLat.lng,
        );
        return;
      }
      if (dragRef.current) {
        if (!dragRef.current.moved) {
          dragRef.current.moved = true;
          suppressClickRef.current = true;
          state.pushHistory();
        }
        state.movePoint(dragRef.current.id, e.lngLat.lat, e.lngLat.lng);
        return;
      }

      if (state.tool === "draw" && !state.closed && state.points.length > 0) {
        const last = state.points[state.points.length - 1];
        const source = map.getSource(DRAFT_SOURCE) as GeoJSONSource | undefined;
        source?.setData({
          type: "FeatureCollection",
          features: [
            {
              type: "Feature",
              properties: {},
              geometry: {
                type: "LineString",
                coordinates: [
                  [last.lon, last.lat],
                  [e.lngLat.lng, e.lngLat.lat],
                ],
              },
            },
          ],
        });
      }

      if (state.tool === "barrier") {
        const ui = useUiStore.getState();
        const draft = ui.barrierDraft;
        if (draft.length > 0) {
          const source = map.getSource(DRAFT_SOURCE) as GeoJSONSource | undefined;
          source?.setData({
            type: "FeatureCollection",
            features: [
              {
                type: "Feature",
                properties: {},
                geometry: {
                  type: "LineString",
                  coordinates: [
                    ...draft.map((p) => [p.lon, p.lat] as [number, number]),
                    [e.lngLat.lng, e.lngLat.lat] as [number, number],
                  ],
                },
              },
            ],
          });
        }
      }
      if (state.tool === "trackside") {
        const ui = useUiStore.getState();
        const draft = ui.tracksideDraft;
        if (draft.length > 0) {
          const source = map.getSource(TRACKSIDE_DRAFT_SOURCE) as
            | GeoJSONSource
            | undefined;
          source?.setData({
            type: "FeatureCollection",
            features: [
              {
                type: "Feature",
                properties: { kind: ui.tracksideKind },
                geometry: {
                  type: "LineString",
                  coordinates: [
                    ...draft.map((p) => [p.lon, p.lat] as [number, number]),
                    [e.lngLat.lng, e.lngLat.lat] as [number, number],
                  ],
                },
              },
              ...draft.map((p, i) => ({
                type: "Feature" as const,
                properties: { first: i === 0 },
                geometry: {
                  type: "Point" as const,
                  coordinates: [p.lon, p.lat] as [number, number],
                },
              })),
            ],
          });
        }
      }

      const draft = sectionDraftRef.current;
      if (
        draft &&
        draft.tool === state.tool &&
        (state.tool === "kerb" ||
          state.tool === "runoff" ||
          state.tool === "structure" ||
          state.tool === "straight")
      ) {
        const stations = analysisRef.current.profile.stations;
        const count =
          state.closed && stations.length > 1 ? stations.length - 1 : stations.length;
        const length = stations.length > 0 ? stations[stations.length - 1].s : 0;
        const found = nearestStation(stations, count, e.lngLat.lat, e.lngLat.lng);
        if (found && count >= 2) {
          let startS = draft.startS;
          let endS = found.station.s;
          if (!state.closed && endS < startS) {
            [startS, endS] = [endS, startS];
          }
          if (endS === startS) {
            endS = startS + 1;
            if (state.closed && endS > length) endS -= length;
          }
          const ui = useUiStore.getState();
          let preview: FeatureCollection;
          if (state.tool === "kerb") {
            const temp: KerbSection = {
              id: "draft",
              type: ui.kerbType,
              side: draft.side,
              startS,
              endS,
            };
            preview = buildKerbs(stations, [temp], state.closed);
          } else if (state.tool === "runoff") {
            const edge = {
              type: ui.runoffType,
              widthM: RUNOFF_SPECS[ui.runoffType].widthM,
            };
            const temp: RunOffSection = {
              id: "draft",
              startS,
              endS,
              ...(draft.side === "left" || draft.side === "both"
                ? { left: { ...edge } }
                : {}),
              ...(draft.side === "right" || draft.side === "both"
                ? { right: { ...edge } }
                : {}),
            };
            preview = buildRunoffs(stations, [temp], state.closed);
          } else if (state.tool === "straight") {
            const temp = {
              id: "draft",
              startS,
              endS,
            };
            preview = buildStraightSections(stations, [temp], state.closed);
          } else {
            const temp: TrackStructure = {
              id: "draft",
              kind: ui.structureKind,
              startS,
              endS,
              clearanceM: DEFAULT_STRUCTURE_CLEARANCE[ui.structureKind],
            };
            preview = buildStructures(stations, [temp], state.closed);
          }
          (map.getSource(KERB_DRAFT_SOURCE) as GeoJSONSource | undefined)?.setData(
            preview,
          );
        }
      }

      if (state.tool === "select") {
        const hits = map.queryRenderedFeatures(e.point, { layers: ["track-points"] });
        if (hits.length) {
          map.getCanvas().style.cursor = "grab";
        } else {
          const segmentHits = map.queryRenderedFeatures(e.point, {
            layers: ["segment-hit"],
          });
          map.getCanvas().style.cursor = segmentHits.length ? "pointer" : "";
        }
      }
    });

    map.on("mouseup", () => {
      if (cornerDragRef.current) {
        cornerDragRef.current = null;
        map.dragPan.enable();
        map.getCanvas().style.cursor = store().tool === "select" ? "" : "crosshair";
        return;
      }
      if (!dragRef.current) return;
      dragRef.current = null;
      map.dragPan.enable();
      map.getCanvas().style.cursor = store().tool === "select" ? "" : "crosshair";
    });

    // Leaving the canvas should not leave a stale rubber-band or kerb preview.
    map.on("mouseout", () => {
      (map.getSource(DRAFT_SOURCE) as GeoJSONSource | undefined)?.setData(
        emptyCollection(),
      );
      (map.getSource(KERB_DRAFT_SOURCE) as GeoJSONSource | undefined)?.setData(
        emptyCollection(),
      );
    });

    return () => {
      resizeObserver.disconnect();
      setMap(null);
      map.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!ready) return;
    const map = mapRef.current;
    if (!map) return;

    (map.getSource(TRACK_SOURCE) as GeoJSONSource | undefined)?.setData(sources.polygon);
    (map.getSource(SEGMENT_SOURCE) as GeoJSONSource | undefined)?.setData(sources.segments);
    (map.getSource(SEGMENT_SELECTION_SOURCE) as GeoJSONSource | undefined)?.setData(
      sources.segmentSelection,
    );
    (map.getSource(GRADE_CHEVRON_SOURCE) as GeoJSONSource | undefined)?.setData(
      sources.chevrons,
    );
    (map.getSource(GRADE_LABEL_SOURCE) as GeoJSONSource | undefined)?.setData(
      sources.gradeLabels,
    );
    (map.getSource(BANK_TICK_SOURCE) as GeoJSONSource | undefined)?.setData(
      sources.bankingTicks,
    );
    (map.getSource(BANK_LOW_SOURCE) as GeoJSONSource | undefined)?.setData(
      sources.lowEdge,
    );
    (map.getSource(START_SOURCE) as GeoJSONSource | undefined)?.setData(sources.startLine);
    (map.getSource(FINISH_SOURCE) as GeoJSONSource | undefined)?.setData(
      sources.finishLine,
    );
    (map.getSource(TIMING_MARKER_SOURCE) as GeoJSONSource | undefined)?.setData(
      sources.timingMarkers,
    );
    (map.getSource(KERB_SOURCE) as GeoJSONSource | undefined)?.setData(sources.kerbs);
    (map.getSource(STRAIGHT_SOURCE) as GeoJSONSource | undefined)?.setData(
      sources.straight,
    );
    (map.getSource(RUNOFF_SOURCE) as GeoJSONSource | undefined)?.setData(
      sources.runoffs,
    );
    (map.getSource(STRUCTURE_SOURCE) as GeoJSONSource | undefined)?.setData(
      sources.structures,
    );
    (map.getSource(BARRIER_SOURCE) as GeoJSONSource | undefined)?.setData(
      sources.barriers,
    );
    (map.getSource(TRACKSIDE_SOURCE) as GeoJSONSource | undefined)?.setData(
      sources.trackside,
    );
    (map.getSource(CORNER_SOURCE) as GeoJSONSource | undefined)?.setData(
      sources.corners,
    );
    (map.getSource(TRACKSIDE_DRAFT_SOURCE) as GeoJSONSource | undefined)?.setData(
      sources.tracksideDraft,
    );
    (map.getSource(PIT_SOURCE) as GeoJSONSource | undefined)?.setData(
      sources.pitLine,
    );
    (map.getSource(PIT_LIMITER_SOURCE) as GeoJSONSource | undefined)?.setData(
      sources.pitLimiter,
    );

    const racingFeatures: FeatureCollection<LineString> = {
      type: "FeatureCollection",
      features: [],
    };
    for (let i = 1; i < analysis.line.length; i++) {
      const a = analysis.line[i - 1];
      const b = analysis.line[i];
      const speed = ((analysis.speedKph[i - 1] ?? 0) + (analysis.speedKph[i] ?? 0)) / 2;
      racingFeatures.features.push({
        type: "Feature",
        properties: { speed },
        geometry: {
          type: "LineString",
          coordinates: [
            [a.lon, a.lat],
            [b.lon, b.lat],
          ],
        },
      });
    }
    (map.getSource(RACING_SOURCE) as GeoJSONSource | undefined)?.setData(racingFeatures);

    const pointsData: FeatureCollection<Point> = {
      type: "FeatureCollection",
      features: points.map((p, index) => ({
        type: "Feature",
        properties: { id: p.id, index },
        geometry: { type: "Point", coordinates: [p.lon, p.lat] },
      })),
    };
    (map.getSource(POINTS_SOURCE) as GeoJSONSource | undefined)?.setData(pointsData);

    const selected: FeatureCollection<Point> = {
      type: "FeatureCollection",
      features: points
        .filter((p) => p.id === selectedPointId)
        .map((p) => ({
          type: "Feature",
          properties: {},
          geometry: { type: "Point", coordinates: [p.lon, p.lat] },
        })),
    };
    (map.getSource(SELECTED_SOURCE) as GeoJSONSource | undefined)?.setData(selected);
  }, [ready, sources, points, selectedPointId, closed, analysis]);

  useEffect(() => {
    if (!ready) return;
    const map = mapRef.current;
    if (!map) return;
    const hover: FeatureCollection<Point> = profileHover
      ? {
          type: "FeatureCollection",
          features: [
            {
              type: "Feature",
              properties: {},
              geometry: {
                type: "Point",
                coordinates: [profileHover.lon, profileHover.lat],
              },
            },
          ],
        }
      : (emptyCollection() as FeatureCollection<Point>);
    (map.getSource(PROFILE_HOVER_SOURCE) as GeoJSONSource | undefined)?.setData(hover);
  }, [ready, profileHover]);

  // Rubber-band and section preview must disappear as soon as drawing ends.
  useEffect(() => {
    if (!ready) return;
    const map = mapRef.current;
    if (!map) return;
    if (tool === "barrier") {
      (map.getSource(DRAFT_SOURCE) as GeoJSONSource | undefined)?.setData(
        draftLine(barrierDraft.map((p) => [p.lon, p.lat] as [number, number])),
      );
    } else if (closed || tool !== "draw") {
      (map.getSource(DRAFT_SOURCE) as GeoJSONSource | undefined)?.setData(
        emptyCollection(),
      );
    }
    if (
      tool !== "kerb" &&
      tool !== "runoff" &&
      tool !== "structure" &&
      tool !== "straight"
    ) {
      sectionDraftRef.current = null;
      (map.getSource(KERB_DRAFT_SOURCE) as GeoJSONSource | undefined)?.setData(
        emptyCollection(),
      );
    }
  }, [ready, closed, tool, barrierDraft]);

  useEffect(() => {
    if (!ready) return;
    const map = mapRef.current;
    if (!map) return;
    map.setFilter("kerb-selected", [
      "==",
      ["get", "id"],
      selectedKerbId ?? "___none___",
    ]);
  }, [ready, selectedKerbId]);

  useEffect(() => {
    if (!ready) return;
    const map = mapRef.current;
    if (!map) return;
    map.setFilter("straight-selected", [
      "==",
      ["get", "id"],
      selectedStraightId ?? "___none___",
    ]);
  }, [ready, selectedStraightId]);

  useEffect(() => {
    if (!ready) return;
    const map = mapRef.current;
    if (!map) return;
    map.setFilter("runoff-selected", [
      "==",
      ["get", "id"],
      selectedRunoffId ?? "___none___",
    ]);
  }, [ready, selectedRunoffId]);

  useEffect(() => {
    if (!ready) return;
    const map = mapRef.current;
    if (!map) return;
    map.setFilter("structure-selected", [
      "==",
      ["get", "id"],
      selectedStructureId ?? "___none___",
    ]);
  }, [ready, selectedStructureId]);

  useEffect(() => {
    if (!ready) return;
    const map = mapRef.current;
    if (!map) return;
    map.setFilter("barrier-selected", [
      "==",
      ["get", "id"],
      selectedBarrierId ?? "___none___",
    ]);
  }, [ready, selectedBarrierId]);

  useEffect(() => {
    if (!ready) return;
    const map = mapRef.current;
    if (!map) return;
    map.setFilter("trackside-selected", [
      "==",
      ["get", "id"],
      selectedTracksideObjectId ?? "___none___",
    ]);
  }, [ready, selectedTracksideObjectId]);

  useEffect(() => {
    if (!ready) return;
    const map = mapRef.current;
    if (!map) return;
    map.setFilter("corner-selected", [
      "==",
      ["get", "id"],
      selectedCornerId ?? "___none___",
    ]);
  }, [ready, selectedCornerId]);

  useEffect(() => {
    if (!ready) return;
    const map = mapRef.current;
    if (!map) return;
    map.setLayoutProperty(
      "racing-line",
      "visibility",
      showRacingLine ? "visible" : "none",
    );
  }, [ready, showRacingLine]);

  useEffect(() => {
    if (!ready) return;
    const map = mapRef.current;
    if (!map) return;
    const visibility = showPoints ? "visible" : "none";
    map.setLayoutProperty("track-points", "visibility", visibility);
    map.setLayoutProperty("selected-point", "visibility", visibility);
  }, [ready, showPoints]);

  useEffect(() => {
    if (!ready) return;
    const map = mapRef.current;
    if (!map) return;
    for (const id of OVERLAY_LAYERS) {
      const visible =
        id.startsWith("elevation") ? showElevation : showBanking;
      map.setLayoutProperty(id, "visibility", visible ? "visible" : "none");
    }
  }, [ready, showElevation, showBanking]);

  useEffect(() => {
    if (!ready) return;
    const map = mapRef.current;
    if (!map) return;
    map.setLayoutProperty("base-street", "visibility", baseLayer === "street" ? "visible" : "none");
    map.setLayoutProperty(
      "base-satellite",
      "visibility",
      baseLayer === "satellite" ? "visible" : "none",
    );
  }, [ready, baseLayer]);

  useEffect(() => {
    if (!ready) return;
    const map = mapRef.current;
    if (!map) return;
    map.getCanvas().style.cursor = tool === "select" ? "" : "crosshair";
  }, [ready, tool]);

  return <div ref={containerRef} className="map-canvas" />;
}
