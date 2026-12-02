// Text view model of the board, built from GameState. Renderers only draw the
// returned lines; nothing here depends on screen size except the wrap width.
import type { EngineApi, GameState, PlayerId } from "../engineApi";
import { CPU, HUMAN } from "../engineApi";
import { PHASE_LABELS, PLAYER_LABELS, cardName, indexInstances, instanceName } from "../text/labels";
import { wrapText, type WrapOptions } from "../text/wrap";
import { powerCount } from "./gui";

export type ZoneLine = { label: string; text: string };

export type PlayerBoardView = {
  playerId: PlayerId;
  title: string;
  summary: string;
  zones: ZoneLine[];
};

export type BoardView = {
  header: string;
  players: PlayerBoardView[];
};

function unitLabel(engine: EngineApi, state: GameState, playerId: PlayerId, card: GameState["players"][PlayerId]["battle"][number]): string {
  const def = state.definitions[card.cardId];
  const name = def?.name ?? card.cardId;
  if (def?.type === "unit") {
    let bp: number | string = "?";
    try {
      bp = engine.effectiveBp(state, playerId, card);
    } catch {
      bp = def.bp ?? "?";
    }
    return `${name}(${bp})`;
  }
  return name;
}

export function buildPlayerBoard(
  engine: EngineApi,
  state: GameState,
  playerId: PlayerId,
  revealHand: boolean,
): PlayerBoardView {
  const p = state.players[playerId];
  const power = powerCount(engine, state, playerId);
  const powerExtras = [
    power.multi ? `相手のマルチカテゴリ+${power.multi}` : "",
    power.other ? `効果${power.other > 0 ? "+" : ""}${power.other}` : "",
  ].filter(Boolean);
  const list = (cards: typeof p.battle, units = true) =>
    cards.length === 0
      ? "-"
      : cards.map((c) => (units ? unitLabel(engine, state, playerId, c) : cardName(state, c.cardId))).join("、");
  const zones: ZoneLine[] = [
    { label: "バトル", text: list(p.battle) },
    { label: "ラッシュ", text: list(p.rush) },
    {
      label: "コマンド",
      text:
        p.command.length === 0
          ? "-"
          : p.command.map((c) => `${cardName(state, c.cardId)}${c.commandHeld ? "[H]" : ""}`).join("、"),
    },
    {
      label: "パワー",
      text: `${power.total}（パワーゾーン${power.zone}枚：表${power.zone - power.faceDown}・裏${power.faceDown}${powerExtras.map((e) => `、${e}`).join("")}）`,
    },
  ];
  if (p.operation.length > 0) zones.push({ label: "オペ", text: list(p.operation, false) });
  if (p.exile?.length) zones.push({ label: "除外", text: list(p.exile, false) });
  if (revealHand) zones.push({ label: "手札", text: list(p.hand, false) });
  return {
    playerId,
    title: PLAYER_LABELS[playerId],
    summary: `ダメージ${p.damage}/${engine.WIN_DAMAGE} 手札${p.hand.length} 山札${p.deck.length} 捨札${p.discard.length}`,
    zones,
  };
}

export function buildBoardView(engine: EngineApi, state: GameState): BoardView {
  const phase = PHASE_LABELS[state.phase] ?? state.phase;
  const header = state.winner
    ? `決着: ${PLAYER_LABELS[state.winner]}の勝利`
    : `ターン${state.turn} ${PLAYER_LABELS[state.activePlayer]}の${phase}フェイズ`;
  return {
    header,
    players: [buildPlayerBoard(engine, state, CPU, false), buildPlayerBoard(engine, state, HUMAN, true)],
  };
}

/** Flattens the board into wrapped text lines for a pane. */
export function boardLines(board: BoardView, wrap: WrapOptions): string[] {
  const lines: string[] = [];
  for (const player of board.players) {
    lines.push(...wrapText(`【${player.title}】${player.summary}`, wrap));
    for (const zone of player.zones) {
      lines.push(...wrapText(`${zone.label}: ${zone.text}`, wrap));
    }
  }
  return lines;
}

export type PendingView = {
  /** Who must answer: "あなた" / "CPU". */
  actor: string;
  title: string;
  /** Source card name and its effect/card text (wrap per pane). */
  source?: string;
  detail?: string;
};

const ENGINE_EFFECT_LABELS: Record<string, string> = {
  turn_end_exodus_order: "ターン終了時の処理順（先に処理するユニットを選ぶ）",
};

