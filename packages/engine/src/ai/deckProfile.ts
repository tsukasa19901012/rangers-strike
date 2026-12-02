// 対戦の始めに自分のデッキの中身から決める、プレイの方針。
// 自分のカード（全ゾーン）は対戦中ずっと同じ顔ぶれなので、定義表（対戦ごとに作られる）ごとに 1 度だけ数える。
import type { GameState, PlayerId } from "../types/game";
import { getDefinition, parsePowerCost } from "../core/catalog";

export type DeckProfile = {
  /** デッキで一番重いユニット・オペレーションの必要パワー。これ以上パワーを溜めても使い道がない。 */
  maxPowerCost: number;
  /**
   * 切り札（デッキで一番重い「合体―」ユニット）と、その合体の文に名前が出てくる自分のデッキのカード。
   * 人は「切り札をラッシュする道筋だけは無くさない」ようにチャージする（残りを山札から引けるか、コマンドを回収できるかを見る）。
   */
  keyCards: ReadonlySet<string>;
  /**
   * 「特徴「X」を持つ自軍コマンドがある」のような追加条件（state_gate）を満たすためにコマンドに置くカード（XG3-023 アバレマックスは
   * 特徴「スティライザー」で XG3-027 スティラコサウルスの条件になる）と、その条件を持つカード（gated）。
   * 人は条件のカードを手札に持っているとき、満たすカードをパワーではなくコマンドに置く。
   */
  commandEnablers: ReadonlyArray<{ enablers: ReadonlySet<string>; gated: ReadonlySet<string>; features: readonly string[] }>;
  /**
   * 切り札の道筋。切り札ごとに、ラッシュに要るカードと枚数（pieces）と、コマンドかエリアに要る特徴（enablerFeatures）。
   * 切り札が複数あるときは、手札と場から一番近い道筋の部品だけを守る（ai/level1.ts guardKeyCharges）。
   */
  routes: ReadonlyArray<{ finisher: string; cost: number; bp: number; pieces: ReadonlyMap<string, number>; enablerFeatures: readonly string[]; enablers: ReadonlySet<string> }>;
  /** 自軍パワーゾーンのカードを手札に戻す手段（RS-109 デカイエロー等）が戻せるカードか。 */
  powerRecoverable: (cardId: string) => boolean;
  /** 自軍コマンドを手札に戻す手段（XG1-088 バイクルなど）がデッキにあるか。あればキーカードをコマンドに置いても取り戻せる。 */
  commandRecovery: boolean;
  /** 捨札の枚数が効くカード（「自軍捨札が…枚以上」「自軍捨札の枚数」等）がデッキにあるか。あれば捨札を増やすこと自体が得（ai/dryFire.ts）。 */
  discardCountMatters: boolean;
  /**
   * デッキのカードが自軍捨札から使う（戻す・出す・参照する）カードの目印。「自軍捨札」と同じ文の「」の中の名前・特徴と、
   * 「」が無い文のときは「ユニット」「オペレーション」。これに当たるカードは、捨札に送ること自体が得になりうる（ai/dryFire.ts）。
   */
  discardRecoveryRefs: readonly string[];
};

const DISCARD_COUNT_TEXT = /自軍捨札(?:が|の(?:カード)?の?枚数|の数|に[^。]{0,10}枚以上)/;

const cache = new WeakMap<object, Partial<Record<PlayerId, DeckProfile>>>();

