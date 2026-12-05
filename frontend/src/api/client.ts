const API_BASE = (import.meta.env.VITE_API_BASE_URL ?? "http://localhost:8080").replace(/\/$/, "");

export interface HealthResponse {
  status: string;
  database: string;
  uptime: string;
}

export async function getHealth(): Promise<HealthResponse> {
  const res = await fetch(`${API_BASE}/api/v1/health`);
  if (!res.ok) throw new Error(`health: ${res.status}`);
  return (await res.json()) as HealthResponse;
}

export interface ElevationPoint {
  lat: number;
  lon: number;
}

export async function getElevations(points: ElevationPoint[]): Promise<number[]> {
  const res = await fetch(`${API_BASE}/api/v1/elevation/batch`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ points }),
  });
  if (!res.ok) throw new Error(`elevation: ${res.status}`);
  const data = (await res.json()) as { elevations: number[] };
  return data.elevations;
}

export { API_BASE };
