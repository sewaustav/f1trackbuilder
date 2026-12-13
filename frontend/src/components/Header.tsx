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

import { useEffect, useState } from "react";

import { API_BASE, getHealth } from "../api/client";
import { selectTrackProject, useProjectStore } from "../editor/store";
import { useUiStore, type BaseLayer } from "../app/uiStore";
import { cachedAnalysis } from "../analysis/analysisStore";
import {
  analysisInputFromState,
  analysisSignature,
  analyzeInput,
} from "../analysis/input";
import { useAuthStore } from "../auth/store";
import { EXPORT_FORMATS, exportTrack, type ExportFormat } from "../export";
import { requestNewProject } from "../editor/useUnsavedGuard";
import { AccountMenu } from "./AccountMenu";

type Health = "checking" | "ok" | "down";

const SYNC_LABELS: Record<string, string> = {
  local: "Локально",
  dirty: "Не сохранено",
  syncing: "Синхронизация…",
  synced: "Сохранено",
  offline: "Офлайн",
  conflict: "Конфликт",
};

export function Header() {
  const name = useProjectStore((s) => s.name);
  const setName = useProjectStore((s) => s.setName);
  const syncStatus = useProjectStore((s) => s.syncStatus);
  const dirty = useProjectStore((s) => s.dirty);
  const autoSync = useUiStore((s) => s.autoSync);
  const authenticated = useAuthStore((s) => s.status === "authenticated");
  const baseLayer = useUiStore((s) => s.baseLayer);
  const setBaseLayer = useUiStore((s) => s.setBaseLayer);
  const rightPanelOpen = useUiStore((s) => s.rightPanelOpen);
  const bottomPanelOpen = useUiStore((s) => s.bottomPanelOpen);
  const showPoints = useUiStore((s) => s.showPoints);
  const toggleRightPanel = useUiStore((s) => s.toggleRightPanel);
  const toggleBottomPanel = useUiStore((s) => s.toggleBottomPanel);
  const togglePoints = useUiStore((s) => s.togglePoints);
  const showNotice = useUiStore((s) => s.showNotice);
  const [exportFormat, setExportFormat] = useState<ExportFormat>("geojson");
  const [health, setHealth] = useState<Health>("checking");

  const handleExport = () => {
    const state = useProjectStore.getState();
    if (state.points.length < 2) {
      showNotice("Поставь минимум две точки, чтобы экспортировать трассу");
      return;
    }
    const info = EXPORT_FORMATS.find((item) => item.id === exportFormat);
    try {
      const input = analysisInputFromState(state);
      const signature = analysisSignature(input);
      const analysis = cachedAnalysis(signature) ?? analyzeInput(input);
      const project = selectTrackProject(state);
      const text = exportTrack(exportFormat, { project, analysis });
      const blob = new Blob([text], { type: info?.mime ?? "application/octet-stream" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `${state.name || "track"}${info?.extension ?? ".txt"}`;
      link.click();
      URL.revokeObjectURL(url);
      showNotice(`Экспортировано: ${info?.label ?? exportFormat}`);
    } catch (error) {
      showNotice(error instanceof Error ? error.message : "Не удалось экспортировать");
    }
  };

  useEffect(() => {
    let alive = true;
    const check = async () => {
      try {
        const data = await getHealth();
        if (alive) setHealth(data.database === "up" ? "ok" : "down");
      } catch {
        if (alive) setHealth("down");
      }
    };
    void check();
    const timer = window.setInterval(check, 20000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, []);

  return (
    <header className="app-header">
      <div className="brand">
        <span className="brand-mark">F1</span>
        <span className="brand-name">Track Builder</span>
      </div>

      <input
        className="project-name"
        value={name}
        onChange={(e) => setName(e.target.value)}
        aria-label="Название трассы"
      />

      <div className="header-spacer" />

      <div className="segmented" title="Базовая карта">
        {(["street", "satellite"] as BaseLayer[]).map((layer) => (
          <button
            key={layer}
            type="button"
            className={baseLayer === layer ? "active" : ""}
            onClick={() => setBaseLayer(layer)}
          >
            {layer === "street" ? "Карта" : "Спутник"}
          </button>
        ))}
      </div>

      <div className="segmented panel-toggles" title="Панели интерфейса">
        <button
          type="button"
          className={showPoints ? "active" : ""}
          onClick={togglePoints}
          title="Показать или скрыть контрольные точки (H)"
        >
          Точки
        </button>
        <button
          type="button"
          className={bottomPanelOpen ? "active" : ""}
          onClick={toggleBottomPanel}
          title="Нижняя панель профилей (P)"
        >
          Профили
        </button>
        <button
          type="button"
          className={rightPanelOpen ? "active" : ""}
          onClick={toggleRightPanel}
          title="Панель свойств (B)"
        >
          Свойства
        </button>
      </div>

      <span
        className={`health health-${health}`}
        title={`API: ${API_BASE}${health === "down" ? " (недоступен)" : ""}`}
      >
        <span className="health-dot" />
        {health === "ok" ? "API" : health === "checking" ? "…" : "offline"}
      </span>

      <span
        className={`sync-badge sync-${syncStatus}${dirty ? " sync-dirty" : ""}`}
        title={
          authenticated && !autoSync
            ? "Автосинхронизация выключена: изменения уйдут на сервер только по кнопке «Сохранить в облако»."
            : "Состояние сохранения проекта"
        }
      >
        {authenticated && !autoSync && syncStatus === "local"
          ? "Только локально"
          : (SYNC_LABELS[syncStatus] ?? syncStatus)}
      </span>

      <AccountMenu />

      <div className="export-controls" title="Экспорт трассы">
        <select
          value={exportFormat}
          onChange={(e) => setExportFormat(e.target.value as ExportFormat)}
          aria-label="Формат экспорта"
        >
          {EXPORT_FORMATS.map((format) => (
            <option key={format.id} value={format.id}>
              {format.label}
              {format.ready ? "" : " (скоро)"}
            </option>
          ))}
        </select>
        <button type="button" className="ghost-button" onClick={handleExport}>
          Экспорт
        </button>
      </div>

      <button
        type="button"
        className="ghost-button"
        onClick={requestNewProject}
      >
        Новая
      </button>
    </header>
  );
}
