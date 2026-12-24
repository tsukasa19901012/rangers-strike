import type { CardDefinition } from "@rangers-strike/cards";
import { getEffectLabel } from "@rangers-strike/cards";
import type { PlayerId } from "../types/game";
import { choiceOptionLabel, chosenOptionNotice } from "./choiceOptionLabels";
import { EFFECT_RESULT_PREFIX, cardNameOf, effectResultNotice } from "./effectResult";
import { registerLineText } from "./lineTextRegistry";
import { formatHomingBulletLine } from "./homingBulletLog";
import { formatShironLightLine } from "./shironLightLog";
import { formatOpponentPickLine } from "./opponentPickLog";
import { EFFECT_STEP_MARK, EFFECT_TARGET_PREFIX } from "./effectStep";
import { formatMorphSwapLine } from "./morphSwapLog";
import { formatHungerShuffleLine, parseHungerShuffleDetail } from "./hungerShuffleLog";
import { formatZordSendPart } from "./zordMaterialLog";
import {
  declaredCategoryNotice,
  detailTokenNotice,
  formatResolveEffectChoiceNotice,
  isNoteworthyResolveEffectChoice,
  readableEffectLabel,
} from "./effectChoiceNotice";

export {
  formatResolveEffectChoiceNotice,
  isNoteworthyResolveEffectChoice,
  quoteChoiceTargets,
  shouldSuppressChoiceNoticeEffect,
  SUPPRESSED_CHOICE_NOTICE_EFFECT_IDS,
} from "./effectChoiceNotice";

/** 構造化ログエントリを生成: player|action|cardId|cardName|detail */
export function buildLogEntry(
  playerId: PlayerId,
  action: string,
  cardId: string,
  definitions: Record<string, CardDefinition>,
  detail?: string,
): string {
  const name = definitions[cardId]?.name ?? cardId;
  return detail
    ? `${playerId}|${action}|${cardId}|${name}|${detail}`
    : `${playerId}|${action}|${cardId}|${name}`;
}

export function buildSimpleLogEntry(
  playerId: PlayerId,
  action: string,
  detail?: string,
): string {
  return detail ? `${playerId}|${action}|${detail}` : `${playerId}|${action}`;
}

const PLAYER_LABELS: Record<PlayerId, string> = {
  player1: "あなた",
  player2: "CPU",
};

const PHASE_LABELS: Record<string, string> = {
  start: "スタート",
  charge: "チャージ",
  rush: "ラッシュ",
  battle: "バトル",
  end: "エンド",
};

/** Actions with no sentence of their own: what the card did, after 「（プレイヤー）の「カード」」. */
const ACTION_SUFFIX: Record<string, string> = {
  activate_field_unit_ability: "の能力を使用",
  activate_resident_operation: "（常駐オペ）を使用",
  battle_dance: "のバトルダンス",
  denji_machine: "（デンジマシーン）の効果",
  destroy_effect: "の撃破されたときの効果",
  operation_effect: "の効果",
  reveal: "の効果で山札を公開",
  rule_destroy: "がルールで撃破された",
  s_combo_finisher: "のSコンボ",
  shiron_light: "の効果",
  skip_effect_choice: "の効果を使わなかった",
  strike_effect: "のストライク時の効果",
};

/** An effect id the player can read (its label), or null when only the internal id is known (it never shows). */
function effectName(id: string | undefined): string | null {
  if (!id) return null;
  return readableEffectLabel(id.replace(/^choice:/, "").split(":")[0]!);
}

/** Internal markers and ids (snake_case, "rk_passive:...") are not something to show the player. */
const isInternal = (text: string | undefined) => !!text && /^[a-z0-9_:.\-]+$/.test(text) && /[a-z]/.test(text);

/** A card name from a log part: the name itself, or a card / instance id (RS-454-60) looked up in the definitions. */
function nameOfPart(part: string, definitions: Record<string, CardDefinition>): string {
  if (definitions[part]) return definitions[part]!.name;
  // ゲームのインスタンス id は「RS-454-60」、テストの盤面は「RS-454:a」。
  const card = /^([A-Z]+\d*-\d+[A-Za-z]?)(?:-\d+|:[\w-]+)$/.exec(part)?.[1];
  return (card && definitions[card]?.name) || part;
}

