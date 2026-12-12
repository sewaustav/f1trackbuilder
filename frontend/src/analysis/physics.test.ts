import { describe, expect, it } from "vitest";

import {
  brakeDecel,
  cornerSpeed,
  downforceAccel,
  dragDecel,
  driveAccel,
  lateralAccelForBanking,
  powerAccel,
} from "./analyze";
import { DEFAULT_CAR, type CarParams } from "../model/types";

const G = 9.81;
const AIR_DENSITY = 1.225;

function car(overrides: Partial<CarParams> = {}): CarParams {
  return { ...DEFAULT_CAR, ...overrides };
}

describe("downforceAccel", () => {
  it("grows with the square of speed", () => {
    const slow = downforceAccel(100, DEFAULT_CAR);
    const fast = downforceAccel(200, DEFAULT_CAR);

    expect(slow).toBeCloseTo(
      (0.5 * AIR_DENSITY * DEFAULT_CAR.downforce * 100 ** 2) /
        DEFAULT_CAR.massKg,
      6,
    );
    expect(fast).toBeCloseTo(slow * 4, 6);
  });

  it("is zero at rest, for zero downforce and for negative speed", () => {
    expect(downforceAccel(0, DEFAULT_CAR)).toBe(0);
    expect(downforceAccel(100, car({ downforce: 0 }))).toBe(0);
    expect(downforceAccel(-50, DEFAULT_CAR)).toBe(0);
  });

  it("falls back to the default mass for invalid values", () => {
    expect(downforceAccel(100, car({ massKg: 0 }))).toBeCloseTo(
      (0.5 * AIR_DENSITY * DEFAULT_CAR.downforce * 100 ** 2) / 200,
      6,
    );
  });
});

describe("lateralAccelForBanking", () => {
  it("equals mu * g on a flat corner", () => {
    expect(lateralAccelForBanking(0, 1.6)).toBeCloseTo(1.6 * G, 6);
  });

  it("adds grip with positive banking and removes it with negative banking", () => {
    const flat = lateralAccelForBanking(0, 1.6);
    expect(lateralAccelForBanking(12, 1.6)).toBeGreaterThan(flat);
    expect(lateralAccelForBanking(-12, 1.6)).toBeLessThan(flat);
  });

  it("never exceeds the 6g lateral cap", () => {
    expect(lateralAccelForBanking(60, 1.6)).toBeCloseTo(6 * G, 6);
    expect(lateralAccelForBanking(60, 4)).toBeCloseTo(6 * G, 6);
  });

  it("falls back to the default mu for non-finite input", () => {
    expect(lateralAccelForBanking(0, Number.NaN)).toBeCloseTo(
      lateralAccelForBanking(0, 1.6),
      6,
    );
  });
});

describe("powerAccel", () => {
  it("is power divided by mass and speed", () => {
    expect(powerAccel(50, DEFAULT_CAR)).toBeCloseTo(
      (DEFAULT_CAR.powerKw * 1000) / (DEFAULT_CAR.massKg * 50),
      6,
    );
  });

  it("is unlimited at very low speed and zero without power", () => {
    expect(powerAccel(0.2, DEFAULT_CAR)).toBe(Infinity);
    expect(powerAccel(50, car({ powerKw: 0 }))).toBe(0);
    expect(powerAccel(50, car({ powerKw: -10 }))).toBe(0);
  });
});

describe("dragDecel", () => {
  it("grows with the square of speed", () => {
    const slow = dragDecel(100, DEFAULT_CAR);
    expect(slow).toBeCloseTo(
      (0.5 * AIR_DENSITY * DEFAULT_CAR.drag * 100 ** 2) /
        DEFAULT_CAR.massKg,
      6,
    );
    expect(dragDecel(200, DEFAULT_CAR)).toBeCloseTo(slow * 4, 6);
  });

  it("is zero at rest and without drag area", () => {
    expect(dragDecel(0, DEFAULT_CAR)).toBe(0);
    expect(dragDecel(100, car({ drag: 0 }))).toBe(0);
  });
});

describe("driveAccel", () => {
  it("subtracts drag and rolling losses from the available traction", () => {
    expect(driveAccel(0, DEFAULT_CAR)).toBeCloseTo(
      DEFAULT_CAR.accel - 0.25,
      6,
    );

    const traction = DEFAULT_CAR.accel + 0.25 * downforceAccel(100, DEFAULT_CAR);
    const expected =
      Math.min(traction, powerAccel(100, DEFAULT_CAR)) -
      dragDecel(100, DEFAULT_CAR) -
      0.25;
    expect(driveAccel(100, DEFAULT_CAR)).toBeCloseTo(expected, 6);
  });

  it("decreases as speed rises", () => {
    const at40 = driveAccel(40, DEFAULT_CAR);
    const at100 = driveAccel(100, DEFAULT_CAR);
    const at200 = driveAccel(200, DEFAULT_CAR);

    expect(at40).toBeGreaterThan(at100);
    expect(at100).toBeGreaterThan(at200);
  });

  it("uses downforce for extra traction at low speed", () => {
    expect(driveAccel(40, car({ downforce: 3.5 }))).toBeGreaterThan(
      driveAccel(40, car({ downforce: 0 })),
    );
  });
});

describe("brakeDecel", () => {
  it("equals mechanical braking at rest", () => {
    expect(brakeDecel(0, DEFAULT_CAR)).toBeCloseTo(DEFAULT_CAR.brake, 6);
  });

  it("adds downforce and drag braking at speed", () => {
    const expected =
      DEFAULT_CAR.brake +
      0.85 * downforceAccel(100, DEFAULT_CAR) +
      dragDecel(100, DEFAULT_CAR);

    expect(brakeDecel(100, DEFAULT_CAR)).toBeCloseTo(expected, 6);
    expect(brakeDecel(200, DEFAULT_CAR)).toBeGreaterThan(
      brakeDecel(100, DEFAULT_CAR),
    );
  });
});

describe("cornerSpeed", () => {
  const noAero = car({ downforce: 0 });

  it("is limited by mechanical grip without downforce", () => {
    // curvature 1/50 m⁻¹ -> 50 m radius; v = sqrt(R * mu * g)
    expect(cornerSpeed(1 / 50, 0, noAero)).toBeCloseTo(
      Math.sqrt(50 * 1.6 * G),
      6,
    );
  });

  it("allows more speed with positive banking", () => {
    const flat = cornerSpeed(1 / 50, 0, noAero);
    expect(cornerSpeed(1 / 50, 12, noAero)).toBeGreaterThan(flat);
    expect(cornerSpeed(1 / 50, -12, noAero)).toBeLessThan(flat);
  });

  it("uses downforce to raise the aero-limited corner speed", () => {
    expect(cornerSpeed(1 / 200, 0, DEFAULT_CAR)).toBeGreaterThan(
      cornerSpeed(1 / 200, 0, noAero),
    );
  });

  it("never exceeds the car's top speed", () => {
    expect(cornerSpeed(1e-6, 0, noAero)).toBeCloseTo(
      DEFAULT_CAR.vmaxKph / 3.6,
      6,
    );
  });

  it("clamps the radius to at least 4 m", () => {
    expect(cornerSpeed(10, 0, noAero)).toBeCloseTo(
      Math.sqrt(4 * 1.6 * G),
      6,
    );
  });
});
