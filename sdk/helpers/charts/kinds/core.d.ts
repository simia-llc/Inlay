// Spec types for the dashboard capabilities: drill-down, annotations and small
// multiples on the core kinds, and the tile map. The keys are accepted only by the kinds listed on each
// one; any other kind refuses them with a plain message (CHART_SPEC).
import type { CommonSpec, ChartDrill, ColourRef } from '../inlay-charts.js';
import type { RegionRef, MapField, MapScale } from './maps.js';

/** A place on the x axis: a category name, a date (string or epoch ms) or a number, as the axis reads it. */
export type AnnotationX = string | number;

/** A line across the value axis (value) or across the x axis (x). */
export type LineAnnotation =
  | { type: 'line'; value: number; label?: string; color?: ColourRef }
  | { type: 'line'; x: AnnotationX; label?: string; color?: ColourRef };
/** A shaded range of the value axis (axis 'y', the default; from and to are numbers) or of the x axis. */
export interface BandAnnotation { type: 'band'; axis?: 'x' | 'y'; from: AnnotationX; to: AnnotationX; label?: string; color?: ColourRef }
/** One marked place on the plot. */
export interface PointAnnotation { type: 'point'; x: AnnotationX; y: number; label?: string; color?: ColourRef }
/** A note pinned to a place on the x axis. */
export interface NoteAnnotation { type: 'note'; x: AnnotationX; text: string; color?: ColourRef }
export type Annotation = LineAnnotation | BandAnnotation | PointAnnotation | NoteAnnotation;

/** Small multiples: a field name, or the field with options. */
export type FacetSpec = string | {
  field: string;
  /** Panels per row; worked out from the chart's size when left out. */
  columns?: number;
  /** One scale for every panel (default true); false gives each panel its own. */
  sharedScale?: boolean;
};

/**
 * The dashboard keys, by kind:
 * - annotations: line, area, bar, scatter.
 * - drill: bar, pie, donut. Not with facet.
 * - facet: line, area, bar, scatter, pie, donut, gauge.
 * Add them to a ChartSpec of one of those kinds.
 */
export interface DashboardKeys {
  annotations?: Annotation[];
  /** Drill-down levels, outermost first, such as ['Region', 'State', 'Customer']. */
  drill?: string[];
  facet?: FacetSpec;
}

/** The payload of the drill event on a drill-down chart. Treemap and sunburst send path and depth only. */
export interface ChartDrillDown extends ChartDrill {
  /** The drill fields, as in the spec. */
  fields: string[];
  /** The field of the level now shown. */
  field: string;
}

/** Equal tiles, one per region, in a grid that keeps each region near its neighbours. Standard profile. */
export interface TilemapSpec extends CommonSpec {
  kind: 'tilemap';
  /** 'us-states' (default; the 50 states and DC) or 'world' (countries by ISO code). */
  layer?: 'us-states' | 'world';
  region: RegionRef;
  value: MapField;
  scale?: MapScale;
  min?: number;
  max?: number;
  /** us-states: add Puerto Rico's tile. */
  territories?: boolean;
}

export interface CoreSpecs {
  tilemap: TilemapSpec;
}
