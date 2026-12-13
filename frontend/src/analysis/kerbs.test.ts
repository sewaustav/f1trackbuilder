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

import type { KerbSection } from "../model/types";
import { buildKerbLimits, kerbAllowanceAt } from "./kerbs";

function kerb(overrides: Partial<KerbSection> = {}): KerbSection {
  return {
    id: "k1",
    type: "standard",
    side: "right",
    startS: 100,
    endS: 200,
    ...overrides,
  };
}

describe("kerbAllowanceAt", () => {
  it("uses the full physical kerb width on the covered side only", () => {
    // standard spec: widthM 1.4 (allowanceM 0.85 is no longer used here)
    expect(kerbAllowanceAt(150, [kerb()])).toEqual({ left: 0, right: 1.4 });
    expect(kerbAllowanceAt(150, [kerb({ side: "left" })])).toEqual({
      left: 1.4,
      right: 0,
    });
    expect(kerbAllowanceAt(150, [kerb({ side: "both" })])).toEqual({
      left: 1.4,
      right: 1.4,
    });
  });

  it("does not widen the opposite side (asymmetric corridor)", () => {
    const raised = kerb({ type: "raised", side: "right" }); // widthM 1.5
    expect(kerbAllowanceAt(150, [raised])).toEqual({ left: 0, right: 1.5 });
  });

  it("adds nothing outside the section", () => {
    expect(kerbAllowanceAt(50, [kerb()])).toEqual({ left: 0, right: 0 });
    expect(kerbAllowanceAt(250, [kerb()])).toEqual({ left: 0, right: 0 });
    expect(kerbAllowanceAt(150, [])).toEqual({ left: 0, right: 0 });
  });

  it("wraps through the finish when endS < startS", () => {
    const wrapping = kerb({ startS: 180, endS: 20 });
    expect(kerbAllowanceAt(190, [wrapping]).right).toBe(1.4);
    expect(kerbAllowanceAt(10, [wrapping]).right).toBe(1.4);
    expect(kerbAllowanceAt(100, [wrapping]).right).toBe(0);
  });
});

describe("buildKerbLimits", () => {
  it("keeps left and right limits independent per station", () => {
    const stations = [{ s: 50 }, { s: 150 }, { s: 250 }];
    const limits = buildKerbLimits(stations, [kerb()]);
    expect(limits.right).toEqual([0, 1.4, 0]);
    expect(limits.left).toEqual([0, 0, 0]);
  });
});
