import { useState } from "react";

import { useTrackAnalysis } from "../analysis/useTrackAnalysis";
import { checkStraightSection } from "../analysis/straightSections";
import { structureSpan } from "../analysis/structures";
import { runHomologation } from "../analysis/homologation";
import { useUiStore } from "../app/uiStore";
import { ProjectControls } from "./ProjectControls";
import { CornerPanel } from "./CornerPanel";
import {
  CAR_DEFAULTS,
  POINT_TYPES,
  selectSelectedPoint,
  useProjectStore,
} from "../editor/store";
import { pitLaneLengthM } from "../geometry/pitLane";
import { getMap } from "../map/mapRef";
import {
  DEFAULT_STRUCTURE_CLEARANCE,
  F1_2026_PRESET,
  KERB_SIDES,
  KERB_SPECS,
  KERB_TYPES,
  RUNOFF_SPECS,
  RUNOFF_TYPES,
  STRUCTURE_KINDS,
  SURFACE_TYPES,
  type ElevationMode,
  type KerbSide,
  type KerbType,
  type PointType,
  type RunOffType,
  type SurfaceType,
  type TrackStructureKind,
} from "../model/types";
import { formatLength } from "../utils/format";
import { NumberField } from "./NumberField";

export function PropertiesPanel() {
  const point = useProjectStore(selectSelectedPoint);
  const points = useProjectStore((s) => s.points);
  const closed = useProjectStore((s) => s.closed);
  const startS = useProjectStore((s) => s.startS);
  const finishS = useProjectStore((s) => s.finishS);
  const kerbs = useProjectStore((s) => s.kerbs);
  const straightSections = useProjectStore((s) => s.straightSections);
  const selectedStraightId = useProjectStore((s) => s.selectedStraightId);
  const updateStraightSection = useProjectStore((s) => s.updateStraightSection);
  const deleteStraightSection = useProjectStore((s) => s.deleteStraightSection);
  const selectStraight = useProjectStore((s) => s.selectStraight);
  const runoffs = useProjectStore((s) => s.runoffs);
  const structures = useProjectStore((s) => s.structures);
  const segments = useProjectStore((s) => s.segments);
  const pitLane = useProjectStore((s) => s.pitLane);
  const selectedKerbId = useProjectStore((s) => s.selectedKerbId);
  const selectedRunoffId = useProjectStore((s) => s.selectedRunoffId);
  const selectedStructureId = useProjectStore((s) => s.selectedStructureId);
  const selectedSegment = useProjectStore((s) => s.selectedSegment);
  const car = useProjectStore((s) => s.car);
  const updatePoint = useProjectStore((s) => s.updatePoint);
  const applySurfaceToTrack = useProjectStore((s) => s.applySurfaceToTrack);
  const [bulkSurface, setBulkSurface] = useState<SurfaceType>("asphalt");
  const updateCar = useProjectStore((s) => s.updateCar);
  const defaultWidthM = useProjectStore((s) => s.defaultWidthM);
  const setDefaultWidthM = useProjectStore((s) => s.setDefaultWidthM);
  const deletePoint = useProjectStore((s) => s.deletePoint);
  const setStartS = useProjectStore((s) => s.setStartS);
  const setFinishS = useProjectStore((s) => s.setFinishS);
  const updateKerb = useProjectStore((s) => s.updateKerb);
  const deleteKerb = useProjectStore((s) => s.deleteKerb);
  const selectKerb = useProjectStore((s) => s.selectKerb);
  const updateRunoff = useProjectStore((s) => s.updateRunoff);
  const setRunoffSide = useProjectStore((s) => s.setRunoffSide);
  const deleteRunoff = useProjectStore((s) => s.deleteRunoff);
  const selectRunoff = useProjectStore((s) => s.selectRunoff);
  const updateStructure = useProjectStore((s) => s.updateStructure);
  const deleteStructure = useProjectStore((s) => s.deleteStructure);
  const selectStructure = useProjectStore((s) => s.selectStructure);
  const updateSegment = useProjectStore((s) => s.updateSegment);
  const clearSegment = useProjectStore((s) => s.clearSegment);
  const selectSegment = useProjectStore((s) => s.selectSegment);
  const updatePitLane = useProjectStore((s) => s.updatePitLane);
  const setPitLimiterStart = useProjectStore((s) => s.setPitLimiterStart);
  const removeLastPitPoint = useProjectStore((s) => s.removeLastPitPoint);
  const clearPitLane = useProjectStore((s) => s.clearPitLane);
  const kerbType = useUiStore((s) => s.kerbType);
  const setKerbType = useUiStore((s) => s.setKerbType);
  const runoffType = useUiStore((s) => s.runoffType);
  const setRunoffType = useUiStore((s) => s.setRunoffType);
  const structureKind = useUiStore((s) => s.structureKind);
  const setStructureKind = useUiStore((s) => s.setStructureKind);
  const toggleRightPanel = useUiStore((s) => s.toggleRightPanel);
  const [listsCollapsed, setListsCollapsed] = useState(false);
  const analysis = useTrackAnalysis();

  const index = point ? points.findIndex((p) => p.id === point.id) + 1 : 0;
  const segmentFromIndex = selectedSegment
    ? points.findIndex((p) => p.id === selectedSegment.fromId)
    : -1;
  const segmentToIndex = selectedSegment
    ? points.findIndex((p) => p.id === selectedSegment.toId)
    : -1;
  const activeSegment = selectedSegment
    ? segments.find(
        (segment) =>
          segment.fromId === selectedSegment.fromId &&
          segment.toId === selectedSegment.toId,
      )
    : undefined;
  const terrainEle = point ? analysis.profile.controlTerrain[index - 1] : undefined;
  const effectiveEle = point ? analysis.profile.controlEle[index - 1] : undefined;
  const pitLength = pitLaneLengthM(pitLane);
  const bridgeCount = structures.filter((structure) => structure.kind === "bridge").length;
  const tunnelCount = structures.length - bridgeCount;
  const homologation = runHomologation(
    { closed, points, structures, pitLane },
    analysis,
  );

  const focusDistance = (distance: number | null) => {
    if (distance === null) return;
    let best = analysis.profile.stations[0];
    let bestDistance = Infinity;
    for (const station of analysis.profile.stations) {
      const d = Math.abs(station.s - distance);
      if (d < bestDistance) {
        bestDistance = d;
        best = station;
      }
    }
    if (best) getMap()?.easeTo({ center: [best.lon, best.lat], duration: 450 });
  };

  const sectionMid = (fromS: number, toS: number): number => {
    const length = analysis.profile.lengthM;
    if (closed && toS < fromS) {
      return (fromS + ((length - fromS + toS) / 2)) % Math.max(1, length);
    }
    return (fromS + toS) / 2;
  };

  const focusKerb = (id: string, fromS: number, toS: number) => {
    selectKerb(id);
    focusDistance(sectionMid(fromS, toS));
  };

  const focusRunoff = (id: string, fromS: number, toS: number) => {
    selectRunoff(id);
    focusDistance(sectionMid(fromS, toS));
  };

  const focusStructure = (id: string, fromS: number, toS: number) => {
    selectStructure(id);
    focusDistance(sectionMid(fromS, toS));
  };

  const focusStraight = (id: string, fromS: number, toS: number) => {
    selectStraight(id);
    focusDistance(sectionMid(fromS, toS));
  };

  return (
    <aside className="side-panel">
      <div className="side-panel-top">
        <span>Инспектор</span>
        <button
          type="button"
          className="panel-collapse-btn"
          onClick={toggleRightPanel}
          title="Свернуть панель свойств (B)"
        >
          ›
        </button>
      </div>
      <section className="panel-section">
        <h2 className="panel-title">Проект</h2>
        <div className="panel-body">
          <ProjectControls />
          <NumberField
            label="Ширина трассы"
            value={defaultWidthM ?? 12}
            min={3}
            max={30}
            step={0.5}
            suffix="м"
            onChange={(value) => setDefaultWidthM(value)}
          />
          <p className="panel-hint">
            Участки с изменённой шириной сдвигаются вместе с базовой.
          </p>
          <p className="panel-hint">
            Импорт понимает GeoJSON этого редактора (включая полный проект) и
            сторонние линии трасс. Сохранения живут в браузере, текущая трасса
            восстанавливается после перезагрузки.
          </p>
        </div>
      </section>
      <section className="panel-section">
        <h2 className="panel-title">
          {point ? `Точка ${index} / ${points.length}` : "Свойства"}
        </h2>
        <div className="panel-compact-row">
          <button
            type="button"
            className="ghost-button small"
            onClick={() => setListsCollapsed((collapsed) => !collapsed)}
            title="Свернуть длинные списки поребриков, вылетов, сооружений, проверок и поворотов"
          >
            {listsCollapsed ? "Развернуть списки" : "Свернуть списки"}
          </button>
        </div>

        {point ? (
          <div className="panel-body">
            <div className="coord-grid">
              <div>
                <span className="field-label">Широта</span>
                <code>{point.lat.toFixed(6)}</code>
              </div>
              <div>
                <span className="field-label">Долгота</span>
                <code>{point.lon.toFixed(6)}</code>
              </div>
            </div>

            <label className="field">
              <span className="field-label">Тип точки</span>
              <select
                value={point.type}
                onChange={(e) => updatePoint(point.id, { type: e.target.value as PointType })}
              >
                {POINT_TYPES.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </select>
            </label>

            <NumberField
              label="Ширина"
              value={point.widthM}
              min={3}
              max={60}
              step={0.5}
              suffix="м"
              onChange={(widthM) => updatePoint(point.id, { widthM })}
            />

            <NumberField
              label="Бэнкинг"
              value={point.bankingDeg}
              min={-30}
              max={45}
              step={0.5}
              suffix="°"
              onChange={(bankingDeg) => updatePoint(point.id, { bankingDeg })}
            />

            <label className="field">
              <span className="field-label">Покрытие точки</span>
              <select
                value={point.surface ?? ""}
                onChange={(e) =>
                  updatePoint(point.id, {
                    surface: (e.target.value || undefined) as
                      | SurfaceType
                      | undefined,
                  })
                }
              >
                <option value="">Асфальт (по умолчанию)</option>
                {SURFACE_TYPES.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="field">
              <span className="field-label">Высота</span>
              <select
                value={point.eleMode}
                onChange={(e) => {
                  const eleMode = e.target.value as ElevationMode;
                  const eleManual =
                    eleMode === "manual"
                      ? (effectiveEle ?? point.eleManual ?? 0)
                      : eleMode === "relative"
                        ? 0
                        : null;
                  updatePoint(point.id, { eleMode, eleManual });
                }}
              >
                <option value="terrain">Из рельефа</option>
                <option value="manual">Задать вручную</option>
                <option value="relative">Смещение от рельефа</option>
              </select>
            </label>

            {point.eleMode !== "terrain" ? (
              <NumberField
                label={point.eleMode === "manual" ? "Высота" : "Смещение"}
                value={point.eleManual ?? 0}
                step={0.5}
                suffix="м"
                onChange={(eleManual) => updatePoint(point.id, { eleManual })}
              />
            ) : null}

            <div className="elevation-readout">
              <span>
                Рельеф:{" "}
                <b>{terrainEle === undefined ? "—" : `${terrainEle.toFixed(1)} м`}</b>
              </span>
              <span>
                Итог:{" "}
                <b>{effectiveEle === undefined ? "—" : `${effectiveEle.toFixed(1)} м`}</b>
              </span>
            </div>

            {point.eleMode !== "terrain" ? (
              <button
                type="button"
                className="ghost-button"
                onClick={() => updatePoint(point.id, { eleMode: "terrain", eleManual: null })}
              >
                Сбросить к рельефу
              </button>
            ) : null}

            <label className="checkbox-field">
              <input
                type="checkbox"
                checked={point.locked}
                onChange={(e) => updatePoint(point.id, { locked: e.target.checked })}
              />
              <span>Зафиксировать точку</span>
            </label>

            <button
              type="button"
              className="danger-button"
              onClick={() => deletePoint(point.id)}
            >
              Удалить точку
            </button>
          </div>
        ) : (
          <div className="panel-body hint">
            <p>
              {points.length === 0
                ? "Кликни по карте, чтобы поставить первую точку."
                : closed
                  ? "Трасса замкнута. Выбери точку или нажми R, чтобы продолжить рисование."
                  : "Выбери точку на карте, чтобы изменить её параметры."}
            </p>
            <ul className="legend">
              <li>
                <span className="legend-dot draw" /> клик — новая точка
              </li>
              <li>
                <span className="legend-dot close" /> первая точка замыкает круг
              </li>
              <li>
                <span className="legend-dot select" /> тяни точку, чтобы двигать
              </li>
            </ul>
          </div>
        )}
      </section>

      {selectedSegment && segmentFromIndex >= 0 && segmentToIndex >= 0 ? (
        <section className="panel-section">
          <h2 className="panel-title">
            Участок {segmentFromIndex + 1}–{segmentToIndex + 1}
          </h2>
          <div className="panel-body">
            <p className="panel-hint">
              Переопределения действуют только на выбранный участок. Пустое
              поле означает значение из контрольных точек.
            </p>
            <NumberField
              label="Ширина участка"
              value={activeSegment?.widthM ?? null}
              min={3}
              max={60}
              step={0.5}
              suffix="м"
              onChange={(widthM) =>
                updateSegment(selectedSegment.fromId, selectedSegment.toId, {
                  widthM,
                })
              }
            />
            <label className="field">
              <span className="field-label">Покрытие участка</span>
              <select
                value={activeSegment?.surface ?? ""}
                onChange={(e) =>
                  updateSegment(selectedSegment.fromId, selectedSegment.toId, {
                    surface: (e.target.value || undefined) as
                      | SurfaceType
                      | undefined,
                  })
                }
              >
                <option value="">По точкам</option>
                {SURFACE_TYPES.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </select>
            </label>
            <NumberField
              label="Бэнкинг участка"
              value={activeSegment?.bankingOverrideDeg ?? null}
              min={-30}
              max={45}
              step={0.5}
              suffix="°"
              onChange={(bankingOverrideDeg) =>
                updateSegment(selectedSegment.fromId, selectedSegment.toId, {
                  bankingOverrideDeg,
                })
              }
            />
            <NumberField
              label="Высота участка"
              value={activeSegment?.eleOverride ?? null}
              step={0.5}
              suffix="м"
              onChange={(eleOverride) =>
                updateSegment(selectedSegment.fromId, selectedSegment.toId, {
                  eleOverride,
                })
              }
            />
            <div className="panel-compact-row">
              <button
                type="button"
                className="ghost-button small"
                onClick={() => clearSegment(selectedSegment.fromId, selectedSegment.toId)}
                disabled={!activeSegment}
              >
                Сбросить участок
              </button>
              <button
                type="button"
                className="ghost-button small"
                onClick={() => selectSegment(null)}
              >
                Закрыть
              </button>
            </div>
          </div>
        </section>
      ) : null}

      {points.length >= 2 ? (
        <section className="panel-section">
          <h2 className="panel-title">Покрытие всей трассы</h2>
          <div className="panel-body">
            <label className="field">
              <span className="field-label">Тип покрытия</span>
              <select
                value={bulkSurface}
                onChange={(e) => setBulkSurface(e.target.value as SurfaceType)}
              >
                {SURFACE_TYPES.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="ghost-button small"
              onClick={() => applySurfaceToTrack(bulkSurface)}
            >
              Применить ко всей трассе
            </button>
            <p className="panel-hint">
              Ставит покрытие всем точкам и снимает переопределения
              участков; отдельные участки можно изменить после.
            </p>
          </div>
        </section>
      ) : null}

      {closed ? (
        <section className="panel-section">
          <h2 className="panel-title">Старт и финиш</h2>
          <div className="panel-body">
            <NumberField
              label="Старт от первой точки"
              value={startS ?? 0}
              min={0}
              max={Math.max(0, Math.round(analysis.profile.lengthM))}
              step={5}
              suffix="м"
              onChange={(value) =>
                setStartS(Math.max(0, Math.min(analysis.profile.lengthM, value)))
              }
            />
            <NumberField
              label="Финиш от первой точки"
              value={finishS ?? startS ?? 0}
              min={0}
              max={Math.max(0, Math.round(analysis.profile.lengthM))}
              step={5}
              suffix="м"
              onChange={(value) =>
                setFinishS(Math.max(0, Math.min(analysis.profile.lengthM, value)))
              }
            />
            <p className="panel-hint">
              <kbd>S</kbd> ставит линию старта, <kbd>G</kbd> — линию финиша. Они
              могут находиться в разных местах круга. Повороты нумеруются от старта.
            </p>
          </div>
        </section>
      ) : null}

      {points.length >= 2 ? (
        <section className="panel-section">
          <h2 className="panel-title">Поребрики · {kerbs.length}</h2>
          <div className="panel-body">
            <label className="field">
              <span className="field-label">Тип нового поребрика</span>
              <select
                value={kerbType}
                onChange={(e) => setKerbType(e.target.value as KerbType)}
              >
                {KERB_TYPES.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </select>
            </label>
            <p className="panel-hint">
              Инструмент <kbd>K</kbd>: два клика по трассе задают начало и конец.
              Нарисованные и стандартные поребрики расширяют доступную линию,
              «сосиски» и зубчатые — отталкивают её от края.
            </p>
            {kerbs.length === 0 ? (
              <p className="corner-empty">Поребриков пока нет.</p>
            ) : listsCollapsed ? (
              <p className="panel-hint">Список свёрнут · {kerbs.length}</p>
            ) : (
              <div className="kerb-list">
                {kerbs.map((kerb, i) => {
                  const spec = KERB_SPECS[kerb.type];
                  const sideLabel =
                    KERB_SIDES.find((s) => s.value === kerb.side)?.label ?? kerb.side;
                  return (
                    <div
                      key={kerb.id}
                      className={`kerb-row${selectedKerbId === kerb.id ? " selected" : ""}`}
                      onClick={() => focusKerb(kerb.id, kerb.startS, kerb.endS)}
                      title="Перейти к поребрику"
                    >
                      <div className="kerb-row-top">
                        <span
                          className="kerb-swatch"
                          style={{ background: spec.color }}
                        />
                        <b>Поребрик {i + 1}</b>
                        <span className="kerb-side">{sideLabel}</span>
                        <button
                          type="button"
                          className="kerb-delete"
                          onClick={(e) => {
                            e.stopPropagation();
                            deleteKerb(kerb.id);
                          }}
                          title="Удалить поребрик"
                        >
                          ✕
                        </button>
                      </div>
                      <div className="kerb-row-meta">
                        {Math.round(kerb.startS)}–{Math.round(kerb.endS)} м
                        {kerb.endS < kerb.startS ? " · через финиш" : ""} ·{" "}
                        {spec.allowanceM >= 0
                          ? `+${spec.allowanceM.toFixed(1)} м к линии`
                          : `${spec.allowanceM.toFixed(1)} м к линии`}
                      </div>
                      <div
                        className="kerb-row-controls"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <select
                          value={kerb.type}
                          onChange={(e) =>
                            updateKerb(kerb.id, { type: e.target.value as KerbType })
                          }
                          title="Тип поребрика"
                        >
                          {KERB_TYPES.map((t) => (
                            <option key={t.value} value={t.value}>
                              {t.label}
                            </option>
                          ))}
                        </select>
                        <select
                          value={kerb.side}
                          onChange={(e) =>
                            updateKerb(kerb.id, { side: e.target.value as KerbSide })
                          }
                          title="Сторона"
                        >
                          {KERB_SIDES.map((s) => (
                            <option key={s.value} value={s.value}>
                              {s.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      ) : null}

      {points.length >= 2 ? (
        <section className="panel-section">
          <h2 className="panel-title">SM-участки · {straightSections.length}</h2>
          <div className="panel-body">
            <p className="panel-hint">
              Инструмент <kbd>X</kbd>: два клика по прямой задают участок
              открытого крыла. Редактор не даст создать участок с поворотом
              внутри. Без участков SM не активируется, даже если включён в
              параметрах авто ниже.
            </p>
            {straightSections.length === 0 ? (
              <p className="corner-empty">SM-участков пока нет.</p>
            ) : listsCollapsed ? (
              <p className="panel-hint">Список свёрнут · {straightSections.length}</p>
            ) : (
              <div className="kerb-list">
                {straightSections.map((section, i) => {
                  const check = checkStraightSection(
                    analysis.profile.stations,
                    analysis.lineCurvature,
                    section,
                    closed,
                    car.straightMode?.radiusM ?? 250,
                  );
                  const minR = Number.isFinite(check.minRadiusM)
                    ? `${Math.round(check.minRadiusM)} м`
                    : "∞";
                  return (
                    <div
                      key={section.id}
                      className={`kerb-row${selectedStraightId === section.id ? " selected" : ""}`}
                      onClick={() =>
                        focusStraight(section.id, section.startS, section.endS)
                      }
                      title="Перейти к SM-участку"
                    >
                      <div className="kerb-row-top">
                        <span
                          className="kerb-swatch"
                          style={{ background: "#22d3ee" }}
                        />
                        <b>SM-участок {i + 1}</b>
                        <button
                          type="button"
                          className="kerb-delete"
                          onClick={(e) => {
                            e.stopPropagation();
                            deleteStraightSection(section.id);
                          }}
                          title="Удалить SM-участок"
                        >
                          ✕
                        </button>
                      </div>
                      <div className="kerb-row-meta">
                        {Math.round(section.startS)}–{Math.round(section.endS)} м
                        {section.endS < section.startS ? " · через финиш" : ""} ·{" "}
                        {check.ok
                          ? `прямая, мин. R ${minR}`
                          : `ПОВОРОТ: мин. R ${minR} на ${Math.round(check.minRadiusS)} м — SM заблокирован`}
                      </div>
                      <div
                        className="kerb-row-controls"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <NumberField
                          label="Начало"
                          value={section.startS}
                          step={10}
                          min={0}
                          suffix="м"
                          onChange={(startS) =>
                            updateStraightSection(section.id, { startS })
                          }
                        />
                        <NumberField
                          label="Конец"
                          value={section.endS}
                          step={10}
                          min={0}
                          suffix="м"
                          onChange={(endS) =>
                            updateStraightSection(section.id, { endS })
                          }
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      ) : null}

      {points.length >= 2 ? (
        <section className="panel-section">
          <h2 className="panel-title">Зоны вылета · {runoffs.length}</h2>
          <div className="panel-body">
            <label className="field">
              <span className="field-label">Тип для новых зон</span>
              <select
                value={runoffType}
                onChange={(e) => setRunoffType(e.target.value as RunOffType)}
              >
                {RUNOFF_TYPES.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </select>
            </label>
            <p className="panel-hint">
              Инструмент <kbd>O</kbd>: два клика задают участок. После этого укажи
              тип и ширину отдельно для левой и правой стороны — стороны можно
              включать независимо.
            </p>
            {runoffs.length === 0 ? (
              <p className="corner-empty">Зон вылета пока нет.</p>
            ) : listsCollapsed ? (
              <p className="panel-hint">Список свёрнут · {runoffs.length}</p>
            ) : (
              <div className="kerb-list">
                {runoffs.map((runoff, i) => {
                  const sides = (["left", "right"] as const).map((side) => {
                    const edge = runoff[side];
                    return edge
                      ? `${side === "left" ? "Слева" : "Справа"}: ${
                          RUNOFF_SPECS[edge.type].label
                        } ${edge.widthM.toFixed(0)} м`
                      : null;
                  });
                  const first = runoff.left ?? runoff.right;
                  return (
                    <div
                      key={runoff.id}
                      className={`kerb-row${selectedRunoffId === runoff.id ? " selected" : ""}`}
                      onClick={() => focusRunoff(runoff.id, runoff.startS, runoff.endS)}
                      title="Перейти к зоне вылета"
                    >
                      <div className="kerb-row-top">
                        <span
                          className="kerb-swatch"
                          style={{
                            background: first
                              ? RUNOFF_SPECS[first.type].color
                              : "transparent",
                          }}
                        />
                        <b>Зона {i + 1}</b>
                        <span className="kerb-side">
                          {Math.round(runoff.endS - runoff.startS)} м
                        </span>
                        <button
                          type="button"
                          className="kerb-delete"
                          onClick={(e) => {
                            e.stopPropagation();
                            deleteRunoff(runoff.id);
                          }}
                          title="Удалить зону вылета"
                        >
                          ✕
                        </button>
                      </div>
                      <div className="kerb-row-meta">
                        {Math.round(runoff.startS)}–{Math.round(runoff.endS)} м
                        {runoff.endS < runoff.startS ? " · через финиш" : ""} ·{" "}
                        {sides.filter(Boolean).join(" · ") || "стороны не заданы"}
                      </div>
                      <div
                        className="kerb-row-controls"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <NumberField
                          label="Начало"
                          value={runoff.startS}
                          min={0}
                          max={Math.max(0, Math.round(analysis.profile.lengthM))}
                          step={5}
                          suffix="м"
                          onChange={(startS) => updateRunoff(runoff.id, { startS })}
                        />
                        <NumberField
                          label="Конец"
                          value={runoff.endS}
                          min={0}
                          max={Math.max(0, Math.round(analysis.profile.lengthM))}
                          step={5}
                          suffix="м"
                          onChange={(endS) => updateRunoff(runoff.id, { endS })}
                        />
                      </div>
                      {(["left", "right"] as const).map((side) => {
                        const edge = runoff[side];
                        const title = side === "left" ? "Левая сторона" : "Правая сторона";
                        return (
                          <div
                            key={side}
                            className="runoff-side"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <label className="checkbox-field runoff-side-toggle">
                              <input
                                type="checkbox"
                                checked={Boolean(edge)}
                                onChange={(e) =>
                                  setRunoffSide(
                                    runoff.id,
                                    side,
                                    e.target.checked
                                      ? {
                                          type: runoffType,
                                          widthM: RUNOFF_SPECS[runoffType].widthM,
                                        }
                                      : null,
                                  )
                                }
                              />
                              {title}
                            </label>
                            {edge ? (
                              <div className="runoff-side-controls">
                                <select
                                  value={edge.type}
                                  onChange={(e) =>
                                    setRunoffSide(runoff.id, side, {
                                      ...edge,
                                      type: e.target.value as RunOffType,
                                    })
                                  }
                                  title="Тип покрытия"
                                >
                                  {RUNOFF_TYPES.map((t) => (
                                    <option key={t.value} value={t.value}>
                                      {t.label}
                                    </option>
                                  ))}
                                </select>
                                <NumberField
                                  label="Ширина"
                                  value={edge.widthM}
                                  min={1}
                                  max={60}
                                  step={0.5}
                                  suffix="м"
                                  onChange={(widthM) =>
                                    setRunoffSide(runoff.id, side, { ...edge, widthM })
                                  }
                                />
                              </div>
                            ) : (
                              <span className="runoff-side-empty">нет</span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      ) : null}

      {points.length >= 2 ? (
        <section className="panel-section">
          <h2 className="panel-title">Мосты и тоннели · {structures.length}</h2>
          <div className="panel-body">
            <label className="field">
              <span className="field-label">Тип сооружения</span>
              <select
                value={structureKind}
                onChange={(e) => setStructureKind(e.target.value as TrackStructureKind)}
              >
                {STRUCTURE_KINDS.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </select>
            </label>
            <p className="panel-hint">
              Инструмент <kbd>T</kbd>: два клика создают мост или тоннель. Если
              трасса пересекает саму себя, пересечение должно быть закрыто
              сооружением — иначе появится предупреждение.
            </p>
            {structures.length > 0 ? (
              <p className="panel-hint structure-stats">
                Мостов: {bridgeCount} · тоннелей: {tunnelCount}
              </p>
            ) : null}
            {structures.length === 0 ? (
              <p className="corner-empty">Мостов и тоннелей пока нет.</p>
            ) : listsCollapsed ? (
              <p className="panel-hint">Список свёрнут · {structures.length}</p>
            ) : (
              <div className="kerb-list">
                {structures.map((structure, i) => {
                  const span = structureSpan(
                    structure,
                    analysis.profile.lengthM,
                    closed,
                  );
                  const wraps = closed && structure.endS < structure.startS;
                  return (
                    <div
                      key={structure.id}
                      className={`kerb-row structure-row${selectedStructureId === structure.id ? " selected" : ""}${span ? "" : " structure-row-invalid"}`}
                      onClick={() =>
                        focusStructure(structure.id, structure.startS, structure.endS)
                      }
                      title="Перейти к сооружению"
                    >
                      <div className="kerb-row-top">
                        <span
                          className={`kerb-swatch structure-swatch ${structure.kind}`}
                        />
                        <b>
                          {structure.kind === "bridge" ? "Мост" : "Тоннель"} {i + 1}
                        </b>
                        <span className="kerb-side">
                          {structure.clearanceM.toFixed(0)} м
                        </span>
                        <button
                          type="button"
                          className="kerb-delete"
                          onClick={(e) => {
                            e.stopPropagation();
                            deleteStructure(structure.id);
                          }}
                          title="Удалить сооружение"
                        >
                          ✕
                        </button>
                      </div>
                      <div className="kerb-row-meta">
                        {span ? (
                          <>
                            {Math.round(span.spanM)} м ·{" "}
                            {Math.round(structure.startS)}–
                            {Math.round(structure.endS)} м
                            {wraps ? " · через финиш" : ""} ·{" "}
                            {structure.kind === "bridge"
                              ? "над землёй"
                              : "под землёй"}
                          </>
                        ) : (
                          <span className="structure-warning">
                            Участок не отрисуется: конец должен быть позже
                            начала
                          </span>
                        )}
                      </div>
                      <div
                        className="kerb-row-controls"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <select
                          value={structure.kind}
                          onChange={(e) => {
                            const kind = e.target.value as TrackStructureKind;
                            updateStructure(structure.id, {
                              kind,
                              clearanceM:
                                structure.clearanceM ||
                                DEFAULT_STRUCTURE_CLEARANCE[kind],
                            });
                          }}
                          title="Мост или тоннель"
                        >
                          {STRUCTURE_KINDS.map((t) => (
                            <option key={t.value} value={t.value}>
                              {t.label}
                            </option>
                          ))}
                        </select>
                        <NumberField
                          label={
                            structure.kind === "bridge" ? "Высота" : "Глубина"
                          }
                          value={structure.clearanceM}
                          min={0}
                          max={60}
                          step={0.5}
                          suffix="м"
                          onChange={(clearanceM) =>
                            updateStructure(structure.id, { clearanceM })
                          }
                        />
                      </div>
                      <div
                        className="kerb-row-controls"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <NumberField
                          label="Начало"
                          value={structure.startS}
                          min={0}
                          max={Math.max(0, Math.round(analysis.profile.lengthM))}
                          step={5}
                          suffix="м"
                          onChange={(startSValue) =>
                            updateStructure(structure.id, { startS: startSValue })
                          }
                        />
                        <NumberField
                          label="Конец"
                          value={structure.endS}
                          min={0}
                          max={Math.max(0, Math.round(analysis.profile.lengthM))}
                          step={5}
                          suffix="м"
                          onChange={(endS) => updateStructure(structure.id, { endS })}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      ) : null}

      {points.length >= 2 ? (
        <section className="panel-section">
          <h2 className="panel-title">Пит-лейн · {pitLane.points.length}</h2>
          <div className="panel-body">
            <div className="pit-stats">
              <span>{pitLane.points.length} точек</span>
              <span>{formatLength(pitLength)}</span>
              <span>{pitLane.speedLimitKph} км/ч</span>
            </div>
            <p className="panel-hint">
              Инструмент <kbd>L</kbd> добавляет точки линии пит-лейна,{" "}
              <kbd>M</kbd> ставит лимитатор кликом по этой линии.
            </p>
            <NumberField
              label="Лимит скорости"
              value={pitLane.speedLimitKph}
              min={20}
              max={120}
              step={5}
              suffix="км/ч"
              onChange={(speedLimitKph) => updatePitLane({ speedLimitKph })}
            />
            <NumberField
              label="Начало лимитатора"
              value={pitLane.limiterStartM ?? 0}
              min={0}
              max={Math.max(0, Math.round(pitLength))}
              step={5}
              suffix="м"
              onChange={(value) =>
                setPitLimiterStart(Math.max(0, Math.min(pitLength, value)))
              }
            />
            <div className="panel-actions-row">
              <button
                type="button"
                className="ghost-button small"
                onClick={() => setPitLimiterStart(null)}
                disabled={pitLane.limiterStartM === null}
                title="Убрать метку лимитатора"
              >
                Сбросить лимитатор
              </button>
              <button
                type="button"
                className="ghost-button small"
                onClick={removeLastPitPoint}
                disabled={pitLane.points.length === 0}
                title="Удалить последнюю точку пит-лейна"
              >
                Убрать точку
              </button>
              <button
                type="button"
                className="danger-button small"
                onClick={clearPitLane}
                disabled={pitLane.points.length === 0}
                title="Очистить пит-лейн"
              >
                Очистить
              </button>
            </div>
          </div>
        </section>
      ) : null}

      {points.length >= 2 ? (
        <section className="panel-section">
          <h2 className="panel-title">Проверки</h2>
          <div className="panel-body">
            {analysis.warnings.length === 0 ? (
              <p className="panel-hint">
                Предупреждений по геометрии, уклону, бэнкингу и пересечениям не найдено.
              </p>
            ) : listsCollapsed ? (
              <p className="panel-hint">Предупреждений: {analysis.warnings.length}</p>
            ) : (
              <ul className="warning-list">
                {analysis.warnings.map((warning) => (
                  <li key={`${warning.code}-${warning.s ?? 0}`}>
                    <span className="warning-severity">{warning.severity}</span>
                    {warning.message}
                  </li>
                ))}
              </ul>
            )}
            {analysis.crossings.length > 0 ? (
              <p className="panel-hint">
                Пересечений: {analysis.crossings.length}. Закрыто сооружениями:{" "}
                {analysis.crossings.filter((c) => c.covered).length}.
              </p>
            ) : null}
            <div className="fia-summary">
              <span>
                Предв. категория FIA:{" "}
                <b>{homologation.provisionalGrade ?? "—"}</b>
              </span>
              <span>
                {homologation.pass} ✓ · {homologation.warn} ! ·{" "}
                {homologation.fail} ✕
              </span>
            </div>
            {listsCollapsed ? (
              <p className="panel-hint">
                Проверок: {homologation.checks.length} · список свёрнут
              </p>
            ) : (
              <ul className="fia-checks">
                {homologation.checks.map((check) => (
                  <li key={check.id} className={`fia-${check.status}`}>
                    <span className="fia-icon">
                      {check.status === "pass" ? "✓" : check.status === "warn" ? "!" : "✕"}
                    </span>
                    <span className="fia-title">{check.title}</span>
                    <span className="fia-detail">{check.detail}</span>
                  </li>
                ))}
              </ul>
            )}
            <p className="panel-hint">
              Это предварительный чекер: интерфейс уже разделён на правила, чтобы
              позже добавить полный регламент FIA и финальную категорию.
            </p>
          </div>
        </section>
      ) : null}

      <CornerPanel listsCollapsed={listsCollapsed} />

      <section className="panel-section">
        <h2 className="panel-title">Параметры авто</h2>
        <div className="panel-body">
          <NumberField
            label="Сцепление μ"
            value={car.mu}
            step={0.05}
            min={0.4}
            max={2.5}
            onChange={(mu) => updateCar({ mu })}
          />
          <NumberField
            label="Разгон"
            value={car.accel}
            step={0.5}
            suffix="м/с²"
            onChange={(accel) => updateCar({ accel })}
          />
          <NumberField
            label="Торможение"
            value={car.brake}
            step={0.5}
            suffix="м/с²"
            onChange={(brake) => updateCar({ brake })}
          />
          <NumberField
            label="Макс. скорость"
            value={car.vmaxKph}
            step={5}
            suffix="км/ч"
            onChange={(vmaxKph) => updateCar({ vmaxKph })}
          />
          <NumberField
            label="Масса"
            value={car.massKg}
            step={10}
            min={400}
            max={1400}
            suffix="кг"
            onChange={(massKg) => updateCar({ massKg })}
          />
          <NumberField
            label="Мощность"
            value={car.powerKw}
            step={10}
            min={100}
            max={1500}
            suffix="кВт"
            onChange={(powerKw) => updateCar({ powerKw })}
          />
          <p className="panel-hint">
            Кривая мощности от скорости: пусто — постоянная мощность выше;
            между точками — линейная интерполяция, вне диапазона — крайние
            значения.
          </p>
          {(car.powerCurve ?? []).map((point, index) => {
            const updatePoint = (patch: Partial<typeof point>) => {
              const next = (car.powerCurve ?? []).map((item, itemIndex) =>
                itemIndex === index ? { ...item, ...patch } : item,
              );
              updateCar({ powerCurve: next });
            };
            return (
              <div key={index}>
                <NumberField
                  label={`Точка ${index + 1}: скорость`}
                  value={point.speedKph}
                  step={10}
                  min={0}
                  max={500}
                  suffix="км/ч"
                  onChange={(speedKph) => updatePoint({ speedKph })}
                />
                <NumberField
                  label={`Точка ${index + 1}: мощность`}
                  value={point.powerKw}
                  step={10}
                  min={0}
                  max={2000}
                  suffix="кВт"
                  onChange={(powerKw) => updatePoint({ powerKw })}
                />
                <button
                  type="button"
                  className="chip-toggle"
                  onClick={() =>
                    updateCar({
                      powerCurve: (car.powerCurve ?? []).filter(
                        (_, itemIndex) => itemIndex !== index,
                      ),
                    })
                  }
                >
                  Удалить точку
                </button>
              </div>
            );
          })}
          <button
            type="button"
            className="chip-toggle"
            onClick={() =>
              updateCar({
                powerCurve: [
                  ...(car.powerCurve ?? []),
                  { speedKph: 290, powerKw: car.powerKw },
                ],
              })
            }
          >
            Добавить точку кривой
          </button>
          <label className="checkbox-field">
            <input
              type="checkbox"
              checked={car.straightMode !== undefined}
              onChange={(e) =>
                updateCar({
                  straightMode: e.target.checked
                    ? { drag: 0.9, radiusM: 250, lookaheadM: 150, transitionM: 30 }
                    : undefined,
                })
              }
            />
            <span>SM: открытое крыло на прямых</span>
          </label>
          {car.straightMode ? (
            <>
              <NumberField
                label="SM: сопротивление на прямой"
                value={car.straightMode.drag}
                step={0.05}
                min={0}
                max={8}
                suffix="Cd·A, м²"
                onChange={(drag) =>
                  updateCar({ straightMode: { ...car.straightMode!, drag } })
                }
              />
              <NumberField
                label="SM: радиус прямых от"
                value={car.straightMode.radiusM ?? 250}
                step={10}
                min={50}
                max={2000}
                suffix="м"
                onChange={(radiusM) =>
                  updateCar({
                    straightMode: { ...car.straightMode!, radiusM },
                  })
                }
              />
              <NumberField
                label="SM: закрытие перед поворотом"
                value={car.straightMode.lookaheadM ?? 150}
                step={10}
                min={0}
                max={1000}
                suffix="м"
                onChange={(lookaheadM) =>
                  updateCar({
                    straightMode: { ...car.straightMode!, lookaheadM },
                  })
                }
              />
              <NumberField
                label="SM: переход аэродинамики"
                value={car.straightMode.transitionM ?? 30}
                step={5}
                min={0}
                max={300}
                suffix="м"
                onChange={(transitionM) =>
                  updateCar({
                    straightMode: { ...car.straightMode!, transitionM },
                  })
                }
              />
            </>
          ) : null}
          <NumberField
            label="Прижимная сила"
            value={car.downforce}
            step={0.25}
            min={0}
            max={15}
            suffix="Cl·A, м²"
            onChange={(downforce) => updateCar({ downforce })}
          />
          <NumberField
            label="Сопротивление"
            value={car.drag}
            step={0.05}
            min={0.2}
            max={8}
            suffix="Cd·A, м²"
            onChange={(drag) => updateCar({ drag })}
          />
          <p className="panel-hint">
            Разгон ограничен сцеплением и мощностью, торможение и повороты —
            сцеплением и прижимной силой. Максималка получается из баланса
            мощности и сопротивления, «Макс. скорость» — жёсткий потолок.
          </p>
          <button
            type="button"
            className="chip-toggle"
            onClick={() => updateCar({ ...F1_2026_PRESET })}
            title="Эффективные значения, откалиброванные по FP3 Спа 2026; время круга ориентировочное (см. docs/LINE_SOLVER_DIAGNOSTICS.md)"
          >
            Пресет F1 2026
          </button>
          <button
            type="button"
            className="chip-toggle"
            onClick={() => updateCar({ ...CAR_DEFAULTS })}
            title="Вернуть параметры современной машины Формулы-1"
          >
            Сбросить к F1
          </button>
        </div>
      </section>
    </aside>
  );
}
