// [comps] Per-map agent comp picker (career tactics screen, series pre-match). It asks the engine for
// the team's options on the map (match-runner teamCompOptions over IPC `compOptions`: the scored
// candidates — proven map comps and comps built from the players' own pools — with the probability the
// IGL draws each, and the five it would actually field with this seed), lets the manager take one or
// build any five from the fieldable agents, and checks the five with the engine's validateComp before
// it is saved. Seat i = lineup player i (the engine seats a candidate by mastery already).
import { useEffect, useMemo, useState } from 'react';
import type { CompCandidateView, CompOptionsRequest, CompOptionsView } from '../../shared/ipc.ts';
import { bridge, runtime } from '../platform.ts';
import { useT } from '../i18n/index.tsx';
import { AGENT_KITS } from '../matchday/agent-kits.ts';
import { flatAgent, sameComp } from '../matchday/comps.ts';
import { useBroadcastArt } from '../screens/matchday/broadcast-art.tsx';
import { Icon, ROLE_ICON } from '../screens/matchday/Icons.tsx';
import './comp-picker.css';

export interface CompPickerProps {
  /** What the engine is asked (team, map, today's five, seed + salt of the draw). No `validate`. */
  request: Omit<CompOptionsRequest, 'validate'>;
  /** The handles of the five seats (lineup order). */
  seats: readonly string[];
  /** The manager's comp for this map (null → the engine picks). */
  value: readonly string[] | null;
  /** Save a validated five, or null to hand the map back to the engine. */
  onChange: (agents: string[] | null) => void | Promise<void>;
  disabled?: boolean;
  /** Fewer candidates, no explanatory footer (series pre-match row). */
  compact?: boolean;
  testId?: string;
}

const kitOf = (slug: string) => AGENT_KITS[flatAgent(slug)];
const nameOf = (slug: string): string => kitOf(slug)?.name ?? slug;
const pct = (x: number): string => `${Math.round(x * 100)}%`;

/** One agent tile: portrait (valorant-api, runtime) or the role glyph, the name and the role. */
function AgentTile({ slug, seat, art }: { slug: string; seat?: string; art: ReturnType<typeof useBroadcastArt> }) {
  const kit = kitOf(slug);
  const icon = art.agentIcon(slug);
  return (
    <span className={`cp-agent r-${(kit?.role ?? '').toLowerCase()}`} title={kit ? `${kit.name} · ${kit.role}` : slug} data-agent={flatAgent(slug)}>
      <span className="cp-face">{icon ? <img src={icon} alt="" /> : kit ? <Icon name={ROLE_ICON[kit.role]} size={18} /> : null}</span>
      <span className="cp-aname">{nameOf(slug)}</span>
      {seat && <span className="cp-seat">{seat}</span>}
    </span>
  );
}

