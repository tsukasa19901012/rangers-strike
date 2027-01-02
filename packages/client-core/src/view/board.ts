// Text view model of the board, built from GameState. Renderers only draw the
// returned lines; nothing here depends on screen size except the wrap width.
import type { EngineApi, GameState, PlayerId } from "../engineApi";
import { CPU, HUMAN } from "../engineApi";
import { PHASE_LABELS, PLAYER_LABELS, cardName, choiceDeckNote, choiceViewedDeckIds, choiceViewedDiscardIds, choiceViewedHandIds, indexInstances, instanceName } from "../text/labels";
import { wrapText, type WrapOptions } from "../text/wrap";
import { powerCount } from "./gui";
import { homingBulletTitle } from "./homingBullet";
import { zoneSendTitle } from "../text/zoneSend";
import { leaveTrigger, reactionChoice, reactionNote, reactionTrigger } from "./reactionView";
import { conditionPickWords, effectRushQuestion, rushConditionLine, zordSetupQuestion } from "./rushPick";

/** RK-177 蜂女が2体以上いるとき、何体目の【催眠音波】の選択か（制限は1体ごと。engine rules/rk/rk9UnitEffects.ts）。 */
function hachiNote(choice: NonNullable<GameState["pendingEffectChoice"]>): string {
  const hachi = choice.rk9Meta?.hachi;
  return hachi && hachi.count > 1 ? `: 蜂女${hachi.count}体のうち${hachi.index}体目（ホールド1回で外れる制限は1体分）` : "";
}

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

