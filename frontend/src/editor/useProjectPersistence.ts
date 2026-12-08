import { useEffect } from "react";

import { useUiStore } from "../app/uiStore";
import { focusProject } from "../map/mapRef";
import {
  clearCurrentProject,
  loadCurrentProject,
  saveCurrentProject,
} from "../persistence/localProjects";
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
        initial.loadProject(saved.project, { revision: saved.revision });
        focusProject(saved.project.points, saved.project.view);
        useUiStore
          .getState()
          .showNotice(`Восстановлена локальная трасса «${saved.project.name}»`);
      }
    }

    let timer: number | undefined;
    const unsubscribe = useProjectStore.subscribe((state, previous) => {
      const changed =
        state.name !== previous.name ||
        state.points !== previous.points ||
        state.closed !== previous.closed ||
        state.startS !== previous.startS ||
        state.finishS !== previous.finishS ||
        state.kerbs !== previous.kerbs ||
        state.runoffs !== previous.runoffs ||
        state.structures !== previous.structures ||
        state.barriers !== previous.barriers ||
        state.trackside !== previous.trackside ||
        state.pitLane !== previous.pitLane ||
        state.car !== previous.car ||
        state.lineSettings !== previous.lineSettings;
      if (!changed) return;

      // A project switch (load/reset/import) is not a user edit.
      if (state.projectID !== previous.projectID) return;
      if (!state.dirty) useProjectStore.getState().markDirty();

      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        const current = useProjectStore.getState();
        if (current.points.length >= 2) {
          saveCurrentProject(selectTrackProject(current), current.revision);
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
