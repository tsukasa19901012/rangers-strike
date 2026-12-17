import type { GameAction } from "../types/actions";
import type { GameState } from "../types/game";

/**
 * `player|resolve_effect_choice|カード|名前|effectId:トークン` の、カードではない選択肢のトークン（deck_top・to_command など）を、
 * 選んだ側の選択ウィンドウのボタンと同じ言葉にする（client-core text/labels.ts の VALUE_LABELS・EFFECT_VALUE_LABELS）。
 * ログの文は「相手の「オメデトロフィー」の効果 → 選択：山札の下」。相手の選んだ選択肢は、ルール上も相手に分かること
 * （山札の上と下のどちらに戻したか、どちらのモードを選んだか）なので、そのまま出す。見たカードの名前はトークンに含まれない。
 */
const OPTION_LABELS: Record<string, string> = {
  accept: "使う",
  use: "使う",
  confirm: "決定",
  rush: "ラッシュエリアに出す",
  battle: "バトルエリアに出す",
  take_damage: "1点ダメージを受ける",
  order_done: "この順で戻す",
  order_reset: "選び直す",
  xg6_done: "選ぶのを終える",
  deck_top: "山札の上",
  deck_bottom: "山札の下",
  to_command: "コマンドゾーンに置く",
  place_in_power: "パワーゾーンに置く",
  draw: "ドローする",
  hold: "ホールドする",
  destroy: "撃破する",
  release: "リリースする",
  shuffle: "シャッフルする",
  reveal: "山札の上をオモテにする",
  reveal_top: "山札の上をオモテにする",
  faceup: "オモテにする",
  exile: "ゲームから除外",
  bp: "BP",
  power_cost: "必要パワーの数字",
  number: "ナンバーの数字",
  deck_own: "自軍の山札",
  deck_enemy: "敵軍の山札",
  search: "山札から探して手札に加える",
  scry: "山札の上を見て上か下に戻す",
  add_feature: "特徴「仮面ライダー」を追加",
  discard_to_deck_bottom: "捨札のSユニットを山札の下に戻す",
  sp_1_2: "SユニットをSP1/2にする",
  sp_1_4: "SユニットをSP1/4にする",
  sp_1_5: "SユニットをSP1/5にする",
  air_battle: "航空機のMユニットとバトル",
  discard_to_command: "捨札の改造人間をコマンドゾーンへ",
  command_rush: "コマンドの改造人間をラッシュエリアへ",
  vehicle_without_ride: "ビークルをライドなしでバトルエリアへ",
  draw_return: "1枚ドローし、1枚を山札の上に戻す",
  mirror_cost: "ミラーライダーの必要パワーを減らす",
  deck_to_command: "山札の上をコマンドゾーンへ",
  accel_waive: "加速ユニットの追加条件をなくす",
  gavan_rush: "「宇宙刑事ギャバン」をラッシュ",
  sharivan_rush: "「宇宙刑事シャリバン」をラッシュ",
  shaider_rush: "「宇宙刑事シャイダー」をラッシュ",
  add_red: "特徴「レッド」を追加",
  add_blue: "特徴「ブルー」を追加",
  hibiki_rush: "「仮面ライダー響鬼」をラッシュ",
  reveal_draw: "敵軍山札の上をオモテにする",
};

/** 効果によって意味が変わるトークン: effectId → トークン → ボタンの言葉。 */
const EFFECT_OPTION_LABELS: Record<string, Record<string, string>> = {
  xg5_007_gogo_change: { release: "リリース状態で置く", discard: "捨札にする" },
  xg1_076_decadriver: { mode_1: "「仮面ライダーディケイド」をラッシュ", mode_2: "ディケイドライバーのカードをパワーゾーンへ" },
  xg7054_ooo_driver: { mode1_rush: "オーズドライバーのカードをラッシュ", mode2_cost: "次のカードの必要パワーを3減らす" },
  sx010_movie_war_mode: { deck_bottom: "山札の下に戻す" },
  bk1_belt_mode: { release: "Sユニットを1体リリース", rush: "カードをラッシュエリアに出す" },
  xg2_owner_zone: { command: "コマンドゾーン", power: "パワーゾーン" },
  xg3026_shoulder: { xg3026_damage: "1点ダメージを受ける", xg3026_hold: "リリース状態のコマンドをすべてホールド" },
  xg5_019_double_screw: { damage: "1点ダメージを受ける", return_commands: "リリース状態のコマンドをすべて手札に戻す" },
  xg7036_declare: { sp_1_2: "SP1/2を宣言", cross1: "クロス1を宣言" },
  rs566_ultima_storm_order: { commands_first: "コマンドから先に山札に戻す", units_first: "ユニットから先に山札に戻す" },
  rs580_hunger_pile: { pile_1: "束1を山札にする", pile_2: "束2を山札にする" },
  // 必要パワー「－」の追加条件を使うか（rules/effectRush.ts EFFECT_RUSH_PAY_MODE・rules/castoff.ts）。
  effect_rush_pay_mode: { zord_down: "追加条件を使う（必要パワー0）", pay_power: "追加条件を使わない" },
  rider_pass_pay_mode: { zord_down: "追加条件を使う（必要パワー0）", pay_power: "追加条件を使わない" },
  rider_pass_destination: { command: "コマンドゾーンへ", discard: "捨札へ" },
  castoff_pay_mode: { zord_down: "追加条件を使う（必要パワー0）", pay_power: "追加条件を使わない" },
};