/** An effect's name; effects without one (only an internal id such as "rs518_beast_rod") take their card's name. */
function effectLabel(engine: EngineApi, state: GameState, effectId: string, sourceCardId: string | undefined): string {
  // Rule-driven choices the engine opens itself have no card behind them.
  if (sourceCardId === "engine") return ENGINE_EFFECT_LABELS[effectId] ?? "処理順の選択";
  const label = engine.getEffectLabel(effectId);
  if (label !== effectId && !/^[a-z0-9_]+$/.test(label)) return label;
  return (sourceCardId && cardName(state, sourceCardId)) || label;
}

// effectId words -> words of the card text they come from (xg3046_black_damage -> ダメージ).
const EFFECT_ID_WORDS: Record<string, string[]> = {
  destroy: ["撃破"],
  destroyed: ["撃破"],
  damage: ["ダメージ"],
  rush: ["ラッシュ"],
  attack: ["アタック"],
  strike: ["ストライク"],
  draw: ["ドロー"],
  discard: ["捨札"],
  hold: ["ホールド"],
  release: ["リリース"],
  deck: ["山札"],
  hand: ["手札"],
  power: ["パワーゾーン"],
  command: ["コマンド"],
  start: ["スタートフェイズ"],
  end: ["エンドフェイズ", "ターン終了"],
  battle: ["バトル"],
  bp: ["BP"],
};

/**
 * Splits card text into its effects: 「※…」 abilities and 「【名前】…」 combo / named effects.
 * A keyword alone (「※チェイス」) carries no sentence and is dropped.
 */
export function cardTextEffects(text: string): string[] {
  return text
    .split(/(?<=[\s。])(?=[※【])/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0 && /。|」$/.test(part));
}

/**
 * The part of the source card's text a pending effect choice is about, so the selection window can say
 * what it asks (XG3-046's 撃破 ability rather than its 【キングストーンフラッシュ】). Falls back to the
 * whole text when the part can't be told apart.
 */
export function effectExcerpt(engine: EngineApi, text: string | undefined, effectId: string, optional = false): string | undefined {
  if (!text) return undefined;
  const parts = cardTextEffects(text);
  if (parts.length <= 1) return parts[0] ?? text;
  const pick = (found: string[]) => (found.length === 1 ? found[0] : undefined);
  const label = engine.getEffectLabel(effectId).replace(/^【|】$/g, "");
  const named = label !== effectId ? pick(parts.filter((p) => p.includes(`【${label}】`))) : undefined;
  if (named) return named;
  if (optional) {
    const may = pick(parts.filter((p) => /てもよい|ことができる/.test(p)));
    if (may) return may;
  }
  const words = effectId
    .toLowerCase()
    .split(/[^a-z]+/)
    .flatMap((w) => EFFECT_ID_WORDS[w] ?? []);
  if (words.length > 0) {
    const scores = parts.map((p) => words.filter((w) => p.includes(w)).length);
    const best = Math.max(...scores);
    if (best > 0 && scores.filter((s) => s === best).length === 1) return parts[scores.indexOf(best)];
  }
  return parts.join("\n");
}

