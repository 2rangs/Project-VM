// Career-depth state (FM-depth club management): multi-round negotiations, the transfer list,
// squad dynamics (unhappiness, requests, promise record) and youth (intake, tryouts). It lives in
// `ClubState.depth` (optional, plain JSON), so older saves load and start it empty.
import type { OfferKind, PromiseRole, Text } from "./types.ts";

/** Terms in a negotiation: the offer terms plus a squad-status promise. */
export interface NegTerms {
  fee: number;
  wage: number;
  years: number;
  wageShare?: number;
  signingBonus?: number;
  loyaltyBonus?: number;
  winBonus?: number;
  titleBonus?: number;
  releaseClause?: number;
  sellOn?: number;
  role?: PromiseRole;
}

export type NegParty = "buyer" | "seller" | "player";
export type NegVerdict = "accept" | "counter" | "reject" | "walkout";

export interface NegRound {
  readonly by: NegParty;
  readonly stage: "club" | "player";
  readonly date: string;
  readonly terms: NegTerms;
  readonly verdict?: NegVerdict;
  readonly note?: Text;
}

export type NegStatus = "open" | "completed" | "collapsed" | "withdrawn";

export interface Negotiation {
  readonly id: string;
  readonly kind: OfferKind;
  readonly playerId: string;
  readonly buyerTeamId: string;
  /** Selling club (null: free agent; renewal: the player's own club = the buyer). */
  readonly sellerTeamId: string | null;
  /** Club talks (fee) first for transfers and loans, then personal terms with the player (agent). */
  stage: "club" | "player";
  status: NegStatus;
  /** Every proposal and answer, oldest first. */
  rounds: NegRound[];
  /** The other side's standing counter (the buyer may accept it as it is). */
  counter?: NegTerms;
  /** Fee agreed with the selling club (club stage done). */
  agreedFee?: number;
  agreedSellOn?: number;
  /** Patience left, 1 → 0 (talks collapse at 0). */
  patience: { club: number; player: number };
  /** Why the last answer was what it was. */
  reason?: Text;
  readonly created: string;
  updated: string;
  /** The completed TransferOffer record, once signed. */
  offerId?: string;
}

/** A player's grievance and where it stands. */
export interface PlayerRequest {
  readonly id: string;
  readonly playerId: string;
  readonly kind: "playingTime" | "brokenPromise" | "transfer";
  readonly date: string;
  status: "open" | "promised" | "listed" | "dismissed" | "resolved";
}

export interface YouthIntake {
  readonly season: number;
  readonly date: string;
  /** Prospects offered to the manager's academy (free agents reserved for him until `until`). */
  readonly prospects: string[];
  readonly until: string;
}

export interface Tryout {
  readonly playerId: string;
  readonly from: string;
  readonly until: string;
}

export interface DepthState {
  readonly version: 1;
  negotiations: Negotiation[];
  /** Players the manager put on the transfer list (AI clubs bid more readily, the asking price falls). */
  listed: string[];
  /** Weeks each own player has been unhappy in a row. */
  unhappyWeeks: Record<string, number>;
  requests: PlayerRequest[];
  /** Promises kept and broken over the career (the manager's credibility in talks). */
  promiseRecord: { kept: number; broken: number };
  /** Last lineup of the manager's club (selection morale). */
  lastLineup: string[];
  intake: YouthIntake | null;
  tryouts: Tryout[];
  nextId: number;
}

export function emptyDepth(): DepthState {
  return { version: 1, negotiations: [], listed: [], unhappyWeeks: {}, requests: [], promiseRecord: { kept: 0, broken: 0 }, lastLineup: [], intake: null, tryouts: [], nextId: 1 };
}

export function depthOf(club: { depth?: DepthState }): DepthState {
  return (club.depth ??= emptyDepth());
}
