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

import { useRef, useState, type PointerEvent as ReactPointerEvent } from "react";

export interface ChartNode {
  id: string;
  s: number;
  value: number;
}

interface ProfileChartProps {
  title: string;
  stations: { s: number; value: number }[];
  base?: { s: number; value: number }[];
  nodes: ChartNode[];
  selectedNodeId: string | null;
  lengthM: number;
  min: number;
  max: number;
  unit: string;
  digits?: number;
  /** distance of the start/finish line, drawn as a vertical marker */
  markS?: number | null;
  /** optional expand action shown in the chart header */
  onExpand?: () => void;
  expandTitle?: string;
  onSelectNode: (id: string) => void;
  onNodeDragStart: () => void;
  onNodeDrag: (id: string, value: number) => void;
  /** Click on empty plot space inserts a new control point at that distance/value. */
  onAddNode?: (s: number, value: number) => void;
  /** Reports the station under the cursor so the map can show a matching marker. */
  onHoverS?: (s: number | null) => void;
}

const W = 1000;
const H = 168;
const PAD = { left: 10, right: 10, top: 16, bottom: 20 };

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

export function ProfileChart({
  title,
  stations,
  base,
  nodes,
  selectedNodeId,
  lengthM,
  min,
  max,
  unit,
  digits = 1,
  markS = null,
  onExpand,
  expandTitle = "Развернуть",
  onSelectNode,
  onNodeDragStart,
  onNodeDrag,
  onAddNode,
  onHoverS,
}: ProfileChartProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const dragRef = useRef<{ id: string; moved: boolean } | null>(null);
  const [hover, setHover] = useState<{ s: number; value: number } | null>(null);

  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;
  const span = Math.max(1e-6, max - min);

  const x = (s: number) => PAD.left + clamp(lengthM > 0 ? s / lengthM : 0, 0, 1) * plotW;
  const y = (value: number) => PAD.top + (1 - (value - min) / span) * plotH;

  const toLocal = (event: ReactPointerEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const px = ((event.clientX - rect.left) / Math.max(1, rect.width)) * W;
    const py = ((event.clientY - rect.top) / Math.max(1, rect.height)) * H;
    return { px, py };
  };

  const valueAtY = (py: number) => {
    const t = clamp((py - PAD.top) / plotH, 0, 1);
    return max - t * span;
  };

  const linePath = (data: { s: number; value: number }[]) =>
    data
      .map((p, i) => `${i === 0 ? "M" : "L"}${x(p.s).toFixed(1)},${y(p.value).toFixed(1)}`)
      .join(" ");

  const handlePointerDown = (event: ReactPointerEvent<SVGSVGElement>) => {
    const { px, py } = toLocal(event);
    if (px < PAD.left || px > W - PAD.right || py < PAD.top || py > H - PAD.bottom) {
      return;
    }
    let best: ChartNode | null = null;
    let bestDx = 22;
    for (const node of nodes) {
      const dx = Math.abs(x(node.s) - px);
      if (dx < bestDx && Math.abs(y(node.value) - py) < 30) {
        best = node;
        bestDx = dx;
      }
    }
    if (!best) {
      if (!onAddNode || lengthM <= 0) return;
      // Do not create a zero-length segment when the click shares the x
      // position of an existing node but lands away from its value.
      const tooClose = nodes.some((node) => Math.abs(x(node.s) - px) < 14);
      if (tooClose) return;
      const s = clamp((px - PAD.left) / plotW, 0, 1) * lengthM;
      onAddNode(s, valueAtY(py));
      event.preventDefault();
      return;
    }
    dragRef.current = { id: best.id, moved: false };
    onSelectNode(best.id);
    onHoverS?.(best.s);
    event.currentTarget.setPointerCapture(event.pointerId);
    event.preventDefault();
  };

  const handlePointerMove = (event: ReactPointerEvent<SVGSVGElement>) => {
    const { px, py } = toLocal(event);
    if (dragRef.current) {
      if (!dragRef.current.moved) {
        dragRef.current.moved = true;
        onNodeDragStart();
      }
      onNodeDrag(dragRef.current.id, valueAtY(py));
      return;
    }
    if (lengthM <= 0 || stations.length === 0) {
      onHoverS?.(null);
      return;
    }
    const s = clamp((px - PAD.left) / plotW, 0, 1) * lengthM;
    let closest = stations[0];
    let bestDist = Math.abs(stations[0].s - s);
    for (const st of stations) {
      const d = Math.abs(st.s - s);
      if (d < bestDist) {
        bestDist = d;
        closest = st;
      }
    }
    setHover({ s: closest.s, value: closest.value });
    onHoverS?.(closest.s);
  };

  const handlePointerUp = () => {
    dragRef.current = null;
  };

  const empty = stations.length < 2 || lengthM <= 0;

  return (
    <div className="profile-chart">
      <div className="profile-chart-head">
        <span className="profile-chart-title">{title}</span>
        <span className="profile-chart-head-right">
          <span className="profile-chart-range">
            {min.toFixed(digits)}…{max.toFixed(digits)} {unit}
          </span>
          {onExpand ? (
            <button
              type="button"
              className="profile-chart-expand"
              onClick={onExpand}
              title={expandTitle}
              aria-label={expandTitle}
            >
              ⤢
            </button>
          ) : null}
        </span>
      </div>
      {empty ? (
        <div className="profile-chart-empty">Нужна трасса минимум из двух точек</div>
      ) : (
        <svg
          ref={svgRef}
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="none"
          role="img"
          aria-label={title}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onPointerLeave={() => {
            if (!dragRef.current) {
              setHover(null);
              onHoverS?.(null);
            }
          }}
        >
          {[0, 0.5, 1].map((t) => (
            <line
              key={t}
              x1={PAD.left}
              x2={W - PAD.right}
              y1={PAD.top + t * plotH}
              y2={PAD.top + t * plotH}
              className="profile-grid"
            />
          ))}

          {base ? <path d={linePath(base)} className="profile-base" /> : null}
          <path d={linePath(stations)} className="profile-line" />

          {markS !== null && lengthM > 0 ? (
            <>
              <line
                x1={x(markS)}
                x2={x(markS)}
                y1={PAD.top - 2}
                y2={H - PAD.bottom}
                className="profile-mark"
              />
              <text
                x={clamp(x(markS) + 4, PAD.left, W - PAD.right - 22)}
                y={H - PAD.bottom - 3}
                className="profile-mark-label"
              >
                S/F
              </text>
            </>
          ) : null}

          {hover ? (
            <>
              <line
                x1={x(hover.s)}
                x2={x(hover.s)}
                y1={PAD.top}
                y2={H - PAD.bottom}
                className="profile-cursor"
              />
              <circle cx={x(hover.s)} cy={y(hover.value)} r={3} className="profile-hover-dot" />
              <text
                x={clamp(x(hover.s) + 6, PAD.left, W - PAD.right - 70)}
                y={PAD.top + 10}
                className="profile-tooltip"
              >
                {hover.value.toFixed(digits)} {unit}
              </text>
            </>
          ) : null}

          {nodes.map((node) => (
            <circle
              key={node.id}
              cx={x(node.s)}
              cy={y(node.value)}
              r={node.id === selectedNodeId ? 6 : 4.5}
              className={`profile-node${node.id === selectedNodeId ? " active" : ""}`}
            >
              <title>
                {node.value.toFixed(digits)} {unit}
              </title>
            </circle>
          ))}
        </svg>
      )}
    </div>
  );
}
