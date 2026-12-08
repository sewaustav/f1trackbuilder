import { useEffect } from "react";

import { ApiError } from "../api/client";
import { saveCloudProject } from "../api/projects";
import { useUiStore } from "../app/uiStore";
import { useAuthStore } from "../auth/store";
import { selectTrackProject, useProjectStore } from "./store";

const AUTO_SYNC_DEBOUNCE_MS = 1500;

/**
 * Opt-in background sync. It never runs unless the user enabled auto-sync and
 * is authenticated. Conflicts are surfaced instead of overwritten: the editor
 * keeps the local copy and marks the status as `conflict`.
 */
export function useAutoSync() {
  const autoSync = useUiStore((s) => s.autoSync);
  const authenticated = useAuthStore((s) => s.status === "authenticated");

  useEffect(() => {
    if (!autoSync || !authenticated) return;

    let timer: number | undefined;
    let inFlight = false;
    let queued = false;

    const push = async () => {
      const state = useProjectStore.getState();
      if (!state.dirty || state.points.length < 2) return;
      // A conflict must be resolved by the user, never silently overwritten.
      if (state.syncStatus === "conflict") return;
      if (inFlight) {
        queued = true;
        return;
      }

      inFlight = true;
      state.setProjectMeta({ syncStatus: "syncing" });
      try {
        const saved = await saveCloudProject(
          selectTrackProject(state),
          state.revision,
        );
        useProjectStore.getState().setProjectMeta({ revision: saved.revision });
        useProjectStore.getState().markSaved("synced");
      } catch (error) {
        const store = useProjectStore.getState();
        if (error instanceof ApiError && error.status === 409) {
          store.setProjectMeta({
            revision: error.current?.revision ?? store.revision,
            syncStatus: "conflict",
          });
          useUiStore
            .getState()
            .showNotice(
              "Проект изменён на сервере. Локальная версия не перезаписана.",
            );
        } else {
          store.setProjectMeta({ syncStatus: "offline" });
        }
      } finally {
        inFlight = false;
        if (queued) {
          queued = false;
          schedule();
        }
      }
    };

    const schedule = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void push(), AUTO_SYNC_DEBOUNCE_MS);
    };

    const unsubscribe = useProjectStore.subscribe((state, previous) => {
      if (state.projectID !== previous.projectID) return;
      if (!state.dirty) return;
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
      if (changed) schedule();
    });

    return () => {
      unsubscribe();
      window.clearTimeout(timer);
    };
  }, [autoSync, authenticated]);
}
