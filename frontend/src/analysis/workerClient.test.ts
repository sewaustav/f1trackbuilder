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

import { afterEach, describe, expect, it, vi } from "vitest";

import { analysisInputFromState, type AnalysisSource } from "./input";
import { analyzeAsync } from "./workerClient";
import { DEFAULT_CAR, DEFAULT_LINE_SETTINGS, type TrackPoint } from "../model/types";

function point(id: string, lon: number): TrackPoint {
  return {
    id,
    lat: 47.57,
    lon,
    type: "smooth",
    eleMode: "terrain",
    eleManual: null,
    bankingDeg: 0,
    widthM: 12,
    locked: false,
  };
}

const state: AnalysisSource = {
  points: [point("p1", 19.04), point("p2", 19.05)],
  closed: false,
  car: DEFAULT_CAR,
  terrainSamples: [],
  startS: null,
  finishS: null,
  kerbs: [],
  runoffs: [],
  structures: [],
  segments: [],
  lineSettings: DEFAULT_LINE_SETTINGS,
};

describe("analyzeAsync", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("computes on the main thread when Worker is unavailable", async () => {
    vi.stubGlobal("Worker", undefined);

    const analysis = await analyzeAsync(analysisInputFromState(state));

    expect(analysis.profile.lengthM).toBeGreaterThan(0);
    expect(analysis.speedKph.length).toBeGreaterThan(0);
  });
});
