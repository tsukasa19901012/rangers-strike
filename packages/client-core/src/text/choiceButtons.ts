// 効果の選択のボタンの言葉（2026-12-02「選択を確定だと何を確定するのかが分からない」「効果を発動する時も発動するなどの
// 直感的にわかりやすい文言に」）。カードを選ばない「〜してもよい」の確認は「発動する／発動しない」、効果の言葉の確認
// （「選ぶ: ドローする」）は「ドローする／ドローしない」にする。全カードの選択窓の洗い出し（cardSpec・rulesSpec を通した
// 1,160 種類の選択）から、言葉が合わない途中の手順・相手が答える確認は EFFECT_BUTTONS に個別に書く。
import type { GameAction, GameState } from "../engineApi";
import { homingBulletButton } from "../view/homingBullet";

type Pending = NonNullable<GameState["pendingEffectChoice"]>;

/** 発動するかではない確認（効果の途中の手順・相手が答える確認）: effectId -> [する, しない]。 */
const EFFECT_BUTTONS: Record<string, readonly [string, string]> = {
  // RS-013 シーロンの光で選ばれたユニットを、ラッシュするか決める窓（engine rules/shironLight.ts）。
  shiron_light: ["ラッシュする", "ラッシュしない"],
  // RK-098【水中走行】「そうしたとき、相手も同じようにしてもよい」（相手が答える）。
  rk098_underwater_enemy: ["山札の下から1枚ひいてコマンドゾーンに置く", "置かない"],
  // 「相手は1枚ドローしてもよい」（相手が答える）。
  rk198_opponent_draw: ["1枚ドローする", "ドローしない"],
  rk199_opponent_draw: ["1枚ドローする", "ドローしない"],
  rm034_opponent_draw: ["1枚ドローする", "ドローしない"],
  // 相手のカードの効果で自分が答えるとき「発動する／発動しない」だと、相手の効果を発動させるかを決めているように見えた
  // （2026-12-26 の報告。RK-146 デネブ）。どれも決めるのは自分の分だけなので、することを書く。
  // RK-146【デネブキャンディー】「相手、自分の順に行う⇒自分自身の山札を見てもよい」（両者がそれぞれ答える）。
  deneb_candy_look: ["自分の山札を見る", "自分の山札を見ない"],
  // RK-238【魂の捕獲】「その…ユニットの持ち主は1枚ドローしてもよい」（どちらの持ち主も答える）。
  rk238_soul_capture: ["1枚ドローする", "ドローしない"],
  // RK-259【トランプ占い】「相手は1枚ドローしてもよい」（相手が答える）。
  rk259_tarot_draw: ["1枚ドローする", "ドローしない"],
  // RK-131【音響打・豪腕無双】Lユニットを選んだあと「自軍山札の上から7枚までオモテにしてもよい」。
  rk131_gouki_reveal: ["山札の上からオモテにする", "オモテにしない"],
  // RK-275【ザバギンバシグラ】「相手は自分自身の山札の上から1枚ひいて、自分自身のパワーゾーンに置いてもよい」（相手が答える）。
  rk275_gadoru_power: ["山札の上から1枚ひいてパワーゾーンに置く", "置かない"],
  // RM-015 インプットカードガン「かわりに手札に戻してもよい」。
  rm015_input_card_gun_return: ["手札に戻す", "戻さない（捨札にする）"],
  // XG5-037【レッドブレイク】「手札に戻すかわりに、持ち主のパワーゾーンにダメージにして置いてもよい」。
  xg5_037_red_break_damage: ["パワーゾーンにダメージにして置く", "手札に戻す"],
  // RK-208【迎撃の毒矢】「これをバトルエリアに出してもよい。そうしたとき、その効果は無効になる」。
  rk208_crane_window: ["バトルエリアに出す（その効果を無効にしてバトル）", "出さない"],
  // 「そうしたとき、…置き直してもよい」。
  xg7060_sagittarius_back: ["パワーゾーンにオモテ向きで置き直す", "置き直さない"],
  xg7061_scorpio_back: ["敵軍パワーゾーンにダメージにして置き直す", "置き直さない"],
};

/** コマンドゾーンに置けるカードの数（engine types/game.ts COMMAND_ZONE_MAX）。 */
const COMMAND_ZONE_MAX = 5;

/** 効果に個別に書いた言葉（EFFECT_BUTTONS と、盤面で変わるもの）。 */
function effectButtons(state: GameState, pending: Pending): readonly [string, string] | undefined {
  // XG5-024【プレシャスの確保】「自軍山札の下から1枚ひいて…コマンドゾーンにホールド状態で置いてもよい（置けなければ手札に加える）。
  // そうしたとき、相手も同じようにしてもよい」（自分、相手の順に、それぞれ自分の分を答える）。
  if (pending.effectId === "xg5_024_precious") {
    return state.players[pending.playerId].command.length < COMMAND_ZONE_MAX
      ? ["自分の山札の下から1枚ひいてコマンドゾーンに置く", "置かない"]
      : ["自分の山札の下から1枚ひいて手札に加える", "手札に加えない"];
  }
  return EFFECT_BUTTONS[pending.effectId];
}

/** 「使う」「決定」のような、効果を使うかだけの答え（エンジンの選択肢の言葉。labels.ts optionLabel）。 */
const USE_WORDS = new Set(["使う", "決定"]);

