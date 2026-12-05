import { useEffect } from "react";

import { useUiStore } from "../app/uiStore";
import {
  clearCurrentProject,
  loadCurrentProject,
  saveCurrentProject,
} from "../persistence/localProjects";
import { selectTrackProject, useProjectStore } from "./store";

const SAVE_DEBOUNCE_MS = 450;

/**
 * Restores the last local project once and keeps a debounced autosave in
 * localStorage. Terrain samples are intentionally not persisted: the sampler
 * re-requests them when the map is available.
 */
export function useProjectPersistence() {
  useEffect(() => {
    const initial = useProjectStore.getState();
    if (initial.points.length === 0) {
      const saved = loadCurrentProject();
      if (saved) {
        initial.loadProject(saved);
        useUiStore
          .getState()
          .showNotice(`Восстановлена локальная трасса «${saved.name}»`);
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
        state.pitLane !== previous.pitLane ||
        state.car !== previous.car ||
        state.lineSettings !== previous.lineSettings;
      if (!changed) return;

      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        const current = useProjectStore.getState();
        if (current.points.length >= 2) {
          saveCurrentProject(selectTrackProject(current));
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
