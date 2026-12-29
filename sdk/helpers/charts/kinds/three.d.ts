// Spec types for the new 3D kinds: globe, map3d, layout3d, vectorfield.
// bar3d, scatter3d, line3d and surface stay in ChartSpec. Each kind adds one entry, keyed by its kind
// name, with `kind` required. Every 3D kind needs the '3d' profile, and WebGL (vectorfield only when it
// draws moving particles).
import type { AxisSpec, ChartData, CommonSpec, NumberFormat } from '../inlay-charts.js';

/** A data field: its name, or the name with a display name and a number format. */
export type ThreeField = string | { field: string; name?: string; format?: NumberFormat };
/** The starting camera. alpha is degrees above the floor, beta degrees around; Shift+Arrow keys turn it. */
export interface ThreeView { alpha?: number; beta?: number; distance?: number }

export interface GlobeSpec extends CommonSpec {
  kind: 'globe';
  /** Places: latitude and longitude fields in degrees. */
  lat?: ThreeField;
  lon?: ThreeField;
  /** Places, instead of lat and lon: a ZIP code field, placed by the maps profile's ZIP centroid table. */
  zip?: ThreeField;
  /** Places: sizes them; flows: widens them. Zero or more. */
  value?: ThreeField;
  /** Places: one colour per group; past the third, groups fold into "Other". */
  group?: ThreeField;
  /** Places: the name announced and shown in the table. */
  label?: ThreeField;
  /** Flows: a field of region names or codes in the layer, or a pair of latitude and longitude fields. */
  from?: ThreeField | { lat: ThreeField; lon: ThreeField };
  to?: ThreeField | { lat: ThreeField; lon: ThreeField };
  /** With places and flows on one globe, places come from data and flows from datasets.flows. */
  datasets?: { flows: ChartData };
  /** A geographic map layer: 'world' (default), 'us-states', 'us-counties' or one registered with registerMap. Not a plan registered with projection 'none'. */
  layer?: string;
  /** The world layer only: whose borders to draw, as for map (a country code Natural Earth has a view for). */
  worldview?: string;
  view?: ThreeView;
}

export interface Map3DSpec extends CommonSpec {
  kind: 'map3d';
  /** 'us-states', 'us-counties', 'world' or a layer registered with registerMap, drawn in its projection. */
  layer: string;
  /** How rows find regions, as for map: 'auto' (ids and codes first, then names), 'name', 'id' or one of the layer's codes. */
  region: { field: ThreeField; by?: 'auto' | 'name' | 'id' | 'usps' | 'postal' | 'fips' | 'iso' | 'iso2' | 'iso3' };
  value: ThreeField;
  /** 'sequential' (default), 'categories' (three colours, then "Other"), or 'diverging' around 0 or a midpoint. */
  scale?: 'sequential' | 'categories' | 'diverging' | { type: 'diverging'; midpoint?: number };
  /** us-states and us-counties only: draw Puerto Rico in an inset. Default false. */
  territories?: boolean;
  /** The world layer only: whose borders to draw, as for map. */
  worldview?: string;
  /**
   * 'value' extrudes by the value, a field by that field, false keeps the map flat. Default: 'value' on
   * the sequential scale, false on 'categories' and 'diverging' (heights are zero or more, and diverging
   * data usually runs below its midpoint). A data field named "value" is given as { field: 'value' }.
   */
  height?: 'value' | ThreeField | false;
  view?: ThreeView;
}

export interface Layout3DSpec extends CommonSpec {
  kind: 'layout3d';
  /** A unique id per shape. */
  id: ThreeField;
  /** [[x, y], ...] in plan units, or several rings: an outline first; a later ring inside an outline is a hole, any other ring a further outline. */
  polygon: ThreeField;
  /** A field of heights, or one number for every shape. Plan units. */
  height: ThreeField | number;
  /** Colours the shapes on the sequential ramp. */
  value?: ThreeField;
  label?: ThreeField;
  /** Plan units, shown in labels and the table: 'm', 'ft'. */
  units?: string;
  view?: ThreeView;
}

export interface VectorFieldSpec extends CommonSpec {
  kind: 'vectorfield';
  x: Pick<AxisSpec, 'field' | 'label' | 'format' | 'min' | 'max'> & { field: string };
  y: Pick<AxisSpec, 'field' | 'label' | 'format' | 'min' | 'max'> & { field: string };
  /** The flow's components along x and y. */
  dx: ThreeField;
  dy: ThreeField;
  /** Units of the speed, shown in announcements and the table. */
  units?: string;
}

export interface ThreeSpecs {
  globe: GlobeSpec;
  map3d: Map3DSpec;
  layout3d: Layout3DSpec;
  vectorfield: VectorFieldSpec;
}
