export interface RoutePoint { x: number; y: number }

import type {Graph} from './index.mjs'
export interface BundleOptions { by?: 'source'|'target'|'groups' }
/** Routes eligible links via shared editable waypoints without merging identities. */
export function bundleEdges(graph:Graph,options?:BundleOptions):Graph

export interface RouteNode extends RoutePoint {
  id: string
  width?: number
  height?: number
  fold?: boolean
  ports?: readonly { id: string; side: 'left' | 'right' | 'top' | 'bottom'; label?: string }[]
}
export interface RouteEdge {
  id: string
  from: string
  to: string
  fromPort?: string
  toPort?: string
  route?: 'orthogonal' | 'straight' | 'curved' | 'stepped'
  waypoints?: readonly RoutePoint[]
  label?: string
  status?: string
}
export interface EdgePath {
  d: string
  lx: number
  ly: number
  /** SVG degrees, measured along the incoming tangent. */
  angle: number
  tx: number
  ty: number
}
export function routeEdges(visibleNodes: Iterable<RouteNode> | ReadonlyMap<string, RouteNode>, edges: Iterable<RouteEdge>): Map<string, EdgePath>
