// IPC contract shared by the Electron main and renderer. Keeping the channel
// names and payload shapes in one typed module is what the "IPC contract" unit
// test pins, so main and renderer can never drift.
import type { Replay } from '@pv/replay-engine';
// [manager] in-match management + match prep (src/shared/manager.ts)
import type { ManagerResultView, ManagerStateView, MatchPlan, OpponentReportView, PrematchRequest, Shouts, TalkReaction, TeamTalk, AttackStrategy, DefenseStrategy } from './manager.ts';
import type { SeriesCommand, SeriesReply, SeriesStartRequest, SeriesView } from './series.ts';
import type { CareerSimOutcome, CareerSimProgress, CareerSimRequest, SaveSlot, SaveSlotInfo } from './career.ts';

export const IPC = {
  /** renderer → main (invoke): start a simulation, resolves with the result replay. */
  simRun: 'pv:sim:run',
  /** main → renderer (event): streamed progress for an in-flight run. */
  simProgress: 'pv:sim:progress',
  /** renderer → main (invoke): read a bundled decision-trace fixture by id. */
  traceLoad: 'pv:trace:load',
  /** renderer → main (invoke): list available trace fixture ids. */
  traceList: 'pv:trace:list',
  /** renderer → main (invoke): start an interactive (tactical-timeout) match session. */
  sessionStart: 'pv:session:start',
  /** renderer → main (invoke): send one command to the live session (state/timeout/orders/round/result). */
  sessionCmd: 'pv:session:cmd',
  /** renderer → main (invoke): stop + dispose the live session. */
  sessionStop: 'pv:session:stop',
  // [series] best-of-N series + map veto (scripts/series-session.mts; see ./series.ts)
  /** renderer → main (invoke): start a series (prepares mastery / scouting); resolves with the view. */
  seriesStart: 'pv:series:start',
  /** renderer → main (invoke): one veto command (view / chooseVeto / aiStep). */
  seriesCmd: 'pv:series:cmd',
  /** renderer → main (invoke): stop + dispose the series. */
  seriesStop: 'pv:series:stop',
  /** renderer → main (invoke): read the optional local map mesh (assets/maps/<map>.glb); null when absent. */
  mapMesh: 'pv:asset:map-mesh',
  mapInGame: 'pv:asset:map-ingame',
  /** renderer → main (invoke): read a map's committed geometry (zone graph + navigation roadmap); null when absent. */
  mapData: 'pv:asset:map-data',
  // [career] background simulation of a day's AI fixtures + save slots (src/main/career-host.ts)
  /** renderer → main (invoke): play a batch of AI series through the engine; resolves with outcomes. */
  careerSim: 'pv:career:sim',
  /** main → renderer (event): progress of the batch in flight. */
  careerSimProgress: 'pv:career:sim-progress',
  saveList: 'pv:save:list',
  saveRead: 'pv:save:read',
  saveWrite: 'pv:save:write',
  saveDelete: 'pv:save:delete',
  /** renderer → main (invoke): quit the app (start menu). */
  appQuit: 'pv:app:quit',
  /** renderer → main (invoke): list the user's own loading-banner packs (assets/banners/<name>/<n>.<ext>). */
  bannerList: 'pv:asset:banner-list',
  /** renderer → main (invoke): read one file of a banner pack; null when absent. */
  bannerFile: 'pv:asset:banner-file',
  // [manager]
  /** renderer → main (invoke): build the pre-match opponent report (scripts/prematch.mts). */
  prematchReport: 'pv:prematch:report',
  /** renderer → main (invoke): a team's per-map comp candidates (match-runner teamCompOptions) and validateComp. */
  compOptions: 'pv:comp:options',
  /** renderer → main (invoke): manifest.json of the user's own fetched media (playercards); null when absent. */
  mediaManifest: 'pv:asset:media-manifest',
  /** renderer → main (invoke): one file of that media (path relative to its folder); null when absent. */
  mediaFile: 'pv:asset:media-file',
  /** renderer → main (invoke): the user's local model pack manifest (pack.json); null when absent. Never downloaded or shipped. */
  packManifest: 'pv:asset:pack-manifest',
  /** renderer → main (invoke): one file of the local model pack (relative path); null when absent. */
  packFile: 'pv:asset:pack-file',
  /** renderer → main (invoke): copy an imported model file into the writable pack folder (import wizard). */
  packWriteFile: 'pv:asset:pack-write-file',
  /** renderer → main (invoke): write/replace the local pack.json (import wizard save). */
  packWriteManifest: 'pv:asset:pack-write-manifest',
  /** renderer → main (invoke): make a "medium"-optimised copy of a pack file via the offline gltf pipeline. */
  packOptimize: 'pv:asset:pack-optimize',
} as const;

