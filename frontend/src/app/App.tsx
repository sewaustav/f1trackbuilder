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