/** Describes the pending choice or reaction window, if any. */
export function buildPendingView(engine: EngineApi, state: GameState): PendingView | null {
  const index = indexInstances(state);
  const who = (p: PlayerId | undefined) => (p ? PLAYER_LABELS[p] : "?");
  const sourceText = (cardId: string | undefined) => (cardId ? state.definitions[cardId]?.text : undefined);
  // The engine asks these before anything else (getLegalActions checks them first).
  const register = state.pendingRegister;
  if (register) {
    return {
      actor: who(register.ownerPlayerId),
      title: `レジスト: 「${instanceName(state, register.instanceId, index)}」がバトルエリアから離れる。レジストするか選ぶ`,
      source: cardName(state, register.leavingCardId),
      detail: sourceText(register.leavingCardId),
    };
  }
  const chase = state.pendingChase;
  if (chase) return { actor: who(chase.chaserPlayerId), title: "チェイス: 乗り換えるビークルを選ぶか、チェイスしない" };
  const morph = state.pendingMorph;
  const choice = state.pendingEffectChoice;
  if (morph && choice) {
    const unitId = morph.activeMorphUnitInstanceId ?? morph.morphUnitInstanceIds[0];
    // 入れ替わる前のユニットのいるエリア（2026-11-29「モーフの入れ替わる前後のユニット名とそのエリアやゾーンを記載」）。
    const defender = state.players[morph.defenderPlayerId];
    const area = unitId && defender.battle.some((c) => c.instanceId === unitId) ? "バトルエリアの" : unitId && defender.rush.some((c) => c.instanceId === unitId) ? "ラッシュエリアの" : "";
    return {
      actor: who(choice.playerId),
      title: `モーフ: ${who(morph.rusherPlayerId)}が「${instanceName(state, morph.rushedInstanceId, index)}」をラッシュ。${area}「${unitId ? instanceName(state, unitId, index) : "?"}」と置き換えるカードを選ぶ（任意）`,
      source: cardName(state, choice.sourceCardId),
      detail: sourceText(choice.sourceCardId),
    };
  }
  if (morph && !morph.activeMorphUnitInstanceId && morph.morphUnitInstanceIds.length > 1) {
    // The turn player orders several morph reactions (wiki p1827), so the rusher may pick the opponent's units.
    return {
      actor: who(morph.phasePlayerId),
      title: `モーフの順番: ${who(morph.rusherPlayerId)}が「${instanceName(state, morph.rushedInstanceId, index)}」をラッシュ。先にモーフする${who(morph.defenderPlayerId)}のユニットを選ぶ（${morph.morphUnitInstanceIds.length}体が反応）`,
    };
  }
  // 止められないループ（engine rules/loopPriority.ts）: ターンプレイヤーが優先する効果を選ぶ。
  if (choice?.kind === "simultaneous_order" && choice.effectId === "loop_priority") {
    return {
      actor: who(choice.playerId),
      title: "ループの優先: 互いの条件を崩し合う効果のうち、優先して適用するものを選ぶ",
    };
  }
  if (choice?.kind === "simultaneous_order") {
    return {
      actor: who(choice.playerId),
      title: "処理順の選択: 同時に起きた効果のうち、先に処理するものを選ぶ",
      source: choice.sourceCardId === "engine" ? undefined : cardName(state, choice.sourceCardId),
      detail: choice.sourceCardId === "engine" ? undefined : sourceText(choice.sourceCardId),
    };
  }
  // 「自軍山札を見て…」で選べるカードがなかった: 山札を見るだけの窓（engine rules/deckLook.ts）。
  if (choice?.effectId === "deck_look") {
    return {
      actor: who(choice.playerId),
      title: `山札を見る「${cardName(state, choice.sourceCardId) || choice.sourceCardId}」: 選べるカードはありません`,
      source: cardName(state, choice.sourceCardId),
      detail: sourceText(choice.sourceCardId),
    };
  }
  // 「好きな順で山札の上（下）に戻す」の順番の選択（engine rules/deckOrder.ts）。カードを選ぶ選択の直後に同じカードの名前・
  // テキストで開くので、「効果の選択」の題では効果がもう1回発動したように見えた（RS-186 プロバイダーベース、2026-11-05）。
  const order = choice?.deckOrderMeta;
  if (choice && order) {
    const top = order.to === "top";
    const numbered = choice.selectedInstanceIds?.length ?? 0;
    return {
      actor: who(choice.playerId),
      title: `続き「${cardName(state, choice.sourceCardId) || choice.sourceCardId}」: 山札の${top ? "上" : "下"}に戻す順番を選ぶ（${top ? "1番が一番上" : "最後の番号が一番下"}） ${numbered}/${order.ids.length}`,
      source: cardName(state, choice.sourceCardId),
      detail: sourceText(choice.sourceCardId),
    };
  }
  // 置き換えの常駐（engine rules/errataCardEffects.ts。RK-022 ライダーパス・RK-080 超変身・RK-082）: 場のユニット → 重ねたカードの順。
  if (choice && (choice.effectId === "rider_pass_unit" || choice.effectId === "rider_pass_card")) {
    const name = cardName(state, choice.sourceCardId) || choice.sourceCardId;
    const unitId = choice.effectId === "rider_pass_card" ? choice.selectedInstanceIds?.[0] : undefined;
    return {
      actor: who(choice.playerId),
      title: unitId
        ? `効果の選択「${name}」: 「${instanceName(state, unitId, index)}」と置き換える重ねたカードを選ぶ（任意）`
        : `効果の選択「${name}」: 置き換える場のユニットを選ぶ（任意）`,
      source: cardName(state, choice.sourceCardId),
      detail: effectExcerpt(engine, sourceText(choice.sourceCardId), choice.effectId, choice.optional),
    };
  }
  // 置き換えの続き: 重ねたカードの追加条件（支払い方・素材の送り先・素材）。engine rules/errataCardEffects.ts riderPassMeta。
  if (choice?.riderPassMeta && (choice.effectId === "rider_pass_pay_mode" || choice.effectId === "rider_pass_destination" || choice.effectId === "rider_pass_material")) {
    const meta = choice.riderPassMeta;
    const incoming = instanceName(state, meta.cardInstanceId, index);
    const rest = meta.needed - meta.chosen.length;
    const title =
      choice.effectId === "rider_pass_pay_mode"
        ? `「${incoming}」の追加条件を使うか選ぶ（必要パワーは満たしている）`
        : choice.effectId === "rider_pass_destination"
          ? `「${incoming}」の追加条件: 素材の送り先を選ぶ`
          : `「${incoming}」の追加条件の素材を選ぶ（あと${rest}枚）`;
    return {
      actor: who(choice.playerId),
      title: `効果の選択「${cardName(state, choice.sourceCardId) || choice.sourceCardId}」: ${title}`,
      source: cardName(state, choice.sourceCardId),
      detail: sourceText(meta.cardInstanceId ? (index.get(meta.cardInstanceId) ?? choice.sourceCardId) : choice.sourceCardId),
    };
  }
  // 必要パワー「－」のカードを効果で出す: 追加条件を使うか（engine rules/effectRush.ts EFFECT_RUSH_PAY_MODE・rules/castoff.ts）。
  if (choice && (choice.effectId === "effect_rush_pay_mode" || choice.effectId === "castoff_pay_mode")) {
    const rushingId = choice.effectId === "castoff_pay_mode" ? choice.castoffDeckInstanceId : choice.sourceInstanceId;
    const rushingCardId = rushingId ? index.get(rushingId) : undefined;
    const def = rushingCardId ? state.definitions[rushingCardId] : undefined;
    const cost = def?.powerCost !== undefined ? String(def.powerCost).replace(/[-－]$/, "") : "";
    return {
      actor: who(choice.playerId),
      title: `「${rushingCardId ? cardName(state, rushingCardId) : "?"}」の追加条件を使うか選ぶ（必要パワー${cost}は満たしている）`,
      source: cardName(state, choice.sourceCardId),
      detail: def?.rushAdditionalCondition?.text ? `追加条件：${def.rushAdditionalCondition.text}` : undefined,
    };
  }
  if (choice) {
    const selected = choice.selectedInstanceIds?.length ?? 0;
    // multiPick（selectCount は 1 のままの「N枚まで」「好きな数」）は上限があれば「N/上限」、なければ選んだ数。
    const limit = choice.multiPick ? choice.multiPick.limit : choice.selectCount;
    const count = limit ? ` ${selected}/${limit}` : choice.multiPick && selected > 0 ? ` ${selected}枚` : "";
    return {
      actor: who(choice.playerId),
      title: `効果の選択「${effectLabel(engine, state, choice.effectId, choice.sourceCardId)}」${count}${choice.optional ? "（任意）" : ""}${viewedDeckNote(state, choice)}`,
      source: choice.sourceCardId === "engine" ? undefined : cardName(state, choice.sourceCardId),
      detail:
        choice.sourceCardId === "engine"
          ? undefined
          : effectExcerpt(engine, sourceText(choice.sourceCardId), choice.effectId, choice.optional),
    };
  }
  const payment = state.pendingCommandPayment;
  if (payment) {
    const cats = payment.categories?.length ? ` カテゴリ:${payment.categories.join("/")}` : "";
    return {
      actor: who(payment.playerId),
      title: `コマンド支払い: ${payment.totalNeeded}枚ホールド${cats}`,
      source: cardName(state, payment.sourceCardId),
      detail: sourceText(payment.sourceCardId),
    };
  }
  const damage = state.pendingDamagePayment;
  if (damage) {
    return {
      actor: who(damage.choosingPlayerId ?? damage.playerId),
      title: `ダメージ支払い: あと${damage.remainingFlips}枚を裏返す（計${damage.totalDamage}）`,
    };
  }
  const rideOff = state.pendingRideOffChoice;
  if (rideOff) {
    return {
      actor: who(rideOff.playerId),
      title: `ライドオフ: 「${instanceName(state, rideOff.vehicleInstanceId, index)}」からライドオフするか選ぶ`,
      source: instanceName(state, rideOff.instanceId, index),
    };
  }
  const zord = state.pendingZordSetup;
  if (zord) {
    return {
      actor: who(zord.playerId),
      title: "ゾードラッシュの素材を選択",
      source: instanceName(state, zord.zordInstanceId, index),
    };
  }
  if (state.pendingStrike) return { actor: "", title: "ストライクへの反応" };
  const battle = state.pendingBattle;
  if (battle) {
    return {
      actor: "",
      title: `アタックへの反応: 「${instanceName(state, battle.attackerInstanceId, index)}」→「${instanceName(state, battle.defenderInstanceId, index)}」`,
    };
  }
  if (state.pendingRush) return { actor: "", title: "ラッシュへの反応" };
  if (state.pendingGiantBomb) return { actor: who(state.pendingGiantBomb.ownerId), title: "撃破されたユニットへの反応: 使うか、反応しない" };
  if (state.pendingLeave) return { actor: who(state.pendingLeave.ownerPlayerId), title: "離れるユニットへの反応" };
  if (state.pendingBattleEntry) {
    return {
      actor: who(state.pendingBattleEntry.playerId),
      title: "バトル進入中: アタック・ストライク・パスを選択",
      source: instanceName(state, state.pendingBattleEntry.instanceId, index),
    };
  }
  return null;
}