/** Result of a pack write / optimise (import wizard). Korean error text; `dir` is where it was written. */
/** The files of a local in-game map (see renderer/screens/matchday/ingame-map3d.ts). */
export interface InGameMapBytes { glb: Uint8Array; lightmaps: string; irr: Uint8Array; sh: Uint8Array; collision: string | null }

export interface PackWriteResult { ok: boolean; error?: string; dir?: string; outFile?: string; message?: string }

// ── Interactive match session (tactical timeouts; @pv/match-runner MatchSession) ──
export type TeamSlot = 'A' | 'B';
/** Coach order set during a timeout. Mirrors match-runner TeamOrder (strategy strings per side). */
export interface TeamOrder {
  strategy?: 'aExecute' | 'bExecute' | 'midControl' | 'default' | 'split'
    | 'defaultHold' | 'stackA' | 'stackB' | 'aggroPush';
  economy?: 'save' | 'force' | 'full';
  tempo?: 'slow' | 'normal' | 'fast';
  roles?: { entry?: string; lurker?: string };
  durationRounds?: number;
}
export interface SessionStartRequest {
  mapId: string; seed: number;
  teamA: { id: string; name: string }; teamB: { id: string; name: string };
  /** Teams driven by the AI (the human team is excluded). Default ['B']. */
  aiTeams?: TeamSlot[];
  /** Pre-match options (opponent memory, minimum throw rates). Omitted = engine defaults. */
  options?: MatchOptions;
  /** [series] Play the NEXT MAP of the live series round by round (teams / map / seed come from the series). */
  seriesGame?: boolean;
  /** [manager] Our pre-match plan, and the film our report was read from (seeds the opponent model). */
  plan?: MatchPlan;
  scouting?: { logs: unknown[]; uptake?: number };
}

// ── Pre-match options a team / organiser chooses (match-runner MatchConfig subset).
//    The physics tunables in MatchConfig.tuning are deliberately NOT exposed here. ──
export interface MatchOptions {
  /** Cross-round opponent memory. Default true; false = every round is played like the first. */
  opponentMemory?: boolean;
  /** Minimum throw rates (/s of holding a post-plant posture), keyed by game-data team / player id. */
  minThrowRates?: { teams?: Record<string, number>; players?: Record<string, number> };
  /** [manager] FLAGS, default off (not validated against the real-roster gate): state of mind feeds the sim,
   *  the AI manager uses shouts / talks / attribute-driven timeouts, timeouts limited per half. */
  moodEffects?: boolean;
  aiManager?: boolean;
  timeoutsPerHalf?: number;
  /** Simulate agent abilities (engine flag, default off; off = byte-identical default match). When on,
   *  the round replay carries abilityUse events so the match screen can draw per-agent utility. */
  enableAbilities?: boolean;
  /** Each team picks its per-map agent comp from its players' pools and the map meta (engine flag
   *  compSelection, ON by default since the PV9 re-gate; explicit false = the fixed comp). */
  compSelection?: boolean;
  /** The manager's comp per team (five agent slugs, lineup order); wins over compSelection. */
  comps?: { A?: string[]; B?: string[] };
  /** Drawn weapon (engine flag, default ON; false turns it off): a runner holds the
   *  knife while no enemy can reach it in time and runs faster for it; a gun up is slower by its class;
   *  contact mid-draw owes the rest of the equip time. */
  drawnWeapon?: boolean;
  /** Ability mechanics (engine flag, default off; needs enableAbilities): lineups, info-device reveals. */
  abilityMechanics?: boolean;
  /** IGL utility call (engine flag, default ON; false turns it off): the opening call weighs every alternative; the round
   *  review then shows the call and its alternatives (RoundDecisions.plans[slot].choice). */
  iglUtility?: boolean;
}

