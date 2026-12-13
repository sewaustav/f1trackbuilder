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

import { useEffect, useMemo, useState } from "react";

import { absoluteDistanceS } from "../analysis/analyze";
import { useTrackAnalysis } from "../analysis/useTrackAnalysis";
import type { TrackProfile } from "../analysis/profile";
import { terrainSignature } from "../analysis/terrain";
import { useUiStore } from "../app/uiStore";
import { useProjectStore } from "../editor/store";
import { getMap } from "../map/mapRef";
import { RACING_LINE_MODES, type RacingLineMode } from "../model/types";
import { formatLapTime, formatLength, formatPercent } from "../utils/format";
import { BarrierPlacementSection, TracksidePlacementSection } from "./PlacementPanel";
import { ProfileChart } from "./ProfileChart";
import { TelemetryPanel } from "./TelemetryPanel";

function extents(values: number[]): [number, number] {
  if (values.length === 0) return [0, 0];
  let min = Infinity;
  let max = -Infinity;
  for (const v of values) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  return [min, max];
}

/** Nearest sampled station to a distance; stations are sorted by `s`. */
function stationAtS(stations: TrackProfile["stations"], s: number) {
  if (stations.length === 0) return null;
  let lo = 0;
  let hi = stations.length - 1;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (stations[mid].s < s) lo = mid + 1;
    else hi = mid;
  }
  let best = stations[lo];
  if (lo > 0 && Math.abs(stations[lo - 1].s - s) <= Math.abs(best.s - s)) {
    best = stations[lo - 1];
  }
  return best;
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="profile-stat">
      <span className="profile-stat-label">{label}</span>
      <b className="profile-stat-value">{value}</b>
    </div>
  );
}

