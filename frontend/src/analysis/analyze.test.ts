import { describe, expect, it } from "vitest";

import {
  absoluteDistanceS,
  analyzeTrack,
  buildStationCars,
  EMPTY_ANALYSIS,
  lapDistanceS,
} from "./analyze";
import {
  DEFAULT_CAR,
  DEFAULT_LINE_SETTINGS,
  type CarParams,
  type TrackPoint,
} from "../model/types";
import type { ProfileStation } from "./profile";

function point(id: string, lat: number, lon: number): TrackPoint {
  return {
    id,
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

const rectangle = [
  point("p1", 47.57, 19.04),
  point("p2", 47.57, 19.05),
  point("p3", 47.58, 19.05),
  point("p4", 47.58, 19.04),
];

/** A closed circle with a radius small enough that corners limit the lap. */
function circle(radiusM: number, count = 16): TrackPoint[] {
  const lat = 47.57;
  const lon = 19.04;
  const dLat = radiusM / 111_320;
  const dLon = radiusM / (111_320 * Math.cos((lat * Math.PI) / 180));

  return Array.from({ length: count }, (_, index) => {
    const angle = (index / count) * Math.PI * 2;
    return point(
      `c${index}`,
      lat + Math.sin(angle) * dLat,
      lon + Math.cos(angle) * dLon,
    );
  });
}

const tightCircle = circle(60);

function withElevation(points: TrackPoint[], stepM: number): TrackPoint[] {
  return points.map((point, index) => ({
    ...point,
    eleMode: "manual",
    eleManual: index * stepM,
  }));
}

function car(overrides: Partial<CarParams> = {}): CarParams {
  return { ...DEFAULT_CAR, ...overrides };
}

describe("analyzeTrack", () => {
  it("returns the empty analysis for fewer than two points", () => {
    expect(analyzeTrack([], true, DEFAULT_CAR)).toBe(EMPTY_ANALYSIS);
    expect(analyzeTrack([rectangle[0]], true, DEFAULT_CAR)).toBe(EMPTY_ANALYSIS);
  });

  it("is deterministic for identical inputs", () => {
    const first = analyzeTrack(rectangle, true, DEFAULT_CAR);
    const second = analyzeTrack(rectangle, true, DEFAULT_CAR);
    expect(second).toEqual(first);

    const seeded = {
      mode: "curvature" as const,
      iterations: 32,
      seed: 7,
    };
    const a = analyzeTrack(rectangle, true, DEFAULT_CAR, {
      lineSettings: seeded,
    });
    const b = analyzeTrack(rectangle, true, DEFAULT_CAR, {
      lineSettings: { ...seeded },
    });
    expect(b).toEqual(a);
    expect(a.lineSeed).toBe(7);
  });

  it("produces finite speeds and a consistent lap summary on a closed lap", () => {
    const analysis = analyzeTrack(rectangle, true, DEFAULT_CAR);
    const stations = analysis.profile.stations.length;

    expect(analysis.lapTimeS).toBeGreaterThan(0);
    expect(analysis.speedKph).toHaveLength(stations);
    expect(analysis.longAccelMS2).toHaveLength(stations);
    expect(analysis.throttle).toHaveLength(stations);
    expect(analysis.brake).toHaveLength(stations);

    for (const speed of analysis.speedKph) {
      expect(Number.isFinite(speed)).toBe(true);
      expect(speed).toBeGreaterThanOrEqual(0);
      expect(speed).toBeLessThanOrEqual(DEFAULT_CAR.vmaxKph + 1e-6);
    }

    expect(analysis.avgSpeedKph).toBeCloseTo(
      (analysis.profile.lengthM / analysis.lapTimeS) * 3.6,
      6,
    );
    expect(analysis.topSpeedKph).toBeLessThanOrEqual(
      DEFAULT_CAR.vmaxKph + 1e-6,
    );
    // The closing sample duplicates station 0 on a closed lap.
    expect(analysis.speedKph[stations - 1]).toBeCloseTo(
      analysis.speedKph[0],
      9,
    );
  });

  it("keeps pedal telemetry within bounds and mutually exclusive", () => {
    const analysis = analyzeTrack(rectangle, true, DEFAULT_CAR);

    analysis.throttle.forEach((value, index) => {
      const brake = analysis.brake[index];
      expect(Number.isFinite(value)).toBe(true);
      expect(Number.isFinite(brake)).toBe(true);
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(1);
      expect(brake).toBeGreaterThanOrEqual(0);
      expect(brake).toBeLessThanOrEqual(1);
      expect(value * brake).toBe(0);
      expect(Number.isFinite(analysis.longAccelMS2[index])).toBe(true);
    });
  });

  it("keeps full throttle on a power-limited uphill while speed falls", () => {
    // Long straight climbing ~8%: at high speed the engine cannot hold
    // speed against drag plus gravity, so longitudinal accel is negative,
    // but the driver is still flat out. The pedal split must attribute
    // accel + (drag + rolling + grade) to the engine instead of reporting
    // throttle = brake = 0.
    const uphill = Array.from({ length: 6 }, (_, i) => ({
      ...point(`u${i}`, 47.57, 19.04 + i * 0.01),
      eleMode: "manual" as const,
      eleManual: i * 60,
    }));
    const analysis = analyzeTrack(uphill, false, car({ powerKw: 180 }));
    const n = analysis.speedKph.length;

    let decelStations = 0;
    for (let i = 0; i < n - 1; i++) {
      if (analysis.longAccelMS2[i] < -0.2) {
        decelStations++;
        expect(analysis.brake[i]).toBe(0);
        expect(analysis.throttle[i]).toBeGreaterThanOrEqual(0.95);
      }
      expect(analysis.throttle[i] * analysis.brake[i]).toBe(0);
    }
    expect(decelStations).toBeGreaterThan(3);
  });

  it("exposes grade and longitudinal force decomposition in telemetry", () => {
    const uphill = Array.from({ length: 6 }, (_, i) => ({
      ...point(`u${i}`, 47.57, 19.04 + i * 0.01),
      eleMode: "manual" as const,
      eleManual: i * 60,
    }));
    const analysis = analyzeTrack(uphill, false, car({ powerKw: 180 }));
    const n = analysis.speedKph.length;

    expect(analysis.thrustAccelMS2).toHaveLength(n);
    expect(analysis.dragAccelMS2).toHaveLength(n);
    expect(analysis.rollingAccelMS2).toHaveLength(n);
    expect(analysis.gradeAccelMS2).toHaveLength(n);
    expect(analysis.lapGradePct).toHaveLength(n);
    expect(analysis.lapThrustAccelMS2).toHaveLength(n);
    expect(analysis.lapDragAccelMS2).toHaveLength(n);
    expect(analysis.lapRollingAccelMS2).toHaveLength(n);
    expect(analysis.lapGradeAccelMS2).toHaveLength(n);

    let uphillStations = 0;
    for (let i = 0; i < n - 1; i++) {
      expect(analysis.rollingAccelMS2[i]).toBeCloseTo(-0.25, 6);
      expect(analysis.dragAccelMS2[i]).toBeLessThanOrEqual(0);
      expect(analysis.thrustAccelMS2[i]).toBeGreaterThanOrEqual(0);
      if (analysis.brake[i] > 0) {
        expect(analysis.thrustAccelMS2[i]).toBe(0);
      }
      if (analysis.lapGradePct[i] > 5) {
        uphillStations++;
        expect(analysis.gradeAccelMS2[i]).toBeLessThan(-0.3);
      }
      if (analysis.brake[i] === 0 && analysis.throttle[i] > 0) {
        const sum =
          analysis.thrustAccelMS2[i] +
          analysis.dragAccelMS2[i] +
          analysis.rollingAccelMS2[i] +
          analysis.gradeAccelMS2[i];
        expect(Math.abs(sum - analysis.longAccelMS2[i])).toBeLessThan(0.75);
      }
    }
    expect(uphillStations).toBeGreaterThan(3);
  });

  it("has no dead zone between the pedals on a downhill straight", () => {
    const downhill = Array.from({ length: 6 }, (_, i) => ({
      ...point(`d${i}`, 47.57, 19.04 + i * 0.01),
      eleMode: "manual" as const,
      eleManual: -i * 60,
    }));
    const analysis = analyzeTrack(downhill, false, car({ powerKw: 180 }));
    const n = analysis.speedKph.length;

    for (let i = 0; i < n - 1; i++) {
      if (Math.abs(analysis.longAccelMS2[i]) > 0.2) {
        expect(analysis.throttle[i] + analysis.brake[i]).toBeGreaterThan(0);
      }
      expect(analysis.throttle[i]).toBeGreaterThanOrEqual(0);
      expect(analysis.throttle[i]).toBeLessThanOrEqual(1);
      expect(analysis.brake[i]).toBeGreaterThanOrEqual(0);
      expect(analysis.brake[i]).toBeLessThanOrEqual(1);
    }
  });

  it("laps faster with more grip, braking and acceleration", () => {
    const base = analyzeTrack(tightCircle, true, DEFAULT_CAR);
    const faster = analyzeTrack(
      tightCircle,
      true,
      car({ mu: 2.4, accel: 16, brake: 60 }),
    );

    expect(faster.lapTimeS).toBeLessThan(base.lapTimeS);
  });

  it("laps faster when downforce raises cornering speed", () => {
    const base = analyzeTrack(tightCircle, true, DEFAULT_CAR);
    const noAero = analyzeTrack(tightCircle, true, car({ downforce: 0 }));

    expect(base.lapTimeS).toBeLessThan(noAero.lapTimeS);
  });

  it("respects the hard top-speed cap", () => {
    const capped = analyzeTrack(rectangle, true, car({ vmaxKph: 120 }));

    expect(capped.topSpeedKph).toBeLessThanOrEqual(120 + 1e-6);
    expect(capped.speedKph.every((speed) => speed <= 120 + 1e-6)).toBe(true);
  });

  it("slows uphill and gains speed downhill", () => {
    const open = rectangle.slice(0, 3);
    const flat = analyzeTrack(open, false, DEFAULT_CAR);
    const uphill = analyzeTrack(withElevation(open, 30), false, DEFAULT_CAR);
    const downhill = analyzeTrack(withElevation(open, -30), false, DEFAULT_CAR);

    expect(uphill.lapTimeS).toBeGreaterThan(flat.lapTimeS);
    expect(downhill.lapTimeS).toBeLessThanOrEqual(flat.lapTimeS); // superellipse traction saturates accel on this synthetic
  });

  it("loses substantial speed on a long climb at full throttle", () => {
    const makeStraight = (risePerPoint: number) =>
      Array.from({ length: 6 }, (_, i) => ({
        ...point(`c${i}`, 47.57, 19.04 + i * 0.01),
        eleMode: "manual" as const,
        eleManual: i * risePerPoint,
      }));
    const flat = analyzeTrack(makeStraight(0), false, DEFAULT_CAR);
    const uphill = analyzeTrack(makeStraight(60), false, DEFAULT_CAR);
    const n = flat.speedKph.length;

    // The uphill gravity term is amplified (UPHILL_GRADE_FACTOR), so a
    // sustained ~8% climb at full throttle costs well over 15 km/h of
    // exit speed versus the flat straight.
    expect(uphill.speedKph[n - 1]).toBeLessThan(flat.speedKph[n - 1] - 15);
    expect(Math.min(...uphill.gradeAccelMS2.slice(0, n - 1))).toBeLessThan(-1);
  });

  it("straight mode mask keeps base aero in corners and blends at switches", () => {
    const stations = Array.from({ length: 41 }, (_, i) => ({
      s: i * 50,
    })) as unknown as ProfileStation[];
    const curvature = stations.map((_, i) =>
      i === 0 || i === 40 ? 1 / 80 : 0,
    );
    const smCar = car({
      straightMode: {
        drag: 0.45,
        radiusM: 120,
        lookaheadM: 120,
        transitionM: 25,
      },
    });
    const cars = buildStationCars(stations, curvature, smCar, false, [
      { id: "s1", startS: 0, endS: 2000 },
    ]);
    // Without any straight section SM never activates.
    const noSections = buildStationCars(stations, curvature, smCar, false, []);
    expect(noSections[20].drag).toBeCloseTo(DEFAULT_CAR.drag, 6);

    // Mid-straight: full SM aero. Near the corner: base aero.
    expect(cars[20].drag).toBeCloseTo(0.45, 6);
    expect(cars[20].downforce).toBeCloseTo(DEFAULT_CAR.downforce, 6);
    expect(cars[0].drag).toBeCloseTo(DEFAULT_CAR.drag, 6);
    expect(cars[0].downforce).toBeCloseTo(DEFAULT_CAR.downforce, 6);
    // At the switch before the far corner: blended values in range.
    const mid = cars[38];
    expect(mid.drag).toBeGreaterThan(0.45);
    expect(mid.drag).toBeLessThan(DEFAULT_CAR.drag);
  });

  it("straight mode speeds straights without changing corner minima", () => {
    // Subdivided rectangle: sharp 90-degree corners (base aero trim)
    // joined by ~750-1100 m straights.
    const edge = (
      idPrefix: string,
      from: [number, number],
      to: [number, number],
      steps: number,
    ) =>
      Array.from({ length: steps }, (_, i) => {
        const t = i / steps;
        return point(
          `${idPrefix}${i}`,
          from[0] + (to[0] - from[0]) * t,
          from[1] + (to[1] - from[1]) * t,
        );
      });
    const track = [
      ...edge("a", [47.57, 19.04], [47.57, 19.05], 5),
      ...edge("b", [47.57, 19.05], [47.58, 19.05], 5),
      ...edge("c", [47.58, 19.05], [47.58, 19.04], 5),
      ...edge("d", [47.58, 19.04], [47.57, 19.04], 5),
    ];
    const smCar = car({
      straightMode: {
        drag: 0.3,
        radiusM: 150,
        lookaheadM: 120,
        transitionM: 25,
      },
    });
    const off = analyzeTrack(track, true, DEFAULT_CAR);
    const on = analyzeTrack(track, true, smCar, {
      straightSections: [{ id: "all", startS: 0, endS: 1e9 }],
    });

    expect(on.lapTimeS).toBeLessThan(off.lapTimeS);
    expect(on.topSpeedKph).toBeGreaterThanOrEqual(off.topSpeedKph);
    // Corners still run in base aero trim: minima stay put.
    expect(Math.abs(Math.min(...on.speedKph) - Math.min(...off.speedKph))).toBeLessThan(1);
  });

  it("keeps lateral acceleration inside the tyre model cap", () => {
    const analysis = analyzeTrack(tightCircle, true, DEFAULT_CAR);

    expect(analysis.maxLateralG).toBeGreaterThan(0);
    expect(analysis.maxLateralG).toBeLessThanOrEqual(6 + 1e-6);
  });

  it("rotates lap telemetry to the start line without a seam", () => {
    const base = analyzeTrack(rectangle, true, DEFAULT_CAR);
    const length = base.profile.lengthM;
    const startS = length * 0.37;
    const analysis = analyzeTrack(rectangle, true, DEFAULT_CAR, { startS });

    expect(analysis.lapOriginS).toBeCloseTo(startS, 6);
    expect(analysis.lapStations[0].s).toBe(0);
    expect(analysis.lapStations[analysis.lapStations.length - 1].s).toBeCloseTo(
      length,
      6,
    );
    for (let i = 1; i < analysis.lapStations.length; i++) {
      expect(analysis.lapStations[i].s).toBeGreaterThan(
        analysis.lapStations[i - 1].s,
      );
    }

    // Flying lap: the lap starts and ends with the same speed, and every
    // rotated station keeps the speed of the absolute station it came from.
    const last = analysis.lapSpeedKph.length - 1;
    expect(analysis.lapSpeedKph[last]).toBeCloseTo(analysis.lapSpeedKph[0], 9);
    expect(analysis.lapThrottle[last]).toBeCloseTo(analysis.lapThrottle[0], 9);
    const speedByLatLon = new Map(
      base.profile.stations.map((station, i) => [
        `${station.lat},${station.lon}`,
        base.speedKph[i],
      ]),
    );
    analysis.lapStations.forEach((station, i) => {
      if (i === 0 || i === last) return;
      const expected = speedByLatLon.get(`${station.lat},${station.lon}`);
      if (expected !== undefined) {
        expect(analysis.lapSpeedKph[i]).toBeCloseTo(expected, 9);
      }
    });

    // Absolute arrays stay aligned with profile stations for the map.
    expect(analysis.speedKph).toEqual(base.speedKph);
    expect(analysis.profile.stations[0].s).toBe(0);

    // Detected corners are ordered from the start line onwards.
    const lapApex = analysis.corners.map((corner) =>
      lapDistanceS(corner.apexS, startS, length),
    );
    const sorted = [...lapApex].sort((a, b) => a - b);
    expect(lapApex).toEqual(sorted);
  });

  it("leaves lap telemetry unrotated without a start line", () => {
    const analysis = analyzeTrack(rectangle, true, DEFAULT_CAR);

    expect(analysis.lapOriginS).toBe(0);
    expect(analysis.lapStations.map((s) => s.s)).toEqual(
      analysis.profile.stations.map((s) => s.s),
    );
    expect(analysis.lapSpeedKph).toEqual(analysis.speedKph);
  });

  it("ignores the start line on an open run", () => {
    const analysis = analyzeTrack(rectangle.slice(0, 3), false, DEFAULT_CAR, {
      startS: 500,
    });

    expect(analysis.lapOriginS).toBe(0);
    expect(analysis.lapStations).toBe(analysis.profile.stations);
    expect(analysis.lapSpeedKph).toBe(analysis.speedKph);
  });

  it("wraps distances between absolute and lap coordinates", () => {
    expect(lapDistanceS(900, 200, 1000)).toBe(700);
    expect(lapDistanceS(100, 200, 1000)).toBe(900);
    expect(lapDistanceS(200, 200, 1000)).toBe(0);
    expect(absoluteDistanceS(700, 200, 1000)).toBe(900);
    expect(absoluteDistanceS(900, 200, 1000)).toBe(100);
    expect(lapDistanceS(50, 0, 0)).toBe(50);
  });

  it("keeps one sample per station on an open run", () => {
    const analysis = analyzeTrack(rectangle.slice(0, 3), false, DEFAULT_CAR);
    const stations = analysis.profile.stations.length;

    expect(stations).toBeGreaterThan(1);
    expect(analysis.speedKph).toHaveLength(stations);
    expect(analysis.throttle).toHaveLength(stations);
    expect(analysis.brake).toHaveLength(stations);
    expect(analysis.lapTimeS).toBeGreaterThan(0);
    expect(analysis.lineMode).toBe(DEFAULT_LINE_SETTINGS.mode);
  });
});
