// Preload: the ONLY bridge between the sandboxed renderer and main. Exposes a
// minimal, explicit whitelist on window.pv via contextBridge — no ipcRenderer,
// no node, no remote module reach into the renderer.
import { contextBridge, ipcRenderer } from 'electron';
import {
  IPC, type PvBridge, type SessionCommand, type SessionReply, type SessionStartRequest,
  type SessionState, type SimProgress, type SimResult, type SimRunRequest, type TeamOrder, type TeamSlot,
} from '../shared/ipc.ts';
import type { SeriesCommand, SeriesReply, SeriesStartRequest, SeriesView } from '../shared/series.ts';
import type { PrematchRequest } from '../shared/manager.ts';
import type { CompOptionsRequest } from '../shared/ipc.ts';
import type { CareerSimOutcome, CareerSimProgress, CareerSimRequest, SaveSlot } from '../shared/career.ts';

const cmd = (c: SessionCommand): Promise<SessionReply> => ipcRenderer.invoke(IPC.sessionCmd, c);

const bridge: PvBridge = {
  async runSimulation(req: SimRunRequest, onProgress: (p: SimProgress) => void): Promise<SimResult> {
    const handler = (_e: unknown, p: SimProgress) => onProgress(p);
    ipcRenderer.on(IPC.simProgress, handler);
    try {
      return await ipcRenderer.invoke(IPC.simRun, req);
    } finally {
      ipcRenderer.removeListener(IPC.simProgress, handler);
    }
  },
  loadTrace: (id: string) => ipcRenderer.invoke(IPC.traceLoad, id),
  listTraces: () => ipcRenderer.invoke(IPC.traceList),
  sessionStart: (req: SessionStartRequest): Promise<SessionState> => ipcRenderer.invoke(IPC.sessionStart, req),
  sessionState: async () => (await cmd({ cmd: 'state' })).state!,
  sessionCallTimeout: async (team: TeamSlot) => (await cmd({ cmd: 'callTimeout', team })).state!,
  sessionSetOrders: async (team: TeamSlot, order: TeamOrder) => (await cmd({ cmd: 'setOrders', team, order })).state!,
  sessionPlayNextRound: async () => { const r = await cmd({ cmd: 'playNextRound' }); return { round: r.round!, state: r.state! }; },
  sessionResult: async () => (await cmd({ cmd: 'result' })).result!,
  sessionStop: () => ipcRenderer.invoke(IPC.sessionStop),
  // [series]
  seriesStart: (req: SeriesStartRequest): Promise<SeriesView> => ipcRenderer.invoke(IPC.seriesStart, req),
  seriesCmd: (c: SeriesCommand): Promise<SeriesReply> => ipcRenderer.invoke(IPC.seriesCmd, c),
  seriesStop: () => ipcRenderer.invoke(IPC.seriesStop),
  // [manager]
  sessionSetShouts: async (team, shouts) => (await cmd({ cmd: 'setShouts', team, shouts })).state!,
  sessionSetStrategy: async (team, strategy) => (await cmd({ cmd: 'setStrategy', team, strategy })).state!,
  sessionTeamTalk: async (team, talk) => { const r = await cmd({ cmd: 'teamTalk', team, talk }); return { state: r.state!, reactions: r.talk ?? [] }; },
  prematchReport: (req: PrematchRequest) => ipcRenderer.invoke(IPC.prematchReport, req),
  compOptions: (req: CompOptionsRequest) => ipcRenderer.invoke(IPC.compOptions, req),
  loadMapMesh: (mapId: string) => ipcRenderer.invoke(IPC.mapMesh, mapId),
  loadMapInGame: (mapId: string) => ipcRenderer.invoke(IPC.mapInGame, mapId),
  loadMapData: (mapId: string) => ipcRenderer.invoke(IPC.mapData, mapId),
  // [career]
  async careerSimulate(reqs: CareerSimRequest[], onProgress: (p: CareerSimProgress) => void): Promise<CareerSimOutcome[]> {
    const handler = (_e: unknown, p: CareerSimProgress) => onProgress(p);
    ipcRenderer.on(IPC.careerSimProgress, handler);
    try { return await ipcRenderer.invoke(IPC.careerSim, reqs); } finally { ipcRenderer.removeListener(IPC.careerSimProgress, handler); }
  },
  saveList: () => ipcRenderer.invoke(IPC.saveList),
  saveRead: (slot: SaveSlot) => ipcRenderer.invoke(IPC.saveRead, slot),
  saveWrite: (slot: SaveSlot, text: string) => ipcRenderer.invoke(IPC.saveWrite, slot, text),
  saveDelete: (slot: SaveSlot) => ipcRenderer.invoke(IPC.saveDelete, slot),
  quit: () => ipcRenderer.invoke(IPC.appQuit),
  listBanners: () => ipcRenderer.invoke(IPC.bannerList),
  loadBannerFile: (pack: string, file: string) => ipcRenderer.invoke(IPC.bannerFile, pack, file),
  mediaManifest: (kind: string) => ipcRenderer.invoke(IPC.mediaManifest, kind),
  mediaFile: (kind: string, file: string) => ipcRenderer.invoke(IPC.mediaFile, kind, file),
  packManifest: () => ipcRenderer.invoke(IPC.packManifest),
  packFile: (file: string) => ipcRenderer.invoke(IPC.packFile, file),
  packWriteFile: (file: string, bytes: Uint8Array) => ipcRenderer.invoke(IPC.packWriteFile, file, bytes),
  packWriteManifest: (json: unknown) => ipcRenderer.invoke(IPC.packWriteManifest, json),
  packOptimize: (file: string, maxTex?: number) => ipcRenderer.invoke(IPC.packOptimize, file, maxTex),
  platform: process.platform,
  isElectron: true,
};

contextBridge.exposeInMainWorld('pv', bridge);
