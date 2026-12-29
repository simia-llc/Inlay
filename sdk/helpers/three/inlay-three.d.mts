// Generated from sdk/inlay-three.d.ts by scripts/build-sdk.mjs; do not edit. Declarations for
// inlay-three.mjs under TypeScript's NodeNext resolution.
// Types for sdk/inlay-three.mjs and the inlay/three/1 api. three.js types are not bundled: THREE and the
// raw objects are typed loosely here; install @types/three 0.187 in an app that wants them precise.
export const THREE_CONTRACT: 'inlay/three/1';
export const THREE_APP_ID: 'inlay-provider-three';

export interface ThreeManifestOptions { alias?: string; optional?: boolean }
export interface ThreeManifest {
  packages: Record<string, { appId: 'inlay-provider-three'; selection: 'active'; optional: boolean }>;
  providers: Record<string, { source: 'shared'; alias: string; root: '/'; selection: 'active'; id: 'three'; profile: 'standard'; contract: 'inlay/three/1' }>;
}
export function threeManifest(options?: ThreeManifestOptions): ThreeManifest;
export function addThreeToManifest<M extends object>(manifest: M, options?: ThreeManifestOptions): M & ThreeManifest;
export function acquireThree(inlay: unknown, options?: { alias?: string; signal?: AbortSignal }): Promise<Three>;

export type Vec3 = [number, number, number];
/** A CSS colour, a series index (0 to 7), or a theme name. Theme names follow theme changes. */
export type Colour = string | number | 'accent' | 'text' | 'muted' | 'faded' | 'grid' | 'axis' | 'surface' | 'good' | 'warning' | 'serious' | 'critical'
  | 'series-1' | 'series-2' | 'series-3' | 'series-4' | 'series-5' | 'series-6' | 'series-7' | 'series-8';

export interface Theme {
  mode: 'light' | 'dark'; forcedColors: boolean;
  surface: string; text: string; muted: string; grid: string; axis: string; accent: string;
  series: readonly string[]; status: { good: string; warning: string; serious: string; critical: string };
  sequential: readonly string[]; font: string;
}

export interface Pick<D = any> {
  data: D; object: any; group?: InstanceGroup<D>; index?: number; point?: Vec3;
  /** On select events only. */
  how?: 'pointer' | 'keyboard';
}
export type TooltipContent = string | { title?: string; rows?: Array<[string, string | number, Colour?] | { label: string; value: string | number; color?: Colour }> } | null | undefined;

export interface ViewOptions<D = any> {
  title?: string;
  description?: string | ((view: View) => string);
  theme?: 'auto' | 'light' | 'dark' | { mode?: 'auto' | 'light' | 'dark'; tokens?: Record<string, string> };
  background?: 'transparent' | 'surface' | string;
  camera?: { position?: Vec3; target?: Vec3; fov?: number };
  fit?: boolean;
  controls?: { enabled?: boolean; rotate?: boolean; pan?: boolean; zoom?: boolean; damping?: boolean; autoRotate?: boolean; autoRotateSpeed?: number; zoomToCursor?: boolean;
    minDistance?: number; maxDistance?: number; minPolarAngle?: number; maxPolarAngle?: number; minAzimuthAngle?: number; maxAzimuthAngle?: number };
  ground?: boolean | { size?: number; divisions?: number; y?: number; center?: Vec3 };
  lights?: boolean;
  shadows?: boolean;
  antialias?: boolean;
  motion?: 'auto' | 'reduce' | 'full';
  tooltip?: false | ((pick: Pick<D>) => TooltipContent);
  highlight?: boolean;
  keyboard?: boolean;
  fallback?: { image?: string; text?: string; render?: (container: HTMLElement, view: View) => void };
  /** When the view gives its WebGL context back: 'auto' (over the budget), 'offscreen' (whenever off screen), false (never). */
  sleep?: 'auto' | 'offscreen' | false;
}
/** ViewOptions plus the opt-in lighting presets. A separate type, so code that reads ViewOptions['lights'] as a boolean keeps compiling. */
export interface SculptedViewOptions<D = any> extends Omit<ViewOptions<D>, 'lights'> {
  lights?: boolean | 'sculpted';
}

export interface Contexts {
  /** How many WebGL contexts the page's views may hold at once (a whole number from 1; default 12). */
  budget: number;
  readonly awake: number;
  readonly views: number;
}

