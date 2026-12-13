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

import { importTrackFromGeoJson, normalizeTrackProject } from "./import";

const points = [
  { id: "p1", lat: 47.578, lon: 19.04, widthM: 12 },
  { id: "p2", lat: 47.578, lon: 19.05, widthM: 12 },
  { id: "p3", lat: 47.583, lon: 19.045, widthM: 12 },
];

function projectPayload() {
  return {
    id: "test",
    name: "Test circuit",
    closed: true,
    points,
    car: { mu: 1.8, accel: 12, brake: 30, vmaxKph: 320, massKg: 798, powerKw: 750, downforce: 3.2, drag: 1.1 },
    startS: 10,
    finishS: 20,
    kerbs: [{ id: "k1", type: "standard", side: "right", startS: 30, endS: 50 }],
    runoffs: [
      {
        id: "r1",
        startS: 60,
        endS: 70,
        left: { type: "gravel", widthM: 8 },
        right: { type: "grass", widthM: 6 },
      },
    ],
    structures: [{ id: "s1", kind: "bridge", startS: 80, endS: 90, clearanceM: 12 }],
    segments: [
      { fromId: "p1", toId: "p2", widthM: 14, bankingOverrideDeg: 8 },
      { fromId: "p2", toId: "p3", eleOverride: 120, surface: "asphalt" },
    ],
    corners: [
      { id: "c1", lat: 47.578, lon: 19.04, number: "1", name: "First" },
      { id: "c2", lat: 47.579, lon: 19.041, number: "3a" },
    ],
    pitLane: {
      points: [
        { id: "pp1", lat: 47.57, lon: 19.04 },
        { id: "pp2", lat: 47.57, lon: 19.05 },
      ],
      speedLimitKph: 80,
      limiterStartM: 15,
    },
    lineSettings: { mode: "shortest", iterations: 44, seed: 3 },
    units: "metric",
  };
}

