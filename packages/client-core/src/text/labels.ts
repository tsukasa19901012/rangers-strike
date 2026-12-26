// Japanese labels for phases, players and engine actions. Labels are derived
// generically from the action payload so new engine action types still get a
// readable (if plain) label without a UI change.
import type { GameAction, GameState, PlayerId } from "../engineApi";
import { effectChoiceButton } from "./choiceButtons";
import { zoneSendButton } from "./zoneSend";

type PendingChoice = NonNullable<GameState["pendingEffectChoice"]>;

export const PHASE_LABELS: Record<string, string> = {
  start: "スタート",
  charge: "チャージ",
  rush: "ラッシュ",
  battle: "バトル",
  end: "エンド",
};

export const PLAYER_LABELS: Record<PlayerId, string> = {
  player1: "あなた",
  player2: "CPU",
};

export const ACTION_LABELS: Record<string, string> = {
  activate_field_unit_ability: "ユニット能力を起動",
  activate_resident_operation: "常駐オペレーションを起動",
  battle_dance_retreat: "バトルダンス撤退",
  battle: "アタック",
  begin_zord_setup: "ゾードラッシュ準備",
  bonus_draw: "追加ドロー",
  cancel_command_payment: "支払いをやめる",
  cancel_wing_hold: "ウイングのホールドをやめる",
  cancel_zord_setup: "ゾードラッシュをやめる",
  charge_command: "コマンドにチャージ",
  charge_power: "パワーにチャージ",
  confirm_denji_reveal: "公開を確認",
  confirm_effect_choice: "選択を確定",
  confirm_shiron_reveal: "公開を確認",
  draw: "ドロー",
  end_phase: "フェイズ終了",
  five_tech_intercept: "ファイブテクノロジー",
  hidora_egg: "ヒドラー兵の卵を発動する",
  hold_for_wing: "ウイングのためホールド",
  initiate_command_payment: "コマンドを支払って使う",
  mount_ride: "ライドしてバトルへ",
  move_to_battle: "バトルエリアへ進入",
  pass_battle_entry: "進入を終える",
  pass_battle_reaction: "反応しない",
  pass_chase: "チェイスしない",
  pass_leave_reaction: "反応しない",
  pass_morph_reaction: "モーフしない",
  pass_register: "レジストしない",
  pass_rush_reaction: "反応しない",
  pass_strike_reaction: "反応しない",
  play_counter: "カウンター",
  play_operation: "オペレーション",
  release_start_commands: "コマンドをリリース",
  resolve_chase: "チェイス",
  resolve_command_payment: "ホールドして支払う",
  resolve_damage_payment: "ダメージで裏返す",
  pick_fusion_materials: "ラッシュ（合体の素材を選ぶ）",
  resolve_effect_choice: "選ぶ",
  resolve_ride_off_choice: "ライドオフ選択",
  resolve_ruin_survey: "遺跡調査",
  resolve_seabed_draw: "海底ドロー",
  resolve_zord_setup: "ゾード素材を選ぶ",
  return_all_battle_to_rush: "バトルエリアをラッシュへ戻す",
  rush: "ラッシュ",
  select_morph_unit: "モーフするユニット",
  self_rush_from_zone: "自身をラッシュ",
  shiron_light: "発動する",
  skip_bonus_draw: "追加ドローしない",
  skip_effect_choice: "選ばない",
  strike: "ストライク",
  use_juu_kun_do: "ジュウクンドー",
  use_magi_ticket: "マジチケット",
  use_plasma_energy: "プラズマエネルギー",
  use_register: "レジスト",
  use_super_shield: "スーパーシールド",
};

/**
 * Log-only entries ("player|kind") the engine's formatGameLog leaves as they are and no
 * action has a label for. Without these the log showed the raw kind (「あなた: command_payment_cancel」).
 */
const LOG_LABELS: Record<string, string> = {
  attack_hold_choice: "アタック時にホールドするコマンドの数を選ぶ",
  attack_reveal_swaps: "アタックでオモテにする山札の上に割り込む（【ワープ】・【超忍法・分身魔球】）",
  command_payment: "カウンターのコマンドを支払う",
  counter_reveal_swaps: "カウンターでオモテにする山札の上に割り込む（【ワープ】・【超忍法・分身魔球】）",
  command_payment_cancel: "コマンドの支払いをやめた",
  damage_payment: "ダメージを支払った",
  machine_empire_choice: "アタックされたときの選択へ（【不滅のマシン帝国】・【ディオネを守る壁】）",
  super_ninpo_lion_dance: "【超忍法・舞獅子】を発動",
  third_eye_window: "「第三の眼」で無効にするかの選択へ",
  turn_ending_effects: "ターン終了時の効果を処理",
  zord_setup_cancel: "ゾードラッシュをやめた",
  zord_setup_step: "ゾード素材を選んだ",
  // Choices opened when a unit attacks or is attacked, before the battle (core/applyAction.ts).
  rk177_hypnotic_wave: "【催眠音波】（蜂女）の選択へ",
  rs470_charge_instead: "【花の星獣】（ギンガット）の選択へ",
  rk188_agent_choice: "アタックされたときの選択へ（【地空人のエージェント】）",
  rm062_lina_stick_choice: "アタックされたときの選択へ（【リーナステッキ】）",
  xg1e_attacked_choice: "アタックされたときの選択へ（【人質と脅迫】・【瞬間移動】）",
  xg4033_freezing_dagger_choice: "アタックするときの選択へ（【フリージングダガー】）",
  xg4073_water_heart_choice: "アタックされたときの選択へ（【水の心の戦士】）",
  xg5_attacked_choice: "アタックされたときの選択へ（【捨て身の一撃】）",
  xg7055_cyclone_gale_choice: "アタックされたときの選択へ（【神出鬼没の疾風】）",
  xp016_red_eye_choice: "アタックされたときの選択へ（【赤い瞳に宿るもの】）",
};

