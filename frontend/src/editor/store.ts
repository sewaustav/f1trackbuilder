import { create } from "zustand";

import { useUiStore } from "../app/uiStore";
import {
  createPoint,
  DEFAULT_CAR,
  DEFAULT_LINE_SETTINGS,
  DEFAULT_PIT_LANE,
  type Barrier,
  type CarParams,
  type CornerMarker,
  type CornerMarkerDraft,
  type CornerMarkerPatch,
  type KerbSection,
  type PitLane,
  type PointType,
  type RacingLineSettings,
  type RunOffSection,
  type StraightSection,
  type SurfaceType,
  type SegmentSelection,
  type TerrainSample,
  type TerrainStatus,
  type Tool,
  type TrackPoint,
  type TrackProject,
  type TrackSegment,
  type TrackStructure,
  type TracksideObject,
  type TracksideObjectDraft,
  type TracksideObjectPatch,
} from "../model/types";
import { closestInsert } from "../geometry/spline";
import { getMapView } from "../map/mapRef";
import { isUUID, newUUID } from "../utils/ids";

interface Snapshot {
  defaultWidthM?: number;
  points: TrackPoint[];
  closed: boolean;
  startS: number | null;
  finishS: number | null;
  kerbs: KerbSection[];
  straightSections: StraightSection[];
  runoffs: RunOffSection[];
  structures: TrackStructure[];
  segments: TrackSegment[];
  barriers: Barrier[];
  trackside: TracksideObject[];
  corners: CornerMarker[];
  pitLane: PitLane;
}

export type SyncStatus = "local" | "dirty" | "syncing" | "synced" | "offline" | "conflict";

interface ProjectStore {
  points: TrackPoint[];
  closed: boolean;
  startS: number | null;
  finishS: number | null;
  kerbs: KerbSection[];
  straightSections: StraightSection[];
  runoffs: RunOffSection[];
  structures: TrackStructure[];
  segments: TrackSegment[];
  barriers: Barrier[];
  trackside: TracksideObject[];
  corners: CornerMarker[];
  pitLane: PitLane;
  lineSettings: RacingLineSettings;
  defaultWidthM?: number;
  selectedKerbId: string | null;
  selectedStraightId: string | null;
  selectedRunoffId: string | null;
  selectedStructureId: string | null;
  selectedSegment: SegmentSelection | null;
  selectedBarrierId: string | null;
  selectedTracksideObjectId: string | null;
  selectedCornerId: string | null;
  name: string;
  projectID: string;
  revision: number | null;
  dirty: boolean;
  syncStatus: SyncStatus;
  lastSavedAt: string | null;
  tool: Tool;
  selectedPointId: string | null;
  car: CarParams;
  history: Snapshot[];
  future: Snapshot[];
  terrainSamples: TerrainSample[];
  terrainStatus: TerrainStatus;
  terrainError: string | null;
  terrainSignature: string | null;
  terrainNonce: number;

