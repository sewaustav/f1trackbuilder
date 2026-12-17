import { describe, expect, it } from "vitest";

import {
  buildKerbs,
  buildStructures,
  buildTrackPolygon,
  buildTrackSegments,
  type ShapeStation,
} from "./trackShape";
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
    // Proper closed loop: four corners plus the duplicated first station.
    const loop: ShapeStation[] = [
      { lat: 47.57, lon: 19.04 },
      { lat: 47.5701, lon: 19.04 },
      { lat: 47.5701, lon: 19.0401 },
      { lat: 47.57, lon: 19.0401 },
      { lat: 47.57, lon: 19.04 },
    ].map((p, i) => ({
      ...p,
      headingDeg: 0,
      widthM: 12,
      radiusM: 1000,
      gradePct: 0,
      bankingDeg: 0,
      s: i * 10,
      segmentIndex: 0,
    }));
    const collection = buildStructures(
      loop,
      [structure({ startS: 30, endS: 10 })],
      true,
    );

    expect(collection.features).toHaveLength(1);
    // s >= 30 (30, 40) plus s <= 10 (0, 10): stations from both sides of
    // the finish form one ribbon (the duplicated seam station collapses).
    const ring = collection.features[0].geometry.coordinates[0];
    expect(ring.length).toBeGreaterThanOrEqual(6);
    expect(ring[0]).toEqual(ring[ring.length - 1]);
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

const DEG = Math.PI / 180;

/** Stations along a circular arc of the given radius (tight hairpin). */
function arcStations(radiusM: number, widthM: number): ShapeStation[] {
  const lat0 = 47.57;
  const lon0 = 19.04;
  const kx = 111320 * Math.cos(lat0 * DEG);
  const out: ShapeStation[] = [];
  for (let aDeg = -90; aDeg <= 90; aDeg += 6) {
    const a = aDeg * DEG;
    const east = radiusM * Math.sin(a);
    const north = radiusM * (1 - Math.cos(a));
    out.push({
      lat: lat0 + north / 110540,
      lon: lon0 + east / kx,
      headingDeg: (Math.atan2(Math.cos(a), Math.sin(a)) * 180) / Math.PI,
      widthM,
      radiusM,
      gradePct: 0,
      bankingDeg: 0,
      s: radiusM * (a + Math.PI / 2),
      segmentIndex: 0,
    });
  }
  return out;
}

function ringSelfIntersects(ring: [number, number][]): boolean {
  const pts =
    ring.length > 1 &&
    ring[0][0] === ring[ring.length - 1][0] &&
    ring[0][1] === ring[ring.length - 1][1]
      ? ring.slice(0, -1)
      : ring;
  const orient = (
    a: [number, number],
    b: [number, number],
    c: [number, number],
  ) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const proper = (
    p1: [number, number],
    p2: [number, number],
    p3: [number, number],
    p4: [number, number],
  ) =>
    orient(p1, p2, p3) * orient(p1, p2, p4) < 0 &&
    orient(p3, p4, p1) * orient(p3, p4, p2) < 0;
  const m = pts.length;
  for (let i = 0; i < m; i++) {
    for (let j = i + 1; j < m; j++) {
      if (j === i + 1 || (i === 0 && j === m - 1)) continue;
      if (
        proper(
          pts[i],
          pts[(i + 1) % m],
          pts[j],
          pts[(j + 1) % m],
        )
      ) {
        return true;
      }
    }
  }
  return false;
}

describe("ribbons at tight corners", () => {
  // Geometry radius 12 m with half width 10 m, but the profile radiusM
  // field reads 6 m (a spline kink concentrates curvature in one sample,
  // as at Austin T12). The old radius-capped miter pinched the ribbon to
  // 0.85 * 6 m half width and spiked on the inside edge.
  const tight = arcStations(12, 20).map((st) => ({ ...st, radiusM: 6 }));

  it("keeps the track polygon simple", () => {
    const ring = buildTrackPolygon(tight, false);
    expect(ring.length).toBeGreaterThan(10);
    expect(ringSelfIntersects(ring)).toBe(false);
  });

  it("shares exact corners between adjacent segment quads", () => {
    const segments = buildTrackSegments(tight, false).features;
    expect(segments.length).toBe(tight.length - 1);
    for (let i = 0; i < segments.length - 1; i++) {
      const cur = segments[i].geometry.coordinates[0];
      const next = segments[i + 1].geometry.coordinates[0];
      // [eaR, ebR, ebL, eaL, eaR]
      expect(next[0]).toEqual(cur[1]);
      expect(next[3]).toEqual(cur[2]);
    }
  });

  it("keeps kerb ribbons simple on the inside of the corner", () => {
    const totalS = tight[tight.length - 1].s;
    for (const side of ["left", "right"] as const) {
      const kerbs = buildKerbs(
        tight,
        [{ id: "k1", type: "standard", side, startS: 0, endS: totalS }],
        false,
      ).features;
      expect(kerbs).toHaveLength(1);
      expect(
        ringSelfIntersects(kerbs[0].geometry.coordinates[0] as [number, number][]),
      ).toBe(false);
    }
  });
});