const FIELD_LABELS: Record<string, string> = {
  zone: "ゾーン",
  // use_magi_ticket の counter: コマンドゾーンのカウンターをマジチケットで使う（RS-325）。
  counter: "カウンターとして",
  kind: "種類",
  destination: "行き先",
  position: "位置",
  number: "数字",
  branch: "分岐",
  rideOff: "降りる",
  prismSubstitute: "プリズム代用",
  raiaDiscard: "コマンドから捨札にして使う",
};

/** バトル進入のためにコマンドを支払う手（initiate_command_payment の battle_entry）の名前（利用者の依頼 2026-12-22）。 */
export const BATTLE_ENTRY_PAYMENT_LABEL = "コマンドを支払ってバトルエリアに進入";

/** カードのポップアップでまとめる動詞の名前。バトル進入の支払いは「コマンドを支払って使う」と分けて出す。 */
export function actionVerbLabel(action: GameAction): string {
  if (action.type === "initiate_command_payment" && action.kind === "battle_entry") return BATTLE_ENTRY_PAYMENT_LABEL;
  return ACTION_LABELS[action.type] ?? action.type;
}

const VALUE_LABELS: Record<string, string> = {
  hand: "手札",
  command: "コマンド",
  power: "パワー",
  discard: "捨札",
  deck_top: "山札の上",
  deck_bottom: "山札の下",
  top: "上",
  bottom: "下",
  battle_entry: "バトル進入",
  category_use: "カテゴリ",
  mothership_hold: "母艦",
  effect_hold: "効果",
  // Reaction windows open at the same time (simultaneous_order): which one resolves first.
  pendingLeave: "場を離れたユニットへの反応を先に処理",
  pendingStrike: "ストライクへの反応を先に処理",
  pendingBattle: "アタックへの反応を先に処理",
  pendingRush: "ラッシュへの反応を先に処理",
  super_radar: "超電子レーダーを先に処理",
  // Option tokens the engine offers in resolve_effect_choice (branches and confirmations).
  accept: "使う",
  use: "使う",
  confirm: "決定",
  draw: "ドローする",
  hold: "ホールドする",
  destroy: "撃破する",
  release: "リリースする",
  shuffle: "シャッフルする",
  reveal: "山札の上をオモテにする",
  reveal_top: "山札の上をオモテにする",
  faceup: "オモテにする",
  exile: "ゲームから除外",
  return: "ラッシュエリアに戻す",
  place_in_power: "パワーゾーンに置く",
  to_command: "コマンドゾーンに置く",
  attack: "アタック",
  strike: "ストライク",
  bp: "BP",
  power_cost: "必要パワーの数字",
  number: "ナンバーの数字",
  deck_own: "自軍の山札",
  deck_enemy: "敵軍の山札",
  search: "山札から探して手札に加える",
  rush: "カードをラッシュエリアに出す",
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
  recruit_abaredo_on_destroy: "「アバレッド」を出す効果を先に処理",
  xg6_done: "選ぶのを終える",
  // 「好きな順で山札の下に戻す」（engine rules/deckOrder.ts）
  order_done: "この順で戻す",
  order_reset: "選び直す",
  plasma_done: "撃破するのを終える",
  __none__: "発動しない",
  __set9a_done__: "選ぶのを終える",
  mothership: "母艦で支払う",
  material: "素材で支払う",
};

