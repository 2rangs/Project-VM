// Career depth inside career mode (order 40, after club 10, scouting 20, media 30):
//
//   onCareerStart  depth state + the first youth intake
//   onDay          Mondays: clique contagion, unhappy players' requests (inbox questions), tidy-up;
//                  tryouts that ended (scout report)
//   onMonth        contract promises judged (a warning, then broken)
//   onMatchResult  the manager's series: selection morale (dropped in form, form → morale)
//   onSeasonEnd    open promises judged for the season (kept / broken)
//   onSeasonStart  the season's youth intake
//   onAnswer       a request answered (promise / list / dismiss / refuse)
import type { CareerHook, HookContext } from "./career/hooks.ts";
import { weekday } from "./career/calendar.ts";
import type { InboxDraft } from "./career/inbox.ts";
import { depthOf, type PlayerRequest } from "./club/depth-types.ts";
import { money } from "./club/messages.ts";
import {
  answerRequestMut, contagionWeekMut, judgePromisesMut, selectionMoraleMut, tidyDepthMut, unhappyWeekMut,
  type PromiseEvent, type PlayerRequestAnswer,
} from "./dynamics.ts";
import { toScale200 } from "./scouting.ts";
import { viewPlayer } from "./knowledge.ts";
import type { World } from "./model.ts";
import { endTryoutsMut, youthIntakeMut, YOUTH_MODEL } from "./youth.ts";

const name = (w: World, id: string): string => w.players[id]?.handle ?? id;

const ROLE_KO: Record<string, string> = { star: "핵심 선수", starter: "주전", rotation: "로테이션", prospect: "유망주" };

function requestDraft(w: World, r: PlayerRequest): InboxDraft {
  const n = name(w, r.playerId);
  const opt = (id: PlayerRequestAnswer, ko: string, en: string) => ({ id, label: { ko, en } });
  if (r.kind === "playingTime") {
    return {
      category: "squad", key: "depth.request.playingTime", from: "player", params: { requestId: r.id, player: n },
      text: { ko: { title: `${n}: 출전 시간 불만`, body: `${n}이(가) 출전 기회가 너무 적다며 면담을 요청했습니다. 주전을 약속하거나, 이적 명단에 올리거나, 요구를 일축할 수 있습니다. 약속은 지켜야 합니다 — 어기면 사기와 감독 신뢰도가 함께 떨어집니다.` },
        en: { title: `${n} wants more playing time`, body: `${n} has asked to see you: he is not playing enough. Promise him a starting place, put him on the transfer list, or dismiss it. A promise has to be kept — breaking it costs morale and your credibility.` } },
      options: [opt("promise", "주전 약속", "Promise a starting place"), opt("list", "이적 명단 등록", "Transfer-list him"), opt("dismiss", "일축", "Dismiss it")],
      ref: { playerId: r.playerId, route: "dynamics" },
    };
  }
  if (r.kind === "brokenPromise") {
    return {
      category: "squad", key: "depth.request.brokenPromise", from: "player", params: { requestId: r.id, player: n },
      text: { ko: { title: `${n}: 약속 위반`, body: `${n}은(는) 계약 때 약속받은 역할을 받지 못했다고 느낍니다. 같은 언어권 동료들도 불만을 공유하고 있습니다. 다시 약속하거나, 이적 명단에 올리거나, 일축하세요.` },
        en: { title: `${n}: promise broken`, body: `${n} feels the squad status he was promised has not been honoured, and his clique-mates share the grievance. Promise again, transfer-list him, or dismiss it.` } },
      options: [opt("promise", "다시 약속", "Promise again"), opt("list", "이적 명단 등록", "Transfer-list him"), opt("dismiss", "일축", "Dismiss it")],
      ref: { playerId: r.playerId, route: "dynamics" },
    };
  }
  return {
    category: "squad", key: "depth.request.transfer", from: "player", params: { requestId: r.id, player: n },
    text: { ko: { title: `${n}: 이적 요청`, body: `${n}이(가) 공식 이적 요청서를 제출했습니다. 받아들이면 이적 명단에 올라 AI 구단이 더 쉽게 입찰합니다. 거절하면 사기가 크게 떨어집니다.` },
      en: { title: `${n} hands in a transfer request`, body: `${n} has formally asked to leave. Accept and he goes on the transfer list (AI clubs bid more readily); refuse and his morale drops sharply.` } },
    options: [opt("list", "요청 수락 (이적 명단)", "Accept (transfer list)"), opt("refuse", "거절", "Refuse")],
    ref: { playerId: r.playerId, route: "dynamics" },
  };
}

function promiseDraft(w: World, e: PromiseEvent): InboxDraft {
  const n = name(w, e.playerId);
  const pct = Math.round(e.share * 100);
  const role = ROLE_KO[e.role] ?? e.role;
  const text = e.outcome === "warning"
    ? { ko: { title: `${n}: 약속을 상기시킴`, body: `${n}은(는) ${role} 약속을 받았지만 출전 비율이 ${pct}%에 그칩니다. 곧 기회를 주지 않으면 약속을 어긴 것으로 봅니다.` }, en: { title: `${n} reminds you of a promise`, body: `${n} was promised a ${e.role} role but has played only ${pct}% of maps. Without more games soon he will consider the promise broken.` } }
    : e.outcome === "broken"
      ? { ko: { title: `${n}: 약속 위반`, body: `${role} 약속이 지켜지지 않았습니다 (출전 ${pct}%). 사기가 크게 떨어졌고, 앞으로 협상에서 감독의 약속을 덜 믿습니다.` }, en: { title: `${n}: promise broken`, body: `The ${e.role} promise was not kept (${pct}% of maps). His morale has dropped and players will trust your promises less in talks.` } }
      : { ko: { title: `${n}: 약속 이행`, body: `${role} 약속을 지켰습니다 (출전 ${pct}%). 선수가 만족하고 감독의 신뢰도가 올라갑니다.` }, en: { title: `${n}: promise kept`, body: `You kept the ${e.role} promise (${pct}% of maps). He is pleased and your credibility rises.` } };
  return { category: "squad", key: `depth.promise.${e.outcome}`, from: "headCoach", text, ref: { playerId: e.playerId, route: "dynamics" } };
}

