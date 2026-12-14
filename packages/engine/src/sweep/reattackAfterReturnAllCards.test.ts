/**
 * 全ユニットの横展開: アタックしたあと効果でバトルエリアからラッシュエリアに戻ったユニットは、もう一度バトルエリアに出れば
 * アタックでき、合法手に出たアタックは applyAction でも通る（2026-12-14 報告: RK-203 ファイズAF【アクセルモード】で戻ったあと
 * アタックできなかった。rules/turnModifiers.ts refreshUnitsReturnedToRush。個別の確認は src/reattackAfterReturn.test.ts）。
 *
 * 進め方: そのユニットだけを自軍ラッシュエリアに置き、バトルエリアに出して BP500 の敵軍ユニットにアタックする。
 * バトルエリアに残ったら、効果で戻ったときと同じ後処理（refreshUnitsReturnedToRush）でラッシュエリアに戻し、
 * 自軍コマンドをリリースし直して（ホールドしないと出られないユニットのため）もう一度出す。
 * 1回目に出られない・アタックできないユニット（出る条件・アタックできない※等）と、1回目のアタックのあとバトルエリアに残らない・
 * 選択が残るユニットは対象外（数だけ確かめる）。
 * ストライクも同じに確かめる（ストライク→戻る→出し直し→もう一度ストライク。RS-440 コメント欄「無限ストライク」・XG1-012 カード評価）。
 */
import { expect, it } from "vitest";
import type { GameAction } from "../types/actions";
import type { GameState } from "../types/game";
import { applyAction } from "../core/applyAction";
import { getLegalActions } from "../core/legalActions";
import { refreshUnitsReturnedToRush } from "../rules/turnModifiers";
import { deckCards, inst, releasedCat, resolveAll, st, sUnit } from "../cardSpec/RK1-001-021.helpers";
import { allFieldCards } from "./effectBoard";

const E500 = sUnit("SPEC-E500", { bp: 500, powerCost: 1, sp: undefined });
const CATS = ["WB", "MA", "OT", "ET", "DA"] as const;

function payAll(s: GameState): GameState {
  for (let i = 0; i < 4 && s.pendingCommandPayment; i += 1) {
    const p = s.pendingCommandPayment;
    const r = applyAction(s, { type: "resolve_command_payment", playerId: p.playerId, commandInstanceIds: p.validInstanceIds.slice(0, p.totalNeeded) });
    if (!r.ok) return s;
    s = r.state;
  }
  return s;
}

/** move_to_battle（ホールドが要るなら battle_entry の支払い）で出す。出られなければ null。 */
function enter(s: GameState, id: string): GameState | null {
  const acts = getLegalActions(s);
  const a =
    acts.find((x) => x.type === "move_to_battle" && x.instanceId === id) ??
    acts.find((x) => x.type === "initiate_command_payment" && x.kind === "battle_entry" && x.sourceInstanceId === id);
  if (!a) return null;
  const r = applyAction(s, a);
  return r.ok ? resolveAll(payAll(r.state)) : null;
}

const attacksOf = (s: GameState, id: string) =>
  getLegalActions(s).filter((a): a is Extract<GameAction, { type: "battle" }> => a.type === "battle" && a.attackerInstanceId === id);

