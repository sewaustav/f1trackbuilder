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

import { create } from "zustand";

import type {
  BarrierType,
  KerbType,
  LatLon,
  RunOffType,
  TrackStructureKind,
  TracksideKind,
} from "../model/types";
import { BARRIER_SPECS, RUNOFF_SPECS, TRACKSIDE_KINDS } from "../model/types";

export type BaseLayer = "street" | "satellite";

interface UiStore {
  baseLayer: BaseLayer;
  showRacingLine: boolean;
  showPoints: boolean;
  showElevation: boolean;
  showBanking: boolean;
  rightPanelOpen: boolean;
  bottomPanelOpen: boolean;
  telemetryOpen: boolean;
  autoSync: boolean;
  kerbType: KerbType;
  runoffType: RunOffType;
  structureKind: TrackStructureKind;
  barrierType: BarrierType;
  tracksideKind: TracksideKind;
  /** Number typed for the next manual corner marker (empty = auto). */
  cornerNumber: string;
  /** Optional name typed for the next manual corner marker. */
  cornerName: string;
  /** Points of the barrier chain being drawn. */
  barrierDraft: LatLon[];
  /** Vertices of the trackside polygon being drawn. */
  tracksideDraft: LatLon[];
  /** Track station highlighted from a profile chart hover. */
  profileHover: LatLon | null;
  notice: string | null;
  setBaseLayer: (layer: BaseLayer) => void;
  toggleRacingLine: () => void;
  togglePoints: () => void;
  toggleElevation: () => void;
  toggleBanking: () => void;
  toggleRightPanel: () => void;
  toggleBottomPanel: () => void;
  openTelemetry: () => void;
  closeTelemetry: () => void;
  toggleTelemetry: () => void;
  setAutoSync: (enabled: boolean) => void;
  setKerbType: (type: KerbType) => void;
  setRunoffType: (type: RunOffType) => void;
  setStructureKind: (kind: TrackStructureKind) => void;
  setBarrierType: (type: BarrierType) => void;
  setTracksideKind: (kind: TracksideKind) => void;
  setCornerNumber: (number: string) => void;
  setCornerName: (name: string) => void;
  addBarrierDraftPoint: (point: LatLon) => void;
  clearBarrierDraft: () => void;
  addTracksideDraftPoint: (point: LatLon) => void;
  clearTracksideDraft: () => void;
  setProfileHover: (point: LatLon | null) => void;
  /** Hide both editor panels so the map is unobstructed while placing objects. */
  collapsePanels: () => void;
  showNotice: (message: string) => void;
  clearNotice: () => void;
}

const STORAGE_KEY = "f1tb.ui";

interface PersistedUi {
  showRacingLine?: boolean;
  showPoints?: boolean;
  showElevation?: boolean;
  showBanking?: boolean;
  rightPanelOpen?: boolean;
  bottomPanelOpen?: boolean;
  autoSync?: boolean;
  kerbType?: KerbType;
  runoffType?: RunOffType;
  structureKind?: TrackStructureKind;
  barrierType?: BarrierType;
  tracksideKind?: TracksideKind;
}

function loadPersisted(): PersistedUi {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as PersistedUi;
    return typeof parsed === "object" && parsed !== null ? parsed : {};
  } catch {
    return {};
  }
}

function persist(state: UiStore) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        showRacingLine: state.showRacingLine,
        showPoints: state.showPoints,
        showElevation: state.showElevation,
        showBanking: state.showBanking,
        rightPanelOpen: state.rightPanelOpen,
        bottomPanelOpen: state.bottomPanelOpen,
        autoSync: state.autoSync,
        kerbType: state.kerbType,
        runoffType: state.runoffType,
        structureKind: state.structureKind,
        barrierType: state.barrierType,
        tracksideKind: state.tracksideKind,
      }),
    );
  } catch {
    // Ignore storage quota / private-mode errors.
  }
}

let noticeTimer: number | undefined;

const persisted = loadPersisted();