export function ProfilePanel() {
  const analysis = useTrackAnalysis();
  const points = useProjectStore((s) => s.points);
  const manualCorners = useProjectStore((s) => s.corners);
  const closed = useProjectStore((s) => s.closed);
  const startS = useProjectStore((s) => s.startS);
  const selectedPointId = useProjectStore((s) => s.selectedPointId);
  const terrainStatus = useProjectStore((s) => s.terrainStatus);
  const terrainError = useProjectStore((s) => s.terrainError);
  const terrainSig = useProjectStore((s) => s.terrainSignature);
  const pushHistory = useProjectStore((s) => s.pushHistory);
  const patchPoint = useProjectStore((s) => s.patchPoint);
  const selectPoint = useProjectStore((s) => s.selectPoint);
  const insertPoint = useProjectStore((s) => s.insertPoint);
  const requestTerrain = useProjectStore((s) => s.requestTerrain);
  const lineSettings = useProjectStore((s) => s.lineSettings);
  const updateLineSettings = useProjectStore((s) => s.updateLineSettings);
  const recalculateLine = useProjectStore((s) => s.recalculateLine);
  const showRacingLine = useUiStore((s) => s.showRacingLine);
  const toggleRacingLine = useUiStore((s) => s.toggleRacingLine);
  const showNotice = useUiStore((s) => s.showNotice);
  const showElevation = useUiStore((s) => s.showElevation);
  const toggleElevation = useUiStore((s) => s.toggleElevation);
  const showBanking = useUiStore((s) => s.showBanking);
  const toggleBanking = useUiStore((s) => s.toggleBanking);
  const toggleBottomPanel = useUiStore((s) => s.toggleBottomPanel);
  const telemetryOpen = useUiStore((s) => s.telemetryOpen);
  const openTelemetry = useUiStore((s) => s.openTelemetry);
  const setProfileHover = useUiStore((s) => s.setProfileHover);
  const [placementOpen, setPlacementOpen] = useState(false);

  const signature = useMemo(() => terrainSignature(points, closed), [points, closed]);
  const stale = terrainStatus === "ready" && terrainSig !== signature;

  useEffect(() => () => setProfileHover(null), [setProfileHover]);

  const { profile } = analysis;

  const focusMapAtS = (s: number) => {
    const station = stationAtS(profile.stations, s);
    if (station) {
      getMap()?.easeTo({ center: [station.lon, station.lat], duration: 450 });
    }
  };

  const handleSelectNode = (id: string) => {
    selectPoint(id);
    const index = points.findIndex((point) => point.id === id);
    const stationS = index >= 0 ? profile.controlS[index] : undefined;
    if (stationS !== undefined && Number.isFinite(stationS)) {
      focusMapAtS(stationS);
    }
  };

  const handleHoverS = (s: number | null) => {
    const station = s === null ? null : stationAtS(profile.stations, s);
    setProfileHover(station ? { lat: station.lat, lon: station.lon } : null);
  };

  // The speed chart is drawn from the start line, so its hover distance is a
  // lap distance; convert it back to absolute profile distance for the map.
  const handleHoverLapS = (lapS: number | null) => {
    if (lapS === null || !closed) {
      handleHoverS(lapS);
      return;
    }
    handleHoverS(
      absoluteDistanceS(lapS, analysis.lapOriginS ?? 0, profile.lengthM),
    );
  };

  const addProfileNode = (
    s: number,
    patch: { eleMode: "manual"; eleManual: number } | { bankingDeg: number },
  ) => {
    const station = stationAtS(profile.stations, s);
    if (!station) return;
    const id = insertPoint(station.lat, station.lon, patch);
    if (id === null) {
      showNotice("Не удалось добавить точку профиля");
      return;
    }
    setProfileHover(null);
  };

  const elevationValues = profile.stations.map((s) => s.ele);
  const [rawEMin, rawEMax] = extents(elevationValues);
  const ePad = Math.max(5, (rawEMax - rawEMin) * 0.18);
  const eMin = rawEMin - ePad;
  const eMax = rawEMax + ePad;

  const [rawBMin, rawBMax] = extents(points.map((p) => p.bankingDeg));
  const bPad = Math.max(3, (rawBMax - rawBMin) * 0.25);
  const bMin = rawBMin - bPad;
  const bMax = rawBMax + bPad;

  const [rawSMin, rawSMax] = extents(analysis.speedKph);
  const sMin = Math.max(0, rawSMin - 12);
  const sMax = Math.max(sMin + 20, rawSMax + 12);

  const elevationNodes = points.map((p, i) => ({
    id: p.id,
    s: profile.controlS[i] ?? 0,
    value: profile.controlEle[i] ?? 0,
  }));
  const bankingNodes = points.map((p, i) => ({
    id: p.id,
    s: profile.controlS[i] ?? 0,
    value: p.bankingDeg,
  }));

  const terrainLabel =
    terrainStatus === "loading"
      ? "Загрузка рельефа…"
      : terrainStatus === "ready"
        ? stale
          ? "Обновление рельефа…"
          : "Рельеф загружен"
        : terrainStatus === "error"
          ? "Рельеф недоступен"
          : "Рельеф не загружен";

  const hasTrack = points.length >= 2;

  return (
    <section className={`profile-panel${placementOpen ? " placement-open" : ""}`}>
      <div className="profile-toolbar">
        <span className="panel-title profile-panel-title">Профили</span>
        <div className="profile-stats">
          <Stat label="Длина" value={formatLength(profile.lengthM)} />
          <Stat
            label={closed ? "Круг" : "Проезд"}
            value={formatLapTime(analysis.lapTimeS)}
          />
          <Stat label="Макс." value={`${Math.round(analysis.topSpeedKph)} км/ч`} />
          <Stat label="Средняя" value={`${Math.round(analysis.avgSpeedKph)} км/ч`} />
          <Stat label="Набор" value={`${Math.round(profile.ascentM)} м`} />
          <Stat label="Сброс" value={`${Math.round(profile.descentM)} м`} />
          <Stat label="Уклон" value={formatPercent(profile.maxGradePct)} />
          <Stat label="Бэнкинг" value={`${profile.maxBankingDeg.toFixed(0)}°`} />
          <Stat
            label="Повороты"
            value={String(
              manualCorners.length > 0 ? manualCorners.length : analysis.corners.length,
            )}
          />
          <Stat label="Мин. R" value={`${Math.round(analysis.minRadiusM)} м`} />
        </div>
        <div className="profile-actions">
          <button
            type="button"
            className={`chip-toggle${showRacingLine ? " active" : ""}`}
            onClick={toggleRacingLine}
            title={`Гоночная траектория (${lineSettings.mode}, seed ${lineSettings.seed}), раскраска по скорости`}
          >
            Racing line
          </button>
          <select
            className="line-mode-select"
            value={lineSettings.mode}
            onChange={(e) => {
              updateLineSettings({ mode: e.target.value as RacingLineMode });
              showNotice(
                RACING_LINE_MODES.find((m) => m.value === e.target.value)?.hint ??
                  "Режим линии изменён",
              );
            }}
            disabled={!hasTrack}
            title={RACING_LINE_MODES.find((m) => m.value === lineSettings.mode)?.hint}
          >
            {RACING_LINE_MODES.map((mode) => (
              <option key={mode.value} value={mode.value}>
                {mode.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="chip-toggle recalc"
            onClick={() => {
              recalculateLine();
              showNotice("Гоночная линия пересчитана");
            }}
            disabled={!hasTrack}
            title="Пересчитать гоночную линию с новым детерминированным seed"
          >
            Пересчитать линию ↻
          </button>
          <button
            type="button"
            className="chip-toggle"
            onClick={openTelemetry}
            disabled={!hasTrack}
            title="Открыть подробную телеметрию: скорость, газ и тормоз по дистанции"
          >
            Телеметрия ⤢
          </button>
          <button
            type="button"
            className={`chip-toggle${showElevation ? " active" : ""}`}
            onClick={toggleElevation}
            title="Раскрасить трассу по уклону и показать подъёмы/спуски"
          >
            Уклон
          </button>
          <button
            type="button"
            className={`chip-toggle${showBanking ? " active" : ""}`}
            onClick={toggleBanking}
            title="Раскрасить трассу по бэнкингу и показать поперечные сечения"
          >
            Бэнкинг
          </button>
          <span
            className={`terrain-chip terrain-${terrainStatus}${stale ? " stale" : ""}`}
            title={terrainError ?? "Высоты из DEM-тайлов через API"}
          >
            {terrainLabel}
          </span>
          <button
            type="button"
            className="ghost-button small"
            onClick={requestTerrain}
            disabled={!hasTrack}
            title="Перезапросить высоты рельефа"
          >
            Рельеф ↻
          </button>
          <button
            type="button"
            className={`chip-toggle${placementOpen ? " active" : ""}`}
            onClick={() => setPlacementOpen((open) => !open)}
            title="Барьеры и инфраструктура: типы и постановка на карту"
          >
            Размещение
          </button>
          <button
            type="button"
            className="panel-collapse-btn"
            onClick={toggleBottomPanel}
            title="Свернуть панель профилей (P)"
          >
            ⌄
          </button>
        </div>
      </div>

      {placementOpen ? (
        <div className="profile-placement">
          <BarrierPlacementSection />
          <TracksidePlacementSection />
        </div>
      ) : null}

      {hasTrack ? (
        <div className="profile-charts">
          <ProfileChart
            title="Высота"
            stations={profile.stations.map((s) => ({ s: s.s, value: s.ele }))}
            base={profile.stations.map((s) => ({ s: s.s, value: s.terrain }))}
            nodes={elevationNodes}
            selectedNodeId={selectedPointId}
            lengthM={profile.lengthM}
            min={eMin}
            max={eMax}
            unit="м"
            digits={1}
            markS={closed ? startS : null}
            onSelectNode={handleSelectNode}
            onNodeDragStart={pushHistory}
            onNodeDrag={(id, value) => patchPoint(id, { eleMode: "manual", eleManual: value })}
            onAddNode={(s, value) =>
              addProfileNode(s, { eleMode: "manual", eleManual: value })
            }
            onHoverS={handleHoverS}
          />
          <ProfileChart
            title="Бэнкинг"
            stations={profile.stations.map((s) => ({ s: s.s, value: s.bankingDeg }))}
            nodes={bankingNodes}
            selectedNodeId={selectedPointId}
            lengthM={profile.lengthM}
            min={bMin}
            max={bMax}
            unit="°"
            digits={1}
            markS={closed ? startS : null}
            onSelectNode={handleSelectNode}
            onNodeDragStart={pushHistory}
            onNodeDrag={(id, value) => patchPoint(id, { bankingDeg: value })}
            onAddNode={(s, value) => addProfileNode(s, { bankingDeg: value })}
            onHoverS={handleHoverS}
          />
          <ProfileChart
            title="Скорость"
            stations={(closed && analysis.lapStations?.length
              ? analysis.lapStations
              : profile.stations
            ).map((s, i) => ({
              s: s.s,
              value:
                (closed && analysis.lapSpeedKph?.length
                  ? analysis.lapSpeedKph
                  : analysis.speedKph)[i] ?? 0,
            }))}
            nodes={[]}
            selectedNodeId={null}
            lengthM={profile.lengthM}
            min={sMin}
            max={sMax}
            unit="км/ч"
            digits={0}
            markS={closed ? 0 : null}
            onExpand={openTelemetry}
            expandTitle="Открыть подробную телеметрию"
            onSelectNode={() => undefined}
            onNodeDragStart={() => undefined}
            onNodeDrag={() => undefined}
            onHoverS={handleHoverLapS}
          />
        </div>
      ) : (
        <div className="profile-empty">
          Поставь минимум две точки — появятся профиль высот, бэнкинг и расчёт скорости.
        </div>
      )}
      {telemetryOpen && hasTrack ? (
        <TelemetryPanel analysis={analysis} closed={closed} />
      ) : null}
    </section>
  );
}
