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

import { buildDisplayCorners } from "./corners";
import type { TrackAnalysis } from "./analyze";
import type { CornerMarker } from "../model/types";

function analysis(overrides: Record<string, unknown> = {}): TrackAnalysis {
  return {
    lapOriginS: 0,
    profile: {
      lengthM: 400,
      stations: [
        { lat: 0, lon: 0, s: 0 },
        { lat: 0, lon: 0.001, s: 100 },
        { lat: 0, lon: 0.002, s: 200 },
        { lat: 0, lon: 0.003, s: 300 },
      ],
    },
    ...overrides,
    corners: [
      {
        startS: 80,
        endS: 120,
        apexS: 100,
        minRadiusM: 40,
        minSpeedKph: 90,
        direction: "right",
      },
      {
        startS: 280,
        endS: 320,
        apexS: 300,
        minRadiusM: 60,
        minSpeedKph: 120,
        direction: "left",
      },
    ],
  } as unknown as TrackAnalysis;
}

function marker(overrides: Partial<CornerMarker>): CornerMarker {
  return {
    id: "marker-1",
    lat: 0,
    lon: 0.002,
    number: "1",
    ...overrides,
  };
}

describe("buildDisplayCorners", () => {
  it("falls back to automatic corners when there are no manual markers", () => {
    const corners = buildDisplayCorners(analysis(), []);

    expect(corners.map((corner) => corner.number)).toEqual(["1", "2"]);
    expect(corners.every((corner) => !corner.manual)).toBe(true);
    expect(corners[0].minRadiusM).toBe(40);
  });

  it("replaces automatic corners with manual markers", () => {
    const corners = buildDisplayCorners(analysis(), [
      marker({ id: "c1", number: "7", name: "Hairpin" }),
    ]);

    expect(corners).toHaveLength(1);
    expect(corners[0]).toMatchObject({
      manual: true,
      id: "c1",
      number: "7",
      name: "Hairpin",
      apexS: 200,
      minRadiusM: 40,
      minSpeedKph: 90,
      direction: "right",
    });
  });

  it("sorts manual markers by distance and fills empty numbers", () => {
    const corners = buildDisplayCorners(analysis(), [
      marker({ id: "late", lon: 0.003, number: "10" }),
      marker({ id: "early", lon: 0.001, number: "  " }),
    ]);

    expect(corners.map((corner) => corner.id)).toEqual(["early", "late"]);
    expect(corners[0].number).toBe("1");
    expect(corners[1].number).toBe("10");
  });

  it("measures apex distances from the start line and sorts from there", () => {
    const corners = buildDisplayCorners(analysis({ lapOriginS: 200 }), [
      marker({ id: "before-start", lon: 0.001, number: "" }),
      marker({ id: "after-start", lon: 0.003, number: "" }),
    ]);

    // Absolute 300 m is 100 m into the lap; absolute 100 m wraps to 300 m.
    expect(corners.map((corner) => corner.id)).toEqual([
      "after-start",
      "before-start",
    ]);
    expect(corners.map((corner) => corner.lapApexS)).toEqual([100, 300]);
    expect(corners.map((corner) => corner.number)).toEqual(["1", "2"]);
  });
});
