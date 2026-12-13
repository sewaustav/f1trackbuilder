/*
 * Copyright (C) 2026 Vsevolod Ustav
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <https://www.gnu.org/licenses/>.
 */

import { describe, expect, it } from "vitest";

import type { ProfileStation, TrackProfile } from "./profile";
import type { TrackStructure } from "../model/types";
import {
  MAX_REALISTIC_BANKING_DEG,
  MAX_REALISTIC_GRADE_PCT,
  validateProfile,
  validateTrack,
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

function geoStation(s: number, lat: number, lon: number): ProfileStation {
  return { ...station(s, 0, 0), lat, lon };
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

describe("validateTrack crossings", () => {
  // A-B and C-D cross in 2D: A(0,0) → B(100,100) and C(100,0) → D(0,100).
  const crossing = [
    geoStation(0, 0, 0),
    geoStation(141, 100, 100),
    geoStation(241, 0, 100),
    geoStation(383, 100, 0),
    geoStation(403, 100, -20),
  ];

  it("detects an uncovered self-intersection", () => {
    const { warnings, crossings } = validateTrack(crossing, false, []);

    expect(crossings).toHaveLength(1);
    expect(crossings[0]).toMatchObject({ sA: 0, sB: 241, covered: false });
    expect(warnings).toHaveLength(1);
    expect(warnings[0].code).toBe("crossing-without-structure");
    expect(warnings[0].message).toContain("без моста");
  });

  it.each(["bridge", "tunnel"] as const)(
    "treats a crossing covered by a %s as safe",
    (kind) => {
      const structure: TrackStructure = {
        id: "s1",
        kind,
        startS: 0,
        endS: 50,
        clearanceM: kind === "bridge" ? 12 : 7,
      };

      const { warnings, crossings } = validateTrack(crossing, false, [structure]);

      expect(crossings).toHaveLength(1);
      expect(crossings[0].covered).toBe(true);
      expect(warnings).toEqual([]);
    },
  );

  it("does not cover a crossing from an unrelated section", () => {
    const structure: TrackStructure = {
      id: "s1",
      kind: "bridge",
      startS: 300,
      endS: 350,
      clearanceM: 12,
    };

    const { warnings, crossings } = validateTrack(crossing, false, [structure]);

    expect(crossings[0].covered).toBe(false);
    expect(warnings).toHaveLength(1);
  });
});
