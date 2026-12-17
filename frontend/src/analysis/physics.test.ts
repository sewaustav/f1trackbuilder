import { describe, expect, it } from "vitest";

import {
  bankingForTurn,
  brakeDecel,
  cornerSpeed,
  downforceAccel,
  dragDecel,
  DRIVETRAIN_EFFICIENCY,
  driveAccel,
  lateralAccelForBanking,
  lateralGripAtSpeed,
  MAX_BRAKE_DECEL,
  powerAccel,
  powerAtSpeedKph,
  tractionCircleFactor,
} from "./analyze";
import { DEFAULT_CAR, F1_2026_PRESET, type CarParams } from "../model/types";

const G = 9.81;
const AIR_DENSITY = 1.225;

function car(overrides: Partial<CarParams> = {}): CarParams {
  return { ...DEFAULT_CAR, ...overrides };
}

describe("F1 2026 preset", () => {
  it("is the default car for new projects", () => {
    expect(DEFAULT_CAR).toEqual(F1_2026_PRESET);
    expect(F1_2026_PRESET).toMatchObject({
      mu: 1.6,
      accel: 12,
      brake: 42,
      vmaxKph: 350,
      massKg: 766,
      powerKw: 750,
      downforce: 3.5,
      drag: 1.05,
    });
  });
});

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

describe("bankingForTurn", () => {
  it("keeps positive banking for a right turn and flips it for a left", () => {
    expect(bankingForTurn(12, 1 / 50)).toBe(12);
    expect(bankingForTurn(12, -1 / 50)).toBe(-12);
  });

  it("ignores banking on a straight", () => {
    expect(bankingForTurn(12, 0)).toBe(0);
    expect(bankingForTurn(12, Number.NaN)).toBe(0);
  });
});

describe("lateralGripAtSpeed", () => {
  const noAero = car({ downforce: 0 });

  it("matches the static banked-grip model at rest", () => {
    expect(lateralGripAtSpeed(0, noAero)).toBeCloseTo(
      lateralAccelForBanking(0, 1.6),
      6,
    );
    expect(lateralGripAtSpeed(0, noAero, 12)).toBeCloseTo(
      lateralAccelForBanking(12, 1.6),
      6,
    );
  });

  it("adds downforce grip with diminishing returns", () => {
    // Moderate downforce keeps this below the 6g cap (the F1 2026 preset
    // default reaches the cap at this speed).
    const aero = car({ downforce: 3.5 });
    const grip = lateralGripAtSpeed(100, aero);
    const noAeroGrip = lateralGripAtSpeed(100, noAero);

    expect(grip).toBeGreaterThan(noAeroGrip);
    // A naive load-proportional model would exceed the 6g cap; tyre load
    // sensitivity keeps it below both that and the cap.
    expect(grip).toBeLessThan(6 * G);
    expect(grip).toBeLessThan(aero.mu * (G + downforceAccel(100, aero)));
  });

  it("reduces available grip on a slope", () => {
    const flat = lateralGripAtSpeed(0, noAero, 0, 0);

    expect(lateralGripAtSpeed(0, noAero, 0, 20)).toBeLessThan(flat);
    expect(lateralGripAtSpeed(0, noAero, 0, -20)).toBeLessThan(flat);
  });

  it("scales grip by the surface factor", () => {
    const flat = lateralGripAtSpeed(50, DEFAULT_CAR);
    expect(lateralGripAtSpeed(50, DEFAULT_CAR, 0, 0, 1.08)).toBeGreaterThan(flat);
    expect(lateralGripAtSpeed(50, DEFAULT_CAR, 0, 0, 0.92)).toBeLessThan(flat);
    expect(lateralGripAtSpeed(50, DEFAULT_CAR, 0, 0, 1)).toBeCloseTo(flat, 9);
  });
});

describe("tractionCircleFactor", () => {
  it("returns full grip when not cornering", () => {
    expect(tractionCircleFactor(0, 10)).toBe(1);
  });

  it("follows a superellipse (n=3) and clamps outside the limit", () => {
    expect(tractionCircleFactor(5, 10)).toBeCloseTo(Math.cbrt(0.875), 9); // superellipse n=3
    expect(tractionCircleFactor(10, 10)).toBe(0);
    expect(tractionCircleFactor(15, 10)).toBe(0);
  });

  it("fails open for missing limits", () => {
    expect(tractionCircleFactor(5, 0)).toBe(1);
    expect(tractionCircleFactor(Number.NaN, 10)).toBe(1);
  });
});