export function CompPicker({ request, seats, value, onChange, disabled, compact, testId = 'comp-picker' }: CompPickerProps) {
  const t = useT();
  const art = useBroadcastArt();
  const [opts, setOpts] = useState<CompOptionsView | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<string[] | null>(null);
  const reqKey = JSON.stringify(request);

  useEffect(() => {
    if (runtime !== 'electron') return;
    let alive = true;
    setOpts(null); setErr(null); setDraft(null);
    bridge.compOptions(request).then((o) => { if (alive) setOpts(o); }).catch((e: Error) => { if (alive) setErr(e.message); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reqKey]);

  const byRole = useMemo(() => {
    const out = new Map<string, Array<{ slug: string; name: string }>>();
    for (const a of opts?.fieldable ?? []) out.set(a.role, [...(out.get(a.role) ?? []), { slug: a.slug, name: a.name }]);
    return [...out.entries()];
  }, [opts]);

  /** validateComp in the engine, then save. */
  async function save(agents: readonly string[]) {
    setBusy(true); setErr(null);
    try {
      const r = await bridge.compOptions({ ...request, validate: [...agents] });
      if (r.validated?.ok) { await onChange(r.validated.agents); setDraft(null); }
      else setErr(r.validated && !r.validated.ok ? r.validated.error : t('comp.invalid'));
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }

  if (runtime !== 'electron') return <p className="muted small" data-testid={testId}>{t('ser.needElectron')}</p>;

  const candidates: CompCandidateView[] = (opts?.candidates ?? []).slice(0, compact ? 4 : 8);
  const isPick = (a: readonly string[]) => !!opts?.pick && sameComp(a, opts.pick);
  const current = value && value.length === 5 ? value : null;
  const lock = disabled || busy;

  return (
    <div className={`cp ${compact ? 'compact' : ''}`} data-testid={testId} data-state={current ? 'manager' : 'engine'}>
      <div className="cp-current">
        <span className="vl-label">{t('comp.current')}</span>
        {current ? (
          <>
            <span className="cp-five" data-testid={`${testId}-current`}>{current.map((a, i) => <AgentTile key={i} slug={a} seat={seats[i]} art={art} />)}</span>
            <button className="ord-cancel" onClick={() => void onChange(null)} disabled={lock} data-testid={`${testId}-engine`}>{t('comp.toEngine')}</button>
          </>
        ) : (
          <span className="cp-engine" data-testid={`${testId}-current`}>{t('comp.engineChoice')}</span>
        )}
      </div>

      {err && <div className="err small" data-testid={`${testId}-error`}>{err}</div>}
      {!opts && !err && <p className="muted small">{t('comp.loading')}</p>}

      {opts && (
        <ol className="cp-cands" data-testid={`${testId}-candidates`}>
          {candidates.map((c, k) => {
            const chosen = !!current && sameComp(c.agents, current);
            return (
              <li key={k} className={`cp-cand ${chosen ? 'on' : ''} ${isPick(c.agents) ? 'ai' : ''}`} data-testid={`${testId}-cand-${k}`}>
                <span className="cp-five">{c.agents.map((a, i) => <AgentTile key={i} slug={a} seat={compact ? undefined : seats[i]} art={art} />)}</span>
                <span className="cp-meta">
                  <span className="cp-prob" title={t('comp.prob.hint')}><span style={{ width: pct(c.probability) }} /></span>
                  <b className="vl-num">{pct(c.probability)}</b>
                  <span className="cp-tags small">
                    <span className={`cp-kind ${c.kind}`}>{t(`comp.kind.${c.kind}`)}</span>
                    {isPick(c.agents) && <span className="cp-aitag" data-testid={`${testId}-aipick`}>{t('comp.aiPick')}</span>}
                    {!compact && <span className="muted">{t('comp.terms', { fit: pct(c.fit), meta: pct(c.meta), wr: pct(c.winRate) })}</span>}
                  </span>
                </span>
                <button className={chosen ? 'md-run' : 'ord-cancel'} onClick={() => void save(c.agents)} disabled={lock || chosen} data-testid={`${testId}-use-${k}`}>
                  {chosen ? t('comp.inUse') : t('comp.use')}
                </button>
              </li>
            );
          })}
        </ol>
      )}

      {opts && !compact && (
        <div className="cp-custom">
          {!draft ? (
            <button className="ord-cancel" onClick={() => setDraft([...(current ?? opts.pick ?? candidates[0]?.agents ?? [])].slice(0, 5).map((s) => opts.fieldable.find((f) => flatAgent(f.slug) === flatAgent(s))?.slug ?? s))} disabled={lock} data-testid={`${testId}-custom`}>{t('comp.custom')}</button>
          ) : (
            <>
              <div className="cp-seats">
                {draft.map((a, i) => (
                  <label key={i} className="cp-seatpick">
                    <span className="vl-label">{seats[i] ?? `P${i + 1}`}</span>
                    <select value={a} onChange={(e) => setDraft(draft.map((x, j) => (j === i ? e.target.value : x)))} data-testid={`${testId}-seat-${i}`}>
                      {byRole.map(([role, list]) => (
                        <optgroup key={role} label={t(`mdx.role.${role}`)}>
                          {list.map((x) => <option key={x.slug} value={x.slug}>{x.name}</option>)}
                        </optgroup>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
              <div className="tx-row">
                <button className="md-run" onClick={() => void save(draft)} disabled={lock} data-testid={`${testId}-save`}>{t('comp.save')}</button>
                <button className="ord-cancel" onClick={() => { setDraft(null); setErr(null); }} disabled={busy}>{t('comp.cancel')}</button>
                <span className="muted small">{t('comp.validateHint')}</span>
              </div>
            </>
          )}
        </div>
      )}
      {!compact && opts?.temperature != null && <p className="muted small cp-foot">{t('comp.foot', { t: opts.temperature.toFixed(3) })}</p>}
    </div>
  );
}
