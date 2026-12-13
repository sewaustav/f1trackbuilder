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

export function formatLength(meters: number): string {
  if (meters >= 1000) return `${(meters / 1000).toFixed(3)} км`;
  return `${Math.round(meters)} м`;
}

export function formatMeters(meters: number, digits = 0): string {
  return `${meters.toFixed(digits)} м`;
}

export function formatSpeed(kph: number): string {
  return `${Math.round(kph)} км/ч`;
}

export function formatLapTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "—";
  const mins = Math.floor(seconds / 60);
  const secs = seconds - mins * 60;
  if (mins === 0) return `${secs.toFixed(2)} с`;
  return `${mins}:${secs.toFixed(2).padStart(5, "0")}`;
}

export function formatPercent(value: number, digits = 1): string {
  return `${value.toFixed(digits)}%`;
}
