import type { CardDefinition } from "@rangers-strike/cards";
import { getEffectLabel } from "@rangers-strike/cards";

/** `named_effect|choice:effectId` — 途中通知を非表示；代わりに対象付きresolveを表示。 */
export const SUPPRESSED_CHOICE_NOTICE_EFFECT_IDS = new Set([
  "armor_attack",
  "tyranno_sonic",
  "moss_blizzard",
  "ptera_beam",
  "karakuri_great_tsunami",
  "air_transport",
  "judgment_sword",
  "justice_flasher",
  "super_drill",
  "ghost_absorption",
  "shift_up",
  "precious_guardian",
  "rescue_activity",
]);

const IGNORED_RESOLVE_TARGETS = new Set(["skipped", "draw", "none", "own_only"]);

/** effectId → 引用された対象名の後に続くテキスト。 */
const EFFECT_TARGET_SUFFIX: Record<string, string> = {
  armor_attack: "をパワーへ",
  tyranno_sonic: "を撃破",
  ptera_beam: "を捨札",
  moss_blizzard: "をホールド",
  pink_storm: "を山札の上へ",
  destroy_enemy_bp4000: "を撃破",
  v3_kick: "を撃破",
  bison_rod: "を撃破",
  buringasodo: "を撃破",
  megatomahoku: "をコマンドにホールド",
  ghost_absorption: "を手札へ回収",
  super_drill: "を捨札",
  precious_guardian: "とバトル交代",
  shift_up: "をホールド",
  karakuri_great_tsunami: "を手札へ",
  air_transport: "をラッシュへ",
  green_ground: "を手札へ",
  life_rescue: "を手札へ回収",
  super_ninpo_water_transform: "を手札へ",
  green_crush: "をバトルへ",
  backup_request: "を手札へ回収",
  tricera_lance: "をホールド",
  ptera_arrow: "を捨札",
  dark_dual_blade: "を捨札",
  dark_dual_blade_command: "を捨札",
  moss_breaker: "をホールド",
  judgment_sword: "をパワーコストに",
  justice_flasher: "をパワーコストに",
  radial_hammer: "を山札に残す",
  pit_in_dive: "のバトル進入順を決定",
  rs658_raid: "をバトルエリアへ",
  juu_kun_do: "を撃破",
  rescue_activity: "を手札へ回収",
  ruin_excavation: "をラッシュへ",
  earth_force: "を維持コストに",
  dolphin_arrow: "をパワーへ",
  // 対象を instanceId で記録する効果（名前は formatResolveEffectChoiceNotice で引く）
  xg2_042_final_attack_ride: "をラッシュへ",
  xg3046_kingstone: "を捨札",
  xg3046_kingstone_pick: "を山札の下へ",
  resident_discard_pick: "を捨札",
  xg5_051_ten_no_michi_discard: "を捨札",
  hagada_discard: "を捨札",
};

export const RESOLVE_EFFECT_TARGET_NOTICE_IDS = new Set([
  ...SUPPRESSED_CHOICE_NOTICE_EFFECT_IDS,
  "pink_storm",
  "green_ground",
  "destroy_enemy_bp4000",
  "tricera_lance",
  "ptera_arrow",
  "life_rescue",
  "super_ninpo_water_transform",
  "dark_dual_blade",
  "dark_dual_blade_command",
  "green_crush",
  "backup_request",
  "moss_breaker",
  "radial_hammer",
  "pit_in_dive",
  "rs658_raid",
  "juu_kun_do",
  "rescue_activity",
  "ruin_excavation",
  "earth_force",
  "dolphin_arrow",
  "xg2_042_final_attack_ride",
  "xg3046_kingstone",
  "xg3046_kingstone_pick",
  "resident_discard_pick",
  "xg5_051_ten_no_michi_discard",
  "hagada_discard",
]);

export function quoteChoiceTargets(targets: string): string {
  const parts = targets.includes("、")
    ? targets.split("、")
    : targets.includes(",")
      ? targets.split(",").map((s) => s.trim())
      : [targets];
  return parts.map((name) => `「${name}」`).join("");
}

