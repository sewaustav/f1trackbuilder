import { haversineM } from "../geometry/geo";
import {
  DEFAULT_CAR,
  DEFAULT_LINE_SETTINGS,
  type CarParams,
  type KerbSection,
  type RacingLineMode,
  type RacingLineSettings,
  type RunOffSection,
  type StraightSection,
  type TerrainSample,
  type TrackPoint,
  type TrackSegment,
  type TrackStructure,
} from "../model/types";
import {
  buildProfile,
  type ProfileStation,
  type TrackProfile,
} from "./profile";
import { buildKerbLimits, combineSideLimits } from "./kerbs";
import { inStraightSection } from "./straightSections";
import { buildRunoffLimits } from "./runoffs";
import { computeRacingLine, type RacingPoint } from "./racing";
import {
  classifyApexMode,
  computeApexSpeeds,
  type ApexCornerInfo,
} from "./apexModel";

export type { ApexCornerInfo, ApexMode } from "./apexModel";
import {
  validateProfile,
  validateTrack,
  type TrackCrossing,
  type TrackWarning,
} from "./validation";

const G = 9.81;
const DEG = Math.PI / 180;
const AIR_DENSITY = 1.225;
const ROLLING_DECEL = 0.25;
const MAX_LATERAL_G = 6;
const TRACTION_DOWNFORCE_GAIN = 0.25;
const BRAKE_DOWNFORCE_GAIN = 0.5;
/** Crank power lost in the drivetrain before it reaches the tyres. */
export const DRIVETRAIN_EFFICIENCY = 0.9;
/**
 * Peak braking is limited by the tyres and the driver, not by how much
 * downforce the aero package can theoretically generate. Keeping the total
 * below ~4.9g stops the high-speed braking zones from becoming unrealistically
 * short.
 */
export const MAX_BRAKE_DECEL = 48;
/**
 * Tyre load sensitivity: lateral grip grows sub-linearly with vertical load.
 * A value of 0.08 means doubling the load adds ~5.4% more grip instead of 100%.
 */
const TYRE_LOAD_SENSITIVITY = 0.08;
/**
 * Empirical multiplier on the uphill gravity resistance (grade > 0 only;
 * downhill keeps the plain g·sin term). The sampled terrain gradient is
 * smoothed over tens of metres and understates the local climb, and
 * uphill drivetrain/load losses are not modelled separately, so the
 * plain term under-decelerates the car on climbs (e.g. Raidillon gained
 * speed at full throttle instead of losing it). Calibrated on the
 * Eau Rouge/Raidillon climb: ×3 lowers the exit-of-climb speed by
 * ~11–16 km/h at full throttle versus ×1.
 */
export const UPHILL_GRADE_FACTOR = 3;

export interface Corner {
  startS: number;
  endS: number;
  apexS: number;
  minRadiusM: number;
  minSpeedKph: number;
  direction: "left" | "right";
}

export interface TrackAnalysis {
  profile: TrackProfile;
  line: RacingPoint[];
  /** curvature of the racing line, 1/m */
  lineCurvature: number[];
  /** sum of squared line curvature along the lap */
  lineCost: number;
  lineMode: RacingLineMode;
  lineSeed: number;
  lineIterations: number;
  /** speed per profile station, km/h */
  speedKph: number[];
  /** longitudinal acceleration per station, m/s²; positive = accelerating */
  longAccelMS2: number[];
  /** throttle pedal position per station, 0..1 (derived from the speed profile) */
  throttle: number[];
  /** brake pedal position per station, 0..1 (derived from the speed profile) */
  brake: number[];
  /**
   * Signed longitudinal force decomposition per station, m/s²:
   * engine thrust (>= 0), aerodynamic drag (<= 0), rolling resistance
   * (<= 0) and gravity along the grade (negative uphill). Together with
   * the brake force (implicit while braking) they sum to `longAccelMS2`.
   */
  thrustAccelMS2: number[];
  dragAccelMS2: number[];
  rollingAccelMS2: number[];
  gradeAccelMS2: number[];
  lapTimeS: number;
  topSpeedKph: number;
  avgSpeedKph: number;
  maxLateralG: number;
  /** detected corner zones with radius below 250 m */
  corners: Corner[];
  /**
   * Absolute profile distance of the lap origin (the start line) used to
   * rotate the lap series below. Zero when no start is set or the track is
   * open. `profile.stations`, `speedKph`, `throttle`, `brake`,
   * `longAccelMS2`, `lineCurvature` and `line` stay aligned in absolute
   * profile coordinates (map overlays depend on them); the `lap*` fields
   * carry the same samples rotated so the lap starts at the start line.
   */
  lapOriginS: number;
  /** stations in lap order; `s` is distance from the start line, 0..length */
  lapStations: ProfileStation[];
  lapSpeedKph: number[];
  lapThrottle: number[];
  lapBrake: number[];
  lapLongAccelMS2: number[];
  lapGradePct: number[];
  lapThrustAccelMS2: number[];
  lapDragAccelMS2: number[];
  lapRollingAccelMS2: number[];
  lapGradeAccelMS2: number[];
  lapLineCurvature: number[];
  /**
   * Hybrid apex-model comparison (experiment): speeds from apex targets
   * only, plus per-corner deltas vs the main solver. Absolute arrays align
   * with `speedKph`; `lap*` variants are rotated like the main series.
   */
  apexSpeedKph?: number[];
  apexThrottle?: number[];
  apexBrake?: number[];
  lapApexSpeedKph?: number[];
  lapApexThrottle?: number[];
  lapApexBrake?: number[];
  apexCorners?: ApexCornerInfo[];
  minRadiusM: number;
  warnings: TrackWarning[];
  crossings: TrackCrossing[];
}

