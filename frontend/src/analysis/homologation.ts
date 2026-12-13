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

import type { TrackAnalysis } from "./analyze";
import {
  MAX_REALISTIC_BANKING_DEG,
  MAX_REALISTIC_GRADE_PCT,
} from "./validation";
import type {
  PitLane,
  TrackPoint,
  TrackStructure,
} from "../model/types";

export const FIA_GRADE_WARN_PCT = 10;
export const FIA_BANKING_WARN_DEG = 15;
export const FIA_ELEVATION_WARN_M = 100;
export const FIA_ELEVATION_FAIL_M = 200;

/** FIA circuit grades. Kept as a string union so it can be extended later. */
export type FiaGrade = "1" | "2" | "3" | "T1" | "T2";

export type HomologationStatus = "pass" | "warn" | "fail";

export interface HomologationCheck {
  id: string;
  title: string;
  status: HomologationStatus;
  detail: string;
}

export interface HomologationReport {
  /** Provisional grade from the checks below; the final grade needs the full FIA rule set. */
  provisionalGrade: FiaGrade | null;
  checks: HomologationCheck[];
  pass: number;
  warn: number;
  fail: number;
}

export interface HomologationInput {
  closed: boolean;
  points: TrackPoint[];
  structures: TrackStructure[];
  pitLane: PitLane;
}

function minWidthM(analysis: TrackAnalysis): number {
  let min = Infinity;
  for (const station of analysis.profile.stations) {
    min = Math.min(min, station.widthM);
  }
  return Number.isFinite(min) ? min : 0;
}

/**
 * First pass of an FIA-grade checker. It intentionally produces a provisional
 * result: the interfaces and check list are the extension point for the full
 * homologation rule set (kerb radii, run-off depth, barriers, paddock, etc.).
 */
export function runHomologation(
  input: HomologationInput,
  analysis: TrackAnalysis,
): HomologationReport {
  const checks: HomologationCheck[] = [];
  const lengthM = analysis.profile.lengthM;
  const widthM = minWidthM(analysis);
  const uncovered = analysis.crossings.filter((crossing) => !crossing.covered).length;
  const pitLength = input.pitLane.points.length;

  checks.push({
    id: "closed-circuit",
    title: "Замкнутый круг",
    status: input.closed ? "pass" : "fail",
    detail: input.closed ? "Трасса замкнута" : "Для омологации нужен замкнутый круг",
  });

  checks.push({
    id: "length",
    title: "Длина круга",
    status: lengthM >= 3500 ? "pass" : lengthM >= 2500 ? "warn" : "fail",
    detail: `${Math.round(lengthM)} м (ориентир Grade 1 — от 3500 м)`,
  });

  checks.push({
    id: "width",
    title: "Минимальная ширина",
    status: widthM >= 12 ? "pass" : widthM >= 10 ? "warn" : "fail",
    detail: `${widthM.toFixed(1)} м (ориентир Grade 1 — от 12 м)`,
  });

  const elevationRangeM = analysis.profile.maxEle - analysis.profile.minEle;
  checks.push({
    id: "elevation-range",
    title: "Перепад высот",
    status:
      elevationRangeM > FIA_ELEVATION_FAIL_M
        ? "fail"
        : elevationRangeM > FIA_ELEVATION_WARN_M
          ? "warn"
          : "pass",
    detail: `${Math.round(elevationRangeM)} м за круг (комфортно до ${FIA_ELEVATION_WARN_M} м, предел ${FIA_ELEVATION_FAIL_M} м)`,
  });

  checks.push({
    id: "grade",
    title: "Продольный уклон",
    status:
      analysis.profile.maxGradePct > MAX_REALISTIC_GRADE_PCT
        ? "fail"
        : analysis.profile.maxGradePct > FIA_GRADE_WARN_PCT
          ? "warn"
          : "pass",
    detail: `${analysis.profile.maxGradePct.toFixed(1)}% (комфортно до ${FIA_GRADE_WARN_PCT}%, предел ${MAX_REALISTIC_GRADE_PCT}%)`,
  });

  checks.push({
    id: "banking",
    title: "Бэнкинг",
    status:
      analysis.profile.maxBankingDeg > MAX_REALISTIC_BANKING_DEG
        ? "fail"
        : analysis.profile.maxBankingDeg > FIA_BANKING_WARN_DEG
          ? "warn"
          : "pass",
    detail: `${analysis.profile.maxBankingDeg.toFixed(1)}° (комфортно до ${FIA_BANKING_WARN_DEG}°, предел ${MAX_REALISTIC_BANKING_DEG}°)`,
  });

  checks.push({
    id: "crossings",
    title: "Пересечения трассы",
    status: uncovered === 0 ? "pass" : "fail",
    detail:
      uncovered === 0
        ? `Все пересечения закрыты (${analysis.crossings.length})`
        : `${uncovered} пересечений без моста или тоннеля`,
  });

  checks.push({
    id: "runoff",
    title: "Зоны вылета",
    status: analysis.profile.stations.length === 0 ? "warn" : "pass",
    detail: "Базовая проверка наличия; расширенные нормы — в следующей итерации",
  });

  checks.push({
    id: "pit-lane",
    title: "Пит-лейн и лимитатор",
    status:
      pitLength >= 2 && input.pitLane.limiterStartM !== null
        ? "pass"
        : pitLength >= 2
          ? "warn"
          : "fail",
    detail:
      pitLength >= 2
        ? input.pitLane.limiterStartM !== null
          ? `Лимитатор на ${Math.round(input.pitLane.limiterStartM)} м`
          : "Пит-лейн есть, но лимитатор не задан"
        : "Пит-лейн не задан",
  });

  const pass = checks.filter((check) => check.status === "pass").length;
  const warn = checks.filter((check) => check.status === "warn").length;
  const fail = checks.filter((check) => check.status === "fail").length;

  let provisionalGrade: FiaGrade | null = null;
  if (fail === 0) {
    if (lengthM >= 3500 && widthM >= 12) provisionalGrade = "1";
    else if (lengthM >= 3000 && widthM >= 10) provisionalGrade = "2";
    else provisionalGrade = "3";
  }

  return { provisionalGrade, checks, pass, warn, fail };
}
