import { useProjectStore } from "../editor/store";
import { fitTrack } from "../map/mapRef";
import type { Tool } from "../model/types";
import {
  BARRIER_SPECS,
  BARRIER_TYPES,
  KERB_SPECS,
  KERB_TYPES,
  RUNOFF_SPECS,
  RUNOFF_TYPES,
  STRUCTURE_KINDS,
  TRACKSIDE_KINDS,
  type BarrierType,
  type KerbType,
  type RunOffType,
  type TrackStructureKind,
  type TracksideKind,
} from "../model/types";
import { useUiStore } from "../app/uiStore";

interface ToolDef {
  id: Tool;
  icon: string;
  label: string;
  hotkey: string;
}

const GEOMETRY_TOOLS: ToolDef[] = [
  { id: "draw", icon: "✎", label: "Рисовать", hotkey: "D" },
  { id: "select", icon: "↖", label: "Выбор", hotkey: "V" },
  { id: "insert", icon: "⊹", label: "Вставить", hotkey: "I" },
  { id: "close", icon: "◎", label: "Замкнуть", hotkey: "C" },
];

const TIMING_TOOLS: ToolDef[] = [
  { id: "start", icon: "🏁", label: "Старт", hotkey: "S" },
  { id: "finish", icon: "⚑", label: "Финиш", hotkey: "G" },
];

const SURFACE_TOOLS: ToolDef[] = [
  { id: "kerb", icon: "▰", label: "Поребрик", hotkey: "K" },
  { id: "runoff", icon: "▱", label: "Вылет", hotkey: "O" },
  { id: "structure", icon: "⌒", label: "Мост", hotkey: "T" },
  { id: "barrier", icon: "🧱", label: "Барьер", hotkey: "N" },
  { id: "trackside", icon: "🏟", label: "Инфра", hotkey: "J" },
];

const PIT_TOOLS: ToolDef[] = [
  { id: "pit", icon: "⏠", label: "Пит-лейн", hotkey: "L" },
  { id: "pitLimit", icon: "⏱", label: "Лимитатор", hotkey: "M" },
];

function isToolDisabled(
  tool: Tool,
  closed: boolean,
  pointsCount: number,
  pitPointsCount: number,
): boolean {
  if (tool === "close" || tool === "draw") return closed;
  if (tool === "start" || tool === "finish") return !closed;
  if (tool === "kerb" || tool === "runoff" || tool === "structure") {
    return pointsCount < 2;
  }
  if (tool === "barrier") {
    return !closed;
  }
  if (tool === "trackside") return pointsCount < 2;
  if (tool === "pit") return pointsCount < 2;
  if (tool === "pitLimit") return pitPointsCount < 2;
  return false;
}

