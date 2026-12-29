// Spec types for the statistics and small-chart kinds: boxplot,
// histogram, radar, parallel, pictorial, sparkline, bullet, kpi, pareto; and the distribution kinds
// violin, ridgeline, beeswarm, control. Each kind adds one entry, keyed
// by its kind name, with `kind` required.
import type { CommonSpec, AxisSpec, SeriesSpec, ColourRef } from '../inlay-charts.js';

/** A data field: its name, or the name with a display name and number format. Never a literal value. */
export type StatsField = string | { field: string; name?: string; format?: Intl.NumberFormatOptions };

/** A box per group. Give raw observations in `value`, or one precomputed row per group (min, q1, median, q3, max, with group). */
export interface BoxplotSpec extends CommonSpec {
  kind: 'boxplot';
  group?: string;
  value?: StatsField;
  min?: StatsField;
  q1?: StatsField;
  median?: StatsField;
  q3?: StatsField;
  max?: StatsField;
  /** Raw data only. 'tukey' (default): points beyond 1.5 × IQR are drawn as outliers; false: whiskers reach the extremes. */
  outliers?: 'tukey' | false;
  horizontal?: boolean;
}

/** Counts of a numeric field in equal-width bins. Freedman–Diaconis by default, Sturges when the IQR is 0. */
export interface HistogramSpec extends CommonSpec {
  kind: 'histogram';
  value: StatsField;
  /** A bin count. Not with binWidth. */
  bins?: number;
  /** A bin width; edges fall on multiples of it. Not with bins. */
  binWidth?: number;
  /** One distribution per value of this field: the first three get palette colours, the rest fold into Other. */
  group?: string;
  /** With group: stack the counts instead of overlapping them. */
  stacked?: boolean;
}

/** Spokes from `category`; one shape per series (wide data) or per group value (long data). Past three shapes, small multiples. */
export interface RadarSpec extends CommonSpec {
  kind: 'radar';
  category: string;
  series?: (string | { field: string; label?: string; format?: Intl.NumberFormatOptions })[];
  group?: string;
  value?: StatsField;
  min?: number;
  max?: number;
  /** A spoke's own scale, by spoke name. */
  indicators?: { name: string; min?: number; max?: number }[];
}

/** One line per row across two or more numeric axes. Brushing an axis emits `filter`. */
export interface ParallelSpec extends CommonSpec {
  kind: 'parallel';
  dimensions: StatsField[];
  /** Colour lines by this field: the first three values get palette colours, the rest fold into Other. */
  group?: string;
}

/** A bar chart whose bars are repeated icons. */
export interface PictorialSpec extends CommonSpec {
  kind: 'pictorial';
  /** A category axis. */
  x: AxisSpec;
  series?: (string | SeriesSpec)[];
  group?: string;
  horizontal?: boolean;
  /** A built-in icon or SVG path data as 'path://M…'. Default 'box'. */
  symbol?: 'person' | 'box' | 'truck' | 'pallet' | 'coil' | `path://${string}`;
}

/** A small line without axes. */
export interface SparklineSpec extends CommonSpec {
  kind: 'sparkline';
  /** Default: the row order. */
  x?: AxisSpec;
  value: StatsField;
  /** Which points get a dot. Default 'last'. */
  highlight?: 'last' | 'min-max' | 'none';
  /** Draw as a non-interactive SVG picture (role img, no keyboard), for dense tables. */
  static?: boolean;
}

/** A measure against a target and qualitative bands, one row per category. */
export interface BulletSpec extends CommonSpec {
  kind: 'bullet';
  category: string;
  value: StatsField;
  target?: StatsField;
  bands?: { to: number; color?: ColourRef; label?: string }[];
  min?: number;
  max?: number;
  /** Default true. */
  horizontal?: boolean;
}

/** One number with optional change, target, status and trend, read from the last row. */
export interface KpiSpec extends CommonSpec {
  kind: 'kpi';
  value: StatsField;
  /** A field whose text names the number. */
  label?: string;
  previous?: StatsField;
  target?: StatsField;
  /** A field holding good, warning, serious or critical; other text is shown as it is. */
  status?: string;
  /** true: every row's value as a sparkline. An object can name other fields or its own rows. */
  trend?: boolean | { x?: string | AxisSpec; value?: string; data?: CommonSpec['data'] };
}

/** Categories sorted by value with a cumulative share line and an 80% mark. */
export interface ParetoSpec extends CommonSpec {
  kind: 'pareto';
  category: string;
  value: StatsField;
  /** Count labels on the bars. Default true. */
  labels?: boolean;
}

/** The kernel bandwidth in the value's units, or 'silverman' (default): Silverman's rule of thumb, as R's bw.nrd0. */
export type Bandwidth = number | 'silverman';

/** A mirrored kernel density per group (Gaussian kernel), with the whiskers, quartile box and median inside. */
export interface ViolinSpec extends CommonSpec {
  kind: 'violin';
  value: StatsField;
  /** One violin per value of this field, in order of first appearance. Without it, one violin. */
  group?: string;
  bandwidth?: Bandwidth;
  /** Lay the violins along the y axis. */
  horizontal?: boolean;
}

/** One density curve per group, stacked from the top in data order on a shared value axis. */
export interface RidgelineSpec extends CommonSpec {
  kind: 'ridgeline';
  value: StatsField;
  group?: string;
  bandwidth?: Bandwidth;
  /** Rows above its own that a curve may rise into: 0 keeps each curve in its row. Default 1. */
  overlap?: number;
}

/** Every observation as a dot, packed across its group's band without overlap. */
export interface BeeswarmSpec extends CommonSpec {
  kind: 'beeswarm';
  value: StatsField;
  /** One band per value of this field. */
  group?: string;
  /** A field that names each dot, for tooltips, announcements, type-ahead and the table. */
  label?: string;
  /** Default true: the value axis runs across. false: up. */
  horizontal?: boolean;
}

/** A Western Electric rule: 1 beyond 3 sigma, 2 two of three beyond 2 sigma, 3 four of five beyond 1 sigma, 4 eight in a row on one side. */
export type ControlRule = 1 | 2 | 3 | 4;

/** SPC control chart: individuals and moving range (I-MR) or subgroup means and ranges (X-bar/R). */
export interface ControlSpec extends CommonSpec {
  kind: 'control';
  value: StatsField;
  /** The order and labels along the axis. Default: the row order. */
  x?: AxisSpec;
  /** A field whose equal values form one subgroup, or a number of consecutive rows per subgroup (2 to 25). */
  subgroup?: string | number;
  /** Default 'i-mr' without subgroup, 'xbar-r' with it. */
  type?: 'i-mr' | 'xbar-r';
  /** The rules to check. Default [1, 2, 3, 4]; [] checks none. */
  rules?: ControlRule[];
}

export interface StatsSpecs {
  violin: ViolinSpec;
  ridgeline: RidgelineSpec;
  beeswarm: BeeswarmSpec;
  control: ControlSpec;
  boxplot: BoxplotSpec;
  histogram: HistogramSpec;
  radar: RadarSpec;
  parallel: ParallelSpec;
  pictorial: PictorialSpec;
  sparkline: SparklineSpec;
  bullet: BulletSpec;
  kpi: KpiSpec;
  pareto: ParetoSpec;
}
