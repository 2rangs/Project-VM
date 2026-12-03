// Vite asset-import suffixes used by the renderer (the project's tsconfig does not load vite/client).
declare module '*?raw' { const text: string; export default text; }
declare module '*?datauri' { const dataUrl: string; export default dataUrl; }

// three's bundled helper libraries used by ingame-map3d.ts (no published typings).
declare module 'three/examples/jsm/libs/zstddec.module.js' {
  export class ZSTDDecoder { init(): Promise<void>; decode(data: Uint8Array, uncompressedSize?: number): Uint8Array }
}
declare module 'three/examples/jsm/libs/ktx-parse.module.js' {
  export interface KTX2Level { levelData: Uint8Array; uncompressedByteLength: number }
  export interface KTX2Container { vkFormat: number; pixelWidth: number; pixelHeight: number; supercompressionScheme: number; levels: KTX2Level[] }
  export function read(data: Uint8Array): KTX2Container;
}