export function isNoteworthyResolveEffectChoice(detail: string | undefined): boolean {
  if (!detail) return false;
  const colon = detail.indexOf(":");
  if (colon <= 0) return false;
  const effectId = detail.slice(0, colon);
  const target = detail.slice(colon + 1);
  if (!target || IGNORED_RESOLVE_TARGETS.has(target)) return false;
  if (/^\d+$/.test(target)) return false;
  // An internal marker of where the card went (place_in_power, move:RS-060), not a target name.
  if (/^[a-z_]+(:[A-Z0-9-]+)?$/.test(target)) return false;
  return RESOLVE_EFFECT_TARGET_NOTICE_IDS.has(effectId);
}

/** 「RK-150-10」のような instanceId（cardId-連番。テストでは cardId:名前）はカード名にする。 */
function targetName(target: string, definitions?: Record<string, CardDefinition>): string {
  if (definitions?.[target]) return definitions[target]!.name;
  const m = /^(.+)[-:][^-:]+$/.exec(target);
  return (m && definitions?.[m[1]!]?.name) || target;
}

export function formatResolveEffectChoiceNotice(
  player: string,
  sourceCardName: string,
  detail: string,
  definitions?: Record<string, CardDefinition>,
): string {
  const colon = detail.indexOf(":");
  const effectId = detail.slice(0, colon);
  const target = targetName(detail.slice(colon + 1), definitions);
  const quoted = quoteChoiceTargets(target);
  const suffix = EFFECT_TARGET_SUFFIX[effectId];
  const label = readableEffectLabel(effectId);
  const did = label ? `が${label}を発動` : "の効果";
  if (suffix) {
    return `${player}の「${sourceCardName}」${did} → ${quoted}${suffix}`;
  }
  return `${player}の「${sourceCardName}」${did} → ${quoted}`;
}

/**
 * The player-facing name of an effect id, or null when there is none: the id itself, then shorter ids
 * without its trailing parts (dark_dual_blade_command → dark_dual_blade). Internal ids never show.
 */
export function readableEffectLabel(effectId: string): string | null {
  const parts = effectId.split("_");
  for (let n = parts.length; n >= Math.min(2, parts.length); n--) {
    const id = parts.slice(0, n).join("_");
    const label = getEffectLabel(id);
    if (label !== id && !/^[a-z0-9_]+$/.test(label)) return label;
  }
  return null;
}

export function shouldSuppressChoiceNoticeEffect(effectId: string): boolean {
  return SUPPRESSED_CHOICE_NOTICE_EFFECT_IDS.has(effectId);
}

/** 宣言できるカテゴリ（カテゴリを1つ宣言する効果の選択肢）。 */
const DECLARED_CATEGORIES = new Set(["WB", "MA", "OT", "ET", "DA"]);

/**
 * カテゴリを宣言する効果の選択の行（`effectId:…:WB`）: 「CPUの「呉越同舟」の効果 → カテゴリ「WB」を宣言」。
 * 宣言したカテゴリは相手にも分かること（公開情報はログに書く）。XG6-060 タカカンは選んだコマンドと合わせて書く。
 * 当てはまらない行は null。
 */
export function declaredCategoryNotice(
  player: string,
  sourceCardName: string,
  detail: string | undefined,
  definitions: Record<string, CardDefinition>,
  labels: Readonly<Record<string, string>>,
): string | null {
  if (!detail) return null;
  const candroid = candroidNotice(detail, definitions, labels);
  if (candroid) return `${player}の「${sourceCardName}」の効果 → ${candroid}`;
  const parts = detail.split(":");
  const last = parts[parts.length - 1]!;
  if (parts.length < 2 || !DECLARED_CATEGORIES.has(last)) return null;
  return `${player}の「${sourceCardName}」の効果 → カテゴリ「${last}」を宣言`;
}

/**
 * XG6-060 タカカン（rules/xg6/xg6cEffects.ts）:
 * `xg6060_pick_command:コマンド:持ち主` → 「あなたのコマンド「X」を選択」、
 * `xg6060_category:コマンド:カテゴリ:持ち主` → 「あなたのコマンド「X」にカテゴリ「WB」を追加（このターン）」。
 * 後ろに `:power+1` があれば「。マルチカテゴリになり、相手のパワー+1（このターン）」を足す。
 */