/** Tokens whose meaning depends on the card: effectId -> token -> label. */
const EFFECT_VALUE_LABELS: Record<string, Record<string, string>> = {
  bk1_belt_mode: { release: "Sユニットを1体リリース", rush: "カードをラッシュエリアに出す" },
  xg1_004_red_rubeamchi_area: { rush: "ラッシュエリアに出す", battle: "バトルエリアに出す" },
  xg2_owner_zone: { command: "コマンドゾーン", power: "パワーゾーン" },
  xg3026_shoulder: { xg3026_damage: "1点ダメージを受ける", xg3026_hold: "リリース状態のコマンドをすべてホールド" },
  xg5_019_double_screw: { damage: "1点ダメージを受ける", return_commands: "リリース状態のコマンドをすべて手札に戻す" },
  xg7036_declare: { sp_1_2: "SP1/2を宣言", cross1: "クロス1を宣言" },
  // SX-008 超・電王トリロジーをプリズムパワーで使ったとき、どのカテゴリのコマンドのかわりにしたか。
  sx008_trilogy_category: { WB: "WB：敵軍Sユニットを除外", OT: "OT：自軍SユニットをSP1", MA: "MA：3枚ドロー" },
  rs462_opponent_destroy_or_penalty: { take_damage: "1点ダメージを受ける" },
  xg5_007_gogo_change: { release: "リリース状態で置く", discard: "捨札にする" },
  // XG4-082【バイオアタック】: 相手は自分の S ユニットを撃破するか、バイオライダーを手札に戻すかを選ぶ。
  xg4082_bio_attack: { return: "バイオライダーを持ち主の手札に戻す" },
  xg1_076_decadriver: { mode_1: "「仮面ライダーディケイド」をラッシュ", mode_2: "ディケイドライバーのカードをパワーゾーンへ" },
  xg7054_ooo_driver: { mode1_rush: "オーズドライバーのカードをラッシュ", mode2_cost: "次のカードの必要パワーを3減らす" },
  sx010_movie_war_mode: { deck_bottom: "山札の下に戻す" },
  // RS-566【アルティマストーム】: 山札に戻す順（atwiki/page-1229 Q1）。
  rs566_ultima_storm_order: { commands_first: "コマンドから先に山札に戻す", units_first: "ユニットから先に山札に戻す" },
  // 必要パワー「－」の追加条件を使うか（engine rules/effectRush.ts EFFECT_RUSH_PAY_MODE・rules/castoff.ts）。
  effect_rush_pay_mode: { zord_down: "追加条件を使う（必要パワー0）", pay_power: "追加条件を使わない" },
  rider_pass_pay_mode: { zord_down: "追加条件を使う（必要パワー0）", pay_power: "追加条件を使わない" },
  rider_pass_destination: { command: "コマンドゾーンへ", discard: "捨札へ" },
  castoff_pay_mode: { zord_down: "追加条件を使う（必要パワー0）", pay_power: "追加条件を使わない" },
};

/** Label for an option token (not a card instance) of the pending effect choice. */
function optionLabel(state: GameState, id: string): string | undefined {
  const choice = state.pendingEffectChoice;
  // RS-580【全てを飲み込む飢餓】: 2つの束のどちらを山札にするか（もう1つは捨札）。窓には束1→束2の順でカードが並ぶ。
  if (choice?.deckPiles && (id === "pile_1" || id === "pile_2")) {
    const n = choice.deckPiles[id === "pile_1" ? 0 : 1].length;
    return `${id === "pile_1" ? "束1" : "束2"}（${n}枚）を山札にする`;
  }
  const own = choice ? EFFECT_VALUE_LABELS[choice.effectId]?.[id] : undefined;
  if (own) return own;
  // 見ている山札のカードの持ち主をボタンにも出す（2026-12-02「どちらの山札かわからない」）。XG2-048【レーダーアイ】は
  // お互いの山札の上を順に選ぶので自軍の分も、ほか（RK-270 チャップ・XG1-094 テントウスピアー）は敵軍の山札のとき。
  const owner = choice ? viewedDeckOwner(state, choice) : undefined;
  if (choice && owner && (owner !== choice.playerId || choice.effectId === "xg2_048_radar_place")) {
    const side = owner === choice.playerId ? "自軍" : "敵軍";
    if (id === "deck_top" || id === "deck_bottom") return `${side}山札の${id === "deck_top" ? "上" : "下"}に戻す`;
    if (choice.effectId === "xg1_094_tentou_spear_place" && id === "command") return `${side}コマンドゾーンにホールド状態で置く`;
  }
  if (VALUE_LABELS[id]) return VALUE_LABELS[id];
  // loop_priority: XG1-078 でコピーした RS-497【変身の妨害】の制限（コピー元が場を離れたあと）。
  const copied = /^xg1078_rs497:(.+)$/.exec(id);
  if (copied) return `「${instanceName(state, copied[1] ?? "")}」がコピーした【変身の妨害】の制限`;
  const draws = /^draw:(\d+)$/.exec(id);
  if (draws) return `${draws[1]}枚ドロー`;
  // A lone confirmation named after the effect itself (e.g. "rs384_water_discharge").
  if (choice && (id === choice.effectId || id.endsWith(`_${choice.effectId}`) || (id.length > 4 && choice.effectId.endsWith(id)))) return "使う";
  return undefined;
}

const REVEAL_DESTINATIONS: Record<string, string> = {
  hand: "手札へ",
  deck_top: "山札の上へ",
  deck_bottom: "山札の下へ",
  discard: "捨札へ",
  rush: "ラッシュエリアへ",
  battle: "バトルエリアへ",
  power: "パワーゾーンへ",
  command: "コマンドゾーンへ",
  exile: "ゲームから除外",
  deck_shuffle: "山札に戻した",
  stay: "そのまま",
};