export const EMPTY_ANALYSIS: TrackAnalysis = {
  profile: {
    stations: [],
    lengthM: 0,
    ascentM: 0,
    descentM: 0,
    minEle: 0,
    maxEle: 0,
    maxGradePct: 0,
    maxBankingDeg: 0,
    controlS: [],
    controlTerrain: [],
    controlEle: [],
  },
  line: [],
  lineCurvature: [],
  lineCost: 0,
  lineMode: DEFAULT_LINE_SETTINGS.mode,
  lineSeed: DEFAULT_LINE_SETTINGS.seed,
  lineIterations: DEFAULT_LINE_SETTINGS.iterations,
  speedKph: [],
  longAccelMS2: [],
  throttle: [],
  brake: [],
  thrustAccelMS2: [],
  dragAccelMS2: [],
  rollingAccelMS2: [],
  gradeAccelMS2: [],
  lapTimeS: 0,
  topSpeedKph: 0,
  avgSpeedKph: 0,
  maxLateralG: 0,
  corners: [],
  lapOriginS: 0,
  lapStations: [],
  lapSpeedKph: [],
  lapThrottle: [],
  lapBrake: [],
  lapLongAccelMS2: [],
  lapGradePct: [],
  lapThrustAccelMS2: [],
  lapDragAccelMS2: [],
  lapRollingAccelMS2: [],
  lapGradeAccelMS2: [],
  lapLineCurvature: [],
  apexSpeedKph: [],
  apexThrottle: [],
  apexBrake: [],
  lapApexSpeedKph: [],
  lapApexThrottle: [],
  lapApexBrake: [],
  apexCorners: [],
  minRadiusM: Infinity,
  warnings: [],
  crossings: [],
};

export interface AnalyzeOptions {
  terrain?: TerrainSample[];
  startS?: number | null;
  finishS?: number | null;
  kerbs?: KerbSection[];
  straightSections?: StraightSection[];
  runoffs?: RunOffSection[];
  structures?: TrackStructure[];
  segments?: TrackSegment[];
  lineSettings?: RacingLineSettings;
}

function num(value: number | undefined, fallback: number): number {
  return Number.isFinite(value) ? (value as number) : fallback;
}

function safeMass(car: CarParams): number {
  return Math.max(200, num(car.massKg, DEFAULT_CAR.massKg));
}

/** Vertical load produced by aerodynamic downforce, expressed as acceleration (m/s²). */
export function downforceAccel(speed: number, car: CarParams): number {
  const v = Math.max(0, speed);
  const downforce = Math.max(0, num(car.downforce, DEFAULT_CAR.downforce));
  return (0.5 * AIR_DENSITY * downforce * v * v) / safeMass(car);
}

/**
 * Engine power (kW) at a given speed. With a non-empty `powerCurve` the
 * power is piecewise-linearly interpolated between curve points (and
 * clamped outside their speed range); an empty curve keeps the constant
 * `powerKw` behaviour.
 */
export function powerAtSpeedKph(speedKph: number, car: CarParams): number {
  const base = Math.max(0, num(car.powerKw, 750));
  const curve = car.powerCurve;
  if (!curve || curve.length === 0) return base;
  const points = curve
    .filter(
      (point) =>
        Number.isFinite(point.speedKph) && Number.isFinite(point.powerKw),
    )
    .sort((a, b) => a.speedKph - b.speedKph);
  if (points.length === 0) return base;
  const v = Math.max(0, speedKph);
  const first = points[0];
  if (v <= first.speedKph) return Math.max(0, first.powerKw);
  for (let i = 1; i < points.length; i++) {
    const lo = points[i - 1];
    const hi = points[i];
    if (v <= hi.speedKph) {
      const span = hi.speedKph - lo.speedKph;
      const t = span > 0 ? (v - lo.speedKph) / span : 0;
      return Math.max(0, lo.powerKw + (hi.powerKw - lo.powerKw) * t);
    }
  }
  return Math.max(0, points[points.length - 1].powerKw);
}

/** Power-limited longitudinal acceleration at a given speed (m/s²). */
export function powerAccel(speed: number, car: CarParams): number {
  const power =
    powerAtSpeedKph(speed * 3.6, car) * 1000 * DRIVETRAIN_EFFICIENCY;
  if (power <= 0) return 0;
  if (speed < 0.5) return Infinity;
  return power / (safeMass(car) * speed);
}

/**
 * Aerodynamic drag deceleration from the drag coefficient. Top speed is now
 * emergent from power vs. drag; `vmaxKph` only acts as a hard safety cap.
 */