function candroidNotice(detail: string, definitions: Record<string, CardDefinition>, labels: Readonly<Record<string, string>>): string | null {
  const parts = detail.split(":");
  const effectId = parts.shift();
  if (effectId !== "xg6060_pick_command" && effectId !== "xg6060_category") return null;
  // 最後の「power+N」は、マルチカテゴリになって相手のパワーが増えた数（2026-12-09。前の版のログにはない）。
  const powerGain = /^power\+(\d+)$/.exec(parts[parts.length - 1] ?? "")?.[1];
  if (powerGain) parts.pop();
  // 持ち主は後ろ（player1/player2。前の版のログにはない）。コマンドの instanceId はテストでは「TST-OP:e」のように「:」を含む。
  const owner = /^player[12]$/.test(parts[parts.length - 1] ?? "") ? parts.pop() : undefined;
  const category = effectId === "xg6060_category" ? parts.pop() : undefined;
  if (effectId === "xg6060_category" && !DECLARED_CATEGORIES.has(category ?? "")) return null;
  const id = parts.join(":");
  const whose = owner && labels[owner] ? `${labels[owner]}の` : "";
  const command = `${whose}コマンド「${id ? targetName(id, definitions) : "?"}」`;
  if (!category) return `${command}を選択`;
  const beneficiary = owner === "player1" ? "player2" : owner === "player2" ? "player1" : undefined;
  const gain = powerGain && beneficiary && labels[beneficiary] ? `。マルチカテゴリになり、${labels[beneficiary]}のパワー+${powerGain}（このターン）` : "";
  return `${command}にカテゴリ「${category}」を追加（このターン）${gain}`;
}

/** 選択の行の最後の印のうち、「選ばなかった」と同じ意味のもの（効果ごとの書き方の違い）。 */
const DECLINED_TOKENS = new Set(["skipped", "skip", "declined", "pass", "none"]);

/** 選択の行の最後の印（`effectId:…:トークン`）の言葉。choiceOptionLabels.ts の言葉がないときに使う（2026-12-02 横展開）。 */
const DETAIL_TOKEN_LABELS: Record<string, string> = {
  power: "パワーゾーンに置く",
  hand: "手札に戻す",
  stay: "場に残す",
  damage: "ダメージを受ける",
  reversed: "逆順に並べる",
  done: "選ぶのを終える",
};
const EFFECT_DETAIL_TOKEN_LABELS: Record<string, Record<string, string>> = {
  xg2_009_predict_declare: { attack: "アタックを宣言", strike: "ストライクを宣言" },
};

/** 選択の行に書かれた、公開されたカード名・宣言（効果ID → 何をしたか）。ルール上相手に分かること（相手に見せる・宣言・オモテにする）だけ。 */
const PUBLIC_NAME_DETAILS: Record<string, string> = {
  rk127_chalice_arrow: "見せた",
  rk128_rengel_rouzer: "見せた",
  rk210_burning_shot: "見せた",
  rk211_lightning_slash: "見せた",
  rs462_show_hand: "見せた",
  rocket_booster: "宣言",
  rs608_goshoku_feature: "宣言",
  xg2_011_tora_no_ko: "宣言",
  rk185_absorb: "オモテにした",
};

/**
 * 「…の効果を解決」としか書けなかった選択の行の、最後の印から分かること: 「→ 選ばなかった」「→ 選択：パワーゾーンに置く」
 * 「→ 見せた：「A」「B」」。分からなければ null。`label` は choiceOptionLabels.ts の choiceOptionLabel。
 */
export function detailTokenNotice(
  detail: string | undefined,
  definitions: Record<string, CardDefinition>,
  label: (effectId: string, token: string) => string | null,
): string | null {
  if (!detail) return null;
  const parts = detail.split(":");
  const effectId = parts[0]!;
  const rest = parts.slice(1);
  const token = rest[rest.length - 1];
  if (!token) return null;
  // `effectId:reveal:カード名、…`（相手に見せたカード。RS-524 呉越同舟・RS-594 ガンパード等）。
  const reveal = rest[0] === "reveal" && rest.length >= 2;
  const did = reveal ? "見せた" : PUBLIC_NAME_DETAILS[effectId];
  if (did) {
    const names = rest[reveal ? 1 : 0]!.split(/[,、]/).map((n) => targetName(n, definitions)).filter(Boolean);
    return names.length ? `→ ${did}：${names.map((n) => `「${n}」`).join("")}` : null;
  }
  if (DECLINED_TOKENS.has(token)) return "→ 選ばなかった";
  const word = EFFECT_DETAIL_TOKEN_LABELS[effectId]?.[token] ?? label(effectId, token) ?? DETAIL_TOKEN_LABELS[token];
  return word ? `→ 選択：${word}` : null;
}
