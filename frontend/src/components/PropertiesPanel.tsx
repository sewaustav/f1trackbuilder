import { useTrackAnalysis } from "../analysis/useTrackAnalysis";
import { runHomologation } from "../analysis/homologation";
import { useUiStore } from "../app/uiStore";
import { ProjectControls } from "./ProjectControls";
import {
  CAR_DEFAULTS,
  POINT_TYPES,
  selectSelectedPoint,
  useProjectStore,
} from "../editor/store";
import { pitLaneLengthM } from "../geometry/pitLane";
import { getMap } from "../map/mapRef";
import {
  BARRIER_SPECS,
  BARRIER_TYPES,
  DEFAULT_STRUCTURE_CLEARANCE,
  KERB_SIDES,
  KERB_SPECS,
  KERB_TYPES,
  RUNOFF_SPECS,
  RUNOFF_TYPES,
  STRUCTURE_KINDS,
  TRACKSIDE_KINDS,
  type BarrierType,
  type ElevationMode,
  type KerbSide,
  type KerbType,
  type PointType,
  type RunOffType,
  type TrackStructureKind,
  type TracksideKind,
} from "../model/types";
import { formatLength } from "../utils/format";

interface NumberFieldProps {
  label: string;
  value: number | null;
  step?: number;
  min?: number;
  max?: number;
  suffix?: string;
  onChange: (value: number) => void;
}

function NumberField({ label, value, step = 1, min, max, suffix, onChange }: NumberFieldProps) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      <span className="field-input">
        <input
          type="number"
          value={value ?? ""}
          step={step}
          min={min}
          max={max}
          onChange={(e) => {
            const parsed = Number(e.target.value);
            if (!Number.isFinite(parsed)) return;
            onChange(parsed);
          }}
        />
        {suffix ? <span className="field-suffix">{suffix}</span> : null}
      </span>
    </label>
  );
}