const REVEAL_FROM: Record<string, string> = {
  deck_top: "山札の上",
  deck_bottom: "山札の下",
  deck: "山札",
  hand: "手札",
  power: "パワーゾーン",
  discard: "捨札",
  operation: "常駐置き場",
  stack: "ユニットの下",
};

type RevealNoticeLike = NonNullable<GameState["lastReveal"]>;

/** 「CPUが山札の上から1枚オモテにした（潜行捜索）」: what a reveal notice (GameState.lastReveal) shows. */
export function revealSummary(state: GameState, reveal: RevealNoticeLike, labels: Readonly<Record<PlayerId, string>> = PLAYER_LABELS): string {
  const actor = labels[reveal.playerId] ?? reveal.playerId;
  const mutual = reveal.cards.some((c) => c.ownerId !== undefined && c.ownerId !== reveal.ownerId);
  const owner = mutual ? "お互いの" : reveal.ownerId === reveal.playerId ? "" : `${labels[reveal.ownerId] ?? reveal.ownerId}の`;
  const source = reveal.sourceCardId ? cardName(state, reveal.sourceCardId) : "";
  const label = reveal.effectLabel || source;
  const declared = reveal.declaredNumber !== undefined ? ` 宣言:${reveal.declaredNumber}${reveal.matched === undefined ? "" : reveal.matched ? "（一致）" : "（不一致）"}` : "";
  // ウラ向きだったカードが見えるようになった（engine rules/faceDownReveal.ts）: 「あなたがパワーゾーンのウラ向きのカードを1枚捨札にした」。
  if (reveal.faceDown) {
    const verb = reveal.cards.every((c) => c.destination === "discard") ? "捨札にした" : "オモテにした";
    return `${actor}が${owner}${REVEAL_FROM[reveal.from] ?? reveal.from}のウラ向きのカードを${reveal.cards.length}枚${verb}${label ? `（${label}）` : ""}`;
  }
  // 相手の手札・捨札から選んだカードを見せた（RS-013 シーロンの光・RK-276・RS-594、RS-183・RS-389・RS-475・XG3-049）:
  // 「CPUがあなたの手札から1枚選んだ（シーロンの光）」。
  if ((reveal.from === "hand" || reveal.from === "discard") && reveal.ownerId !== reveal.playerId) return `${actor}が${owner}${REVEAL_FROM[reveal.from]}から${reveal.cards.length}枚選んだ${label ? `（${label}）` : ""}`;
  // 山札の中から選んで見せた（「…を1枚選び、相手に見せてから手札に加える」）: 「CPUが山札から1枚選んで見せた（デネブキャンディー）」。
  const verb = reveal.from === "deck" ? "選んで見せた" : "オモテにした";
  return `${actor}が${owner}${REVEAL_FROM[reveal.from] ?? reveal.from}から${reveal.cards.length}枚${verb}${label ? `（${label}）` : ""}${declared}`;
}

/** Where a revealed card went: 「手札へ」. */
export function revealDestination(destination: string): string {
  return REVEAL_DESTINATIONS[destination] ?? destination;
}

/**
 * Readable fallback for log entries the engine's formatGameLog leaves in the
 * structured "player|action|..." / "phase:a->b" form. Returns null for purely
 * internal markers (e.g. "*_pending") that should not be shown.
 */
export function humanizeLogEntry(entry: string, state: GameState, labels: Readonly<Record<PlayerId, string>> = PLAYER_LABELS): string | null {
  const phase = /^phase:(\w+)->(\w+)$/.exec(entry);
  if (phase) return `── ${PHASE_LABELS[phase[2]!] ?? phase[2]}フェイズ ──`;
  if (!entry.includes("|")) return entry;
  const [player, action, ...rest] = entry.split("|");
  if (!action || /_pending(_|$)/.test(action)) return null;
  const who = labels[player as PlayerId] ?? player;
  // 対人戦: the server played on for a player whose time ran out (engine match.ts TIMEOUT_LOG_KIND); the 3rd loses.
  if (action === "match_timeout_auto") return `${who}の時間切れ（${rest[0] ?? "?"}回目／3回で負け）。自動で進めました`;
  const label = LOG_LABELS[action] ?? ACTION_LABELS[action] ?? action;
  // Details name cards by card id or instance id; markers such as "done" say nothing to the player.
  let instances: Map<string, string> | undefined;
  const cardName = (part: string): string | null => {
    if (/^[A-Z]{2,3}-\d{3}$/.test(part)) return null;
    const direct = state.definitions[part]?.name;
    if (direct) return direct;
    instances ??= indexInstances(state);
    const cardId = instances.get(part);
    if (cardId) return `「${state.definitions[cardId]?.name ?? cardId}」`;
    return /^[a-z_]+$/.test(part) ? null : part;
  };
  const details = rest
    .filter((part) => part && part !== "unknown")
    .map(cardName)
    .filter((part): part is string => !!part);
  return details.length ? `${who}: ${label} ${details.join(" ")}` : `${who}: ${label}`;
}

