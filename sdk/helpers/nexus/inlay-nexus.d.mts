import type * as Core from './index.mjs'
import type {create,createCanvas} from './index.mjs'
export const NEXUS_CONTRACT:'inlay/nexus/1'
export const NEXUS_APP_ID:'inlay-provider-nexus'
interface Options {alias?:string;optional?:boolean}
interface Entries {
  packages:Record<string,{appId:typeof NEXUS_APP_ID;selection:'active';optional:boolean}>
  providers:Record<string,{source:'shared';alias:string;root:'/';selection:'active';id:'nexus';profile:'standard';contract:typeof NEXUS_CONTRACT}>
}
export function nexusManifest(options?:Options):Entries
export function addNexusToManifest<T extends object>(manifest:T,options?:Options):T & Entries
export function acquireNexus(inlay:unknown,options?:{alias?:string;signal?:AbortSignal}):Promise<Readonly<{contract:typeof NEXUS_CONTRACT;descriptor:unknown;create:typeof create;createCanvas:typeof createCanvas;engine:typeof Core & {diagnostics?():Readonly<{closed:boolean;activeViews:number}>;readonly css:string;readonly worker:string;readonly version:string;readonly contract:typeof NEXUS_CONTRACT};release():void}>>