export function pendingLines(view: PendingView | null, wrap: WrapOptions, maxDetailLines = 3): string[] {
  if (!view) return [];
  const lines = wrapText(`${view.actor ? `[${view.actor}] ` : ""}${view.title}`, wrap);
  if (view.source) lines.push(...wrapText(`カード: ${view.source}`, wrap));
  if (view.detail) lines.push(...wrapText(view.detail, { ...wrap, maxLines: maxDetailLines }));
  return lines;
}

// Fields of an effect choice's card-specific metadata that hold the deck card(s) the chooser is looking at
// (RM-017 rm1Meta.topInstanceId, RK-270 rk13Meta.target, XG6-045 xg6Meta.ids, ...).
const VIEWED_META_KEYS = new Set(["top", "topId", "topInstanceId", "revealedId", "revealedInstanceIds", "picked", "remainingIds", "target", "ids"]);

/**
 * Deck cards the human is looking at while answering an effect choice ("山札の上から1枚を見る"), which the
 * choice's options don't show because they are words (山札の上 / 山札の下) rather than the card itself.
 */
export function viewedCardIds(state: GameState): string[] {
  const choice = state.pendingEffectChoice;
  if (!choice || choice.playerId !== HUMAN) return [];
  return choiceViewedDeckIds(state, choice);
}

