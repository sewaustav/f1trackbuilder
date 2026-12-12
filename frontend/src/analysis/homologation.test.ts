import { describe, expect, it } from "vitest";

import type { TrackAnalysis } from "./analyze";
import {
  FIA_BANKING_WARN_DEG,
  FIA_ELEVATION_FAIL_M,
  FIA_ELEVATION_WARN_M,
  FIA_GRADE_WARN_PCT,
  runHomologation,
  type HomologationInput,
} from "./homologation";
import {
  MAX_REALISTIC_BANKING_DEG,
  MAX_REALISTIC_GRADE_PCT,
} from "./validation";

function input(): HomologationInput {
  return {
    closed: true,
    points: [],
    structures: [],
    pitLane: {
      points: [
        { id: "pit-1", lat: 0, lon: 0 },
        { id: "pit-2", lat: 0, lon: 0.001 },
      ],
      speedLimitKph: 60,
      limiterStartM: 0,
    },
  };
}

function analysis(overrides: {
  maxGradePct?: number;
  maxBankingDeg?: number;
  minEle?: number;
  maxEle?: number;
} = {}): TrackAnalysis {
  const {
    maxGradePct = 5,
    maxBankingDeg = 5,
    minEle = 10,
    maxEle = 40,
  } = overrides;
  return {
    profile: {
      lengthM: 4000,
      stations: [{ widthM: 12 }],
      maxGradePct,
      maxBankingDeg,
      minEle,
      maxEle,
    },
    crossings: [],
  } as unknown as TrackAnalysis;
}

function check(analysisValue: TrackAnalysis, id: string) {
  return runHomologation(input(), analysisValue).checks.find(
    (item) => item.id === id,
  );
}

describe("runHomologation safety checks", () => {
  it("passes normal elevation, grade and banking values", () => {
    const report = analysis();

    expect(check(report, "elevation-range")?.status).toBe("pass");
    expect(check(report, "grade")?.status).toBe("pass");
    expect(check(report, "banking")?.status).toBe("pass");
  });

  it("warns about elevation change and grade above the comfort zone", () => {
    const report = analysis({
      minEle: 0,
      maxEle: FIA_ELEVATION_WARN_M + 20,
      maxGradePct: FIA_GRADE_WARN_PCT + 5,
    });

    expect(check(report, "elevation-range")?.status).toBe("warn");
    expect(check(report, "grade")?.status).toBe("warn");
  });

  it("warns about banking above the comfort zone", () => {
    const report = analysis({ maxBankingDeg: FIA_BANKING_WARN_DEG + 4 });

    expect(check(report, "banking")?.status).toBe("warn");
  });

  it("fails when safety limits are exceeded", () => {
    const report = analysis({
      minEle: 0,
      maxEle: FIA_ELEVATION_FAIL_M + 10,
      maxGradePct: MAX_REALISTIC_GRADE_PCT + 1,
      maxBankingDeg: MAX_REALISTIC_BANKING_DEG + 1,
    });
    const homologation = runHomologation(input(), report);

    expect(check(report, "elevation-range")?.status).toBe("fail");
    expect(check(report, "grade")?.status).toBe("fail");
    expect(check(report, "banking")?.status).toBe("fail");
    expect(homologation.provisionalGrade).toBeNull();
  });
});