  setTool: (tool: Tool) => void;
  updateCar: (patch: Partial<CarParams>) => void;
  setName: (name: string) => void;
  setDefaultWidthM: (value: number) => void;
  requestTerrain: () => void;
  setTerrain: (
    patch: Partial<
      Pick<
        ProjectStore,
        "terrainSamples" | "terrainStatus" | "terrainError" | "terrainSignature"
      >
    >,
  ) => void;
  addPoint: (lat: number, lon: number) => void;
  closeTrack: () => boolean;
  reopenTrack: () => void;
  setStartS: (startS: number | null) => void;
  setFinishS: (finishS: number | null) => void;
  addKerb: (kerb: Omit<KerbSection, "id">) => string;
  updateKerb: (id: string, patch: Partial<Omit<KerbSection, "id">>) => void;
  deleteKerb: (id: string) => void;
  selectKerb: (id: string | null) => void;
  addStraightSection: (section: Omit<StraightSection, "id">) => string;
  updateStraightSection: (id: string, patch: Partial<Omit<StraightSection, "id">>) => void;
  deleteStraightSection: (id: string) => void;
  selectStraight: (id: string | null) => void;
  addRunoff: (runoff: Omit<RunOffSection, "id">) => string;
  updateRunoff: (id: string, patch: Partial<Omit<RunOffSection, "id">>) => void;
  setRunoffSide: (
    id: string,
    side: "left" | "right",
    value: RunOffSection["left"] | null,
  ) => void;
  deleteRunoff: (id: string) => void;
  selectRunoff: (id: string | null) => void;
  addStructure: (structure: Omit<TrackStructure, "id">) => string;
  updateStructure: (id: string, patch: Partial<Omit<TrackStructure, "id">>) => void;
  deleteStructure: (id: string) => void;
  selectStructure: (id: string | null) => void;
  selectSegment: (selection: SegmentSelection | null) => void;
  updateSegment: (
    fromId: string,
    toId: string,
    patch: Partial<Omit<TrackSegment, "fromId" | "toId">>,
  ) => void;
  clearSegment: (fromId: string, toId: string) => void;
  addBarrier: (barrier: Omit<Barrier, "id">) => string;
  updateBarrier: (id: string, patch: Partial<Omit<Barrier, "id">>) => void;
  deleteBarrier: (id: string) => void;
  selectBarrier: (id: string | null) => void;
  addTracksideObject: (object: TracksideObjectDraft) => string;
  updateTracksideObject: (id: string, patch: TracksideObjectPatch) => void;
  deleteTracksideObject: (id: string) => void;
  selectTracksideObject: (id: string | null) => void;
  addCorner: (corner: CornerMarkerDraft) => string;
  updateCorner: (id: string, patch: CornerMarkerPatch) => void;
  deleteCorner: (id: string) => void;
  selectCorner: (id: string | null) => void;
  addPitPoint: (lat: number, lon: number) => void;
  removeLastPitPoint: () => void;
  clearPitLane: () => void;
  updatePitLane: (patch: Partial<Omit<PitLane, "points">>) => void;
  setPitLimiterStart: (distanceM: number | null) => void;
  updateLineSettings: (patch: Partial<RacingLineSettings>) => void;
  recalculateLine: () => void;
  insertPoint: (
    lat: number,
    lon: number,
    patch?: Partial<Omit<TrackPoint, "id">>,
  ) => string | null;
  movePoint: (id: string, lat: number, lon: number) => void;
  moveCorner: (id: string, lat: number, lon: number) => void;
  updatePoint: (id: string, patch: Partial<TrackPoint>) => void;
  applySurfaceToTrack: (surface: SurfaceType) => void;
  patchPoint: (id: string, patch: Partial<TrackPoint>) => void;
  deletePoint: (id: string) => void;
  selectPoint: (id: string | null) => void;
  pushHistory: () => void;
  undo: () => void;
  redo: () => void;
  reset: () => void;
  loadProject: (
    project: TrackProject,
    meta?: {
      revision?: number | null;
      syncStatus?: SyncStatus;
      lastSavedAt?: string | null;
      dirty?: boolean;
    },
  ) => void;
  setProjectMeta: (
    meta: Partial<
      Pick<ProjectStore, "projectID" | "revision" | "dirty" | "syncStatus" | "lastSavedAt">
    >,
  ) => void;
  markDirty: () => void;
  markSaved: (status?: SyncStatus) => void;
}

const HISTORY_LIMIT = 100;

export function newProjectID(): string {
  return newUUID();
}

function clonePitLane(pitLane: PitLane): PitLane {
  return {
    ...pitLane,
    points: pitLane.points.map((p) => ({ ...p })),
  };
}

function snapshot(
  state: Pick<
    ProjectStore,
    | "defaultWidthM"
    | "points"
    | "closed"
    | "startS"
    | "finishS"
    | "kerbs"
    | "straightSections"
    | "runoffs"
    | "structures"
    | "segments"
    | "barriers"
    | "trackside"
    | "corners"
    | "pitLane"
  >,
): Snapshot {
  return {
    defaultWidthM: state.defaultWidthM,
    closed: state.closed,
    startS: state.startS,
    finishS: state.finishS,
    points: state.points.map((p) => ({ ...p })),
    kerbs: state.kerbs.map((k) => ({ ...k })),
    straightSections: state.straightSections.map((s) => ({ ...s })),
    runoffs: state.runoffs.map((r) => ({ ...r })),
    structures: state.structures.map((s) => ({ ...s })),
    segments: state.segments.map((s) => ({ ...s })),
    barriers: state.barriers.map((b) => ({ ...b })),
    trackside: state.trackside.map((o) => ({ ...o })),
    corners: state.corners.map((c) => ({ ...c })),
    pitLane: clonePitLane(state.pitLane),
  };
}

function withHistory(state: ProjectStore, next: Partial<ProjectStore>): Partial<ProjectStore> {
  return {
    ...next,
    history: [...state.history, snapshot(state)].slice(-HISTORY_LIMIT),
    future: [],
  };
}

