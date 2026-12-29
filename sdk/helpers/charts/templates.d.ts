// Types for chart recipes and saved chart definitions.
// sdk/inlay-charts.d.ts adds the members below to its Charts interface.

/** A label template such as "{value} kg". Axis and number formats may use {value}; data labels also {name}, {series} and {percent}. */
export type LabelTemplate = string;

/** A JSON Schema (2020-12) object. */
export type JsonSchema = Record<string, unknown>;

/** The rows a recipe or a definition draws: row objects, or { columns, rows }. */
export type TemplateData = Record<string, unknown>[] | { columns: string[]; rows: unknown[][] };

/** Options every built-in recipe passes through to the spec unchanged. */
export interface TemplateCommonOptions {
  data?: TemplateData;
  title?: string;
  subtitle?: string;
  description?: string;
  preset?: 'default' | 'compact' | 'presentation' | 'print';
  chartId?: string;
  format?: { locale?: string; number?: unknown; date?: unknown };
  theme?: unknown;
  patterns?: boolean;
  animation?: 'auto' | boolean;
  empty?: string;
  renderer?: 'canvas' | 'svg';
  messages?: Record<string, string>;
  legend?: 'auto' | boolean | 'top' | 'bottom' | 'right';
  tooltip?: boolean;
}

/** The built-in recipes and their options. Field options name data fields. */
export interface BuiltInTemplates {
  /** Horizontal bars, largest first, the rest folded into "Other". Needs bar. */
  'top-n': TemplateCommonOptions & { category: string; value: string; n?: number; other?: boolean };
  /** Bars for actual, a line for target on the same axis; one row makes a bullet chart. Needs bar (bullet for one row). */
  'actual-vs-target': TemplateCommonOptions & { x: string; actual: string; target: string };
  /** A line with a target number, a target field, or a { low, high } band. Needs line. */
  'trend-with-target': TemplateCommonOptions & { x: string; value: string; target: number | string | { low: number; high: number } };
  /** Stacked areas, shares of 100% unless percent is false. Needs area. */
  'mix-over-time': TemplateCommonOptions & { x: string; group: string; value: string; percent?: boolean };
  /** Needs pareto. */
  pareto: TemplateCommonOptions & { category: string; value: string };
  /** Needs kpi. */
  'kpi-tile': TemplateCommonOptions & { value: string; label?: string; previous?: string; target?: string; status?: string; trend?: boolean | Record<string, unknown> };
  /** Box plots from raw observations. Needs boxplot. */
  'spread-by-group': TemplateCommonOptions & { group: string; value: string };
  /** A waterfall from an opening to a closing value. Needs waterfall. */
  'variance-bridge': TemplateCommonOptions & { start: { label: string; value: number }; end: { label: string; value?: number }; changes: { category: string; value: string } };
  /** Tasks on a gantt in lanes, coloured by status, with today marked (today: true is kept, so a saved schedule marks the day it is drawn). Needs gantt. */
  'schedule': TemplateCommonOptions & {
    task: string; start: string; end: string; group?: string; status?: string;
    id?: string; dependsOn?: string; progress?: string; milestone?: string;
    today?: boolean | string | number;
  };
  /** Values summed per US state or county as a map, or per ZIP code as bubbles on a point map. Needs map or pointmap (the maps profile, or 3d). by and scale apply to states and counties. */
  'sales-map': TemplateCommonOptions & {
    region: string; value: string; level?: 'state' | 'county' | 'zip';
    by?: 'auto' | 'name' | 'usps' | 'postal' | 'fips' | 'iso' | 'iso2' | 'iso3' | 'id';
    scale?: 'sequential' | 'diverging' | { type: 'diverging'; midpoint?: number };
    territories?: boolean;
  };
}

/** One entry of charts.templates. */
export interface TemplateInfo {
  readonly name: string;
  /** The newest version; charts.template uses it unless asked for another. */
  readonly version: number;
  readonly versions: readonly number[];
  readonly description: string;
  /** The kinds its specs may use. */
  readonly kinds: readonly string[];
  /** A JSON Schema for its options, for a chart builder. */
  readonly options: JsonSchema;
  readonly builtIn: boolean;
  /** False when the acquired profile draws none of its kinds. */
  readonly available: boolean;
}

/** What build and shape receive besides the options. */
export interface TemplateContext {
  /** The provider's text for a message key, in the language of options.format.locale. */
  t(key: string, params?: Record<string, unknown>): string;
  /** The rows, read the same way for both data forms. */
  source: { length: number; fields: string[]; value(row: number, field: string): unknown };
}

/** An app's own recipe. Each version is registered once; a different spec for the same options needs a new version. */
export interface TemplateRecipe<Options = Record<string, unknown>> {
  version: number;
  description?: string;
  /** A JSON Schema for the options, checked before build runs. */
  options?: JsonSchema;
  /** The kinds its specs may use; listed in charts.templates. */
  kinds?: string[];
  /** Returns the spec without data. */
  build(options: Options, context: TemplateContext): Record<string, unknown>;
  /** Returns the rows the spec draws, when the recipe reshapes them. fromDefinition runs it again on fresh rows. */
  shape?(source: TemplateContext['source'], options: Options, context: TemplateContext): TemplateData;
}

/** A saved chart: plain JSON with the spec, the recipe that made it and the app's own reference to its data. */
export interface ChartDefinition<Spec = Record<string, unknown>> {
  format: 'inlay/chart-definition/1';
  /** Stable and unique where the app keeps its definitions. */
  id: string;
  title?: string;
  description?: string;
  /** A full spec without data, datasets or advanced. It always wins over the template. */
  spec: Spec;
  template?: { name: string; version: number; options?: Record<string, unknown> };
  /** The app's: where the rows come from. Stored and returned unchanged, never read by the provider. */
  source?: unknown;
}

/** The members sdk/inlay-charts.d.ts adds to Charts. */
export interface ChartsTemplates<Spec> {
  /** A full spec from a named recipe; draws nothing. Refuses with CHART_KIND_UNAVAILABLE when the profile cannot draw it. */
  template<Name extends keyof BuiltInTemplates>(name: Name, options: BuiltInTemplates[Name], choice?: { version?: number }): Spec;
  template(name: string, options: Record<string, unknown>, choice?: { version?: number }): Spec;
  readonly templates: readonly TemplateInfo[];
  /** An app recipe for the life of the lease. The name needs a dot ("fetch.late-orders"). */
  registerTemplate<Options>(name: string, recipe: TemplateRecipe<Options>): { name: string; version: number };
  /** A definition from a spec. Refuses functions, advanced and anything else JSON cannot hold, naming the property. */
  toDefinition(spec: Spec, options?: { id?: string; title?: string; description?: string; source?: unknown; template?: ChartDefinition['template'] }): ChartDefinition<Spec>;
  /** A spec from a definition and fresh rows. */
  fromDefinition(definition: ChartDefinition<Spec>, data?: TemplateData, options?: { datasets?: Record<string, TemplateData> }): Spec;
}
