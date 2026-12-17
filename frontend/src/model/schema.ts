import { z } from "zod";

import {
  BARRIER_TYPES,
  DEFAULT_CAR,
  DEFAULT_LINE_SETTINGS,
  DEFAULT_PIT_LANE,
  DEFAULT_STRUCTURE_CLEARANCE,
  KERB_TYPES,
  MIN_BARRIER_POINTS,
  MIN_TRACKSIDE_POINTS,
  RACING_LINE_MODES,
  RUNOFF_SPECS,
  RUNOFF_TYPES,
  STRUCTURE_KINDS,
  TRACKSIDE_KINDS,
  tracksideHasCapacity,
  type Barrier,
  type PitLane,
  type RunOffSection,
  type RunOffSide,
  type TrackPoint,
  type TrackProject,
  type TrackStructure,
  type TracksideObject,
} from "./types";
import { newUUID } from "../utils/ids";

type NonEmptyReadonlyArray<T extends string> = readonly [T, ...T[]];

/**
 * Project files are untrusted input: they can come from localStorage, the API
 * or a GeoJSON file edited by hand. The schemas below describe the persisted
 * payload and coerce safe defaults, while relational checks (point id
 * deduplication, segment adjacency, closed-track rules) stay in `import.ts`.
 */
function enumValues<T extends string>(values: readonly T[]): NonEmptyReadonlyArray<T> {
  return values as NonEmptyReadonlyArray<T>;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function finiteNumber(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function optionalNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function idOrNew(value: string | undefined): string {
  const id = typeof value === "string" ? value.trim() : "";
  return id || newUUID();
}

/** Parse every item independently; invalid entries are dropped, not fatal. */
export function parseValidArray<T>(raw: unknown, schema: z.ZodType<T>): T[] {
  if (!Array.isArray(raw)) return [];
  const parsed: T[] = [];
  for (const item of raw) {
    const result = schema.safeParse(item);
    if (result.success) parsed.push(result.data);
  }
  return parsed;
}

export function parseOptional<T>(
  schema: z.ZodType<T>,
  value: unknown,
): T | undefined {
  if (value === undefined) return undefined;
  const result = schema.safeParse(value);
  return result.success ? result.data : undefined;
}

const latSchema = z.number().finite().min(-90).max(90);
const lonSchema = z.number().finite().min(-180).max(180);

const pointTypeSchema = z.enum(["smooth", "corner", "kink"]).catch("smooth");
const elevationModeSchema = z
  .enum(["terrain", "manual", "relative"])
  .catch("terrain");
const sideSchema = z.enum(["left", "right", "both"]).catch("right");
const runoffTypeSchema = z
  .enum(enumValues(RUNOFF_TYPES.map((type) => type.value)))
  .catch("asphalt");

export const latLonSchema = z.object({
  lat: latSchema,
  lon: lonSchema,
});

export const pointSchema = z.object({
  id: z.string().optional().catch(undefined).transform(idOrNew),
  lat: latSchema,
  lon: lonSchema,
  type: pointTypeSchema,
  eleMode: elevationModeSchema,
  eleManual: z
    .number()
    .finite()
    .nullish()
    .transform((value) => value ?? null)
    .catch(null),
  bankingDeg: z
    .number()
    .finite()
    .catch(0)
    .transform((value) => clamp(value, -45, 60)),
  widthM: z
    .number()
    .finite()
    .catch(12)
    .transform((value) => clamp(Math.max(0, value), 1, 60)),
  widthDeltaM: z.number().finite().optional().catch(undefined),
  surface: z
    .enum(["asphalt", "asphalt_grippy", "asphalt_worn"])
    .optional()
    .catch(undefined),
  locked: z.boolean().catch(false),
});

export const carSchema = z
  .object({
    mu: z
      .number()
      .finite()
      .catch(DEFAULT_CAR.mu)
      .transform((value) => Math.max(0.2, value)),
    accel: z
      .number()
      .finite()
      .catch(DEFAULT_CAR.accel)
      .transform((value) => Math.max(1, value)),
    brake: z
      .number()
      .finite()
      .catch(DEFAULT_CAR.brake)
      .transform((value) => Math.max(1, value)),
    vmaxKph: z
      .number()
      .finite()
      .catch(DEFAULT_CAR.vmaxKph)
      .transform((value) => Math.max(20, value)),
    massKg: z
      .number()
      .finite()
      .catch(DEFAULT_CAR.massKg)
      .transform((value) => Math.max(200, value)),
    powerKw: z
      .number()
      .finite()
      .catch(DEFAULT_CAR.powerKw)
      .transform((value) => Math.max(0, value)),
    powerCurve: z
      .array(
        z.object({
          speedKph: z
            .number()
            .finite()
            .catch(0)
            .transform((value) => clamp(value, 0, 500)),
          powerKw: z
            .number()
            .finite()
            .catch(DEFAULT_CAR.powerKw)
            .transform((value) => clamp(value, 0, 2000)),
        }),
      )
      .optional()
      .catch(undefined),
    straightMode: z
      .object({
        drag: z
          .number()
          .finite()
          .catch(0.9)
          .transform((value) => clamp(value, 0, 8)),
        radiusM: z
          .number()
          .finite()
          .nullish()
          .transform((value) =>
            value === null || value === undefined
              ? undefined
              : clamp(value, 50, 2000),
          )
          .catch(undefined)
          .optional(),
        lookaheadM: z
          .number()
          .finite()
          .nullish()
          .transform((value) =>
            value === null || value === undefined
              ? undefined
              : clamp(value, 0, 1000),
          )
          .catch(undefined)
          .optional(),
        transitionM: z
          .number()
          .finite()
          .nullish()
          .transform((value) =>
            value === null || value === undefined
              ? undefined
              : clamp(value, 0, 300),
          )
          .catch(undefined)
          .optional(),
      })
      .optional()
      .catch(undefined),
    downforce: z
      .number()
      .finite()
      .catch(DEFAULT_CAR.downforce)
      .transform((value) => Math.max(0, value)),
    drag: z
      .number()
      .finite()
      .catch(DEFAULT_CAR.drag)
      .transform((value) => Math.max(0, value)),
  })
  .catch(DEFAULT_CAR);

export const lineSettingsSchema = z
  .object({
    mode: z
      .enum(enumValues(RACING_LINE_MODES.map((mode) => mode.value)))
      .catch(DEFAULT_LINE_SETTINGS.mode),
    iterations: z
      .number()
      .finite()
      .catch(DEFAULT_LINE_SETTINGS.iterations)
      .transform((value) => clamp(Math.round(value), 1, 400)),
    seed: z
      .number()
      .finite()
      .catch(DEFAULT_LINE_SETTINGS.seed)
      .transform((value) => Math.max(0, Math.round(value))),
  })
  .catch(DEFAULT_LINE_SETTINGS);

export const kerbSchema = z.object({
  id: z.string().optional().catch(undefined).transform(idOrNew),
  type: z
    .enum(enumValues(KERB_TYPES.map((kerb) => kerb.value)))
    .catch("painted"),
  side: sideSchema,
  startS: z
    .number()
    .finite()
    .catch(0)
    .transform((value) => Math.max(0, value)),
  endS: z
    .number()
    .finite()
    .catch(0)
    .transform((value) => Math.max(0, value)),
});

export const straightSectionSchema = z.object({
  id: z.string().optional().catch(undefined).transform(idOrNew),
  startS: z
    .number()
    .finite()
    .catch(0)
    .transform((value) => Math.max(0, value)),
  endS: z
    .number()
    .finite()
    .catch(0)
    .transform((value) => Math.max(0, value)),
});

export const runoffSideSchema = z
  .object({
    type: runoffTypeSchema,
    widthM: z.number().finite().optional().catch(undefined),
  })
  .transform(
    ({ type, widthM }): RunOffSide => ({
      type,
      widthM: Math.max(0.5, widthM ?? RUNOFF_SPECS[type].widthM),
    }),
  );

export const runoffSectionSchema = z
  .object({
    id: z.string().optional().catch(undefined).transform(idOrNew),
    startS: z
      .number()
      .finite()
      .catch(0)
      .transform((value) => Math.max(0, value)),
    endS: z
      .number()
      .finite()
      .catch(0)
      .transform((value) => Math.max(0, value)),
    left: z.unknown().optional(),
    right: z.unknown().optional(),
    type: z.unknown().optional(),
    side: z.unknown().optional(),
    widthM: z.unknown().optional(),
  })
  .transform((item): RunOffSection | null => {
    // New per-side shape.
    if (item.left !== undefined || item.right !== undefined) {
      const left = parseOptional(runoffSideSchema, item.left);
      const right = parseOptional(runoffSideSchema, item.right);
      if (!left && !right) return null;
      return {
        id: item.id,
        startS: item.startS,
        endS: item.endS,
        ...(left ? { left } : {}),
        ...(right ? { right } : {}),
      };
    }

    // Legacy single-side shape: { type, side, widthM }.
    const type = runoffTypeSchema.parse(item.type);
    const side = sideSchema.parse(item.side);
    const edge: RunOffSide = {
      type,
      widthM: Math.max(0.5, finiteNumber(item.widthM, RUNOFF_SPECS[type].widthM)),
    };
    return {
      id: item.id,
      startS: item.startS,
      endS: item.endS,
      ...(side === "left" || side === "both" ? { left: { ...edge } } : {}),
      ...(side === "right" || side === "both" ? { right: { ...edge } } : {}),
    };
  });

export const structureSchema = z
  .object({
    id: z.string().optional().catch(undefined).transform(idOrNew),
    kind: z
      .enum(enumValues(STRUCTURE_KINDS.map((kind) => kind.value)))
      .catch("bridge"),
    startS: z
      .number()
      .finite()
      .catch(0)
      .transform((value) => Math.max(0, value)),
    endS: z
      .number()
      .finite()
      .catch(0)
      .transform((value) => Math.max(0, value)),
    clearanceM: z.number().finite().optional().catch(undefined),
  })
  .transform(
    (item): TrackStructure => ({
      id: item.id,
      kind: item.kind,
      startS: item.startS,
      endS: item.endS,
      clearanceM: Math.max(
        1,
        item.clearanceM ?? DEFAULT_STRUCTURE_CLEARANCE[item.kind],
      ),
    }),
  );

export const barrierSchema = z
  .object({
    id: z.string().optional().catch(undefined).transform(idOrNew),
    type: z
      .enum(enumValues(BARRIER_TYPES.map((type) => type.value)))
      .catch("wall"),
    points: z.array(z.unknown()).catch([]),
  })
  .transform((item): Barrier | null => {
    const points = parseValidArray(item.points, latLonSchema);
    if (points.length < MIN_BARRIER_POINTS) return null;
    return { id: item.id, type: item.type, points };
  });

export const tracksideSchema = z
  .object({
    id: z.string().optional().catch(undefined).transform(idOrNew),
    kind: z
      .enum(enumValues(TRACKSIDE_KINDS.map((kind) => kind.value)))
      .catch("stand"),
    points: z.array(z.unknown()).catch([]),
    capacity: z
      .number()
      .finite()
      .nullish()
      .transform((value) => value ?? null)
      .catch(null),
  })
  .transform((item): TracksideObject | null => {
    const points = parseValidArray(item.points, latLonSchema);
    if (points.length < MIN_TRACKSIDE_POINTS) return null;
    const object: TracksideObject = { id: item.id, kind: item.kind, points };
    if (tracksideHasCapacity(item.kind) && item.capacity !== null) {
      object.capacity = Math.max(0, Math.round(item.capacity));
    }
    return object;
  });

export const cornerSchema = z.object({
  id: z.string().optional().catch(undefined).transform(idOrNew),
  lat: latSchema,
  lon: lonSchema,
  number: z.string().optional().catch(undefined),
  name: z.string().optional().catch(undefined),
});

const cornerOutputSchema = z.object({
  id: z.string(),
  lat: latSchema,
  lon: lonSchema,
  number: z.string(),
  name: z.string().optional(),
});

export const pitLanePointSchema = z.object({
  id: z.string().optional().catch(undefined).transform(idOrNew),
  lat: latSchema,
  lon: lonSchema,
});

export const pitLaneSchema = z.unknown().transform((raw): PitLane => {
  if (!isRecord(raw)) return { ...DEFAULT_PIT_LANE, points: [] };
  const points = parseValidArray(raw.points, pitLanePointSchema);
  const limiter = optionalNumber(raw.limiterStartM);
  return {
    points,
    speedLimitKph: clamp(
      finiteNumber(raw.speedLimitKph, DEFAULT_PIT_LANE.speedLimitKph),
      10,
      200,
    ),
    limiterStartM: limiter === null ? null : Math.max(0, limiter),
  };
});

export const viewSchema = z.unknown().transform((raw): TrackProject["view"] => {
  if (!isRecord(raw) || !Array.isArray(raw.center) || raw.center.length < 2) {
    return undefined;
  }
  const lon = raw.center[0];
  const lat = raw.center[1];
  const zoom = raw.zoom;
  if (
    typeof lon !== "number" ||
    typeof lat !== "number" ||
    typeof zoom !== "number" ||
    !Number.isFinite(lon) ||
    !Number.isFinite(lat) ||
    !Number.isFinite(zoom)
  ) {
    return undefined;
  }
  return { center: [lon, lat], zoom };
});

/** Raw segment override; adjacency is checked after point ids are known. */
export const segmentInputSchema = z.object({
  fromId: z.string(),
  toId: z.string(),
  widthM: z.number().finite().optional().catch(undefined),
  surface: z
    .enum(["asphalt", "asphalt_grippy", "asphalt_worn"])
    .optional()
    .catch(undefined),
  eleOverride: z.number().finite().optional().catch(undefined),
  bankingOverrideDeg: z.number().finite().optional().catch(undefined),
});

export const segmentSchema = z.object({
  fromId: z.string(),
  toId: z.string(),
  widthM: z.number().optional(),
  widthDeltaM: z.number().optional(),
  surface: z.enum(["asphalt", "asphalt_grippy", "asphalt_worn"]).optional(),
  eleOverride: z.number().nullable().optional(),
  bankingOverrideDeg: z.number().nullable().optional(),
});

/**
 * Canonical shape of a normalized project. Used as a final assertion so a bug
 * in normalization cannot leak malformed data into the editor or the API.
 */
export const trackProjectSchema = z.object({
  id: z.string(),
  schemaVersion: z.literal(1),
  name: z.string(),
  closed: z.boolean(),
  defaultWidthM: z.number().finite().positive().optional().catch(undefined),
  points: z.array(pointSchema).min(2),
  car: carSchema,
  startS: z.number().nullable(),
  finishS: z.number().nullable(),
  kerbs: z.array(kerbSchema),
  straightSections: z.array(straightSectionSchema).optional().catch([]),
  runoffs: z
    .array(runoffSectionSchema)
    .transform((items) =>
      items.filter((item): item is RunOffSection => item !== null),
    ),
  structures: z.array(structureSchema),
  segments: z.array(segmentSchema),
  barriers: z
    .array(barrierSchema)
    .transform((items) => items.filter((item): item is Barrier => item !== null)),
  trackside: z
    .array(tracksideSchema)
    .transform((items) =>
      items.filter((item): item is TracksideObject => item !== null),
    ),
  corners: z.array(cornerOutputSchema),
  pitLane: pitLaneSchema,
  lineSettings: lineSettingsSchema,
  units: z.literal("metric"),
  view: viewSchema,
});

export type NormalizedProject = z.infer<typeof trackProjectSchema>;

export function parseTrackPoint(raw: unknown): TrackPoint | null {
  const result = pointSchema.safeParse(raw);
  return result.success ? result.data : null;
}

export interface CornerMarkerInput {
  id: string;
  lat: number;
  lon: number;
  number?: string;
  name?: string;
}

export function parseCornerMarker(raw: unknown): CornerMarkerInput | null {
  const result = cornerSchema.safeParse(raw);
  return result.success ? result.data : null;
}

export interface SegmentInput {
  fromId: string;
  toId: string;
  widthM?: number;
  surface?: "asphalt" | "asphalt_grippy" | "asphalt_worn";
  eleOverride?: number;
  bankingOverrideDeg?: number;
}

export function parseSegmentInput(raw: unknown): SegmentInput | null {
  const result = segmentInputSchema.safeParse(raw);
  if (!result.success) return null;
  const item = result.data;
  return {
    fromId: item.fromId,
    toId: item.toId,
    ...(item.widthM !== undefined ? { widthM: item.widthM } : {}),
    ...(item.surface !== undefined ? { surface: item.surface } : {}),
    ...(item.eleOverride !== undefined ? { eleOverride: item.eleOverride } : {}),
    ...(item.bankingOverrideDeg !== undefined
      ? { bankingOverrideDeg: item.bankingOverrideDeg }
      : {}),
  };
}
