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
import { fitTrack } from "../map/mapRef";
import { MIN_TRACKSIDE_POINTS, tracksideHasCapacity } from "../model/types";
import { useProjectStore } from "./store";

function isTypingTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable;
}

export function useHotkeys() {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isTypingTarget(event.target)) return;
      if (useUiStore.getState().telemetryOpen) return;
      const store = useProjectStore.getState();
      const key = event.key.toLowerCase();

      if ((event.ctrlKey || event.metaKey) && key === "z") {
        event.preventDefault();
        if (event.shiftKey) store.redo();
        else store.undo();
        return;
      }
      if ((event.ctrlKey || event.metaKey) && key === "y") {
        event.preventDefault();
        store.redo();
        return;
      }
      if (event.ctrlKey || event.metaKey || event.altKey) return;

      if (key === "enter") {
        const ui = useUiStore.getState();
        if (store.tool === "barrier" && ui.barrierDraft.length >= 2) {
          event.preventDefault();
          store.addBarrier({
            type: ui.barrierType,
            points: ui.barrierDraft.map((point) => ({ ...point })),
          });
          ui.clearBarrierDraft();
          ui.showNotice("Барьер завершён. Кликни, чтобы начать новый.");
          return;
        }
        if (store.tool === "trackside" && ui.tracksideDraft.length >= MIN_TRACKSIDE_POINTS) {
          event.preventDefault();
          const kind = ui.tracksideKind;
          store.addTracksideObject({
            kind,
            points: ui.tracksideDraft.map((point) => ({ ...point })),
            ...(tracksideHasCapacity(kind) ? { capacity: 5000 } : {}),
          });
          ui.clearTracksideDraft();
          ui.showNotice("Объект завершён. Кликни, чтобы нарисовать следующий.");
          return;
        }
      }

      switch (key) {
        case "v":
          store.setTool("select");
          return;
        case "d":
          if (!store.closed) store.setTool("draw");
          return;
        case "i":
          store.setTool("insert");
          return;
        case "s":
          if (store.closed) store.setTool("start");
          return;
        case "g":
          if (store.closed) store.setTool("finish");
          return;
        case "k":
          if (store.points.length >= 2) store.setTool("kerb");
          return;
        case "o":
          if (store.points.length >= 2) store.setTool("runoff");
          return;
        case "t":
          if (store.points.length >= 2) store.setTool("structure");
          return;
        case "n":
          store.setTool("barrier");
          useUiStore.getState().collapsePanels();
          return;
        case "j":
          store.setTool("trackside");
          useUiStore.getState().collapsePanels();
          return;
        case "a":
          store.setTool("corner");
          return;
        case "l":
          if (store.points.length >= 2) store.setTool("pit");
          return;
        case "m":
          if (store.pitLane.points.length >= 2) store.setTool("pitLimit");
          return;
        case "b":
          useUiStore.getState().toggleRightPanel();
          return;
        case "p":
          useUiStore.getState().toggleBottomPanel();
          return;
        case "h":
          useUiStore.getState().togglePoints();
          return;
        case "c":
          if (!store.closed) store.setTool("close");
          return;
        case "r":
          store.reopenTrack();
          return;
        case "f":
          fitTrack(store.points);
          return;
        case "escape": {
          const ui = useUiStore.getState();
          ui.clearBarrierDraft();
          ui.clearTracksideDraft();
          store.setTool("select");
          store.selectPoint(null);
          store.selectKerb(null);
          store.selectRunoff(null);
          store.selectStructure(null);
          store.selectBarrier(null);
          store.selectTracksideObject(null);
          store.selectCorner(null);
          return;
        }
        default:
          break;
      }

      if (event.key === "Delete") {
        if (store.selectedPointId) store.deletePoint(store.selectedPointId);
        else if (store.selectedKerbId) store.deleteKerb(store.selectedKerbId);
        else if (store.selectedRunoffId) store.deleteRunoff(store.selectedRunoffId);
        else if (store.selectedStructureId) {
          store.deleteStructure(store.selectedStructureId);
        } else if (store.selectedBarrierId) {
          store.deleteBarrier(store.selectedBarrierId);
        } else if (store.selectedTracksideObjectId) {
          store.deleteTracksideObject(store.selectedTracksideObjectId);
        } else if (store.selectedCornerId) {
          store.deleteCorner(store.selectedCornerId);
        }
        return;
      }
      if (event.key === "Backspace") {
        event.preventDefault();
        if (store.tool === "pit" && store.pitLane.points.length > 0) {
          store.removeLastPitPoint();
        } else if (store.tool === "draw" && !store.closed && store.points.length > 0) {
          store.deletePoint(store.points[store.points.length - 1].id);
        } else if (store.selectedPointId) {
          store.deletePoint(store.selectedPointId);
        }
        return;
      }

      if (event.key.startsWith("Arrow") && store.selectedPointId) {
        event.preventDefault();
        const point = store.points.find((p) => p.id === store.selectedPointId);
        if (!point) return;
        const step = event.shiftKey ? 10 : 1;
        const dLat = step / 111320;
        const dLon = step / (111320 * Math.cos((point.lat * Math.PI) / 180));
        let lat = point.lat;
        let lon = point.lon;
        if (event.key === "ArrowUp") lat += dLat;
        if (event.key === "ArrowDown") lat -= dLat;
        if (event.key === "ArrowLeft") lon -= dLon;
        if (event.key === "ArrowRight") lon += dLon;
        store.pushHistory();
        store.movePoint(point.id, lat, lon);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
}
