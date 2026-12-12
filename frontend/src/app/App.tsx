import { AnalysisEngine } from "../analysis/AnalysisEngine";
import { Header } from "../components/Header";
import { ProfilePanel } from "../components/ProfilePanel";
import { PropertiesPanel } from "../components/PropertiesPanel";
import { StatusBar } from "../components/StatusBar";
import { Toolbar } from "../components/Toolbar";
import { Notice } from "../components/Notice";
import { MapLegend } from "../components/MapLegend";
import { MapView } from "../map/MapView";
import { useUiStore } from "./uiStore";
import { useHotkeys } from "../editor/useHotkeys";
import { useTerrainSampler } from "../editor/useTerrainSampler";
import { useProjectPersistence } from "../editor/useProjectPersistence";
import { useUnsavedGuard } from "../editor/useUnsavedGuard";
import { useAutoSync } from "../editor/useAutoSync";
import { useAuthBootstrap } from "../auth/useAuthBootstrap";

export function App() {
  useHotkeys();
  useTerrainSampler();
  useProjectPersistence();
  useUnsavedGuard();
  useAutoSync();
  useAuthBootstrap();

  const rightPanelOpen = useUiStore((s) => s.rightPanelOpen);
  const bottomPanelOpen = useUiStore((s) => s.bottomPanelOpen);

  return (
    <div className="app-shell">
      <AnalysisEngine />
      <Header />
      <div className={`workspace${rightPanelOpen ? "" : " right-collapsed"}`}>
        <Toolbar />
        <div className={`center-column${bottomPanelOpen ? "" : " bottom-collapsed"}`}>
          <main className="map-wrap">
            <MapView />
            <MapLegend />
            <Notice />
          </main>
          <ProfilePanel />
        </div>
        <PropertiesPanel />
      </div>
      <StatusBar />
    </div>
  );
}
