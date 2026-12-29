// Types for Inlay's charts provider, contract inlay/charts/1.
//
// ChartSpec covers the first kinds. Kinds added later get their
// spec types in sdk/kinds/<group>.d.ts; each group file adds its specs to its interface, and
// AnyChartSpec takes them in, so ChartSpec itself never changes shape.
import type { TimeSpecs } from './kinds/time.js';
import type { NetworkSpecs } from './kinds/network.js';
import type { StatsSpecs } from './kinds/stats.js';
import type { MapsSpecs, MapLayerList, RegisterMapOptions } from './kinds/maps.js';
import type { ThreeSpecs } from './kinds/three.js';
import type { CompareSpecs } from './kinds/compare.js';
import type { CoreSpecs, DashboardKeys, ChartDrillDown } from './kinds/core.js';
import type { ChartsTemplates, LabelTemplate } from './templates.js';
export type { BuiltInTemplates, ChartDefinition, TemplateInfo, TemplateRecipe, TemplateContext, LabelTemplate } from './templates.js';

export declare const CHARTS_CONTRACT: 'inlay/charts/1';
export declare const CHARTS_APP_ID: 'inlay-provider-charts';

export type ChartKind2D = 'line' | 'area' | 'bar' | 'scatter' | 'pie' | 'donut' | 'funnel' | 'heatmap' | 'gauge';
/** Needs the '3d' profile and WebGL. */
export type ChartKind3D = 'bar3d' | 'scatter3d' | 'line3d' | 'surface';
export type ChartKind = ChartKind2D | ChartKind3D;
/**
 * 'standard': the 2D kinds. 'maps': adds the map kinds with every layer: US, world, every country's
 * regions ('regions:<country>') and postal codes. '3d': adds the map kinds with the US and world layers
 * only, and the WebGL kinds.
 */
export type ChartsProfile = 'standard' | 'maps' | '3d';
export declare const CHARTS_PROFILES: { readonly standard: '/'; readonly maps: '/maps/'; readonly '3d': '/3d/' };
/** A CSS colour, or a theme token: series-1 … series-8, accent, muted, good, warning, serious, critical. */
export type ColourRef = string;
/** Intl options, a function (not saved in definitions), or a label template such as "{value} kg". */
export type NumberFormat = Intl.NumberFormatOptions | ((value: number) => string) | LabelTemplate;
export type DateFormat = Intl.DateTimeFormatOptions | ((value: number) => string) | LabelTemplate;
export type ChartData = Record<string, unknown>[] | { columns: string[]; rows: unknown[][] };
export type ThemeChoice = 'auto' | 'light' | 'dark' | { mode?: 'auto' | 'light' | 'dark'; tokens?: Partial<Record<ThemeToken, string>> };
export type ThemeToken = 'surface' | 'text' | 'muted' | 'grid' | 'axis' | 'accent'
  | 'series-1' | 'series-2' | 'series-3' | 'series-4' | 'series-5' | 'series-6' | 'series-7' | 'series-8'
  | 'good' | 'warning' | 'serious' | 'critical'
  /** 1.2.0: the track behind bars (bar's track key); unset, the mode's own grid grey. */
  | 'track';