function storedBarrierType(value: BarrierType | undefined): BarrierType {
  return value && value in BARRIER_SPECS ? value : "wall";
}

function storedRunoffType(value: RunOffType | undefined): RunOffType {
  return value && value in RUNOFF_SPECS ? value : "asphalt";
}

function storedTracksideKind(value: TracksideKind | undefined): TracksideKind {
  return TRACKSIDE_KINDS.some((kind) => kind.value === value) ? value! : "stand";
}

export const useUiStore = create<UiStore>((set) => {
  const update = (patch: Partial<UiStore>) =>
    set((state) => {
      const next = { ...state, ...patch };
      persist(next);
      return patch;
    });

  return {
    baseLayer: "street",
    showRacingLine: persisted.showRacingLine ?? true,
    showPoints: persisted.showPoints ?? true,
    showElevation: persisted.showElevation ?? false,
    showBanking: persisted.showBanking ?? false,
    rightPanelOpen: persisted.rightPanelOpen ?? false,
    bottomPanelOpen: persisted.bottomPanelOpen ?? false,
    telemetryOpen: false,
    // Auto-sync is opt-in: local-first by default.
    autoSync: persisted.autoSync ?? false,
    kerbType: persisted.kerbType ?? "painted",
    runoffType: storedRunoffType(persisted.runoffType),
    structureKind: persisted.structureKind ?? "bridge",
    barrierType: storedBarrierType(persisted.barrierType),
    tracksideKind: storedTracksideKind(persisted.tracksideKind),
    barrierDraft: [],
    tracksideDraft: [],
    profileHover: null,
    notice: null,
    setBaseLayer: (baseLayer) => set({ baseLayer }),
    toggleRacingLine: () =>
      update({ showRacingLine: !useUiStore.getState().showRacingLine }),
    togglePoints: () =>
      update({ showPoints: !useUiStore.getState().showPoints }),
    toggleElevation: () =>
      update({
        showElevation: !useUiStore.getState().showElevation,
        showBanking: false,
      }),
    toggleBanking: () =>
      update({
        showBanking: !useUiStore.getState().showBanking,
        showElevation: false,
      }),
    toggleRightPanel: () =>
      update({ rightPanelOpen: !useUiStore.getState().rightPanelOpen }),
    toggleBottomPanel: () =>
      update({ bottomPanelOpen: !useUiStore.getState().bottomPanelOpen }),
    openTelemetry: () => set({ telemetryOpen: true }),
    closeTelemetry: () => set({ telemetryOpen: false }),
    toggleTelemetry: () =>
      set({ telemetryOpen: !useUiStore.getState().telemetryOpen }),
    setAutoSync: (autoSync) => update({ autoSync }),
    setKerbType: (kerbType) => update({ kerbType }),
    setRunoffType: (runoffType) => update({ runoffType }),
    setStructureKind: (structureKind) => update({ structureKind }),
    setBarrierType: (barrierType) => update({ barrierType }),
    setTracksideKind: (tracksideKind) => update({ tracksideKind }),
    cornerNumber: "",
    cornerName: "",
    setCornerNumber: (cornerNumber) => set({ cornerNumber }),
    setCornerName: (cornerName) => set({ cornerName }),
    addBarrierDraftPoint: (point) =>
      set((state) => ({ barrierDraft: [...state.barrierDraft, point] })),
    clearBarrierDraft: () => set({ barrierDraft: [] }),
    addTracksideDraftPoint: (point) =>
      set((state) => ({ tracksideDraft: [...state.tracksideDraft, point] })),
    clearTracksideDraft: () => set({ tracksideDraft: [] }),
    setProfileHover: (profileHover) => set({ profileHover }),
    collapsePanels: () => update({ rightPanelOpen: false, bottomPanelOpen: false }),
    showNotice: (notice) => {
      window.clearTimeout(noticeTimer);
      set({ notice });
      noticeTimer = window.setTimeout(() => set({ notice: null }), 3200);
    },
    clearNotice: () => set({ notice: null }),
  };
});