/** instanceId -> cardId for every card both players own (all zones). */
export function indexInstances(state: GameState): Map<string, string> {
  const map = new Map<string, string>();
  for (const player of Object.values(state.players)) {
    for (const zone of [
      player.deck,
      player.hand,
      player.discard,
      player.power,
      player.command,
      player.rush,
      player.battle,
      player.operation,
      player.exile ?? [],
      player.commander ?? [],
    ]) {
      for (const card of zone) map.set(card.instanceId, card.cardId);
    }
  }
  return map;
}

export function cardName(state: GameState, cardId: string | undefined): string {
  if (!cardId) return "?";
  return state.definitions[cardId]?.name ?? cardId;
}

export function instanceName(
  state: GameState,
  instanceId: string,
  index: Map<string, string> = indexInstances(state),
): string {
  const cardId = index.get(instanceId) ?? instanceId.replace(/-\d+$/, "");
  return cardName(state, cardId);
}

function formatValue(
  state: GameState,
  key: string,
  value: unknown,
  index: Map<string, string>,
): string | null {
  if (value === undefined || value === null) return null;
  if (/InstanceIds?$/.test(key) || key === "instanceId") {
    const ids = Array.isArray(value) ? value : [value];
    if (ids.length === 0) return "なし";
    // The engine also passes option tokens in instanceId (e.g. "deck_top" for RK-002).
    // "effectId:instanceId" names one of two effects of the same card (battleDestroyOrderMeta).
    const name = (id: string) =>
      index.has(id) ? instanceName(state, id, index) : (optionLabel(state, id) ?? instanceName(state, id.replace(/^[^:]*:/, ""), index));
    return ids
      .map((id) => name(String(id)))
      .join("・");
  }
  if (typeof value === "boolean") return value ? (FIELD_LABELS[key] ?? key) : null;
  if (typeof value === "string" || typeof value === "number") {
    const text = VALUE_LABELS[String(value)] ?? String(value);
    return key in FIELD_LABELS ? `${FIELD_LABELS[key]}:${text}` : text;
  }
  if (Array.isArray(value)) {
    return value.map((v) => VALUE_LABELS[String(v)] ?? String(v)).join("・");
  }
  return null;
}

/**
 * The pending choice asks only to hold the effect's own unit on the field (「これをホールドして次の効果を発動できる」,
 * XG2-075・076・078): its one candidate is the source itself, and it is not a command.
 */
export function isSelfHoldChoice(state: GameState): boolean {
  const pending = state.pendingEffectChoice;
  if (!pending || pending.commandAction !== "hold") return false;
  const id = pending.validInstanceIds[0];
  if (pending.validInstanceIds.length !== 1 || !id || id !== pending.sourceInstanceId) return false;
  return !state.players[pending.playerId].command.some((c) => c.instanceId === id);
}

/**
 * The engine also takes that hold as an effect_hold payment (core/legalActions.ts): the same move again, through a
 * payment window, shown as 「コマンドを支払って使う（種類:効果）」 though no command is paid. The window offers it once.
 */
export function isDuplicateSelfHoldPayment(state: GameState, action: GameAction, legal: GameAction[]): boolean {
  if (action.type !== "initiate_command_payment" || action.kind !== "effect_hold" || !isSelfHoldChoice(state)) return false;
  const id = action.sourceInstanceId;
  return id === state.pendingEffectChoice!.sourceInstanceId && legal.some((a) => a.type === "resolve_effect_choice" && a.instanceId === id);
}

/**
 * 合体ユニットの素材を選べるとき（エンジンの pick_fusion_materials。rules/fusionMaterialPick.ts）、そのカードの素材を自動で決める
 * ラッシュ（rush / 支払いの開始 / ゾードラッシュ準備）は出さない。ドラッグ・タップでそのまま素材を選ぶ窓が開く（2026-12-16 の要望）。
 */
export function isReplacedByFusionPick(action: GameAction, legal: GameAction[], state?: GameState): boolean {
  const id =
    action.type === "rush"
      ? action.instanceId
      : action.type === "begin_zord_setup"
        ? action.zordInstanceId
        : action.type === "initiate_command_payment" && action.kind === "category_use"
          ? action.sourceInstanceId
          : undefined;
  if (!id || !legal.some((a) => a.type === "pick_fusion_materials" && a.instanceId === id)) return false;
  // 追加条件のカードを選ぶ窓（合体ユニットでないカード）が置き換えるのは、2枚以上を選ぶ組み合わせの手だけ。
  // パワーで払う手やゾードラッシュ準備は、そのまま一覧に残す。
  if (state && !isFusionUnit(state, cardIdOf(state, id))) {
    return ((action as { zordMaterialInstanceIds?: string[] }).zordMaterialInstanceIds?.length ?? 0) >= 2;
  }
  return true;
}

