import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { getFullPlayableCardById } from "@rangers-strike/cards";
import * as engine from "@rangers-strike/engine";
import type { GameAction, GameState } from "../engineApi";
import { parseSharePayload } from "./share";

// 2026-12-23 報告（?s=RQFnd6Ad、11ターン目の自軍バトルフェイズ）: ゴーゴーミキサーの【ウォールシュート】で置かれたユニットカードを
// バルパンサーの【パンサークロー】で捨札にするとき、プテラノドンしか選べず、オーズを選べなかった。オーズは【ウォールシュート】の前から
// コマンドゾーンにあり、山札に戻ったあとでまた引かれていた。フィクスチャは、報告の手順をミキサーをバトルエリアに出す直前まで進めたもの
// （乱数も報告のままなので、同じ3枚が置かれる）。
function load(): GameState {
  const json = JSON.parse(readFileSync(new URL("./fixtures/share-mixer-panther-claw.json", import.meta.url), "utf8"));
  const raw = parseSharePayload(json)!.state as GameState;
  const definitions: GameState["definitions"] = {};
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) return value.forEach(walk);
    if (typeof value !== "object" || value === null) return;
    const card = value as { cardId?: unknown };
    if (typeof card.cardId === "string" && !definitions[card.cardId]) {
      const def = getFullPlayableCardById(card.cardId);
      if (def) definitions[card.cardId] = def as never;
    }
    Object.values(value).forEach(walk);
  };
  walk(raw.players);
  return { ...raw, log: raw.log ?? [], definitions };
}

function apply(s: GameState, a: GameAction): GameState {
  const r = engine.applyAction(s, a);
  expect(r.ok, JSON.stringify(a)).toBe(true);
  return (r as { state: GameState }).state;
}

const P1 = "player1" as const;
const ids = (cards: { instanceId: string }[]) => cards.map((c) => c.instanceId);

describe("共有盤面: ミキサーで置き直されたオーズを、バルパンサーで捨札にできる", () => {
  it("オーズとプテラノドンの両方が候補になり、1枚ずつ捨札にできる", () => {
    let s = load();
    expect(ids(s.players.player2.command)).toContain("XG6-055-70");
    s = apply(s, { type: "move_to_battle", playerId: P1, instanceId: "RS-173-5" });
    // オメデトロフィー（自軍の山札の上を見る）の選択を済ませてから、【ウォールシュート】を発動する。
    s = apply(s, { type: "resolve_effect_choice", playerId: P1, instanceId: "deck_top" });
    s = apply(s, { type: "confirm_effect_choice", playerId: P1 });
    expect(ids(s.players.player2.command)).toEqual(["XG6-055-70", "RS-039-55", "RS-026-52"]);
    expect(s.pendingEffectChoice?.sourceCardId).toBe("RS-363");
    // 疾風流超忍法（RS-026）はオペレーションなので選べない。
    expect(s.pendingEffectChoice?.validInstanceIds).toEqual(["XG6-055-70", "RS-039-55"]);
    s = apply(s, { type: "resolve_effect_choice", playerId: P1, instanceId: "XG6-055-70" });
    expect(s.pendingEffectChoice?.validInstanceIds).toEqual(["RS-039-55"]);
    s = apply(s, { type: "resolve_effect_choice", playerId: P1, instanceId: "RS-039-55" });
    expect(ids(s.players.player2.command)).toEqual(["RS-026-52"]);
    expect(ids(s.players.player2.discard)).toEqual(expect.arrayContaining(["XG6-055-70", "RS-039-55"]));
  });
});