export function deckProfile(state: GameState, playerId: PlayerId): DeckProfile {
  const byPlayer = cache.get(state.definitions) ?? {};
  const cached = byPlayer[playerId];
  if (cached) return cached;
  const p = state.players[playerId];
  let maxPowerCost = 0;
  for (const card of [...p.deck, ...p.hand, ...p.rush, ...p.battle, ...p.power, ...p.command, ...p.operation, ...p.discard]) {
    const def = getDefinition(state.definitions, card.cardId);
    if (!def || (def.type !== "unit" && def.type !== "operation")) continue;
    maxPowerCost = Math.max(maxPowerCost, parsePowerCost(def.powerCost));
  }
  const all = [...p.deck, ...p.hand, ...p.rush, ...p.battle, ...p.power, ...p.command, ...p.operation, ...p.discard];
  const defs = all.map((c) => getDefinition(state.definitions, c.cardId)).filter((d): d is NonNullable<typeof d> => !!d);
  const keyCards = new Set<string>();
  let commandRecovery = false;
  for (const def of defs) {
    if (def.text && /自軍コマンド[^。]*?(?:自分の)?手札に戻/.test(def.text)) commandRecovery = true;
    if (def.type !== "unit" || !def.text?.includes("合体―") || parsePowerCost(def.powerCost) < maxPowerCost) continue;
    keyCards.add(def.id);
    const line = def.text.slice(def.text.indexOf("合体―"), def.text.indexOf("合体―") + 200).split(/[※【]/)[0]!;
    for (const other of defs) if (other.id !== def.id && other.type === "unit" && other.name && line.includes(other.name)) keyCards.add(other.id);
  }
  // 追加条件（rushAdditionalCondition）でつながる切り札：一番重い「+」のユニットと、捨札にする相方（partnerName）。
  // 「合体―」の文を持たないゾードアップ（XG3-026 マックスオージャ ← XG3-027 スティラコサウルス ← XG3-023 アバレマックス 等）。
  // 重さは「+」のユニットの中で比べる（「－」のゾードダウンは実際には軽いので、マジレンジャーの 7－ に 5+ の魔法鉄神トラベリオンが負けていた）。
  const commandEnablers: { enablers: Set<string>; gated: Set<string>; features: string[] }[] = [];
  const plusUnits = defs.filter((d) => d.type === "unit" && d.rushAdditionalCondition && String(d.powerCost ?? "").includes("+"));
  const maxPlusCost = Math.max(0, ...plusUnits.map((d) => parsePowerCost(d.powerCost)));
  for (const def of plusUnits) {
    const cond = def.rushAdditionalCondition as { conditionId?: string; partnerName?: string; text?: string };
    if (parsePowerCost(def.powerCost) < maxPlusCost) continue;
    if (cond.conditionId === "discard_named_unit" && cond.partnerName) {
      keyCards.add(def.id);
      for (const other of defs) if (other.type === "unit" && other.name === cond.partnerName) keyCards.add(other.id);
    }
    if (cond.conditionId === "state_gate" && cond.text?.includes("自軍コマンド")) {
      const features = [...cond.text.matchAll(/特徴「([^」]+)」/g)].map((m) => m[1]!);
      const enablers = new Set(defs.filter((o) => o.id !== def.id && o.features?.some((f) => features.includes(f))).map((o) => o.id));
      if (enablers.size === 0) continue;
      keyCards.add(def.id);
      const same = commandEnablers.find((e) => e.features.join() === features.join());
      if (same) same.gated.add(def.id);
      else commandEnablers.push({ enablers, gated: new Set([def.id]), features });
    }
  }
  const byId = new Map(defs.map((d) => [d.id, d]));
  const routes: { finisher: string; cost: number; bp: number; pieces: Map<string, number>; enablerFeatures: string[]; enablers: Set<string> }[] = [];
  const gateOf = (id: string) => commandEnablers.find((e) => e.gated.has(id));
  for (const def of byId.values()) {
    if (def.type !== "unit" || !keyCards.has(def.id)) continue;
    const cond = def.rushAdditionalCondition as { conditionId?: string; partnerName?: string } | undefined;
    const pieces = new Map<string, number>([[def.id, 1]]);
    let partners: typeof defs = [];
    if (def.text?.includes("合体―")) {
      const line = def.text.slice(def.text.indexOf("合体―"), def.text.indexOf("合体―") + 200).split(/[※【]/)[0]!;
      partners = [...byId.values()].filter((o) => o.id !== def.id && o.type === "unit" && o.name && line.includes(o.name));
    } else if (cond?.conditionId === "discard_named_unit" && cond.partnerName) {
      partners = [...byId.values()].filter((o) => o.type === "unit" && o.name === cond.partnerName);
    } else if (!gateOf(def.id)) continue;
    for (const o of partners) pieces.set(o.id, 1);
    const gates = [def.id, ...partners.map((o) => o.id)].map(gateOf).filter((g): g is NonNullable<typeof g> => !!g);
    routes.push({
      finisher: def.id,
      cost: parsePowerCost(def.powerCost),
      bp: Number(def.bp ?? 0),
      pieces,
      enablerFeatures: gates.flatMap((g) => g.features),
      enablers: new Set(gates.flatMap((g) => [...g.enablers])),
    });
  }
  // 自軍パワーゾーンのカードを手札に戻す文。戻せる種類（Sユニット・ユニット・オペレーション・ビークル・特徴「X」）を読む。
  const powerRecoveryTexts: string[] = [];
  for (const def of defs)
    for (const sentence of (def.text ?? "").split("。"))
      if (/自軍パワー(?:ゾーン)?[^。]*?手札に(?:戻|加え)/.test(sentence) && !sentence.includes("ダメージになっている")) powerRecoveryTexts.push(sentence);
  const powerRecoverable = (cardId: string) => {
    const d = byId.get(cardId);
    if (!d) return false;
    return powerRecoveryTexts.some((t) => {
      const feature = t.match(/特徴「([^」]+)」/)?.[1];
      if (feature && !d.features?.includes(feature)) return false;
      if (t.includes("Sユニット")) return d.type === "unit" && d.size === "S";
      if (t.includes("ユニット")) return d.type === "unit";
      if (t.includes("オペレーション")) return d.type === "operation";
      if (t.includes("ビークル")) return d.type === "vehicle" || !!d.features?.includes("ビークル");
      return true;
    });
  };
  let discardCountMatters = false;
  const discardRecoveryRefs = new Set<string>();
  for (const def of defs) {
    if (!def.text) continue;
    if (DISCARD_COUNT_TEXT.test(def.text)) discardCountMatters = true;
    for (const sentence of def.text.split("。")) {
      if (!sentence.includes("自軍捨札")) continue;
      const quoted = [...sentence.matchAll(/「([^」]+)」/g)].map((m) => m[1]!);
      if (quoted.length > 0) for (const q of quoted) discardRecoveryRefs.add(q);
      else for (const kind of ["ユニット", "オペレーション"]) if (sentence.includes(kind)) discardRecoveryRefs.add(kind);
    }
  }
  const profile = { maxPowerCost, keyCards, commandEnablers, routes, powerRecoverable, commandRecovery, discardCountMatters, discardRecoveryRefs: [...discardRecoveryRefs] };
  byPlayer[playerId] = profile;
  cache.set(state.definitions, byPlayer);
  return profile;
}
