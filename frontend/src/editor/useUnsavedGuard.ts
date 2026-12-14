import { useEffect } from "react";

import { useUiStore } from "../app/uiStore";
import {
  saveCurrentProject,
  saveLocalProject,
} from "../persistence/localProjects";
import { selectTrackProject, useProjectStore } from "./store";

/**
 * Browser-level protection against losing unsaved work. `beforeunload` is the
 * only portable way to ask the browser to confirm closing a tab or navigating
 * away; the actual save still belongs to the user.
 */
export function useUnsavedGuard() {
  useEffect(() => {
    const beforeUnload = (event: BeforeUnloadEvent) => {
      const state = useProjectStore.getState();
      if (!state.dirty || state.points.length < 2) return;
      event.preventDefault();
      event.returnValue = "";
    };

    const persistOnHide = () => {
      const state = useProjectStore.getState();
      if (state.points.length >= 2) {
        saveCurrentProject(
          selectTrackProject(state),
          state.revision,
          state.dirty,
        );
      }
    };

    window.addEventListener("beforeunload", beforeUnload);
    window.addEventListener("pagehide", persistOnHide);
    return () => {
      window.removeEventListener("beforeunload", beforeUnload);
      window.removeEventListener("pagehide", persistOnHide);
    };
  }, []);
}

/** Called by the "Новая" header action: offer a local save first. */
export function requestNewProject(): void {
  const state = useProjectStore.getState();
  const showNotice = useUiStore.getState().showNotice;

  if (state.dirty && state.points.length >= 2) {
    const save = window.confirm(
      "Есть несохранённые изменения. Сохранить трассу локально перед созданием новой?",
    );
    if (!save) return;
    try {
      saveLocalProject(selectTrackProject(state), state.revision, state.dirty);
      showNotice("Текущая трасса сохранена локально");
    } catch (error) {
      showNotice(
        error instanceof Error ? error.message : "Не удалось сохранить трассу",
      );
      return;
    }
  } else if (state.points.length > 0 && !window.confirm("Очистить трассу?")) {
    return;
  }

  useProjectStore.getState().reset();
}