export interface InstanceItem<D = any> { position?: Vec3; scale?: number | Vec3; rotation?: Vec3; color?: Colour; data?: D; visible?: boolean }
export interface InstanceGroup<D = any> {
  readonly isInstancedGroup: true;
  /** Owned by the view: read it, but change it only through this group (see "What the view owns" in the 3D views guide). */
  readonly mesh: any; readonly count: number; readonly items: readonly InstanceItem<D>[];
  visible: boolean;
  update(items: InstanceItem<D>[]): this;
  set(index: number, item: InstanceItem<D>): this;
  item(index: number): InstanceItem<D> | undefined;
  remove(): void;
}
export type Segment = [Vec3, Vec3] | { from: Vec3; to: Vec3; color?: Colour };
export interface LinkSet {
  /** Owned by the view: read it, but change it only through this link set (see "What the view owns" in the 3D views guide). */
  readonly object: any;
  readonly count: number; update(segments: Segment[]): this; remove(): void;
  /** Rebuilds the colours from the current theme. The view does this itself on a theme change. */
  recolour(): this;
  /** Same as recolour(). */
  recolor(): this;
  /** Sets the size in pixels the line widths are measured against. The view does this itself on resize. */
  resolution(width: number, height: number): this;
}
export interface Label {
  readonly element: HTMLElement;
  /** The app's switch; the label also hides by itself while its anchor is hidden or gone. */
  visible: boolean;
  /** 'muted', 'strong' or '' (plain). */
  tone: string;
  /** Overlapping labels: the higher priority shows. */
  priority: number;
  set(text: string): this;
  move(at: LabelAnchor): this;
  remove(): void;
}
export type LabelAnchor = Vec3 | object | { group: InstanceGroup; index: number };
export type Target = object | { group: InstanceGroup; index: number };

export interface ViewStats {
  webgl: boolean; asleep: boolean; renderMs: number; fps: number; calls: number; triangles: number; lines: number; points: number;
  geometries: number; textures: number; objects: number; groups: number; items: number; labels: number; pixelRatio: number; size: [number, number];
}

export interface View<D = any> {
  readonly available: boolean;
  /** True while the view has given its WebGL context back and shows its last picture; renderer is null then. */
  readonly asleep: boolean;
  readonly THREE: any; readonly scene: any; readonly root: any; readonly camera: any; readonly renderer: any; readonly controls: any;
  readonly element: HTMLElement; readonly theme: Theme; readonly motion: 'reduce' | 'full';
  title: string; readonly description: string;
  readonly selection: Pick<D> | null; readonly hovered: Pick<D> | null; readonly focused: Pick<D> | null; readonly groups: InstanceGroup<D>[];
  on(event: 'select' | 'hover', fn: (pick: Pick<D> | null) => void): () => void;
  on(event: 'theme', fn: (theme: Theme) => void): () => void;
  on(event: 'motion', fn: (motion: 'reduce' | 'full') => void): () => void;
  on(event: 'context', fn: (state: 'lost' | 'restored' | 'unavailable' | 'asleep' | 'awake') => void): () => void;
  instances<T = D>(spec: { shape?: 'box' | 'rounded-box' | 'sphere' | 'cylinder' | 'cone' | 'octahedron' | object; items?: InstanceItem<T>[];
    material?: Record<string, unknown>; pickable?: boolean; tooltip?: (pick: Pick<T>) => TooltipContent; name?: string; castShadow?: boolean; receiveShadow?: boolean }): InstanceGroup<T>;
  links(segments: Segment[], options?: { color?: Colour; width?: number; opacity?: number; dashed?: boolean; name?: string }): LinkSet;
  label(text: string, at: LabelAnchor, options?: { priority?: number; lift?: number; tone?: 'muted' | 'strong'; className?: string }): Label;
  add<O>(object: O, options?: { data?: D; tooltip?: (pick: Pick<D>) => TooltipContent; pickable?: boolean }): O;
  remove(object: object, options?: { dispose?: boolean }): void;
  changed(): void;
  /** direction: from the target towards the camera; without it the camera keeps its direction. */
  fit(target?: Target | [Vec3, Vec3] | null, options?: { padding?: number; animate?: boolean; direction?: Vec3 }): boolean;
  focus(target?: Target | [Vec3, Vec3] | null, options?: { padding?: number; animate?: boolean; direction?: Vec3 }): boolean;
  select(target: Target | null): void;
  pick(x: number, y: number): Pick<D> | null;
  colour(value: Colour): any;
  color(value: Colour): any;
  onFrame(fn: (delta: number, time: number) => void): () => void;
  invalidate(): void;
  describe(text?: string | ((view: View) => string)): string;
  snapshot(options?: { type?: string; quality?: number; background?: 'surface' | string }): string;
  stats(): ViewStats;
  refreshTheme(): void;
  resize(): void;
  dispose(): void;
}

