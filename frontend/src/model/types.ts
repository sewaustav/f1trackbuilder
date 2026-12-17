export type Tool =
  | "draw"
  | "select"
  | "insert"
  | "close"
  | "start"
  | "finish"
  | "kerb"
  | "runoff"
  | "structure"
  | "straight"
  | "pit"
  | "pitLimit"
  | "barrier"
  | "trackside"
  | "corner";

export type PointType = "smooth" | "corner" | "kink";
export type ElevationMode = "terrain" | "manual" | "relative";

/** Barrier kinds. A barrier is an independent map line, not tied to the track. */
export type BarrierType = "tire" | "wall" | "tecpro";

/** Free-standing barrier line. At least two points; never on the track itself. */
export interface Barrier {
  id: string;
  type: BarrierType;
  points: LatLon[];
}

export const BARRIER_TYPES: { value: BarrierType; label: string }[] = [
  { value: "tire", label: "Шины" },
  { value: "wall", label: "Бетонная стена" },
  { value: "tecpro", label: "Tecpro" },
];

export const BARRIER_SPECS: Record<
  BarrierType,
  { label: string; color: string; description: string }
> = {
  tire: {
    label: "Шины",
    color: "#facc15",
    description: "Связка шин: мягкий барьер для тренировочных и временных трасс.",
  },
  wall: {
    label: "Бетонная стена",
    color: "#dc2626",
    description: "Капитальная бетонная стена с отбойником.",
  },
  tecpro: {
    label: "Tecpro",
    color: "#f97316",
    description: "Модульный барьер Tecpro: гасит энергию удара и собирается секциями.",
  },
};

/** A barrier line needs at least two placement points. */
export const MIN_BARRIER_POINTS = 2;

/** A trackside polygon needs at least three outline vertices. */
export const MIN_TRACKSIDE_POINTS = 3;

/** Upper guard for a trackside polygon; complex buildings can use many vertices. */
export const MAX_TRACKSIDE_POINTS = 128;

/** Trackside infrastructure kinds. All of them are drawn as polygons. */
export type TracksideKind =
  | "stand"
  | "generalAdmission"
  | "pitBuilding"
  | "teamBuilding"
  | "mediaCenter"
  | "serviceBuilding";

export interface TracksideKindDef {
  value: TracksideKind;
  label: string;
  color: string;
  /** Whether the inspector exposes a spectators capacity field. */
  capacity?: boolean;
}

export const TRACKSIDE_KINDS: TracksideKindDef[] = [
  { value: "stand", label: "Трибуна", color: "#38bdf8", capacity: true },
  {
    value: "generalAdmission",
    label: "Зона свободного размещения",
    color: "#facc15",
    capacity: true,
  },
  { value: "pitBuilding", label: "Здание боксов", color: "#a78bfa" },
  { value: "teamBuilding", label: "Здания команд", color: "#22c55e" },
  { value: "mediaCenter", label: "Медиацентр", color: "#fb923c" },
  { value: "serviceBuilding", label: "Служебные постройки", color: "#94a3b8" },
];

/** Stands and general-admission zones carry a spectators capacity. */
export function tracksideHasCapacity(kind: TracksideKind): boolean {
  return kind === "stand" || kind === "generalAdmission";
}

export function tracksideKindSpec(kind: TracksideKind): TracksideKindDef {
  return TRACKSIDE_KINDS.find((item) => item.value === kind) ?? TRACKSIDE_KINDS[0];
}

/**
 * Infrastructure placed anywhere on the map as a closed polygon. Every kind —
 * stands, general-admission zones and buildings — has area, so all of them use
 * at least three outline vertices. Capacity only applies to spectator objects.
 */
export interface TracksideObject {
  id: string;
  kind: TracksideKind;
  /** Closed outline, at least three vertices. */
  points: LatLon[];
  /** Spectators capacity; meaningful for stands and general admission. */
  capacity?: number;
}

export type TracksideObjectDraft = Omit<TracksideObject, "id">;

