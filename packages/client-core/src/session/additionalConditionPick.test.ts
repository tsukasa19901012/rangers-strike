// 追加条件で2枚以上のカードを選ぶラッシュも、素材を選ぶ窓で選ぶ（2026-12-17 の報告「クウガUFをラッシュしようとした際、
// 通常の窓ではなく選択行の一覧が出てくるけど、これはバグ？」）。報告の盤面（app/fixtures/share-sk004-rush-list.json、
// ?s=wNUr6Tq4）は、手札の SK-004 クウガUF の追加条件「自軍常駐置き場のカードを4枚選び捨札にする」の組み合わせが
// 35通りあり、コマンドの支払いが35行の一覧になっていた。
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { getFullPlayableCardById } from "@rangers-strike/cards";
import * as engine from "@rangers-strike/engine";
import type { GameState } from "../engineApi";
import { parseSharePayload } from "../app/share";
import { buildPendingView } from "../view/board";
import { isReplacedByFusionPick } from "../text/labels";
import { testEngine } from "../testing/engine";
import { GameSession } from "./session";

function reportBoard(): GameState {
  const json = JSON.parse(readFileSync(new URL("../app/fixtures/share-sk004-rush-list.json", import.meta.url), "utf8"));
  const state = parseSharePayload(json)!.state as GameState;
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
  walk(state.players);
  return { ...state, definitions };
}

function session(): GameSession {
  const s = new GameSession({ engine: testEngine, humanDeck: "abarenoh", cpuDeck: "dekaranger", seed: 1, cpuLevel: 1, clock: () => 0, initialState: reportBoard() });
  return s;
}

const UF = "SK-004-34";
const RESIDENT = ["XG2-073-42", "RK-104-20", "RK-273-29", "RK-273-28", "XG2-073-40", "RK-272-26", "RK-080-12"];

function choose(s: GameSession, want: (o: { action: engine.GameAction; label: string }) => boolean): void {
  const options = s.humanOptions();
  const index = options.findIndex(want);
  expect(index, options.map((o) => `${o.action.type} ${o.label}`).join("\n")).toBeGreaterThanOrEqual(0);
  expect(s.chooseHuman(index).ok).toBe(true);
}

describe("追加条件で2枚以上を選ぶラッシュの窓（SK-004 クウガUF）", () => {
  it("組み合わせ35行のかわりに、追加条件のカードを選ぶ窓を出す", () => {
    const s = session();
    const forUf = s.humanOptions().filter((o) => JSON.stringify(o.action).includes(UF));
    expect(forUf.map((o) => o.action.type)).toEqual(["pick_fusion_materials"]);
    expect(forUf[0].label).toContain("ラッシュ（追加条件のカードを選ぶ）");
    // CPU（getLegalActions）は今までどおり組み合わせの手のまま。
    const legal = engine.getLegalActions(s.state).filter((a) => JSON.stringify(a).includes(UF));
    expect(legal).toHaveLength(35);
    expect(legal.every((a) => a.type === "initiate_command_payment")).toBe(true);
  });

  it("選べるのは追加条件がそろうカードだけで、4枚そろうと確定でき、選んだ4枚でコマンドの支払いに進む", () => {
    const s = session();
    choose(s, (o) => o.action.type === "pick_fusion_materials");
    const pending = s.state.pendingEffectChoice!;
    expect([...pending.validInstanceIds].sort()).toEqual([...RESIDENT].sort());
    expect(buildPendingView(testEngine, s.state)!.title).toBe("「仮面ライダークウガUF」をラッシュ: 追加条件のカードを選ぶ（0/4枚・追加条件で使うカードを選ぶ）");
    const picked = ["RK-080-12", "XG2-073-40", "RK-272-26", "RK-104-20"];
    for (const id of picked) {
      expect(s.state.pendingEffectChoice!.mayConfirm).toBeUndefined();
      choose(s, (o) => o.action.type === "resolve_effect_choice" && (o.action as { instanceId?: string }).instanceId === id);
    }
    expect(s.state.pendingEffectChoice!.mayConfirm).toBe(true);
    expect(s.state.pendingEffectChoice!.validInstanceIds).toEqual([]);
    expect(buildPendingView(testEngine, s.state)!.title).toContain("（4/4枚・確定できます）");
    choose(s, (o) => o.action.type === "confirm_effect_choice");
    expect(s.state.pendingEffectChoice).toBeUndefined();
    const payment = s.state.pendingCommandPayment!;
    expect(payment.sourceInstanceId).toBe(UF);
    const continuation = JSON.stringify(payment.continuation);
    for (const id of picked) expect(continuation).toContain(id);
    // コマンドを支払うと、選んだ4枚を捨札にしてクウガUFが出る（ほかの3枚は常駐置き場に残る）。
    for (let i = 0; i < 6 && s.state.pendingCommandPayment; i++) {
      const pay = s.humanOptions().find((o) => o.action.type === "resolve_command_payment");
      if (!pay) break;
      choose(s, (o) => o === pay);
    }
    const me = s.state.players.player1;
    expect(me.hand.some((c) => c.instanceId === UF)).toBe(false);
    const discard = me.discard.map((c) => c.instanceId);
    for (const id of picked) expect(discard).toContain(id);
  });

  it("選ぶのをやめると、クウガUFは手札のまま", () => {
    const s = session();
    choose(s, (o) => o.action.type === "pick_fusion_materials");
    choose(s, (o) => o.action.type === "skip_effect_choice");
    expect(s.state.pendingEffectChoice).toBeUndefined();
    expect(s.state.players.player1.hand.some((c) => c.instanceId === UF)).toBe(true);
  });
});

describe("追加条件のカードを選ぶ窓が置き換える行（横展開: XG6-032 巨大邪神14）", () => {
  it("合体ユニットでないカードは、2枚以上を選ぶ組み合わせの行だけを窓に置き換え、パワーで払う行とゾードラッシュ準備は残す", () => {
    const state = {
      players: { player1: { hand: [{ cardId: "XG6-032", instanceId: "XG6-032:z" }] }, player2: { hand: [] } },
      definitions: { "XG6-032": { id: "XG6-032", text: "【ラッシュ】……" } },
    } as unknown as GameState;
    const base = { type: "initiate_command_payment", kind: "category_use", playerId: "player1", sourceInstanceId: "XG6-032:z" };
    const combo = (ids: string[]) => ({ ...base, zordMaterialInstanceIds: ids }) as unknown as engine.GameAction;
    const plain = base as unknown as engine.GameAction;
    const setup = { type: "begin_zord_setup", playerId: "player1", zordInstanceId: "XG6-032:z" } as unknown as engine.GameAction;
    const pick = { type: "pick_fusion_materials", playerId: "player1", instanceId: "XG6-032:z" } as unknown as engine.GameAction;
    const legal = [combo(["a", "b", "c", "d"]), combo(["a", "b", "c", "e"]), plain, setup, pick];
    expect(legal.map((a) => isReplacedByFusionPick(a, legal, state))).toEqual([true, true, false, false, false]);
    // 合体ユニット（「合体―」の行がある）は、今まで通りそのカードの行をすべて窓に置き換える。
    const fused = { ...state, definitions: { "XG6-032": { id: "XG6-032", text: "合体―「A」＋「B」" } } } as unknown as GameState;
    expect(legal.map((a) => isReplacedByFusionPick(a, legal, fused))).toEqual([true, true, true, true, false]);
  });
});