// ── Round decisions: WHY a round went the way it did. Mirrors match-runner
//    RoundRecord.decisions (PlanSummary / OpponentRead from @pv/team-engine). ──
export type SiteKey = 'A' | 'B';
/** One mid-round call change. `atMs` is the round clock REMAINING; `reason` is engine English. */
export interface PlanRevision { atMs: number; from: string; to: string; reason: string }
export interface PlanSummary {
  opening: string; strategy: string;
  /** Zone id the attack is trying to plant on ("a-site"), or null. */
  objective: string | null;
  /** Zone id shown first on a fake, or null. */
  feint: string | null;
  revisions: PlanRevision[];
  /** [igl-utility] The IGL's opening call with every alternative (team-engine StrategyChoice). Present only
   *  when the engine runs with MatchConfig.iglUtility; the review screens must work without it. */
  choice?: IglChoice | null;
}
/** One alternative the IGL weighed (team-engine StrategyCandidate). */
export interface IglCandidate {
  strategy: string; utility: number; probability: number; expectedWin: number;
  terms: { prior: number; win: number; predictability: number; risk: number; mastery: number; hint: number };
}
/** The IGL's opening call with its reasons (team-engine StrategyChoice). */
export interface IglChoice {
  chosen: string; situation: string; igl: string | null;
  /** ρ: how much the call moved with evidence (0 = habit, 1 = pure read). */
  read: number; temperature: number;
  candidates: IglCandidate[];
  reason: string;
  belief: { sites: Partial<Record<string, number>>; style: Record<string, number> };
}
export interface TendencyEstimate { probability: Record<SiteKey, number>; confidence: number; samples: number }
export interface OpponentRead { attackSite: TendencyEstimate; defenseSite: TendencyEstimate }
export interface RoundObserved {
  plantSite: SiteKey | null;
  firstContactSite: SiteKey | null;
  /** Defenders the attackers killed on each site. */
  defendersMet: Partial<Record<SiteKey, number>>;
}
export interface RoundDecisions {
  plans: Record<TeamSlot, PlanSummary | null>;
  opponentReadBefore: Record<TeamSlot, OpponentRead | null>;
  observed: RoundObserved;
}
export interface TeamEconomyState { credits: number; ultPoints: number; consecutiveLosses?: number }
export interface SessionState {
  roundNumber: number;
  score: Record<TeamSlot, number>;
  attacker: TeamSlot;
  economy: Record<TeamSlot, TeamEconomyState>;
  timeoutsRemaining: Record<TeamSlot, number>;
  timeoutActive: Record<TeamSlot, boolean>;
  finished: boolean;
  /** [manager] The manager layer (state of mind, shouts, alerts, half-time); absent on plain sessions. */
  manager?: ManagerStateView;
  /** The five agents each team fields on this map (lineup order = engine slot order), known before
   *  round 1. Absent on engines that predate per-map comps (→ the fixed comp). */
  comps?: MatchCompsView;
}
/** Both teams' agents (game-data slugs, lineup order). */
export interface MatchCompsView { A: string[]; B: string[] }

/** [comps] Ask the engine for a team's comp options on a map (match-runner teamCompOptions). */
export interface CompOptionsRequest {
  teamId: string;
  map: string;
  /** [career] Today's five (attributes as the engine takes them); omitted → the dataset roster. */
  roster?: Array<{ playerId: string; attributes: unknown; hasRatings: boolean }>;
  seed: number;
  /** Derive the match seed from `seed` with this key first (a series map: "game:<n>:<map lower-case>",
   *  as match-runner series.ts does) — then `pick` is exactly what the engine would field there. */
  seedKey?: string;
  /** Salt of the draw (the team's engine slot, "A" / "B"). */
  salt: string;
  /** A proposed five to check with validateComp (normalised slugs back, or the error). */
  validate?: string[];
}
export interface CompCandidateView {
  agents: string[]; kind: 'proven' | 'built';
  utility: number; probability: number; fit: number; meta: number; proven: number; winRate: number;
}
export interface CompOptionsView {
  /** The five the engine would field with this seed and salt (null: nothing fieldable). */
  pick: string[] | null;
  candidates: CompCandidateView[];
  temperature: number | null;
  /** Every agent the engine can field (slug, name, role), for a free pick. */
  fieldable: Array<{ slug: string; name: string; role: string }>;
  /** validateComp of `validate`: the normalised five, or the error message. */
  validated?: { ok: true; agents: string[] } | { ok: false; error: string };
}
export interface TimeoutLogEntry { round: number; team: TeamSlot; by: 'human' | 'ai'; order: TeamOrder | null }
export interface SessionResultSummary {
  winner: TeamSlot; score: Record<TeamSlot, number>; wentToOvertime: boolean;
  timeoutLog: TimeoutLogEntry[];
  /** [manager] Decisions with what followed them, final minds, tilt per round. */
  manager?: ManagerResultView;
}
/** A command to the live session and its reply (reply shape depends on cmd). */
export interface SessionCommand {
  cmd: 'state' | 'callTimeout' | 'setOrders' | 'playNextRound' | 'result' | 'setShouts' | 'setStrategy' | 'teamTalk';
  team?: TeamSlot; order?: TeamOrder;
  // [manager]
  shouts?: Partial<Shouts>;
  strategy?: { attack?: AttackStrategy; defense?: DefenseStrategy; rounds?: number } | null;
  talk?: TeamTalk;
}
export interface SessionReply {
  ok: boolean;
  error?: string;
  state?: SessionState;
  /** Present for playNextRound: the raw round (RawRound shape for mergeMatch). */
  round?: Record<string, unknown>;
  result?: SessionResultSummary;
  /** [manager] teamTalk: each player's mood change. */
  talk?: TalkReaction[];
}