export function Toolbar() {
  const tool = useProjectStore((s) => s.tool);
  const closed = useProjectStore((s) => s.closed);
  const points = useProjectStore((s) => s.points);
  const pitPoints = useProjectStore((s) => s.pitLane.points);
  const selectedPointId = useProjectStore((s) => s.selectedPointId);
  const historyLength = useProjectStore((s) => s.history.length);
  const futureLength = useProjectStore((s) => s.future.length);

  const setTool = useProjectStore((s) => s.setTool);
  const reopenTrack = useProjectStore((s) => s.reopenTrack);
  const undo = useProjectStore((s) => s.undo);
  const redo = useProjectStore((s) => s.redo);
  const deletePoint = useProjectStore((s) => s.deletePoint);
  const recalculateLine = useProjectStore((s) => s.recalculateLine);
  const showNotice = useUiStore((s) => s.showNotice);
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

  const renderTool = (t: ToolDef) => {
    const isDisabled = isToolDisabled(t.id, closed, points.length, pitPoints.length);
    return (
      <button
        key={t.id}
        type="button"
        className={`tool-button${tool === t.id && !isDisabled ? " active" : ""}`}
        onClick={() => {
          if (isDisabled) {
            if (t.id === "close") {
              showNotice("Трасса уже замкнута. Нажми R, чтобы разомкнуть");
            } else if (t.id === "start" || t.id === "finish") {
              showNotice("Старт и финиш доступны только на замкнутой трассе");
            } else if (t.id === "kerb" || t.id === "runoff" || t.id === "structure") {
              showNotice("Поставь минимум две точки, чтобы размечать трассу");
            } else if (t.id === "barrier") {
              showNotice("Барьеры ставятся на замкнутой трассе");
            } else if (t.id === "trackside") {
              showNotice("Поставь минимум две точки, чтобы размещать инфраструктуру");
            } else if (t.id === "pit") {
              showNotice("Поставь минимум две точки, чтобы рисовать пит-лейн");
            } else if (t.id === "pitLimit") {
              showNotice("Сначала нарисуй минимум две точки пит-лейна");
            }
            return;
          }
          setTool(t.id);
        }}
        disabled={isDisabled}
        title={`${t.label} (${t.hotkey})`}
      >
        <span className="tool-icon">{t.icon}</span>
        <span className="tool-label">{t.label}</span>
      </button>
    );
  };

  return (
    <aside className="toolbar">
      <div className="toolbar-group">{GEOMETRY_TOOLS.map(renderTool)}</div>
      <div className="toolbar-separator" />
      <div className="toolbar-group">{TIMING_TOOLS.map(renderTool)}</div>
      <div className="toolbar-separator" />
      <div className="toolbar-group">{SURFACE_TOOLS.map(renderTool)}</div>

      {tool === "kerb" ? (
        <div className="tool-options">
          <span className="tool-options-title">Тип поребрика</span>
          <select
            value={kerbType}
            onChange={(e) => setKerbType(e.target.value as KerbType)}
            title="Все типы поребриков"
          >
            {KERB_TYPES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
          <span className="tool-options-desc">{KERB_SPECS[kerbType].description}</span>
        </div>
      ) : null}

      {tool === "runoff" ? (
        <div className="tool-options">
          <span className="tool-options-title">Тип вылета</span>
          <select
            value={runoffType}
            onChange={(e) => setRunoffType(e.target.value as RunOffType)}
            title="Все типы зон вылета"
          >
            {RUNOFF_TYPES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
          <span className="tool-options-desc">{RUNOFF_SPECS[runoffType].description}</span>
        </div>
      ) : null}

      {tool === "structure" ? (
        <div className="tool-options">
          <span className="tool-options-title">Сооружение</span>
          <select
            value={structureKind}
            onChange={(e) => setStructureKind(e.target.value as TrackStructureKind)}
            title="Мост или тоннель"
          >
            {STRUCTURE_KINDS.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
          <span className="tool-options-desc">
            {structureKind === "bridge"
              ? "Поднятие трассы над землёй для пересечения с другой частью круга."
              : "Опускание трассы под землю; пересечение остаётся читаемым."}
          </span>
        </div>
      ) : null}

      {tool === "barrier" ? (
        <div className="tool-options">
          <span className="tool-options-title">Тип барьера</span>
          <select
            value={barrierType}
            onChange={(e) => setBarrierType(e.target.value as BarrierType)}
            title="Типы барьеров"
          >
            {BARRIER_TYPES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
          <span className="tool-options-desc">{BARRIER_SPECS[barrierType].description}</span>
        </div>
      ) : null}

      {tool === "trackside" ? (
        <div className="tool-options">
          <span className="tool-options-title">Инфраструктура</span>
          <select
            value={tracksideKind}
            onChange={(e) => setTracksideKind(e.target.value as TracksideKind)}
            title="Тип объекта у трассы"
          >
            {TRACKSIDE_KINDS.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
          <span className="tool-options-desc">
            Клик по трассе ставит объект: трибуны, посты маршалов, здания, mix zone,
            парковки.
          </span>
        </div>
      ) : null}

      <div className="toolbar-separator" />
      <div className="toolbar-group">{PIT_TOOLS.map(renderTool)}</div>

      <div className="toolbar-separator" />

      <div className="toolbar-group">
        <button
          type="button"
          className="tool-button"
          onClick={() => {
            recalculateLine();
            showNotice("Гоночная линия пересчитана");
          }}
          disabled={points.length < 2}
          title="Пересчитать гоночную линию"
        >
          <span className="tool-icon">↻</span>
          <span className="tool-label">Линия</span>
        </button>
        <button
          type="button"
          className="tool-button"
          onClick={reopenTrack}
          disabled={!closed}
          title="Разомкнуть трассу (R)"
        >
          <span className="tool-icon">◌</span>
          <span className="tool-label">Разомкнуть</span>
        </button>
        <button
          type="button"
          className="tool-button"
          onClick={undo}
          disabled={historyLength === 0}
          title="Отменить (Ctrl+Z)"
        >
          <span className="tool-icon">↶</span>
          <span className="tool-label">Отменить</span>
        </button>
        <button
          type="button"
          className="tool-button"
          onClick={redo}
          disabled={futureLength === 0}
          title="Повторить (Ctrl+Shift+Z)"
        >
          <span className="tool-icon">↷</span>
          <span className="tool-label">Повторить</span>
        </button>
        <button
          type="button"
          className="tool-button"
          onClick={() => selectedPointId && deletePoint(selectedPointId)}
          disabled={!selectedPointId}
          title="Удалить точку (Delete)"
        >
          <span className="tool-icon danger">✕</span>
          <span className="tool-label">Удалить</span>
        </button>
        <button
          type="button"
          className="tool-button"
          onClick={() => fitTrack(points)}
          disabled={points.length === 0}
          title="Показать всю трассу (F)"
        >
          <span className="tool-icon">⛶</span>
          <span className="tool-label">Вся трасса</span>
        </button>
      </div>
    </aside>
  );
}
