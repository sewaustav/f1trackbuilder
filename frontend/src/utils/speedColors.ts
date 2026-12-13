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

/**
 * Shared speed scale for the racing line, the map legend and telemetry.
 *
 * Breakpoints are intentionally biased towards the lower half of an F1 speed
 * range: heavy braking zones and slow corners should read red/orange, while
 * only genuinely fast sections become green. The calibrated speed model runs
 * quicker than the old constant-grip model, so the warm stops were moved up
 * to keep braking zones from looking green/yellow.
 */
export interface SpeedColorStop {
  speed: number;
  color: string;
}

export const SPEED_COLOR_STOPS: SpeedColorStop[] = [
  { speed: 60, color: "#ef4444" },
  { speed: 115, color: "#f97316" },
  { speed: 170, color: "#facc15" },
  { speed: 225, color: "#84cc16" },
  { speed: 275, color: "#22c55e" },
];

/** CSS gradient covering the full speed scale, used by legends. */
export function speedGradientCss(): string {
  const first = SPEED_COLOR_STOPS[0].speed;
  const last = SPEED_COLOR_STOPS[SPEED_COLOR_STOPS.length - 1].speed;
  const span = Math.max(1, last - first);
  const stops = SPEED_COLOR_STOPS.map((stop) => {
    const offset = ((stop.speed - first) / span) * 100;
    return `${stop.color} ${offset.toFixed(1)}%`;
  });
  return `linear-gradient(90deg, ${stops.join(", ")})`;
}

function parseHex(hex: string): [number, number, number] {
  const value = hex.replace("#", "");
  return [
    parseInt(value.slice(0, 2), 16),
    parseInt(value.slice(2, 4), 16),
    parseInt(value.slice(4, 6), 16),
  ];
}

/** Interpolated colour for a speed in km/h, matching the map expression. */
export function speedColorHex(kph: number): string {
  const first = SPEED_COLOR_STOPS[0];
  const last = SPEED_COLOR_STOPS[SPEED_COLOR_STOPS.length - 1];
  if (kph <= first.speed) return first.color;
  if (kph >= last.speed) return last.color;

  for (let i = 0; i < SPEED_COLOR_STOPS.length - 1; i++) {
    const a = SPEED_COLOR_STOPS[i];
    const b = SPEED_COLOR_STOPS[i + 1];
    if (kph <= b.speed) {
      const t = (kph - a.speed) / Math.max(1e-6, b.speed - a.speed);
      const ca = parseHex(a.color);
      const cb = parseHex(b.color);
      const channel = (x: number, y: number) => Math.round(x + (y - x) * t);
      return `rgb(${channel(ca[0], cb[0])}, ${channel(ca[1], cb[1])}, ${channel(
        ca[2],
        cb[2],
      )})`;
    }
  }
  return last.color;
}