export function dragDecel(speed: number, car: CarParams): number {
  const cdA = Math.max(0, num(car.drag, DEFAULT_CAR.drag));
  return (0.5 * AIR_DENSITY * cdA * speed * speed) / safeMass(car);
}

/** Net longitudinal acceleration available from the engine at a given speed. */
export function driveAccel(
  speed: number,
  car: CarParams,
  gripFactor = 1,
): number {
  const factor = clampUnit(gripFactor);
  const traction =
    factor *
    (Math.max(0, num(car.accel, DEFAULT_CAR.accel)) +
      TRACTION_DOWNFORCE_GAIN * downforceAccel(speed, car));
  return (
    Math.min(traction, powerAccel(speed, car)) -
    dragDecel(speed, car) -
    ROLLING_DECEL
  );
}

/** Braking deceleration: mechanical grip plus downforce-enhanced tyres and drag. */
export function brakeDecel(
  speed: number,
  car: CarParams,
  gripFactor = 1,
): number {
  const factor = clampUnit(gripFactor);
  const available =
    factor *
      (Math.max(0, num(car.brake, DEFAULT_CAR.brake)) +
        BRAKE_DOWNFORCE_GAIN * downforceAccel(speed, car)) +
    dragDecel(speed, car);
  return Math.min(MAX_BRAKE_DECEL, available);
}

function clampUnit(value: number): number {
  if (!Number.isFinite(value)) return 1;
  return Math.max(0, Math.min(1, value));
}

/**
 * Lateral acceleration available from the tyres. Gravity on a banked corner
 * contributes sideways, while its normal component and downforce set the tyre
 * load. Load sensitivity makes extra downforce useful but not unlimited.
 *
 * `gradePct` is the longitudinal slope in percent; it only changes the normal
 * load through `cos(atan(grade))`.
 */
export function lateralGripAtSpeed(
  speed: number,
  car: CarParams,
  bankingDeg = 0,
  gradePct = 0,
  surfaceGripFactor = 1,
): number {
  const slope = Number.isFinite(gradePct) ? gradePct / 100 : 0;
  const gNormal = G / Math.sqrt(1 + slope * slope);
  const normal = gNormal + downforceAccel(speed, car);
  const loadFactor = Math.max(1e-6, normal / gNormal);
  const mu =
    Math.max(
      0,
      num(car.mu, DEFAULT_CAR.mu) *
        (Number.isFinite(surfaceGripFactor) && surfaceGripFactor > 0
          ? surfaceGripFactor
          : 1),
    ) *
    Math.pow(loadFactor, -TYRE_LOAD_SENSITIVITY);

  return bankedLateralAccel(mu * normal, gNormal, mu, bankingDeg);
}

function bankedLateralAccel(
  flatGrip: number,
  gravity: number,
  mu: number,
  bankingDeg: number,
): number {
  const beta = Math.max(-45, Math.min(60, bankingDeg)) * DEG;
  const tan = Math.tan(beta);
  const denom = 1 - mu * tan;
  if (denom < 0.15) return G * MAX_LATERAL_G;
  return Math.min(
    G * MAX_LATERAL_G,
    Math.max(0, (flatGrip + gravity * tan) / denom),
  );
}

export function lateralAccelForBanking(bankingDeg: number, mu: number): number {
  const grip = Number.isFinite(mu) ? Math.max(0, mu) : 1.6;
  return bankedLateralAccel(G * grip, G, grip, bankingDeg);
}

/**
 * Converts the geometric banking angle into the angle that helps the current
 * turn. Positive `bankingDeg` lowers the right-hand edge, so it helps a
 * right-hand (positive curvature) turn and hurts a left-hand one. A straight
 * has no meaningful bank contribution.
 */
export function bankingForTurn(
  bankingDeg: number,
  curvature: number,
): number {
  if (
    !Number.isFinite(bankingDeg) ||
    !Number.isFinite(curvature) ||
    Math.abs(curvature) < 1e-9
  ) {
    return 0;
  }
  return Math.sign(curvature) * bankingDeg;
}

/**
 * Share of the longitudinal grip left while the car is using `lateralAccel`
 * out of `lateralLimit` (a friction circle). At the cornering limit there is
 * no grip left for acceleration or braking.
 */
export function tractionCircleFactor(
  lateralAccel: number,
  lateralLimit: number,
): number {
  if (
    !Number.isFinite(lateralAccel) ||
    !Number.isFinite(lateralLimit) ||
    lateralLimit <= 0
  ) {
    return 1;
  }
  const ratio = Math.min(1, Math.abs(lateralAccel) / lateralLimit);
  return Math.sqrt(Math.max(0, 1 - ratio * ratio));
}

/**
 * Maximum cornering speed where grip and downforce both grow with speed.
 * The equality `v²/R = a_lat(v)` is solved by bisection because the tyre load
 * sensitivity makes the right-hand side non-quadratic.
 */
