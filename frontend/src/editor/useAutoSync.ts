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

import { ApiError } from "../api/client";
import { saveCloudProject } from "../api/projects";
import { useUiStore } from "../app/uiStore";
import { useAuthStore } from "../auth/store";
import { projectContentChanged } from "./projectContent";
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
    let offlineNoticeShown = false;
    // Counts edits so a response for an older payload never clears `dirty`
    // while newer changes are still waiting to be pushed.
    let changeCount = 0;

    const push = async () => {
      const state = useProjectStore.getState();
      if (state.points.length < 2) return;
      // A conflict must be resolved by the user, never silently overwritten.
      if (state.syncStatus === "conflict") return;
      // Push pending edits, and also a never-synced project when auto-sync is
      // switched on (so enabling it immediately uploads the current track).
      const needsPush =
        state.dirty || (state.syncStatus === "local" && state.revision === null);
      if (!needsPush) return;
      if (inFlight) {
        queued = true;
        return;
      }

      inFlight = true;
      const versionAtStart = changeCount;
      state.setProjectMeta({ syncStatus: "syncing" });
      try {
        const saved = await saveCloudProject(
          selectTrackProject(state),
          state.revision,
        );
        const store = useProjectStore.getState();
        store.setProjectMeta({ revision: saved.revision });
        if (changeCount === versionAtStart) {
          store.markSaved("synced");
          offlineNoticeShown = false;
        } else {
          // Edits arrived during the request: keep `dirty` and push again.
          schedule();
        }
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
          if (!offlineNoticeShown) {
            offlineNoticeShown = true;
            useUiStore
              .getState()
              .showNotice(
                "Не удалось синхронизировать с сервером. Правки сохранены локально.",
              );
          }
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
      if (projectContentChanged(state, previous)) {
        changeCount += 1;
        schedule();
      }
    });

    // Turning auto-sync on (or logging in while it is on) should flush the
    // current project instead of waiting for the next edit.
    const initial = useProjectStore.getState();
    if (
      initial.points.length >= 2 &&
      initial.syncStatus !== "conflict" &&
      (initial.dirty ||
        (initial.syncStatus === "local" && initial.revision === null))
    ) {
      schedule();
    }

    return () => {
      unsubscribe();
      window.clearTimeout(timer);
    };
  }, [autoSync, authenticated]);
}