function postIntake(ctx: HookContext, w: World, date: string): void {
  const intake = youthIntakeMut(w, date);
  if (!intake || intake.prospects.length === 0) return;
  const list = intake.prospects.map((id) => {
    const p = w.players[id]!;
    const v = viewPlayer(w, p, date);
    return `${name(w, id)} (${p.age}, PA ${toScale200(v.pa.lo)}–${toScale200(v.pa.hi)})`;
  }).join(", ");
  ctx.post({
    category: "scouting", key: "depth.intake", from: "scout",
    text: { ko: { title: `${w.season} 유스 인테이크`, body: `스카우트가 지역 유망주 ${intake.prospects.length}명을 추렸습니다: ${list}. ${intake.until}까지 유스 화면에서 아카데미로 영입할 수 있습니다. 잠재력은 범위로만 보이며, 트라이아웃과 지켜보는 시간이 범위를 좁힙니다.` },
      en: { title: `${w.season} youth intake`, body: `Your scouts shortlisted ${intake.prospects.length} regional prospects: ${list}. Sign them to the academy from the Youth screen until ${intake.until}. Potential is a range; tryouts and time narrow it.` } },
    ref: { route: "youth" },
  });
}

export const depthCareerHook: CareerHook = {
  id: "depth",
  order: 40,
  onCareerStart(world, ctx) {
    if (!world.club?.userTeamId) return;
    depthOf(world.club);
    postIntake(ctx, ctx.career.world, ctx.date);
  },
  onDay(_world, date, ctx) {
    const w = ctx.career.world;
    const uid = w.club?.userTeamId;
    if (!w.club || !uid) return;
    if (weekday(date) === 1) {
      tidyDepthMut(w);
      contagionWeekMut(w, uid);
      for (const r of unhappyWeekMut(w, uid, date)) ctx.post(requestDraft(w, r));
    }
    for (const t of endTryoutsMut(w, date)) {
      const p = w.players[t.playerId];
      if (!p) continue;
      const v = viewPlayer(w, p, date);
      ctx.post({
        category: "scouting", key: "depth.tryout", from: "headCoach",
        text: { ko: { title: `${name(w, t.playerId)} 트라이아웃 결과`, body: `현재 능력 ${toScale200(v.ca.lo)}–${toScale200(v.ca.hi)}, 잠재력 ${toScale200(v.pa.lo)}–${toScale200(v.pa.hi)} (지식 ${Math.round(v.knowledge * 100)}%). 비용 ${money(YOUTH_MODEL.tryoutCost)}.` },
          en: { title: `${name(w, t.playerId)} tryout report`, body: `Current ability ${toScale200(v.ca.lo)}–${toScale200(v.ca.hi)}, potential ${toScale200(v.pa.lo)}–${toScale200(v.pa.hi)} (knowledge ${Math.round(v.knowledge * 100)}%). Cost ${money(YOUTH_MODEL.tryoutCost)}.` } },
        ref: { playerId: t.playerId, route: "youth" },
      });
    }
  },
  onMonth(_world, _date, ctx) {
    const w = ctx.career.world;
    const uid = w.club?.userTeamId;
    if (!w.club || !uid || ctx.career.season.ended) return;
    for (const e of judgePromisesMut(w, uid, false)) {
      ctx.post(promiseDraft(w, e));
      if (e.outcome === "broken") {
        const r = w.club.depth!.requests.filter((x) => x.playerId === e.playerId && x.kind === "brokenPromise" && x.status === "open").at(-1);
        if (r) ctx.post(requestDraft(w, r));
      }
    }
  },
  onMatchResult(_world, fixture, ctx) {
    const c = ctx.career;
    const w = c.world;
    const uid = w.club?.userTeamId;
    if (!w.club || !uid || !fixture.result || (fixture.home !== uid && fixture.away !== uid)) return;
    const lineup = fixture.home === uid ? fixture.result.lineups.home : fixture.result.lineups.away;
    selectionMoraleMut(w, uid, lineup, (id) => c.stats[id]?.form);
  },
  onSeasonEnd(_world, _season, ctx) {
    const w = ctx.career.world;
    const uid = w.club?.userTeamId;
    if (!w.club || !uid) return;
    for (const e of judgePromisesMut(w, uid, true)) ctx.post(promiseDraft(w, e));
  },
  onSeasonStart(_world, _season, ctx) {
    const w = ctx.career.world;
    if (!w.club?.userTeamId) return;
    depthOf(w.club).lastLineup = [];
    postIntake(ctx, w, ctx.date);
  },
  onAnswer(_world, item, answer, ctx) {
    if (!item.key.startsWith("depth.request.")) return;
    const id = item.params.requestId;
    if (typeof id === "string") answerRequestMut(ctx.career.world, id, answer as PlayerRequestAnswer, ctx.date);
  },
};