describe("importTrackFromGeoJson", () => {
  it("restores a full project from f1tb.project", () => {
    const result = importTrackFromGeoJson(
      JSON.stringify({
        type: "FeatureCollection",
        name: "Ignored root name",
        f1tb: { version: 1, project: projectPayload() },
        features: [],
      }),
    );

    expect(result.warnings).toEqual([]);
    expect(result.project.name).toBe("Test circuit");
    expect(result.project.closed).toBe(true);
    expect(result.project.points).toHaveLength(3);
    expect(result.project.startS).toBe(10);
    expect(result.project.finishS).toBe(20);
    expect(result.project.kerbs).toHaveLength(1);
    expect(result.project.runoffs?.[0].left?.widthM).toBe(8);
    expect(result.project.runoffs?.[0].right?.type).toBe("grass");
    expect(result.project.structures?.[0].kind).toBe("bridge");
    expect(result.project.segments).toEqual([
      { fromId: "p1", toId: "p2", widthM: 14, bankingOverrideDeg: 8 },
      { fromId: "p2", toId: "p3", eleOverride: 120, surface: "asphalt" },
    ]);
    expect(result.project.corners).toEqual([
      { id: "c1", lat: 47.578, lon: 19.04, number: "1", name: "First" },
      { id: "c2", lat: 47.579, lon: 19.041, number: "3a" },
    ]);
    expect(result.project.pitLane?.points).toHaveLength(2);
    expect(result.project.pitLane?.speedLimitKph).toBe(80);
    expect(result.project.lineSettings?.mode).toBe("shortest");
  });

  it("imports an external closed line and removes the duplicated closing point", () => {
    const result = importTrackFromGeoJson(
      JSON.stringify({
        type: "FeatureCollection",
        name: "External line",
        features: [
          {
            type: "Feature",
            properties: {},
            geometry: {
              type: "LineString",
              coordinates: [
                [19.04, 47.578],
                [19.05, 47.578],
                [19.05, 47.583],
                [19.04, 47.583],
                [19.04, 47.578],
              ],
            },
          },
        ],
      }),
    );

    expect(result.project.name).toBe("External line");
    expect(result.project.closed).toBe(true);
    expect(result.project.points).toHaveLength(4);
    expect(result.warnings.join(" ")).toContain("только геометри");
  });

  it("rejects malformed JSON and projects without enough points", () => {
    expect(() => importTrackFromGeoJson("{broken")).toThrow("JSON");
    expect(() =>
      importTrackFromGeoJson(JSON.stringify({ type: "FeatureCollection", features: [] })),
    ).toThrow("линии или полигона");
  });

  it("does not keep a track closed with fewer than three points", () => {
    const normalized = normalizeTrackProject({
      name: "Short",
      closed: true,
      points: points.slice(0, 2),
    });
    expect(normalized.closed).toBe(false);
    expect(normalized.startS).toBeNull();
    expect(normalized.finishS).toBeNull();
  });

  it("deduplicates point ids and clamps invalid values", () => {
    const normalized = normalizeTrackProject({
      name: "Ids",
      closed: false,
      points: [
        { id: "same", lat: 47.578, lon: 19.04, widthM: 500 },
        { id: "same", lat: 47.579, lon: 19.05, bankingDeg: 180 },
      ],
    });
    expect(new Set(normalized.points.map((point) => point.id)).size).toBe(2);
    expect(normalized.points[0].widthM).toBe(60);
    expect(normalized.points[1].bankingDeg).toBe(60);
  });

  it("keeps free-standing barrier lines and trackside objects on the normalized project", () => {
    const normalized = normalizeTrackProject({
      name: "P2",
      closed: true,
      points,
      barriers: [
        {
          id: "b1",
          type: "wall",
          points: [
            { lat: 47.578, lon: 19.04 },
            { lat: 47.5781, lon: 19.0405 },
          ],
        },
        {
          id: "b2",
          type: "tecpro",
          points: [
            { lat: 47.579, lon: 19.041 },
            { lat: 47.5791, lon: 19.0415 },
          ],
        },
      ],
      trackside: [
        {
          id: "t1",
          kind: "stand",
          capacity: 8000,
          points: [
            { lat: 47.5785, lon: 19.042 },
            { lat: 47.5786, lon: 19.0425 },
            { lat: 47.5787, lon: 19.043 },
          ],
        },
        {
          id: "t2",
          kind: "pitBuilding",
          points: [
            { lat: 47.5786, lon: 19.043 },
            { lat: 47.5787, lon: 19.0435 },
            { lat: 47.5788, lon: 19.044 },
          ],
        },
      ],
    });

    expect(normalized.barriers).toEqual([
      {
        id: "b1",
        type: "wall",
        points: [
          { lat: 47.578, lon: 19.04 },
          { lat: 47.5781, lon: 19.0405 },
        ],
      },
      {
        id: "b2",
        type: "tecpro",
        points: [
          { lat: 47.579, lon: 19.041 },
          { lat: 47.5791, lon: 19.0415 },
        ],
      },
    ]);
    expect(normalized.trackside).toHaveLength(2);
    expect(normalized.trackside?.[0]).toEqual({
      id: "t1",
      kind: "stand",
      capacity: 8000,
      points: [
        { lat: 47.5785, lon: 19.042 },
        { lat: 47.5786, lon: 19.0425 },
        { lat: 47.5787, lon: 19.043 },
      ],
    });
    expect(normalized.trackside?.[1]?.kind).toBe("pitBuilding");
  });

  it("falls back to safe defaults for invalid barriers and trackside objects", () => {
    const normalized = normalizeTrackProject({
      name: "P2 invalid",
      closed: false,
      points,
      barriers: [
        {
          id: "b1",
          type: "mystery",
          points: [
            { lat: 47.578, lon: 19.04 },
            { lat: 47.5782, lon: 19.0406 },
          ],
        },
        { id: "b2", type: "wall", points: [{ lat: 47.579, lon: 19.041 }] },
      ],
      trackside: [
        {
          id: "t1",
          kind: "unknown",
          capacity: -5,
          points: [
            { lat: 47.578, lon: 19.04 },
            { lat: 47.5781, lon: 19.0405 },
            { lat: 47.5782, lon: 19.041 },
          ],
        },
        { id: "t2", kind: "stand" },
        { id: "t3", kind: "stand", lat: 47.578, lon: 19.04, capacity: 8000 },
      ],
    });

    expect(normalized.barriers).toEqual([
      {
        id: "b1",
        type: "wall",
        points: [
          { lat: 47.578, lon: 19.04 },
          { lat: 47.5782, lon: 19.0406 },
        ],
      },
    ]);
    expect(normalized.trackside).toHaveLength(1);
    expect(normalized.trackside?.[0]).toEqual({
      id: "t1",
      kind: "stand",
      capacity: 0,
      points: [
        { lat: 47.578, lon: 19.04 },
        { lat: 47.5781, lon: 19.0405 },
        { lat: 47.5782, lon: 19.041 },
      ],
    });
  });

  it("accepts polygons with more than three vertices and barrier chains", () => {
    const normalized = normalizeTrackProject({
      name: "P2 polygons",
      closed: false,
      points,
      barriers: [
        {
          id: "b1",
          type: "tecpro",
          points: [
            { lat: 47.578, lon: 19.04 },
            { lat: 47.5781, lon: 19.0405 },
            { lat: 47.5782, lon: 19.041 },
            { lat: 47.5783, lon: 19.0415 },
          ],
        },
      ],
      trackside: [
        {
          id: "t1",
          kind: "stand",
          capacity: 12000,
          points: [
            { lat: 47.5785, lon: 19.042 },
            { lat: 47.5786, lon: 19.0425 },
            { lat: 47.5787, lon: 19.043 },
            { lat: 47.5788, lon: 19.0435 },
            { lat: 47.5789, lon: 19.044 },
          ],
        },
      ],
    });

    expect(normalized.barriers).toHaveLength(1);
    expect(normalized.barriers?.[0]?.points).toHaveLength(4);
    expect(normalized.trackside).toHaveLength(1);
    expect(normalized.trackside?.[0]?.kind).toBe("stand");
    expect(normalized.trackside?.[0]?.capacity).toBe(12000);
    expect(normalized.trackside?.[0]?.points).toHaveLength(5);
  });

  it("keeps manual corner markers and drops invalid ones", () => {
    const normalized = normalizeTrackProject({
      name: "Corners",
      closed: false,
      points,
      corners: [
        { id: "c1", lat: 47.578, lon: 19.04, number: "1", name: "Turn one" },
        { id: "c2", lat: 47.579, lon: 19.041, number: "3a" },
        { id: "c3", lat: 47.58, lon: 19.042, number: "  " },
        { id: "c4", number: "4" },
        { id: "c5", lat: 200, lon: 19.04, number: "5" },
      ],
    });

    expect(normalized.corners).toEqual([
      { id: "c1", lat: 47.578, lon: 19.04, number: "1", name: "Turn one" },
      { id: "c2", lat: 47.579, lon: 19.041, number: "3a" },
      { id: "c3", lat: 47.58, lon: 19.042, number: "3" },
    ]);
  });

  it("migrates legacy single-side run-offs to independent left/right sides", () => {
    const normalized = normalizeTrackProject({
      name: "Runoffs",
      closed: true,
      points,
      runoffs: [
        { id: "r1", type: "gravel", side: "both", startS: 10, endS: 30, widthM: 9 },
        { id: "r2", type: "barrier", side: "right", startS: 40, endS: 50, widthM: 2 },
      ],
    });

    expect(normalized.runoffs?.[0]).toEqual({
      id: "r1",
      startS: 10,
      endS: 30,
      left: { type: "gravel", widthM: 9 },
      right: { type: "gravel", widthM: 9 },
    });
    expect(normalized.runoffs?.[1]?.left).toBeUndefined();
    expect(normalized.runoffs?.[1]?.right).toEqual({ type: "asphalt", widthM: 2 });
  });

  it("keeps only valid adjacent segment overrides", () => {
    const normalized = normalizeTrackProject({
      name: "Segments",
      closed: true,
      points,
      segments: [
        { fromId: "p1", toId: "p2", widthM: 15 },
        { fromId: "p3", toId: "p1", bankingOverrideDeg: 6 },
        { fromId: "p1", toId: "p3", widthM: 11 },
        { fromId: "missing", toId: "p2", widthM: 11 },
        { fromId: "p2", toId: "p3", widthM: 200, surface: "gravel" },
        { fromId: "p1", toId: "p2", widthM: 18 },
      ],
    });

    expect(normalized.segments).toEqual([
      { fromId: "p1", toId: "p2", widthM: 15 },
      { fromId: "p3", toId: "p1", bankingOverrideDeg: 6 },
      { fromId: "p2", toId: "p3", widthM: 60 },
    ]);
  });

  it("migrates a legacy non-UUID project id to a UUID", () => {
    const normalized = normalizeTrackProject({ ...projectPayload(), id: "local" });

    expect(normalized.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );
    expect(normalized.id).not.toBe("local");
  });

  it("keeps an existing UUID project id", () => {
    const id = "0f8fad5b-d9cb-469f-a165-70867728950e";
    const normalized = normalizeTrackProject({ ...projectPayload(), id });

    expect(normalized.id).toBe(id);
  });
});