export type TracksideObjectPatch = Partial<Omit<TracksideObject, "id">>;

/**
 * Manual corner marker. The number is a string so real-world labels like
 * "3a" or "10" can be kept exactly; the name is optional.
 */
export interface CornerMarker {
  id: string;
  lat: number;
  lon: number;
  number: string;
  name?: string;
}

export type CornerMarkerDraft = Omit<CornerMarker, "id">;
export type CornerMarkerPatch = Partial<Omit<CornerMarker, "id">>;

/**
 * Kerb catalogue. FIA-style naming is intentionally broad: from flat painted
 * strips to negative, high and sawtooth kerbs used on modern circuits.
 */
export type KerbType =
  | "painted"
  | "standard"
  | "flat"
  | "raised"
  | "sausage"
  | "high"
  | "negative"
  | "sawtooth";

export type KerbSide = "left" | "right" | "both";

/**
 * Explicit straight section where active-aero straight mode may run
 * (distances along the centerline, meters; endS < startS wraps through
 * the finish on closed circuits). Sections are validated in the editor
 * against the line curvature: a section covering a corner is rejected.
 */
export interface StraightSection {
  id: string;
  startS: number;
  endS: number;
}

/**
 * Track surface kinds. A track can mix surfaces per control point or per
 * segment; the balanced `asphalt` (grip factor 1.0) is the default and
 * reproduces the pre-surface behaviour exactly.
 */
export type SurfaceType = "asphalt" | "asphalt_grippy" | "asphalt_worn";

export interface SurfaceSpec {
  label: string;
  /** Multiplies the tyre friction coefficient (mu) on this surface. */
  gripFactor: number;
  description: string;
}

export const SURFACE_TYPES: { value: SurfaceType; label: string }[] = [
  { value: "asphalt", label: "Асфальт сбалансированный" },
  { value: "asphalt_grippy", label: "Асфальт цепкий" },
  { value: "asphalt_worn", label: "Асфальт стёртый" },
];

export const SURFACE_SPECS: Record<SurfaceType, SurfaceSpec> = {
  asphalt: {
    label: "Асфальт сбалансированный",
    gripFactor: 1.0,
    description: "Обычное покрытие с расчётным сцеплением.",
  },
  asphalt_grippy: {
    label: "Асфальт цепкий",
    gripFactor: 1.08,
    description: "Свежий абразивный асфальт: сцепление выше базового.",
  },
  asphalt_worn: {
    label: "Асфальт стёртый",
    gripFactor: 0.92,
    description: "Изношенное покрытие с меньшим сцеплением.",
  },
};

export function surfaceGripFactor(surface?: SurfaceType): number {
  return surface ? SURFACE_SPECS[surface].gripFactor : 1.0;
}

export interface KerbSection {
  id: string;
  type: KerbType;
  side: KerbSide;
  /** start distance along the centerline, meters */
  startS: number;
  /** end distance along the centerline, meters */
  endS: number;
}

export type KerbPattern = "painted" | "raised" | "warning" | "none";

export interface KerbSpec {
  label: string;
  widthM: number;
  /**
   * Extra width the racing line may use on that side. Negative values push the
   * line away from the kerb (e.g. sausage / high kerbs).
   */
  allowanceM: number;
  color: string;
  stripe: KerbPattern;
  description: string;
}

export const KERB_TYPES: { value: KerbType; label: string }[] = [
  { value: "painted", label: "Нарисованный" },
  { value: "standard", label: "Стандартный" },
  { value: "flat", label: "Плоский бетонный" },
  { value: "raised", label: "Приподнятый" },
  { value: "sausage", label: "Сосиска" },
  { value: "high", label: "Высокий" },
  { value: "negative", label: "Отрицательный" },
  { value: "sawtooth", label: "Зубчатый" },
];

