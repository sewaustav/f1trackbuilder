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

import { useMemo, useState } from "react";

import { buildDisplayCorners, type DisplayCorner } from "../analysis/corners";
import { useTrackAnalysis } from "../analysis/useTrackAnalysis";
import { useUiStore } from "../app/uiStore";
import { useProjectStore } from "../editor/store";
import { getMap } from "../map/mapRef";

interface CornerPanelProps {
  listsCollapsed: boolean;
}

export function CornerPanel({ listsCollapsed }: CornerPanelProps) {
  const analysis = useTrackAnalysis();
  const points = useProjectStore((s) => s.points);
  const markers = useProjectStore((s) => s.corners);
  const selectedCornerId = useProjectStore((s) => s.selectedCornerId);
  const tool = useProjectStore((s) => s.tool);
  const setTool = useProjectStore((s) => s.setTool);
  const selectPoint = useProjectStore((s) => s.selectPoint);
  const selectCorner = useProjectStore((s) => s.selectCorner);
  const updateCorner = useProjectStore((s) => s.updateCorner);
  const deleteCorner = useProjectStore((s) => s.deleteCorner);
  const cornerNumber = useUiStore((s) => s.cornerNumber);
  const setCornerNumber = useUiStore((s) => s.setCornerNumber);
  const cornerName = useUiStore((s) => s.cornerName);
  const setCornerName = useUiStore((s) => s.setCornerName);
  const showNotice = useUiStore((s) => s.showNotice);
  const [showAuto, setShowAuto] = useState(false);

  const manualMode = markers.length > 0;
  const display = useMemo(
    () => buildDisplayCorners(analysis, markers),
    [analysis, markers],
  );

  const focusAuto = (apexS: number) => {
    let bestIndex = 0;
    let bestDistance = Infinity;
    analysis.profile.controlS.forEach((s, i) => {
      const d = Math.abs(s - apexS);
      if (d < bestDistance) {
        bestDistance = d;
        bestIndex = i;
      }
    });
    const target = points[bestIndex];
    if (!target) return;
    selectPoint(target.id);
    getMap()?.easeTo({ center: [target.lon, target.lat], duration: 450 });
  };

  const focusCorner = (corner: DisplayCorner) => {
    if (corner.manual && corner.id) {
      const marker = markers.find((item) => item.id === corner.id);
      if (!marker) return;
      selectCorner(marker.id);
      selectPoint(null);
      getMap()?.easeTo({ center: [marker.lon, marker.lat], duration: 450 });
      return;
    }
    focusAuto(corner.apexS);
  };

  const startCornerPlacement = () => {
    setTool("corner");
    showNotice(
      "Клик по трассе ставит маркер на осевую, клик рядом — свободно. Номер и название можно задать заранее или после.",
    );
  };

  return (
    <section className="panel-section">
      <h2 className="panel-title">
        Повороты · {display.length}
        {manualMode ? " · вручную" : display.length > 0 ? " · авто" : ""}
      </h2>
      <div className="panel-body corner-panel">
        <div className="corner-fields">
          <label className="field">
            <span className="field-label">Номер</span>
            <input
              type="text"
              value={cornerNumber}
              placeholder="авто"
              onChange={(e) => setCornerNumber(e.target.value)}
            />
          </label>
          <label className="field">
            <span className="field-label">Название</span>
            <input
              type="text"
              value={cornerName}
              placeholder="необязательно"
              onChange={(e) => setCornerName(e.target.value)}
            />
          </label>
        </div>
        <button
          type="button"
          className={`ghost-button place-button${tool === "corner" ? " active" : ""}`}
          onClick={startCornerPlacement}
          disabled={points.length < 2}
        >
          {tool === "corner" ? "Кликай по карте…" : "Добавить поворот на карту"}
        </button>
        <p className="panel-hint">
          {manualMode
            ? "Ручные маркеры заменяют автоматический список поворотов. Пустой номер подставится по порядку."
            : "Пока показано автоопределение. Поставь маркер вручную, чтобы задать реальную нумерацию."}
        </p>
        {points.length < 2 ? (
          <p className="panel-hint">Сначала нарисуй хотя бы две точки осевой.</p>
        ) : null}

        {manualMode ? (
          listsCollapsed ? (
            <p className="panel-hint">Ручных поворотов: {markers.length}</p>
          ) : (
            <div className="kerb-list">
              {display.map((corner) => (
                <div
                  key={corner.key}
                  className={`kerb-row${selectedCornerId === corner.id ? " selected" : ""}`}
                  onClick={() => focusCorner(corner)}
                  title="Перейти к повороту"
                >
                  <div className="kerb-row-top">
                    <span
                      className="kerb-swatch"
                      style={{ background: "#e10600" }}
                    />
                    <b>
                      T{corner.number}
                      {corner.name ? ` · ${corner.name}` : ""}
                    </b>
                    <span className="kerb-side">{Math.round(corner.lapApexS)} м</span>
                    <button
                      type="button"
                      className="kerb-delete"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (corner.id) deleteCorner(corner.id);
                      }}
                      title="Удалить маркер"
                    >
                      ✕
                    </button>
                  </div>
                  <div
                    className="kerb-row-controls"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <label className="field">
                      <span className="field-label">Номер</span>
                      <input
                        type="text"
                        value={
                          markers.find((marker) => marker.id === corner.id)?.number ?? ""
                        }
                        placeholder={corner.number}
                        onChange={(e) => {
                          if (corner.id)
                            updateCorner(corner.id, { number: e.target.value });
                        }}
                        onBlur={() => {
                          const stored = markers.find(
                            (marker) => marker.id === corner.id,
                          )?.number;
                          if (corner.id && !stored?.trim()) {
                            updateCorner(corner.id, { number: corner.number });
                          }
                        }}
                      />
                    </label>
                    <label className="field">
                      <span className="field-label">Название</span>
                      <input
                        type="text"
                        value={
                          markers.find((marker) => marker.id === corner.id)?.name ?? ""
                        }
                        placeholder="необязательно"
                        onChange={(e) => {
                          if (corner.id)
                            updateCorner(corner.id, {
                              name: e.target.value || undefined,
                            });
                        }}
                      />
                    </label>
                  </div>
                </div>
              ))}
            </div>
          )
        ) : listsCollapsed ? (
          display.length > 0 ? (
            <p className="panel-hint">Поворотов: {display.length}</p>
          ) : null
        ) : display.length === 0 ? (
          <p className="corner-empty">
            Нет зон с радиусом меньше 250 м — трасса читается как плавная.
          </p>
        ) : (
          <div className="corner-list">
            {display.map((corner) => (
              <button
                key={corner.key}
                type="button"
                className="corner-row"
                onClick={() => focusCorner(corner)}
                title="Перейти к повороту"
              >
                <span className={`corner-dir ${corner.direction ?? "right"}`}>
                  {corner.direction === "left" ? "↺" : "↻"}
                </span>
                <span className="corner-name">T{corner.number}</span>
                <span className="corner-meta">
                  R {Math.round(corner.minRadiusM ?? 0)} м
                </span>
                <b className="corner-speed">
                  {Math.round(corner.minSpeedKph ?? 0)} км/ч
                </b>
              </button>
            ))}
          </div>
        )}

        {manualMode && analysis.corners.length > 0 ? (
          <button
            type="button"
            className="ghost-button small corner-auto-toggle"
            onClick={() => setShowAuto((open) => !open)}
          >
            {showAuto
              ? "Скрыть автоопределение"
              : `Автоопределение · ${analysis.corners.length}`}
          </button>
        ) : null}
        {manualMode && showAuto ? (
          <div className="corner-auto-list">
            <p className="panel-hint">Справочный список, не участвует в нумерации:</p>
            <div className="corner-list">
              {analysis.corners.map((corner, index) => (
                <button
                  key={`${corner.apexS}-${index}`}
                  type="button"
                  className="corner-row"
                  onClick={() => focusAuto(corner.apexS)}
                  title="Перейти к автоматически найденному повороту"
                >
                  <span className={`corner-dir ${corner.direction}`}>
                    {corner.direction === "right" ? "↻" : "↺"}
                  </span>
                  <span className="corner-name">T{index + 1}</span>
                  <span className="corner-meta">
                    R {Math.round(corner.minRadiusM)} м
                  </span>
                  <b className="corner-speed">
                    {Math.round(corner.minSpeedKph)} км/ч
                  </b>
                </button>
              ))}
            </div>
          </div>
        ) : null}

        {!manualMode ? (
          <p className="panel-hint">
            Ручная разметка полностью заменит автоопределение после первого
            маркера.
          </p>
        ) : null}
      </div>
    </section>
  );
}
