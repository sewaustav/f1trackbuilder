import { describe, expect, it } from "vitest";
import { classifyApexMode, effectiveCornerRadius } from "./apexModel";

describe("effectiveCornerRadius", () => {
  it("widens a 90 degree arc by the corridor formula", () => {
    // Ri=65.6, Ro=74.4, denom=1-cos45=0.2929 -> 65.6+8.8/0.2929=95.6
    expect(effectiveCornerRadius(70, 4.4, 4.4, 90)).toBeCloseTo(95.65, 1);
  });

  it("tends to the outer radius on a 180 degree arc", () => {
    expect(effectiveCornerRadius(70, 4.4, 4.4, 180)).toBeCloseTo(74.4, 1);
  });

  it("falls back to the outer radius for a near-zero turn", () => {
    expect(effectiveCornerRadius(70, 4.4, 4.4, 0)).toBeCloseTo(74.4, 1);
  });

  it("uses asymmetric limits by side", () => {
    // Ri=70-2=68, Ro=70+8=78, denom(90deg)=0.2929 -> 68+10/0.2929=102.1
    expect(effectiveCornerRadius(70, 2, 8, 90)).toBeCloseTo(102.1, 1);
  });
});

describe("classifyApexMode", () => {
  it("classifies the five driver modes", () => {
    expect(classifyApexMode(1, 0)).toBe("flatout");
    expect(classifyApexMode(0.5, 0)).toBe("partial");
    expect(classifyApexMode(0, 0)).toBe("lift");
    expect(classifyApexMode(0, 0.3)).toBe("light-brake");
    expect(classifyApexMode(0, 0.8)).toBe("full-brake");
  });
});