describe("powerAccel", () => {
  it("is drivetrain-limited power divided by mass and speed", () => {
    expect(powerAccel(50, DEFAULT_CAR)).toBeCloseTo(
      (DEFAULT_CAR.powerKw * 1000 * DRIVETRAIN_EFFICIENCY) /
        (DEFAULT_CAR.massKg * 50),
      6,
    );
  });

  it("is unlimited at very low speed and zero without power", () => {
    expect(powerAccel(0.2, DEFAULT_CAR)).toBe(Infinity);
    expect(powerAccel(50, car({ powerKw: 0 }))).toBe(0);
    expect(powerAccel(50, car({ powerKw: -10 }))).toBe(0);
  });

  it("keeps constant power for an empty curve", () => {
    expect(powerAtSpeedKph(320, car({ powerCurve: [] }))).toBe(750);
    expect(powerAtSpeedKph(320, car({ powerCurve: undefined }))).toBe(750);
    expect(powerAccel(320 / 3.6, car({ powerCurve: [] }))).toBeCloseTo(
      powerAccel(320 / 3.6, DEFAULT_CAR),
      9,
    );
  });

  it("interpolates a speed power curve piecewise-linearly", () => {
    // Variant B curve: 750 kW up to 290 km/h, then down to 400 kW at 345+.
    const curveCar = car({
      powerCurve: [
        { speedKph: 0, powerKw: 750 },
        { speedKph: 290, powerKw: 750 },
        { speedKph: 340, powerKw: 500 },
        { speedKph: 345, powerKw: 400 },
      ],
    });
    expect(powerAtSpeedKph(200, curveCar)).toBe(750);
    expect(powerAtSpeedKph(290, curveCar)).toBe(750);
    expect(powerAtSpeedKph(315, curveCar)).toBeCloseTo(625, 9);
    expect(powerAtSpeedKph(340, curveCar)).toBeCloseTo(500, 9);
    expect(powerAtSpeedKph(342.5, curveCar)).toBeCloseTo(450, 9);
    expect(powerAtSpeedKph(400, curveCar)).toBe(400);
    // Unsorted points behave the same.
    const shuffled = car({
      powerCurve: [...(curveCar.powerCurve ?? [])].reverse(),
    });
    expect(powerAtSpeedKph(315, shuffled)).toBeCloseTo(625, 9);
    // Less power at high speed means less acceleration there.
    expect(powerAccel(320 / 3.6, curveCar)).toBeLessThan(
      powerAccel(320 / 3.6, DEFAULT_CAR),
    );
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

  it("leaves less traction while cornering", () => {
    // Low speed is traction-limited, so the grip circle actually matters.
    expect(driveAccel(40, DEFAULT_CAR, 0.5)).toBeLessThan(
      driveAccel(40, DEFAULT_CAR, 1),
    );
    expect(driveAccel(40, DEFAULT_CAR, 0)).toBeLessThan(
      driveAccel(40, DEFAULT_CAR, 0.5),
    );
  });
});

describe("brakeDecel", () => {
  it("equals mechanical braking at rest", () => {
    expect(brakeDecel(0, DEFAULT_CAR)).toBeCloseTo(DEFAULT_CAR.brake, 6);
  });

  it("adds downforce and drag braking at speed", () => {
    // Stay below the peak-braking cap (the F1 2026 preset default hits it).
    const brakes = car({ brake: 20 });
    const speed = 50;
    const expected =
      brakes.brake + 0.5 * downforceAccel(speed, brakes) + dragDecel(speed, brakes);

    expect(brakeDecel(speed, brakes)).toBeCloseTo(expected, 6);
    expect(brakeDecel(speed, brakes)).toBeGreaterThan(brakes.brake);
  });

  it("caps peak braking at the tyre/driver limit", () => {
    expect(brakeDecel(150, DEFAULT_CAR)).toBeCloseTo(MAX_BRAKE_DECEL, 6);
    expect(brakeDecel(100, DEFAULT_CAR)).toBeCloseTo(MAX_BRAKE_DECEL, 6);
  });

  it("leaves less braking while cornering", () => {
    expect(brakeDecel(100, DEFAULT_CAR, 0.5)).toBeLessThan(
      brakeDecel(100, DEFAULT_CAR, 1),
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

  it("only counts banking that matches the turn direction", () => {
    const flat = cornerSpeed(1 / 50, 0, noAero);

    // Positive curvature is a right-hand turn, which positive banking helps.
    expect(cornerSpeed(1 / 50, 12, noAero)).toBeGreaterThan(flat);
    expect(cornerSpeed(-1 / 50, 12, noAero)).toBeLessThan(flat);
    expect(cornerSpeed(1 / 50, -12, noAero)).toBeLessThan(flat);
    expect(cornerSpeed(-1 / 50, -12, noAero)).toBeGreaterThan(flat);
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

  it("loses a little grip on a slope", () => {
    const flat = cornerSpeed(1 / 50, 0, noAero);
    const uphill = cornerSpeed(1 / 50, 0, noAero, 20);
    const downhill = cornerSpeed(1 / 50, 0, noAero, -20);

    expect(uphill).toBeLessThan(flat);
    expect(downhill).toBeLessThan(flat);
    expect(uphill).toBeCloseTo(downhill, 6);
  });
});
