import { getMap } from "../map/mapRef";
import { useProjectStore } from "../editor/store";
import { useUiStore } from "../app/uiStore";
import {
  BARRIER_SPECS,
  BARRIER_TYPES,
  MIN_BARRIER_POINTS,
  MIN_TRACKSIDE_POINTS,
  TRACKSIDE_KINDS,
  tracksideHasCapacity,
  tracksideKindSpec,
  type Barrier,
  type BarrierType,
  type CornerMarker,
  type TracksideKind,
} from "../model/types";
import { NumberField } from "./NumberField";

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
  const barrierDraft = useUiStore((s) => s.barrierDraft);
  const clearBarrierDraft = useUiStore((s) => s.clearBarrierDraft);
  const collapsePanels = useUiStore((s) => s.collapsePanels);
  const addBarrier = useProjectStore((s) => s.addBarrier);
  const showNotice = useUiStore((s) => s.showNotice);

  const finishBarrier = () => {
    if (barrierDraft.length < MIN_BARRIER_POINTS) {
      showNotice("Для барьера нужно минимум две точки");
      return;
    }
    addBarrier({
      type: barrierType,
      points: barrierDraft.map((point) => ({ ...point })),
    });
    clearBarrierDraft();
    showNotice("Барьер завершён. Кликни по карте, чтобы начать новый.");
  };

  const focusBarrier = (barrier: Barrier) => {
    if (barrier.points.length === 0) return;
    const lat =
      barrier.points.reduce((sum, point) => sum + point.lat, 0) / barrier.points.length;
    const lon =
      barrier.points.reduce((sum, point) => sum + point.lon, 0) / barrier.points.length;
    getMap()?.easeTo({ center: [lon, lat], duration: 450 });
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
            collapsePanels();
            showNotice(
              "Кликай точки барьера по порядку. Enter или кнопка «Завершить» зафиксирует цепочку.",
            );
          }}
        >
          {tool === "barrier" ? "Кликай по карте…" : "Поставить барьер на карту"}
        </button>
        {tool === "barrier" ? (
          <button
            type="button"
            className="ghost-button small"
            onClick={finishBarrier}
            disabled={barrierDraft.length < MIN_BARRIER_POINTS}
          >
            Завершить барьер · {barrierDraft.length}
          </button>
        ) : null}
        <p className="panel-hint">
          Барьер — непрерывная цепочка: каждый клик продолжает линию, Enter или
          «Завершить» фиксирует её. Клик по трассе автоматически съезжает точку
          на её край; на самой трассе барьер не ставится.
        </p>
        {barriers.length === 0 ? (
          <p className="corner-empty">Барьеров пока нет.</p>
        ) : (
          <div className="kerb-list">
            {barriers.map((barrier, i) => {
              if (barrier.points.length < MIN_BARRIER_POINTS) return null;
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
                    <span className="kerb-side">{barrier.points.length} точек</span>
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
  const tracksideDraft = useUiStore((s) => s.tracksideDraft);
  const clearTracksideDraft = useUiStore((s) => s.clearTracksideDraft);
  const collapsePanels = useUiStore((s) => s.collapsePanels);
  const addTracksideObject = useProjectStore((s) => s.addTracksideObject);
  const showNotice = useUiStore((s) => s.showNotice);

  const finishTrackside = () => {
    if (tracksideDraft.length < MIN_TRACKSIDE_POINTS) {
      showNotice("Для объекта нужно минимум три вершины");
      return;
    }
    const kind = tracksideKind;
    addTracksideObject({
      kind,
      points: tracksideDraft.map((point) => ({ ...point })),
      ...(tracksideHasCapacity(kind) ? { capacity: 5000 } : {}),
    });
    clearTracksideDraft();
    showNotice("Объект завершён. Кликни по карте, чтобы нарисовать следующий.");
  };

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
            collapsePanels();
            showNotice(
              "Кликай вершины объекта (минимум 3). Замкни контур кликом по первой вершине или Enter.",
            );
          }}
        >
          {tool === "trackside" ? "Рисуй контур…" : "Нарисовать объект"}
        </button>
        {tool === "trackside" ? (
          <button
            type="button"
            className="ghost-button small"
            onClick={finishTrackside}
            disabled={tracksideDraft.length < MIN_TRACKSIDE_POINTS}
          >
            Замкнуть контур · {tracksideDraft.length}
          </button>
        ) : null}
        <p className="panel-hint">
          Все объекты — полигоны: три клика и больше задают площадь, число вершин
          не ограничено восемью. Замкни контур кликом по первой вершине или Enter.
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

export function CornerPlacementSection() {
  const corners = useProjectStore((s) => s.corners);
  const selectedCornerId = useProjectStore((s) => s.selectedCornerId);
  const selectCorner = useProjectStore((s) => s.selectCorner);
  const deleteCorner = useProjectStore((s) => s.deleteCorner);
  const updateCorner = useProjectStore((s) => s.updateCorner);
  const tool = useProjectStore((s) => s.tool);
  const setTool = useProjectStore((s) => s.setTool);
  const cornerNumber = useUiStore((s) => s.cornerNumber);
  const setCornerNumber = useUiStore((s) => s.setCornerNumber);
  const cornerName = useUiStore((s) => s.cornerName);
  const setCornerName = useUiStore((s) => s.setCornerName);
  const showNotice = useUiStore((s) => s.showNotice);

  const focusCorner = (corner: CornerMarker) => {
    selectCorner(corner.id);
    getMap()?.easeTo({ center: [corner.lon, corner.lat], duration: 450 });
  };

  return (
    <section className="panel-section">
      <h2 className="panel-title">Повороты вручную · {corners.length}</h2>
      <div className="panel-body">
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
          onClick={() => {
            setTool("corner");
            showNotice(
              "Клик по трассе ставит маркер на осевую, клик рядом — свободно. Номер и название можно задать заранее.",
            );
          }}
        >
          {tool === "corner" ? "Кликай по карте…" : "Поставить поворот на карту"}
        </button>
        <p className="panel-hint">
          Каждый клик добавляет маркер. Если номер пустой, он подставится по
          порядку. Номер — строка, поэтому подходят `3a` и `10`. Автоматический
          список поворотов выше остаётся справочным.
        </p>
        {corners.length === 0 ? (
          <p className="corner-empty">Ручных маркеров пока нет.</p>
        ) : (
          <div className="kerb-list">
            {corners.map((corner) => (
              <div
                key={corner.id}
                className={`kerb-row${selectedCornerId === corner.id ? " selected" : ""}`}
                onClick={() => focusCorner(corner)}
                title="Перейти к повороту"
              >
                <div className="kerb-row-top">
                  <span className="kerb-swatch" style={{ background: "#e10600" }} />
                  <b>
                    T{corner.number}
                    {corner.name ? ` · ${corner.name}` : ""}
                  </b>
                  <button
                    type="button"
                    className="kerb-delete"
                    onClick={(e) => {
                      e.stopPropagation();
                      deleteCorner(corner.id);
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
                      value={corner.number}
                      onChange={(e) =>
                        updateCorner(corner.id, { number: e.target.value })
                      }
                    />
                  </label>
                  <label className="field">
                    <span className="field-label">Название</span>
                    <input
                      type="text"
                      value={corner.name ?? ""}
                      placeholder="необязательно"
                      onChange={(e) =>
                        updateCorner(corner.id, {
                          name: e.target.value || undefined,
                        })
                      }
                    />
                  </label>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
