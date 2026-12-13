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
  DEFAULT_CAR,
  DEFAULT_LINE_SETTINGS,
  DEFAULT_PIT_LANE,
} from "../model/types";
import type { TrackPoint } from "../model/types";
import { projectContentChanged, type ProjectContent } from "./projectContent";

function point(id: string): TrackPoint {
  return {
    id,
    lat: 47.5,
    lon: 19,
    type: "smooth",
    eleMode: "terrain",
    eleManual: 0,
    bankingDeg: 0,
    widthM: 12,
    locked: false,
  };
}

function base(): ProjectContent {
  return {
    name: "Track",
    points: [point("p1"), point("p2")],
    closed: false,
    startS: null,
    finishS: null,
    kerbs: [],
    runoffs: [],
    structures: [],
    segments: [],
    barriers: [],
    trackside: [],
    corners: [],
    pitLane: { ...DEFAULT_PIT_LANE, points: [] },
    car: { ...DEFAULT_CAR },
    lineSettings: { ...DEFAULT_LINE_SETTINGS },
  };
}

describe("projectContentChanged", () => {
  it("returns false when no field reference changed", () => {
    const previous = base();
    const current = { ...previous };

    expect(projectContentChanged(current, previous)).toBe(false);
  });

  it("detects manual corner edits", () => {
    const previous = base();
    const current = {
      ...previous,
      corners: [{ id: "c1", lat: 47.5, lon: 19, number: "1" }],
    };

    expect(projectContentChanged(current, previous)).toBe(true);
  });

  it("detects changes in every persisted section", () => {
    const mutations: Array<(project: ProjectContent) => ProjectContent> = [
      (p) => ({ ...p, name: "Other" }),
      (p) => ({ ...p, points: [point("p1"), point("p2"), point("p3")] }),
      (p) => ({ ...p, closed: true }),
      (p) => ({ ...p, startS: 10 }),
      (p) => ({ ...p, finishS: 20 }),
      (p) => ({ ...p, kerbs: [{ id: "k1", type: "painted", side: "right", startS: 0, endS: 10 }] }),
      (p) => ({ ...p, runoffs: [{ id: "r1", startS: 0, endS: 10 }] }),
      (p) => ({ ...p, structures: [{ id: "s1", kind: "bridge", startS: 0, endS: 10, clearanceM: 6 }] }),
      (p) => ({
        ...p,
        segments: [{ fromId: "p1", toId: "p2", widthM: 14 }],
      }),
      (p) => ({
        ...p,
        barriers: [
          {
            id: "b1",
            type: "wall",
            points: [
              { lat: 47.5, lon: 19 },
              { lat: 47.501, lon: 19.001 },
            ],
          },
        ],
      }),
      (p) => ({
        ...p,
        trackside: [
          {
            id: "t1",
            kind: "stand",
            points: [
              { lat: 47.5, lon: 19 },
              { lat: 47.501, lon: 19.001 },
              { lat: 47.502, lon: 19.002 },
            ],
          },
        ],
      }),
      (p) => ({ ...p, corners: [{ id: "c1", lat: 47.5, lon: 19, number: "3a" }] }),
      (p) => ({
        ...p,
        pitLane: {
          ...p.pitLane,
          points: [
            { id: "pp1", lat: 47.5, lon: 19 },
            { id: "pp2", lat: 47.501, lon: 19.001 },
          ],
        },
      }),
      (p) => ({ ...p, car: { ...p.car, mu: 1.9 } }),
      (p) => ({ ...p, lineSettings: { ...p.lineSettings, seed: 9 } }),
    ];

    for (const mutate of mutations) {
      expect(projectContentChanged(mutate(base()), base())).toBe(true);
    }
  });
});
