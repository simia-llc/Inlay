// Spec types for the hierarchy and network kinds: treemap, sunburst,
// tree, graph, chord. Each kind adds one entry, keyed by its kind name, with `kind` required.
// The charts guide in the Inlay docs has examples.
import type { CommonSpec, ChartData } from '../inlay-charts.js';

/** A data field: its name, or `{ field, name }` with a display name for the table and announcements. */
export type FieldRef = string | { field: string; name?: string };

/** Treemap and sunburst take one of two data shapes. */
export type HierarchyData =
  /** One row per leaf; the path fields name its levels, outermost first. Rows with the same path are summed. */
  | { path: string[]; id?: never; parent?: never; label?: never }
  /** One row per node; a row whose parent is empty is a top-level node. */
  | { path?: never; id: string; parent: string; label?: FieldRef };

export type TreemapSpec = CommonSpec & HierarchyData & {
  kind: 'treemap';
  /** The leaf values. Values sum upward; a parent row's own value must equal its children's sum. Negative values are refused. */
  value: FieldRef;
};
export type SunburstSpec = CommonSpec & HierarchyData & {
  kind: 'sunburst';
  value: FieldRef;
};
export interface TreeSpec extends CommonSpec {
  kind: 'tree';
  /** The node id field. */
  id: string;
  /** The parent id field; empty for a top-level node. Several top-level nodes hang under an unnamed root. Cycles are refused. */
  parent: string;
  /** The name shown for each node; the id when absent. */
  label?: FieldRef;
  /** A value shown beside each node (not summed). */
  value?: FieldRef;
  orient?: 'horizontal' | 'vertical' | 'radial';
  /** How many levels are shown at first; deeper ones start closed. Default: all open. */
  collapsed?: number;
}

/** Where a graph's nodes come from: a data set named in `datasets`. */
export interface GraphNodes {
  /** The data set in `datasets`; "nodes" when absent. */
  from?: string;
  /** The field matching the links' source and target values. */
  id: FieldRef;
  label?: FieldRef;
  /** Colour and marker shape: the first three groups in order of appearance; the rest share "Other". */
  group?: FieldRef;
  /** Node area; the node's total link value when absent. */
  size?: FieldRef;
  /** Position for layout "none" (screen direction: y grows downward). */
  x?: FieldRef;
  y?: FieldRef;
}
export interface GraphSpec extends CommonSpec {
  kind: 'graph';
  /** The link rows are `data`: one row per link. */
  source: FieldRef;
  target: FieldRef;
  /** Link value (line width, node size). Without it every link counts 1. */
  value?: FieldRef;
  nodes?: GraphNodes;
  datasets?: Record<string, ChartData>;
  /** force (default; deterministic), circular, or none (nodes.x and nodes.y). */
  layout?: 'force' | 'circular' | 'none';
  /** Pan and zoom with the mouse. */
  zoom?: boolean;
  /** Draw with WebGL. Needs the 3D profile; refused with CHART_KIND_UNAVAILABLE on the standard one. */
  gpu?: boolean;
}
export interface ChordSpec extends CommonSpec {
  kind: 'chord';
  source: FieldRef;
  target: FieldRef;
  /** Ribbon value. A to B and B to A are drawn as one ribbon; the table keeps both rows. Without it every link counts 1. */
  value?: FieldRef;
}

/** What `select` adds on these kinds. */
export interface HierarchySelection { path: string[]; depth: number }
export interface NetworkNodeSelection { node: { id: string; name: string; group: string | null; in: number; out: number; links: number } }
export interface NetworkLinkSelection { link: { source: string; target: string; value: number | null; rows: number } }

export interface NetworkSpecs {
  treemap: TreemapSpec;
  sunburst: SunburstSpec;
  tree: TreeSpec;
  graph: GraphSpec;
  chord: ChordSpec;
}
