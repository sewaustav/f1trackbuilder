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
