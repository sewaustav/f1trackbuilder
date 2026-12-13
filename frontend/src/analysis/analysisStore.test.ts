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

import { afterEach, describe, expect, it } from "vitest";

import { EMPTY_ANALYSIS } from "./analyze";
import {
  cacheAnalysis,
  cachedAnalysis,
  clearAnalysisCache,
} from "./analysisStore";

describe("analysis cache", () => {
  afterEach(() => clearAnalysisCache());

  it("returns a stored result", () => {
    cacheAnalysis("a", EMPTY_ANALYSIS);
    expect(cachedAnalysis("a")).toBe(EMPTY_ANALYSIS);
    expect(cachedAnalysis("b")).toBeUndefined();
  });

  it("refreshes the least-recently-used entry on read", () => {
    cacheAnalysis("a", EMPTY_ANALYSIS);
    cacheAnalysis("b", EMPTY_ANALYSIS);
    cacheAnalysis("c", EMPTY_ANALYSIS);
    cacheAnalysis("d", EMPTY_ANALYSIS);

    expect(cachedAnalysis("a")).toBe(EMPTY_ANALYSIS);

    cacheAnalysis("e", EMPTY_ANALYSIS);

    expect(cachedAnalysis("a")).toBe(EMPTY_ANALYSIS);
    expect(cachedAnalysis("b")).toBeUndefined();
    expect(cachedAnalysis("e")).toBe(EMPTY_ANALYSIS);
  });
});