export const KERB_SPECS: Record<KerbType, KerbSpec> = {
  painted: {
    label: "Нарисованный",
    widthM: 1.0,
    allowanceM: 0.45,
    color: "#dc2626",
    stripe: "painted",
    description: "Плоская красная/белая разметка, линию можно использовать полностью.",
  },
  standard: {
    label: "Стандартный",
    widthM: 1.4,
    allowanceM: 0.85,
    color: "#f8fafc",
    stripe: "raised",
    description: "Классический приподнятый красно-белый поребрик.",
  },
  flat: {
    label: "Плоский бетонный",
    widthM: 1.2,
    allowanceM: 0.6,
    color: "#94a3b8",
    stripe: "none",
    description: "Плоская бетонная полоса без выраженного профиля.",
  },
  raised: {
    label: "Приподнятый",
    widthM: 1.5,
    allowanceM: 0.7,
    color: "#fb923c",
    stripe: "raised",
    description: "Широкий приподнятый поребрик с мягким профилем.",
  },
  sausage: {
    label: "Сосиска",
    widthM: 1.1,
    allowanceM: -1.1,
    color: "#facc15",
    stripe: "warning",
    description: "Жёлтая «сосиска»: отталкивает траекторию от кромки.",
  },
  high: {
    label: "Высокий",
    widthM: 1.2,
    allowanceM: -0.45,
    color: "#e879f9",
    stripe: "warning",
    description: "Высокий поребрик, неудобный для атаки кромки.",
  },
  negative: {
    label: "Отрицательный",
    widthM: 1.0,
    allowanceM: 0.1,
    color: "#38bdf8",
    stripe: "none",
    description: "Утопленный поребрик, почти не расширяет линию.",
  },
  sawtooth: {
    label: "Зубчатый",
    widthM: 1.6,
    allowanceM: -0.8,
    color: "#34d399",
    stripe: "warning",
    description: "Зубчатый профиль для жёсткого ограничения траектории.",
  },
};

export const KERB_SIDES: { value: KerbSide; label: string }[] = [
  { value: "left", label: "Слева" },
  { value: "right", label: "Справа" },
  { value: "both", label: "С двух сторон" },
];

export type RunOffType = "asphalt" | "grass" | "sand" | "gravel" | "dirt";

/** One side of a run-off section: surface type plus its width in metres. */
export interface RunOffSide {
  type: RunOffType;
  widthM: number;
}

export interface RunOffSection {
  id: string;
  startS: number;
  endS: number;
  /** Left run-off, when present. */
  left?: RunOffSide;
  /** Right run-off, when present. */
  right?: RunOffSide;
}

export interface RunOffSpec {
  label: string;
  widthM: number;
  color: string;
  /** Usable width added to the racing line envelope on that side. */
  allowanceM: number;
  /** Relative grip for future off-track / escape analysis. */
  grip: number;
  description: string;
}

export const RUNOFF_TYPES: { value: RunOffType; label: string }[] = [
  { value: "asphalt", label: "Асфальт" },
  { value: "grass", label: "Трава" },
  { value: "sand", label: "Песок" },
  { value: "gravel", label: "Гравий" },
  { value: "dirt", label: "Грунт" },
];

export const RUNOFF_SPECS: Record<RunOffType, RunOffSpec> = {
  asphalt: {
    label: "Асфальт",
    widthM: 8,
    color: "#4b5563",
    allowanceM: 1.5,
    grip: 1,
    description: "Асфальтовая зона вылета, немного расширяет идеальную траекторию.",
  },
  grass: {
    label: "Трава",
    widthM: 8,
    color: "#3f6212",
    allowanceM: 0,
    grip: 0.4,
    description: "Травяная зона с низким сцеплением.",
  },
  sand: {
    label: "Песок",
    widthM: 10,
    color: "#d9c48f",
    allowanceM: 0,
    grip: 0.35,
    description: "Песчаная ловушка: сильно замедляет вылетевшую машину.",
  },
  gravel: {
    label: "Гравий",
    widthM: 10,
    color: "#c2a878",
    allowanceM: 0,
    grip: 0.55,
    description: "Гравийная ловушка: траектория не использует её штатно.",
  },
  dirt: {
    label: "Грунт",
    widthM: 8,
    color: "#8b5e3c",
    allowanceM: 0,
    grip: 0.5,
    description: "Грунтовая зона вылета с невысоким сцеплением.",
  },
};