function cardIdOf(state: GameState, instanceId: string): string | undefined {
  for (const player of Object.values(state.players)) {
    const card = player.hand.find((c) => c.instanceId === instanceId);
    if (card) return card.cardId;
  }
  return instanceId.split(":")[0];
}

/** 「合体―」の行があるユニット（合体の素材を選ぶ窓）。ほかは追加条件のカードを選ぶ窓。 */
export function isFusionUnit(state: GameState, cardId: string | undefined): boolean {
  return !!cardId && /合体[―─-]/.test(String(state.definitions[cardId]?.text ?? ""));
}

/**
 * RS-363【パンサークロー】×敵軍 RS-238【プロジェットカノン】のループ（faq-card-6 RS-363 Q2）: エンジンは
 * 「パンサークローを優先して止める」を効果の元のユニット（バルパンサー）を選ぶ手で出す。カードではなくボタンとして見せる。
 */
export function isPantherClawLoopStop(state: GameState, action: GameAction): boolean {
  const pending = state.pendingEffectChoice;
  return (
    pending?.effectId === "rs363_panther_claw" &&
    action.type === "resolve_effect_choice" &&
    !!pending.sourceInstanceId &&
    action.instanceId === pending.sourceInstanceId
  );
}

/** Human-readable one-line label for an engine action. */
export function describeAction(
  state: GameState,
  action: GameAction,
  index: Map<string, string> = indexInstances(state),
): string {
  // 「山札の上から…をオモテにしてもよい」の発動の確認（engine rules/revealGate.ts）。
  if (state.pendingEffectChoice?.revealGate) {
    if (action.type === "confirm_effect_choice") return "発動する";
    if (action.type === "skip_effect_choice") return "発動しない";
  }
  // 「これをホールドして次の効果を発動できる」（XG2-075・076・078）: 選ぶ = このユニット自身をホールドして発動する。
  if (isSelfHoldChoice(state)) {
    if (action.type === "resolve_effect_choice") return "ホールドして発動する";
    if (action.type === "skip_effect_choice") return "発動しない";
  }
  // XG5-085【ワープ】: 確定 = ラッシュエリアに出して次の1枚を対象にする、選ばない = そのまま対象にする。
  if (state.pendingEffectChoice?.effectId === "xg5_085_warp") {
    if (action.type === "confirm_effect_choice") return "ワープする（ラッシュエリアに出して、山札の次の1枚をかわりに対象にする）";
    if (action.type === "skip_effect_choice") return "ワープしない（このカードを効果の対象にする）";
  }
  if (isPantherClawLoopStop(state, action)) return "パンサークローを優先してループを止める（捨札にして、プロジェットカノンは発動しない）";
  const pending = state.pendingEffectChoice;
  if (pending?.effectId === "rs363_panther_claw" && action.type === "skip_effect_choice" && pending.sourceInstanceId && pending.validInstanceIds.includes(pending.sourceInstanceId))
    return "捨札にしない（プロジェットカノンを優先）";
  // 「ゾーンに送る／置く」の送り先（text/zoneSend.ts）。
  const zoneSend = zoneSendButton(state, action, index);
  if (zoneSend) return zoneSend;
  // 効果に合った言葉（発動する／発動しない、ドローする／ドローしない…。text/choiceButtons.ts）。
  const worded = effectChoiceButton(state, action, index, (id) => optionLabel(state, id));
  if (worded) return worded;
  const base = ACTION_LABELS[action.type] ?? action.type;
  const record = action as unknown as Record<string, unknown>;
  if (action.type === "battle") {
    const attacker = formatValue(state, "attackerInstanceId", record.attackerInstanceId, index);
    const defender = formatValue(state, "defenderInstanceId", record.defenderInstanceId, index);
    return `${base}: ${attacker} → ${defender}`;
  }
  // 置き換えの常駐（RK-022 ライダーパス・RK-080 超変身・RK-082）で置き換える場のユニットを決めた起動。
  if (action.type === "activate_resident_operation" && action.targetInstanceId) {
    const op = formatValue(state, "operationInstanceId", action.operationInstanceId, index);
    const unit = formatValue(state, "targetInstanceId", action.targetInstanceId, index);
    return `${op}で置き換える: ${unit}`;
  }
  if (action.type === "end_phase") {
    return `${PHASE_LABELS[state.phase] ?? state.phase}${base}`;
  }
  // 合体ユニットでないカード（追加条件で2枚以上を選ぶラッシュ。engine rules/fusionMaterialPick.ts paymentMaterialSets）は
  // 「追加条件のカードを選ぶ」と出す（2026-12-17 クウガUF）。
  if (action.type === "pick_fusion_materials" && !isFusionUnit(state, index.get(action.instanceId))) {
    return `ラッシュ（追加条件のカードを選ぶ）: ${formatValue(state, "instanceId", action.instanceId, index)}`;
  }
  // 「ホールドしなければバトルエリアに出られない」ユニットが、コマンドをホールドしてビークルにライドして出る（engine core/legalActions.ts。
  // 2026-12-20 ヘルサターン総統×バルジオン）。
  // 利用者の依頼（2026-12-22）: 「コマンドを支払って使う」ではなく「コマンドを支払ってバトルエリアに進入」と出す（ライドして出るときも）。
  if (action.type === "initiate_command_payment" && action.kind === "battle_entry") {
    const unit = formatValue(state, "sourceInstanceId", action.sourceInstanceId, index);
    if (!action.vehicleInstanceId) return `${BATTLE_ENTRY_PAYMENT_LABEL}: ${unit}`;
    const vehicle = formatValue(state, "vehicleInstanceId", action.vehicleInstanceId, index);
    return `${BATTLE_ENTRY_PAYMENT_LABEL}（ライド）: ${unit} / ${vehicle}`;
  }
  // Both answers are legal (ライドしたまま進むのも可 — atwiki p594 Q3): say plainly what each one does.
  if (action.type === "resolve_ride_off_choice") {
    return action.rideOff ? "ライドオフする（ビークルから降りる）" : "ライドしたまま進む";
  }
  // Card names first (they matter most when a narrow screen truncates the row),
  // then the remaining fields in parentheses.
  const cards: string[] = [];
  const extra: string[] = [];
  for (const [key, value] of Object.entries(record)) {
    if (key === "type" || key === "playerId") continue;
    const text = formatValue(state, key, value, index);
    if (!text) continue;
    if (/InstanceIds?$/.test(key) || key === "instanceId") cards.push(text);
    else extra.push(text);
  }
  const head = cards.length ? `${base}: ${cards.join(" / ")}` : base;
  return extra.length ? `${head}（${extra.join("・")}）` : head;
}