export function cornerSpeed(
  curvature: number,
  bankingDeg: number,
  car: CarParams,
  gradePct = 0,
  surfaceGripFactor = 1,
): number {
  const radius = Math.max(4, 1 / Math.max(1e-7, Math.abs(curvature)));
  const vmax = Math.max(5, num(car.vmaxKph, DEFAULT_CAR.vmaxKph) / 3.6);
  const bank = bankingForTurn(bankingDeg, curvature);
  const demand = (speed: number) =>
    (speed * speed) / radius;

  if (
    demand(vmax) <=
    lateralGripAtSpeed(vmax, car, bank, gradePct, surfaceGripFactor)
  ) {
    return vmax;
  }

  let low = 0;
  let high = vmax;
  for (let i = 0; i < 32; i++) {
    const mid = (low + high) * 0.5;
    if (
      demand(mid) <=
      lateralGripAtSpeed(mid, car, bank, gradePct, surfaceGripFactor)
    ) {
      low = mid;
    } else {
      high = mid;
    }
  }
  return low;
}

const STRAIGHT_MODE_DEFAULT_RADIUS_M = 250;
const STRAIGHT_MODE_DEFAULT_LOOKAHEAD_M = 150;
const STRAIGHT_MODE_DEFAULT_TRANSITION_M = 30;

/**
 * Per-station effective car params with active-aero straight mode
 * applied. A station is in straight mode when it lies inside an
 * explicit straight section, the line radius there is large and no
 * corner (radius below the threshold) lies within the lookahead
 * distance ahead — the wings must be back in corner trim before
 * braking. Downforce/drag blend linearly over ±transitionM around
 * mode switches. Without `straightMode` (or without any straight
 * section) every station simply gets the base car.
 */
export function buildStationCars(
  stations: ProfileStation[],
  curvature: number[],
  car: CarParams,
  closed: boolean,
  straightSections: StraightSection[] = [],
): CarParams[] {
  const n = stations.length;
  const count = closed && n > 1 ? n - 1 : n;
  const sm = car.straightMode;
  if (!sm || count === 0) return stations.map(() => car);

  const radiusM =
    sm.radiusM !== undefined && Number.isFinite(sm.radiusM) && sm.radiusM > 0
      ? sm.radiusM
      : STRAIGHT_MODE_DEFAULT_RADIUS_M;
  const lookaheadM =
    sm.lookaheadM !== undefined &&
    Number.isFinite(sm.lookaheadM) &&
    sm.lookaheadM >= 0
      ? sm.lookaheadM
      : STRAIGHT_MODE_DEFAULT_LOOKAHEAD_M;
  const transitionM =
    sm.transitionM !== undefined &&
    Number.isFinite(sm.transitionM) &&
    sm.transitionM >= 0
      ? sm.transitionM
      : STRAIGHT_MODE_DEFAULT_TRANSITION_M;

  const ss = stations.slice(0, count).map((station) => station.s);
  const length = closed && n > count ? stations[count].s : ss[count - 1] ?? 0;
  const isCorner = new Array<boolean>(count).fill(false);
  for (let i = 0; i < count; i++) {
    const k = Math.abs(curvature[i] ?? 0);
    isCorner[i] = k > 0 && 1 / k < radiusM;
  }

  const isStraight = new Array<boolean>(count).fill(false);
  for (let i = 0; i < count; i++) {
    let cornerAhead = false;
    if (closed && length > 0) {
      for (let step = 0; step < count; step++) {
        const j = (i + step) % count;
        const ahead = step === 0 ? 0 : (ss[j] - ss[i] + length) % length;
        if (ahead > lookaheadM) break;
        if (isCorner[j]) {
          cornerAhead = true;
          break;
        }
      }
    } else {
      for (let j = i; j < count && ss[j] - ss[i] <= lookaheadM; j++) {
        if (isCorner[j]) {
          cornerAhead = true;
          break;
        }
      }
    }
    isStraight[i] =
      !cornerAhead &&
      straightSections.length > 0 &&
      inStraightSection(ss[i], straightSections, closed);
  }

  const baseDf = Math.max(0, num(car.downforce, DEFAULT_CAR.downforce));
  const baseDr = Math.max(0, num(car.drag, DEFAULT_CAR.drag));
  const smDr = Math.max(0, num(sm.drag, baseDr));
  const dfs = new Array<number>(count);
  const drs = new Array<number>(count);
  for (let i = 0; i < count; i++) {
    // Downforce is never changed by straight mode.
    dfs[i] = baseDf;
    drs[i] = isStraight[i] ? smDr : baseDr;
  }

  if (transitionM > 0) {
    const anchor = (index: number) =>
      isStraight[index] ? { df: baseDf, dr: smDr } : { df: baseDf, dr: baseDr };
    for (let b = 0; b < count; b++) {
      const prev = closed ? (b - 1 + count) % count : b - 1;
      if (prev < 0 || isStraight[b] === isStraight[prev]) continue;
      const from = anchor(prev);
      const to = anchor(b);
      for (let j = 0; j < count; j++) {
        const d = closed
          ? ((ss[j] - ss[b] + length / 2) % length) - length / 2
          : ss[j] - ss[b];
        if (Math.abs(d) > transitionM) continue;
        const t = clampUnit(0.5 + d / (2 * transitionM));
        dfs[j] = from.df + (to.df - from.df) * t;
        drs[j] = from.dr + (to.dr - from.dr) * t;
      }
    }
  }

  return stations.map((_, i) => {
    const idx = i < count ? i : 0;
    return { ...car, downforce: dfs[idx], drag: drs[idx] };
  });
}