export type TrackStructureKind = "bridge" | "tunnel";

export interface TrackStructure {
  id: string;
  kind: TrackStructureKind;
  /** start distance along the centerline, meters */
  startS: number;
  /** end distance along the centerline, meters */
  endS: number;
  /** vertical clearance above terrain for bridges or depth below for tunnels */
  clearanceM: number;
}

export const STRUCTURE_KINDS: { value: TrackStructureKind; label: string }[] = [
  { value: "bridge", label: "Мост" },
  { value: "tunnel", label: "Тоннель" },
];

/** Sensible default vertical clearance per structure kind, meters. */
export const DEFAULT_STRUCTURE_CLEARANCE: Record<TrackStructureKind, number> = {
  bridge: 12,
  tunnel: 7,
};

export interface PitLanePoint {
  id: string;
  lat: number;
  lon: number;
}

export interface PitLane {
  /** Freehand pit lane polyline. */
  points: PitLanePoint[];
  /** Speed limit inside the pit lane, km/h. */
  speedLimitKph: number;
  /** Distance from the first pit point where the limiter starts, meters. */
  limiterStartM: number | null;
}

export const DEFAULT_PIT_LANE: PitLane = {
  points: [],
  speedLimitKph: 60,
  limiterStartM: null,
};

export type RacingLineMode = "curvature" | "shortest" | "late-apex";

export interface RacingLineSettings {
  mode: RacingLineMode;
  iterations: number;
  /** Deterministic seed; the recalculate button advances it. */
  seed: number;
}

export const RACING_LINE_MODES: { value: RacingLineMode; label: string; hint: string }[] = [
  {
    value: "curvature",
    label: "Минимум кривизны",
    hint: "Классическая траектория с плавным входом и выходом.",
  },
  {
    value: "shortest",
    label: "Короткий путь",
    hint: "Сильнее срезает внутрь, минимизируя длину линии.",
  },
  {
    value: "late-apex",
    label: "Поздняя вершина",
    hint: "Смещает apex ближе к выходу из поворота.",
  },
];

export const DEFAULT_LINE_SETTINGS: RacingLineSettings = {
  mode: "curvature",
  iterations: 64,
  seed: 0,
};

export interface TrackPoint {
  id: string;
  lat: number;
  lon: number;
  type: PointType;
  eleMode: ElevationMode;
  eleManual: number | null;
  bankingDeg: number;
  widthM: number;
  /** deviation from the project default width (set when the user edits width after a default exists, or when a default is first established) */
  widthDeltaM?: number;
  surface?: SurfaceType;
  locked: boolean;
}

/**
 * Per-segment overrides. A segment is identified by its two adjacent control
 * points; leaving a field undefined keeps the value interpolated from points.
 */
export interface TrackSegment {
  fromId: string;
  toId: string;
  widthM?: number;
  widthDeltaM?: number;
  surface?: SurfaceType;
  eleOverride?: number | null;
  bankingOverrideDeg?: number | null;
}

/** Currently selected track segment in the editor. */
export interface SegmentSelection {
  fromId: string;
  toId: string;
}

/**
 * Active-aero "straight mode": on straights (inside explicit
 * straight sections) drag is reduced; downforce is never
 * changed. Absent = mode off, base aero everywhere.
 */
export interface StraightModeParams {
  /** drag Cd·A in straight mode, m² (downforce is never changed) */
  drag: number;
  /** line radius above which a station may be in straight mode, m (default 250) */
  radiusM?: number;
  /** straight mode is disabled this far before a corner, m (default 150) */
  lookaheadM?: number;
  /** aero blend distance around mode switches, m (default 30) */
  transitionM?: number;
}

