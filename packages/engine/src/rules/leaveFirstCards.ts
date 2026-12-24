/**
 * 「（場のユニットを）捨札にする・手札に戻す・パワーゾーン／コマンドゾーンに置く。そうしたとき、…」の効果の選択の表。
 *
 * ここに書いた選択は、解決する前に、離れるユニットの「その場に留まる」効果・チェイス等を先に聞き、1体でも場に残ったら「そうしたとき」
 * 以降を行わない（仕組みと根拠は rules/leaveHoldState.ts、全カードでの確認は sweep/thenAfterLeaveAllCards.test.ts）。
 * 「撃破する。そうしたとき」は場に残っても続くので書かない。
 */
import type { GameAction } from "../types/actions";
import { COMMAND_ZONE_MAX, type GameState, type HeldLeaveUnit, type PendingEffectChoice, type PendingLeave, type PlayerId } from "../types/game";
import { opponent } from "../core/helpers";
import { finishHououOwnStep, HOUOU_TORNADO_EFFECT_ID } from "./hououTornado";
import { heldUnit, registerLeaveFirst, type LeaveFirstSpec } from "./leaveHoldState";
import { APOLLO_EFFECT_ID } from "./rk/rk5UnitEffects";
import { PUT_ON_RF_EFFECT_ID } from "./rk/rk9UnitEffects";
import { GOKA_EFFECT_ID } from "./rk/rk11UnitEffects";
import { PEGASUS_EFFECT_ID } from "./rk/rk13UnitEffects";
import { FANG_EFFECT_ID } from "./rk/rk16UnitEffects";
import { close, proceed } from "./rm/rm1Effects";

type Side = "own" | "enemy";
type Zone = PendingLeave["toZone"];

const closeChoice = (state: GameState, pending: PendingEffectChoice): GameState => proceed(close(state, state.pendingEffectChoice!), pending);
const picked = (action: GameAction): string | undefined => (action.type === "resolve_effect_choice" ? action.instanceId : undefined);
const sideOf = (pending: PendingEffectChoice, side: Side): PlayerId => (side === "own" ? pending.playerId : opponent(pending.playerId));

/** ids の全部（場にいなければ対象の選択ではないので null）。 */
function all(state: GameState, ownerId: PlayerId, ids: string[], toZone: Zone, powerDamage = false): HeldLeaveUnit[] | null {
  const units = ids.map((id) => heldUnit(state, ownerId, id, toZone));
  return units.length > 0 && units.every((u) => !!u) ? units.map((u) => (powerDamage ? { ...u!, powerDamage } : u!)) : null;
}

/** 選んだ1体が離れる。 */
function one(side: Side, toZone: Zone | "command_or_discard", powerDamage = false): LeaveFirstSpec {
  return {
    units: (state, pending, action) => {
      const id = picked(action);
      const ownerId = sideOf(pending, side);
      const to: Zone = toZone !== "command_or_discard" ? toZone : state.players[ownerId].command.length < COMMAND_ZONE_MAX ? "command" : "discard";
      return id ? all(state, ownerId, [id], to, powerDamage) : null;
    },
  };
}

/** 選択を開いたカード自身が離れる（確認だけの選択）。 */
const self = (toZone: Zone): LeaveFirstSpec => ({
  units: (state, pending, action) => (action.type === "confirm_effect_choice" && pending.sourceInstanceId ? all(state, pending.playerId, [pending.sourceInstanceId], toZone) : null),
});

/** count 体を1体ずつ選び、最後の1体を選んだところでまとめて離れる。before は先に選んだもの。 */
const several = (count: number, toZone: Zone, before: (pending: PendingEffectChoice) => string[] | undefined): LeaveFirstSpec => ({
  units: (state, pending, action) => {
    const id = picked(action);
    const ids = id ? [...(before(pending) ?? []), id] : [];
    return ids.length === count ? all(state, pending.playerId, ids, toZone) : null;
  },
});

// 自軍ユニットを離す
registerLeaveFirst(APOLLO_EFFECT_ID, one("own", "discard")); // RK-099 アポロガイスト
registerLeaveFirst(PUT_ON_RF_EFFECT_ID, one("own", "hand")); // RK-174 プットオン
registerLeaveFirst(GOKA_EFFECT_ID, one("own", "discard")); // RK-226 仮面ライダー歌舞鬼
registerLeaveFirst("rm037_shudan_kaijin", one("own", "discard")); // RM-037 凱聖ゲルドリング
for (const category of ["wb", "et", "ma", "da", "ot"]) registerLeaveFirst(`on_rush_send_rush_${category}_to_power_sp1`, one("own", "power")); // RS-266・268・269 フラッシュマン
registerLeaveFirst("xg1_031_dorudoru", one("own", "hand")); // XG1-031 ゴーオンレッド
registerLeaveFirst("xg1_032_hoho_dan", one("own", "hand")); // XG1-032 ゲキレッド
registerLeaveFirst("xg2_053_wrong_hero", one("own", "discard")); // XG2-053 仮面ライダータイガ
registerLeaveFirst("xg2_073_egao_no_tame", one("own", "hand")); // XG2-073・XP-009 仮面ライダークウガ
registerLeaveFirst("xg3076_kakusei", one("own", "discard")); // XG3-076 仮面ライダーアギト
registerLeaveFirst("sx009_baton_touch", one("own", "discard")); // SX-009 ゴセイレッド×ゴーカイレッド
registerLeaveFirst("xg6011_radial_bomber", self("power")); // XG6-011 タイタンボーイ