function computeSpeeds(
  profile: TrackProfile,
  curvature: number[],
  car: CarParams,
  closed: boolean,
  straightSections: StraightSection[] = [],
): { speeds: number[]; lapTimeS: number; maxLateralG: number } {
  const stations = profile.stations;
  const n = stations.length;
  const count = closed && n > 1 ? n - 1 : n;
  if (count === 0) return { speeds: [], lapTimeS: 0, maxLateralG: 0 };

  const vmax = Math.max(5, num(car.vmaxKph, DEFAULT_CAR.vmaxKph) / 3.6);
  const v = new Array<number>(count);
  const dsEdge = new Array<number>(count);
  const cars = buildStationCars(
    stations,
    curvature,
    car,
    closed,
    straightSections,
  );

  const gripFactorAt = (index: number, speed: number): number => {
    const station = stations[index];
    const limit = lateralGripAtSpeed(
      speed,
      cars[index],
      bankingForTurn(station.bankingDeg, curvature[index]),
      station.gradePct,
      station.surfaceGripFactor,
    );
    return tractionCircleFactor(
      speed * speed * Math.abs(curvature[index]),
      limit,
    );
  };

  for (let i = 0; i < count; i++) {
    if (i < count - 1) {
      dsEdge[i] = haversineM(stations[i], stations[i + 1]);
    } else if (closed) {
      dsEdge[i] = haversineM(stations[i], stations[0]);
    } else {
      dsEdge[i] = 0;
    }

    v[i] = cornerSpeed(
      curvature[i],
      stations[i].bankingDeg,
      cars[i],
      stations[i].gradePct,
      stations[i].surfaceGripFactor,
    );
  }

  const passes = closed ? 6 : 1;
  for (let pass = 0; pass < passes; pass++) {
    // Forward: accelerate out of corners, including power fall-off with speed
    // and the grip left after the lateral load.
    for (let step = 0; step < count; step++) {
      if (!closed && step === 0) continue;
      const i = step;
      const prev = (i - 1 + count) % count;
      const ds = dsEdge[prev];
      if (ds <= 0) continue;
      const grade = (stations[i].ele - stations[prev].ele) / ds;
      let candidate = v[prev];
      for (let k = 0; k < 3; k++) {
        const avg = (v[prev] + candidate) * 0.5;
        const net =
          driveAccel(avg, cars[i], gripFactorAt(i, avg)) -
          G * grade * (grade > 0 ? UPHILL_GRADE_FACTOR : 1);
        candidate = Math.sqrt(Math.max(0, v[prev] * v[prev] + 2 * net * ds));
      }
      v[i] = Math.min(v[i], candidate, vmax);
    }
    // Backward: brake into corners, downforce raising the braking limit and
    // lateral load taking grip away from the brakes.
    for (let step = count - 1; step >= 0; step--) {
      if (!closed && step === count - 1) continue;
      const i = step;
      const next = (i + 1) % count;
      const ds = dsEdge[i];
      if (ds <= 0) continue;
      const grade = (stations[next].ele - stations[i].ele) / ds;
      let candidate = v[next];
      for (let k = 0; k < 3; k++) {
        const avg = (v[next] + candidate) * 0.5;
        const brake = Math.max(
          0,
          brakeDecel(avg, cars[i], gripFactorAt(i, avg)) +
            G * grade * (grade > 0 ? UPHILL_GRADE_FACTOR : 1),
        );
        candidate = Math.sqrt(v[next] * v[next] + 2 * brake * ds);
      }
      v[i] = Math.min(v[i], candidate, vmax);
    }
  }

  let lapTimeS = 0;
  let maxLateralG = 0;
  const edges = closed ? count : count - 1;
  for (let i = 0; i < edges; i++) {
    const next = (i + 1) % count;
    const ds = dsEdge[i];
    const avg = (v[i] + v[next]) * 0.5;
    if (avg > 0.1 && ds > 0) lapTimeS += ds / avg;
    maxLateralG = Math.max(maxLateralG, (v[i] * v[i] * Math.abs(curvature[i])) / G);
  }
  return { speeds: v, lapTimeS, maxLateralG };
}

