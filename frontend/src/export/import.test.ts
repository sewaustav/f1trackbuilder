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
    runoffs: [{ id: "r1", type: "gravel", side: "left", startS: 60, endS: 70, widthM: 8 }],
    structures: [{ id: "s1", kind: "bridge", startS: 80, endS: 90, clearanceM: 12 }],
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
    expect(result.project.runoffs?.[0].widthM).toBe(8);
    expect(result.project.structures?.[0].kind).toBe("bridge");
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

  it("keeps design-time barriers and trackside objects on the normalized project", () => {
    const normalized = normalizeTrackProject({
      name: "P2",
      closed: true,
      points,
      barriers: [
        { id: "b1", type: "wall", s: 12 },
        { id: "b2", type: "tp", s: 34.5 },
      ],
      trackside: [
        { id: "t1", kind: "stand", s: 45, capacity: 8000 },
        { id: "t2", kind: "building", lat: 47.5785, lon: 19.042 },
      ],
    });

    expect(normalized.barriers).toEqual([
      { id: "b1", type: "wall", s: 12 },
      { id: "b2", type: "tp", s: 34.5 },
    ]);
    expect(normalized.trackside).toHaveLength(2);
    expect(normalized.trackside?.[0]).toEqual({
      id: "t1",
      kind: "stand",
      s: 45,
      capacity: 8000,
    });
    expect(normalized.trackside?.[1]?.lat).toBe(47.5785);
    expect(normalized.trackside?.[1]?.lon).toBe(19.042);
  });

  it("falls back to safe defaults for invalid barriers", () => {
    const normalized = normalizeTrackProject({
      name: "P2 invalid",
      closed: false,
      points,
      barriers: [{ id: "b1", type: "mystery", s: -3 }],
      trackside: [{ id: "t1", kind: "unknown", capacity: -5 }],
    });

    expect(normalized.barriers).toEqual([{ id: expect.any(String), type: "wall", s: 0 }]);
    expect(normalized.trackside?.[0]?.kind).toBe("stand");
    expect(normalized.trackside?.[0]?.capacity).toBe(0);
  });
});