/** A folder of the user's own banner media: one file per build-up stage (1 = first step … 5, optional 6). */
export interface LocalBannerPack {
  id: string; files: Record<number, string>;
  /** Layered kill banner (frame / ring / emblem / pip images): composited by the app, one pip per step. */
  layers?: { frame: string; ring: string; emblem: string; pip: string };
  /** Optional sound per step (kill1 … kill5), played only when the player turns banner sounds on. */
  sounds?: Record<number, string>;
}

/** One traversal link the 2D tactical map draws (teleporter / zipline / rope / jump): endpoints in
 * the roadmap's world units (game uu), as parsed from datasets/spatial/<id>/<id>.objects.json. */
export interface MapTraversal {
  id: string;
  name: string;
  kind: 'teleporter' | 'zipline' | 'rope' | 'jump' | string;
  bidirectional: boolean;
  from: { x: number; y: number; z?: number };
  to: { x: number; y: number; z?: number };
}

/** A map's committed geometry, as the 2D/3D view consumes it: zone graph + navigation roadmap,
 * plus the gameplay traversal links shown on the 2D map.
 * navgraph/roadmap are the raw parsed JSON of datasets/spatial/<id>/<id>.{navgraph,nav}.json; the
 * renderer casts them to its NavData / RoadmapData shapes. `traversals` is the subset of
 * <id>.objects.json the map view draws (absent on maps with none, e.g. Ascent). */
export interface MapGeometryData { navgraph: unknown; roadmap: unknown; traversals?: MapTraversal[] }

export interface SimRunRequest {
  mapId: string;
  seed: number;
  rounds: number;
  /** Full-match team refs (match-runner). Optional; stub/round-sim ignore them. */
  teamA?: { id: string; name: string };
  teamB?: { id: string; name: string };
  /** Pre-match options (match-runner only; the stub / round-sim fallback ignore them). */
  options?: MatchOptions;
  /** [series] Play the NEXT MAP of the live series in one go (teams / map / seed come from the series). */
  seriesGame?: boolean;
}

/**
 * One thing the engine's navigation layer did for one player (mirrors @pv/round-simulator
 * NavTraceEvent). `elapsedMs` is ROUND-relative. Positions are game units.
 */
export interface NavTraceEvent {
  tick: number;
  elapsedMs: number;
  kind: 'planned' | 'replanned' | 'blocked' | 'unreachable';
  playerId: string;
  goalZone: string;
  reason?: string;
  pathLength?: number;
  estimatedTravelMs?: number;
  preference?: string;
  /** The order behind the move (the policy's sourceActionId): what the route is for. */
  intent?: string;
  from?: { x: number; y: number; z: number };
  waypoints?: Array<{ x: number; y: number; z: number }>;
  zones?: string[];
  /** Zones the planner was told to avoid, from the team's belief. */
  avoided?: Array<{ zoneId: string; cost: number }>;
  hazards?: Array<{ x: number; y: number; z: number; radius: number }>;
}

