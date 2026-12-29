export type Status = 'recorded' | 'derived' | 'inferred' | 'reversed' | 'unresolved'
export type Direction = 'forward' | 'backward' | 'full'
export interface Point { x: number; y: number }
export interface Evidence {
  id: string
  detail: string
  status: Status
  facts: Record<string,string>
}
export interface Node extends Evidence, Point {
  kind: string
  title: string
  subtitle: string
  group?: string
  action?:Direction|'focus'
  layer?:string; locked?:boolean; pinned?:boolean; width?:number; height?:number
  style?:{color?:string; fill?:string; border?:string; text?:string; radius?:number; fontSize?:number; icon?:string; shape?:string}
  ports?:{id:string;side:'left'|'right'|'top'|'bottom';label?:string}[]
}
export interface Edge extends Evidence { from: string; to: string; label: string
  route?:'orthogonal'|'straight'|'curved'|'stepped'; waypoints?:Point[]; fromPort?:string; toPort?:string
  style?:{color?:string;dash?:boolean|string|number[];arrow?:boolean|string}
}
export interface Group { parent?:string; id: string; title: string }
export interface Graph { schemaVersion?:1|2; layers?:{id:string;title:string;locked?:boolean;hidden?:boolean}[]; title: string; nodes: Node[]; edges: Edge[]; groups: Group[] }
export function validate(graph: unknown): Graph
export function layout(graph: Graph): Graph
export function trace(graph: Graph, nodeId: string, direction: Direction): {nodes: Set<string>; edges: Set<string>}
export function escapeText(text: unknown): string
export function icon(kind: string): string
export function color(kind: string): string

export * from './analysis.mjs'
export * from './layouts.mjs'
export {routeEdges} from './routing.mjs'
export {createCanvas, type Canvas, type CanvasOptions, type Scene, type Viewport, type ImageOptions} from './canvas.mjs'
import type {Canvas,CanvasOptions} from './canvas.mjs'
import type {LayoutMode,LayoutOptions} from './layouts.mjs'
type Renderer=(node:Node)=>string|undefined
type Cleanup=()=>void
export interface Diagram extends Pick<Canvas,'fit'|'focus'|'zoom'|'viewport'|'restoreViewport'|'exportSVG'|'exportPNG'|'destroy'> {
  setData(data:Pick<Graph,'nodes'|'edges'>&Partial<Graph>):void
  getData():Graph
  update(fn:(draft:Graph)=>void):void
  select(id:string):void
  trace(request:{from:string;direction:Direction}):ReturnType<typeof trace>
  layout(mode:LayoutMode, options?:LayoutOptions):void
  on(key:'nodeSelected',handler:(value:Node)=>void):Cleanup
  on(key:'edgeSelected',handler:(value:Edge)=>void):Cleanup
  on(key:'change',handler:(value:Graph)=>void):Cleanup
  on(key:string,handler:(value:unknown)=>void):Cleanup
  registerNodeType(kind:string,definition:Renderer|{render:Renderer;validate?(n:Node):void}):Cleanup
  registerAction(key:string,handler:(payload:unknown,api:Diagram)=>unknown):Cleanup
  invoke(key:string,payload?:unknown):unknown
}
export function create(options:{container:HTMLElement;theme?:'dark'|'light';layout?:LayoutMode;design?:boolean;options?:Partial<CanvasOptions>}):Diagram
