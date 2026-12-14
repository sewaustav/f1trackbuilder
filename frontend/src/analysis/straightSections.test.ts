import { describe, expect, it } from "vitest";

import {
  checkStraightSection,
  inStraightSection,
} from "./straightSections";

function fakeTrack() {
  const stations = Array.from({ length: 21 }, (_, i) => ({ s: i * 100 }));
  const curvature = stations.map((st) =>
    st.s === 1000 ? 1 / 80 : st.s === 0 ? 1 / 50 : 0,
  );
  return { stations, curvature };
}

describe("checkStraightSection", () => {
  it("accepts a genuinely straight range", () => {
    const { stations, curvature } = fakeTrack();
    const check = checkStraightSection(
      stations,
      curvature,
      { startS: 1400, endS: 1900 },
      true,
      250,
    );

    expect(check.ok).toBe(true);
    expect(check.minRadiusM).toBe(Infinity);
  });

  it("blocks a range covering a corner and reports the tightest point", () => {
    const { stations, curvature } = fakeTrack();
    const check = checkStraightSection(
      stations,
      curvature,
      { startS: 800, endS: 1200 },
      true,
      250,
    );

    expect(check.ok).toBe(false);
    expect(check.minRadiusM).toBeCloseTo(80, 6);
    expect(check.minRadiusS).toBe(1000);
  });

  it("allows a long gently bending straight (short-window radius)", () => {
    const stations = Array.from({ length: 21 }, (_, i) => ({ s: i * 100 }));
    const curvature = stations.map(() => 1 / 400);
    const check = checkStraightSection(
      stations,
      curvature,
      { startS: 200, endS: 1900 },
      false,
      250,
    );

    expect(check.ok).toBe(true);
    expect(check.minRadiusM).toBeCloseTo(400, 0);
  });

  it("handles ranges wrapping through the finish", () => {
    const { stations, curvature } = fakeTrack();
    const check = checkStraightSection(
      stations,
      curvature,
      { startS: 1800, endS: 100 },
      true,
      250,
    );

    expect(check.ok).toBe(false);
    expect(check.minRadiusM).toBeCloseTo(50, 6);
    expect(inStraightSection(1900, [{ id: "x", startS: 1800, endS: 100 }], true)).toBe(true);
    expect(inStraightSection(50, [{ id: "x", startS: 1800, endS: 100 }], true)).toBe(true);
    expect(inStraightSection(500, [{ id: "x", startS: 1800, endS: 100 }], true)).toBe(false);
  });
});
