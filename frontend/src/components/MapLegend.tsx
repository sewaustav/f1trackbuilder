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