/** The deck cards an effect choice shows its chooser (whoever that is), besides the cards it offers. */
function choiceViewedDeckIds(state: GameState, choice: NonNullable<GameState["pendingEffectChoice"]>): string[] {
  // 「山札の上から…をオモテにしてもよい」の発動の確認の間は、山札のカードを見せない（engine rules/revealGate.ts）。
  if (choice.revealGate) return [];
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
 * Whose deck the cards a choice shows are from, for its title: 「（敵軍山札の上のカード）」. XG2-048【レーダーアイ】 asks
 * 山札の上／下 for both decks in turn, and the window did not say which deck the card was from (2026-12-02 report).
 * 自軍／敵軍 is seen from the chooser.
 */
function viewedDeckNote(state: GameState, choice: NonNullable<GameState["pendingEffectChoice"]>): string {
  const ids = choiceViewedDeckIds(state, choice);
  if (ids.length === 0) return "";
  const ownerOf = (id: string) => (["player1", "player2"] as const).find((p) => state.players[p].deck.some((c: { instanceId: string }) => c.instanceId === id))!;
  const owners = [...new Set(ids.map(ownerOf))];
  const side = (p: PlayerId) => (p === choice.playerId ? "自軍" : "敵軍");
  if (owners.length > 1) return "（自軍・敵軍の山札のカード）";
  const owner = owners[0]!;
  const top = ids.length === 1 && state.players[owner].deck[0]?.instanceId === ids[0];
  return `（${side(owner)}山札${top ? "の上" : ""}のカード）`;
}
