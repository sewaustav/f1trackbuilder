import { useRef, useState } from "react";

import { useUiStore } from "../app/uiStore";
import { selectTrackProject, useProjectStore } from "../editor/store";
import { importTrackFromGeoJson } from "../export/import";
import { fitTrack } from "../map/mapRef";
import {
  deleteLocalProject,
  listLocalProjects,
  loadLocalProject,
  saveLocalProject,
} from "../persistence/localProjects";

function stripExtension(fileName: string): string {
  return (
    fileName.replace(/\.(geojson|json)$/i, "").trim() || "Импортированная трасса"
  );
}

/**
 * Import / local save controls. Local saves live in localStorage; the current
 * project is also autosaved by `useProjectPersistence`.
 */
export function ProjectControls() {
  const fileRef = useRef<HTMLInputElement>(null);
  const showNotice = useUiStore((s) => s.showNotice);
  const [saved, setSaved] = useState(() => listLocalProjects());
  const [selectedId, setSelectedId] = useState("");

  const refresh = () => {
    const next = listLocalProjects();
    setSaved(next);
    return next;
  };

  const handleImport = async (file: File) => {
    try {
      const text = await file.text();
      const { project, warnings } = importTrackFromGeoJson(text, stripExtension(file.name));
      useProjectStore.getState().loadProject(project);
      fitTrack(project.points);
      const warning = warnings.length > 0 ? ` ${warnings.join(" ")}` : "";
      showNotice(
        `Импортировано: «${project.name}», точек ${project.points.length}.${warning}`,
      );
    } catch (error) {
      showNotice(
        error instanceof Error ? error.message : "Не удалось импортировать GeoJSON",
      );
    }
  };

  const handleSave = () => {
    const state = useProjectStore.getState();
    if (state.points.length < 2) {
      showNotice("Поставь минимум две точки, чтобы сохранить трассу");
      return;
    }
    try {
      const meta = saveLocalProject(selectTrackProject(state));
      refresh();
      setSelectedId(meta.id);
      showNotice(`Сохранено локально: «${meta.name}»`);
    } catch (error) {
      showNotice(error instanceof Error ? error.message : "Не удалось сохранить");
    }
  };

  const handleLoad = (id: string) => {
    setSelectedId(id);
    if (!id) return;
    const project = loadLocalProject(id);
    if (!project) {
      refresh();
      showNotice("Локальная трасса не найдена или повреждена");
      return;
    }
    useProjectStore.getState().loadProject(project);
    fitTrack(project.points);
    showNotice(`Загружено: «${project.name}»`);
  };

  const handleDelete = () => {
    if (!selectedId) return;
    deleteLocalProject(selectedId);
    setSelectedId("");
    refresh();
    showNotice("Локальная копия удалена");
  };

  return (
    <div className="project-controls" title="Импорт и локальные сохранения">
      <input
        ref={fileRef}
        type="file"
        accept=".geojson,.json,application/geo+json,application/json"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void handleImport(file);
        }}
      />
      <button
        type="button"
        className="ghost-button"
        onClick={() => fileRef.current?.click()}
        title="Импортировать GeoJSON или сохранённый проект"
      >
        Импорт
      </button>
      <button
        type="button"
        className="ghost-button"
        onClick={handleSave}
        title="Сохранить трассу в браузере"
      >
        Сохранить
      </button>
      <select
        value={selectedId}
        onChange={(event) => handleLoad(event.target.value)}
        aria-label="Локальные трассы"
        title="Загрузить сохранённую трассу"
        disabled={saved.length === 0}
      >
        <option value="">
          {saved.length === 0 ? "Нет сохранений" : `Локальные · ${saved.length}`}
        </option>
        {saved.map((item) => (
          <option key={item.id} value={item.id}>
            {item.name} · {item.points} т.
          </option>
        ))}
      </select>
      <button
        type="button"
        className="ghost-button project-delete"
        onClick={handleDelete}
        disabled={!selectedId}
        title="Удалить выбранную локальную копию"
      >
        ×
      </button>
    </div>
  );
}