/** 「ドローする」→「ドローしない」、「…に置く」→「置かない」、「…に戻す」→「戻さない」。分からなければ「発動しない」。 */
function negate(verb: string): string {
  if (verb.endsWith("する")) return `${verb.slice(0, -2)}しない`;
  if (verb.endsWith("置く")) return "置かない";
  if (verb.endsWith("戻す")) return "戻さない";
  return "発動しない";
}

/**
 * カードを選ばず、するかしないかだけを答える確認（「〜してもよい」）: 候補がない確認か、候補が効果のカード自身だけの確認
 * （RS-528・RK-231 など。カード自身を選ぶ = 使う）。
 */
export function isActivationConfirm(pending: Pending | undefined): boolean {
  if (!pending || pending.kind !== "confirm" || !pending.optional || pending.revealGate) return false;
  const ids = pending.validInstanceIds ?? [];
  return ids.length === 0 || (ids.length === 1 && ids[0] === pending.sourceInstanceId);
}

/**
 * 効果の選択のボタンの言葉。合う言葉がなければ null（labels.ts describeAction のいつもの言葉）。
 */
export function effectChoiceButton(
  state: GameState,
  action: GameAction,
  index: Map<string, string>,
  optionLabel: (id: string) => string | undefined,
): string | null {
  const pending = state.pendingEffectChoice;
  if (!pending) return null;
  const homing = homingBulletButton(state, action, index);
  if (homing) return homing;
  // 「山札を見て…」で選べるカードがなかった窓（engine rules/deckLook.ts）: 見るだけなので「見終わる」。
  if ((pending.effectId === "deck_look" || pending.effectId === "hand_look") && action.type === "skip_effect_choice") return "見終わる";
  const answer = action.type === "confirm_effect_choice" || action.type === "skip_effect_choice";
  const own = effectButtons(state, pending);
  if (own && answer) return action.type === "confirm_effect_choice" ? own[0] : own[1];
  // 「する」が選択肢1つ（"confirm"）の確認（XG7-060・XG7-061 の「置き直してもよい」）も同じ言葉にする（いつもは「発動する」になっていた）。
  if (own && action.type === "resolve_effect_choice" && action.instanceId === "confirm") return own[0];
  // 「〜してもよい」の確認: 発動する／発動しない。
  if (isActivationConfirm(pending)) {
    if (action.type === "confirm_effect_choice") return "発動する";
    if (action.type === "skip_effect_choice") return "発動しない";
    if (action.type === "resolve_effect_choice" && action.instanceId === pending.sourceInstanceId) return "発動する";
  }
  // しないことを選べない確認（効果の途中の手順。RK-115 の「その後、Sユニットをすべてホールドする」）: 続ける。
  if (action.type === "confirm_effect_choice" && pending.kind === "confirm" && !pending.optional && (pending.validInstanceIds ?? []).length === 0 && !pending.revealGate) return "続ける";
  // コマンドをホールドして払う効果（「自軍コマンドを1つホールドしてもよい。そうしたとき…」）: 払う手が発動する手。
  // 相手に払わせる効果（RS-040【モスブレイカー】「相手は…コマンドを1つ選んでホールドする」）はそのまま。
  const paysForOwnEffect = pending.commandAction === "hold" && (pending.kind === "select_command" || pending.kind === "select_commands") && ownsSource(state, pending);
  if (paysForOwnEffect && action.type === "initiate_command_payment" && action.kind === "effect_hold" && action.sourceInstanceId === pending.sourceInstanceId) return "発動する（コマンドをホールドして支払う）";
  if (paysForOwnEffect && action.type === "skip_effect_choice" && pending.optional) return "発動しない";
  const ids = pending.validInstanceIds ?? [];
  if (!pending.optional || ids.length === 0) return null;
  // 選択肢が効果の言葉だけ（「選ぶ: 使う」「選ぶ: ドローする」「自軍の山札／敵軍の山札」）。
  // 動詞の言葉（「ドローする」「パワーゾーンに置く」）だけ。行き先の言葉（「パワー」XG1-024）はいつもの「選ぶ: …」のまま。
  // 合わない言葉が1つ見つかったら、残りは見ない（XG2-011【虎の子大秘術】はカード名1,535件が選択肢で、手ごとに全部を見ると
  // 窓が開くまで約2分かかっていた。2026-12-22）。
  const labels: string[] = [];
  for (const id of ids) {
    const l = index.has(id) ? undefined : optionLabel(id);
    if (l === undefined || !(USE_WORDS.has(l) || /(する|く|す)$/.test(l))) return null;
    labels.push(l);
  }
  const verbs = labels.map((l) => (USE_WORDS.has(l!) ? "発動する" : l!));
  if (ids.length === 1) {
    // 1つだけ: 「発動する／発動しない」「ドローする／ドローしない」。
    if (action.type === "resolve_effect_choice" && action.instanceId === ids[0]) return verbs[0]!;
    if (action.type === "skip_effect_choice") return negate(verbs[0]!);
    return null;
  }
  // いくつかから選ぶ選択は、効果の途中の手順（行き先・支払い方）のこともあるので、いつもの言葉のまま。
  return null;
}

/** 効果のカードが、答えるプレイヤーのもの（場・手札・コマンド・捨札…のどこかにある）か。 */
function ownsSource(state: GameState, pending: Pending): boolean {
  const id = pending.sourceInstanceId;
  if (!id) return false;
  const p = state.players[pending.playerId] as unknown as Record<string, unknown>;
  return Object.values(p).some((zone) => Array.isArray(zone) && zone.some((c) => (c as { instanceId?: string })?.instanceId === id));
}
