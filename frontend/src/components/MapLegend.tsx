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

import { useUiStore } from "../app/uiStore";
import { speedGradientCss } from "../utils/speedColors";

export function MapLegend() {
  const showRacingLine = useUiStore((s) => s.showRacingLine);
  const showElevation = useUiStore((s) => s.showElevation);
  const showBanking = useUiStore((s) => s.showBanking);

  if (!showRacingLine && !showElevation && !showBanking) return null;

  return (
    <div className="map-legend">
      {showRacingLine ? (
        <div className="legend-block">
          <span className="legend-caption">Скорость racing line</span>
          <span
            className="legend-gradient speed"
            style={{ background: speedGradientCss() }}
          />
          <span className="legend-scale">
            <span>60</span>
            <span>170</span>
            <span>275+</span>
          </span>
          <span className="legend-note">км/ч · красный — тяжёлое торможение</span>
        </div>
      ) : null}
      {showElevation ? (
        <div className="legend-block">
          <span className="legend-caption">Уклон трассы</span>
          <span className="legend-gradient elevation" />
          <span className="legend-scale">
            <span>−10%</span>
            <span>0</span>
            <span>+10%</span>
          </span>
          <span className="legend-note">шевроны показывают подъём</span>
        </div>
      ) : null}
      {showBanking ? (
        <div className="legend-block">
          <span className="legend-caption">Бэнкинг</span>
          <span className="legend-gradient banking" />
          <span className="legend-scale">
            <span>−15°</span>
            <span>0°</span>
            <span>+15°</span>
          </span>
          <span className="legend-note">пунктир — низкая кромка</span>
        </div>
      ) : null}
    </div>
  );
}