export interface AxisSpec {
  field?: string;
  type?: 'category' | 'time' | 'value';
  label?: string;
  format?: NumberFormat | DateFormat;
  min?: number;
  max?: number;
  log?: boolean;
}
/** The x axis of line, area, bar and scatter: the axis keys plus the x-only ones (1.2.0). */
export interface XAxisSpec extends AxisSpec {
  /** true leaves off a label that would overlap its neighbour. */
  hideOverlap?: boolean;
  /** time or value x axis: this many evenly spaced ticks (2 or more), from the lowest x to the highest. */
  ticks?: number;
  /** time or value x axis (1.3.0): how one point's x reads in the tooltip, keyboard announcement and table. Left out, `format`. */
  tooltipFormat?: AxisSpec['format'];
  /** time x axis (1.3.0): the zone times are read and written in. An IANA name such as "America/Chicago" or "UTC", or a Windows zone ID such as "Central Standard Time" (the Epicor company zone). */
  timeZone?: string;
  /** time x axis without `format` (1.3.0): how tick labels read. Default "calendar". */
  tickLabels?: 'calendar' | 'date' | 'dateTime' | 'time';
}
export interface SeriesSpec {
  field: string;
  label?: string;
  /** Mix kinds on one chart: line, area or bar. */
  /** line, area and bar charts mix 'line', 'area' and 'bar' series; 'scatter' is for a scatter chart's own series only. */
  kind?: 'line' | 'area' | 'bar' | 'scatter';
  stack?: string;
  color?: ColourRef;
  smooth?: boolean;
  /** true, or a label template using {value}, {name}, {series} and {percent}. */
  labels?: boolean | LabelTemplate;
}
/** drill (bar, pie, donut), annotations (line, area, bar, scatter) and facet (small multiples) are in DashboardKeys. */
export interface ChartSpec extends DashboardKeys {
  kind?: ChartKind;
  title?: string;
  subtitle?: string;
  /** Extra text for screen readers, added to the generated description. */
  description?: string;
  data?: ChartData;
  /** line, area, bar, scatter, heatmap, and every 3D kind */
  x?: XAxisSpec;
  /** line, area, bar, scatter: the value axis. heatmap and bar3d: the second category. scatter3d, line3d, surface: the depth axis. */
  y?: AxisSpec;
  /** scatter3d, line3d: the height axis. bar3d and surface take their height from value. */
  z?: AxisSpec;
  /** 3D: the starting camera. alpha is degrees above the floor, beta degrees around; Shift+Arrow keys turn it. */
  view?: { alpha?: number; beta?: number; distance?: number };
  /** Value fields to plot; default: every numeric field except x and group. */
  series?: (string | SeriesSpec)[];
  /** Long data: split one value field into a series per distinct value of this field. */
  group?: string;
  /** pie, donut, funnel: the category field. */
  category?: string;
  /** pie, donut, funnel, heatmap, bar3d, surface: the value field. gauge: the number shown. */
  value?: string | number | null;
  /** gauge */
  min?: number;
  max?: number;
  label?: string;
  bands?: { to: number; color?: ColourRef; label?: string }[];
  horizontal?: boolean;
  /** line, area, bar. 'percent' stacks shares that sum to 100% at each x; negative values are refused. */
  stacked?: boolean | 'percent';
  legend?: 'auto' | boolean | 'top' | 'bottom' | 'right';
  tooltip?: boolean;
  zoom?: boolean;
  /** Value labels: true, or a label template using {value}, {name}, {series} and {percent}. The print preset turns them on where they fit. */
  labels?: boolean | LabelTemplate;
  reference?: { value: number; label?: string; color?: ColourRef }[];
  format?: { locale?: string; number?: NumberFormat; date?: DateFormat;
    /** 1.2.0: how shares read ({percent}, pie labels, percent stacks). A function gets the share as a fraction (0.153). Intl options get style "percent". Left out, one decimal at most. */
    percent?: Intl.NumberFormatOptions | ((share: number) => string) };
  /** Hatched patterns on fills, for colour-blind readers and print. */
  patterns?: boolean;
  animation?: 'auto' | boolean;
  empty?: string;
  theme?: ThemeChoice;
  renderer?: 'canvas' | 'svg';
  /** Vendor-specific ECharts option merged last. Not covered by the contract: it may change with the engine. */
  advanced?: { echarts?: Record<string, unknown> };
  /** Sizes and spacing: 'default', 'compact' (tiles), 'presentation' (large screens) or 'print' (light theme, patterns, no animation). */
  preset?: ChartPreset;
  /** The app's own name for the chart. Never shown; carried into every event payload. */
  chartId?: string;
  /** This chart's own text for message keys (see Charts.messages), over the app's translations and English. */
  messages?: Record<string, string>;
  /**
   * line and scatter: draw with WebGL (ECharts GL) in the '3d' profile, for very many points. The model,
   * summary, table and keyboard are the 2D kind's. Not with stacked series, area or bar series. See
   * the charts guide.
   */
  gpu?: boolean;
  /**
   * line, area, bar (1.1.0): pick a range of whole buckets by dragging across the plot, or with Shift and
   * the arrow keys and Enter; chart.on('range') receives it, and a click or Enter no longer sends select.
   * Needs a category or time x axis; not with drill, facet or gpu. { end } names the field holding each time
   * bucket's end; without it a bucket ends where the next one starts.
   */
  rangeSelect?: boolean | { end?: string };
  /** bar (1.1.0): the widest a category label may be, in pixels; longer labels wrap. Left out, labels do not wrap. */
  labelWidth?: number;
  /** pie, donut (1.1.0): true (default) folds the slices past the eight palette colours into "Other"; false keeps every slice in data order. */
  fold?: boolean;
  /** pie, donut, funnel (1.2.0): how each legend entry reads, a label template using {name}, {value}, {percent} and {series}, such as "{name} · {value} ({percent})". */
  legendLabel?: string;
  /** pie, donut, funnel (1.2.0): false lists every legend entry, wrapping onto more rows or columns, instead of paging. */
  legendPaging?: boolean;
  /** pie, donut, funnel (1.2.1): the legend shows at most this many characters of each name, then "…"; the value and share stay whole. */
  legendNameMax?: number;
  /** bar (1.2.0): a grey track behind each bar, the full length of the value axis. */
  track?: boolean;
  /** horizontal bar (1.2.0): "left" starts each category label at the left of a column labelWidth wide (needs labelWidth); "right" is the usual. */
  labelAlign?: 'left' | 'right';
  /** bar (1.2.0): the weight of the category labels. */
  labelWeight?: 'normal' | 'bold';
  /** bar (1.2.0): the category labels' colour: a CSS colour or a theme token such as "text". */
  labelColor?: string;
  /** line, area, bar (1.2.0): about how many steps the value axis takes; ticks stay on round numbers. */
  valueTicks?: number;
  /** bar (1.2.0): each bar's thickness in pixels. */
  barWidth?: number;
  /** horizontal bar with one series (1.2.0): each bar's value in a right-aligned column on the right, after the track. */
  valueColumn?: boolean;
  /** line, area, bar (1.2.0): "quiet" mutes the value labels and drops the axis line, ticks and grid lines; "hidden" draws no value axis. */
  valueAxis?: 'shown' | 'quiet' | 'hidden';
  /** line, area (1.2.0): the area fill's strength, 0 to 1. Left out, 0.2 (0.6 stacked). */
  areaOpacity?: number;
  /** line, area, bar, scatter (1.2.0): the value axis's grid lines. Left out, solid. */
  gridLines?: 'solid' | 'dashed' | 'dotted' | 'hidden';
  /** line, area, scatter (1.2.0): the point markers' size in pixels. */
  markerSize?: number;
  /** line, area, bar, scatter (1.2.0): both axes' label size in pixels. */
  axisFontSize?: number;
  /** bar (1.2.0): pixels between neighbouring bars; 0 makes them touch. */
  barGap?: number;
  /** bar (1.2.0): a bar whose value is 0 is drawn as a thin muted stub on the baseline. Not on stacked series. */
  zeroStub?: boolean;
  /** bar (1.2.0): "quiet" drops the category axis line and ticks; "hidden" draws no category axis. */
  categoryAxis?: 'shown' | 'quiet' | 'hidden';
  /** bar with labelWidth (1.2.0): wider labels "wrap" (the default) or "truncate" with an ellipsis. */
  labelOverflow?: 'wrap' | 'truncate';
}
export type ChartPreset = 'default' | 'compact' | 'presentation' | 'print';
/** Every spec the provider accepts: the dev.7 kinds and the expansion's kinds. */
export type AnyChartSpec = ChartSpec
  | TimeSpecs[keyof TimeSpecs] | NetworkSpecs[keyof NetworkSpecs] | StatsSpecs[keyof StatsSpecs]
  | MapsSpecs[keyof MapsSpecs] | ThreeSpecs[keyof ThreeSpecs] | CompareSpecs[keyof CompareSpecs] | CoreSpecs[keyof CoreSpecs];
