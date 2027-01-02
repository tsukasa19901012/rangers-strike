// Test-only: every card × every trigger (engine sweep/allTriggers): when one effect lets the person pick several cards, all of them are
// picked in one window with checks, and 「選択を確定」 sends them (2026-12-24 ユーザー指示「フルブラストアクションのような複数枚選ぶカードは
// 1枚ずつではなく、チェック式で選べた方が楽。」).
//
// 「複数枚を選ぶ」は、画面の判定（app/guiMatch.ts detectCheck）を借りずに、ここで盤面だけから見る: 1枚選んでも、同じカードの選択が、残りの
// 候補のまま開いているもの。1枚ずつのまま残すもの（1枚ごとに別の発動・間に何かが起きる）は、KEEP に理由と一緒に挙げる。
//
// 同じ盤面で、1枚だけ選ぶ窓の題の数が、選ぶ前は「0/1」なことも見る（2026-12-27 に見つけた RK-146 デネブの「1/1」。countProblem）。
import { describe, expect, it } from "vitest";
import { applyAction, getLegalActions, type GameState } from "@rangers-strike/engine";
import { cardsOfPart, runAllWays } from "../../../engine/src/sweep/allTriggers";
import { mk, type Probe, type Tweak } from "../../../engine/src/sweep/effectBoard";
import { all, plainUnits } from "../../../engine/src/sweep/rushBoard";
import { AppController } from "../app/controller";
import { parseSharePayload } from "../app/share";
import { input } from "../input/actions";
import { buildPendingView } from "../view/board";
import { testEngine, testPlatform } from "./engine";

/** 1枚ずつ選ぶままの効果と、その理由。 */
export const KEEP: Record<string, string> = {
  rk201_drag_breath_pick: "RK-201 ドラグブラッカー: 1体目は選ぶだけで、2体目（撃破する S ユニット）の条件は1体目のカテゴリで決まる",
  xg7014_jiruma_majiro: "XG7-014 マジレッド: 1体目を手札に戻してから、戻したユニット以下の BP の1体を撃破する",
};

type Zone = "hand" | "rush" | "battle" | "command" | "power" | "discard" | "deck" | "operation";
const ZONES: Zone[] = ["hand", "rush", "battle", "command", "power", "discard", "deck", "operation"];

function onBoard(s: GameState): Set<string> {
  const ids = new Set<string>();
  for (const p of ["player1", "player2"] as const) for (const z of ZONES) for (const x of s.players[p][z]) {
    ids.add(x.instanceId);
    for (const under of x.stackedCards ?? []) ids.add(under.instanceId);
  }
  return ids;
}

/** 1枚選んでも、同じ人が、同じカードの選択で、残りの候補からもう1枚選べるか。 */
export function asksForMore(s: GameState): boolean {
  const c = s.pendingEffectChoice;
  if (!c || c.deckOrderMeta || c.revealGate) return false;
  const board = onBoard(s);
  const picks = getLegalActions(s).flatMap((a) => (a.type === "resolve_effect_choice" && a.playerId === c.playerId && board.has(a.instanceId) ? [a] : []));
  if (picks.length < 2) return false;
  return picks.slice(0, 4).some((pick) => {
    const r = applyAction(s, pick);
    const n = r.ok ? r.state!.pendingEffectChoice : undefined;
    if (!n || n.playerId !== c.playerId || n.sourceInstanceId !== c.sourceInstanceId || n.sourceCardId !== c.sourceCardId || n.deckOrderMeta) return false;
    const left = n.validInstanceIds.filter((id) => board.has(id));
    return left.length > 0 && left.every((id) => c.validInstanceIds.includes(id) && id !== pick.instanceId);
  });
}

/** 相手が選ぶ選択は、両軍を入れ替えて、人が選ぶ盤面にする（対人戦・CPU が使ったとき）。 */
export function asHuman(s: GameState): GameState {
  if (s.pendingEffectChoice?.playerId !== "player2") return s;
  const { definitions, ...rest } = s;
  return { ...JSON.parse(JSON.stringify(rest).replace(/player([12])/g, (_m, d) => `player${d === "1" ? 2 : 1}`)), definitions };
}

/** 選べるカードを増やす（ふつうの盤面では候補が1枚しかない効果がある）。 */
const pickIds = (n: number, ok: (d: (typeof all)[number]) => boolean) => {
  const names = new Set<string>();
  return all.filter((d) => ok(d) && !names.has(d.name) && !!names.add(d.name)).slice(0, n).map((d) => mk(d.id));
};
const plainIds = new Set(plainUnits.map((d) => d.id));
const small = (d: (typeof all)[number]) => plainIds.has(d.id) && d.size === "S" && (d.bp ?? 0) <= 2000;
const plenty: Tweak = (s) => {
  const [p1, p2] = [s.players.player1, s.players.player2];
  return {
    ...s,
    players: {
      player1: {
        ...p1,
        power: [...p1.power, ...pickIds(3, (d) => d.type === "unit" && !!d.rushAdditionalCondition)],
        discard: [...p1.discard, ...pickIds(3, (d) => d.type === "unit")],
        hand: [...p1.hand, ...pickIds(3, small)],
      },
      player2: { ...p2, battle: [...pickIds(3, small), ...p2.battle], hand: [...p2.hand, ...pickIds(3, small)] },
    },
  };
};