// 自軍ユニットを2体離す（1体でも残れば続きは行わない）
registerLeaveFirst("super_drill", {
  units: (state, pending, action) => (pending.kind === "select_unit" && pending.unitDestination === "discard" ? several(2, "discard", (p) => p.selectedInstanceIds).units(state, pending, action) : null),
}); // RS-316 爆竜カルノリュータス
registerLeaveFirst("boru", several(2, "discard", (p) => p.selectedInstanceIds)); // RS-616 クライマー
registerLeaveFirst("rs519_bride_female", several(2, "discard", (p) => p.selectedInstanceIds)); // RS-519 インフェルシアの花嫁
registerLeaveFirst("tag_bold_rs519_female", several(2, "discard", (p) => p.tagMeta?.picked)); // RS-519 の太字部分をほかのタッグの常駐で使う
registerLeaveFirst("xg2_071_dimension_shoot", several(2, "power", (p) => (p.xg2Meta as { picked?: string[] } | undefined)?.picked)); // XG2-071 仮面ライダーディエンド

// RS-609・XP-002 戦士の魂『自軍ラッシュエリアのSユニットを1体コマンドゾーンに送るか捨札にする』（行き先を選ぶ選択。コマンドゾーンが5枚なら選ばず捨札）
const destination = (picked: (pending: PendingEffectChoice) => string | undefined): LeaveFirstSpec => ({
  units: (state, pending, action) => {
    const id = picked(pending);
    const to = action.type === "resolve_effect_choice" ? action.instanceId : undefined;
    return id && (to === "command" || to === "discard") ? all(state, pending.playerId, [id], to) : null;
  },
});
const fullCommandDiscard: LeaveFirstSpec = {
  units: (state, pending, action) => (state.players[pending.playerId].command.length >= COMMAND_ZONE_MAX ? one("own", "discard").units(state, pending, action) : null),
};
registerLeaveFirst("rs609_soul_cost", fullCommandDiscard);
registerLeaveFirst("rs609_soul_cost_destination", destination((p) => p.set9aMeta?.first));
registerLeaveFirst("tag_bold_rs609", fullCommandDiscard);
registerLeaveFirst("tag_bold_rs609_destination", destination((p) => p.tagMeta?.picked?.[0]));

// 戻した数だけ続きが起きる: 残ったユニットは数えない
registerLeaveFirst(PEGASUS_EFFECT_ID, {
  units: (state, pending, action) => {
    const before = pending.selectedInstanceIds ?? [];
    if (action.type === "confirm_effect_choice") return all(state, pending.playerId, before, "hand");
    const id = picked(action);
    return id && pending.validInstanceIds.every((v) => v === id) ? all(state, pending.playerId, [...before, id], "hand") : null;
  },
  handlesPassed: (passed) => passed.length > 0,
  onFail: ({ state, pending, passed, dispatch }) => {
    if (passed.length === 0) return closeChoice(state, pending);
    const result = dispatch(
      { ...state, pendingEffectChoice: { ...pending, selectedInstanceIds: passed, validInstanceIds: [], optional: false, mayConfirm: true } },
      { type: "confirm_effect_choice", playerId: pending.playerId },
    );
    return result.ok ? result.state : closeChoice(state, pending);
  },
}); // RK-273 仮面ライダークウガRP
registerLeaveFirst(HOUOU_TORNADO_EFFECT_ID, {
  ...one("own", "hand"),
  onFail: ({ state, pending, stayed }) => {
    // 残った1体は選び終えた数に入る（上限が1つ減る）。戻した数には入らない。
    const limit = (pending.selectCount ?? 1) - 1;
    const rest = pending.validInstanceIds.filter((id) => !stayed.includes(id) && state.players[pending.playerId].rush.some((c) => c.instanceId === id));
    const next: PendingEffectChoice = { ...pending, selectCount: limit, validInstanceIds: rest };
    return (pending.processedInstanceIds?.length ?? 0) < limit && rest.length > 0 ? { ...state, pendingEffectChoice: next } : finishHououOwnStep(state, next);
  },
}); // RS-209 ホウオウレンジャー

// 敵軍ユニットを離す
registerLeaveFirst(FANG_EFFECT_ID, one("enemy", "command_or_discard")); // RK-318 仮面ライダーイクサSM
registerLeaveFirst("sx007_sky_dynamic", one("enemy", "power", true)); // SX-007 スーパーゴセイレッド
registerLeaveFirst("xg2_036_drill_battle", one("enemy", "power", true)); // XG2-036 トラシンケンオー
registerLeaveFirst("xg3038_yariika", one("enemy", "hand")); // XG3-038 イカダイカイオー
registerLeaveFirst("xg5_077_sonic_target", one("enemy", "power", true)); // XG5-077 仮面ライダーキバーラ
registerLeaveFirst("xg7014_jiruma_majiro", one("enemy", "hand")); // XG7-014 マジレッド