/** Per-round summary from @pv/match-runner (real economy / ultimate / score). */
/** One player's economy after a round (match-runner PlayerEconomy). Index = roster slot - 1. */
export interface PlayerEconomyInfo { credits: number; weapon: string | null; armor: number; ultPoints: number }
/** One player's buy this round (match-runner PlayerBuy). Index = roster slot - 1. */
export interface PlayerBuyInfo {
  index: number; creditsBefore: number; creditsAfter: number; spent: number; weapon: string;
  weaponSource: 'kept' | 'bought' | 'dropped' | 'default'; droppedBy?: number;
  armor: number; armorBought: 'light' | 'heavy' | 'none'; utility: number; loadoutValue: number; ultHeld?: boolean;
}
/** The engine's duel record (round-simulator EngagementRecord), the fields the duel cards read. */
export interface EngagementInfo {
  elapsedMs: number; attackerId: string; defenderId: string; attackerZone: string; defenderZone: string;
  distanceMeters: number; firstSight: 'attacker' | 'defender' | 'mutual'; attackerPreAim: boolean; defenderPreAim: boolean;
  attackerMoving: boolean; defenderMoving: boolean; angleDelayMs?: { attacker: number; defender: number };
  crossfire?: { attacker: boolean; defender: boolean }; info?: { attacker: boolean; defender: boolean };
  attackerFlashedMs: number; defenderFlashedMs: number; winnerSide: 'attack' | 'defense' | null;
  /** Crosshair error (deg) each side had off the other at first contact (crosshair placement). */
  aimOffsetDeg?: { attacker: number; defender: number };
  /** When each side could first fire, ms after contact (reaction + stopping). */
  readyMs?: { attacker: number; defender: number };
  /** What each side was looking at on first contact. */
  gaze?: { attacker: string; defender: string };
  peek?: { side: 'attack' | 'defense'; kind: string; rePeek: boolean };
  smokeExit?: { attacker: boolean; defender: boolean; watched: boolean };
  disengaged?: boolean;
  spikePhase?: string;
}
/** One player's gunfire in a round (round-simulator RoundCombatTally entry), keyed by sim id. */
export interface CombatTallyInfo { damageDealt: number; headshotHits: number; bodyHits: number; legHits: number; shotsFired: number; shotsHit: number }

export interface TeamEconomyInfo { credits: number; ultPoints: number; players?: PlayerEconomyInfo[] }
export interface TeamBuyInfo {
  tier: string; weapon: string;
  /** Present on engines with the per-player economy. */
  plan?: string; cost?: number; loadoutValue?: number; vctTier?: string; drops?: number; call?: string;
  evaluation?: Array<{ plan: string; ultHold: boolean; value: number; winNow: number }>;
  players?: PlayerBuyInfo[];
}

export interface MatchRoundSummary {
  roundNumber: number;
  phase: 'pistol' | 'regulation' | 'overtime';
  attacker: 'A' | 'B';
  winner: 'A' | 'B';
  winnerSide: string;
  reason: string;
  planted: boolean;
  score: { A: number; B: number };
  kills: { A: number; B: number };
  economy: { A: TeamEconomyInfo; B: TeamEconomyInfo };
  buys: { A: TeamBuyInfo; B: TeamBuyInfo };
  /** Plans, pre-round opponent reads and observations. Absent on engines that predate it. */
  decisions?: RoundDecisions | null;
  /** Navigation trace of the round (developer view). Absent when the engine recorded none. */
  nav?: NavTraceEvent[] | null;
  /**
   * What the sim's sight model decided, per tick (round-relative ms): the zone the sim has each
   * player in, and the enemies each player sees. Absent on engines that do not record it — the live
   * view then falls back to its zone-sightline approximation (labelled as approximate).
   */
  sight?: SightFrame[] | null;
  /** The engine's duel records of the round (round-relative ms), for the duel cards. Absent when not recorded. */
  engagement?: EngagementInfo[] | null;
  /** [insight] Per-player gunfire tally (sim id → damage / hits), when the engine collected it (boxScore). */
  combat?: Record<string, CombatTallyInfo> | null;
}

export interface SightFrame {
  tMs: number;
  zones?: Record<string, string>;
  sees?: Record<string, string[]>;
  /** Gaze (unit vector, horizontal, game x/y) and what the player is looking at. */
  facing?: Record<string, { x: number; y: number }>;
  gaze?: Record<string, 'enemy' | 'threat' | 'hold' | 'route'>;
  /** Players blinded by a flash this tick. */
  blind?: string[];
}

export interface MatchSummary {
  teams: { A: { id: string; name: string }; B: { id: string; name: string } };
  map: string;
  seed: number;
  winner: 'A' | 'B';
  score: { A: number; B: number };
  wentToOvertime: boolean;
  rounds: MatchRoundSummary[];
  /** The pre-match options the match was played with (echoed by the match scripts). */
  options?: MatchOptions;
  /** The five agents each team fielded (lineup order); absent on replays that predate per-map comps. */
  comps?: MatchCompsView;
}

export interface SimProgress {
  runId: string;
  phase: 'start' | 'round' | 'done' | 'error';
  pct: number; // 0..1
  round?: number;
  /** Score after `round`, when the runner reports it (loading screen counter). */
  score?: { A: number; B: number };
  message?: string;
}