export interface TreeLayoutNode<N> { id: unknown; node: N; parentId: unknown; depth: number; x: number; y: number; z: number; extent: number; childCount: number; collapsed: boolean; cycle: boolean }
export interface GraphLayoutNode<N> { id: unknown; node: N; x: number; y: number; z: number }
export interface Bounds { min: Vec3; max: Vec3 }

export interface Three {
  readonly contract: 'inlay/three/1'; readonly version: string;
  readonly engine: { name: 'three.js'; version: string; revision: string; licence: 'MIT' };
  readonly tokens: readonly string[]; readonly fallbackHeight: number;
  /** The provider descriptor Inlay leased, when acquired through acquireThree. */
  readonly descriptor?: unknown;
  readonly THREE: any;
  readonly addons: { OrbitControls: any; RoundedBoxGeometry: any; LineSegments2: any; LineSegmentsGeometry: any; LineMaterial: any; mergeGeometries: any; mergeVertices: any };
  readonly layout: {
    tree<N>(root: N, options?: { shape?: 'cone' | 'layered'; children?: (node: N) => N[] | undefined; id?: (node: N) => unknown; collapsed?: (node: N, id: unknown) => boolean;
      nodeSize?: number; gap?: number; levelGap?: number }): { nodes: TreeLayoutNode<N>[]; links: { from: unknown; to: unknown }[]; bounds: Bounds };
    graph<N, L>(nodes: N[], links?: L[], options?: { id?: (node: N) => unknown; source?: (link: L) => unknown; target?: (link: L) => unknown; layer?: (node: N) => number | undefined;
      iterations?: number; spacing?: number; layerGap?: number; seed?: number }): { nodes: GraphLayoutNode<N>[]; links: { from: unknown; to: unknown; link: L }[]; bounds: Bounds };
  };
  webgl(doc?: Document): { available: boolean; reason?: string; version?: number; maxTextureSize?: number; renderer?: string };
  create<D = any>(element: HTMLElement, options?: ViewOptions<D>): View<D>;
  palette(mode?: 'light' | 'dark'): { series: readonly string[]; status: Theme['status']; sequential: readonly string[]; surface: string; text: string; muted: string; grid: string; axis: string };
  dispose(object: object): void;
  refreshThemes(): void;
  readonly count: number;
  readonly contexts: Contexts;
  release(): void;
}
/** Three, with create() also accepting the opt-in lighting presets. A separate type, so code that wraps or
 *  implements Three['create'] keeps compiling: `(three as SculptedThree).create(el, { lights: 'sculpted' })`. */
export interface SculptedThree extends Three {
  create<D = any>(element: HTMLElement, options?: SculptedViewOptions<D>): View<D>;
}
/** The 1.0.3 opt-ins (a 'soft-box' instance shape, nameplates, the 'orbit' tree layout), typed apart so code
 *  that extracts types from View and Three keeps compiling: `const t = three as ExtendedThree;` then
 *  `t.create(...)` returns an ExtendedView. A provider older than 1.0.3 rejects them; check `three.version`. */
export interface ExtendedView<D = any> extends View<D> {
  instances<T = D>(spec: { shape?: 'box' | 'rounded-box' | 'soft-box' | 'sphere' | 'cylinder' | 'cone' | 'octahedron' | object; items?: InstanceItem<T>[];
    material?: Record<string, unknown>; pickable?: boolean; tooltip?: (pick: Pick<T>) => TooltipContent; name?: string; castShadow?: boolean; receiveShadow?: boolean }): InstanceGroup<T>;
  label(text: string, at: LabelAnchor, options?: { priority?: number; lift?: number; plate?: boolean; tone?: 'muted' | 'strong'; className?: string }): Label;
}
export interface ExtendedThree extends SculptedThree {
  create<D = any>(element: HTMLElement, options?: SculptedViewOptions<D>): ExtendedView<D>;
  readonly layout: Three['layout'] & {
    tree<N>(root: N, options?: { shape?: 'cone' | 'layered' | 'orbit'; children?: (node: N) => N[] | undefined; id?: (node: N) => unknown; collapsed?: (node: N, id: unknown) => boolean;
      nodeSize?: number; gap?: number; levelGap?: number }): { nodes: TreeLayoutNode<N>[]; links: { from: unknown; to: unknown }[]; bounds: Bounds };
  };
}
