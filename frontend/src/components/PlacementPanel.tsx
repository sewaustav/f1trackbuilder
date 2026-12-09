import { getMap } from "../map/mapRef";
import { useProjectStore } from "../editor/store";
import { useUiStore } from "../app/uiStore";
import {
  BARRIER_SPECS,
  BARRIER_TYPES,
  TRACKSIDE_KINDS,
  tracksideHasCapacity,
  tracksideKindSpec,
  type Barrier,
  type BarrierType,
  type TracksideKind,
} from "../model/types";
import { NumberField } from "./NumberField";

function coordText(lat: number, lon: number): string {
  return `${lat.toFixed(4)}, ${lon.toFixed(4)}`;
}

export function BarrierPlacementSection() {
  const barriers = useProjectStore((s) => s.barriers);
  const selectedBarrierId = useProjectStore((s) => s.selectedBarrierId);
  const selectBarrier = useProjectStore((s) => s.selectBarrier);
  const deleteBarrier = useProjectStore((s) => s.deleteBarrier);
  const updateBarrier = useProjectStore((s) => s.updateBarrier);
  const tool = useProjectStore((s) => s.tool);
  const setTool = useProjectStore((s) => s.setTool);
  const barrierType = useUiStore((s) => s.barrierType);
  const setBarrierType = useUiStore((s) => s.setBarrierType);
  const showNotice = useUiStore((s) => s.showNotice);

  const focusBarrier = (barrier: Barrier) => {
    const first = barrier.points[0];
    const second = barrier.points[1];
    if (!first || !second) return;
    getMap()?.easeTo({
      center: [
        (first.lon + second.lon) / 2,
        (first.lat + second.lat) / 2,
      ],
      duration: 450,
    });
  };

  return (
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
          Барьер — независимая линия из двух кликов вне полотна. Клик по трассе
          автоматически съезжает точку на её край; на самой трассе барьер не ставится.
        </p>
        {barriers.length === 0 ? (
          <p className="corner-empty">Барьеров пока нет.</p>
        ) : (
          <div className="kerb-list">
            {barriers.map((barrier, i) => {
              const first = barrier.points[0];
              const second = barrier.points[1];
              if (!first || !second) return null;
              return (
                <div
                  key={barrier.id}
                  className={`kerb-row${selectedBarrierId === barrier.id ? " selected" : ""}`}
                  onClick={() => {
                    selectBarrier(barrier.id);
                    focusBarrier(barrier);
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
                      {coordText(first.lat, first.lon)} — {coordText(second.lat, second.lon)}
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
                      label="Широта 1"
                      value={first.lat}
                      min={-90}
                      max={90}
                      step={0.0001}
                      onChange={(lat) =>
                        updateBarrier(barrier.id, {
                          points: [
                            { lat, lon: first.lon },
                            { lat: second.lat, lon: second.lon },
                          ],
                        })
                      }
                    />
                    <NumberField
                      label="Долгота 1"
                      value={first.lon}
                      min={-180}
                      max={180}
                      step={0.0001}
                      onChange={(lon) =>
                        updateBarrier(barrier.id, {
                          points: [
                            { lat: first.lat, lon },
                            { lat: second.lat, lon: second.lon },
                          ],
                        })
                      }
                    />
                    <NumberField
                      label="Широта 2"
                      value={second.lat}
                      min={-90}
                      max={90}
                      step={0.0001}
                      onChange={(lat) =>
                        updateBarrier(barrier.id, {
                          points: [
                            { lat: first.lat, lon: first.lon },
                            { lat, lon: second.lon },
                          ],
                        })
                      }
                    />
                    <NumberField
                      label="Долгота 2"
                      value={second.lon}
                      min={-180}
                      max={180}
                      step={0.0001}
                      onChange={(lon) =>
                        updateBarrier(barrier.id, {
                          points: [
                            { lat: first.lat, lon: first.lon },
                            { lat: second.lat, lon },
                          ],
                        })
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
  );
}

export function TracksidePlacementSection() {
  const trackside = useProjectStore((s) => s.trackside);
  const selectedTracksideObjectId = useProjectStore((s) => s.selectedTracksideObjectId);
  const selectTracksideObject = useProjectStore((s) => s.selectTracksideObject);
  const deleteTracksideObject = useProjectStore((s) => s.deleteTracksideObject);
  const updateTracksideObject = useProjectStore((s) => s.updateTracksideObject);
  const tool = useProjectStore((s) => s.tool);
  const setTool = useProjectStore((s) => s.setTool);
  const tracksideKind = useUiStore((s) => s.tracksideKind);
  const setTracksideKind = useUiStore((s) => s.setTracksideKind);
  const showNotice = useUiStore((s) => s.showNotice);

  const focusObject = (id: string) => {
    selectTracksideObject(id);
    const object = trackside.find((item) => item.id === id);
    if (!object || object.points.length === 0) return;
    const lat =
      object.points.reduce((sum, point) => sum + point.lat, 0) / object.points.length;
    const lon =
      object.points.reduce((sum, point) => sum + point.lon, 0) / object.points.length;
    getMap()?.easeTo({ center: [lon, lat], duration: 450 });
  };

  return (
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
            showNotice(
              "Кликай вершины объекта (минимум 3), затем кликни по любой вершине, чтобы замкнуть контур",
            );
          }}
        >
          {tool === "trackside" ? "Рисуй контур…" : "Нарисовать объект"}
        </button>
        <p className="panel-hint">
          Все объекты — полигоны: три клика и больше задают площадь, контур
          замыкается автоматически кликом по вершине.
          {tracksideHasCapacity(tracksideKind)
            ? " У трибун и зон свободного размещения есть вместимость."
            : ""}
        </p>
        {trackside.length === 0 ? (
          <p className="corner-empty">Объектов пока нет.</p>
        ) : (
          <div className="kerb-list">
            {trackside.map((object, i) => {
              const spec = tracksideKindSpec(object.kind);
              const capacity = tracksideHasCapacity(object.kind);
              return (
                <div
                  key={object.id}
                  className={`kerb-row${selectedTracksideObjectId === object.id ? " selected" : ""}`}
                  onClick={() => focusObject(object.id)}
                  title="Перейти к объекту"
                >
                  <div className="kerb-row-top">
                    <span className="kerb-swatch" style={{ background: spec.color }} />
                    <b>
                      {spec.label} {i + 1}
                    </b>
                    <span className="kerb-side">
                      {object.points.length} вершин
                      {capacity ? ` · ${object.capacity ?? 0} мест` : ""}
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
                        onChange={(e) => {
                          const kind = e.target.value as TracksideKind;
                          updateTracksideObject(object.id, {
                            kind,
                            ...(tracksideHasCapacity(kind)
                              ? {}
                              : { capacity: undefined }),
                          });
                        }}
                      >
                        {TRACKSIDE_KINDS.map((t) => (
                          <option key={t.value} value={t.value}>
                            {t.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    {capacity ? (
                      <NumberField
                        label="Вместимость"
                        value={object.capacity ?? 0}
                        min={0}
                        max={300000}
                        step={500}
                        onChange={(capacityValue) =>
                          updateTracksideObject(object.id, {
                            capacity: capacityValue,
                          })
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
  );
}
