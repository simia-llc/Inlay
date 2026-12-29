import type { Graph } from './index.mjs'

export interface ClusterOptions {
  by?: 'community' | 'kind' | 'fact'
  field?: string
  spacing?: number
}
/** Returns a copy. Existing groups, singletons and protected or pinned nodes stay put. */
export function clusterGraph(graph:Graph,options?:ClusterOptions):Graph


export type LayoutMode = 'hierarchical' | 'tree' | 'radial' | 'force' | 'layered' | 'swimlane' | 'timeline' | 'grid' | 'manual'
export const layoutModes: LayoutMode[]
export interface LayoutOptions {
  ids?: string[]
  direction?: 'right' | 'down' | 'left' | 'up'
  /** Minimum edge-to-edge clearance in canvas units. */
  spacing?: number
  /** Without ids, keep existing positions unless they conflict. */
  incremental?: boolean
  /** Spring simulation steps for force mode. */
  iterations?: number
}
/** Timeline orders date, time, timestamp, start or when facts; undated cards follow. */
export function arrange(graph: Graph, mode: LayoutMode, options?: LayoutOptions): Graph
