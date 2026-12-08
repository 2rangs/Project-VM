// Shared management-UI components in the tactical-shooter client language (styles in
// theme/valorant.css). Screens compose these instead of carrying their own look.
import type { ReactNode } from 'react';
import { Icon, type IconName } from '../screens/matchday/Icons.tsx';
import { RoleIcon } from '../game-assets/GameArt.tsx';

/** Screen header: a red kicker, a condensed title, an optional line under it and actions on the right. */
export function VlHead({ kicker, title, sub, children, testId }: { kicker?: ReactNode; title: ReactNode; sub?: ReactNode; children?: ReactNode; testId?: string }) {
  return (
    <header className="vl-head" data-testid={testId}>
      <div>
        {kicker && <div className="vl-kicker">{kicker}</div>}
        <h2>{title}</h2>
        {sub && <div className="vl-sub">{sub}</div>}
      </div>
      {children && <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>{children}</div>}
    </header>
  );
}

export function VlPanel({ title, note, bracket, children, className, testId }: { title?: ReactNode; note?: ReactNode; bracket?: boolean; children: ReactNode; className?: string; testId?: string }) {
  return (
    <section className={`vl-panel ${bracket ? 'vl-bracket' : ''} ${className ?? ''}`} data-testid={testId}>
      {title && <h3 className="vl-panel-title">{title}{note && <span className="vl-note">{note}</span>}</h3>}
      {children}
    </section>
  );
}

export function VlTabs<K extends string>({ tabs, value, onChange, testId }: { tabs: ReadonlyArray<{ id: K; label: ReactNode; dot?: boolean }>; value: K; onChange: (k: K) => void; testId?: string }) {
  return (
    <div className="vl-tabs" role="tablist" data-testid={testId}>
      {tabs.map((tab) => (
        <button key={tab.id} role="tab" aria-selected={value === tab.id} className={`vl-tab ${value === tab.id ? 'on' : ''}`} onClick={() => onChange(tab.id)} data-testid={`${testId ?? 'tab'}-${tab.id}`}>
          {tab.label}{tab.dot && <span className="vl-dot" />}
        </button>
      ))}
    </div>
  );
}

/** Band of a 1–20 value: D 1–5, C 6–9, B 10–13, A 14–16, S 17–20. */
export const tierOf = (v20: number): 'd' | 'c' | 'b' | 'a' | 's' => (v20 >= 17 ? 's' : v20 >= 14 ? 'a' : v20 >= 10 ? 'b' : v20 >= 6 ? 'c' : 'd');

/** A 1–20 attribute as a tier chip; a range (lo–hi) when the club only knows it within a band. Dashed = estimated. */
export function TierBadge({ v, lo, hi, estimated, title, testId }: { v: number; lo?: number; hi?: number; estimated?: boolean; title?: string; testId?: string }) {
  const ranged = lo !== undefined && hi !== undefined && hi > lo;
  return (
    <span className={`vl-tier t-${tierOf(v)} ${estimated ? 'est' : ''}`} title={title} data-testid={testId}>
      {ranged ? `${lo}–${hi}` : v}
    </span>
  );
}

/** A 0..1 meter (condition, sharpness, morale): red under 0.4, gold under 0.7. */
export function Meter({ value, label, testId }: { value: number; label?: string; testId?: string }) {
  const v = Math.max(0, Math.min(1, value));
  return (
    <span className={`vl-meter ${v < 0.4 ? 'low' : v < 0.7 ? 'mid' : ''}`} title={label} data-testid={testId}>
      <span className="vl-meter-track"><span className="vl-meter-fill" style={{ width: `${Math.round(v * 100)}%` }} /></span>
      <span className="vl-meter-val">{Math.round(v * 100)}</span>
    </span>
  );
}

const ROLES = new Set(['duelist', 'initiator', 'controller', 'sentinel']);
/** Role label with the game's own role-class icon in front (renderer/game-assets; offline → its initial). */
export function RoleChip({ role, label }: { role: string | null | undefined; label?: string }) {
  const key = (role ?? '').toLowerCase();
  return <span className="vl-role">{ROLES.has(key) && <RoleIcon role={key} size={14} title={label ?? role ?? undefined} />}{label ?? role ?? '—'}</span>;
}

/** 0..5 stars in halves (role fit). */
export function Stars({ value, title }: { value: number; title?: string }) {
  const full = Math.round(Math.max(0, Math.min(5, value)) * 2) / 2;
  const out: ReactNode[] = [];
  for (let i = 1; i <= 5; i++) out.push(<span key={i} className={full >= i ? '' : full >= i - 0.5 ? 'half' : 'off'}>★</span>);
  return <span className="vl-stars" title={title} aria-label={title ?? `${full}/5`}>{out}</span>;
}
