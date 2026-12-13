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

import { normalizeTrackProject } from "../export/import";
import {
  barrierSchema,
  parseSegmentInput,
  pointSchema,
  runoffSectionSchema,
  trackProjectSchema,
  tracksideSchema,
} from "./schema";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const points = [
  { id: "p1", lat: 47.578, lon: 19.04 },
  { id: "p2", lat: 47.579, lon: 19.05 },
  { id: "p3", lat: 47.58, lon: 19.045 },
];

const triangle = [
  { lat: 47.57, lon: 19.04 },
  { lat: 47.571, lon: 19.041 },
  { lat: 47.572, lon: 19.042 },
];

describe("project Zod schemas", () => {
  it("rejects invalid point coordinates and clamps numeric fields", () => {
    expect(pointSchema.safeParse({ lat: 200, lon: 19.04 }).success).toBe(false);
    expect(pointSchema.safeParse({ lat: 47.5, lon: Number.NaN }).success).toBe(
      false,
    );

    const point = pointSchema.parse({
      lat: 47.5,
      lon: 19.04,
      widthM: 500,
      bankingDeg: 180,
      type: "mystery",
      eleMode: "unknown",
    });

    expect(point.id).toMatch(UUID_RE);
    expect(point.widthM).toBe(60);
    expect(point.bankingDeg).toBe(60);
    expect(point.type).toBe("smooth");
    expect(point.eleMode).toBe("terrain");
  });

  it("drops invalid barrier vertices and rejects lines shorter than two", () => {
    const barrier = barrierSchema.parse({
      type: "mystery",
      points: [
        { lat: 47.5, lon: 19.04 },
        { lat: 999, lon: 19.04 },
        { lat: 47.6, lon: 19.05 },
      ],
    });

    expect(barrier?.type).toBe("wall");
    expect(barrier?.points).toEqual([
      { lat: 47.5, lon: 19.04 },
      { lat: 47.6, lon: 19.05 },
    ]);

    expect(
      barrierSchema.parse({ points: [{ lat: 47.5, lon: 19.04 }] }),
    ).toBeNull();
  });

  it("requires three trackside vertices and keeps capacity for spectator kinds", () => {
    const stand = tracksideSchema.parse({
      kind: "stand",
      capacity: 1200.4,
      points: triangle,
    });
    expect(stand?.capacity).toBe(1200);

    const building = tracksideSchema.parse({
      kind: "pitBuilding",
      capacity: 1200,
      points: triangle,
    });
    expect(building?.capacity).toBeUndefined();

    expect(
      tracksideSchema.parse({ kind: "stand", points: triangle.slice(0, 2) }),
    ).toBeNull();
  });

  it("validates segment overrides and ignores unknown surface values", () => {
    expect(
      parseSegmentInput({
        fromId: "a",
        toId: "b",
        widthM: 14,
        surface: "asphalt",
        bankingOverrideDeg: 10,
      }),
    ).toEqual({
      fromId: "a",
      toId: "b",
      widthM: 14,
      surface: "asphalt",
      bankingOverrideDeg: 10,
    });

    expect(
      parseSegmentInput({ fromId: "a", toId: "b", surface: "gravel" }),
    ).toEqual({ fromId: "a", toId: "b" });
    expect(parseSegmentInput({ fromId: 1, toId: "b" })).toBeNull();
  });

  it("migrates legacy run-off sides inside the schema", () => {
    const legacy = runoffSectionSchema.parse({
      type: "gravel",
      side: "both",
      widthM: 9,
      startS: 10,
      endS: 30,
    });

    expect(legacy).toMatchObject({
      startS: 10,
      endS: 30,
      left: { type: "gravel", widthM: 9 },
      right: { type: "gravel", widthM: 9 },
    });

    expect(
      runoffSectionSchema.parse({ left: null, right: "x", startS: 0, endS: 5 }),
    ).toBeNull();
  });

  it("rejects malformed projects and accepts normalized payloads", () => {
    const normalized = normalizeTrackProject({
      name: "Valid",
      closed: false,
      points,
    });

    expect(trackProjectSchema.safeParse(normalized).success).toBe(true);
    expect(
      trackProjectSchema.safeParse({ ...normalized, points: [] }).success,
    ).toBe(false);
    expect(
      trackProjectSchema.safeParse({ ...normalized, schemaVersion: 2 }).success,
    ).toBe(false);
    expect(
      trackProjectSchema.safeParse({ ...normalized, units: "imperial" }).success,
    ).toBe(false);
  });

  it("defaults non-array sections instead of rejecting the project", () => {
    const normalized = normalizeTrackProject({
      name: "Sections",
      closed: false,
      points,
      kerbs: {},
      runoffs: "oops",
      barriers: null,
      trackside: 5,
      corners: {},
      segments: "nope",
    });

    expect(normalized.kerbs).toEqual([]);
    expect(normalized.runoffs).toEqual([]);
    expect(normalized.barriers).toEqual([]);
    expect(normalized.trackside).toEqual([]);
    expect(normalized.corners).toEqual([]);
    expect(normalized.segments).toEqual([]);
  });
});
