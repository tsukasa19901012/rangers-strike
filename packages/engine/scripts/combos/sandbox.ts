/**
 * 部品だけを置いた盤面で、部品に関わる手だけを深さ優先で試し、目当ての動きが起きる手順を探す。
 * 全手の木は大きすぎるので、部品を指す手・開いている窓への答え・ラッシュフェイズを終える手だけに絞り、同じ盤面は 1 度しか調べない。
 */
import type { CardDefinition } from "@rangers-strike/cards";
import { applyAction } from "../../src/core/applyAction";
import { getActionPlayerId, getLegalActions } from "../../src/core/legalActions";
import { mk } from "../../src/sweep/effectBoard";
import { all, base, buildRushBoard, plainOperations, plainUnits } from "../../src/sweep/rushBoard";
import type { GameAction } from "../../src/types/actions";
import type { CardInstance, GameState, PlayerState } from "../../src/types/game";

export const defs = new Map<string, CardDefinition>(all.map((d) => [d.id, d]));
export type Zone = "deck" | "hand" | "discard" | "power" | "command" | "rush" | "battle" | "operation";

/** 部品のカテゴリを先に数え（同じカテゴリの 2 枚を続けて出せるように）、残りの枠をほかのカテゴリで埋めた 5 つ。 */
function commandCategories(cards: CardInstance[]): string[] {
  const need = cards.flatMap((c) => [...String(defs.get(c.cardId)?.category ?? "").matchAll(/WB|MA|OT|ET|DA/g)].map((m) => m[0])).slice(0, 5);
  const rest = ["WB", "MA", "OT", "ET", "DA"].filter((c) => !need.includes(c));
  return [...need, ...rest, "WB", "MA", "OT", "ET", "DA"].slice(0, 5);
}

/** 部品を置く。場に出す・使う部品のカテゴリに合わせたリリース状態のコマンドと、足りるパワーがある（1 枚だけ部品と同じ名前にならない無地）。 */
export function sandbox(zones: Partial<Record<Zone, CardInstance[]>>, power = 12, matched = true): GameState {
  const command = commandCategories(!matched ? [] : [...(zones.hand ?? []), ...(zones.operation ?? []), ...(zones.rush ?? []).slice(-1)]).map((c) => mk(plainOperations.find((d) => d.category === c)!.id, { commandHeld: false }));
  const filler = (n: number, at: number) => Array.from({ length: n }, (_, i) => mk(plainUnits[(i * 5 + at) % plainUnits.length]!.id));
  const p1 = base.players.player1;
  const p2 = base.players.player2;
  const put = (z: Zone) => zones[z] ?? [];
  const mine: PlayerState = {
    ...p1,
    hand: [...put("hand")],
    power: [...put("power").map((c) => ({ ...c, faceDown: false })), ...filler(power, 0).map((c) => ({ ...c, faceDown: false }))],
    command: [...put("command").map((c) => ({ ...c, commandHeld: false })), ...command].slice(0, 5),
    rush: put("rush"),
    battle: put("battle"),
    discard: put("discard"),
    operation: put("operation"),
    exile: [],
    deck: [...put("deck"), ...filler(12, 3)],
    hasChargedThisTurn: true,
  };
  return {
    ...base,
    turn: 5,
    phase: "rush",
    activePlayer: "player1",
    log: [],
    players: { player1: mine, player2: { ...p2, hand: [], rush: [], command: [], power: filler(4, 1).map((c) => ({ ...c, faceDown: false })), battle: filler(2, 2), discard: [], operation: [], deck: filler(12, 4) } },
  };
}

/** 追加条件の素材。ラッシュの確認（sweep/rushBoard.ts）と同じカードを使い、そのうち 1 枚を x に置き換えられるようにする。 */
export function materialsOf(card: CardDefinition): CardInstance[] {
  try {
    const b = buildRushBoard(card, { commands: "operation", extraPower: 0 });
    return [...b.players.player1.rush, ...b.players.player1.battle];
  } catch {
    return [];
  }
}

const ZONE_LIST = ["hand", "discard", "power", "command", "rush", "battle", "operation", "deck", "exile"] as const;
export function zoneOf(s: GameState, instanceId: string): string | undefined {
  const p = s.players.player1;
  for (const z of ZONE_LIST) {
    const cards = p[z] ?? [];
    if (cards.some((c) => c.instanceId === instanceId)) return z;
    if (cards.some((c) => (c.stackedCards ?? []).some((x) => x.instanceId === instanceId))) return `${z}/stack`;
  }
  return undefined;
}
export const onField = (z?: string) => z === "rush" || z === "battle";

