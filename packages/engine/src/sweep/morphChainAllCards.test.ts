/**
 * モーフが続く場合（1回のラッシュに複数のモーフが反応し、先のモーフで出たユニットの効果の選択・窓が開いている間に次のモーフが待っている）
 * の全カード確認（R-KW-MORPH-03・R-REPL-04）。
 *
 * 2026-12-18 報告（?s=FApoZxeN）: モーフで出た XG6-057 ラトラーター【トラクロー】の対象選び・その後のクウガUF【凄まじき戦士】の窓が、
 * 次のモーフの順番の選択で上書きされて消えていた。ここでは次の 2 通りを全部確かめる。
 *
 * 1. 実在のモーフ持ち全部: そのカードと、特徴が完全一致するモーフ持ち（無ければ同じカード）を敵軍（player2）のラッシュエリアに 2 体・3 体置き、
 *    特徴が完全一致するオモテ向きのユニットのカードをパワーゾーンに置く。
 * 2. モーフで出る全ユニット（「これをラッシュしたとき」を持つユニット全部）: そのユニットと特徴が完全一致するモーフ持ちを 2 体置き、
 *    置き換え先にそのユニットのカードを 2 枚置く。
 *
 * どちらも自軍（player1）がユニットを 1 体ラッシュし、合法手だけで最後まで進める（置き換え先は必ず選ぶ。ほかの選択は first / last / decline）。
 * 見ること:
 * - 途中で止まらない・断られない。
 * - モーフ以外の選択が開いている間は、モーフの順番の選択（select_morph_unit・pass_morph_reaction）が合法手に出ない（先に答える）。
 * - 開いたモーフ以外の選択は、選ぶ人が答えるまで消えない（次のモーフに上書きされない）。
 * - 終わったとき、まだ場にいて置き換え先も残っているモーフ持ちが、置き換えずに残っていない（モーフが続く）。
 */
import type { CardDefinition } from "@rangers-strike/cards";
import { describe, expect, it } from "vitest";
import { getActionPlayerId, getLegalActions } from "../core/legalActions";
import { applyAction } from "../core/applyAction";
import type { GameAction } from "../types/actions";
import type { CardInstance, GameState, PendingEffectChoice } from "../types/game";
import { openMorphReactionWindow } from "../keywords/morphReaction";
import { cardHasKeyword } from "../keywords/cardKeywords";
import { listPlaceableMorphReplacementCandidates, featuresExactlyMatch } from "../keywords/morph";
import { rushFromHandOnly } from "../rules/rushFromHandOnly";
import { allEffectUnits, hasEnterBattleTrigger, hasOnRushTrigger, mk, ownTurnBoard, type ChoicePolicy } from "./effectBoard";
import { plainUnits } from "./rushBoard";

const MORPH_TEXT = "※モーフ（敵軍ユニットがモーフ以外でラッシュされたとき、特徴がこのユニットと完全一致するオモテ向きのユニットカードを自軍ゾーンから1枚選び、これと置き換えてもよい）";
const NEVER_PICK = /cancel|end_phase|end_turn/;
const DECLINE = /^skip_|^pass_|decline/;
const POLICIES: ChoicePolicy[] = ["first", "last", "decline"];

const realMorphCards = allEffectUnits.filter((d) => cardHasKeyword({ [d.id]: d }, d.id, "morph") && (d.features ?? []).length > 0);
const sameFeatures = (a: CardDefinition, b: CardDefinition) => featuresExactlyMatch(a.features ?? [], b.features ?? []);

/** ラッシュされる自軍のユニット（効果を持たない S ユニット）。 */
const RUSHED = plainUnits.find((d) => d.size === "S")!;

type Setup = { defs: CardDefinition[]; morphIds: string[]; candidateIds: string[]; zone?: "rush" | "battle" };

/** モーフの途中でモーフ以外の選択が開いた回数（確認が空回りしていないかを見る）。 */
const seen = { interrupts: 0, chains: 0 };

function board(setup: Setup): { s: GameState; rushed: CardInstance; morphs: CardInstance[] } {
  const rushed = mk(RUSHED.id);
  // 自軍（ラッシュした側）に「その場に留まる」効果を持つユニットも置く（モーフで出たユニットの除去で、留まる効果の窓が開く。
  // 2026-12-18 報告 ?s=FApoZxeN）。SK-004 クウガUF（重ねたウラ向きのカード 4 枚）・XG2-042 ディケイドCF（オモテ向きの XG1-077）・
  // XG6-031 ジョーカーアンデッド（捨札 6 枚は ownTurnBoard が置く）。
  const stay = [
    mk("SK-004", { stackedCards: Array.from({ length: 4 }, () => mk(RUSHED.id, { faceDown: true })) }),
    mk("XG2-042"),
    mk("XG6-031"),
  ];
  let s = ownTurnBoard("rush", { rush: [...stay, rushed], power: [mk("XG1-077", { faceDown: false }), ...Array.from({ length: 3 }, () => mk(RUSHED.id, { faceDown: false }))] }, 3);
  const definitions = { ...s.definitions };
  for (const d of setup.defs) definitions[d.id] = d;
  const morphs = setup.morphIds.map((id) => mk(id));
  const p2 = s.players.player2;
  s = {
    ...s,
    definitions,
    players: {
      ...s.players,
      player2: {
        ...p2,
        ...(setup.zone === "battle" ? { battle: [...p2.battle, ...morphs] } : { rush: [...p2.rush, ...morphs] }),
        power: [...p2.power, ...setup.candidateIds.map((id) => mk(id, { faceDown: false }))],
      },
    },
  };
  return { s, rushed, morphs };
}

