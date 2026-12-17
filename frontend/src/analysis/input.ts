import type {
  CarParams,
  KerbSection,
  RacingLineSettings,
  RunOffSection,
  StraightSection,
  TerrainSample,
  TrackPoint,
  TrackSegment,
  TrackStructure,
} from "../model/types";
import { analyzeTrack, type AnalyzeOptions, type TrackAnalysis } from "./analyze";

export interface AnalysisInput {
  points: TrackPoint[];
  closed: boolean;
  car: CarParams;
  options: AnalyzeOptions;
}

/** Project-store slice that participates in track analysis. */
export interface AnalysisSource {
  points: TrackPoint[];
  closed: boolean;
  car: CarParams;
  terrainSamples: TerrainSample[];
  startS: number | null;
  finishS: number | null;
  kerbs: KerbSection[];
  straightSections: StraightSection[];
  runoffs: RunOffSection[];
  structures: TrackStructure[];
  segments: TrackSegment[];
  defaultWidthM?: number;
  lineSettings: RacingLineSettings;
}

export function analysisInputFromState(state: AnalysisSource): AnalysisInput {
  return {
    points: state.points,
    closed: state.closed,
    car: state.car,
    options: {
      terrain: state.terrainSamples,
      startS: state.startS,
      finishS: state.finishS,
      kerbs: state.kerbs,
      straightSections: state.straightSections,
      runoffs: state.runoffs,
      structures: state.structures,
      segments: state.segments,
      defaultWidthM: state.defaultWidthM,
      lineSettings: state.lineSettings,
    },
  };
}

export function analyzeInput(input: AnalysisInput): TrackAnalysis {
  return analyzeTrack(input.points, input.closed, input.car, input.options);
}

/**
 * The project store replaces every edited array/object, so object identity is a
 * reliable change signal (the same contract `projectContentChanged` relies on).
 * Reference ids keep the cache key compact even for large tracks.
 */
const referenceIds = new WeakMap<object, number>();
let nextReferenceId = 1;

function refId(value: object | null | undefined): number {
  if (!value) return 0;
  const existing = referenceIds.get(value);
  if (existing !== undefined) return existing;
  const id = nextReferenceId++;
  referenceIds.set(value, id);
  return id;
}

function primitive(value: number | null | undefined): string {
  return value === null || value === undefined ? "n" : String(value);
}

export function analysisSignature(input: AnalysisInput): string {
  return [
    refId(input.points),
    input.closed ? "1" : "0",
    refId(input.car),
    refId(input.options.terrain),
    primitive(input.options.startS),
    primitive(input.options.finishS),
    refId(input.options.kerbs),
    refId(input.options.straightSections),
    refId(input.options.runoffs),
    refId(input.options.structures),
    refId(input.options.segments),
    primitive(input.options.defaultWidthM),
    refId(input.options.lineSettings),
  ].join("|");
}
