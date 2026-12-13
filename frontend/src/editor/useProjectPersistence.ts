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

import { useEffect } from "react";

import { useUiStore } from "../app/uiStore";
import { focusProject } from "../map/mapRef";
import {
  clearCurrentProject,
  loadCurrentProject,
  saveCurrentProject,
} from "../persistence/localProjects";
import { projectContentChanged } from "./projectContent";
import { selectTrackProject, useProjectStore } from "./store";

const SAVE_DEBOUNCE_MS = 450;

/**
 * Restores the last local project once and keeps a debounced backup in
 * localStorage. Terrain samples are intentionally not persisted: the sampler
 * re-requests them when the map is available.
 *
 * This hook also marks the project dirty. Loading or resetting replaces the
 * project id, so those transitions are excluded.
 */
export function useProjectPersistence() {
  useEffect(() => {
    const initial = useProjectStore.getState();
    if (initial.points.length === 0) {
      const saved = loadCurrentProject();
      if (saved) {
        initial.loadProject(saved.project, {
          revision: saved.revision,
          dirty: saved.dirty,
        });
        focusProject(saved.project.points, saved.project.view);
        // Persist the restored snapshot (with its migrated UUID) so a legacy
        // id cannot reappear on the next reload.
        saveCurrentProject(saved.project, saved.revision, saved.dirty);
        useUiStore
          .getState()
          .showNotice(`Восстановлена локальная трасса «${saved.project.name}»`);
      }
    }

    let timer: number | undefined;
    const unsubscribe = useProjectStore.subscribe((state, previous) => {
      const changed = projectContentChanged(state, previous);
      const wentClean = previous.dirty && !state.dirty;
      if (!changed && !wentClean) return;

      // A project switch (load/reset/import) is not a user edit.
      if (state.projectID !== previous.projectID) return;

      // A completed save (local or cloud) must persist the clean flag
      // immediately, otherwise a reload would resurrect a stale "unsaved"
      // state.
      if (wentClean) {
        if (state.points.length >= 2) {
          saveCurrentProject(selectTrackProject(state), state.revision, false);
        }
        return;
      }

      if (!state.dirty) useProjectStore.getState().markDirty();

      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        const current = useProjectStore.getState();
        if (current.points.length >= 2) {
          saveCurrentProject(
            selectTrackProject(current),
            current.revision,
            current.dirty,
          );
        } else {
          clearCurrentProject();
        }
      }, SAVE_DEBOUNCE_MS);
    });

    return () => {
      unsubscribe();
      window.clearTimeout(timer);
    };
  }, []);
}