// Fields of an effect choice's card-specific metadata that hold the deck card(s) the chooser is looking at
// (RM-017 rm1Meta.topInstanceId, RK-270 rk13Meta.target, XG6-045 xg6Meta.ids, ...). Keep in step with engine
// rules/choiceViewedMeta.ts: PvP viewFor gives the chooser exactly these deck cards.
const VIEWED_META_KEYS = new Set(["top", "topId", "topInstanceId", "revealedId", "revealedInstanceIds", "picked", "remainingIds", "target", "ids"]);

/** The deck cards an effect choice shows its chooser (whoever that is), besides the cards it offers. */
export function choiceViewedDeckIds(state: GameState, choice: PendingChoice): string[] {
  // 同じ局面・同じ選択なら前の答えを使う（ボタンの言葉を選択肢ごとに作るときに何度も呼ばれる。XG2-011 はカード名1,535件）。
  const cached = viewedDeckIdsCache.get(choice);
  if (cached && cached.state === state) return cached.ids;
  const ids = computeChoiceViewedDeckIds(state, choice);
  viewedDeckIdsCache.set(choice, { state, ids });
  return ids;
}

const viewedDeckIdsCache = new WeakMap<PendingChoice, { state: GameState; ids: string[] }>();

function computeChoiceViewedDeckIds(state: GameState, choice: PendingChoice): string[] {
  // 「山札の上から…をオモテにしてもよい」の発動の確認の間は、山札のカードを見せない（engine rules/revealGate.ts）。
  if (choice.revealGate || !state.players?.player1 || !state.players.player2) return [];
  const inDeck = new Set([...state.players.player1.deck, ...state.players.player2.deck].map((c) => c.instanceId));
  // deckLookInstanceIds: 「自軍山札を見て…」で見ている山札の全部（engine rules/deckLook.ts）。
  const ids = [...(choice.viewedInstanceIds ?? []), ...(choice.deckLookInstanceIds ?? [])];
  for (const [key, value] of Object.entries(choice as unknown as Record<string, unknown>)) {
    if (!key.endsWith("Meta") || !value || typeof value !== "object") continue;
    for (const [field, v] of Object.entries(value as Record<string, unknown>)) {
      if (VIEWED_META_KEYS.has(field)) ids.push(...(Array.isArray(v) ? v : [v]).filter((x): x is string => typeof x === "string"));
    }
  }
  const options = new Set(choice.validInstanceIds);
  return [...new Set(ids)].filter((id) => inDeck.has(id) && !options.has(id));
}

/**
 * Cards in the other player's hand that an effect choice shows its chooser besides the cards it offers: 「相手の手札を見て…」
 * (RS-185 カーナビック, RS-588/RS-590, and the look-only window engine rules/deckLook.ts handLookChoice), and the cards picked
 * without looking that both players then see (RS-594 ガンパード). Report 2026-12-16 「RS-185 のカーナビックで相手の手札を確認
 * できない」: the window showed only the deck cards it viewed. Cards picked without looking (RK-228 「見ないで1枚選んで」) are
 * not in viewedInstanceIds, so they stay hidden.
 */
