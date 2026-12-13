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

import {
  structureAt,
  structureDeltaAt,
  structureSpan,
} from "./structures";
import type { TrackStructure } from "../model/types";

function structure(
  overrides: Partial<TrackStructure> = {},
): TrackStructure {
  return {
    id: "s1",
    kind: "bridge",
    startS: 10,
    endS: 40,
    clearanceM: 12,
    ...overrides,
  };
}

describe("structureSpan", () => {
  it("measures a forward range on an open track", () => {
    expect(structureSpan(structure(), 100, false)).toEqual({
      startS: 10,
      spanM: 30,
      rampM: 10.5,
    });
  });

  it("wraps a range through the finish on a closed track", () => {
    expect(structureSpan(structure({ startS: 90, endS: 20 }), 100, true)).toEqual({
      startS: 90,
      spanM: 30,
      rampM: 10.5,
    });
  });

  it("rejects empty, backward and non-finite ranges", () => {
    expect(structureSpan(structure({ startS: 40, endS: 40 }), 100, false)).toBeNull();
    expect(structureSpan(structure({ startS: 40, endS: 10 }), 100, false)).toBeNull();
    expect(
      structureSpan(structure({ startS: Number.NaN, endS: 40 }), 100, false),
    ).toBeNull();
    expect(structureSpan(structure(), Number.POSITIVE_INFINITY, false)).toBeNull();
    expect(structureSpan(structure(), 0, true)).toBeNull();
  });

  it("keeps the ramp between 6 and 45 metres", () => {
    expect(structureSpan(structure({ startS: 0, endS: 10 }), 100, false)?.rampM).toBe(6);
    expect(
      structureSpan(structure({ startS: 0, endS: 1000 }), 2000, false)?.rampM,
    ).toBe(45);
  });
});

describe("structureDeltaAt", () => {
  it("raises the track at the middle of a bridge and returns to zero at the edges", () => {
    const bridge = structure();

    expect(structureDeltaAt(10, [bridge], 100, false)).toBe(0);
    expect(structureDeltaAt(40, [bridge], 100, false)).toBe(0);
    expect(structureDeltaAt(25, [bridge], 100, false)).toBeCloseTo(12, 6);

    const ramp = structureDeltaAt(15, [bridge], 100, false);
    expect(ramp).toBeGreaterThan(0);
    expect(ramp).toBeLessThan(12);
  });

  it("lowers the track inside a tunnel", () => {
    const tunnel = structure({ kind: "tunnel", clearanceM: 7 });

    expect(structureDeltaAt(25, [tunnel], 100, false)).toBeCloseTo(-7, 6);
  });

  it("sums overlapping structures", () => {
    const bridge = structure({ clearanceM: 12 });
    const tunnel = structure({ id: "s2", kind: "tunnel", clearanceM: 5 });

    expect(structureDeltaAt(25, [bridge, tunnel], 100, false)).toBeCloseTo(7, 6);
  });

  it("ignores negative and non-finite clearance", () => {
    expect(
      structureDeltaAt(25, [structure({ clearanceM: -5 })], 100, false),
    ).toBe(0);
    expect(
      structureDeltaAt(25, [structure({ clearanceM: Number.NaN })], 100, false),
    ).toBe(0);
  });

  it("handles ranges that wrap through the finish", () => {
    const bridge = structure({ startS: 90, endS: 20 });

    expect(structureDeltaAt(95, [bridge], 100, true)).toBeGreaterThan(0);
    expect(structureDeltaAt(10, [bridge], 100, true)).toBeGreaterThan(0);
    expect(structureDeltaAt(50, [bridge], 100, true)).toBe(0);
  });

  it("does nothing outside the range", () => {
    expect(structureDeltaAt(50, [structure()], 100, false)).toBe(0);
    expect(structureDeltaAt(25, [structure({ startS: 40, endS: 10 })], 100, false)).toBe(0);
  });
});

describe("structureAt", () => {
  it("returns the kind covering a distance", () => {
    const bridge = structure();
    const tunnel = structure({ id: "s2", kind: "tunnel", startS: 50, endS: 70 });

    expect(structureAt(25, [bridge, tunnel], 100, false)).toBe("bridge");
    expect(structureAt(60, [bridge, tunnel], 100, false)).toBe("tunnel");
    expect(structureAt(45, [bridge, tunnel], 100, false)).toBeNull();
  });

  it("follows wrapped ranges on a closed track", () => {
    const tunnel = structure({ kind: "tunnel", startS: 90, endS: 20 });

    expect(structureAt(95, [tunnel], 100, true)).toBe("tunnel");
    expect(structureAt(10, [tunnel], 100, true)).toBe("tunnel");
    expect(structureAt(50, [tunnel], 100, true)).toBeNull();
  });
});