it("アタックしたあと効果でラッシュエリアに戻ったユニットは、出し直せばまたアタックでき、そのアタックは通る（全ユニット）", async () => {
  const problems: string[] = [];
  let checked = 0;
  for (const d of allFieldCards) {
    if (d.type !== "unit") continue;
    // カード 1 枚ごとに処理を返す（vitest の onTaskUpdate の時間切れを避ける）。
    await new Promise((resolve) => setImmediate(resolve));
    const id = `${d.id}:u`;
    const cat = CATS.find((c) => c === d.category) ?? "WB";
    let s: GameState | null = st(
      {
        player1: { rush: [inst(d.id, "u")], command: releasedCat(cat, 5), deck: deckCards(8) },
        player2: { battle: ["a", "b", "c", "d"].map((t) => inst("SPEC-E500", t)), deck: deckCards(8, "e") },
      },
      [E500],
    );
    s = enter(s, id);
    const first = s && attacksOf(s, id).find((a) => a.defenderInstanceId === "SPEC-E500:a");
    if (!s || !first) continue;
    const r1 = applyAction(s, first);
    if (!r1.ok) {
      problems.push(`${d.id} ${d.name}: 1回目のアタックが断られた (${r1.error})`);
      continue;
    }
    s = resolveAll(r1.state);
    const p1 = s.players.player1;
    const card = p1.battle.find((c) => c.instanceId === id);
    if (!card || s.pendingEffectChoice || s.pendingBattle || s.pendingCommandPayment) continue;
    // 効果で戻ったとき（applyAction の後処理）と同じに、ラッシュエリアへ移して記録を消す。
    const moved: GameState = {
      ...s,
      players: {
        ...s.players,
        player1: {
          ...p1,
          battle: p1.battle.filter((c) => c !== card),
          rush: [...p1.rush, card],
          command: p1.command.map((c) => ({ ...c, commandHeld: false })),
        },
      },
    };
    const t = enter(refreshUnitsReturnedToRush(s, moved), id);
    if (!t) {
      problems.push(`${d.id} ${d.name}: 戻ったあとバトルエリアに出られない`);
      continue;
    }
    const again = attacksOf(t, id);
    if (again.length === 0) problems.push(`${d.id} ${d.name}: 出し直してもアタックできない`);
    for (const a of again) {
      const r = applyAction(t, a);
      if (!r.ok) problems.push(`${d.id} ${d.name}: 合法手のアタック ${a.defenderInstanceId} が断られた (${r.error})`);
    }
    checked += 1;
  }
  expect(problems).toEqual([]);
  expect(checked).toBeGreaterThan(1200);
}, 600_000);

it("ストライクしたあと効果でラッシュエリアに戻ったユニットは、出し直せばまたストライクでき、そのストライクは通る（全ユニット）", async () => {
  const problems: string[] = [];
  let checked = 0;
  for (const d of allFieldCards) {
    if (d.type !== "unit") continue;
    await new Promise((resolve) => setImmediate(resolve));
    const id = `${d.id}:u`;
    const cat = CATS.find((c) => c === d.category) ?? "WB";
    const strikeOf = (s: GameState) => getLegalActions(s).find((a) => a.type === "strike" && a.instanceId === id);
    let s: GameState | null = st(
      { player1: { rush: [inst(d.id, "u")], command: releasedCat(cat, 5), deck: deckCards(8) }, player2: { deck: deckCards(8, "e") } },
      [E500],
    );
    s = enter(s, id);
    const first = s && strikeOf(s);
    if (!s || !first) continue;
    const r1 = applyAction(s, first);
    if (!r1.ok) {
      problems.push(`${d.id} ${d.name}: 1回目のストライクが断られた (${r1.error})`);
      continue;
    }
    s = resolveAll(r1.state);
    const p1 = s.players.player1;
    const card = p1.battle.find((c) => c.instanceId === id);
    // バトルフェイズが終わった（XG5-001【レッドロープ】等）・勝負がついたときは対象外。
    if (!card || s.winner || s.phase !== "battle" || s.pendingEffectChoice || s.pendingCommandPayment || s.pendingDamagePayment) continue;
    // 1回目のストライクのあとは（「アタックとストライクを1度ずつ」でも）もうストライクできない。
    if (strikeOf(s)) problems.push(`${d.id} ${d.name}: 戻る前に2回目のストライクができてしまう`);
    const moved: GameState = {
      ...s,
      players: {
        ...s.players,
        player1: {
          ...p1,
          battle: p1.battle.filter((c) => c !== card),
          rush: [...p1.rush, card],
          command: p1.command.map((c) => ({ ...c, commandHeld: false })),
        },
      },
    };
    const t = enter(refreshUnitsReturnedToRush(s, moved), id);
    if (!t) {
      problems.push(`${d.id} ${d.name}: 戻ったあとバトルエリアに出られない`);
      continue;
    }
    const again = strikeOf(t);
    if (!again) {
      problems.push(`${d.id} ${d.name}: 出し直してもストライクできない`);
      continue;
    }
    const r2 = applyAction(t, again);
    if (!r2.ok) problems.push(`${d.id} ${d.name}: 合法手のストライクが断られた (${r2.error})`);
    checked += 1;
  }
  expect(problems).toEqual([]);
  // 単独で出てストライクできるのは SP を持つユニットだけ（SP が空欄・分数 SP のユニットは対象外）。約200枚。
  expect(checked).toBeGreaterThan(150);
}, 600_000);