/** 選んだ選択肢（カードではないもの）のボタンの言葉。分からないトークン（内部の印や、カードの ID）は null。 */
export function choiceOptionLabel(effectId: string, token: string): string | null {
  // 効果の ID そのものの選択肢は、その効果を使うかの確認（RS-389・RS-475 など）。
  return EFFECT_OPTION_LABELS[effectId]?.[token] ?? OPTION_LABELS[token] ?? (token === effectId ? "使う" : null);
}

/** ログの行の後ろにつける印（`…|opt=effectId:トークン`。core/applyAction.ts noteChosenEffectOption が付ける）。 */
export const CHOSEN_OPTION_PREFIX = "opt=";

/** `opt=effectId:トークン` → 「→ 選択：山札の下」。印でなければ null。 */
export function chosenOptionNotice(part: string | undefined): string | null {
  if (!part?.startsWith(CHOSEN_OPTION_PREFIX)) return null;
  const body = part.slice(CHOSEN_OPTION_PREFIX.length);
  const colon = body.lastIndexOf(":");
  const label = colon > 0 ? choiceOptionLabel(body.slice(0, colon), body.slice(colon + 1)) : null;
  return label ? `→ 選択：${label}` : null;
}

/** 選択肢のトークン（英小文字・数字・_）。カードの ID（RS-046-15・テストの TST-OP:dk0）はこの形にならない。 */
const OPTION_TOKEN = /^[a-z][a-z0-9_]*$/;

/**
 * 効果の選択でカードではない選択肢（山札の上・下、モードなど）を選んだら、その選択の行（`player|resolve_effect_choice|…`）の
 * 後ろに `|opt=effectId:トークン` を足す（formatGameLog が「→ 選択：山札の下」にする）。選んだ側だけでなく相手のログ・
 * リプレイにも出る（対人戦の伏せ字は view/viewFor.ts redactNewLogLines。トークンにカードの名前・番号は入らない）。
 * 行に足せない（カードの付かない `player|resolve_effect_choice|deck_top` だけの）ときは、その行を効果のカード付きの行にする。
 */
export function noteChosenEffectOption(before: GameState, after: GameState, action: GameAction): GameState {
  if (action.type !== "resolve_effect_choice") return after;
  const pending = before.pendingEffectChoice;
  const token = action.instanceId;
  if (!pending || pending.playerId !== action.playerId || !OPTION_TOKEN.test(token) || !pending.validInstanceIds.includes(token)) return after;
  if (!choiceOptionLabel(pending.effectId, token)) return after;
  const mark = `${CHOSEN_OPTION_PREFIX}${pending.effectId}:${token}`;
  const start = before.log.length;
  const head = `${action.playerId}|resolve_effect_choice|`;
  const lines = after.log.slice(start);
  const own = (line: string) => line.startsWith(head) && line.split("|").length >= 4;
  let at = lines.findIndex((line) => own(line) && line.split("|")[2] === pending.sourceCardId);
  if (at < 0) at = lines.findIndex(own);
  const log = [...after.log];
  if (at >= 0) {
    const line = lines[at]!;
    const parts = line.split("|");
    log[start + at] = parts.length >= 5 ? `${line}|${mark}` : `${line}||${mark}`;
  } else {
    const name = after.definitions[pending.sourceCardId]?.name ?? pending.sourceCardId;
    const entry = `${action.playerId}|resolve_effect_choice|${pending.sourceCardId}|${name}|${pending.effectId}|${mark}`;
    const bare = lines.findIndex((line) => line.startsWith(head));
    if (bare >= 0) log[start + bare] = entry;
    else log.splice(start, 0, entry);
  }
  return { ...after, log };
}
