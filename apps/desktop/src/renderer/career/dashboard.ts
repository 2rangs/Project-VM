// Home dashboard helpers (UX-11) and the manager's to-do list (UX-9). Pure (no React).
//
// Win chance: the calibrated quick estimate (career quick-sim.ts; ECE 0.011 on 1,100 engine series,
// docs/CAREER_MODE.md §4.1) played N times with different series seeds and today's fives —
// an estimate of the series, not of the engine's own draw for this fixture.
import { deriveSeed, moraleOf, openNegotiations, quickSeriesWith, seriesRequest, windowStatus, type CareerState, type Fixture } from './world.ts';
import { mySquad } from './squad.ts';
import { tacticsOf } from './tactics.ts';

export function winChance(c: CareerState, f: Fixture, n = 160): number | null {
  if (!f.home || !f.away) return null;
  const req = seriesRequest(c, f);
  let won = 0;
  for (let i = 0; i < n; i++) {
    const out = quickSeriesWith({ ...req, seed: deriveSeed(req.seed, `preview:${i}`) }, c);
    if (out.winner === c.userTeamId) won++;
  }
  return won / n;
}

/** A team's last results this season ('W' / 'L'), most recent last. */
export function recentForm(c: CareerState, teamId: string, k = 5): Array<'W' | 'L'> {
  const all = [...c.season.fixtures, ...c.others.flatMap((s) => s.fixtures)]
    .filter((f) => f.result && (f.home === teamId || f.away === teamId))
    .sort((a, b) => a.date.localeCompare(b.date));
  return all.slice(-k).map((f) => (f.result!.winner === teamId ? 'W' : 'L'));
}

export type TodoKind = 'answer' | 'lineupShort' | 'tired' | 'rusty' | 'noPlan' | 'contracts' | 'window' | 'unhappy' | 'talks' | 'intake';
export interface Todo { kind: TodoKind; route: string; vars: Record<string, string | number>; urgent: boolean }

/** What needs the manager, most urgent first; each item says which screen to open. */
export function todos(c: CareerState, awaiting: number, next: Fixture | null): Todo[] {
  const out: Todo[] = [];
  if (awaiting > 0) out.push({ kind: 'answer', route: 'inbox', vars: { n: awaiting }, urgent: true });
  const squad = mySquad(c);
  const five = squad.filter((r) => r.inLineup);
  if (five.length < 5) out.push({ kind: 'lineupShort', route: 'transfers', vars: { n: five.length }, urgent: true });
  const tired = five.filter((r) => r.condition < 0.6).map((r) => r.handle);
  if (tired.length) out.push({ kind: 'tired', route: 'training', vars: { names: tired.join(', ') }, urgent: false });
  const rusty = five.filter((r) => r.sharpness < 0.5).map((r) => r.handle);
  if (rusty.length) out.push({ kind: 'rusty', route: 'my-squad', vars: { names: rusty.join(', ') }, urgent: false });
  if (next && Object.keys(tacticsOf(c).plans).length === 0) out.push({ kind: 'noPlan', route: 'tactics', vars: { date: next.date }, urgent: false });
  const expiring = squad.filter((r) => !r.academy && r.contractEnd !== null && r.contractEnd <= c.world.season).map((r) => r.handle);
  if (expiring.length) out.push({ kind: 'contracts', route: 'my-squad', vars: { n: expiring.length, names: expiring.slice(0, 4).join(', ') }, urgent: false });
  // Career depth: unhappy players, talks waiting for our answer, an intake still on offer.
  const unhappy = squad.filter((r) => moraleOf(c.world.club, r.playerId) < 0.32).map((r) => r.handle);
  if (unhappy.length) out.push({ kind: 'unhappy', route: 'dynamics', vars: { names: unhappy.slice(0, 4).join(', ') }, urgent: false });
  const talks = openNegotiations(c.world).filter((n) => n.counter).length;
  if (talks) out.push({ kind: 'talks', route: 'transfers', vars: { n: talks }, urgent: false });
  const intake = c.world.club?.depth?.intake;
  if (intake && c.date <= intake.until && intake.prospects.some((id) => c.world.players[id]?.status === 'free')) out.push({ kind: 'intake', route: 'youth', vars: { date: intake.until }, urgent: false });
  const win = windowStatus(c.date);
  if (win.open && win.days <= 7) out.push({ kind: 'window', route: 'transfers', vars: { days: win.days }, urgent: win.days <= 3 });
  return out.sort((a, b) => Number(b.urgent) - Number(a.urgent));
}