export interface SimResult {
  runId: string;
  source: 'stub' | 'round-simulator' | 'match-runner';
  replay: Replay;
  /** Present when the real match-runner produced the result. */
  match?: MatchSummary;
}

/** The preload-exposed, contextIsolated API surface (window.pv). */
export interface PvBridge {
  runSimulation(req: SimRunRequest, onProgress: (p: SimProgress) => void): Promise<SimResult>;
  loadTrace(id: string): Promise<unknown>;
  listTraces(): Promise<string[]>;
  /** Interactive session (tactical timeouts). sessionStart resolves with the opening state. */
  sessionStart(req: SessionStartRequest): Promise<SessionState>;
  sessionState(): Promise<SessionState>;
  sessionCallTimeout(team: TeamSlot): Promise<SessionState>;
  sessionSetOrders(team: TeamSlot, order: TeamOrder): Promise<SessionState>;
  sessionPlayNextRound(): Promise<{ round: Record<string, unknown>; state: SessionState }>;
  sessionResult(): Promise<SessionResultSummary>;
  sessionStop(): Promise<void>;
  // [series]
  seriesStart(req: SeriesStartRequest): Promise<SeriesView>;
  seriesCmd(cmd: SeriesCommand): Promise<SeriesReply>;
  seriesStop(): Promise<void>;
  // [manager]
  sessionSetShouts(team: TeamSlot, shouts: Partial<Shouts>): Promise<SessionState>;
  sessionSetStrategy(team: TeamSlot, strategy: { attack?: AttackStrategy; defense?: DefenseStrategy; rounds?: number } | null): Promise<SessionState>;
  sessionTeamTalk(team: TeamSlot, talk: TeamTalk): Promise<{ state: SessionState; reactions: TalkReaction[] }>;
  prematchReport(req: PrematchRequest): Promise<OpponentReportView>;
  /** [comps] A team's comp candidates for a map (+ validation of a proposed five). */
  compOptions(req: CompOptionsRequest): Promise<CompOptionsView>;
  /** Optional real map mesh for the 3D team cams (never shipped in git); null → blockout. */
  loadMapMesh(mapId: string): Promise<Uint8Array | null>;
  /** Optional local in-game map (textured GLB + baked lightmaps + collision, open-aim layout; never
   *  shipped or committed). null → the vertex-coloured mesh / blockout. */
  loadMapInGame(mapId: string): Promise<InGameMapBytes | null>;
  /** A map's committed geometry for the 2D/3D view (zone graph + navigation roadmap); null when absent. */
  loadMapData(mapId: string): Promise<MapGeometryData | null>;
  // [career]
  careerSimulate(reqs: CareerSimRequest[], onProgress: (p: CareerSimProgress) => void): Promise<CareerSimOutcome[]>;
  saveList(): Promise<SaveSlotInfo[]>;
  saveRead(slot: SaveSlot): Promise<string | null>;
  saveWrite(slot: SaveSlot, text: string): Promise<void>;
  saveDelete(slot: SaveSlot): Promise<void>;
  quit(): Promise<void>;
  /** User-supplied loading banners (never shipped, never in git): pack name → stage (1..6) → file name. */
  listBanners(): Promise<LocalBannerPack[]>;
  loadBannerFile(pack: string, file: string): Promise<Uint8Array | null>;
  /** User-fetched Kingdom Archives media (scripts/fetch-*.mjs; never shipped, never in git). */
  mediaManifest(kind: 'playercards'): Promise<unknown | null>;
  mediaFile(kind: 'playercards', file: string): Promise<Uint8Array | null>;
  /** The user's local model pack (model packs, FM face-pack style): pack.json + one file. Never downloaded or shipped. */
  packManifest(): Promise<unknown | null>;
  packFile(file: string): Promise<Uint8Array | null>;
  /** Import wizard: copy a user-chosen glTF/GLB into the writable pack folder (sanitised, local-only). */
  packWriteFile(file: string, bytes: Uint8Array): Promise<PackWriteResult>;
  /** Import wizard: write/replace the local pack.json (already validated by the renderer). */
  packWriteManifest(json: unknown): Promise<PackWriteResult>;
  /** Import wizard: offline "medium" optimise (texture resize) a pack file → cached copy; no-op if deps absent. */
  packOptimize(file: string, maxTex?: number): Promise<PackWriteResult>;
  readonly platform: string;
  readonly isElectron: true;
}

declare global {
  interface Window { pv?: PvBridge }
}
