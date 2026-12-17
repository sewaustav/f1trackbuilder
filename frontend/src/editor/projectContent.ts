import type {
  Barrier,
  CarParams,
  CornerMarker,
  KerbSection,
  PitLane,
  RacingLineSettings,
  RunOffSection,
  TrackPoint,
  TrackSegment,
  TrackStructure,
  TracksideObject,
} from "../model/types";

/**
 * The persisted content of a project. Keep this list in sync with
 * `selectTrackProject`: any field that is saved locally or in the cloud must
 * participate in change detection, otherwise edits silently miss autosave and
 * auto-sync.
 */
export interface ProjectContent {
  name: string;
  defaultWidthM?: number;
  points: TrackPoint[];
  closed: boolean;
  startS: number | null;
  finishS: number | null;
  kerbs: KerbSection[];
  runoffs: RunOffSection[];
  structures: TrackStructure[];
  segments: TrackSegment[];
  barriers: Barrier[];
  trackside: TracksideObject[];
  corners: CornerMarker[];
  pitLane: PitLane;
  car: CarParams;
  lineSettings: RacingLineSettings;
}

/**
 * Reference comparison is enough: the store treats every edit as a new object
 * or array, so equality means nothing was changed.
 */
export function projectContentChanged(
  current: ProjectContent,
  previous: ProjectContent,
): boolean {
  return (
    current.name !== previous.name ||
    current.defaultWidthM !== previous.defaultWidthM ||
    current.points !== previous.points ||
    current.closed !== previous.closed ||
    current.startS !== previous.startS ||
    current.finishS !== previous.finishS ||
    current.kerbs !== previous.kerbs ||
    current.runoffs !== previous.runoffs ||
    current.structures !== previous.structures ||
    current.segments !== previous.segments ||
    current.barriers !== previous.barriers ||
    current.trackside !== previous.trackside ||
    current.corners !== previous.corners ||
    current.pitLane !== previous.pitLane ||
    current.car !== previous.car ||
    current.lineSettings !== previous.lineSettings
  );
}
