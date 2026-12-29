// Spec types for the map and floor-plan kinds: map, pointmap, flowmap,
// floorplan. Each kind adds one entry, keyed by its kind name, with `kind` required. They need the 'maps'
// profile (or '3d', which has the US and world layers only); regions:<country> layers and postal codes
// outside the US need 'maps'.
import type { CommonSpec, AxisSpec } from '../inlay-charts.js';

/** A built-in layer, a regions:<ISO country> layer ('maps' profile, listed in charts.mapLayers), or an app layer name (with a dot). */
export type MapLayerName = 'us-states' | 'us-counties' | 'world' | `regions:${string}` | `${string}.${string}`;
/** How a region value is matched. 'auto' tries id, USPS, postal, FIPS, ISO codes and then the name. */
export type RegionMatch = 'auto' | 'name' | 'usps' | 'postal' | 'fips' | 'iso' | 'iso2' | 'iso3' | 'id';
/** Natural Earth's points of view for disputed areas (world layer only). KR is taken as KO. */
export type Worldview = 'US' | 'FR' | 'RU' | 'ES' | 'CN' | 'TW' | 'IN' | 'NP' | 'PK' | 'DE' | 'GB' | 'BR' | 'IL' | 'PS' | 'SA' | 'EG'
  | 'MA' | 'PT' | 'AR' | 'JP' | 'KO' | 'KR' | 'VN' | 'TR' | 'ID' | 'PL' | 'GR' | 'IT' | 'NL' | 'SE' | 'BD' | 'UA';
/** A data field: its name, or { field, name } to show a different name. */
export type MapField = string | { field: string; name?: string };
export interface RegionRef { field: string; by?: RegionMatch }
/** 'sequential' (one hue), 'diverging' around 0 or a midpoint, or 'categories' (three groups, then Other). */
export type MapScale = 'sequential' | 'diverging' | 'categories' | { type: 'sequential' | 'diverging' | 'categories'; midpoint?: number };
/** A two-letter ISO code such as 'FR', or a field holding codes. */
export type CountryRef = string | { field: string };
/** One end of a flow: a field of region names or codes (US layers also take ZIP codes), a match, a postal code, or a position. */
export type FlowEnd = string
  | { field: string; by?: RegionMatch | 'zip' }
  | { field: string; by: 'postal-code'; country: CountryRef }
  | { lat: string; lon: string };

interface MapBase extends CommonSpec {
  layer: MapLayerName;
  /** us-states and us-counties: draw Puerto Rico in an inset. */
  territories?: boolean;
  worldview?: Worldview;
}

export interface MapSpec extends MapBase {
  kind: 'map';
  region: RegionRef;
  value: MapField;
  scale?: MapScale;
  min?: number;
  max?: number;
}

export interface PointMapSpec extends MapBase {
  kind: 'pointmap';
  /** US ZIP codes (five digits, ZIP+4 accepted). */
  zip?: string;
  /** Postal codes of the country given by country. Countries other than the US need the 'maps' profile. */
  postal?: string;
  country?: CountryRef;
  /** Latitude and longitude fields, in degrees. */
  lat?: string;
  lon?: string;
  /** Sizes the bubbles; without it every point counts one. */
  value?: MapField;
  /** Colours the points: three groups, then Other. */
  group?: MapField;
  /** Names each point in announcements and the table. */
  label?: MapField;
}

export interface FlowMapSpec extends MapBase {
  kind: 'flowmap';
  from: FlowEnd;
  to: FlowEnd;
  /** Line width; without it every flow counts one. */
  value?: MapField;
}

export interface FloorPlanSpec extends CommonSpec {
  kind: 'floorplan';
  /** A plan registered with charts.registerFloorPlan. */
  plan: string;
  /** Colour areas: the field naming each area by its id, name or title. With x and y, it only names the area of each point. */
  region?: RegionRef;
  value?: MapField;
  scale?: MapScale;
  /** Place points instead, in plan units. */
  x?: AxisSpec;
  y?: AxisSpec;
  group?: MapField;
  label?: MapField;
  min?: number;
  max?: number;
}

/** A data row the chart could not place, in chart.unmatched. reason is English for developers; code is stable. */
export interface MapUnmatched {
  /** The row's index in the data. */
  index: number;
  value: unknown;
  reason: string;
  code: 'missing' | 'type' | 'ambiguous' | 'no-match' | 'worldview' | 'territory' | 'outside' | 'not-postal' | 'no-postal' | 'no-country' | 'position' | 'same-place';
  row: unknown;
}

export interface MapLayerList {
  /** Built-in layers: us-states, us-counties, world and each regions:<country> the profile carries. Empty without map data. */
  readonly builtIn: readonly string[];
  /** Layers this app registered with registerMap. */
  readonly registered: readonly string[];
  /** Plans this app registered with registerFloorPlan. */
  readonly plans: readonly string[];
}
export interface RegisterMapOptions {
  /** The feature property holding each region's id; default: the feature's own id. */
  idProperty?: string;
  /** The feature property holding each region's name; default 'name'. */
  nameProperty?: string;
  projection?: 'equirectangular' | 'equal-earth' | 'albers-usa' | 'none';
}

export interface MapsSpecs {
  map: MapSpec;
  pointmap: PointMapSpec;
  flowmap: FlowMapSpec;
  floorplan: FloorPlanSpec;
}