function choose(s: GameState, actions: GameAction[], policy: ChoicePolicy): GameAction | undefined {
  const choice = s.pendingEffectChoice;
  // モーフの置き換え先は必ず選ぶ（モーフを続けるため）
  if (choice?.effectId === "morph_replacement") return actions.find((a) => !DECLINE.test(a.type)) ?? actions[0];
  if (actions.some((a) => a.type === "select_morph_unit")) return actions.find((a) => a.type === "select_morph_unit");
  if (s.pendingBattleEntry) return actions.find((a) => a.type === "pass_battle_entry") ?? actions[0];
  // 効果の選択でない窓（カウンター等）は見送る
  if (!choice) return actions.find((a) => DECLINE.test(a.type)) ?? actions[0];
  const use = actions.filter((a) => !DECLINE.test(a.type));
  if (policy === "decline") return actions.find((a) => /^skip_effect/.test(a.type)) ?? use[0] ?? actions[0];
  if (policy === "last") return use[use.length - 1] ?? actions[actions.length - 1];
  return use[0] ?? actions[0];
}

const pendingKeys = (s: GameState) =>
  Object.entries(s)
    .filter(([k, v]) => k.startsWith("pending") && v != null && !(Array.isArray(v) && v.length === 0))
    .map(([k]) => k);
const choiceKey = (c: PendingEffectChoice | undefined) => (c ? `${c.effectId}|${c.playerId}|${c.sourceInstanceId ?? ""}` : "");
/** モーフの途中（次のモーフが待っている）で、モーフ以外の選択が開いている。 */
const isInterrupt = (s: GameState) =>
  (!!s.pendingMorph || !!s.deferredMorphContinuation) && !!s.pendingEffectChoice && s.pendingEffectChoice.effectId !== "morph_replacement";

/** モーフの窓を開き、最後まで進めて見つけた問題を返す。 */
function runChain(label: string, setup: Setup, policy: ChoicePolicy): string[] {
  const problems: string[] = [];
  try {
    const { s: s0, rushed, morphs } = board(setup);
    // バトルエリアに出るのにコマンドのホールドが要るユニット（RK-209 等）は、払えなければモーフの置き換え先にならない（keywords/morph.ts）
    if (morphs.every((m) => listPlaceableMorphReplacementCandidates(s0, "player2", m).length === 0)) return [];
    let s = openMorphReactionWindow(s0, "player1", rushed.instanceId, "player1");
    if (!s.pendingMorph && s.pendingEffectChoice?.effectId !== "morph_replacement") return [`${label}: モーフの窓が開かない`];
    let swaps = 0;
    // 一度でも場を離れた（置き換えた・効果で捨札等になった）モーフ持ち。置き換えで戻ってきても、そのモーフは済んでいる。
    const left = new Set<string>();
    const noteLeft = (st: GameState) => {
      const field = new Set([...st.players.player2.rush, ...st.players.player2.battle].map((c) => c.instanceId));
      for (const m of morphs) if (!field.has(m.instanceId)) left.add(m.instanceId);
    };
    let interrupted = false;
    seen.chains += 1;
    for (let step = 0; step < 150; step++) {
      if (pendingKeys(s).length === 0 && !s.deferredMorphContinuation) break;
      const actor = getActionPlayerId(s);
      const actions = getLegalActions(s).filter((a) => a.playerId === actor && !NEVER_PICK.test(a.type));
      if (isInterrupt(s) && getLegalActions(s).some((a) => a.type === "select_morph_unit" || a.type === "pass_morph_reaction")) {
        problems.push(`${label} ${policy}: ${s.pendingEffectChoice!.effectId} が開いている間にモーフの順番の選択が出る`);
        break;
      }
      if (isInterrupt(s) && !interrupted) {
        interrupted = true;
        seen.interrupts += 1;
      }
      const next = choose(s, actions, policy);
      if (!next) {
        problems.push(`${label} ${policy}: 止まった（${pendingKeys(s).join(",")}、${actor} の合法手なし）`);
        break;
      }
      const r = applyAction(s, next);
      if (!r.ok) {
        problems.push(`${label} ${policy}: ${next.type} を断られた（${r.error}）`);
        break;
      }
      const after = r.state!;
      // 開いていたモーフ以外の選択が、それを選ぶ人の手でなく消えた（次のモーフに上書きされた）
      if (isInterrupt(s) && next.playerId !== s.pendingEffectChoice!.playerId && choiceKey(after.pendingEffectChoice) !== choiceKey(s.pendingEffectChoice)) {
        problems.push(`${label} ${policy}: ${s.pendingEffectChoice!.effectId} が ${next.type} で消えた`);
      }
      swaps += after.log.slice(s.log.length).filter((l) => /\|morph_swap\|/.test(l)).length;
      noteLeft(after);
      s = after;
      if (step === 149) problems.push(`${label} ${policy}: 150 手で終わらない（${pendingKeys(s).join(",")}）`);
    }
    if (s.winner) return problems;
    // まだ場にいて置き換え先もあるのに、置き換えずに残ったモーフ持ち
    const p2 = s.players.player2;
    for (const m of morphs) {
      const onField = [...p2.rush, ...p2.battle].find((c) => c.instanceId === m.instanceId);
      if (!onField || left.has(m.instanceId)) continue;
      if (listPlaceableMorphReplacementCandidates(s, "player2", onField).length === 0) continue;
      problems.push(`${label} ${policy}: ${m.cardId} が置き換えずに残った（置き換え ${swaps} 回）`);
    }
  } catch (e) {
    problems.push(`${label} ${policy}: throw ${String(e).slice(0, 200)}`);
  }
  return problems;
}

