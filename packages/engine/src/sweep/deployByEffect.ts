/**
 * 手札のユニットを、効果でラッシュエリアに・効果で直接バトルエリアに出す（どちらもラッシュ。R-RUSH-02）道具と、
 * 「ラッシュしたとき」の効果の対象がそろった盤面。onRushDeclarationAllCards.test.ts と onRushInBattleAreaAllCards.test.ts で使う。
 */
import type { CardDefinition } from "@rangers-strike/cards";
import type { GameState } from "../types/game";
import { updatePlayer } from "../core/helpers";
import { finalizeEffectRush } from "../events/emitUnitRushed";
import { CHOICE_RESOLVERS } from "../rules/xg7/xg7Registry";
import { allFieldCards, type ChoicePolicy, drive, type DriveResult, enrichBoard, guarded, mk, type Probe, type Tweak } from "./effectBoard";
import { buildRushBoard } from "./rushBoard";

/** 手札のユニットを効果で出す（同じ盤面・同じ操作で、出し方だけが違う）。 */
export type DeployWay = "効果" | "効果・バトルエリア";
export const DEPLOY: Record<DeployWay, string> = { 効果: "tst_deploy_rush", "効果・バトルエリア": "tst_deploy_battle" };
for (const [way, effectId] of Object.entries(DEPLOY)) {
  CHOICE_RESOLVERS[effectId] = (state, _playerId, instanceId) => {
    const p1 = state.players.player1;
    const card = p1.hand.find((c) => c.instanceId === instanceId)!;
    const zone = way === "効果" ? "rush" : "battle";
    const placed: GameState = { ...state, pendingEffectChoice: undefined, ...updatePlayer(state, "player1", { ...p1, hand: p1.hand.filter((c) => c !== card), [zone]: [...p1[zone], card] }) };
    // バトルエリアに直接出たユニットは、アクションの後処理が拾う（core/applyAction.ts settleEffectRushes）。
    const out = zone === "rush" ? finalizeEffectRush(placed, "player1", [instanceId], "player1") : { state: placed, logs: [] };
    return { state: { ...out.state, log: [...out.state.log, ...out.logs] }, log: `player1|${effectId}` };
  };
}
export function checkDeploy(unit: CardDefinition, way: DeployWay, tweak: Tweak, probe: Probe, policy: ChoicePolicy = "first"): DriveResult {
  return guarded(() => {
    const board = tweak(enrichBoard(buildRushBoard(unit, { commands: "operation", extraPower: 2, minimalCommands: true }), "variety"));
    const card = board.players.player1.hand[0]!;
    const start: GameState = {
      ...board,
      pendingEffectChoice: {
        playerId: "player1", phasePlayerId: "player1", sourceCardId: "RS-006", effectId: DEPLOY[way], kind: "select_unit",
        validInstanceIds: [card.instanceId], selectedInstanceIds: [], selectCount: 1, optional: false,
      },
    };
    const out = drive(start, { type: "resolve_effect_choice", playerId: "player1", instanceId: card.instanceId }, card, policy, undefined, probe);
    return { ...out, start: board };
  });
}

const find = (label: string, ok: (d: CardDefinition) => boolean): string => {
  const d = allFieldCards.find(ok);
  if (!d) throw new Error(`盤面に置くカードが無い: ${label}`);
  return d.id;
};
const text = (d: CardDefinition) => (d.text ?? "").normalize("NFKC");
const has = (d: CardDefinition, feature: string) => (d.features ?? []).includes(feature);
const cost = (d: CardDefinition) => Number(/^\d+$/.exec(String(d.powerCost ?? ""))?.[0] ?? 99);
const plain = (d: CardDefinition) => d.type === "unit" && d.size === "S" && !d.rushAdditionalCondition;
const VEHICLE = find("Sビークル", (d) => d.type === "vehicle" && d.size === "S" && cost(d) <= 4);

/** 各カードの効果の対象になるカード（sweep/effectBoard.ts の盤面に無いもの）。 */
const ENEMY_BATTLE = [
  find("レジスト", (d) => plain(d) && /※レジスト/.test(text(d))),
  find("スクラム", (d) => d.type === "unit" && /※スクラム/.test(text(d))),
  find("MA の M", (d) => d.type === "unit" && d.size === "M" && String(d.category) === "MA"),
  find("恐竜の M", (d) => d.type === "unit" && d.size === "M" && has(d, "恐竜")),
  find("カテゴリ2つ", (d) => plain(d) && Array.isArray(d.category) && d.category.length >= 2 && (d.bp ?? 0) <= 9000),
  find("MA の S", (d) => plain(d) && String(d.category) === "MA"),
  find("アタックされない", (d) => plain(d) && /アタックされない/.test(text(d))),
];
const OWN_POWER = [
  "RS-124",
  "XG6-045",
  "RM-043",
  find("M ユニット", (d) => d.type === "unit" && d.size === "M" && cost(d) <= 4),
  find("テディ", (d) => d.name === "テディ"),
  ...["ピンク", "グリーン", "レッド", "ブルー", "イエロー"].map((f) => find(f, (d) => plain(d) && has(d, f) && !d.name.startsWith("ゴーカイ"))),
];
const RIDER = find("ライドする S", (d) => plain(d) && !/選ばれない|レジスト/.test(text(d)));
const MORPH = find("モーフ", (d) => plain(d) && /※モーフ/.test(text(d)));

/** 「ラッシュしたとき」の効果の対象になるカードを足す。 */
export const withOnRushTargets = (unit: CardDefinition): Tweak => (s) => {
  const { player1: p1, player2: p2 } = s.players;
  const car = mk(VEHICLE);
  const down = (id: string) => mk(id, { faceDown: true });
  // RS-367「自軍Sユニットの数が5体以下なら」・RS-384「敵軍コマンドの数が自軍コマンドの数より多ければ」。
  const fewUnits = unit.id === "RS-367";
  const fewCommands = unit.id === "RS-384";
  return {
    ...s,
    players: {
      player1: {
        ...p1,
        rush: fewUnits ? [] : [...p1.rush, mk(VEHICLE)],
        battle: fewUnits ? [] : p1.battle,
        command: fewCommands ? p1.command.slice(0, 1) : p1.command,
        power: [...p1.power, ...OWN_POWER.map((id) => mk(id, { faceDown: false })), down("RS-006")],
      },
      player2: {
        ...p2,
        damage: 1,
        battle: [...p2.battle, ...ENEMY_BATTLE.map((id) => mk(id)), car, mk(RIDER, { mountedOnInstanceId: car.instanceId })],
        command: [...p2.command.slice(0, 3), mk(MORPH, { commandHeld: false })],
        power: [...p2.power, down("RS-007")],
      },
    },
  };
};