export const useProjectStore = create<ProjectStore>((set, get) => ({
  points: [],
  closed: false,
  startS: null,
  finishS: null,
  kerbs: [],
  straightSections: [],
  runoffs: [],
  structures: [],
  segments: [],
  barriers: [],
  trackside: [],
  corners: [],
  pitLane: clonePitLane(DEFAULT_PIT_LANE),
  lineSettings: { ...DEFAULT_LINE_SETTINGS },
  defaultWidthM: undefined,
  selectedKerbId: null,
  selectedStraightId: null,
  selectedRunoffId: null,
  selectedStructureId: null,
  selectedSegment: null,
  selectedBarrierId: null,
  selectedTracksideObjectId: null,
  selectedCornerId: null,
  name: "Новая трасса",
  projectID: newProjectID(),
  revision: null,
  dirty: false,
  syncStatus: "local",
  lastSavedAt: null,
  tool: "draw",
  selectedPointId: null,
  car: { ...DEFAULT_CAR },
  history: [],
  future: [],
  terrainSamples: [],
  terrainStatus: "idle",
  terrainError: null,
  terrainSignature: null,
  terrainNonce: 0,

  setTool: (tool) => {
    // Finishing a barrier chain by switching tools keeps the drawn line.
    const ui = useUiStore.getState();
    const barrierDraft = ui.barrierDraft;
    if (barrierDraft.length >= 2) {
      get().addBarrier({
        type: ui.barrierType,
        points: barrierDraft.map((point) => ({ ...point })),
      });
    }
    set({ tool });
    // Placement drafts only exist for barrier chains / trackside polygons and
    // never survive a tool switch.
    ui.clearBarrierDraft();
    ui.clearTracksideDraft();
  },
  setName: (name) => set({ name }),
  setProjectMeta: (meta) => set(meta),
  markDirty: () =>
    set((state) => ({
      dirty: true,
      syncStatus: state.syncStatus === "conflict" ? "conflict" : "dirty",
    })),
  markSaved: (status = "local") =>
    set({
      dirty: false,
      syncStatus: status,
      lastSavedAt: new Date().toISOString(),
    }),
  updateCar: (patch) => set((state) => ({ car: { ...state.car, ...patch } })),
  requestTerrain: () =>
    set((state) => ({
      terrainNonce: state.terrainNonce + 1,
      terrainSignature: null,
    })),
  setTerrain: (patch) => set(patch),

  addPoint: (lat, lon) => {
    const state = get();
    if (state.closed) return;
    const point = createPoint(lat, lon);
    set({
      ...withHistory(state, {
        points: [...state.points, point],
        selectedPointId: point.id,
      }),
      tool: "draw",
    });
  },

  closeTrack: () => {
    const state = get();
    if (state.closed || state.points.length < 3) return false;
    set({
      ...withHistory(state, {
        closed: true,
        startS: state.startS ?? 0,
        finishS: state.finishS ?? state.startS ?? 0,
      }),
      tool: "select",
      selectedPointId: null,
    });
    return true;
  },

  reopenTrack: () => {
    const state = get();
    if (!state.closed) return;
    set(withHistory(state, { closed: false }));
  },

  setStartS: (startS) => {
    const state = get();
    if (!state.closed) return;
    set(
      withHistory(state, {
        startS: startS === null ? null : Math.max(0, startS),
      }) as Partial<ProjectStore>,
    );
  },

  setFinishS: (finishS) => {
    const state = get();
    if (!state.closed) return;
    set(
      withHistory(state, {
        finishS: finishS === null ? null : Math.max(0, finishS),
      }) as Partial<ProjectStore>,
    );
  },

  addKerb: (kerb) => {
    const state = get();
    const section: KerbSection = { ...kerb, id: crypto.randomUUID() };
    set(
      withHistory(state, {
        kerbs: [...state.kerbs, section],
        selectedKerbId: section.id,
      }) as Partial<ProjectStore>,
    );
    return section.id;
  },

  updateKerb: (id, patch) => {
    const state = get();
    set(
      withHistory(state, {
        kerbs: state.kerbs.map((k) => (k.id === id ? { ...k, ...patch } : k)),
      }) as Partial<ProjectStore>,
    );
  },

  deleteKerb: (id) => {
    const state = get();
    set(
      withHistory(state, {
        kerbs: state.kerbs.filter((k) => k.id !== id),
        selectedKerbId: state.selectedKerbId === id ? null : state.selectedKerbId,
      }) as Partial<ProjectStore>,
    );
  },

  selectKerb: (selectedKerbId) => set({ selectedKerbId, selectedSegment: null }),

  addStraightSection: (section) => {
    const state = get();
    const created: StraightSection = { ...section, id: crypto.randomUUID() };
    set(
      withHistory(state, {
        straightSections: [...state.straightSections, created],
        selectedStraightId: created.id,
      }) as Partial<ProjectStore>,
    );
    return created.id;
  },

  updateStraightSection: (id, patch) => {
    const state = get();
    set(
      withHistory(state, {
        straightSections: state.straightSections.map((s) =>
          s.id === id ? { ...s, ...patch } : s,
        ),
      }) as Partial<ProjectStore>,
    );
  },

  deleteStraightSection: (id) => {
    const state = get();
    set(
      withHistory(state, {
        straightSections: state.straightSections.filter((s) => s.id !== id),
        selectedStraightId:
          state.selectedStraightId === id ? null : state.selectedStraightId,
      }) as Partial<ProjectStore>,
    );
  },

  selectStraight: (selectedStraightId) =>
    set({ selectedStraightId, selectedSegment: null }),

  addRunoff: (runoff) => {
    const state = get();
    const section: RunOffSection = { ...runoff, id: crypto.randomUUID() };
    set(
      withHistory(state, {
        runoffs: [...state.runoffs, section],
        selectedRunoffId: section.id,
      }) as Partial<ProjectStore>,
    );
    return section.id;
  },

  updateRunoff: (id, patch) => {
    const state = get();
    set(
      withHistory(state, {
        runoffs: state.runoffs.map((r) => (r.id === id ? { ...r, ...patch } : r)),
      }) as Partial<ProjectStore>,
    );
  },

  setRunoffSide: (id, side, value) => {
    const state = get();
    set(
      withHistory(state, {
        runoffs: state.runoffs.map((r) => {
          if (r.id !== id) return r;
          const next = { ...r };
          if (value) next[side] = { ...value };
          else delete next[side];
          return next;
        }),
      }) as Partial<ProjectStore>,
    );
  },

  deleteRunoff: (id) => {
    const state = get();
    set(
      withHistory(state, {
        runoffs: state.runoffs.filter((r) => r.id !== id),
        selectedRunoffId:
          state.selectedRunoffId === id ? null : state.selectedRunoffId,
      }) as Partial<ProjectStore>,
    );
  },

  selectRunoff: (selectedRunoffId) => set({ selectedRunoffId, selectedSegment: null }),

  addStructure: (structure) => {
    const state = get();
    const section: TrackStructure = { ...structure, id: crypto.randomUUID() };
    set(
      withHistory(state, {
        structures: [...state.structures, section],
        selectedStructureId: section.id,
      }) as Partial<ProjectStore>,
    );
    return section.id;
  },

  updateStructure: (id, patch) => {
    const state = get();
    set(
      withHistory(state, {
        structures: state.structures.map((s) =>
          s.id === id ? { ...s, ...patch } : s,
        ),
      }) as Partial<ProjectStore>,
    );
  },

  deleteStructure: (id) => {
    const state = get();
    set(
      withHistory(state, {
        structures: state.structures.filter((s) => s.id !== id),
        selectedStructureId:
          state.selectedStructureId === id ? null : state.selectedStructureId,
      }) as Partial<ProjectStore>,
    );
  },

  selectStructure: (selectedStructureId) => set({ selectedStructureId, selectedSegment: null }),

  selectSegment: (selectedSegment) =>
    set({
      selectedSegment,
      selectedPointId: null,
      selectedKerbId: null,
      selectedStraightId: null,
      selectedRunoffId: null,
      selectedStructureId: null,
      selectedBarrierId: null,
      selectedTracksideObjectId: null,
      selectedCornerId: null,
    }),

  updateSegment: (fromId, toId, patch) => {
    const state = get();
    const existing = state.segments.find(
      (segment) => segment.fromId === fromId && segment.toId === toId,
    );
    const merged: TrackSegment = {
      ...(existing ?? { fromId, toId }),
      ...patch,
    };
    if (
      patch.widthM != null &&
      patch.widthDeltaM == null &&
      state.defaultWidthM != null
    ) {
      merged.widthDeltaM = patch.widthM - state.defaultWidthM;
    }
    const hasOverride =
      (typeof merged.widthM === "number" && Number.isFinite(merged.widthM)) ||
      (typeof merged.eleOverride === "number" &&
        Number.isFinite(merged.eleOverride)) ||
      (typeof merged.bankingOverrideDeg === "number" &&
        Number.isFinite(merged.bankingOverrideDeg)) ||
      merged.surface !== undefined;
    const segments = existing
      ? state.segments.map((segment) =>
          segment.fromId === fromId && segment.toId === toId ? merged : segment,
        )
      : [...state.segments, merged];
    set(
      withHistory(state, {
        segments: hasOverride
          ? segments
          : segments.filter(
              (segment) =>
                segment.fromId !== fromId || segment.toId !== toId,
            ),
        selectedSegment: hasOverride ? { fromId, toId } : null,
      }) as Partial<ProjectStore>,
    );
  },

  clearSegment: (fromId, toId) => {
    const state = get();
    if (
      !state.segments.some(
        (segment) => segment.fromId === fromId && segment.toId === toId,
      )
    ) {
      return;
    }
    set(
      withHistory(state, {
        segments: state.segments.filter(
          (segment) => segment.fromId !== fromId || segment.toId !== toId,
        ),
        selectedSegment:
          state.selectedSegment?.fromId === fromId &&
          state.selectedSegment?.toId === toId
            ? null
            : state.selectedSegment,
      }) as Partial<ProjectStore>,
    );
  },

  addBarrier: (barrier) => {
    const state = get();
    const section: Barrier = { ...barrier, id: crypto.randomUUID() };
    set(
      withHistory(state, {
        barriers: [...state.barriers, section],
        selectedBarrierId: section.id,
      }) as Partial<ProjectStore>,
    );
    return section.id;
  },

  updateBarrier: (id, patch) => {
    const state = get();
    set(
      withHistory(state, {
        barriers: state.barriers.map((b) => (b.id === id ? { ...b, ...patch } : b)),
      }) as Partial<ProjectStore>,
    );
  },

  deleteBarrier: (id) => {
    const state = get();
    set(
      withHistory(state, {
        barriers: state.barriers.filter((b) => b.id !== id),
        selectedBarrierId: state.selectedBarrierId === id ? null : state.selectedBarrierId,
      }) as Partial<ProjectStore>,
    );
  },

  selectBarrier: (selectedBarrierId) => set({ selectedBarrierId, selectedSegment: null }),

  addTracksideObject: (object) => {
    const state = get();
    const section = { ...object, id: crypto.randomUUID() } as TracksideObject;
    set(
      withHistory(state, {
        trackside: [...state.trackside, section],
        selectedTracksideObjectId: section.id,
      }) as Partial<ProjectStore>,
    );
    return section.id;
  },

  updateTracksideObject: (id, patch) => {
    const state = get();
    set(
      withHistory(state, {
        trackside: state.trackside.map((o) =>
          o.id === id ? ({ ...o, ...patch } as TracksideObject) : o,
        ),
      }) as Partial<ProjectStore>,
    );
  },

  deleteTracksideObject: (id) => {
    const state = get();
    set(
      withHistory(state, {
        trackside: state.trackside.filter((o) => o.id !== id),
        selectedTracksideObjectId:
          state.selectedTracksideObjectId === id ? null : state.selectedTracksideObjectId,
      }) as Partial<ProjectStore>,
    );
  },

  selectTracksideObject: (selectedTracksideObjectId) =>
    set({ selectedTracksideObjectId, selectedSegment: null }),

  addCorner: (corner) => {
    const state = get();
    const marker: CornerMarker = { ...corner, id: crypto.randomUUID() };
    set(
      withHistory(state, {
        corners: [...state.corners, marker],
        selectedCornerId: marker.id,
      }) as Partial<ProjectStore>,
    );
    return marker.id;
  },

  updateCorner: (id, patch) => {
    const state = get();
    set(
      withHistory(state, {
        corners: state.corners.map((corner) =>
          corner.id === id ? { ...corner, ...patch } : corner,
        ),
      }) as Partial<ProjectStore>,
    );
  },

  deleteCorner: (id) => {
    const state = get();
    set(
      withHistory(state, {
        corners: state.corners.filter((corner) => corner.id !== id),
        selectedCornerId:
          state.selectedCornerId === id ? null : state.selectedCornerId,
      }) as Partial<ProjectStore>,
    );
  },

  selectCorner: (selectedCornerId) => set({ selectedCornerId, selectedSegment: null }),

  addPitPoint: (lat, lon) => {
    const state = get();
    const point = { id: crypto.randomUUID(), lat, lon };
    set(
      withHistory(state, {
        pitLane: {
          ...state.pitLane,
          points: [...state.pitLane.points, point],
        },
      }) as Partial<ProjectStore>,
    );
  },

  removeLastPitPoint: () => {
    const state = get();
    if (state.pitLane.points.length === 0) return;
    set(
      withHistory(state, {
        pitLane: {
          ...state.pitLane,
          points: state.pitLane.points.slice(0, -1),
        },
      }) as Partial<ProjectStore>,
    );
  },

  clearPitLane: () => {
    const state = get();
    if (state.pitLane.points.length === 0 && state.pitLane.limiterStartM === null) {
      return;
    }
    set(
      withHistory(state, {
        pitLane: {
          points: [],
          speedLimitKph: state.pitLane.speedLimitKph,
          limiterStartM: null,
        },
      }) as Partial<ProjectStore>,
    );
  },

  updatePitLane: (patch) => {
    const state = get();
    set(
      withHistory(state, {
        pitLane: { ...state.pitLane, ...patch },
      }) as Partial<ProjectStore>,
    );
  },

  setPitLimiterStart: (distanceM) => {
    const state = get();
    set(
      withHistory(state, {
        pitLane: {
          ...state.pitLane,
          limiterStartM:
            distanceM === null ? null : Math.max(0, distanceM),
        },
      }) as Partial<ProjectStore>,
    );
  },

  updateLineSettings: (patch) =>
    set((state) => ({ lineSettings: { ...state.lineSettings, ...patch } })),
  recalculateLine: () =>
    set((state) => ({
      lineSettings: {
        ...state.lineSettings,
        seed: (state.lineSettings.seed + 1) % 1_000_003,
      },
    })),

  insertPoint: (lat, lon, patch) => {
    const state = get();
    if (state.points.length < 2) return null;
    const candidate = closestInsert(state.points, state.closed, { lat, lon });
    if (!candidate) return null;
    const point = { ...createPoint(candidate.lat, candidate.lon), ...patch };
    const points = [...state.points];
    points.splice(candidate.insertIndex, 0, point);

    // Split an existing segment override when the new control point falls
    // inside it, so the edited width/banking/elevation survives insertion.
    const splitsEdge =
      candidate.insertIndex > 0 &&
      (state.closed || candidate.insertIndex < state.points.length);
    const prevIndex =
      candidate.insertIndex === 0
        ? state.points.length - 1
        : candidate.insertIndex - 1;
    const nextIndex = candidate.insertIndex % state.points.length;
    const prevId = state.points[prevIndex]?.id;
    const nextId = state.points[nextIndex]?.id;
    const segments =
      splitsEdge && prevId && nextId
        ? state.segments.flatMap((segment) => {
            if (segment.fromId !== prevId || segment.toId !== nextId) {
              return [segment];
            }
            return [
              { ...segment, toId: point.id },
              { ...segment, fromId: point.id },
            ];
          })
        : state.segments;

    set({
      ...withHistory(state, { points, segments, selectedPointId: point.id }),
      tool: "select",
    });
    return point.id;
  },

  movePoint: (id, lat, lon) => {
    set((state) => ({
      points: state.points.map((p) => (p.id === id ? { ...p, lat, lon } : p)),
    }));
  },

  moveCorner: (id, lat, lon) => {
    set((state) => ({
      corners: state.corners.map((c) => (c.id === id ? { ...c, lat, lon } : c)),
    }));
  },

  updatePoint: (id, patch) => {
    const state = get();
    const synced: Partial<TrackPoint> = { ...patch };
    if (
      synced.widthM != null &&
      synced.widthDeltaM == null &&
      state.defaultWidthM != null
    ) {
      synced.widthDeltaM = synced.widthM - state.defaultWidthM;
    }
    set(
      withHistory(state, {
        points: state.points.map((p) => (p.id === id ? { ...p, ...synced } : p)),
      }) as Partial<ProjectStore>,
    );
  },

  setDefaultWidthM: (value) => {
    const state = get();
    const v = Math.max(3, Math.min(30, value));
    let points = state.points;
    let segments = state.segments;
    if (state.defaultWidthM == null) {
      // Legacy establishment: implied old default = modal point width.
      const counts = new Map<number, number>();
      for (const pt of points) {
        counts.set(pt.widthM, (counts.get(pt.widthM) ?? 0) + 1);
      }
      let implied = 12;
      let best = -1;
      for (const [w, c] of counts) {
        if (c > best || (c === best && w < implied)) {
          best = c;
          implied = w;
        }
      }
      points = points.map((pt) => {
        const delta = pt.widthDeltaM ?? pt.widthM - implied;
        return { ...pt, widthDeltaM: delta, widthM: Math.max(1, v + delta) };
      });
      segments = segments.map((seg) =>
        seg.widthM != null
          ? {
              ...seg,
              widthDeltaM: seg.widthDeltaM ?? seg.widthM - implied,
              widthM: Math.max(1, v + (seg.widthDeltaM ?? seg.widthM - implied)),
            }
          : seg,
      );
    } else {
      points = points.map((pt) =>
        pt.widthDeltaM != null
          ? { ...pt, widthM: Math.max(1, v + pt.widthDeltaM) }
          : pt,
      );
      segments = segments.map((seg) =>
        seg.widthDeltaM != null
          ? { ...seg, widthM: Math.max(1, v + seg.widthDeltaM) }
          : seg,
      );
    }
    set(
      withHistory(state, {
        defaultWidthM: v,
        points,
        segments,
      }) as Partial<ProjectStore>,
    );
  },

  applySurfaceToTrack: (surface) => {
    const state = get();
    set(
      withHistory(state, {
        points: state.points.map((p) => ({ ...p, surface })),
        segments: state.segments.map((segment) => {
          const next = { ...segment };
          delete next.surface;
          return next;
        }),
      }) as Partial<ProjectStore>,
    );
  },

  patchPoint: (id, patch) => {
    set((state) => ({
      points: state.points.map((p) => (p.id === id ? { ...p, ...patch } : p)),
    }));
  },

  deletePoint: (id) => {
    const state = get();
    if (state.points.length <= 3 && state.closed) return;
    if (state.points.length <= 2 && !state.closed) return;
    set({
      ...withHistory(state, {
        points: state.points.filter((p) => p.id !== id),
        segments: state.segments.filter(
          (segment) => segment.fromId !== id && segment.toId !== id,
        ),
        selectedPointId: state.selectedPointId === id ? null : state.selectedPointId,
        selectedSegment:
          state.selectedSegment?.fromId === id ||
          state.selectedSegment?.toId === id
            ? null
            : state.selectedSegment,
      }),
      closed: state.closed && state.points.length - 1 >= 3 ? state.closed : false,
    });
  },

  selectPoint: (id) => set({ selectedPointId: id, selectedSegment: null }),

  pushHistory: () => {
    const state = get();
    set({
      history: [...state.history, snapshot(state)].slice(-HISTORY_LIMIT),
      future: [],
    });
  },

  undo: () => {
    const state = get();
    const prev = state.history[state.history.length - 1];
    if (!prev) return;
    set({
      defaultWidthM: prev.defaultWidthM,
      points: prev.points,
      closed: prev.closed,
      startS: prev.startS,
      finishS: prev.finishS,
      kerbs: prev.kerbs,
      straightSections: prev.straightSections,
      runoffs: prev.runoffs,
      structures: prev.structures,
      segments: prev.segments,
      barriers: prev.barriers,
      trackside: prev.trackside,
      corners: prev.corners,
      pitLane: clonePitLane(prev.pitLane),
      selectedKerbId: null,
      selectedStraightId: null,
      selectedRunoffId: null,
      selectedStructureId: null,
      selectedSegment: null,
      selectedBarrierId: null,
      selectedTracksideObjectId: null,
      selectedCornerId: null,
      history: state.history.slice(0, -1),
      future: [snapshot(state), ...state.future].slice(0, HISTORY_LIMIT),
      selectedPointId: null,
    });
  },

  redo: () => {
    const state = get();
    const next = state.future[0];
    if (!next) return;
    set({
      defaultWidthM: next.defaultWidthM,
      points: next.points,
      closed: next.closed,
      startS: next.startS,
      finishS: next.finishS,
      kerbs: next.kerbs,
      straightSections: next.straightSections,
      runoffs: next.runoffs,
      structures: next.structures,
      segments: next.segments,
      barriers: next.barriers,
      trackside: next.trackside,
      corners: next.corners,
      pitLane: clonePitLane(next.pitLane),
      selectedKerbId: null,
      selectedStraightId: null,
      selectedRunoffId: null,
      selectedStructureId: null,
      selectedSegment: null,
      selectedBarrierId: null,
      selectedTracksideObjectId: null,
      selectedCornerId: null,
      history: [...state.history, snapshot(state)].slice(-HISTORY_LIMIT),
      future: state.future.slice(1),
      selectedPointId: null,
    });
  },

  reset: () =>
    set({
      points: [],
      closed: false,
      startS: null,
      finishS: null,
      kerbs: [],
  straightSections: [],
      runoffs: [],
      structures: [],
      segments: [],
      barriers: [],
      trackside: [],
      corners: [],
      pitLane: clonePitLane(DEFAULT_PIT_LANE),
      lineSettings: { ...DEFAULT_LINE_SETTINGS },
  defaultWidthM: undefined,
      selectedKerbId: null,
      selectedStraightId: null,
      selectedRunoffId: null,
      selectedStructureId: null,
      selectedSegment: null,
      selectedBarrierId: null,
      selectedTracksideObjectId: null,
      selectedCornerId: null,
      selectedPointId: null,
      name: "Новая трасса",
      projectID: newProjectID(),
      revision: null,
      dirty: false,
      syncStatus: "local",
      lastSavedAt: null,
      history: [],
      future: [],
      tool: "draw",
      car: { ...DEFAULT_CAR },
      terrainSamples: [],
      terrainStatus: "idle",
      terrainError: null,
      terrainSignature: null,
      terrainNonce: 0,
    }),

  loadProject: (project, meta) =>
    set((state) => ({
      name: project.name,
      projectID: isUUID(project.id) ? project.id : newProjectID(),
      revision: meta?.revision ?? null,
      dirty: meta?.dirty ?? false,
      syncStatus:
        meta?.syncStatus ??
        (meta?.revision != null
          ? meta.dirty
            ? "dirty"
            : "synced"
          : "local"),
      lastSavedAt: meta?.lastSavedAt ?? null,
      points: project.points.map((point) => ({ ...point })),
      closed: project.closed,
      startS: project.closed ? (project.startS ?? null) : null,
      finishS: project.closed ? (project.finishS ?? null) : null,
      kerbs: (project.kerbs ?? []).map((kerb) => ({ ...kerb })),
      straightSections: (project.straightSections ?? []).map((section) => ({
        ...section,
      })),
      runoffs: (project.runoffs ?? []).map((runoff) => ({ ...runoff })),
      structures: (project.structures ?? []).map((structure) => ({
        ...structure,
      })),
      segments: (project.segments ?? []).map((segment) => ({ ...segment })),
      barriers: (project.barriers ?? []).map((barrier) => ({ ...barrier })),
      trackside: (project.trackside ?? []).map((object) => ({ ...object })),
      corners: (project.corners ?? []).map((corner) => ({ ...corner })),
      pitLane: clonePitLane(project.pitLane ?? DEFAULT_PIT_LANE),
      lineSettings: { ...DEFAULT_LINE_SETTINGS, ...project.lineSettings },
      defaultWidthM: project.defaultWidthM,
      car: { ...DEFAULT_CAR, ...project.car },
      selectedKerbId: null,
      selectedStraightId: null,
      selectedRunoffId: null,
      selectedStructureId: null,
      selectedSegment: null,
      selectedBarrierId: null,
      selectedTracksideObjectId: null,
      selectedCornerId: null,
      selectedPointId: null,
      history: [],
      future: [],
      tool: project.closed ? "select" : "draw",
      terrainSamples: [],
      terrainStatus: "idle",
      terrainError: null,
      terrainSignature: null,
      terrainNonce: state.terrainNonce + 1,
    })),
}));

