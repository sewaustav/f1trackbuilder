import { create } from "zustand";

import type {
  BarrierType,
  KerbType,
  RunOffType,
  TrackStructureKind,
  TracksideKind,
} from "../model/types";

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
const wideScreen = typeof window === "undefined" ? true : window.innerWidth >= 900;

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
    rightPanelOpen: persisted.rightPanelOpen ?? wideScreen,
    bottomPanelOpen: persisted.bottomPanelOpen ?? true,
    telemetryOpen: false,
    // Auto-sync is opt-in: local-first by default.
    autoSync: persisted.autoSync ?? false,
    kerbType: persisted.kerbType ?? "painted",
    runoffType: persisted.runoffType ?? "asphalt",
    structureKind: persisted.structureKind ?? "bridge",
    barrierType: persisted.barrierType ?? "wall",
    tracksideKind: persisted.tracksideKind ?? "stand",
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
    showNotice: (notice) => {
      window.clearTimeout(noticeTimer);
      set({ notice });
      noticeTimer = window.setTimeout(() => set({ notice: null }), 3200);
    },
    clearNotice: () => set({ notice: null }),
  };
});
