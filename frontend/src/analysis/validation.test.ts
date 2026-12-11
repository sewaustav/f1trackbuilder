import { describe, expect, it } from "vitest";

import type { ProfileStation, TrackProfile } from "./profile";
import {
  MAX_REALISTIC_BANKING_DEG,
  MAX_REALISTIC_GRADE_PCT,
  validateProfile,
} from "./validation";

function station(
  s: number,
  gradePct: number,
  bankingDeg: number,
): ProfileStation {
  return {
    s,
    lat: 0,
    lon: 0,
    headingDeg: 0,
    terrain: 0,
    ele: 0,
    gradePct,
    bankingDeg,
    widthM: 12,
    curvature: 0,
    radiusM: 1e7,
    controlIndex: null,
    segmentIndex: 0,
  };
}

function profile(stations: ProfileStation[]): TrackProfile {
  return {
    stations,
    lengthM: stations.length > 0 ? stations[stations.length - 1].s : 0,
    ascentM: 0,
    descentM: 0,
    minEle: 0,
    maxEle: 0,
    maxGradePct: 0,
    maxBankingDeg: 0,
    controlS: [],
    controlTerrain: [],
    controlEle: [],
  };
}

describe("validateProfile", () => {
  it("accepts normal elevation and banking values", () => {
    const warnings = validateProfile(
      profile([
        station(0, 0, 0),
        station(100, 12, 8),
        station(200, -15, -12),
      ]),
    );

    expect(warnings).toEqual([]);
  });

  it("warns about the steepest grade above the limit", () => {
    const warnings = validateProfile(
      profile([
        station(0, 5, 0),
        station(120, MAX_REALISTIC_GRADE_PCT + 7.4, 0),
        station(240, 10, 0),
      ]),
    );

    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatchObject({
      code: "unrealistic-grade",
      severity: "warning",
      s: 120,
    });
    expect(warnings[0].message).toContain(`${MAX_REALISTIC_GRADE_PCT}%`);
  });

  it("warns about excessive banking independently of grade", () => {
    const warnings = validateProfile(
      profile([
        station(0, 3, 4),
        station(80, 5, MAX_REALISTIC_BANKING_DEG + 5),
      ]),
    );

    expect(warnings).toHaveLength(1);
    expect(warnings[0].code).toBe("unrealistic-banking");
    expect(warnings[0].s).toBe(80);
  });
});