export function choiceViewedHandIds(state: GameState, choice: PendingChoice): string[] {
  if (choice.revealGate || !state.players?.player1 || !state.players.player2) return [];
  const other = choice.playerId === "player1" ? "player2" : "player1";
  const inHand = new Set(state.players[other].hand.map((c) => c.instanceId));
  const options = new Set(choice.validInstanceIds);
  return [...new Set(choice.viewedInstanceIds ?? [])].filter((id) => inHand.has(id) && !options.has(id));
}

/**
 * The discard pile card an effect choice asks about without offering it: 「捨札にしたカードがオペレーションカードなら…置き直してもよい」
 * (XG7-060, XG7-061). The window names no card, so it shows the one the answer moves (report 2026-12-23).
 */
export function choiceViewedDiscardIds(state: GameState, choice: PendingChoice): string[] {
  if (choice.revealGate || !state.players?.player1 || !state.players.player2) return [];
  const inDiscard = new Set([...state.players.player1.discard, ...state.players.player2.discard].map((c) => c.instanceId));
  const options = new Set(choice.validInstanceIds);
  return [...new Set(choice.viewedInstanceIds ?? [])].filter((id) => inDiscard.has(id) && !options.has(id));
}

/** Whether the chooser of an effect choice looks at this card of the other player's hand (drawn face up in the window). */
export function choiceSeesHandCard(state: GameState, choice: PendingChoice, instanceId: string): boolean {
  if (choice.revealGate || !state.players?.player1 || !state.players.player2) return false;
  const other = choice.playerId === "player1" ? "player2" : "player1";
  return (choice.viewedInstanceIds ?? []).includes(instanceId) && state.players[other].hand.some((c) => c.instanceId === instanceId);
}

/**
 * Whether the chooser of an effect choice looks at this deck card: the cards it offers, orders or shows from a deck (drawn face up
 * in the window, from the enemy deck too). Report 2026-12-20 (share GFw9Gn7e): RS-293 気伝獣ウォンタイガー【吼新星・大咆哮】 turns
 * the enemy deck's top 3 face up, but the window to order them drew them face down (only cards it showed without offering were
 * face up). PvP viewFor gives the chooser the same cards (validInstanceIds, viewedInstanceIds, deckLookInstanceIds, …Meta).
 */
export function choiceSeesDeckCard(state: GameState, choice: PendingChoice, instanceId: string): boolean {
  if (choice.revealGate || !deckOwnerOf(state, instanceId)) return false;
  const ids = [
    ...choice.validInstanceIds,
    ...(choice.selectedInstanceIds ?? []),
    ...(choice.deckOrderMeta?.ids ?? []),
    ...(choice.viewedInstanceIds ?? []),
    ...(choice.deckLookInstanceIds ?? []),
    ...choiceViewedDeckIds(state, choice),
  ];
  return ids.includes(instanceId);
}

/** Whose deck a card is in, if it is in a deck. */
export function deckOwnerOf(state: GameState, instanceId: string): PlayerId | undefined {
  return (["player1", "player2"] as const).find((p) => state.players?.[p]?.deck.some((c: { instanceId: string }) => c.instanceId === instanceId));
}

/** The one deck the cards a choice only shows (not offers) are from. */
function viewedDeckOwner(state: GameState, choice: PendingChoice): PlayerId | undefined {
  const owners = new Set(choiceViewedDeckIds(state, choice).map((id) => deckOwnerOf(state, id)));
  return owners.size === 1 ? [...owners][0] : undefined;
}

/**
 * Whose deck the cards a choice shows are from, for its title: 「（敵軍山札の上のカード）」, seen from the chooser
 * (2026-12-02 XG2-048【レーダーアイ】「どちらの山札かわからない」, then 横展開 to order windows and picks from a revealed
 * enemy deck: RS-293・RS-387・RS-515・XG6-008・XG3-043…). Cards from the chooser's own deck that it picks or orders need no
 * note (「自軍山札を見て…」); own deck cards it only looks at do (XG2-048 asks own then enemy, RM-017 one card).
 */
export function choiceDeckNote(state: GameState, choice: PendingChoice): string {
  const viewed = choiceViewedDeckIds(state, choice);
  const offered = [...choice.validInstanceIds, ...(choice.deckOrderMeta?.ids ?? [])].filter((id) => deckOwnerOf(state, id));
  const ids = [...new Set([...viewed, ...offered])];
  if (ids.length === 0) return "";
  const owners = new Set(ids.map((id) => deckOwnerOf(state, id)!));
  if (owners.size > 1) return "（自軍・敵軍の山札のカード）";
  const owner = [...owners][0]!;
  if (owner === choice.playerId && viewed.length === 0) return "";
  const side = owner === choice.playerId ? "自軍" : "敵軍";
  const top = ids.length === 1 && state.players[owner].deck[0]?.instanceId === ids[0];
  return `（${side}山札${top ? "の上" : ""}のカード）`;
}
