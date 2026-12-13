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

import { useAnalysisStore } from "../analysis/analysisStore";
import { useTrackAnalysis } from "../analysis/useTrackAnalysis";
import { useProjectStore } from "../editor/store";
import type { Tool } from "../model/types";
import { formatLapTime, formatLength } from "../utils/format";

const TOOL_HINTS: Record<Tool, string> = {
  draw: "Клик — поставить точку. Backspace — убрать последнюю. Трасса замыкается отдельным инструментом.",
  select: "Клик по точке — выбрать, тяни — двигать. Стрелки — точная подстройка (Shift ×10).",
  insert: "Клик по линии — вставить контрольную точку в готовую трассу.",
  start: "Клик по замкнутой трассе — поставить линию СТАРТА.",
  finish: "Клик по замкнутой трассе — поставить линию ФИНИША отдельно от старта.",
  kerb: "Два клика по трассе задают начало и конец поребрика; сторона берётся из первого клика. Все типы — в меню слева.",
  runoff: "Два клика по трассе задают зону вылета. Тип и ширина выбираются в меню и инспекторе.",
  structure: "Два клика по трассе создают мост или тоннель — так трасса может пересекать саму себя.",
  pit: "Клики добавляют точки линии пит-лейна. Переключи инструмент, чтобы закончить.",
  pitLimit: "Клик по линии пит-лейна ставит точку начала лимитатора скорости.",
  close: "Клик по первой зелёной точке — замкнуть трассу.",
  barrier:
    "Клики продолжают цепочку барьера; Enter или «Завершить» фиксирует её. Тип выбирается в профиле.",
  trackside:
    "Клики добавляют вершины объекта (3+). Замкни контур кликом по первой вершине или Enter. Трибуны и GA получают вместимость.",
  corner:
    "Клик по карте — поставить маркер поворота. Номер и название задаются в инспекторе, Enter не нужен: каждый клик добавляет новый маркер.",
};

const KEY_HINTS: Array<[string, string]> = [
  ["V", "выбор"],
  ["D", "рисовать"],
  ["I", "вставить"],
  ["K", "поребрик"],
  ["O", "вылет"],
  ["T", "мост"],
  ["L", "пит"],
  ["M", "лимитатор"],
  ["S/G", "старт/финиш"],
  ["C", "замкнуть"],
  ["N", "барьер"],
  ["J", "инфраструктура"],
  ["A", "поворот"],
  ["P", "профили"],
  ["B", "свойства"],
];

export function StatusBar() {
  const points = useProjectStore((s) => s.points);
  const closed = useProjectStore((s) => s.closed);
  const startS = useProjectStore((s) => s.startS);
  const finishS = useProjectStore((s) => s.finishS);
  const kerbs = useProjectStore((s) => s.kerbs);
  const runoffs = useProjectStore((s) => s.runoffs);
  const structures = useProjectStore((s) => s.structures);
  const corners = useProjectStore((s) => s.corners);
  const pitPoints = useProjectStore((s) => s.pitLane.points);
  const tool = useProjectStore((s) => s.tool);
  const analysis = useTrackAnalysis();
  const computing = useAnalysisStore((s) => s.status === "computing");
  const cornerCount =
    corners.length > 0 ? corners.length : analysis.corners.length;

  return (
    <footer className="status-bar">
      <div className="status-metrics">
        <span>
          <b>{formatLength(analysis.profile.lengthM)}</b>
        </span>
        <span>{points.length} точек</span>
        <span className={closed ? "status-closed" : "status-open"}>
          {closed ? "круг замкнут" : "круг открыт"}
        </span>
        {points.length >= 2 ? (
          <>
            <span>
              {closed ? "круг" : "проезд"} <b>{formatLapTime(analysis.lapTimeS)}</b>
            </span>
            <span>
              макс. <b>{Math.round(analysis.topSpeedKph)} км/ч</b>
            </span>
          </>
        ) : null}
        {kerbs.length > 0 ? <span>поребрики {kerbs.length}</span> : null}
        {runoffs.length > 0 ? <span>вылеты {runoffs.length}</span> : null}
        {structures.length > 0 ? <span>сооружения {structures.length}</span> : null}
        {cornerCount > 0 ? <span>повороты {cornerCount}</span> : null}
        {pitPoints.length > 0 ? <span>пит {pitPoints.length} т.</span> : null}
        {computing ? <span className="status-computing">анализ…</span> : null}
        {closed && startS !== null ? (
          <span>
            старт <b>{Math.round(startS)} м</b>
          </span>
        ) : null}
        {closed && finishS !== null && finishS !== startS ? (
          <span>
            финиш <b>{Math.round(finishS)} м</b>
          </span>
        ) : null}
      </div>
      <div className="status-hint">{TOOL_HINTS[tool]}</div>
      <div className="status-keys">
        {KEY_HINTS.map(([key, label]) => (
          <span className="status-key" key={key}>
            <kbd>{key}</kbd> {label}
          </span>
        ))}
      </div>
    </footer>
  );
}