/** Properties every kind accepts. Expansion kinds extend this. */
export type CommonSpec = Pick<ChartSpec, 'title' | 'subtitle' | 'description' | 'data' | 'legend' | 'tooltip' | 'labels' | 'format'
  | 'patterns' | 'animation' | 'empty' | 'theme' | 'renderer' | 'advanced' | 'preset' | 'chartId' | 'messages'>;
export interface ChartDrill { path: string[]; depth: number; chartId?: string }
export interface ChartFilter { ranges: Record<string, [number, number]>; rows: unknown[]; chartId?: string }
export interface ChartSelection {
  series: string;
  seriesIndex: number;
  index: number;
  x: unknown;
  y?: unknown;
  value: number | null;
  /** The input row behind the point, or null for a combined "Other" slice. */
  row: unknown;
  text: string;
  chartId?: string;
}
/** The payload of the range event (rangeSelect, 1.1.0). */
export interface ChartRange {
  /** Time axis: the start of the first bucket, epoch ms. Category axis: the first category. */
  from: number | string;
  /**
   * Time axis: the end of the last bucket, epoch ms (exclusive); null when the range reaches the last
   * bucket and the data does not give its end (name rangeSelect.end to always have one). Category axis:
   * the last category.
   */
  to: number | string | null;
  /** The first and last bucket's position on the axis, from 0. */
  fromIndex: number;
  toIndex: number;
  /** The input rows in the range, in data order. */
  rows: unknown[];
  /** The sentence announced for the range. */
  text: string;
  chartId?: string;
}
/** Names one of a chart's tables; '*' (JSON only) gives every table as { name: rows }. */
export interface TableChoice { table?: string }
/** chart.update options. */
export interface UpdateOptions {
  /** 'morph' animates between kinds that share categories (bar, pie, donut, funnel, treemap, sunburst, lollipop). Default 'none'. */
  transition?: 'morph' | 'none';
}
/** What chart.update did. */
export interface UpdateResult {
  /**
   * 'morph': animated from the old kind. 'instant': could morph, but motion is off (reduced motion or
   * animation: false). 'plain': the kinds cannot morph, so a plain update (see reason). 'none': no transition asked for.
   */
  readonly transition: 'morph' | 'instant' | 'plain' | 'none';
  readonly reason?: string;
}
/** chart.append options (live mode). */
export interface AppendOptions {
  /** Keep at most this many rows, dropping the oldest. Without it every row stays. */
  keep?: number;
  /** Announce "Data updated: 1 added, 1 removed, 300 shown." through the chart's live region. Default false. */
  announce?: boolean;
}
export interface AppendResult { readonly added: number; readonly dropped: number; readonly total: number }
/** charts.link options (cross-filtering). */
export interface LinkOptions {
  /** The data field the charts share; charts whose data lacks it are left alone. */
  field: string;
  /** 'filter' (default) draws only the matching rows; 'highlight' highlights matching items where the chart can find them by row, and filters otherwise. */
  mode?: 'filter' | 'highlight';
}
export interface Chart {
  readonly description: string;
  readonly tableVisible: boolean;
  readonly disposed: boolean;
  readonly mode: 'light' | 'dark';
  /** The names of the chart's tables, primary first; undefined for a chart's single unnamed table. */
  readonly tables: readonly (string | undefined)[];
  /** Data rows the chart could not place, such as map rows naming no known region. */
  readonly unmatched: readonly unknown[];
  update(spec: AnyChartSpec, options?: UpdateOptions): UpdateResult;
  setData(data: ChartData): void;
  /**
   * Live mode: adds rows at the end and drops the oldest past keep; the drawing, summary, table and
   * keyboard cursor follow. line, area, bar, scatter, sparkline, kpi, gauge, heatmap and statetimeline;
   * CHART_SPEC elsewhere. Rows have the data's own form (objects, or arrays for { columns, rows }).
   */
  append(rows: readonly unknown[], options?: AppendOptions): AppendResult;
  setTheme(theme: ThemeChoice): void;
  refreshTheme(): void;
  resize(): void;
  focus(): void;
  showTable(show?: boolean): void;
  on(event: 'select', handler: (selection: ChartSelection) => void): () => void;
  /** treemap, sunburst: the view zoomed into or out of a node. bar, pie, donut with drill: a level opened or closed (ChartDrillDown). */
  on(event: 'drill', handler: (drill: ChartDrill | ChartDrillDown) => void): () => void;
  /** parallel: a brushed range changed. */
  on(event: 'filter', handler: (filter: ChartFilter) => void): () => void;
  /** line, area, bar with rangeSelect: a range of whole buckets was picked. */
  on(event: 'range', handler: (range: ChartRange) => void): () => void;
  readonly export: {
    png(options?: { scale?: number; background?: string }): Promise<Blob>;
    /** Rejects with CHART_EXPORT for 3D kinds: WebGL has no vector output. */
    svg(options?: { background?: string }): Promise<string>;
    csv(options?: TableChoice): string;
    json(options?: TableChoice): string;
  };
  download(format: 'png' | 'svg' | 'csv' | 'json', name?: string | { name?: string; table?: string }): Promise<void>;
  dispose(): void;
}
/** Recipes (charts.template) and saved definitions (toDefinition, fromDefinition): sdk/templates.d.ts. */
export interface Charts extends ChartsTemplates<AnyChartSpec> {
  readonly contract: 'inlay/charts/1';
  readonly version: string;
  readonly engine: { name: string; version: string; licence: string };
  readonly profile: ChartsProfile;
  /** The kinds this profile draws: the 2D kinds, plus the map kinds in 'maps' and '3d', plus the 3D kinds in '3d'. */
  readonly kinds: readonly ChartKind[];
  readonly tokens: readonly string[];
  readonly descriptor?: unknown;
  create(element: Element, spec: AnyChartSpec): Chart;
  /**
   * Cross-filtering: choosing an item in one chart (click, Enter or Space), or brushing a parallel chart,
   * filters or highlights the others by the shared field. The same choice again, or Escape in any of them,
   * clears it. Each chart announces its filter. Returns a function that unlinks them; disposing a chart
   * takes it out of the link.
   */
  link(charts: readonly Chart[], options: LinkOptions): () => void;
  /**
   * Every message key with its English text: what charts say in summaries, announcements, key help and
   * table headers. Placeholders are {name}. A chart speaks its spec's format.locale, else the nearest lang
   * attribute around it, else the browser's language; text without a translation is English.
   */
  readonly messages: Readonly<Record<string, string>>;
  /**
   * Adds translations for a locale for the life of this lease. A translation may use only its English
   * entry's placeholders, and may add plural forms as "<key>#one", "<key>#few" and so on (Intl.PluralRules).
   * Keys this provider does not know are skipped and listed in `unknown`.
   */
  addMessages(locale: string, entries: Record<string, string>): { locale: string; added: number; unknown: readonly string[] };
  renderSVG(spec: AnyChartSpec, options?: { width?: number; height?: number; theme?: Exclude<ThemeChoice, 'auto'> }): string;
  describe(spec: AnyChartSpec): string;
  toCSV(spec: AnyChartSpec, options?: TableChoice): string;
  toJSON(spec: AnyChartSpec, options?: TableChoice): string;
  palette(mode?: 'light' | 'dark'): { series: readonly string[]; status: Record<'good' | 'warning' | 'serious' | 'critical', string>; sequential: readonly string[]; surface: string; text: string; muted: string; grid: string; axis: string };
  refreshThemes(): void;
  /**
   * 'maps' and '3d' profiles: registers a GeoJSON FeatureCollection of Polygon and MultiPolygon regions as a
   * map layer for this lease. The name needs a dot ("fetch.sales-territories"). Throws CHART_SPEC on bad
   * input and CHART_KIND_UNAVAILABLE in the standard profile.
   */
  registerMap(name: string, geojson: object, options?: RegisterMapOptions): { name: string; regions: number; projection: string };
  /**
   * 'maps' and '3d' profiles: registers an SVG floor plan for this lease. The SVG is checked against an
   * allowlist (shapes, groups, text, titles; no scripts, links, images, styles or url() references) and
   * redrawn from the checked tree. Elements with an id or name are the plan's areas.
   */
  registerFloorPlan(name: string, svg: string): { name: string; regions: number };
  /** The layers and plans this profile can draw; empty lists in the standard profile. 'regions:<country>' layers appear in the 'maps' profile only. */
  readonly mapLayers: MapLayerList;
  release(): void;
}
export interface InlayLike {
  ready(): Promise<unknown>;
  providers?: { acquire(alias: string, options?: { contract?: string; signal?: AbortSignal }): Promise<{ api: unknown; descriptor: unknown; release(): void }> };
  theme?: { subscribe(listener: () => void): () => void };
  client?: unknown;
}
export interface ChartsManifestOptions { alias?: string; optional?: boolean; profile?: ChartsProfile }
export declare function chartsManifest(options?: ChartsManifestOptions): {
  packages: Record<string, { appId: 'inlay-provider-charts'; selection: 'active'; optional: boolean }>;
  providers: Record<string, { source: 'shared'; alias: string; root: '/' | '/maps/' | '/3d/'; selection: 'active'; id: 'charts'; profile: ChartsProfile; contract: 'inlay/charts/1' }>;
};
export declare function addChartsToManifest<T extends object>(manifest: T, options?: ChartsManifestOptions): T & ReturnType<typeof chartsManifest>;
export declare function acquireCharts(inlay: InlayLike, options?: { alias?: string; signal?: AbortSignal }): Promise<Charts>;