export function multiPickApp(): AppController {
  const app = new AppController({ platform: testPlatform(), viewport: { width: 1280, height: 720 }, cpuDelayFrames: 0, seed: () => 5, gui: true });
  app.dispatch(input.select(3, true));
  return app;
}

type Dialog = NonNullable<NonNullable<ReturnType<AppController["view"]>["gui"]>["dialog"]>;
export const dialogOf = (app: AppController) => app.view().gui?.dialog as Dialog | undefined;
export const tapCard = (app: AppController, d: Dialog, i: number) => app.dispatch(input.select(d.moreLeft + i, true));
export const pressButton = (app: AppController, d: Dialog, i: number) => app.dispatch(input.select(d.moreLeft + d.cards.length + d.moreRight + d.buttonOffset + i, true));
export const marked = (d: Dialog) => d.cards.filter((x) => x.checked || x.order).map((x) => x.instanceId);

/** 1枚チェックしても何も送らず、もう一度押すと外れるか。だめなら理由。 */
export function checkProblem(app: AppController, state: GameState): string | undefined {
  app.startSharedMatch(parseSharePayload({ v: 1, cpuLevel: 1, state })!);
  const before = dialogOf(app);
  if (!before) return "窓が開かない";
  const i = before.cards.findIndex((x) => x.actionable);
  if (i < 0) return "選べるカードがない";
  const start = JSON.stringify(app.session!.state.pendingEffectChoice);
  tapCard(app, before, i);
  const after = dialogOf(app);
  if (JSON.stringify(app.session!.state.pendingEffectChoice) !== start || !after || marked(after).length === 0) return "1枚ずつ（押すとすぐ送る）";
  const j = after.cards.findIndex((x) => x.instanceId === before.cards[i]!.instanceId);
  tapCard(app, after, j);
  return marked(dialogOf(app)!).includes(before.cards[i]!.instanceId) ? "もう一度押しても外れない" : undefined;
}

/**
 * 1枚だけ選ぶ窓（選ぶと閉じる）の題に、選ぶ前から「1/1」と出ていないか。だめならその題。前の段で選んだカードや残りの手番を
 * selectedInstanceIds に持つ窓だけを見る（空なら「0/1」になる）。
 */
export function countProblem(state: GameState): string | undefined {
  const c = state.pendingEffectChoice;
  if (!c?.selectedInstanceIds?.length || c.selectCount !== 1 || c.multiPick) return undefined;
  const title = buildPendingView(testEngine, state)?.title ?? "";
  return /[1-9]\d*\/\d/.test(title) ? title : undefined;
}

export function multiPickWindowsSuite(part: number, parts: number): void {
  describe(`複数枚を選ぶ効果は、どのカードもチェック式の窓（${part + 1}/${parts}）`, () => {
    it("1枚チェックしても送らず、外せる。1枚ずつなのは KEEP のものだけ", async () => {
      const app = multiPickApp();
      const seen = new Set<string>();
      const wrong: string[] = [];
      const kept = new Set<string>();
      const counts = new Set<string>();
      const singles = new Set<string>();
      let windows = 0;
      for (const card of cardsOfPart(part, parts)) {
        await new Promise((r) => setTimeout(r, 0));
        const states: GameState[] = [];
        const look = (s: GameState) => {
          const c = s.pendingEffectChoice;
          if (!c || s.winner) return;
          const single = `${c.sourceCardId} ${c.effectId}`;
          if (c.selectCount === 1 && !c.multiPick && c.selectedInstanceIds?.length && !singles.has(single)) {
            singles.add(single);
            const title = countProblem(s);
            if (title) counts.add(`${single}: ${title}`);
          }
          const key = `${card.id}|${c.effectId}|${c.playerId}|${c.kind}|${c.selectedInstanceIds?.length ?? 0}|${c.selectCount ?? ""}`;
          if (seen.has(key)) return;
          if (!asksForMore(s)) return;
          seen.add(key);
          states.push(s);
        };
        runAllWays(card, "first", plenty, (): Probe => ({ see: look, afterAction: (_b, after) => look(after) }));
        for (const s of states) {
          const c = s.pendingEffectChoice!;
          const problem = checkProblem(app, asHuman(s));
          windows += 1;
          if (!problem) continue;
          if (KEEP[c.effectId]) kept.add(c.effectId);
          else wrong.push(`${card.id} ${card.name} ${c.effectId}（${c.playerId}）: ${problem}`);
        }
      }
      if (process.env.SWEEP_SHOW) console.log("windows", windows, "kept", [...kept].sort().join(" "), "singles", [...singles].sort().join(", "));
      expect(wrong).toEqual([]);
      expect([...counts]).toEqual([]);
      expect(windows).toBeGreaterThan(100 / parts);
    }, 900_000);
  });
}