const TIMEOUT = 300_000;
const breathe = () => new Promise((resolve) => setImmediate(resolve));

describe("モーフが続く場合（R-KW-MORPH-03）: 実在のモーフ持ち全部", () => {
  it(`モーフ持ち ${realMorphCards.length} 枚それぞれで、2 体・3 体のモーフが続く（置き換え先は特徴が完全一致するユニット全部を順に）`, async () => {
    const problems: string[] = [];
    let checked = 0;
    for (const m of realMorphCards) {
      const family = realMorphCards.filter((d) => d.id !== m.id && sameFeatures(d, m));
      const units = allEffectUnits.filter((d) => sameFeatures(d, m) && !rushFromHandOnly(d.id));
      for (const count of [2, 3]) {
        const morphIds = [m.id, ...Array.from({ length: count - 1 }, (_, i) => (family[i] ?? m).id)];
        // 置き換え先: 特徴が完全一致するユニットのカード 1 種類を、モーフの数だけ（どのユニットもモーフが待っている間に出る）
        for (const x of units) {
          const candidateIds = Array.from({ length: count }, () => x.id);
          for (const policy of POLICIES) problems.push(...runChain(`${m.id}×${count}→${x.id}`, { defs: [], morphIds, candidateIds }, policy));
          checked += 1;
        }
      }
      await breathe();
    }
    expect(problems.slice(0, 40)).toEqual([]);
    expect(checked).toBeGreaterThan(100);
  }, TIMEOUT);
});

function morphFor(u: CardDefinition): CardDefinition {
  return {
    id: `SWEEP-MORPH-${u.id}`,
    name: "モーフ持ち（確認用）",
    type: "unit",
    size: "S",
    bp: 1000,
    powerCost: 1,
    category: u.category,
    features: [...(u.features ?? [])],
    text: MORPH_TEXT,
  } as CardDefinition;
}

describe("モーフが続く場合（R-KW-MORPH-03）: モーフで出る全ユニット", () => {
  const usable = (d: CardDefinition) => (d.features ?? []).length > 0 && !rushFromHandOnly(d.id);
  const onRush = allEffectUnits.filter((d) => hasOnRushTrigger(d) && usable(d));
  const onBattle = allEffectUnits.filter((d) => hasEnterBattleTrigger(d) && usable(d));
  const run = async (targets: CardDefinition[], zone: "rush" | "battle") => {
    const problems: string[] = [];
    for (const u of targets) {
      const morph = morphFor(u);
      for (const policy of POLICIES) {
        for (const count of [2, 3]) {
          const ids = Array.from({ length: count }, () => morph.id);
          problems.push(...runChain(`${u.id}@${zone}×${count}`, { defs: [morph], morphIds: ids, candidateIds: ids.map(() => u.id), zone }, policy));
        }
      }
      await breathe();
    }
    return problems;
  };

  it(`「これをラッシュしたとき」のユニット ${onRush.length} 枚を、ラッシュエリアの 2 体・3 体のモーフで続けて出す`, async () => {
    expect((await run(onRush, "rush")).slice(0, 40)).toEqual([]);
  }, TIMEOUT);

  it(`「バトルエリアに出たとき」のユニット ${onBattle.length} 枚を、バトルエリアの 2 体・3 体のモーフで続けて出す`, async () => {
    expect((await run(onBattle, "battle")).slice(0, 40)).toEqual([]);
  }, TIMEOUT);

  it("モーフの途中でモーフ以外の選択が開く場面を十分な数見た", () => {
    console.log(`morph chain sweep: ${seen.chains} chains, ${seen.interrupts} with a choice opened during the morph`);
    expect(seen.interrupts).toBeGreaterThan(50);
  });
});