export function PropertiesPanel() {
  const point = useProjectStore(selectSelectedPoint);
  const points = useProjectStore((s) => s.points);
  const closed = useProjectStore((s) => s.closed);
  const startS = useProjectStore((s) => s.startS);
  const finishS = useProjectStore((s) => s.finishS);
  const kerbs = useProjectStore((s) => s.kerbs);
  const runoffs = useProjectStore((s) => s.runoffs);
  const structures = useProjectStore((s) => s.structures);
  const barriers = useProjectStore((s) => s.barriers);
  const trackside = useProjectStore((s) => s.trackside);
  const pitLane = useProjectStore((s) => s.pitLane);
  const selectedKerbId = useProjectStore((s) => s.selectedKerbId);
  const selectedRunoffId = useProjectStore((s) => s.selectedRunoffId);
  const selectedStructureId = useProjectStore((s) => s.selectedStructureId);
  const selectedBarrierId = useProjectStore((s) => s.selectedBarrierId);
  const selectedTracksideObjectId = useProjectStore((s) => s.selectedTracksideObjectId);
  const car = useProjectStore((s) => s.car);
  const updatePoint = useProjectStore((s) => s.updatePoint);
  const updateCar = useProjectStore((s) => s.updateCar);
  const deletePoint = useProjectStore((s) => s.deletePoint);
  const selectPoint = useProjectStore((s) => s.selectPoint);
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
  const updateBarrier = useProjectStore((s) => s.updateBarrier);
  const deleteBarrier = useProjectStore((s) => s.deleteBarrier);
  const selectBarrier = useProjectStore((s) => s.selectBarrier);
  const updateTracksideObject = useProjectStore((s) => s.updateTracksideObject);
  const deleteTracksideObject = useProjectStore((s) => s.deleteTracksideObject);
  const selectTracksideObject = useProjectStore((s) => s.selectTracksideObject);
  const setTool = useProjectStore((s) => s.setTool);
  const tool = useProjectStore((s) => s.tool);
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
  const barrierType = useUiStore((s) => s.barrierType);
  const setBarrierType = useUiStore((s) => s.setBarrierType);
  const tracksideKind = useUiStore((s) => s.tracksideKind);
  const setTracksideKind = useUiStore((s) => s.setTracksideKind);
  const showNotice = useUiStore((s) => s.showNotice);
  const toggleRightPanel = useUiStore((s) => s.toggleRightPanel);
  const analysis = useTrackAnalysis();

  const index = point ? points.findIndex((p) => p.id === point.id) + 1 : 0;
  const terrainEle = point ? analysis.profile.controlTerrain[index - 1] : undefined;
  const effectiveEle = point ? analysis.profile.controlEle[index - 1] : undefined;
  const pitLength = pitLaneLengthM(pitLane);
  const homologation = runHomologation(
    { closed, points, structures, pitLane },
    analysis,
  );

  const focusCorner = (apexS: number) => {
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
            {structures.length === 0 ? (
              <p className="corner-empty">Мостов и тоннелей пока нет.</p>
            ) : (
              <div className="kerb-list">
                {structures.map((structure, i) => (
                  <div
                    key={structure.id}
                    className={`kerb-row${selectedStructureId === structure.id ? " selected" : ""}`}
                    onClick={() =>
                      focusStructure(structure.id, structure.startS, structure.endS)
                    }
                    title="Перейти к сооружению"
                  >
                    <div className="kerb-row-top">
                      <span
                        className="kerb-swatch"
                        style={{
                          background:
                            structure.kind === "bridge" ? "#38bdf8" : "#0f172a",
                        }}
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
                      {Math.round(structure.startS)}–{Math.round(structure.endS)} м
                      {structure.endS < structure.startS ? " · через финиш" : ""} ·{" "}
                      {structure.kind === "bridge" ? "над землёй" : "под землёй"}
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
                        label="Просвет"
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
                ))}
              </div>
            )}
          </div>
        </section>
      ) : null}

      <section className="panel-section">
        <h2 className="panel-title">Барьеры · {barriers.length}</h2>
        <div className="panel-body">
          <label className="field">
            <span className="field-label">Тип барьера</span>
            <select
              value={barrierType}
              onChange={(e) => setBarrierType(e.target.value as BarrierType)}
            >
              {BARRIER_TYPES.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className={`ghost-button place-button${tool === "barrier" ? " active" : ""}`}
            onClick={() => {
              setTool("barrier");
              showNotice("Кликни в любом месте карты, чтобы поставить барьер");
            }}
          >
            {tool === "barrier" ? "Кликай по карте…" : "Поставить барьер на карту"}
          </button>
          <p className="panel-hint">
            Барьеры не привязаны к трассе: ставятся в любой точке карты. Тип и
            координаты можно изменить ниже.
          </p>
          {barriers.length === 0 ? (
            <p className="corner-empty">Барьеров пока нет.</p>
          ) : (
            <div className="kerb-list">
              {barriers.map((barrier, i) => (
                <div
                  key={barrier.id}
                  className={`kerb-row${selectedBarrierId === barrier.id ? " selected" : ""}`}
                  onClick={() => {
                    selectBarrier(barrier.id);
                    getMap()?.easeTo({
                      center: [barrier.lon, barrier.lat],
                      duration: 450,
                    });
                  }}
                  title="Перейти к барьеру"
                >
                  <div className="kerb-row-top">
                    <span
                      className="kerb-swatch"
                      style={{ background: BARRIER_SPECS[barrier.type].color }}
                    />
                    <b>
                      {BARRIER_SPECS[barrier.type].label} {i + 1}
                    </b>
                    <span className="kerb-side">
                      {barrier.lat.toFixed(4)}, {barrier.lon.toFixed(4)}
                    </span>
                    <button
                      type="button"
                      className="kerb-delete"
                      onClick={(e) => {
                        e.stopPropagation();
                        deleteBarrier(barrier.id);
                      }}
                      title="Удалить барьер"
                    >
                      ✕
                    </button>
                  </div>
                  <div
                    className="kerb-row-controls"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <label className="field">
                      <span className="field-label">Тип</span>
                      <select
                        value={barrier.type}
                        onChange={(e) =>
                          updateBarrier(barrier.id, {
                            type: e.target.value as BarrierType,
                          })
                        }
                      >
                        {BARRIER_TYPES.map((t) => (
                          <option key={t.value} value={t.value}>
                            {t.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <NumberField
                      label="Широта"
                      value={barrier.lat}
                      min={-90}
                      max={90}
                      step={0.0001}
                      onChange={(lat) => updateBarrier(barrier.id, { lat })}
                    />
                    <NumberField
                      label="Долгота"
                      value={barrier.lon}
                      min={-180}
                      max={180}
                      step={0.0001}
                      onChange={(lon) => updateBarrier(barrier.id, { lon })}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      <section className="panel-section">
        <h2 className="panel-title">Инфраструктура · {trackside.length}</h2>
        <div className="panel-body">
          <label className="field">
            <span className="field-label">Тип объекта</span>
            <select
              value={tracksideKind}
              onChange={(e) => setTracksideKind(e.target.value as TracksideKind)}
            >
              {TRACKSIDE_KINDS.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className={`ghost-button place-button${tool === "trackside" ? " active" : ""}`}
            onClick={() => {
              setTool("trackside");
              showNotice("Кликни в любом месте карты, чтобы поставить объект");
            }}
          >
            {tool === "trackside" ? "Кликай по карте…" : "Поставить объект на карту"}
          </button>
          <p className="panel-hint">
            Инфраструктура не привязана к трассе: трибуны, зоны свободного
            размещения, здание боксов, здания команд, медиацентр и служебные
            постройки ставятся в любой точке карты.
          </p>
          {trackside.length === 0 ? (
            <p className="corner-empty">Объектов пока нет.</p>
          ) : (
            <div className="kerb-list">
              {trackside.map((object, i) => {
                const spec =
                  TRACKSIDE_KINDS.find((t) => t.value === object.kind) ??
                  TRACKSIDE_KINDS[0];
                return (
                  <div
                    key={object.id}
                    className={`kerb-row${selectedTracksideObjectId === object.id ? " selected" : ""}`}
                    onClick={() => {
                      selectTracksideObject(object.id);
                      getMap()?.easeTo({
                        center: [object.lon, object.lat],
                        duration: 450,
                      });
                    }}
                    title="Перейти к объекту"
                  >
                    <div className="kerb-row-top">
                      <span
                        className="kerb-swatch"
                        style={{ background: spec.color }}
                      />
                      <b>
                        {spec.label} {i + 1}
                      </b>
                      <span className="kerb-side">
                        {object.lat.toFixed(4)}, {object.lon.toFixed(4)}
                      </span>
                      <button
                        type="button"
                        className="kerb-delete"
                        onClick={(e) => {
                          e.stopPropagation();
                          deleteTracksideObject(object.id);
                        }}
                        title="Удалить объект"
                      >
                        ✕
                      </button>
                    </div>
                    <div
                      className="kerb-row-controls"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <label className="field">
                        <span className="field-label">Тип</span>
                        <select
                          value={object.kind}
                          onChange={(e) =>
                            updateTracksideObject(object.id, {
                              kind: e.target.value as TracksideKind,
                            })
                          }
                        >
                          {TRACKSIDE_KINDS.map((t) => (
                            <option key={t.value} value={t.value}>
                              {t.label}
                            </option>
                          ))}
                        </select>
                      </label>
                      <NumberField
                        label="Широта"
                        value={object.lat}
                        min={-90}
                        max={90}
                        step={0.0001}
                        onChange={(lat) => updateTracksideObject(object.id, { lat })}
                      />
                      <NumberField
                        label="Долгота"
                        value={object.lon}
                        min={-180}
                        max={180}
                        step={0.0001}
                        onChange={(lon) => updateTracksideObject(object.id, { lon })}
                      />
                      {object.kind === "stand" ? (
                        <NumberField
                          label="Вместимость"
                          value={object.capacity ?? 0}
                          min={0}
                          max={300000}
                          step={500}
                          onChange={(capacity) =>
                            updateTracksideObject(object.id, { capacity })
                          }
                        />
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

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
                Критических пересечений без моста или тоннеля не найдено.
              </p>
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
            <p className="panel-hint">
              Это предварительный чекер: интерфейс уже разделён на правила, чтобы
              позже добавить полный регламент FIA и финальную категорию.
            </p>
          </div>
        </section>
      ) : null}

      {points.length >= 2 ? (
        <section className="panel-section">
          <h2 className="panel-title">Повороты · {analysis.corners.length}</h2>
          <div className="panel-body corner-panel">
            {analysis.corners.length === 0 ? (
              <p className="corner-empty">
                Нет зон с радиусом меньше 250 м — трасса читается как плавная.
              </p>
            ) : (
              <div className="corner-list">
                {analysis.corners.map((corner, i) => (
                  <button
                    key={`${corner.apexS}-${i}`}
                    type="button"
                    className="corner-row"
                    onClick={() => focusCorner(corner.apexS)}
                    title="Перейти к повороту"
                  >
                    <span className={`corner-dir ${corner.direction}`}>
                      {corner.direction === "right" ? "↻" : "↺"}
                    </span>
                    <span className="corner-name">T{i + 1}</span>
                    <span className="corner-meta">
                      R {Math.round(corner.minRadiusM)} м
                    </span>
                    <b className="corner-speed">{Math.round(corner.minSpeedKph)} км/ч</b>
                  </button>
                ))}
              </div>
            )}
          </div>
        </section>
      ) : null}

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
