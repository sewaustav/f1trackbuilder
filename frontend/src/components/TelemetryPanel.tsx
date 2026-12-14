import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";

import type { TrackAnalysis } from "../analysis/analyze";
import { buildDisplayCorners } from "../analysis/corners";
import { useUiStore } from "../app/uiStore";
import { useProjectStore } from "../editor/store";
import { formatLapTime, formatLength } from "../utils/format";
import { SPEED_COLOR_STOPS, speedGradientCss } from "../utils/speedColors";

const W = 1200;
const H = 560;
const PAD = { left: 54, right: 22, top: 22, bottom: 34 };
const SPEED_TOP = PAD.top;
const SPEED_BOTTOM = 250;
const LANE_H = 52;
const LANE_GAP = 14;
const THROTTLE_TOP = SPEED_BOTTOM + 20;
const THROTTLE_BOTTOM = THROTTLE_TOP + LANE_H;
const BRAKE_TOP = THROTTLE_BOTTOM + LANE_GAP;
const BRAKE_BOTTOM = BRAKE_TOP + LANE_H;
const GRADE_TOP = BRAKE_BOTTOM + LANE_GAP;
const GRADE_BOTTOM = GRADE_TOP + LANE_H;
const ACCEL_TOP = GRADE_BOTTOM + LANE_GAP;
const ACCEL_BOTTOM = ACCEL_TOP + LANE_H;
const PLOT_W = W - PAD.left - PAD.right;

interface TelemetrySample {
  s: number;
  speed: number;
  throttle: number;
  brake: number;
  gradePct: number;
  accel: number;
  thrust: number;
  drag: number;
  rolling: number;
  gradeAccel: number;
}

interface TelemetryPanelProps {
  analysis: TrackAnalysis;
  closed: boolean;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function formatDistance(value: number, span: number): string {
  if (span >= 1500) return `${(value / 1000).toFixed(2)} км`;
  return `${Math.round(value)} м`;
}

function nearestIndex(series: TelemetrySample[], s: number): number {
  if (series.length === 0) return 0;
  let lo = 0;
  let hi = series.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (series[mid].s <= s) lo = mid;
    else hi = mid;
  }
  return Math.abs(series[lo].s - s) <= Math.abs(series[hi].s - s) ? lo : hi;
}

function withinView(
  series: TelemetrySample[],
  minS: number,
  maxS: number,
): TelemetrySample[] {
  if (series.length === 0) return series;
  let start = 0;
  while (start < series.length - 1 && series[start].s < minS) start++;
  start = Math.max(0, start - 1);
  let end = series.length - 1;
  while (end > 0 && series[end].s > maxS) end--;
  end = Math.min(series.length - 1, end + 1);
  return series.slice(start, end + 1);
}

function MiniStat({ label, value }: { label: string; value: string }) {
  return (
    <span className="telemetry-stat">
      <span className="telemetry-stat-label">{label}</span>
      <b>{value}</b>
    </span>
  );
}

