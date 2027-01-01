// ラッシュの途中でカードを選ぶ窓の題と説明（2026-12-31 利用者「追加条件の捨て札にするコマンドを選ぶ窓が、追加条件を選ぶ窓と
// 認識しにくい。カード名と追加条件文言は最低でも出して欲しい」）。それまでは「コマンドを支払って使う: カードを選ぶ」「ゾードラッシュの
// 素材を選択」で、どのカードの何のために選ぶのかが書いていなかった。カード名と追加条件の文面はカードのデータから取る。
import type { GameAction, GameState } from "../engineApi";
import { actionSubjectId, locateInstance } from "./gui";

type Def = { name?: string; type?: string; text?: string; rushAdditionalCondition?: { text?: string; unitCount?: number } };
type Question = { title: string; detail?: string };

const defOf = (state: GameState, cardId: string | undefined): Def | undefined => (cardId ? (state.definitions[cardId] as Def | undefined) : undefined);
const conditionText = (state: GameState, cardId: string | undefined): string =>
  (defOf(state, cardId)?.rushAdditionalCondition?.text ?? "").replace(/^追加条件[：:]\s*/, "");

/** 「追加条件：自軍コマンドを1つ捨札にする」（カードに書いてある文面）。追加条件のないカードは undefined。 */
export function rushConditionLine(state: GameState, cardId: string | undefined): string | undefined {
  const text = conditionText(state, cardId);
  return text ? `追加条件：${text}` : undefined;
}

/** 追加条件で選んだカードをどうするか（文面の言葉）。 */
function conditionVerb(text: string): string | undefined {
  const t = text.normalize("NFKC");
  if (/コマンドゾーンに送るか捨て?札/.test(t)) return "コマンドゾーンに送るか捨札にする";
  if (/手札に戻/.test(t)) return "手札に戻す";
  if (/パワーゾーンに送/.test(t)) return "パワーゾーンに送る";
  if (/自軍ゾーンに送/.test(t)) return "自軍ゾーンに送る";
  if (/ホールドす/.test(t)) return "ホールドする";
  if (/捨て?札に?す[るれ]/.test(t)) return "捨札にする";
  return undefined;
}

const ZONE_NOUNS: Record<string, string> = { command: "コマンド", hand: "手札", power: "パワー", operation: "常駐置き場のカード" };
const TYPE_NOUNS: Record<string, string> = { unit: "ユニット", vehicle: "ビークル" };

/** 選ぶカードの呼び方（全部が同じ場所・同じ種類のとき）。混ざっているときは「カード」。 */
function pickNoun(state: GameState, ids: readonly string[]): string {
  const nouns = new Set(
    ids.map((id) => {
      const at = locateInstance(state, id);
      if (!at) return "カード";
      return ZONE_NOUNS[at.zone.replace(/:stack$/, "")] ?? TYPE_NOUNS[defOf(state, at.card.cardId)?.type ?? ""] ?? "カード";
    }),
  );
  return nouns.size === 1 ? [...nouns][0]! : "カード";
}

/** 「追加条件で捨札にするコマンドを選ぶ」。どうするかが文面から分からないときは「追加条件のコマンドを選ぶ」。 */
export function conditionPickWords(state: GameState, cardId: string | undefined, ids: readonly string[]): string {
  const verb = conditionVerb(conditionText(state, cardId));
  const noun = pickNoun(state, ids);
  return verb ? `追加条件で${verb}${noun}を選ぶ` : `追加条件の${noun}を選ぶ`;
}

/** 手のうち、選ぶカードを持つ項目（ラッシュの追加条件・素材）。 */
const CONDITION_FIELDS = ["zordMaterialInstanceId", "zordMaterialInstanceIds", "zordExtraCommandHoldInstanceIds"] as const;
const DESTINATION_FIELDS = ["zordMaterialDestination", "zordMaterialDestinations"] as const;

const isRushMove = (state: GameState, action: GameAction, cardId: string): boolean => {
  const type = defOf(state, cardId)?.type;
  if (type !== "unit" && type !== "vehicle") return false;
  return action.type === "rush" || action.type === "begin_zord_setup" || (action.type === "initiate_command_payment" && action.kind === "category_use");
};

/**
 * 同じカードの手のうち、選ぶカードだけが違うものを選ぶ窓（app/guiMatch.ts variantPick）の題と説明。
 * `verb`: その手の名前（「コマンドを支払って使う」）。カードごとに題を決められない窓は、これまでどおり手の名前から始める。
 */
