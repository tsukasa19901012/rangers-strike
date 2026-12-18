import { describe, expect, it } from "vitest";
import { fullPlayableCatalog } from "@rangers-strike/cards";
import { applyAction } from "../core/applyAction";
import { getLegalActions } from "../core/legalActions";
import { applyGrantKeyword } from "../dsl/grantKeyword";
import { createTestState, inst, withCostWindow } from "../testing/fixtures";

const defs = Object.fromEntries(fullPlayableCatalog.cards.map((c) => [c.id, c]));

function baseState(overrides: Parameters<typeof createTestState>[0]["player1"]) {
  return createTestState({
    phase: "battle",
    definitions: { ...createTestState().definitions, ...defs },
    player1: overrides,
  });
}

function ctx(sourceCardId: string, effectId: string, selfId?: string) {
  return {
    playerId: "player1" as const,
    phasePlayerId: "player1" as const,
    sourceCardId,
    effectId,
    triggerSourceInstanceId: selfId,
    optional: true,
  };
}

describe("報告カードの能動効果ランタイム", () => {
  it("XG3-066 ライダースラッシュ: 条件を満たす敵 S を選んで撃破するバナーが出る", () => {
    const self = inst("XG3-066", "self");
    // 必要パワー1 の敵 S ユニット（RK-135）を的にする。ナンバー1 の XG3-066 は「アタックされる以外では相手に選ばれない」ので選べない
    // （ユーザー報告 2026-11-25「パトアーマーの効果で選ばれないサソードRFを選ぶことができる」）。
    const enemy = inst("RK-135", "target");
    const sasword = inst("XG3-066", "sasword");
    const state = baseState({ battle: [self] });
    state.players.player2 = { ...state.players.player2, battle: [enemy, sasword] };

    const { state: opened } = applyGrantKeyword(
      state,
      ctx("XG3-066", "raidasurashu", self.instanceId),
      "effect_card::XG3-066::raidasurashu",
    );
    expect(opened.pendingEffectChoice?.effectId).toBe("rider_slash_destroy");
    expect(opened.pendingEffectChoice?.validInstanceIds).toContain(enemy.instanceId);
    expect(opened.pendingEffectChoice?.validInstanceIds).not.toContain(sasword.instanceId);

    const r = applyAction(opened, {
      type: "resolve_effect_choice",
      playerId: "player1",
      instanceId: enemy.instanceId,
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.state.players.player2.battle.some((c) => c.instanceId === enemy.instanceId)).toBe(
      false,
    );
    expect(r.state.players.player2.discard.some((c) => c.instanceId === enemy.instanceId)).toBe(
      true,
    );
  });

  // ユーザー報告 2026-12-08（share TcyzHF9c）: 敵軍バトルエリア2番目の RK-127 カリス（SP1/2）を選べなかった。
  // 分数 SP・※タクスで SP1 になったユニットは、その並びを保っている間「SP1」を持つ。
  function riderSlashTargets(enemy: { battle?: ReturnType<typeof inst>[]; rush?: ReturnType<typeof inst>[] }): string[] {
    const self = inst("XG3-066", "self");
    const state = baseState({ battle: [self] });
    state.players.player2 = { ...state.players.player2, battle: enemy.battle ?? [], rush: enemy.rush ?? [] };
    const { state: opened } = applyGrantKeyword(
      state,
      ctx("XG3-066", "raidasurashu", self.instanceId),
      "effect_card::XG3-066::raidasurashu",
    );
    return opened.pendingEffectChoice?.validInstanceIds ?? [];
  }

  it("XG3-066 ライダースラッシュ: 2番目に並ぶ SP1/2 のカリス（RK-127）は「SP1」を持つので選べる（報告盤面と同じ並び）", () => {
    const ooz = inst("XG6-057", "ooz"); // SP1/2 だが1番目なので並び不成立（必要パワー3）
    const chalice = inst("RK-127", "chalice");
    const luna = inst("XG7-056", "luna");
    const targets = riderSlashTargets({ battle: [ooz, chalice, luna] });
    expect(targets).toContain(chalice.instanceId);
    expect(targets).not.toContain(ooz.instanceId);
    expect(targets).not.toContain(luna.instanceId);
  });

  it("XG3-066 ライダースラッシュ: SP1/2 でも並びが成立していない（1番目・ラッシュエリア）なら選べない", () => {
    expect(riderSlashTargets({ battle: [inst("RK-127", "first")] })).toEqual([]);
    expect(riderSlashTargets({ rush: [inst("RK-127", "rush")] })).toEqual([]);
  });

  it("XG3-066 ライダースラッシュ: ※タクスMA（2番目の RS-458）の次に並ぶ MA の S ユニットは「SP1」を得ているので選べる。並びが崩れていれば選べない", () => {
    const filler = inst("RK-104", "filler"); // 必要パワー4・SP なし
    const taxis = inst("RS-458", "taxis");
    const next = inst("PR-023", "next"); // MA・SP なし・必要パワー3+
    expect(riderSlashTargets({ battle: [filler, taxis, next] })).toEqual([next.instanceId]);
    expect(riderSlashTargets({ battle: [taxis, next, filler] })).toEqual([]);
  });

  it("XG2-066 ライダーキック: パワー1/2/3 が揃うと1枚捨てて自身が SP1", () => {
    const self = inst("XG2-066", "self");
    const p1 = inst("XG3-066", "p1"); // powerCost 7- → digit 7, 使わない
    const state = baseState({
      battle: [self],
      power: [
        { ...inst("RK-135", "pw1") }, // powerCost 1
        { ...inst("XG3-062", "pw2") }, // 後述、powerCost 2 相当を用意できない場合は下で調整
      ],
    });
    // powerCost 1/2/3 を確実に用意（catalog 依存を避け、定義を直接注入）
    state.definitions = {
      ...state.definitions,
      "TST-PW1": { ...defs["RK-135"], id: "TST-PW1", powerCost: 1 },
      "TST-PW2": { ...defs["RK-135"], id: "TST-PW2", powerCost: 2 },
      "TST-PW3": { ...defs["RK-135"], id: "TST-PW3", powerCost: 3 },
    } as typeof state.definitions;
    state.players.player1 = {
      ...state.players.player1,
      power: [inst("TST-PW1", "pw1"), inst("TST-PW2", "pw2"), inst("TST-PW3", "pw3")],
    };

    const { state: opened } = applyGrantKeyword(
      state,
      ctx("XG2-066", "raidakiku", self.instanceId),
      "effect_card::XG2-066::raidakiku",
    );
    expect(opened.pendingEffectChoice?.effectId).toBe("rider_kick_discard_power_sp1");

    const pick = opened.pendingEffectChoice!.validInstanceIds[0]!;
    const r = applyAction(opened, {
      type: "resolve_effect_choice",
      playerId: "player1",
      instanceId: pick,
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const selfAfter = r.state.players.player1.battle.find((c) => c.instanceId === self.instanceId);
    expect(selfAfter?.spOverride).toBe(1);
    expect(r.state.players.player1.power.length).toBe(2);
  });

  it("XG3-062 ライダーキック: パワー1/2/3 が揃うと敵 S をパワー送り（自軍は対象外）", () => {
    const self = inst("XG3-062", "self");
    const enemy = inst("RK-135", "enemyS");
    const ally = inst("RK-135", "allyS");
    // 「アタックされる以外では相手に選ばれない」敵軍 S ユニットは選べない（ユーザー報告 2026-11-25）
    const sasword = inst("XG3-066", "sasword");
    const state = baseState({ battle: [self, ally] });
    state.definitions = {
      ...state.definitions,
      "TST-PW1": { ...defs["RK-135"], id: "TST-PW1", powerCost: 1 },
      "TST-PW2": { ...defs["RK-135"], id: "TST-PW2", powerCost: 2 },
      "TST-PW3": { ...defs["RK-135"], id: "TST-PW3", powerCost: 3 },
    } as typeof state.definitions;
    state.players.player1 = {
      ...state.players.player1,
      power: [inst("TST-PW1", "pw1"), inst("TST-PW2", "pw2"), inst("TST-PW3", "pw3")],
    };
    state.players.player2 = { ...state.players.player2, battle: [enemy, sasword] };

    const { state: opened } = applyGrantKeyword(
      state,
      ctx("XG3-062", "raidakiku", self.instanceId),
      "effect_card::XG3-062::raidakiku",
    );
    expect(opened.pendingEffectChoice?.effectId).toBe("rider_kick_send_power");
    // 自軍ユニットは選択肢に含まれない
    expect(opened.pendingEffectChoice?.validInstanceIds).toContain(enemy.instanceId);
    expect(opened.pendingEffectChoice?.validInstanceIds).not.toContain(ally.instanceId);
    expect(opened.pendingEffectChoice?.validInstanceIds).not.toContain(sasword.instanceId);

    const r = applyAction(opened, {
      type: "resolve_effect_choice",
      playerId: "player1",
      instanceId: enemy.instanceId,
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.state.players.player2.power.some((c) => c.instanceId === enemy.instanceId)).toBe(true);
  });

  it("RK-135 潜行捜索: 数字宣言で山札下を公開し、一致すると手札へ", () => {
    const self = inst("RK-135", "self");
    // 山札の下（末尾）に powerCost 1 のカードを置く
    const bottom = inst("RK-135", "bottom"); // powerCost 1
    const state = baseState({
      battle: [self],
      deck: [inst("XG3-066", "d0"), bottom],
    });

    const { state: opened } = applyGrantKeyword(
      state,
      ctx("RK-135", "fx_unknown_e6bd9c", self.instanceId),
      "rk_fx::RK-135::fx_unknown_e6bd9c",
    );
    expect(opened.pendingEffectChoice?.kind).toBe("declare_number");
    expect(opened.pendingEffectChoice?.effectId).toBe("senko_sosa_declare");

    const r = applyAction(opened, {
      type: "resolve_effect_choice",
      playerId: "player1",
      instanceId: "1",
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.state.players.player1.hand.some((c) => c.instanceId === bottom.instanceId)).toBe(true);
    // オモテにしたカードは両プレイヤーに見える公開情報として記録される（UI が表示する）。
    expect(r.state.lastReveal).toMatchObject({
      playerId: "player1",
      ownerId: "player1",
      sourceCardId: "RK-135",
      effectLabel: "潜行捜索",
      from: "deck_bottom",
      declaredNumber: 1,
      matched: true,
      cards: [{ instanceId: bottom.instanceId, cardId: "RK-135", destination: "hand" }],
    });
    expect(r.state.lastReveal?.seq).toBe((opened.lastReveal?.seq ?? 0) + 1);
  });

  // 2026-12-18 横展開（RS-460 花忍者ランで「100」を宣言しても反映されなかった件）: 宣言できる数字が 12 までだった。
  // 選択肢は 0・1〜50・999（2026-12-18 ユーザー指定）。必要パワー13（RM-016 スターピース）・25（XP-021）のカードもあるので、その数字を宣言して当てられる。
  for (const [cardId, cost] of [["RM-016", 13], ["XP-021", 25]] as const) {
    it(`RK-135 潜行捜索: 「${cost}」を宣言でき、山札の下が必要パワー${cost}（${cardId}）なら手札へ`, () => {
      const self = inst("RK-135", "self");
      const bottom = inst(cardId, "bottom");
      const state = baseState({ battle: [self], deck: [inst("XG3-066", "d0"), bottom] });
      const { state: opened } = applyGrantKeyword(
        state,
        ctx("RK-135", "fx_unknown_e6bd9c", self.instanceId),
        "rk_fx::RK-135::fx_unknown_e6bd9c",
      );
      expect(opened.pendingEffectChoice?.validInstanceIds).toEqual(expect.arrayContaining(["0", "13", "25", "50", "999"]));
      const r = applyAction(opened, { type: "resolve_effect_choice", playerId: "player1", instanceId: String(cost) });
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(r.state.players.player1.hand.some((c) => c.instanceId === bottom.instanceId)).toBe(true);
    });
  }

  it("RK-135 潜行捜索: 不一致なら山札の下へ戻る", () => {
    const self = inst("RK-135", "self");
    const bottom = inst("RK-135", "bottom"); // powerCost 1
    const state = baseState({
      battle: [self],
      deck: [inst("XG3-066", "d0"), bottom],
    });
    const { state: opened } = applyGrantKeyword(
      state,
      ctx("RK-135", "fx_unknown_e6bd9c", self.instanceId),
      "rk_fx::RK-135::fx_unknown_e6bd9c",
    );
    const r = applyAction(opened, {
      type: "resolve_effect_choice",
      playerId: "player1",
      instanceId: "5",
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.state.players.player1.hand.some((c) => c.instanceId === bottom.instanceId)).toBe(false);
    // 山札の下に戻す（atwiki/page-632「それ以外なら山札の下に戻す」）。
    expect(r.state.players.player1.deck.at(-1)?.instanceId).toBe(bottom.instanceId);
    expect(r.state.lastReveal).toMatchObject({
      effectLabel: "潜行捜索",
      declaredNumber: 5,
      matched: false,
      cards: [{ instanceId: bottom.instanceId, destination: "deck_bottom" }],
    });
  });

  it("RK-301 エクステンドライダー落とし: ラッシュ配置では発動しない（バトルエリアに出たときのコンビネーション。cardSpec/RK15-295-315.a で照合）", () => {
    // 【エクステンドライダー落とし】は「ライドされている「カブトエクステンダー」からこのビークルがコンビネーションしたとき」（atwiki/page-1388）。
    // コンビネーションはバトルエリアに出たときに起こる（atwiki/page-1388 Q1）ので、ラッシュしただけでは発動しない。
    const kabuto = inst("RK-300", "kabuto");
    const rider = { ...inst("XG3-066", "rider"), mountedOnInstanceId: kabuto.instanceId }; // 加速S
    const gatack = inst("RK-301", "gatack");
    const weakEnemy = inst("RK-135", "weak"); // bp 1000
    const state = createTestState({
      phase: "rush",
      definitions: { ...createTestState().definitions, ...defs },
      player1: {
        hand: [gatack],
        rush: [kabuto, rider],
        power: [
          inst("TST-P1", "p1"),
          inst("TST-P2", "p2"),
          inst("TST-P3", "p3"),
          inst("TST-P4", "p4"),
          inst("TST-P5", "p5"),
        ],
        ...withCostWindow("rush_category"),
      },
    });
    state.players.player2 = { ...state.players.player2, battle: [weakEnemy] };

    const r = applyAction(state, {
      type: "rush",
      playerId: "player1",
      instanceId: gatack.instanceId,
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.state.pendingEffectChoice?.effectId).not.toBe("extend_rider_drop");
    expect(r.state.players.player2.battle.some((c) => c.instanceId === weakEnemy.instanceId)).toBe(true);
  });

  it("RK-301: ライドされていないカブトエクステンダーからは発動しない", () => {
    const kabuto = inst("RK-300", "kabuto"); // ライドされていない
    const gatack = inst("RK-301", "gatack");
    const weakEnemy = inst("RK-135", "weak");
    const state = createTestState({
      phase: "rush",
      definitions: { ...createTestState().definitions, ...defs },
      player1: {
        hand: [gatack],
        rush: [kabuto],
        power: [
          inst("TST-P1", "p1"),
          inst("TST-P2", "p2"),
          inst("TST-P3", "p3"),
          inst("TST-P4", "p4"),
          inst("TST-P5", "p5"),
        ],
        ...withCostWindow("rush_category"),
      },
    });
    state.players.player2 = { ...state.players.player2, battle: [weakEnemy] };
    const r = applyAction(state, {
      type: "rush",
      playerId: "player1",
      instanceId: gatack.instanceId,
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.state.pendingEffectChoice?.effectId).not.toBe("extend_rider_drop");
  });

  it("RK-065 ライダーキック: OTコマンド3ホールドで自身が SP1（effect_hold 経路）", () => {
    const self = inst("RK-065", "self");
    const state = baseState({
      battle: [self],
      command: [
        inst("TST-OP-OT", "c1"),
        inst("TST-OP-OT", "c2"),
        inst("TST-OP-OT", "c3"),
      ],
    });

    const { state: opened } = applyGrantKeyword(
      state,
      ctx("RK-065", "raidakiku", self.instanceId),
      "hold_3_ot_commands_then_sp1",
    );
    expect(opened.pendingEffectChoice?.effectId).toBe("hold_ot_commands_then_sp");
    expect(opened.pendingEffectChoice?.commandAction).toBe("hold");
    expect(opened.pendingEffectChoice?.selectCount).toBe(3);

    let r = applyAction(opened, {
      type: "initiate_command_payment",
      playerId: "player1",
      kind: "effect_hold",
      sourceInstanceId: self.instanceId,
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    r = applyAction(r.state, {
      type: "resolve_command_payment",
      playerId: "player1",
      commandInstanceIds: ["TST-OP-OT:c1", "TST-OP-OT:c2", "TST-OP-OT:c3"],
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const selfAfter = r.state.players.player1.battle.find((c) => c.instanceId === self.instanceId);
    expect(selfAfter?.spOverride).toBe(1);
    expect(r.state.players.player1.command.filter((c) => c.commandHeld).length).toBe(3);
  });

  it("RK-142 最初からクライマックスだぜ: 味方仮面ライダー進入時にパワーの常駐を捨てて SP1", () => {
    const rider = inst("XG3-066", "rider"); // 特徴「仮面ライダー」
    const momotaros = inst("RK-142", "momo"); // パワーゾーンでオモテ向き
    const state = createTestState({
      phase: "battle",
      definitions: { ...createTestState().definitions, ...defs },
      player1: {
        rush: [rider],
        power: [{ ...momotaros, faceDown: false }],
      },
    });

    const r = applyAction(state, {
      type: "move_to_battle",
      playerId: "player1",
      instanceId: rider.instanceId,
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.state.pendingEffectChoice?.effectId).toBe("power_faceup_sp1_grant");

    const r2 = applyAction(r.state, {
      type: "resolve_effect_choice",
      playerId: "player1",
      instanceId: momotaros.instanceId,
    });
    expect(r2.ok).toBe(true);
    if (!r2.ok) return;
    const riderAfter = r2.state.players.player1.battle.find((c) => c.instanceId === rider.instanceId);
    expect(riderAfter?.spOverride).toBe(1);
    expect(r2.state.players.player1.power.some((c) => c.instanceId === momotaros.instanceId)).toBe(
      false,
    );
    expect(r2.state.players.player1.discard.some((c) => c.instanceId === momotaros.instanceId)).toBe(
      true,
    );
  });

  it("XG3-069 カメンライド: ラッシュフェイズに起動でき、パワーの仮面ライダーをラッシュ展開", () => {
    const diend = inst("XG3-069", "diend");
    // 追加条件なしの仮面ライダー(RK-135)は対象、追加条件あり(PK-014 = pc"6+")は対象外。
    const noCond = { ...inst("RK-135", "pw1"), faceDown: false };
    const withCond = { ...inst("PK-014", "pw2"), faceDown: false };
    const state = createTestState({
      phase: "rush",
      definitions: { ...createTestState().definitions, ...defs },
      player1: {
        rush: [diend],
        power: [noCond, withCond],
      },
    });

    const legal = getLegalActions(state);
    const activate = legal.find(
      (a) => a.type === "activate_field_unit_ability" && a.unitInstanceId === diend.instanceId,
    );
    expect(activate, "起動アクションが列挙される").toBeDefined();

    const r = applyAction(state, activate!);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.state.pendingEffectChoice?.effectId).toBe("kamen_ride_deploy");
    // 追加条件を持つ PK-014 は選択肢に含まれない
    expect(r.state.pendingEffectChoice?.validInstanceIds).toContain(noCond.instanceId);
    expect(r.state.pendingEffectChoice?.validInstanceIds).not.toContain(withCond.instanceId);

    // 1枚選んでスキップ → 1枚だけ展開
    const pick = r.state.pendingEffectChoice!.validInstanceIds[0]!;
    const r2 = applyAction(r.state, {
      type: "resolve_effect_choice",
      playerId: "player1",
      instanceId: pick,
    });
    expect(r2.ok).toBe(true);
    if (!r2.ok) return;
    // selectCount 1（対象1枚）なので即確定
    const deployed = r2.state.players.player1.rush.find((c) => c.instanceId === pick);
    expect(deployed).toBeDefined();
    expect(deployed?.tempDiscardAtTurnEnd).toBe(true);
    expect(deployed?.battleActed).toBe(true);
    // 同ラッシュフェイズ中は再起動できない
    expect(
      getLegalActions(r2.state).some(
        (a) => a.type === "activate_field_unit_ability" && a.unitInstanceId === diend.instanceId,
      ),
    ).toBe(false);
  });
});