function computeTelemetry(
  profile: TrackProfile,
  curvature: number[],
  speeds: number[],
  car: CarParams,
  closed: boolean,
  straightSections: StraightSection[] = [],
): {
  longAccelMS2: number[];
  throttle: number[];
  brake: number[];
  thrustAccelMS2: number[];
  dragAccelMS2: number[];
  rollingAccelMS2: number[];
  gradeAccelMS2: number[];
} {
  const stations = profile.stations;
  const n = stations.length;
  const count = closed && n > 1 ? n - 1 : n;
  const longAccelMS2 = new Array<number>(n).fill(0);
  const throttle = new Array<number>(n).fill(0);
  const brake = new Array<number>(n).fill(0);
  const thrustAccelMS2 = new Array<number>(n).fill(0);
  const dragAccelMS2 = new Array<number>(n).fill(0);
  const rollingAccelMS2 = new Array<number>(n).fill(0);
  const gradeAccelMS2 = new Array<number>(n).fill(0);
  if (count < 2 || speeds.length === 0) {
    return {
      longAccelMS2,
      throttle,
      brake,
      thrustAccelMS2,
      dragAccelMS2,
      rollingAccelMS2,
      gradeAccelMS2,
    };
  }

  const edges = closed ? count : count - 1;
  const cars = buildStationCars(
    stations,
    curvature,
    car,
    closed,
    straightSections,
  );

  for (let i = 0; i < edges; i++) {
    const next = (i + 1) % count;
    const ds = haversineM(stations[i], stations[next]);
    if (ds <= 0.01) continue;

    const v0 = speeds[i] ?? 0;
    const v1 = speeds[next] ?? 0;
    const avg = Math.max(0.1, (v0 + v1) * 0.5);
    const accel = (v1 * v1 - v0 * v0) / (2 * ds);
    longAccelMS2[i] = accel;

    // Split the observed longitudinal acceleration into pedal inputs. The
    // rolling/drag losses and gravity on the grade are always present, so
    // the driver must add (accel + resist) of engine force — or remove it
    // with the brakes — before scaling by the engine or brake capability at
    // the current speed. Lateral load takes the same grip away from the
    // pedals as it does from the solver. Splitting on the sign of accel
    // alone left a dead zone (both pedals zero) whenever the car lost speed
    // slower than drag alone would decelerate it, e.g. power-limited
    // uphill sections where the engine is at full throttle.
    const lateralLimit = lateralGripAtSpeed(
      avg,
      cars[i],
      bankingForTurn(stations[i].bankingDeg, curvature[i] ?? 0),
      stations[i].gradePct,
      stations[i].surfaceGripFactor,
    );
    const gripFactor = tractionCircleFactor(
      avg * avg * Math.abs(curvature[i] ?? 0),
      lateralLimit,
    );
    const dragDecelValue = dragDecel(avg, cars[i]);
    const losses = dragDecelValue + ROLLING_DECEL;
    const engineAvail = Math.max(
      0.25,
      driveAccel(avg, cars[i], gripFactor) + losses,
    );
    const brakeAvail = Math.max(
      0.25,
      brakeDecel(avg, cars[i], gripFactor) - losses,
    );
    // Use the same edge grade as the solver's forward/backward passes so
    // the pedal split and the force decomposition stay consistent with
    // the speed profile (station gradePct is a smoothed central slope).
    const edgeGrade = (stations[next].ele - stations[i].ele) / ds;
    const gradeDecel =
      G * edgeGrade * (edgeGrade > 0 ? UPHILL_GRADE_FACTOR : 1);
    const required = accel + losses + gradeDecel;

    if (required >= 0) {
      throttle[i] = clampUnit(required / engineAvail);
      brake[i] = 0;
    } else {
      throttle[i] = 0;
      brake[i] = clampUnit(-required / brakeAvail);
    }

    // Signed force decomposition of the longitudinal acceleration:
    // thrust applied by the engine minus drag, rolling resistance and
    // gravity along the grade. While braking the (implicit) brake force
    // is longAccelMS2 minus this sum.
    thrustAccelMS2[i] = throttle[i] * engineAvail;
    dragAccelMS2[i] = -dragDecelValue;
    rollingAccelMS2[i] = -ROLLING_DECEL;
    gradeAccelMS2[i] = -gradeDecel;
  }

  // The closing sample duplicates station 0 on a closed lap.
  if (closed && n > 1) {
    longAccelMS2[n - 1] = longAccelMS2[0];
    throttle[n - 1] = throttle[0];
    brake[n - 1] = brake[0];
    thrustAccelMS2[n - 1] = thrustAccelMS2[0];
    dragAccelMS2[n - 1] = dragAccelMS2[0];
    rollingAccelMS2[n - 1] = rollingAccelMS2[0];
    gradeAccelMS2[n - 1] = gradeAccelMS2[0];
  }

  return {
    longAccelMS2,
    throttle,
    brake,
    thrustAccelMS2,
    dragAccelMS2,
    rollingAccelMS2,
    gradeAccelMS2,
  };
}

function detectCorners(
  profile: TrackProfile,
  curvature: number[],
  speedKph: number[],
  closed: boolean,
): Corner[] {
  const stations = profile.stations;
  const n = stations.length;
  const count = closed && n > 1 ? n - 1 : n;
  if (count < 2) return [];

  const radiusAt = (i: number) => 1 / Math.max(1e-7, Math.abs(curvature[i]));
  const corners: Corner[] = [];
  let start = -1;

  const finish = (from: number, to: number) => {
    if (to <= from) return;
    if (stations[to].s - stations[from].s < 5) return;
    let apex = from;
    let minRadius = Infinity;
    let minSpeed = Infinity;
    for (let i = from; i <= to; i++) {
      const r = radiusAt(i);
      if (r < minRadius) {
        minRadius = r;
        apex = i;
      }
      minSpeed = Math.min(minSpeed, speedKph[i]);
    }
    corners.push({
      startS: stations[from].s,
      endS: stations[to].s,
      apexS: stations[apex].s,
      minRadiusM: minRadius,
      minSpeedKph: minSpeed,
      direction: curvature[apex] >= 0 ? "right" : "left",
    });
  };

  for (let i = 0; i < count; i++) {
    const isCorner = radiusAt(i) < 250;
    if (isCorner && start < 0) start = i;
    if (!isCorner && start >= 0) {
      finish(start, i - 1);
      start = -1;
    }
  }
  if (start >= 0) finish(start, count - 1);

  return corners;
}