export function TelemetryPanel({ analysis, closed }: TelemetryPanelProps) {
  const closeTelemetry = useUiStore((s) => s.closeTelemetry);
  const manualCorners = useProjectStore((s) => s.corners);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const dragRef = useRef<{ x0: number; moved: boolean } | null>(null);
  const [zoom, setZoom] = useState<[number, number] | null>(null);
  const [brush, setBrush] = useState<[number, number] | null>(null);
  const [hoverS, setHoverS] = useState<number | null>(null);

  const lengthM = Math.max(0, analysis.profile.lengthM);
  const stations = analysis.profile.stations;

  // Lap series start at the start line (s = 0 there); on open tracks and
  // older analyses without lap fields they fall back to absolute stations.
  const lapStations =
    analysis.lapStations && analysis.lapStations.length >= 2
      ? analysis.lapStations
      : stations;
  const lapSpeed = analysis.lapSpeedKph?.length ? analysis.lapSpeedKph : analysis.speedKph;
  const lapThrottle = analysis.lapThrottle?.length ? analysis.lapThrottle : analysis.throttle;
  const lapBrake = analysis.lapBrake?.length ? analysis.lapBrake : analysis.brake;
  const lapAccel = analysis.lapLongAccelMS2?.length
    ? analysis.lapLongAccelMS2
    : analysis.longAccelMS2;
  const lapGradePct = analysis.lapGradePct?.length
    ? analysis.lapGradePct
    : lapStations.map((station) => station.gradePct);
  const lapThrust = analysis.lapThrustAccelMS2?.length
    ? analysis.lapThrustAccelMS2
    : analysis.thrustAccelMS2;
  const lapDragAccel = analysis.lapDragAccelMS2?.length
    ? analysis.lapDragAccelMS2
    : analysis.dragAccelMS2;
  const lapRollingAccel = analysis.lapRollingAccelMS2?.length
    ? analysis.lapRollingAccelMS2
    : analysis.rollingAccelMS2;
  const lapGradeAccel = analysis.lapGradeAccelMS2?.length
    ? analysis.lapGradeAccelMS2
    : analysis.gradeAccelMS2;

  const series = useMemo<TelemetrySample[]>(
    () =>
      lapStations.map((station, index) => ({
        s: station.s,
        speed: lapSpeed[index] ?? 0,
        throttle: lapThrottle[index] ?? 0,
        brake: lapBrake[index] ?? 0,
        gradePct: lapGradePct[index] ?? station.gradePct,
        accel: lapAccel[index] ?? 0,
        thrust: lapThrust[index] ?? 0,
        drag: lapDragAccel[index] ?? 0,
        rolling: lapRollingAccel[index] ?? 0,
        gradeAccel: lapGradeAccel[index] ?? 0,
      })),
    [
      lapStations,
      lapSpeed,
      lapThrottle,
      lapBrake,
      lapGradePct,
      lapAccel,
      lapThrust,
      lapDragAccel,
      lapRollingAccel,
      lapGradeAccel,
    ],
  );

  const displayCorners = useMemo(
    () => buildDisplayCorners(analysis, manualCorners),
    [analysis, manualCorners],
  );

  const stats = useMemo(() => {
    let throttleDistance = 0;
    let brakeDistance = 0;
    let total = 0;
    for (let i = 0; i < series.length - 1; i++) {
      const ds = series[i + 1].s - series[i].s;
      if (ds <= 0) continue;
      total += ds;
      throttleDistance += series[i].throttle * ds;
      brakeDistance += series[i].brake * ds;
    }
    return {
      throttlePct: total > 0 ? (throttleDistance / total) * 100 : 0,
      brakePct: total > 0 ? (brakeDistance / total) * 100 : 0,
    };
  }, [series]);

  const speedRange = useMemo(() => {
    if (series.length === 0) return { min: 0, max: 100 };
    let min = Infinity;
    let max = -Infinity;
    for (const sample of series) {
      min = Math.min(min, sample.speed);
      max = Math.max(max, sample.speed);
    }
    const lo = Math.max(0, Math.floor((min - 15) / 20) * 20);
    const hi = Math.max(lo + 20, Math.ceil((max + 15) / 20) * 20);
    return { min: lo, max: hi };
  }, [series]);

  const gradeRange = useMemo(() => {
    let maxAbs = 2;
    for (const sample of series) {
      maxAbs = Math.max(maxAbs, Math.abs(sample.gradePct));
    }
    return { min: -maxAbs, max: maxAbs };
  }, [series]);

  const accelRange = useMemo(() => {
    let range = 4;
    for (const sample of series) {
      range = Math.max(range, sample.thrust);
      range = Math.max(
        range,
        Math.abs(sample.drag + sample.rolling + sample.gradeAccel),
      );
    }
    return range;
  }, [series]);

  const gradientStops = useMemo(() => {
    const span = Math.max(1, speedRange.max - speedRange.min);
    return SPEED_COLOR_STOPS.map((stop) => ({
      offset: clamp(1 - (stop.speed - speedRange.min) / span, 0, 1),
      color: stop.color,
    })).sort((a, b) => a.offset - b.offset);
  }, [speedRange]);

  useEffect(() => {
    setZoom(null);
    setHoverS(null);
    setBrush(null);
  }, [lengthM, analysis.lapOriginS]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      closeTelemetry();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [closeTelemetry]);

  if (lengthM <= 0 || series.length < 2) return null;

  const viewMin = zoom ? zoom[0] : 0;
  const viewMax = zoom ? zoom[1] : lengthM;
  const viewSpan = Math.max(1e-6, viewMax - viewMin);
  const viewSeries = withinView(series, viewMin, viewMax);

  const x = (s: number) => PAD.left + ((s - viewMin) / viewSpan) * PLOT_W;
  const sAt = (px: number) => viewMin + clamp((px - PAD.left) / PLOT_W, 0, 1) * viewSpan;
  const speedSpan = Math.max(1, speedRange.max - speedRange.min);
  const ySpeed = (value: number) =>
    SPEED_BOTTOM - ((value - speedRange.min) / speedSpan) * (SPEED_BOTTOM - SPEED_TOP);
  const yLane = (value: number, top: number, bottom: number) =>
    bottom - clamp(value, 0, 1) * (bottom - top);
  const gradeSpan = Math.max(0.001, gradeRange.max - gradeRange.min);
  const yGrade = (value: number) =>
    GRADE_BOTTOM -
    ((clamp(value, gradeRange.min, gradeRange.max) - gradeRange.min) / gradeSpan) *
      (GRADE_BOTTOM - GRADE_TOP);
  const accelZeroY = (ACCEL_TOP + ACCEL_BOTTOM) / 2;
  const yAccel = (value: number) =>
    accelZeroY -
    (clamp(value, -accelRange, accelRange) / accelRange) * ((ACCEL_BOTTOM - ACCEL_TOP) / 2);

  const linePath = (data: TelemetrySample[], y: (sample: TelemetrySample) => number) =>
    data
      .map(
        (sample, index) =>
          `${index === 0 ? "M" : "L"}${x(sample.s).toFixed(1)},${y(sample).toFixed(1)}`,
      )
      .join(" ");

  const areaPath = (
    data: TelemetrySample[],
    y: (sample: TelemetrySample) => number,
    baseline: number,
  ) => {
    if (data.length < 2) return "";
    const ground = data
      .map((sample) => `L${x(sample.s).toFixed(1)},${baseline.toFixed(1)}`)
      .reverse()
      .join(" ");
    return `${linePath(data, y)} ${ground} Z`;
  };

  const bandPath = (
    data: TelemetrySample[],
    yTop: (sample: TelemetrySample) => number,
    yBottom: (sample: TelemetrySample) => number,
  ) => {
    if (data.length < 2) return "";
    const bottom = data
      .map((sample) => `L${x(sample.s).toFixed(1)},${yBottom(sample).toFixed(1)}`)
      .reverse()
      .join(" ");
    return `${linePath(data, yTop)} ${bottom} Z`;
  };

  const localX = (event: ReactPointerEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return ((event.clientX - rect.left) / Math.max(1, rect.width)) * W;
  };

  const handlePointerDown = (event: ReactPointerEvent<SVGSVGElement>) => {
    const px = clamp(localX(event), PAD.left, W - PAD.right);
    dragRef.current = { x0: px, moved: false };
    event.currentTarget.setPointerCapture(event.pointerId);
    event.preventDefault();
  };

  const handlePointerMove = (event: ReactPointerEvent<SVGSVGElement>) => {
    const rawX = localX(event);
    const drag = dragRef.current;
    if (drag) {
      const px = clamp(rawX, PAD.left, W - PAD.right);
      if (Math.abs(px - drag.x0) > 2) drag.moved = true;
      if (drag.moved) {
        setBrush([drag.x0, px]);
        setHoverS(null);
        return;
      }
    }
    if (rawX < PAD.left || rawX > W - PAD.right) {
      setHoverS(null);
      return;
    }
    setHoverS(sAt(rawX));
  };

  const handlePointerUp = (event: ReactPointerEvent<SVGSVGElement>) => {
    const drag = dragRef.current;
    dragRef.current = null;
    setBrush(null);
    if (!drag || !drag.moved) return;
    const x1 = clamp(localX(event), PAD.left, W - PAD.right);
    const a = sAt(Math.min(drag.x0, x1));
    const b = sAt(Math.max(drag.x0, x1));
    if (b - a >= 2) {
      setZoom([a, b]);
      setHoverS(null);
    }
  };

  const hoverIndex = hoverS === null ? null : nearestIndex(series, hoverS);
  const hover = hoverIndex === null ? null : series[hoverIndex];
  const hoverX = hover ? x(hover.s) : 0;
  const tooltipW = 224;
  const tooltipX = hover
    ? hoverX + 12 + tooltipW > W - PAD.right
      ? hoverX - tooltipW - 12
      : hoverX + 12
    : 0;

  const brushRect = brush
    ? {
        x: Math.min(brush[0], brush[1]),
        width: Math.abs(brush[1] - brush[0]),
      }
    : null;

  const tickCount = 5;
  const ticks = Array.from({ length: tickCount }, (_, index) => {
    const s = viewMin + (viewSpan * index) / (tickCount - 1);
    return { s, label: formatDistance(s, viewSpan) };
  });

  const speedGrid = [0, 0.25, 0.5, 0.75, 1];
  const laneGrid = [0, 1];

  const corners = displayCorners.filter(
    (corner) => corner.lapApexS >= viewMin && corner.lapApexS <= viewMax,
  );

  return (
    <div
      className="telemetry-overlay"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) closeTelemetry();
      }}
    >
      <div className="telemetry-window" role="dialog" aria-modal="true" aria-label="Телеметрия">
        <div className="telemetry-head">
          <div className="telemetry-heading">
            <span className="panel-title telemetry-title">Телеметрия</span>
            <span className="telemetry-subtitle">
              скорость · газ · тормоз · уклон · продольное ускорение по дистанции
            </span>
          </div>
          <div className="telemetry-stats">
            <MiniStat label="Длина" value={formatLength(lengthM)} />
            <MiniStat
              label={closed ? "Круг" : "Проезд"}
              value={formatLapTime(analysis.lapTimeS)}
            />
            <MiniStat label="Макс." value={`${Math.round(analysis.topSpeedKph)} км/ч`} />
            <MiniStat label="Средняя" value={`${Math.round(analysis.avgSpeedKph)} км/ч`} />
            <MiniStat label="Газ" value={`${Math.round(stats.throttlePct)}%`} />
            <MiniStat label="Тормоз" value={`${Math.round(stats.brakePct)}%`} />
          </div>
          <div className="telemetry-actions">
            {zoom ? (
              <button
                type="button"
                className="ghost-button small"
                onClick={() => {
                  setZoom(null);
                  setHoverS(null);
                }}
              >
                Сброс зума
              </button>
            ) : null}
            <button
              type="button"
              className="telemetry-close"
              onClick={closeTelemetry}
              title="Закрыть (Esc)"
              aria-label="Закрыть телеметрию"
            >
              ✕
            </button>
          </div>
        </div>

        <div className="telemetry-legend">
          <span className="telemetry-legend-item">
            <i className="telemetry-swatch speed" /> Скорость
          </span>
          <span className="telemetry-legend-item">
            <i className="telemetry-swatch throttle" /> Газ
          </span>
          <span className="telemetry-legend-item">
            <i className="telemetry-swatch brake" /> Тормоз
          </span>
          <span className="telemetry-legend-item">
            <i className="telemetry-swatch grade" /> Уклон, %
          </span>
          <span className="telemetry-legend-item">
            <i className="telemetry-swatch thrust" /> Тяга
          </span>
          <span className="telemetry-legend-item">
            <i className="telemetry-swatch drag" /> Сопротивление
          </span>
          <span className="telemetry-legend-item">
            <i className="telemetry-swatch rolling" /> Качение
          </span>
          <span className="telemetry-scale" title="Раскраска racing line на карте">
            <span className="telemetry-scale-bar" style={{ background: speedGradientCss() }} />
            <span className="telemetry-scale-labels">
              <span>60</span>
              <span>170</span>
              <span>275+ км/ч</span>
            </span>
          </span>
          <span className="telemetry-hint">
            Протяни по графику, чтобы приблизить · двойной клик — сброс · Esc — закрыть
          </span>
        </div>

        <div className="telemetry-chart-wrap">
          <svg
            ref={svgRef}
            viewBox={`0 0 ${W} ${H}`}
            preserveAspectRatio="none"
            role="img"
            aria-label="График телеметрии"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            onPointerLeave={() => {
              if (!dragRef.current) setHoverS(null);
            }}
            onDoubleClick={(event) => {
              event.preventDefault();
              setZoom(null);
              setHoverS(null);
            }}
          >
            <defs>
              <clipPath id="telemetry-clip">
                <rect
                  x={PAD.left}
                  y={SPEED_TOP}
                  width={PLOT_W}
                  height={ACCEL_BOTTOM - SPEED_TOP}
                />
              </clipPath>
              <linearGradient
                id="telemetry-speed-fill"
                gradientUnits="userSpaceOnUse"
                x1={0}
                y1={SPEED_BOTTOM}
                x2={0}
                y2={SPEED_TOP}
              >
                {gradientStops.map((stop) => (
                  <stop
                    key={`fill-${stop.offset}-${stop.color}`}
                    offset={stop.offset}
                    stopColor={stop.color}
                    stopOpacity={0.33}
                  />
                ))}
              </linearGradient>
              <linearGradient
                id="telemetry-speed-stroke"
                gradientUnits="userSpaceOnUse"
                x1={0}
                y1={SPEED_BOTTOM}
                x2={0}
                y2={SPEED_TOP}
              >
                {gradientStops.map((stop) => (
                  <stop
                    key={`stroke-${stop.offset}-${stop.color}`}
                    offset={stop.offset}
                    stopColor={stop.color}
                  />
                ))}
              </linearGradient>
            </defs>

            <g clipPath="url(#telemetry-clip)">
              {speedGrid.map((t) => {
                const value = speedRange.min + t * speedSpan;
                return (
                  <line
                    key={`speed-grid-${t}`}
                    x1={PAD.left}
                    x2={W - PAD.right}
                    y1={ySpeed(value)}
                    y2={ySpeed(value)}
                    className="telemetry-grid"
                  />
                );
              })}
              {ticks.map((tick) => (
                <line
                  key={`x-grid-${tick.s}`}
                  x1={x(tick.s)}
                  x2={x(tick.s)}
                  y1={SPEED_TOP}
                  y2={ACCEL_BOTTOM}
                  className="telemetry-grid"
                />
              ))}

              {laneGrid.map((t) => (
                <g key={`lane-grid-${t}`}>
                  <line
                    x1={PAD.left}
                    x2={W - PAD.right}
                    y1={THROTTLE_BOTTOM - t * LANE_H}
                    y2={THROTTLE_BOTTOM - t * LANE_H}
                    className="telemetry-grid"
                  />
                  <line
                    x1={PAD.left}
                    x2={W - PAD.right}
                    y1={BRAKE_BOTTOM - t * LANE_H}
                    y2={BRAKE_BOTTOM - t * LANE_H}
                    className="telemetry-grid"
                  />
                </g>
              ))}

              {corners.map((corner, index) => (
                <g key={corner.key}>
                  <line
                    x1={x(corner.lapApexS)}
                    x2={x(corner.lapApexS)}
                    y1={SPEED_TOP}
                    y2={ACCEL_BOTTOM}
                    className="telemetry-corner"
                  />
                  <text
                    x={clamp(x(corner.lapApexS) + 3, PAD.left, W - PAD.right - 20)}
                    y={SPEED_TOP + (index % 2 === 0 ? 10 : 21)}
                    className="telemetry-corner-label"
                  >
                    T{corner.number}
                  </text>
                </g>
              ))}

              {closed && 0 >= viewMin && 0 <= viewMax ? (
                <>
                  <line
                    x1={x(0)}
                    x2={x(0)}
                    y1={SPEED_TOP - 2}
                    y2={ACCEL_BOTTOM}
                    className="telemetry-sf"
                  />
                  <text
                    x={clamp(x(0) + 4, PAD.left, W - PAD.right - 26)}
                    y={H - PAD.bottom + 14}
                    className="telemetry-sf-label"
                  >
                    S/F
                  </text>
                </>
              ) : null}

              <path
                d={areaPath(viewSeries, (sample) => ySpeed(sample.speed), SPEED_BOTTOM)}
                fill="url(#telemetry-speed-fill)"
                stroke="none"
              />
              <path
                d={linePath(viewSeries, (sample) => ySpeed(sample.speed))}
                fill="none"
                stroke="url(#telemetry-speed-stroke)"
                className="telemetry-speed-line"
              />

              <path
                d={areaPath(
                  viewSeries,
                  (sample) => yLane(sample.throttle, THROTTLE_TOP, THROTTLE_BOTTOM),
                  THROTTLE_BOTTOM,
                )}
                className="telemetry-throttle-area"
                stroke="none"
              />
              <path
                d={linePath(
                  viewSeries,
                  (sample) => yLane(sample.throttle, THROTTLE_TOP, THROTTLE_BOTTOM),
                )}
                className="telemetry-throttle-line"
              />

              <path
                d={areaPath(
                  viewSeries,
                  (sample) => yLane(sample.brake, BRAKE_TOP, BRAKE_BOTTOM),
                  BRAKE_BOTTOM,
                )}
                className="telemetry-brake-area"
                stroke="none"
              />
              <path
                d={linePath(
                  viewSeries,
                  (sample) => yLane(sample.brake, BRAKE_TOP, BRAKE_BOTTOM),
                )}
                className="telemetry-brake-line"
              />

              <line
                x1={PAD.left}
                x2={W - PAD.right}
                y1={yGrade(0)}
                y2={yGrade(0)}
                className="telemetry-grid"
              />
              <path
                d={areaPath(
                  viewSeries,
                  (sample) => yGrade(sample.gradePct),
                  yGrade(0),
                )}
                className="telemetry-grade-area"
                stroke="none"
              />
              <path
                d={linePath(viewSeries, (sample) => yGrade(sample.gradePct))}
                className="telemetry-grade-line"
              />

              <line
                x1={PAD.left}
                x2={W - PAD.right}
                y1={accelZeroY}
                y2={accelZeroY}
                className="telemetry-grid"
              />
              <path
                d={bandPath(
                  viewSeries,
                  (sample) => yAccel(sample.thrust),
                  () => accelZeroY,
                )}
                className="telemetry-force-thrust"
                stroke="none"
              />
              <path
                d={bandPath(
                  viewSeries,
                  () => accelZeroY,
                  (sample) => yAccel(sample.drag),
                )}
                className="telemetry-force-drag"
                stroke="none"
              />
              <path
                d={bandPath(
                  viewSeries,
                  (sample) => yAccel(sample.drag),
                  (sample) => yAccel(sample.drag + sample.rolling),
                )}
                className="telemetry-force-rolling"
                stroke="none"
              />
              <path
                d={bandPath(
                  viewSeries,
                  (sample) => yAccel(sample.drag + sample.rolling),
                  (sample) => yAccel(sample.drag + sample.rolling + sample.gradeAccel),
                )}
                className="telemetry-force-grade"
                stroke="none"
              />
              <path
                d={linePath(viewSeries, (sample) => yAccel(sample.accel))}
                className="telemetry-force-sum"
              />

              {hover ? (
                <>
                  <line
                    x1={hoverX}
                    x2={hoverX}
                    y1={SPEED_TOP}
                    y2={ACCEL_BOTTOM}
                    className="telemetry-cursor"
                  />
                  <circle
                    cx={hoverX}
                    cy={ySpeed(hover.speed)}
                    r={4}
                    className="telemetry-cursor-dot speed"
                  />
                  <circle
                    cx={hoverX}
                    cy={yLane(hover.throttle, THROTTLE_TOP, THROTTLE_BOTTOM)}
                    r={3}
                    className="telemetry-cursor-dot throttle"
                  />
                  <circle
                    cx={hoverX}
                    cy={yLane(hover.brake, BRAKE_TOP, BRAKE_BOTTOM)}
                    r={3}
                    className="telemetry-cursor-dot brake"
                  />
                  <circle
                    cx={hoverX}
                    cy={yGrade(hover.gradePct)}
                    r={3}
                    className="telemetry-cursor-dot grade"
                  />
                  <circle
                    cx={hoverX}
                    cy={yAccel(hover.accel)}
                    r={3}
                    className="telemetry-cursor-dot accel"
                  />
                  <g transform={`translate(${tooltipX}, ${SPEED_TOP + 8})`}>
                    <rect
                      width={tooltipW}
                      height={104}
                      rx={6}
                      className="telemetry-tooltip-bg"
                    />
                    <text x={10} y={18} className="telemetry-tooltip-title">
                      {formatDistance(hover.s, lengthM)}
                    </text>
                    <text x={10} y={34} className="telemetry-tooltip-text">
                      Скорость {Math.round(hover.speed)} км/ч
                    </text>
                    <text x={10} y={50} className="telemetry-tooltip-text">
                      Газ {Math.round(hover.throttle * 100)}% · тормоз{" "}
                      {Math.round(hover.brake * 100)}%
                    </text>
                    <text x={10} y={66} className="telemetry-tooltip-text">
                      Уклон {hover.gradePct >= 0 ? "+" : ""}
                      {hover.gradePct.toFixed(1)}% · a{" "}
                      {hover.accel >= 0 ? "+" : ""}
                      {hover.accel.toFixed(1)} м/с²
                    </text>
                    <text x={10} y={82} className="telemetry-tooltip-text">
                      Тяга +{hover.thrust.toFixed(1)} · сопр{" "}
                      {hover.drag.toFixed(1)} · кач {hover.rolling.toFixed(1)}
                    </text>
                    <text x={10} y={98} className="telemetry-tooltip-text">
                      Уклон-сила {hover.gradeAccel.toFixed(1)} м/с²
                    </text>
                  </g>
                </>
              ) : null}

              {brushRect ? (
                <rect
                  x={brushRect.x}
                  y={SPEED_TOP}
                  width={brushRect.width}
                  height={ACCEL_BOTTOM - SPEED_TOP}
                  className="telemetry-brush"
                />
              ) : null}
            </g>

            <g className="telemetry-axes">
              {[0, 0.5, 1].map((t) => {
                const value = speedRange.min + t * speedSpan;
                return (
                  <text
                    key={`speed-label-${t}`}
                    x={PAD.left - 8}
                    y={ySpeed(value) + 3}
                    textAnchor="end"
                    className="telemetry-axis-label"
                  >
                    {Math.round(value)}
                  </text>
                );
              })}
              <text
                x={PAD.left - 8}
                y={SPEED_TOP - 9}
                textAnchor="end"
                className="telemetry-axis-unit"
              >
                км/ч
              </text>
              <text
                x={PAD.left - 8}
                y={(THROTTLE_TOP + THROTTLE_BOTTOM) / 2 + 3}
                textAnchor="end"
                className="telemetry-lane-label throttle"
              >
                Газ
              </text>
              <text
                x={PAD.left - 8}
                y={(BRAKE_TOP + BRAKE_BOTTOM) / 2 + 3}
                textAnchor="end"
                className="telemetry-lane-label brake"
              >
                Тормоз
              </text>
              <text
                x={PAD.left - 8}
                y={(GRADE_TOP + GRADE_BOTTOM) / 2 + 3}
                textAnchor="end"
                className="telemetry-lane-label grade"
              >
                Уклон
              </text>
              <text
                x={PAD.left - 8}
                y={(ACCEL_TOP + ACCEL_BOTTOM) / 2 + 3}
                textAnchor="end"
                className="telemetry-lane-label accel"
              >
                a прод.
              </text>
              <text
                x={W - PAD.right}
                y={GRADE_TOP + 10}
                textAnchor="end"
                className="telemetry-axis-label"
              >
                +{gradeRange.max.toFixed(0)}%
              </text>
              <text
                x={W - PAD.right}
                y={GRADE_BOTTOM - 3}
                textAnchor="end"
                className="telemetry-axis-label"
              >
                {gradeRange.min.toFixed(0)}%
              </text>
              <text
                x={W - PAD.right}
                y={ACCEL_TOP + 10}
                textAnchor="end"
                className="telemetry-axis-label"
              >
                +{accelRange.toFixed(0)} м/с²
              </text>
              <text
                x={W - PAD.right}
                y={ACCEL_BOTTOM - 3}
                textAnchor="end"
                className="telemetry-axis-label"
              >
                −{accelRange.toFixed(0)} м/с²
              </text>
              <text
                x={W - PAD.right}
                y={THROTTLE_TOP - 6}
                textAnchor="end"
                className="telemetry-axis-label"
              >
                0–100%
              </text>
              {ticks.map((tick) => (
                <text
                  key={`x-label-${tick.s}`}
                  x={x(tick.s)}
                  y={H - 8}
                  textAnchor="middle"
                  className="telemetry-axis-label"
                >
                  {tick.label}
                </text>
              ))}
            </g>
          </svg>
        </div>
      </div>
    </div>
  );
}
