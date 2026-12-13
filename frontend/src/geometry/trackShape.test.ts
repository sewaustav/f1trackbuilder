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

import { buildStructures, type ShapeStation } from "./trackShape";
import type { TrackStructure } from "../model/types";

function station(index: number, s: number): ShapeStation {
  return {
    lat: 47.57 + index * 0.0001,
    lon: 19.04,
    headingDeg: 0,
    widthM: 12,
    radiusM: 1000,
    gradePct: 0,
    bankingDeg: 0,
    s,
    segmentIndex: 0,
  };
}

const stations = [0, 10, 20, 30, 40].map((s, index) => station(index, s));

function structure(overrides: Partial<TrackStructure> = {}): TrackStructure {
  return {
    id: "s1",
    kind: "bridge",
    startS: 10,
    endS: 30,
    clearanceM: 12,
    ...overrides,
  };
}

describe("buildStructures", () => {
  it("builds a ribbon over the selected stations with a display label", () => {
    const collection = buildStructures(stations, [structure()], false);

    expect(collection.features).toHaveLength(1);
    const feature = collection.features[0];
    expect(feature.properties).toMatchObject({
      id: "s1",
      kind: "bridge",
      clearanceM: 12,
      label: "Мост · 12 м",
    });
    // Three stations -> two edges plus the closing coordinate.
    expect(feature.geometry.coordinates[0]).toHaveLength(7);
    expect(feature.geometry.coordinates[0][0]).toEqual(
      feature.geometry.coordinates[0][6],
    );
  });

  it("labels tunnels with their depth", () => {
    const collection = buildStructures(
      stations,
      [structure({ kind: "tunnel", clearanceM: 7 })],
      false,
    );

    expect(collection.features[0].properties.label).toBe("Тоннель · 7 м");
  });

  it("wraps a ribbon through the finish on a closed track", () => {
    const collection = buildStructures(
      stations,
      [structure({ startS: 30, endS: 10 })],
      true,
    );

    expect(collection.features).toHaveLength(1);
    // s >= 30 (30, 40) plus s <= 10 (0, 10) -> four stations.
    expect(collection.features[0].geometry.coordinates[0]).toHaveLength(9);
  });

  it("drops ranges that cannot produce a ribbon", () => {
    expect(
      buildStructures(stations, [structure({ startS: 100, endS: 200 })], false)
        .features,
    ).toHaveLength(0);
    expect(
      buildStructures(stations, [structure({ startS: 30, endS: 10 })], false)
        .features,
    ).toHaveLength(0);
  });

  it("returns an empty collection for empty input", () => {
    expect(buildStructures([], [structure()], false).features).toHaveLength(0);
    expect(buildStructures(stations, [], false).features).toHaveLength(0);
  });
});
