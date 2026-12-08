// The VCT-broadcast player card: agent portrait, name, shield + HP, a horizontal HP bar, the
// circular ultimate meter, three ability icons with their charge pips, the held weapon silhouette
// and credits. One presentational component for both teams — colour is set by the round SIDE
// (attack = coral, defense = mint) and the portrait sits on the panel's OUTER edge (left column
// normal, right column mirrored) so both line-ups face the map, the way a broadcast frames them.
//
// Low-spec: memoised so only cards whose values changed repaint (ten cards, per playback frame).
// All art is the game's own (renderer/game-assets: agent head portrait, ability icons, the agent's
// ultimate icon, armour, weapon kill-feed silhouette). Offline with nothing cached: text / colour.
import { memo, type ReactNode } from 'react';
import type { PlayerCard } from '../../matchday/cards.ts';
import type { BroadcastArt } from './broadcast-art.tsx';
import { Icon } from './Icons.tsx';
import { ArmorIcon } from '../../game-assets/GameArt.tsx';

const API_SLOT: Record<string, 'Ability1' | 'Ability2' | 'Grenade'> = { Ability1: 'Ability1', Ability2: 'Ability2', Grenade: 'Grenade' };

/** The circular ultimate meter: a dashed track while charging, a bright solid ring when ready. */
function UltRing({ points, required, ready, label, icon }: { points: number; required: number; ready: boolean; label: string; icon: string | null }) {
  const r = 13, c = 2 * Math.PI * r;
  const frac = required > 0 ? Math.max(0, Math.min(1, points / required)) : 0;
  return (
    <span className={`bc-ult ${ready ? 'ready' : ''}`} title={label} aria-label={label}>
      <svg viewBox="0 0 32 32" width="30" height="30" aria-hidden>
        <circle className="bc-ult-track" cx="16" cy="16" r={r} />
        {!ready && <circle className="bc-ult-arc" cx="16" cy="16" r={r} strokeDasharray={`${c * frac} ${c}`} transform="rotate(-90 16 16)" />}
        {ready && <circle className="bc-ult-full" cx="16" cy="16" r={r} />}
      </svg>
      {icon && <span className="bc-ult-mark" aria-hidden><img src={icon} alt="" /></span>}
      {!ready && <b className="bc-ult-pts">{points}</b>}
    </span>
  );
}

const SLOT_KEY: Record<string, string> = { Ability1: 'Q', Ability2: 'E', Grenade: 'C' };

function SkillCell({ icon, name, charges, max, slot }: { icon: string | null; name: string; charges: number; max: number; slot: string }) {
  return (
    <span className={`bc-skill ${charges <= 0 ? 'spent' : ''}`} title={name}>
      <span className="bc-skill-ic">{icon ? <img src={icon} alt="" /> : <i className="bc-skill-key" aria-hidden>{SLOT_KEY[slot] ?? ''}</i>}</span>
      <span className="bc-skill-pips" aria-label={`${charges}/${max}`}>
        {Array.from({ length: max }, (_, i) => <i key={i} className={i < charges ? 'on' : ''} />)}
      </span>
    </span>
  );
}

export interface PlayerCardViewProps {
  card: PlayerCard;
  name: string;
  art: BroadcastArt;
  /** 'attack' | 'defense' — sets the card's colour and flips with the half. */
  side: 'attack' | 'defense';
  /** Panel column: right-hand panels mirror so the portrait stays on the outer edge. */
  mirror: boolean;
  focused?: boolean;
  onPick?: () => void;
  /** An extra status line under the name (ally: what they're doing; enemy: last-seen intel). */
  sub?: ReactNode;
  /** Progress bar for an in-progress plant/defuse (0..1), drawn along the card foot. */
  progress?: number | null;
  testId?: string;
}

function CardInner({ card, name, art, side, mirror, focused, onPick, sub, progress, testId }: PlayerCardViewProps) {
  const portrait = art.agentIcon(card.agentSlug); // the square head portrait, never the full body
  const weaponIcon = art.weaponIcon(card.weapon);
  return (
    <li
      className={`bc-card side-${side} ${mirror ? 'mirror' : ''} ${card.alive ? '' : 'dead'} ${focused ? 'focus' : ''}`}
      onClick={onPick} data-clickable={onPick ? '' : undefined} data-testid={testId}
      data-side={side} aria-label={`${name} ${card.agentName}`}
    >
      <span className="bc-top">
        <span className="bc-portrait">
          {portrait ? <img src={portrait} alt={card.agentName} data-art="real" /> : <b className={`bc-portrait-text r-${(card.role ?? '').toLowerCase()}`} data-art="fallback">{card.agentName.slice(0, 3)}</b>}
        </span>
        <span className="bc-id">
          <b className="bc-name">{name}</b>
          <span className="bc-agent">{card.agentName}</span>
        </span>
        <span className="bc-vitals">
          <span className={`bc-shield s${card.shield}`} title={`${card.shield}`}>
            {card.shield > 0 && <ArmorIcon kind={card.shield >= 50 ? 'heavy' : 'light'} size={14} />}{card.shield > 0 && <i>{card.shield}</i>}
          </span>
          <b className="bc-hp">{card.hp}</b>
        </span>
      </span>
      <span className="bc-hpbar" aria-hidden><i style={{ width: `${card.hp}%` }} /></span>
      {sub && <span className="bc-sub">{sub}</span>}
      <span className="bc-bottom">
        <UltRing points={card.ultPoints} required={card.ultRequired} ready={card.ultReady} label={`${card.ultPoints}/${card.ultRequired}`} icon={art.abilityIcon(card.agentSlug, 'Ultimate')} />
        <span className="bc-skills">
          {card.skills.map((s) => (
            <SkillCell key={s.slot} icon={art.abilityIcon(card.agentSlug, API_SLOT[s.slot])} name={s.name} charges={s.charges} max={s.max} slot={s.slot} />
          ))}
        </span>
        <span className="bc-gun">
          <span className="bc-gun-ic">{card.alive ? (weaponIcon ? <img src={weaponIcon} alt={card.weapon} /> : <span className="bc-gun-text">{card.weapon}</span>) : <Icon name="dead" size={14} />}</span>
          <span className="bc-credits"><Icon name="credits" size={9} />{card.credits.toLocaleString()}</span>
        </span>
      </span>
      {progress != null && <i className="bc-progress" style={{ width: `${Math.round(progress * 100)}%` }} />}
    </li>
  );
}

/** Repaint a card only when a value it shows changed (ten cards per frame on low-spec). */
export const PlayerCardView = memo(CardInner, (a, b) =>
  a.name === b.name && a.side === b.side && a.mirror === b.mirror && a.focused === b.focused &&
  a.onPick === b.onPick && a.sub === b.sub && a.progress === b.progress && a.art === b.art &&
  a.card.alive === b.card.alive && a.card.hp === b.card.hp && a.card.shield === b.card.shield &&
  a.card.ultPoints === b.card.ultPoints && a.card.ultReady === b.card.ultReady &&
  a.card.weapon === b.card.weapon && a.card.credits === b.card.credits && a.card.kills === b.card.kills &&
  a.card.skills.every((s, i) => s.charges === b.card.skills[i]?.charges),
);
