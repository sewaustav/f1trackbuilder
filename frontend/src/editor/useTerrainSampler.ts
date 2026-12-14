import { useEffect, useMemo } from "react";

import { getElevations } from "../api/client";
import { buildTerrainQuery, terrainSignature } from "../analysis/terrain";
import { useProjectStore } from "./store";

const CHUNK = 400;
const DEBOUNCE_MS = 550;

async function fetchElevations(
  points: { lat: number; lon: number }[],
): Promise<number[]> {
  const out: number[] = [];
  for (let i = 0; i < points.length; i += CHUNK) {
    const slice = points.slice(i, i + CHUNK);
    const elevations = await getElevations(slice);
    out.push(...elevations);
  }
  return out;
}

/**
 * Samples DEM tiles from the backend whenever the centerline changes.
 * Debounced so dragging points does not spam the elevation API.
 */
export function useTerrainSampler() {
  const points = useProjectStore((s) => s.points);
  const closed = useProjectStore((s) => s.closed);
  const setTerrain = useProjectStore((s) => s.setTerrain);
  const nonce = useProjectStore((s) => s.terrainNonce);
  const signature = useMemo(() => terrainSignature(points, closed), [points, closed]);

  useEffect(() => {
    if (points.length < 2) {
      setTerrain({
        terrainSamples: [],
        terrainStatus: "idle",
        terrainError: null,
        terrainSignature: null,
      });
      return;
    }

    const current = useProjectStore.getState();
    if (current.terrainSignature === signature && current.terrainStatus === "ready") {
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setTerrain({ terrainStatus: "loading", terrainError: null });
      try {
        const query = buildTerrainQuery(points, closed);
        const elevations = await fetchElevations(query);
        if (cancelled) return;
        setTerrain({
          terrainSamples: query.map((q, i) => ({
            s: q.s,
            lat: q.lat,
            lon: q.lon,
            ele: elevations[i] ?? 0,
          })),
          terrainStatus: "ready",
          terrainError: null,
          terrainSignature: signature,
        });
      } catch (error) {
        if (cancelled) return;
        setTerrain({
          terrainStatus: "error",
          terrainError: error instanceof Error ? error.message : String(error),
        });
      }
    }, DEBOUNCE_MS);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [points, closed, signature, setTerrain, nonce]);
}
