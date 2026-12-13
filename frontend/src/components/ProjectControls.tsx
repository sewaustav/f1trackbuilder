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

import { useCallback, useEffect, useRef, useState } from "react";

import { ApiError, type ProjectSummary } from "../api/client";
import {
  deleteCloudProject,
  listCloudProjects,
  loadCloudProject,
  saveCloudProject,
} from "../api/projects";
import { useUiStore } from "../app/uiStore";
import { useAuthStore } from "../auth/store";
import { selectTrackProject, useProjectStore } from "../editor/store";
import { importTrackFromGeoJson } from "../export/import";
import { focusProject } from "../map/mapRef";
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
 * Import + local and cloud project controls. Local saves live in localStorage;
 * the current project is also backed up by `useProjectPersistence`.
 */
export function ProjectControls() {
  const fileRef = useRef<HTMLInputElement>(null);
  const showNotice = useUiStore((s) => s.showNotice);
  const autoSync = useUiStore((s) => s.autoSync);
  const setAutoSync = useUiStore((s) => s.setAutoSync);
  const authenticated = useAuthStore((s) => s.status === "authenticated");

  const [saved, setSaved] = useState(() => listLocalProjects());
  const [selectedId, setSelectedId] = useState("");
  const [cloud, setCloud] = useState<ProjectSummary[]>([]);
  const [cloudId, setCloudId] = useState("");
  const [busy, setBusy] = useState(false);

  const refresh = () => {
    const next = listLocalProjects();
    setSaved(next);
    return next;
  };

  const refreshCloud = useCallback(async () => {
    if (!authenticated) {
      setCloud([]);
      setCloudId("");
      return;
    }
    try {
      const result = await listCloudProjects();
      setCloud(result.projects);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) return;
      showNotice(
        error instanceof Error
          ? error.message
          : "Не удалось загрузить облачные проекты",
      );
    }
  }, [authenticated, showNotice]);

  useEffect(() => {
    void refreshCloud();
  }, [refreshCloud]);

  const handleImport = async (file: File) => {
    try {
      const text = await file.text();
      const { project, warnings } = importTrackFromGeoJson(
        text,
        stripExtension(file.name),
      );
      useProjectStore.getState().loadProject(project);
      focusProject(project.points, project.view);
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

  const handleLocalSave = () => {
    const state = useProjectStore.getState();
    if (state.points.length < 2) {
      showNotice("Поставь минимум две точки, чтобы сохранить трассу");
      return;
    }
    try {
      // For a signed-in user the cloud is authoritative, so a local copy keeps
      // the pending flag; without a session the local copy *is* the saved
      // version.
      const pendingCloud = authenticated ? state.dirty : false;
      const meta = saveLocalProject(
        selectTrackProject(state),
        state.revision,
        pendingCloud,
      );
      refresh();
      setSelectedId(meta.id);
      // A local copy never satisfies the cloud: when signed in, keep `dirty`
      // so auto-sync and the sync badge still reflect the pending server write.
      if (!authenticated) {
        useProjectStore.getState().markSaved("local");
      }
      showNotice(
        authenticated
          ? `Локальная копия сохранена: «${meta.name}». Для сервера нажми «Сохранить в облако».`
          : `Сохранено локально: «${meta.name}»`,
      );
    } catch (error) {
      showNotice(error instanceof Error ? error.message : "Не удалось сохранить");
    }
  };

  const handleLocalLoad = (id: string) => {
    setSelectedId(id);
    if (!id) return;
    const loaded = loadLocalProject(id);
    if (!loaded) {
      refresh();
      showNotice("Локальная трасса не найдена или повреждена");
      return;
    }
    useProjectStore.getState().loadProject(loaded.project, {
      revision: loaded.revision,
      dirty: loaded.dirty,
    });
    focusProject(loaded.project.points, loaded.project.view);
    showNotice(`Загружено: «${loaded.project.name}»`);
  };

  const handleLocalDelete = () => {
    if (!selectedId) return;
    deleteLocalProject(selectedId);
    setSelectedId("");
    refresh();
    showNotice("Локальная копия удалена");
  };

  const handleCloudSave = async () => {
    const state = useProjectStore.getState();
    if (state.points.length < 2) {
      showNotice("Поставь минимум две точки, чтобы сохранить трассу");
      return;
    }
    setBusy(true);
    try {
      const project = selectTrackProject(state);
      const saved = await saveCloudProject(project, state.revision);
      useProjectStore.getState().setProjectMeta({ revision: saved.revision });
      useProjectStore.getState().markSaved("synced");
      setCloudId(saved.id);
      await refreshCloud();
      showNotice(`Сохранено в облако: «${saved.name}»`);
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        const current = error.current;
        useProjectStore.getState().setProjectMeta({
          revision: current?.revision ?? state.revision,
          syncStatus: "conflict",
        });
        showNotice(
          "На сервере более новая версия. Загрузите её из списка или сохраните ещё раз, чтобы перезаписать.",
        );
      } else {
        showNotice(
          error instanceof Error ? error.message : "Не удалось сохранить в облако",
        );
      }
    } finally {
      setBusy(false);
    }
  };

  const handleCloudLoad = async (id: string) => {
    setCloudId(id);
    if (!id) return;
    setBusy(true);
    try {
      const loaded = await loadCloudProject(id);
      useProjectStore.getState().loadProject(loaded.project, {
        revision: loaded.revision,
        syncStatus: "synced",
      });
      focusProject(loaded.project.points, loaded.project.view);
      showNotice(`Загружено из облака: «${loaded.project.name}»`);
    } catch (error) {
      showNotice(
        error instanceof Error ? error.message : "Не удалось загрузить проект",
      );
    } finally {
      setBusy(false);
    }
  };

  const handleCloudDelete = async () => {
    if (!cloudId) return;
    const state = useProjectStore.getState();
    const revision =
      state.projectID === cloudId
        ? state.revision
        : (cloud.find((item) => item.id === cloudId)?.revision ?? null);
    if (revision === null) {
      showNotice("Не удалось определить ревизию проекта");
      return;
    }
    setBusy(true);
    try {
      await deleteCloudProject(cloudId, revision);
      setCloudId("");
      await refreshCloud();
      showNotice("Проект удалён из облака");
    } catch (error) {
      showNotice(
        error instanceof Error ? error.message : "Не удалось удалить проект",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="project-controls">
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
        onClick={handleLocalSave}
        title="Сохранить трассу в браузере (локальная копия, не на сервере)"
      >
        Локально
      </button>
      <select
        value={selectedId}
        onChange={(event) => handleLocalLoad(event.target.value)}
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
        onClick={handleLocalDelete}
        disabled={!selectedId}
        title="Удалить выбранную локальную копию"
      >
        ×
      </button>

      <div className="cloud-controls" title="Проекты на сервере">
        {authenticated ? (
          <>
            <button
              type="button"
              className="ghost-button cloud-save"
              onClick={() => void handleCloudSave()}
              disabled={busy}
              title="Сохранить текущую трассу на сервере"
            >
              Сохранить в облако
            </button>
            <select
              value={cloudId}
              onChange={(event) => void handleCloudLoad(event.target.value)}
              aria-label="Облачные трассы"
              title="Загрузить проект с сервера"
              disabled={cloud.length === 0 || busy}
            >
              <option value="">
                {cloud.length === 0 ? "Облако пусто" : `Облачные · ${cloud.length}`}
              </option>
              {cloud.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name} · {item.points} т. · r{item.revision}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="ghost-button project-delete"
              onClick={() => void handleCloudDelete()}
              disabled={!cloudId || busy}
              title="Удалить выбранный облачный проект"
            >
              ×
            </button>
            <label
              className="cloud-autosync"
              title="Автоматически сохранять изменения на сервере после каждого редактирования"
            >
              <input
                type="checkbox"
                checked={autoSync}
                onChange={(event) => setAutoSync(event.target.checked)}
              />
              Авто
            </label>
          </>
        ) : (
          <span className="cloud-hint">Войдите, чтобы хранить проекты в облаке</span>
        )}
      </div>
    </div>
  );
}