/** 素材の窓に、デンジ犬アイシー（RS-359【最後の手段】）で補える山札のカードが並んでいるときの説明。 */
function icyNote(state: GameState, playerId: PlayerId): string | undefined {
  const rush = state.players[playerId].rush;
  if (!rush.some((c) => c.icyPhantomDeckIndex !== undefined)) return undefined;
  const icy = rush.filter((c) => c.cardId === "RS-359" && c.icyPhantomDeckIndex === undefined).length;
  return `「自山札」を選ぶと、1枚につき${cardName(state, "RS-359")}を1体捨札にします（いま${icy}体）`;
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
      title: `レジスト: ${register.leave ? leaveTrigger(state, register.leave).line : `「${instanceName(state, register.instanceId, index)}」がバトルエリアから離れる`}。レジストするか選ぶ`,
      source: cardName(state, register.leavingCardId),
      detail: sourceText(register.leavingCardId),
    };
  }
  const chase = state.pendingChase;
  if (chase) {
    // ビークルが捨札になるときは、乗っているユニットの名前も書く（窓は乗り換えるビークルだけを並べる）。
    const rider = chase.mode === "vehicle_destroyed" ? `「${instanceName(state, chase.chaserInstanceId, index)}」が乗っている` : "";
    return { actor: who(chase.chaserPlayerId), title: `チェイス: ${rider}${leaveTrigger(state, chase.leaveIntent).line}。乗り換えるビークルを選ぶか、チェイスしない` };
  }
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
  // 相手のオペレーション・カウンター・バトルフェイズ開始時への反応（2027-01-01。view/reactionView.ts）。
  const reaction = reactionChoice(state);
  if (choice && reaction) return { actor: who(choice.playerId), title: reaction.title, source: cardName(state, choice.sourceCardId), detail: sourceText(choice.sourceCardId) };
  // 「ゾーンに送る／置く」の送り先（パワーゾーンかコマンドゾーン。text/zoneSend.ts）。
  const zoneSend = zoneSendTitle(state, index);
  if (zoneSend) {
    const actorId = choice?.playerId ?? state.pendingZordSetup?.playerId;
    return {
      actor: actorId ? who(actorId) : "",
      title: zoneSend.title,
      source: choice ? cardName(state, choice.sourceCardId) : state.pendingZordSetup ? instanceName(state, state.pendingZordSetup.zordInstanceId, index) : undefined,
      detail: zoneSend.detail ?? (choice ? sourceText(choice.sourceCardId) : undefined),
    };
  }
  // XG6-053 仮面ライダーアークが2体以上同時に L ユニットになれる（engine rules/loopPriority.ts ARK_LARGE_CHOICE_KEY）。
  if (choice?.loopPriorityMeta?.key === "xg6053_which_large") {
    return {
      actor: who(choice.playerId),
      title: `Lユニットになる「${cardName(state, choice.sourceCardId)}」を1体選ぶ（ほかはSユニットのまま）`,
      source: cardName(state, choice.sourceCardId),
      detail: sourceText(choice.sourceCardId),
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
  // RS-013 シーロンの光: 相手が選んだユニットをラッシュするか決める（engine rules/shironLight.ts）。
  if (choice?.kind === "shiron_light" && choice.shironLightMeta?.step === "rush") {
    return {
      actor: who(choice.playerId),
      title: `相手が「${instanceName(state, choice.shironLightMeta.pickedInstanceId ?? "", index)}」を選んだ（シーロンの光）: ラッシュするか決める`,
      source: cardName(state, choice.sourceCardId),
      detail: sourceText(choice.sourceCardId),
    };
  }
  // 「相手の手札を見て…」で選べるカードがなかった: 相手の手札を見るだけの窓（engine rules/deckLook.ts handLookChoice）。
  if (choice?.effectId === "hand_look") {
    return {
      actor: who(choice.playerId),
      title: `相手の手札を見る「${cardName(state, choice.sourceCardId) || choice.sourceCardId}」: 選べるカードはありません`,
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
      title: `続き「${cardName(state, choice.sourceCardId) || choice.sourceCardId}」${choiceDeckNote(state, choice)}: 山札の${top ? "上" : "下"}に戻す順番を選ぶ（${top ? "1番が一番上" : "最後の番号が一番下"}） ${numbered}/${order.ids.length}`,
      source: cardName(state, choice.sourceCardId),
      detail: sourceText(choice.sourceCardId),
    };
  }
  // RM-045 ガンギブソン【ホーミングブリッド】: 相手が選んだユニットを題に書く（view/homingBullet.ts）。
  const homing = homingBulletTitle(state, index);
  if (choice && homing) {
    return {
      actor: who(choice.playerId),
      title: homing,
      source: cardName(state, choice.sourceCardId),
      detail: effectExcerpt(engine, sourceText(choice.sourceCardId), choice.effectId, choice.optional),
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
  if (choice?.riderPassMeta && (choice.effectId === "rider_pass_pay_mode" || choice.effectId === "rider_pass_destination" || choice.effectId === "rider_pass_material" || choice.effectId === "rider_pass_entry_hold")) {
    const meta = choice.riderPassMeta;
    const incoming = instanceName(state, meta.cardInstanceId, index);
    const holding = choice.effectId === "rider_pass_entry_hold";
    const rest =
      (holding ? (meta.entryNeeded ?? 0) - (meta.entryHolds?.length ?? 0) : meta.needed - meta.chosen.length) -
      (holding || choice.effectId === "rider_pass_material" ? (choice.selectedInstanceIds?.length ?? 0) : 0);
    const title =
      choice.effectId === "rider_pass_pay_mode"
        ? `「${incoming}」の追加条件を使うか選ぶ（必要パワーは満たしている）`
        : choice.effectId === "rider_pass_destination"
          ? `「${incoming}」の追加条件: 素材を選ぶ（次に送り先を選ぶ）`
          : holding
            ? `「${incoming}」がバトルエリアに出るためにホールドするコマンドを選ぶ（あと${rest}枚）`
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
  // 新しい常駐を置くために捨札にする自軍常駐を選ぶ窓（engine rules/residentDiscardPick.ts。2026-12-29 の報告）。
  if (choice?.residentPlaceMeta) {
    const incomingId = index.get(choice.residentPlaceMeta.incomingInstanceId) ?? choice.sourceCardId;
    return {
      actor: who(choice.playerId),
      title: `「${cardName(state, incomingId)}」を配置: 捨札にする常駐を選ぶ`,
      source: cardName(state, choice.sourceCardId),
      detail: "常駐は1枚まで（タッグと合わせれば2枚まで）。選ばなかった方は残る。",
    };
  }
  // 合体ユニットの素材を選ぶ窓（engine rules/fusionMaterialPick.ts。2026-12-16 の要望）。選べるのは、選んだカードと合わせて合体がそろうカードだけ。
  if (choice && choice.effectId === "fusion_material_pick" && choice.fusionPickMeta?.payment) {
    // 追加条件で2枚以上のカードを選ぶラッシュ（2026-12-17 クウガUF）: 選べるのは、選んだカードと合わせて追加条件がそろうカードだけ。
    const selected = choice.selectedInstanceIds?.length ?? 0;
    const name = cardName(state, choice.sourceCardId);
    const need = choice.multiPick?.limit ?? 0;
    const hint = choice.mayConfirm ? "・確定できます" : selected === 0 ? "" : "・追加条件がそろうまで選ぶ";
    return {
      actor: who(choice.playerId),
      title: `「${name}」をラッシュ: ${conditionPickWords(state, choice.sourceCardId, [...choice.validInstanceIds, ...(choice.selectedInstanceIds ?? [])])}（${selected}/${need}枚${hint}）`,
      detail: rushConditionLine(state, choice.sourceCardId),
    };
  }
  // 効果で出すとき（RS-605 異次元からの翼 等）の追加条件のカードを選ぶ窓（2026-12-31）。
  const effectRush = choice ? effectRushQuestion(state) : undefined;
  if (choice && effectRush) return { actor: who(choice.playerId), title: effectRush.title, source: cardName(state, choice.sourceCardId), detail: effectRush.detail };
  if (choice && choice.effectId === "fusion_material_pick") {
    const selected = choice.selectedInstanceIds?.length ?? 0;
    const name = cardName(state, choice.sourceCardId);
    const line = String(state.definitions[choice.sourceCardId]?.text ?? "").match(/合体[―─-][^※【]*/)?.[0]?.trim();
    const hint = choice.mayConfirm ? "確定できます" : selected === 0 ? "素材にするカードを選ぶ" : "合体がそろうまで選ぶ";
    return {
      actor: who(choice.playerId),
      title: `「${name}」をラッシュ: 合体の素材を選ぶ（${selected}体選択中・${hint}）`,
      source: name,
      detail: [line, icyNote(state, choice.playerId)].filter(Boolean).join("\n") || undefined,
    };
  }
  if (choice) {
    // 1枚だけ選ぶ窓は、選ぶと閉じるので、開いている間はまだ選んでいない。selectedInstanceIds には、前の段で選んだカード（RS-392 ゴーピンク・
    // RM-005 ダブルスナイパー 等）や残りの手番（RK-146 デネブ）が入っていて、選ぶ前から「1/1」と出ていた（2026-12-27 に見つけた）。
    const single = choice.selectCount === 1 && !choice.multiPick;
    const selected = single ? 0 : (choice.selectedInstanceIds?.length ?? 0);
    // multiPick（selectCount は 1 のままの「N枚まで」「好きな数」）は上限があれば「N/上限」、なければ選んだ数。
    const limit = choice.multiPick ? choice.multiPick.limit : choice.selectCount;
    const count = limit ? ` ${selected}/${limit}` : choice.multiPick && selected > 0 ? ` ${selected}枚` : "";
    return {
      actor: who(choice.playerId),
      title: `効果の選択「${effectLabel(engine, state, choice.effectId, choice.sourceCardId)}」${count}${choice.optional ? "（任意）" : ""}${hachiNote(choice)}${choiceDeckNote(state, choice)}${reactionNote(state, choice.playerId)}`,
      source: choice.sourceCardId === "engine" ? undefined : cardName(state, choice.sourceCardId),
      detail:
        choice.sourceCardId === "engine"
          ? undefined
          : effectExcerpt(engine, sourceText(choice.sourceCardId), choice.effectId, choice.optional),
    };
  }
  const payment = state.pendingCommandPayment;
  if (payment) {
    // 使うときに決めた対象（PR-012 隠流忍術がかわりにバトルさせるユニットなど）。
    const target = payment.continuation?.type === "play_counter" ? payment.continuation.substituteInstanceId : undefined;
    const to = target ? `（対象：「${instanceName(state, target, index)}」）` : "";
    const cats = payment.categories?.length ? ` カテゴリ:${payment.categories.join("/")}` : "";
    return {
      actor: who(payment.playerId),
      title: `コマンド支払い: ${payment.totalNeeded}枚ホールド${cats}${to}${reactionNote(state, payment.playerId)}`,
      source: cardName(state, payment.sourceCardId),
      detail: sourceText(payment.sourceCardId),
    };
  }
  const damage = state.pendingDamagePayment;
  if (damage) {
    const strike = damage.resume.kind === "strike" ? damage.resume.pending : undefined;
    const from = strike ? `（${strike.strikerPlayerId === HUMAN ? "自分" : "相手"}の「${instanceName(state, strike.strikerInstanceId, index)}」のストライク）` : "";
    return {
      actor: who(damage.choosingPlayerId ?? damage.playerId),
      title: `ダメージ支払い${from}: あと${damage.remainingFlips}枚を裏返す（計${damage.totalDamage}）`,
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
    const question = zordSetupQuestion(state, zord);
    const detail = [question.detail, icyNote(state, zord.playerId)].filter(Boolean).join("\n");
    return { actor: who(zord.playerId), title: question.title, ...(detail ? { detail } : {}) };
  }
  // カウンターなどの反応の窓: 何に対する反応かを書く（2027-01-01。view/reactionView.ts）。
  const trigger = reactionTrigger(state);
  if (trigger) return { actor: "", title: `${trigger.line}: 反応するか選ぶ` };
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

/**
 * Deck cards the human is looking at while answering an effect choice ("山札の上から1枚を見る"), which the
 * choice's options don't show because they are words (山札の上 / 山札の下) rather than the card itself.
 */
export function viewedCardIds(state: GameState): string[] {
  const choice = state.pendingEffectChoice;
  if (!choice || choice.playerId !== HUMAN) return [];
  // 相手の手札で見ているカード（RS-185 カーナビックなど。text/labels.ts choiceViewedHandIds）も、山札のカードの後に並べる。
  // 捨札にしたあと「置き直してもよい」と聞くカード（XG7-060 など。choiceViewedDiscardIds）も出す。
  return [...choiceViewedDeckIds(state, choice), ...choiceViewedHandIds(state, choice), ...choiceViewedDiscardIds(state, choice)];
}


