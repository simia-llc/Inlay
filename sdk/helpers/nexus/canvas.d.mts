import type {Graph,Node,Edge,Group,Point,Direction} from './index.mjs'

export interface CanvasNode extends Node {
  layer?:string
  locked?:boolean
  pinned?:boolean
  width?:number
  height?:number
  ports?:{id:string;side:'left'|'right'|'top'|'bottom';label?:string}[]
  style?:{color?:string;fill?:string;border?:string;radius?:number;fontSize?:number;text?:string;icon?:string;shape?:string}
}
export interface CanvasEdge extends Edge {
  fromPort?:string
  toPort?:string
  route?:'orthogonal'|'straight'|'curved'|'stepped'
  waypoints?:Point[]
  style?:{color?:string;dash?:string|boolean|number[];arrow?:boolean|string}
}
export type CanvasGraph = Graph & {
  schemaVersion?:1|2
  layers?:{id:string;title:string;hidden?:boolean;locked?:boolean}[]
  nodes:CanvasNode[]
  edges:CanvasEdge[]
  groups:(Group & {parent?:string})[]
}
export interface Scene {
  graph:CanvasGraph
  selected?:string
  design?:boolean
  source?:string
  direction?:Direction|''
  collapsed?:Set<string>
  multi?:Set<string>
  highlight?:{nodes:Set<string>;edges:Set<string>}
  grid?:boolean
  snap?:boolean
  guides?:boolean
}
export type CanvasMove=Point & {id:string;width?:number;height?:number}
export interface CanvasOptions {
  waypoints?(edgeId:string,points:Point[]):void
  cardAction?(actionId:string,nodeId:string):void
  /** Trusted application SVG and CSS only. */
  icon(kind:string):string
  color(kind:string):string
  action?(action:'pick'|'fold'|'in'|'out',id:string):void
  move?(id:string,position:Point):void
  zoom?(scale:number):void
  select?(ids:string[]):void
  moveMany?(items:CanvasMove[]):void
  context?(id:string,clientX:number,clientY:number):void
  rename?(id:string):void
  drop?(kind:string,x:number,y:number):void
  /** Trusted card contents only. Escape diagram strings with escapeText. */
  render?(node:CanvasNode):string|undefined
  connect?(from:string,to:string,fromPort?:string,toPort?:string):void
}
export type Viewport=Point & {z:number;auto:boolean}
export interface ImageOptions {scope?:'graph'|'viewport'}
export interface Canvas {
  exportSVG(options?:ImageOptions):string
  exportPNG(options?:ImageOptions & {scale?:number}):Promise<Blob>
  draw(scene:Scene,refit?:boolean):void
  fit():void
  focus(id:string):void
  zoom(factor:number,cx?:number,cy?:number):void
  viewport():Viewport
  restoreViewport(view:Point & {z:number;auto?:boolean}):void
  centerPoint():Point
  destroy():void
}
export function escapeText(value:unknown):string
/**
 * Include app.css followed by canvas.css; supply a sized, focusable surface.
 * The host owns history and must draw the accepted scene after edits. Shift-drag
 * selects; Ctrl/Cmd toggles and adds. Drag empty space to pan. Arrows nudge in
 * Design, F2 renames and Escape cancels. Drop and move use world top-left points.
 * With connect, two port clicks (or a port then card) replace legacy in/out actions.
 */
export function createCanvas(host:HTMLElement,options:CanvasOptions):Canvas