/**
 * Distance from the lap origin (start line) to an absolute profile distance,
 * wrapped onto the lap. Returns the absolute distance clamped at 0 when the
 * lap length is unknown.
 */
export function lapDistanceS(
  absoluteS: number,
  originS: number,
  lengthM: number,
): number {
  if (!Number.isFinite(lengthM) || lengthM <= 0) return Math.max(0, absoluteS);
  const origin =
    originS >= 0 && originS < lengthM
      ? originS
      : ((originS % lengthM) + lengthM) % lengthM;
  const d = absoluteS - origin;
  if (d >= 0 && d < lengthM) return d;
  return ((d % lengthM) + lengthM) % lengthM;
}

/** Inverse of {@link lapDistanceS}: absolute profile distance for a lap distance. */
export function absoluteDistanceS(
  lapS: number,
  originS: number,
  lengthM: number,
): number {
  if (!Number.isFinite(lengthM) || lengthM <= 0) return Math.max(0, lapS);
  const origin =
    originS >= 0 && originS < lengthM
      ? originS
      : ((originS % lengthM) + lengthM) % lengthM;
  const lap =
    lapS >= 0 && lapS < lengthM
      ? lapS
      : ((lapS % lengthM) + lengthM) % lengthM;
  const v = origin + lap;
  return v >= lengthM ? v - lengthM : v;
}

interface LapRotation {
  stations: ProfileStation[];
  arrays: number[][];
}

/**
 * Rotates closed-lap stations and per-station series so the lap starts at the
 * start line: a sample interpolated exactly at the origin opens and closes
 * the series (s = 0 and s = length carry identical values, so a flying lap
 * has no seam), followed by every station in lap order. Open tracks are
 * returned unchanged.
 */
function rotateLapSeries(
  profile: TrackProfile,
  closed: boolean,
  originS: number,
  arrays: number[][],
): LapRotation {
  const stations = profile.stations;
  const n = stations.length;
  if (!closed || n < 2 || profile.lengthM <= 0) {
    return { stations, arrays };
  }

  const length = profile.lengthM;
  const count = n - 1;
  const start = ((originS % length) + length) % length;

  let k = 0;
  while (k < count - 1 && stations[k + 1].s <= start) k++;
  const a = stations[k];
  const b = stations[k + 1];
  const seg = b.s - a.s;
  const t =
    seg > 1e-9 ? Math.max(0, Math.min(1, (start - a.s) / seg)) : 0;
  const lerp = (x: number, y: number) => x + (y - x) * t;
  const curvature = lerp(a.curvature, b.curvature);
  const startStation: ProfileStation = {
    ...a,
    s: 0,
    lat: lerp(a.lat, b.lat),
    lon: lerp(a.lon, b.lon),
    terrain: lerp(a.terrain, b.terrain),
    ele: lerp(a.ele, b.ele),
    gradePct: lerp(a.gradePct, b.gradePct),
    bankingDeg: lerp(a.bankingDeg, b.bankingDeg),
    widthM: lerp(a.widthM, b.widthM),
    curvature,
    radiusM:
      Math.abs(curvature) < 1e-7
        ? 1e7
        : Math.min(1 / Math.abs(curvature), 1e7),
    controlIndex: t <= 0 ? a.controlIndex : null,
  };
  const startValues = arrays.map((arr) => lerp(arr[k] ?? 0, arr[k + 1] ?? arr[k] ?? 0));

  const outStations: ProfileStation[] = [startStation];
  const outArrays: number[][] = arrays.map((_, index) => [startValues[index]]);
  for (let offset = 1; offset <= count; offset++) {
    const j = (k + offset) % count;
    const lapS = lapDistanceS(stations[j].s, start, length);
    if (lapS <= 1e-6) continue;
    outStations.push({ ...stations[j], s: lapS });
    arrays.forEach((arr, index) => {
      outArrays[index].push(arr[j] ?? 0);
    });
  }
  outStations.push({ ...startStation, s: length });
  arrays.forEach((_, index) => {
    outArrays[index].push(startValues[index]);
  });

  return { stations: outStations, arrays: outArrays };
}

