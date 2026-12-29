// Spec types for the time and flow kinds: gantt, waterfall, calendar,
// stream, candlestick, sankey; and statetimeline and timeline. Each kind adds one entry, keyed by its kind name, with `kind` required.
// The charts guide in the Inlay docs has examples.
import type { AxisSpec, ChartData, ChartSelection, CommonSpec } from '../inlay-charts.js';

/** A data field: its name, or its name with the label shown for it in tables, tooltips and announcements. */
export type FieldRef = string | { field: string; name?: string };

/** Bars for tasks on a time axis, one lane per task or per group. */
export interface GanttSpec extends CommonSpec {
  kind: 'gantt';
  /** The task's name. */
  task: FieldRef;
  start: FieldRef;
  /** At or after start. A task whose start and end are the same is drawn as a milestone; a milestone may leave end empty. */
  end: FieldRef;
  /** Lane field: tasks of one group share a lane, packed into rows so none overlap. Without it, each task has its own lane. */
  group?: FieldRef;
  /** Share done, 0 to 1; drawn as the solid part of the bar. */
  progress?: FieldRef;
  /** good, warning, serious or critical draw the theme's status mark and word; other text is shown as written. */
  status?: FieldRef;
  /** A field that marks a task as a milestone: true, 1, "true" or "yes". */
  milestone?: FieldRef;
  /** The id (or, without id, the name) of the task this one follows; drawn as an arrow. Cycles are refused. */
  dependsOn?: FieldRef;
  /** A unique task id, the target of dependsOn. Defaults to the task name. */
  id?: FieldRef;
  /** A dashed line for today (true) or for a given date or time. */
  today?: boolean | string | number | Date;
}

/** A running total built from rises and falls, with optional total bars. */
export interface WaterfallSpec extends CommonSpec {
  kind: 'waterfall';
  category: FieldRef;
  /** The change for a step, or the amount of a total row. */
  value: FieldRef;
  /** A field that marks a row as a total (true, 1, "true" or "yes"); its value must equal the running total. */
  total?: FieldRef;
  /** An opening value, drawn as the first bar. */
  start?: number | { value: number; name?: string };
}

/** One square per day, shaded by value, a block of weeks per year. */
export interface CalendarSpec extends CommonSpec {
  kind: 'calendar';
  date: FieldRef;
  /** Summed when several rows fall on one day. */
  value: FieldRef;
  /** 'auto' (default): the months with data when they fall in one year, else each year that has data, whole (years between without data are left out). When the height cannot hold every year, the years with most data are drawn and a note names the rest. A year, or a [from, to] pair of dates. */
  range?: 'auto' | number | [string | number | Date, string | number | Date];
}

/** Layers of a total over time, flowing around a centre line. */
export interface StreamSpec extends CommonSpec {
  kind: 'stream';
  /** The time field. Only time axes are accepted. */
  x: AxisSpec;
  /** The layer field. More than eight layers keep the seven largest and fold the rest into Other. */
  group: FieldRef;
  /** Summed when several rows share a time and layer; negative values are refused. */
  value: FieldRef;
}

/** Open, high, low and close per period, with optional volume bars underneath. */
export interface CandlestickSpec extends CommonSpec {
  kind: 'candlestick';
  /** A time field (sorted into time order) or a category field (kept in row order). Without x.type, dates, ISO text and numbers (epoch milliseconds) are time; set type 'category' for numbered periods. */
  x: AxisSpec;
  open: FieldRef;
  close: FieldRef;
  low: FieldRef;
  high: FieldRef;
  volume?: FieldRef;
  zoom?: boolean;
}

/** Quantities flowing between nodes, as bands whose width is the amount. */
export interface SankeySpec extends CommonSpec {
  kind: 'sankey';
  /** A row with an empty source or target is left out and listed in chart.unmatched (code 'missing'). */
  source: FieldRef;
  target: FieldRef;
  value: FieldRef;
  orient?: 'horizontal' | 'vertical';
  /** Further named data sets, read by nodes. */
  datasets?: Record<string, ChartData>;
  /** Node names and colour groups from a data set: from (default 'nodes') names it, id matches source and target. */
  nodes?: { from?: string; id: FieldRef; label?: FieldRef; group?: FieldRef };
}

