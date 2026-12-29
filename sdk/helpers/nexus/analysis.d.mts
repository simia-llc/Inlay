import type { Graph, Node, Edge, Status } from './index.mjs'

export {bundleEdges, type BundleOptions} from './routing.mjs'
export {clusterGraph, type ClusterOptions} from './layouts.mjs'
export interface PathFilters extends AnalysisFilters {direction?: 'forward'|'backward'|'both'}
export type EdgeMetric = string | ((edge: Edge) => string | number | null | undefined)
export interface WeightedOptions extends PathFilters {
  /** Fact key (default Weight) or nonnegative numeric accessor. Missing values skip the link. */
  weight?: EdgeMetric
  missingWeight?: number
}
export interface TemporalOptions extends PathFilters {
  /** Fact key (default At) or ISO day, zoned timestamp or epoch millisecond accessor. */
  time?: EdgeMetric
  /** Inclusive bounds. Dates without a time mean midnight UTC. */
  after?: string | number
  before?: string | number
}
export function weightedPath(graph: Graph, start:string, end:string, options?: WeightedOptions): (AnalysisPath & {cost:number}) | null
/** Earliest arrival, or latest departure backward. Times follow traversal order, allowing ties. */
export function temporalPath(graph: Graph, start:string, end:string, options?: TemporalOptions): (AnalysisPath & {times:string[]}) | null
export interface GraphChange {
  collection: 'graph'|'nodes'|'edges'|'groups'|'layers'
  id: string
  change: 'added'|'changed'|'removed'
  fields: string[]
}
export function compareGraphs(before:Graph, after:Graph, options?:{ignorePositions?:boolean}): {
  summary: SnapshotComparison; changes: GraphChange[]; nodeIds: string[]
}


export interface AnalysisFilters {
  nodeFilter?: (node: Node) => boolean
  edgeFilter?: (edge: Edge) => boolean
  kinds?: string[]
  /** Explicit link statuses override includeInactive. */
  statuses?: Status[]
  /** By default reversed and unresolved links are excluded. */
  includeInactive?: boolean
}
export interface TraversalOptions extends AnalysisFilters {
  direction?: 'forward' | 'backward' | 'both'
  maxDepth?: number
}
export interface AnalysisPath { nodes: string[]; edges: string[] }
export interface TraversalResult extends AnalysisPath { depth: Map<string,number> }
export interface SnapshotChanges { added: string[]; removed: string[]; changed: string[] }
export interface SnapshotComparison {
  titleChanged: boolean
  nodes: SnapshotChanges
  edges: SnapshotChanges
  groups: SnapshotChanges
  layers: SnapshotChanges
}
/** A filtered view sharing its original records. */
export function filterGraph(graph: Graph, options?: AnalysisFilters): Graph
export function traverse(graph: Graph, start: string, options?: TraversalOptions): TraversalResult
/** Reachable cards excluding start. Depth includes the origin at zero. */
export function impact(graph: Graph, start: string, options?: TraversalOptions): TraversalResult
export function shortestPath(graph: Graph, start: string, end: string, options?: TraversalOptions): AnalysisPath | null
export function allSimplePaths(graph: Graph, start: string, end: string, options?: TraversalOptions): Generator<AnalysisPath>
export function commonAncestors(graph: Graph, a: string, b: string, options?: Omit<TraversalOptions,'direction'>): string[]
export function commonDescendants(graph: Graph, a: string, b: string, options?: Omit<TraversalOptions,'direction'>): string[]
export function connectedComponents(graph: Graph, options?: AnalysisFilters): string[][]
export function stronglyConnectedComponents(graph: Graph, options?: AnalysisFilters): string[][]
/** Cyclic strongly connected sets, including singletons with a self-loop. */
export function cycles(graph: Graph, options?: AnalysisFilters): string[][]
/** Counts by kind, status, group, layer or a fact name. Missing values use undefined. */
export function aggregate(graph: Graph, field?: string, options?: AnalysisFilters): Map<string | undefined,number>
export function compareSnapshots(before: Graph, after: Graph): SnapshotComparison
export interface AnalysisContext {
  dialog(title: string, html: string): HTMLElement
  get(): Graph
  selected(): string | undefined
  highlight(nodeIds: string[], edgeIds: string[]): void
  close(): void
}
export function openAnalysis(ctx: AnalysisContext): void