/** One point of a speed-dependent engine power curve. */
export interface PowerCurvePoint {
  /** vehicle speed, km/h */
  speedKph: number;
  /** engine power at that speed, kW */
  powerKw: number;
}

export interface CarParams {
  /** low-speed tyre grip coefficient */
  mu: number;
  /** traction-limited longitudinal acceleration, m/s² */
  accel: number;
  /** mechanical (low-speed) braking deceleration, m/s² */
  brake: number;
  /** hard top-speed limit, km/h */
  vmaxKph: number;
  /** car mass including driver, kg */
  massKg: number;
  /** combustion engine power, kW */
  powerKw: number;
  /**
   * Optional speed-dependent power curve (piecewise linear in speed,
   * clamped at the end points). Empty/undefined keeps the constant
   * `powerKw` behaviour.
   */
  powerCurve?: PowerCurvePoint[];
  /**
   * Optional active-aero straight mode (see StraightModeParams).
   * Absent = off: base downforce/drag at every station.
   */
  straightMode?: StraightModeParams;
  /** aerodynamic downforce coefficient Cl·A, m² */
  downforce: number;
  /** aerodynamic drag coefficient Cd·A, m² */
  drag: number;
}

export interface TrackProject {
  id: string;
  /** Payload version for migrations. Bump together with a migration. */
  schemaVersion: 1;
  name: string;
  closed: boolean;
  /** default track width in meters; points/segments with widthDeltaM follow it */
  defaultWidthM?: number;
  points: TrackPoint[];
  car: CarParams;
  /** start line position in meters from points[0], closed circuits only */
  startS?: number | null;
  /** finish line position in meters from points[0], closed circuits only */
  finishS?: number | null;
  /** kerb sections along the centerline */
  kerbs?: KerbSection[];
  /** straight sections where straight mode (SM) may be active */
  straightSections?: StraightSection[];
  /** optional per-segment overrides (width, surface, elevation, banking) */
  segments?: TrackSegment[];
  /** run-off zones outside the track edge */
  runoffs?: RunOffSection[];
  /** bridges / tunnels that allow the track to cross itself */
  structures?: TrackStructure[];
  /** freehand pit lane and speed limiter */
  pitLane?: PitLane;
  /** racing line solver settings */
  lineSettings?: RacingLineSettings;
  units: "metric";
  view?: { center: [number, number]; zoom: number };
  /** Barrier placements anywhere on the map, independent of the track. */
  barriers?: Barrier[];
  /** Trackside infrastructure placed anywhere on the map. */
  trackside?: TracksideObject[];
  /** Manual corner markers with explicit numbering/names. */
  corners?: CornerMarker[];
}

export interface LatLon {
  lat: number;
  lon: number;
}

export type TerrainStatus = "idle" | "loading" | "ready" | "error";

/** Terrain elevation sampled along the centerline (distance `s` from start). */
export interface TerrainSample {
  s: number;
  lat: number;
  lon: number;
  ele: number;
}

/**
 * Effective "F1 2026" preset (supersedes the earlier 5.5/1.3/45
 * calibration); see docs/LINE_SOLVER_DIAGNOSTICS.md §8. Values are
 * effective model coefficients, not a regulatory specification, and
 * predicted lap times are approximate. Also the default car for new
 * projects; existing projects keep their stored parameters unless
 * the preset is applied manually.
 */
export const F1_2026_PRESET: CarParams = {
  mu: 1.6,
  accel: 12,
  brake: 42,
  vmaxKph: 350,
  massKg: 766,
  powerKw: 750,
  downforce: 3.5,
  drag: 1.05,
};

export const DEFAULT_CAR: CarParams = { ...F1_2026_PRESET };

export function createPoint(lat: number, lon: number): TrackPoint {
  return {
    id: crypto.randomUUID(),
    lat,
    lon,
    type: "smooth",
    eleMode: "terrain",
    eleManual: null,
    bankingDeg: 0,
    widthM: 12,
    locked: false,
  };
}