export function selectTrackProject(state: ProjectStore): TrackProject {
  return {
    id: state.projectID,
    schemaVersion: 1,
    name: state.name,
    closed: state.closed,
    points: state.points,
    car: state.car,
    startS: state.startS,
    finishS: state.finishS,
    kerbs: state.kerbs,
    straightSections: state.straightSections,
    runoffs: state.runoffs,
    structures: state.structures,
    segments: state.segments,
    barriers: state.barriers,
    trackside: state.trackside,
    // The cloud validator rejects empty numbers, while the UI treats an empty
    // field as "number automatically". Normalize on every save path so a
    // cleared inline field cannot block synchronization.
    corners: state.corners.map((corner, index) => ({
      ...corner,
      number: corner.number.trim() || String(index + 1),
    })),
    pitLane: state.pitLane,
    defaultWidthM: state.defaultWidthM,
    lineSettings: state.lineSettings,
    units: "metric",
    view: getMapView(),
  };
}

export const selectSelectedPoint = (state: ProjectStore): TrackPoint | null =>
  state.points.find((p) => p.id === state.selectedPointId) ?? null;

export const POINT_TYPES: { value: PointType; label: string }[] = [
  { value: "smooth", label: "Плавная" },
  { value: "corner", label: "Поворот" },
  { value: "kink", label: "Излом" },
];

export const CAR_DEFAULTS = DEFAULT_CAR;