const hash = (s: GameState) => {
  const p = s.players.player1;
  const zones = ZONE_LIST.map((z) => (z === "deck" ? p.deck.length : (p[z] ?? []).map((c) => `${c.instanceId}${c.commandHeld ? "h" : ""}${c.stackedCards?.length ?? ""}`).join(","))).join("|");
  const pending = Object.entries(s).filter(([k, v]) => k.startsWith("pending") && v != null).map(([k, v]) => k + JSON.stringify(v)).join("");
  return `${s.phase}${zones}${s.players.player2.battle.length}${s.players.player2.power.length}${pending}`;
};

/** 部品 part が、step 手目で zone に移った（step 0 は最初の置き場所）。 */
export type Visit = { step: number; zone: string };
export type Found = { steps: GameAction[]; end: GameState; nodes: number };

/**
 * parts（instanceId）に関わる手だけで、done が真になる手順を探す。history は部品ごとの居場所の移り変わり（同じ場所は 1 つに詰める）。
 * ゾーンの外（解決の途中）にいるあいだは、前の場所にいるとみなす。
 */
export function search(start: GameState, parts: string[], done: (history: Visit[][], s: GameState) => boolean, limit = 400): Found | null {
  const seen = new Set<string>();
  let nodes = 0;
  const stack: { s: GameState; steps: GameAction[]; history: Visit[][] }[] = [{ s: start, steps: [], history: parts.map((id) => [{ step: 0, zone: zoneOf(start, id) ?? "-" }]) }];
  while (stack.length > 0 && nodes < limit) {
    const { s, steps, history } = stack.pop()!;
    const actor = getActionPlayerId(s);
    const waiting = Object.entries(s).some(([k, v]) => k.startsWith("pending") && v != null && !(Array.isArray(v) && v.length === 0));
    const legal = getLegalActions(s).filter((a) => a.playerId === actor && !/^cancel_|end_turn/.test(a.type));
    const mentions = (a: GameAction) => {
      const json = JSON.stringify(a);
      return parts.filter((id) => json.includes(`"${id}"`)).length;
    };
    let next: GameAction[];
    if (actor === "player2") next = [legal.find((a) => /^(pass|skip)_/.test(a.type)) ?? legal[0]!].filter(Boolean);
    else if (waiting) {
      const touching = legal.filter((a) => mentions(a) > 0);
      const rest = legal.filter((a) => mentions(a) === 0);
      // 部品を選ぶ手を先に、残りは種類ごとに 2 通りまで
      const kinds = new Map<string, number>();
      next = [...touching.slice(0, 8), ...rest.filter((a) => (kinds.set(a.type, (kinds.get(a.type) ?? 0) + 1), kinds.get(a.type)! <= 2))];
    } else next = [...legal.filter((a) => mentions(a) > 0 && !/^(battle|strike)$/.test(a.type)).slice(0, 12), ...(s.phase === "rush" ? legal.filter((a) => a.type === "end_phase") : [])];
    // 後ろから取り出すので、先に試したい手を最後に積む
    for (const action of next.reverse()) {
      const r = applyAction(s, action);
      nodes++;
      if (!r.ok) continue;
      const after = r.state;
      if (after.turn !== start.turn || after.winner) continue;
      const h = history.map((list, i) => {
        const z = zoneOf(after, parts[i]!) ?? "-";
        return z === list[list.length - 1]!.zone || z === "-" ? list : [...list, { step: steps.length + 1, zone: z }];
      });
      if (done(h, after)) return { steps: [...steps, action], end: after, nodes };
      const key = hash(after) + h.map((l) => l.map((v) => v.zone).join(">")).join("|");
      if (seen.has(key)) continue;
      seen.add(key);
      stack.push({ s: after, steps: [...steps, action], history: h });
    }
  }
  return null;
}

/** 部品に合わせたコマンドの盤面で試し、だめなら 5 カテゴリ 1 つずつの盤面でも試す（ほかのカテゴリを払う効果のため）。 */
export function searchZones(zones: Partial<Record<Zone, CardInstance[]>>, parts: string[], done: (history: Visit[][], s: GameState) => boolean, limit = 400): Found | null {
  const first = sandbox(zones);
  const found = search(first, parts, done, limit);
  if (found) return found;
  const cats = (s: GameState) => s.players.player1.command.map((c) => defs.get(c.cardId)?.category).sort().join();
  const second = sandbox(zones, 12, false);
  return cats(first) === cats(second) ? null : search(second, parts, done, limit);
}