export function variantQuestion(state: GameState, actions: readonly GameAction[], verb: string, hint: string): Question {
  const subjects = new Set(actions.map((a) => actionSubjectId(a)));
  const subject = subjects.size === 1 ? [...subjects][0] : undefined;
  const cardId = subject ? locateInstance(state, subject)?.card.cardId : undefined;
  const name = defOf(state, cardId)?.name;
  if (!cardId || !name) return { title: `${verb}: ${hint}` };
  const differs = (key: string) => new Set(actions.map((a) => JSON.stringify((a as unknown as Record<string, unknown>)[key]))).size > 1;
  const idsOf = (key: string) => [...new Set(actions.flatMap((a) => [(a as unknown as Record<string, unknown>)[key] ?? []].flat() as string[]))];
  if (actions.every((a) => isRushMove(state, a, cardId))) {
    const head = `「${name}」をラッシュ: `;
    const condition = rushConditionLine(state, cardId);
    const driver = differs("driverCommandInstanceId");
    const fields = CONDITION_FIELDS.filter(differs);
    if (driver && fields.length === 0) {
      const drivers = [...new Set(idsOf("driverCommandInstanceId").map((id) => locateInstance(state, id)?.card.cardId))];
      return { title: `${head}ホールドするドライバーを選ぶ`, detail: drivers.map((id) => `${defOf(state, id)?.name ?? ""}：${firstEffect(defOf(state, id)?.text)}`).join("\n") };
    }
    // RS-586 巨神ゴードム【魔神に不足する物】: 足りない必要パワーの数だけ「戦闘員」を捨札にする。
    if (differs("godomDiscardInstanceIds") && fields.length === 0) return { title: `${head}必要パワーの代わりに捨札にするユニットを選ぶ`, detail: "巨神ゴードム【魔神に不足する物】：必要パワーに足りない数だけ、特徴「戦闘員」を持つユニットを捨札にする" };
    if (fields.length > 0 && !driver && !differs("godomDiscardInstanceIds") && !differs("zordMothershipHoldInstanceIds")) {
      return { title: `${head}${conditionPickWords(state, cardId, fields.flatMap(idsOf))}`, detail: condition };
    }
    if (fields.length === 0 && DESTINATION_FIELDS.some(differs)) return { title: `${head}追加条件の${hint}`, detail: condition };
    return { title: `${head}${hint}`, detail: condition };
  }
  if (defOf(state, cardId)?.type === "operation" && actions.every((a) => a.type === "play_operation" || a.type === "play_counter" || (a.type === "initiate_command_payment" && a.kind === "category_use"))) {
    const what = (differs("targetInstanceId") || differs("substituteInstanceId")) && !differs("extraInstanceId") ? hint.replace(/^カードを選ぶ$/, "対象を選ぶ") : hint;
    return { title: `「${name}」を使う: ${what}`, detail: defOf(state, cardId)?.text };
  }
  return { title: verb.includes(name) ? `${verb}: ${hint}` : `「${name}」${verb}: ${hint}` };
}

/** カードの文面の最初の1文（ドライバーの「※これが自軍コマンドゾーンにある間、…出してもよい。」）。 */
const firstEffect = (text: string | undefined): string => /^[^。]*。?/.exec((text ?? "").trim())![0];

/** ゾードラッシュの準備で素材を選ぶ窓（GameState.pendingZordSetup）の題と説明。`ids`: 窓に並ぶカード。 */
export function zordSetupQuestion(state: GameState, setup: NonNullable<GameState["pendingZordSetup"]>): Question {
  const def = defOf(state, setup.zordCardId);
  const head = `「${def?.name ?? setup.zordCardId}」をラッシュ: `;
  const detail = rushConditionLine(state, setup.zordCardId);
  if (setup.step === "mothership") return { title: `${head}追加条件のユニットのかわりにホールドするコマンドを選ぶ`, detail };
  const need = def?.rushAdditionalCondition?.unitCount ?? 1;
  const nth = need > 1 ? `（${(setup.chosenMaterialIds?.length ?? 0) + 1}/${need}体目）` : "";
  // 送り先を聞く手順も、窓では素材を先に選ぶ（app/guiMatch.ts unitFirstPicks）。
  if (setup.step === "destination") return { title: `${head}追加条件のユニットを選ぶ${nth}（次に送り先を選ぶ）`, detail };
  return { title: `${head}${conditionPickWords(state, setup.zordCardId, setup.validInstanceIds)}${nth}`, detail };
}

/** 効果で出すとき（RS-605 異次元からの翼 等。engine rules/effectRush.ts）に、追加条件のカードを選ぶ窓の題と説明。ほかの窓は undefined。 */
export function effectRushQuestion(state: GameState): Question | undefined {
  const choice = state.pendingEffectChoice;
  const rush = state.pendingEffectRush;
  if (!choice || !rush?.current || (choice.effectId !== "effect_rush_material" && choice.effectId !== "effect_rush_mothership")) return undefined;
  const cardId = locateInstance(state, rush.current.instanceId)?.card.cardId;
  if (!cardId) return undefined;
  const head = `「${defOf(state, cardId)?.name ?? cardId}」をラッシュ: `;
  const detail = rushConditionLine(state, cardId);
  if (choice.effectId === "effect_rush_mothership" && !rush.current.extraHold) return { title: `${head}追加条件のユニットのかわりにホールドするコマンドを選ぶ`, detail };
  const { needed, chosen } = rush.current;
  const nth = needed > 1 && !rush.current.extraHold ? `（${chosen.length + 1}/${needed}枚目）` : "";
  return { title: `${head}${conditionPickWords(state, cardId, choice.validInstanceIds)}${nth}`, detail };
}