/**
 * `labels`: what each player is called (default 「あなた」「CPU」). 対人戦では「あなた」「相手」。
 */
export function formatGameLog(
  entry: string,
  definitions: Record<string, CardDefinition>,
  labels: Readonly<Record<PlayerId, string>> = PLAYER_LABELS,
): string {
  const text = formatGameLogLine(entry, definitions, labels);
  // 自動で解決した効果の結果（`…|res=…`。log/effectResult.ts）: 文にまだ結果がなければ「 → 結果」を足す。
  // 効果の選択の行（resolve_effect_choice）は下で選択と合わせて書く。
  const parts = entry.split("|");
  if (parts[1] === "resolve_effect_choice" || text.includes("→")) return text;
  const result = effectResultNotice(parts.slice(4).find((p) => p.startsWith(EFFECT_RESULT_PREFIX)), parts[0] as PlayerId, definitions, labels);
  return result ? `${text} → ${result}` : text;
}

// 効果の結果を書くとき、文にもう書いてあること（「→」の結果・SP・BP）を確かめる（log/effectResult.ts）。
registerLineText((line, definitions) => formatGameLogLine(line, definitions));

function formatGameLogLine(
  entry: string,
  definitions: Record<string, CardDefinition>,
  labels: Readonly<Record<PlayerId, string>> = PLAYER_LABELS,
): string {
  if (entry.startsWith("game_created")) return "ゲーム開始";

  const parts = entry.split("|");
  const playerId = parts[0] as PlayerId;
  const player = labels[playerId] ?? playerId;

  if (parts[1] === "draw") {
    return `${player}が1枚ドローした`;
  }

  if (parts[1] === "bonus_draw") {
    return `${player}が追加ドローした（手札＜ダメージ）`;
  }

  if (parts[1] === "skip_bonus_draw") {
    return `${player}が追加ドローを行わずチャージフェイズへ進んだ`;
  }

  if (parts[1] === "release_start_commands") {
    return `${player}がホールド中のコマンドをリリースした`;
  }

  if (parts[1] === "return_all_battle_to_rush") {
    return `${player}がバトルエリアのユニットをすべてラッシュエリアに戻した`;
  }

  if (parts[1] === "end_phase") {
    const phase = PHASE_LABELS[parts[2] ?? ""] ?? parts[2];
    return `${player}が${phase}フェイズを終了`;
  }

  if (parts[1] === "end_turn") {
    return `${player}のターン終了`;
  }

  if (parts[1] === "deck_out") {
    return `${player}は山札がなくドローできず敗北`;
  }

  // ライドオフの選択（core/applyAction.ts resolve_ride_off_choice）: 選んだほうを書く。ライダーとビークルのない古い行は名前を省く。
  if (parts[1] === "resolve_ride_off_choice") {
    const [rider, vehicle] = parts.slice(3).filter((p) => p && !p.startsWith(EFFECT_RESULT_PREFIX));
    const who = rider ? `${player}の「${nameOfPart(rider, definitions)}」が` : `${player}が`;
    const on = vehicle ? `「${nameOfPart(vehicle, definitions)}」` : "ビークル";
    return parts[2] === "ride_off" ? `${who}${on}からライドオフした` : `${who}${on}にライドしたまま進んだ`;
  }

  if (parts[1] === "strike_pending") {
    return `${player}がストライク！（${parts[2] ?? "1"}ダメージ）→ 相手の応答待ち`;
  }

  if (parts.length >= 4) {
    // RM-045 ガンギブソン【ホーミングブリッド】: 相手が選んだユニット・選びなおさせたか（log/homingBulletLog.ts）。
    const homing = formatHomingBulletLine(parts, labels, definitions, effectResultNotice(parts.slice(5).find((p) => p.startsWith(EFFECT_RESULT_PREFIX)), playerId, definitions, labels));
    if (homing) return homing;
    // RS-013 シーロンの光: 発動・相手が選んだカード・ラッシュできるか（log/shironLightLog.ts）。
    const shiron = formatShironLightLine(parts, labels);
    if (shiron) return shiron;
    // 相手に1枚選ばせる効果（RS-183・RS-389・RS-475・XG3-049）: 何が選ばれたか（log/opponentPickLog.ts）。
    const opponentPick = formatOpponentPickLine(parts, labels, definitions);
    if (opponentPick) return opponentPick;
    const action = parts[1]!;
    const cardName = nameOfPart(parts[3]!, definitions);
    const detail = parts[4];

    switch (action) {
      case "morph_swap":
      case "kamen_ride_morph":
      case "active_morph_swap":
        // 入れ替わる前後のユニットと、そのエリア・ゾーン（log/morphSwapLog.ts）。
        return formatMorphSwapLine(parts, player, (part) => nameOfPart(part, definitions));
      case "charge_power":
        return `${player}が「${cardName}」をパワーにチャージ`;
      case "charge_command":
        return `${player}が「${cardName}」をコマンドゾーンにチャージ`;
      case "hold_command":
        return `${player}が「${cardName}」のコマンドをホールド`;
      case "release_command":
        return `${player}が「${cardName}」のコマンドをリリース`;
      case "rush":
        return `${player}が「${cardName}」をラッシュ${formatZordSendPart(parts.slice(4), definitions)}`;
      case "move_to_battle":
        return `${player}が「${cardName}」をバトルエリアへ移動`;
      case "joint_combo_l": {
        // The partner's card or instance id; a triggered effect logs its own reference instead, which says nothing.
        const partnerName = detail && !isInternal(detail) ? nameOfPart(detail, definitions) : detail && definitions[detail] ? definitions[detail]!.name : "Lユニット";
        return `${player}の「${cardName}」がジョイントLコンボを発動 → 「${partnerName}」にSP+1`;
      }
      case "joint_combo_r":
        return `${player}の「${cardName}」がジョイントRコンボを発動（SP+1）`;
      case "riding_combo":
        return `${player}の「${cardName}」がライディングコンボを発動（SP+1）`;
      case "xg2_042_number_two":
        return `${player}の「${cardName}」はファイナルアタックライドでナンバー「2」になり、バトルエリアの2番目に出たのでNC`;
      case "number_combo":
        if (detail?.startsWith("ruin_survey:")) {
          const seen = detail.replace("ruin_survey:", "");
          return `${player}の「${cardName}」が遺跡調査を発動 → 山札上「${seen}」を確認`;
        }
        if (detail === "eagle_diving") {
          return `${player}の「${cardName}」がイーグルダイビングを発動（SP1、BP+2000）`;
        }
        if (detail === "moss_breaker") {
          return `${player}の「${cardName}」がモスブレイカーを発動`;
        }
        if (detail === "sp1") {
          return `${player}の「${cardName}」がNCを発動（SP1）`;
        }
        if (detail?.startsWith("future_sight:")) {
          const drawn = detail.slice("future_sight:".length);
          return `${player}の「${cardName}」が未来予知を発動 → 「${drawn}」をドロー`;
        }
        if (detail === "future_sight") {
          return `${player}の「${cardName}」が未来予知を発動（1枚ドロー）`;
        }
        if (detail?.startsWith("choice:")) {
          const name = effectName(detail);
          return name ? `${player}の「${cardName}」がNCで${name}の対象選択` : `${player}の「${cardName}」のNCの対象選択`;
        }
        if (detail) {
          const name = effectName(detail);
          return name ? `${player}の「${cardName}」が${name}を発動` : `${player}の「${cardName}」がNCを発動`;
        }
        return `${player}の「${cardName}」がNCを発動`;
      case "resolve_ruin_survey": {
        if (detail?.startsWith("bottom:")) {
          const seen = detail.replace("bottom:", "");
          return `${player}が遺跡調査 → 「${seen}」を山札の下へ`;
        }
        if (detail?.startsWith("top:")) {
          const seen = detail.replace("top:", "");
          return `${player}が遺跡調査 → 「${seen}」を山札の上に戻した`;
        }
        return `${player}が遺跡調査を完了`;
      }
      case "enter_battle": {
        if (detail?.startsWith("destroy:")) {
          const target = detail.replace("destroy:", "");
          return `${player}の「${cardName}」のバトルエリアに出たときの効果で「${target}」を撃破`;
        }
        if (detail === "destroy_choice") {
          return `${player}の「${cardName}」のバトルエリアに出たときの効果の対象選択`;
        }
        if (detail === "sky_magic_slash") {
          return `${player}の「${cardName}」が天空魔法斬りを発動（敵コマンドをホールド）`;
        }
        return `${player}の「${cardName}」のバトルエリアに出たときの効果`;
      }
      case "named_effect": {
        const hunger = parseHungerShuffleDetail(detail);
        if (hunger) return formatHungerShuffleLine(playerId, player, cardName, hunger, labels);
        if (detail === "super_shield") {
          return `${player}の「${cardName}」が超シールド進化を発動（かわりに捨札）`;
        }
        if (detail === "focused_breakthrough") {
          return `${player}の「${cardName}」が一点突破を発動（相手に1ダメージ）`;
        }
        if (detail?.startsWith("choice:")) {
          const name = effectName(detail);
          return name ? `${player}の「${cardName}」が${name}の対象選択` : `${player}の「${cardName}」の効果の対象選択`;
        }
        if (detail) {
          const name = effectName(detail);
          return name ? `${player}の「${cardName}」が${name}を発動` : `${player}の「${cardName}」の効果が発動`;
        }
        return `${player}の「${cardName}」の効果`;
      }
      // 「…捨札にしてもよい。そうしたとき」等で、ユニットが離れるときの割り込みを先に聞く・場に残って続きを行わない（rules/leaveHold.ts）。
      case "leave_hold":
      case "leave_stayed": {
        const units = (parts[4] ?? "").split(",").filter(Boolean).map((id) => `「${cardNameOf(id, definitions) ?? id}」`).join("");
        const how: Record<string, string> = { discard: "捨札にする", hand: "手札に戻す", power: "パワーゾーンに置く", command: "コマンドゾーンに置く" };
        if (parts[1] === "leave_hold") return `${player}の「${parts[3]}」：${units}を${how[parts[5] ?? ""] ?? "場から離す"}`;
        return `${units}が場に残ったので、${player}の「${parts[3]}」の「そうしたとき」以降は行わない`;
      }
      case "resolve_effect_choice": {
        // 選んだ選択肢（`…|opt=effectId:トークン`。log/choiceOptionLabels.ts）: 「…の効果 → 選択：山札の下」。
        const chosen = chosenOptionNotice(parts[5]);
        // 処理の結果（`…|res=…`。log/effectResult.ts）: 「…の効果 → 「X」の特徴に「レッド」を追加」。
        const result = effectResultNotice(parts.slice(5).find((p) => p.startsWith(EFFECT_RESULT_PREFIX)), playerId, definitions, labels);
        // カテゴリの宣言（XG6-060 タカカン・RS-524 呉越同舟・XG1-006 など）: 宣言したカテゴリと、選んだコマンド。
        // XG6-060 タカカンのコマンドを選んだ行は出さない（すぐ後のカテゴリの行が選んだコマンドも書く。行の数は変えない）。
        if (detail?.startsWith("xg6060_pick_command:")) return "";
        // 何段かある効果の選択の途中の、中身のない行（`|step`。log/effectStep.ts）: 最後の選択の行が結果を書くので出さない。
        if (parts.slice(5).includes(EFFECT_STEP_MARK) && !result && !chosen) return "";
        const declared = declaredCategoryNotice(player, cardName, detail, definitions, labels);
        if (declared) return result ? `${declared}、${result}` : declared;
        if (detail && isNoteworthyResolveEffectChoice(detail)) {
          const notice = formatResolveEffectChoiceNotice(player, cardName, detail, definitions);
          return chosen ? `${notice}（${chosen.replace(/^→ /, "")}）` : notice;
        }
        const name = effectName(detail);
        const what = name ? `${player}の「${cardName}」の${name}` : `${player}の「${cardName}」の効果`;
        // 選んだ結果、公開されたカード（`effectId:トークン:カード番号`。RM-017 でコマンドゾーンに置いたカード）。
        // 処理の結果の行があれば、そちらがカードの名前と行き先を書く。
        if (result) {
          // 「山札の下に戻す順（…）」のような手順の名前は「〜を発動」にしない。
          const did = name && !name.includes("（") ? `${player}の「${cardName}」が${name}を発動` : `${player}の「${cardName}」の効果`;
          return chosen ? `${did} ${chosen} → ${result}` : `${did} → ${result}`;
        }
        // 結果を書けなかった選択の、選んだ公開カード（`|tg=instanceId,持ち主`。log/effectStep.ts）: 「…の効果 → 対象：あなたの「X」」。
        const tg = parts.slice(5).find((p) => p.startsWith(EFFECT_TARGET_PREFIX));
        if (tg && !chosen) {
          const [id, owner] = tg.slice(EFFECT_TARGET_PREFIX.length).split(",");
          const name = id ? cardNameOf(id, definitions) : null;
          if (name) return `${what} → 対象：${labels[owner as PlayerId] ?? owner}の「${name}」`;
        }
        // 選ばなかった（skip_effect_choice。効果側の印は `effectId:skipped` など）・印のトークン（power・stay 等）・見せた／宣言したカード名:
        // 「…の効果を解決」ではなく、選択のボタンと同じ言葉で（log/effectChoiceNotice.ts detailTokenNotice）。
        const fromDetail = chosen ? null : detailTokenNotice(detail, definitions, choiceOptionLabel);
        if (fromDetail) return `${what} ${fromDetail}`;
        const shownId = detail?.split(":")[2];
        const shown = shownId && definitions[shownId] ? `（「${definitions[shownId]!.name}」）` : "";
        return chosen ? `${what} ${chosen}${shown}` : `${what}を解決`;
      }
      case "rush_effect": {
        if (detail === "draw_1") {
          return `${player}の「${cardName}」がラッシュ時ドロー`;
        }
        return `${player}の「${cardName}」のラッシュ効果`;
      }
      case "play_operation": {
        if (detail?.startsWith("bp+")) {
          const target = detail.split(":")[1] ?? "";
          return `${player}が「${cardName}」を使用 → ${target}のBP+4000（このターン）`;
        }
        if (detail?.startsWith("recover")) {
          const target = detail.includes(":") ? detail.split(":")[1] : "カード";
          return `${player}が「${cardName}」を使用 → 「${target}」を手札に回収`;
        }
        if (detail?.startsWith("recover_s:")) {
          const target = detail.split(":")[1] ?? "Sユニット";
          return `${player}が「${cardName}」を使用 → 「${target}」を手札に回収`;
        }
        if (detail?.startsWith("aura_power:")) {
          const target = detail.split(":")[1] ?? "Sユニット";
          return `${player}が「${cardName}」を使用 → 「${target}」にオーラパワー（自軍ダメージ1点につきBP+2000）`;
        }
        if (detail === "place_in_power") {
          return `${player}が「${cardName}」を使用 → パワーゾーンに配置`;
        }
        if (detail?.startsWith("judgment:hit:")) {
          const [, , target, revealed] = detail.split(":");
          return `${player}が「${cardName}」（${getEffectLabel("judgment")}）を使用 → 山札「${revealed}」で「${target}」を撃破`;
        }
        if (detail?.startsWith("judgment:miss:")) {
          const [, , target, revealed] = detail.split(":");
          return `${player}が「${cardName}」（${getEffectLabel("judgment")}）を使用 → 山札「${revealed}」は不一致（ターゲット「${target}」）`;
        }
        if (detail === "draw:1") {
          return `${player}が「${cardName}」を使用 → 1枚ドロー`;
        }
        if (detail === "damage:1") {
          return `${player}が「${cardName}」を使用 → 相手に1ダメージ`;
        }
        if (detail === "damage:2") {
          return `${player}が「${cardName}」を使用 → 相手に2ダメージ`;
        }
        if (detail === "placed") {
          return `${player}が常駐オペ「${cardName}」を配置`;
        }
        if (detail === "denji:reveal") {
          return `${player}が「${cardName}」（${getEffectLabel("denji_machine")}）を使用 → 山札上3枚を公開`;
        }
        if (detail?.startsWith("denji:")) {
          return `${player}が「${cardName}」（${getEffectLabel("denji_machine")}）を使用`;
        }
        if (detail?.startsWith("land_balkan:")) {
          return `${player}が「${cardName}」（${getEffectLabel("land_balkan")}）を使用`;
        }
        if (detail?.startsWith("cyber:")) {
          return `${player}が「${cardName}」（${getEffectLabel("cyber_s_rider")}）を使用`;
        }
        if (detail?.startsWith("freeze")) {
          return `${player}が「${cardName}」（${getEffectLabel("compression_freeze")}）を使用`;
        }
        if (detail?.startsWith("dynamite")) {
          const target = detail.split(":")[1] ?? "ユニット";
          if (detail.startsWith("dynamite_discard:")) {
            return `${player}が「${cardName}」（${getEffectLabel("dynamite_power")}）を使用 → 「${target}」を捨札`;
          }
          return `${player}が「${cardName}」（${getEffectLabel("dynamite_power")}）を使用 → 「${target}」をコマンドにホールド`;
        }
        return `${player}が「${cardName}」を使用`;
      }
      case "strike": {
        const damage = detail ?? "1";
        return `${player}が「${cardName}」でストライク！（${damage}ダメージ）`;
      }
      case "battle": {
        // A marker instead of 「相手:BP」: the battle stopped or waits for an effect before it.
        if (isInternal(detail) && !detail!.includes(":")) {
          if (detail === "cancelled") return `${player}の「${cardName}」のバトルは行われなかった`;
          if (detail === "failed") return `${player}の「${cardName}」のバトルは行えなかった`;
          return `${player}の「${cardName}」のバトルの前に効果を処理`;
        }
        const defenderName = detail?.split(":")[0] ?? "相手ユニット";
        const bpInfo = detail?.split(":")[1] ?? "";
        return `${player}の「${cardName}」が「${defenderName}」とバトル（${bpInfo}）`;
      }
      case "plasma_energy": {
        return `${player}の「${cardName}」効果でストライクユニット「${detail ?? ""}」を撃破`;
      }
      case "five_tech": {
        if (detail?.includes("vs")) {
          return `${player}がファイブテクターで「${detail.split(":")[0]}」を迎撃（${detail.split(":")[1] ?? ""}）`;
        }
        return `${player}がファイブテクターで迎撃`;
      }
      case "courage_magic": {
        return `${player}の勇気の魔法でコマンドを1つリリース`;
      }
      case "earth_force_upkeep": {
        if (detail === "failed") {
          return `${player}はアースの力の維持コストを払えず「${cardName}」を捨札にした`;
        }
        if (detail === "declined") {
          return `${player}は維持コストを払わず「${cardName}」を捨札にした`;
        }
        return `${player}が「${cardName}」の維持コストを支払った`;
      }
      case "deck_search_reveal": {
        // 「山札から…を1枚選び、相手に見せてから手札に加える」（rules/deckSearchReveal.ts）: 詳しい部分は「効果名:カード番号,…」。
        const [rawLabel, ids] = (detail ?? "").split(":");
        // 効果名は日本語のときだけ（内部の印は出さない）。カードは定義があるものだけ名前で出す。
        const label = rawLabel && !/^[\x00-\x7f]*$/.test(rawLabel) ? rawLabel : "";
        const names = (ids ?? "").split(",").filter((id) => definitions[id]?.name).map((id) => `「${definitions[id]!.name}」`).join("・");
        return `${player}が「${cardName}」${label ? `（${label}）` : ""}で山札から${names || "カード"}を見せて手札に加えた`;
      }
      case "play_counter": {
        if (detail?.startsWith("dino_guts:")) {
          const count = detail.split(":")[1] ?? "0";
          return `${player}が「${cardName}」（${getEffectLabel("dino_guts")}）を使用 → ユニットが場に留まる（山札${count}枚を捨札）`;
        }
        return `${player}がカウンター「${cardName}」を使用`;
      }
      default: {
        const name = effectName(detail);
        const suffix = ACTION_SUFFIX[action] ?? "の効果";
        return `${player}の「${cardName}」${suffix}${name ? `（${name}）` : ""}`;
      }
    }
  }

  return entry;
}