/** One lane per item, with a band for each state it was in over time. */
export interface StatetimelineSpec extends CommonSpec {
  kind: 'statetimeline';
  /** The item field: one lane per value, in the order values first appear. */
  lane: FieldRef;
  start: FieldRef;
  /** At or after start. Leave the value empty for a state that has not ended: the band runs to the next band of its lane, or to the latest time in the chart. */
  end: FieldRef;
  /** The state field. The first three states (in `states` order, then first appearance) take palette colours; the rest are grey, as Other. */
  state: FieldRef;
  /** good, warning, serious or critical colour the band with the theme's status colour and mark; other text is shown as written, in grey. */
  status?: FieldRef;
  /** State names in colour and legend order; states not listed follow in the order they first appear. Keeps colours fixed in live mode. */
  states?: string[];
}

/** Events and periods on one time axis, labelled without overlap. */
export interface TimelineSpec extends CommonSpec {
  kind: 'timeline';
  /** When an event happens or a period begins. */
  date: FieldRef;
  /** When a period ends. An empty value (or one equal to date) makes the row an event. */
  end?: FieldRef;
  /** The label field. */
  label: FieldRef;
  /** Colour and shape group: the first three take palette colours and their own marker shape; the rest are grey squares, as Other. */
  group?: FieldRef;
}

// What the 'select' event carries for each kind: the common ChartSelection fields with these values, and
// the fields each kind adds. Times are epoch milliseconds.

/** A gantt task. series is its lane, x its start, value its duration in milliseconds (0 for a milestone). */
export interface GanttSelection extends ChartSelection {
  x: number;
  /** The task's id, or its name when the spec gives no id field. */
  task: string;
  start: number;
  end: number;
}

/** A waterfall step. x is the category, value the change (or the running total on a start or total bar). */
export interface WaterfallSelection extends ChartSelection {
  x: string;
  /** The running total after this step. */
  total: number;
}

/** A calendar day. x is the day as YYYY-MM-DD; value is its sum, or null on a day without data; row is null. */
export interface CalendarSelection extends ChartSelection {
  x: string;
  row: null;
}

/** A stream layer at one time. series is the layer, x the time; row is null (a value may sum several rows). */
export interface StreamSelection extends ChartSelection {
  x: number;
  row: null;
}

/**
 * A candlestick period. x is the time (time axis) or the category text. seriesIndex 0 is the prices, with
 * value the close; seriesIndex 1 is the volume, with value the volume. Prices are null on a period with none.
 */
export interface CandlestickSelection extends ChartSelection {
  x: number | string;
  open: number | null;
  high: number | null;
  low: number | null;
  close: number | null;
}

/**
 * A sankey node or link. On a node, x is its name, value the larger of its inflow and outflow, row null,
 * and node its id. On a link, x is the source's name, value the flow, and source and target the node ids.
 */
export interface SankeySelection extends ChartSelection {
  x: string;
  node?: string;
  source?: string;
  target?: string;
}

/** A state band. series is its lane, x its start, value its drawn duration in milliseconds. */
export interface StatetimelineSelection extends ChartSelection {
  x: number;
  lane: string;
  state: string;
  /** The status word, or null without one. */
  status: string | null;
  start: number;
  /** null while the state is still going on. */
  end: number | null;
}

/** A timeline item. series is its group (or the label field's name), x its date, value its duration in milliseconds (0 for an event). */
export interface TimelineSelection extends ChartSelection {
  x: number;
  label: string;
  group: string | null;
  type: 'event' | 'period';
  start: number;
  /** null for an event. */
  end: number | null;
}

export interface TimeSelections {
  gantt: GanttSelection;
  waterfall: WaterfallSelection;
  calendar: CalendarSelection;
  stream: StreamSelection;
  candlestick: CandlestickSelection;
  sankey: SankeySelection;
  statetimeline: StatetimelineSelection;
  timeline: TimelineSelection;
}

export interface TimeSpecs {
  gantt: GanttSpec;
  waterfall: WaterfallSpec;
  calendar: CalendarSpec;
  stream: StreamSpec;
  candlestick: CandlestickSpec;
  sankey: SankeySpec;
  statetimeline: StatetimelineSpec;
  timeline: TimelineSpec;
}