export function analyzeTrack(
  points: TrackPoint[],
  closed: boolean,
  car: CarParams,
  options: AnalyzeOptions = {},
): TrackAnalysis {
  if (points.length < 2) return EMPTY_ANALYSIS;

  const terrain = options.terrain ?? [];
  const startS = options.startS ?? null;
  const kerbs = options.kerbs ?? [];
  const runoffs = options.runoffs ?? [];
  const structures = options.structures ?? [];
  const segments = options.segments ?? [];
  const lineSettings = options.lineSettings ?? DEFAULT_LINE_SETTINGS;

  const profile = buildProfile(points, closed, terrain, structures, segments);
  const limits = combineSideLimits(
    profile.stations.length,
    buildKerbLimits(profile.stations, kerbs),
    buildRunoffLimits(profile.stations, runoffs),
  );
  const {
    points: line,
    curvature: lineCurvature,
    cost: lineCost,
  } = computeRacingLine(profile.stations, closed, limits, lineSettings);
  const { speeds, lapTimeS, maxLateralG } = computeSpeeds(
    profile,
    lineCurvature,
    car,
    closed,
    options.straightSections ?? [],
  );
  const {
    longAccelMS2,
    throttle,
    brake,
    thrustAccelMS2,
    dragAccelMS2,
    rollingAccelMS2,
    gradeAccelMS2,
  } = computeTelemetry(
    profile,
    lineCurvature,
    speeds,
    car,
    closed,
    options.straightSections ?? [],
  );

  const n = profile.stations.length;
  const speedKph = new Array<number>(n).fill(0);
  const count = closed && n > 1 ? n - 1 : n;
  for (let i = 0; i < n; i++) speedKph[i] = (speeds[i % count] ?? 0) * 3.6;

  let topSpeedKph = 0;
  let minRadiusM = Infinity;
  for (let i = 0; i < count; i++) {
    topSpeedKph = Math.max(topSpeedKph, speedKph[i]);
    minRadiusM = Math.min(minRadiusM, 1 / Math.max(1e-7, Math.abs(lineCurvature[i])));
  }

  const detected = detectCorners(profile, lineCurvature, speedKph, closed);
  const origin = startS === null ? 0 : Math.max(0, Math.min(profile.lengthM, startS));
  const corners =
    profile.lengthM > 0
      ? detected
          .map((corner) => ({
            corner,
            distance: (corner.apexS - origin + profile.lengthM) % profile.lengthM,
          }))
          .sort((a, b) => a.distance - b.distance)
          .map((item) => item.corner)
      : detected;

  const apexModel = computeApexSpeeds({
    profile,
    lineCurvature,
    limits,
    car,
    closed,
    straightSections: options.straightSections ?? [],
    corners: detected,
    solverSpeedKph: speedKph,
    originS: origin,
  });
  const apexTelemetry = computeTelemetry(
    profile,
    lineCurvature,
    apexModel.speeds,
    car,
    closed,
    options.straightSections ?? [],
  );
  const apexSpeedKph = new Array<number>(n).fill(0);
  for (let i = 0; i < n; i++)
    apexSpeedKph[i] = (apexModel.speeds[i % count] ?? 0) * 3.6;
  for (const info of apexModel.corners) {
    info.mode = classifyApexMode(
      apexTelemetry.throttle[info.index] ?? 0,
      apexTelemetry.brake[info.index] ?? 0,
    );
  }

  const { warnings, crossings } = validateTrack(
    profile.stations,
    closed,
    structures,
  );
  warnings.push(...validateProfile(profile));

  const lapOriginS =
    closed && profile.lengthM > 0 ? origin % profile.lengthM : 0;
  const lap = rotateLapSeries(profile, closed, origin, [
    speedKph,
    throttle,
    brake,
    longAccelMS2,
    lineCurvature,
    thrustAccelMS2,
    dragAccelMS2,
    rollingAccelMS2,
    gradeAccelMS2,
    profile.stations.map((station) => station.gradePct),
    apexSpeedKph,
    apexTelemetry.throttle,
    apexTelemetry.brake,
  ]);

  return {
    profile,
    line,
    lineCurvature,
    lineCost,
    lineMode: lineSettings.mode,
    lineSeed: lineSettings.seed,
    lineIterations: lineSettings.iterations,
    speedKph,
    longAccelMS2,
    throttle,
    brake,
    thrustAccelMS2,
    dragAccelMS2,
    rollingAccelMS2,
    gradeAccelMS2,
    lapTimeS,
    topSpeedKph,
    avgSpeedKph: lapTimeS > 0 ? (profile.lengthM / lapTimeS) * 3.6 : 0,
    maxLateralG,
    corners,
    lapOriginS,
    lapStations: lap.stations,
    lapSpeedKph: lap.arrays[0] ?? [],
    lapThrottle: lap.arrays[1] ?? [],
    lapBrake: lap.arrays[2] ?? [],
    lapLongAccelMS2: lap.arrays[3] ?? [],
    lapLineCurvature: lap.arrays[4] ?? [],
    lapThrustAccelMS2: lap.arrays[5] ?? [],
    lapDragAccelMS2: lap.arrays[6] ?? [],
    lapRollingAccelMS2: lap.arrays[7] ?? [],
    lapGradeAccelMS2: lap.arrays[8] ?? [],
    lapGradePct: lap.arrays[9] ?? [],
    apexSpeedKph,
    apexThrottle: apexTelemetry.throttle,
    apexBrake: apexTelemetry.brake,
    lapApexSpeedKph: lap.arrays[10] ?? [],
    lapApexThrottle: lap.arrays[11] ?? [],
    lapApexBrake: lap.arrays[12] ?? [],
    apexCorners: apexModel.corners,
    minRadiusM: Number.isFinite(minRadiusM) ? minRadiusM : 0,
    warnings,
    crossings,
  };
}

export { G };
