import { hasNameOrAlias } from "../core/cardNames";
import { noteDestroyedForLog } from "../log/destroyTracker";
import { xg7UsableAsName } from "./xg7/xg7Fields";
import type { GameState, PlayerId } from "../types/game";
import { openSet9ADestroyedEffects } from "./legend1/set9NamedEffectsA";
import { applySet7AAfterDiscard } from "./legend1/set7NamedEffectsA";
import { applySet9DAfterDiscard } from "./legend1/set9NamedEffectsD";
import { applyRk1AfterDiscard } from "./rk/rk1NamedEffects";
import { applyOtherLinesAfterDiscard } from "./legend1/otherLinesNamedEffects";
import { cardName, getDefinition } from "../core/catalog";
import { leaveCommandZone, removeAt, updatePlayer } from "../core/helpers";
import { resolveLegend2OnDestroy } from "./legend2/destroyEffects";
import { tryResolveDslTriggeredEffects } from "../dsl/triggerResolver";
import { startSelectUnitChoice } from "./pendingChoices";
import { applyReanimate } from "./reanimate";
import { openNamedReanimateChoice } from "./namedReanimateChoice";
import { startSuperGekiRedChoice } from "./legend1/set6AuditFixes";
import { buildLogEntry } from "../log/formatLog";
import { resolveZordFusionPartnerIds } from "../dsl/zordBridge";
import { applyHungerGodCeaseShuffle } from "./batch04FieldEffects";
import { resolveAbaRedDestroyDamage } from "./namedUnitEffects";
import { tagOpenedDestroyTrigger } from "./destroyTriggerTiming";
import type { DeferredDestroyTrigger, DestroyedFactInfo } from "../types/game";
import { GRAND_LINER_RUSH, gekidoSourcesForDestroyed, openGekidoZan, openGrandLinerRush } from "./legend1/set7NamedEffectsB";
import { createResultCutter } from "../log/effectResult";
import { hungerShuffleDetail } from "../log/hungerShuffleLog";


/**
 * 自軍コマンドゾーンか自軍捨札の「targetName」を 1 枚ラッシュエリアに出す（XG3-099 ロボタックSM・XG7-063 シャークラーSM）。
 * 候補が 1 枚ならそれを出し、2 枚以上ならコマンドゾーンと捨札の両方から選ぶ（rules/namedReanimateChoice.ts）。
 */
function reanimateNamedToRush(
  state: GameState,
  ctx: UnitLeftZoneContext,
  targetName: string,
  effectId: string,
): { state: GameState; log: string | null } {
  const player = state.players[ctx.ownerPlayerId];
  // 「※これは「X」としてつかえる」の別名も対象（atwiki/page-1668 Q1）。
  const inCommand = player.command.filter((c) => hasNameOrAlias(getDefinition(state.definitions, c.cardId), targetName));
  const inDiscard = player.discard.filter((c) => hasNameOrAlias(getDefinition(state.definitions, c.cardId), targetName));
  const total = inCommand.length + inDiscard.length;
  if (total === 0) return { state, log: null };

  if (total > 1) {
    const ids = [...inCommand, ...inDiscard].map((c) => c.instanceId);
    const withChoice = openNamedReanimateChoice(state, { ownerPlayerId: ctx.ownerPlayerId, phasePlayerId: ctx.phasePlayerId, cardId: ctx.cardId, instanceId: ctx.instanceId }, ids);
    return { state: withChoice, log: buildLogEntry(ctx.ownerPlayerId, "destroy_effect", ctx.cardId, withChoice.definitions, `${effectId}_choice`) };
  }

  if (inDiscard.length === 1) {
    const ns = applyReanimate(state, {
      playerId: ctx.ownerPlayerId,
      instanceId: inDiscard[0]!.instanceId,
      from: "discard",
      to: "rush",
    });
    return { state: ns, log: buildLogEntry(ctx.ownerPlayerId, "destroy_effect", ctx.cardId, ns.definitions, effectId) };
  }

  const target = inCommand[0]!;
  const idx = player.command.findIndex((c) => c.instanceId === target.instanceId);
  const [, newCommand] = removeAt(player.command, idx);
  const ns = {
    ...state,
    ...updatePlayer(state, ctx.ownerPlayerId, {
      ...player,
      command: newCommand,
      rush: [...player.rush, leaveCommandZone(target)],
    }),
  };
  return { state: ns, log: buildLogEntry(ctx.ownerPlayerId, "destroy_effect", ctx.cardId, ns.definitions, effectId) };
}

/**
 * RS-256 闇の戒律（常駐）の一部:「自軍バトルフェイズに敵軍ユニットを1体撃破するたび、重ねたカードの上から1枚を手札に加える」。
 * 撃破の方法は問わない（タイムイエロー等で敵軍ユニット同士をバトルさせて撃破しても満たす。faq-card-5 RS-256）。
 * 重ねたカード（stackedCards）は後から重ねたものが上。
 */
function applyDarkLawDrawOnEnemyDestroyed(state: GameState, ctx: UnitLeftZoneContext): GameState {
  if (state.phase !== "battle") return state;
  const lawOwner = ctx.phasePlayerId;
  if (lawOwner === ctx.ownerPlayerId) return state;
  const player = state.players[lawOwner];
  const index = player.operation.findIndex((c) => c.cardId === "RS-256" && (c.stackedCards?.length ?? 0) > 0);
  if (index < 0) return state;
  const law = player.operation[index]!;
  const stacked = [...(law.stackedCards ?? [])];
  const top = stacked.pop()!;
  const operation = [...player.operation];
  operation[index] = { ...law, stackedCards: stacked };
  return {
    ...state,
    ...updatePlayer(state, lawOwner, {
      ...player,
      operation,
      hand: [...player.hand, { ...top, faceDown: undefined }],
    }),
  };
}

export type UnitLeftZoneContext = {
  ownerPlayerId: PlayerId;
  instanceId: string;
  cardId: string;
  fromZone: "rush" | "battle";
  toZone: string;
  phasePlayerId: PlayerId;
  /** ルール: R-DESTROY-02 — 撃破による移動か。省略時は捨札への移動を撃破とみなす。 */
  destroyed?: boolean;
  /** バトルによる撃破のとき、バトルの相手のユニット（RS-453【激怒斬り】）。 */
  battleOpponentInstanceId?: string;
};

/**
 * 「撃破されたとき」の効果（捨札になったかどうかを問わない）。
 * ルール: R-DESTROY-01, R-DESTROY-02 — 撃破と捨札は別。撃破されたユニットが置換・カウンター・レジストで
 * 場に留まっても、捨札以外へ置かれても、「撃破された」事実は残るので発動する。
 * 「撃破されて捨札になったとき」は捨札に置かれたときだけ（resolveUnitLeftZoneEffectsImpl）。
 * ルール: R-DESTROY-03 — 除外は撃破ではないので、除外ではこれを呼ばない。
 * ルール: R-TIME-01 — 段階 2 の誘発（1「撃破したとき」→ 2「撃破されたとき」→ 3 捨札へ移動 → 4「撃破されて捨札になったとき」）。
 */
export function resolveDestroyedFactEffects(
  state: GameState,
  ownerPlayerId: PlayerId,
  cardId: string,
  info?: DestroyedFactInfo,
): { state: GameState; logs: string[] } {
  // RS-054 アバレッド等「※これが撃破されたとき、1点ダメージを受ける。」
  const aba = resolveAbaRedDestroyDamage(state, ownerPlayerId, cardId);
  // RS-093【かんしゃく】・RS-116【鳴き声】「これが撃破されたとき、…」
  const legend2 = resolveLegend2OnDestroy(aba.state, ownerPlayerId, cardId);
  // RS-453 サムライマン【激怒斬り】「…自軍ユニットがユニットサイズの違うユニットとバトルして撃破された時」（rules/legend1/set7NamedEffectsB.ts）。
  const gekido = info?.gekidoSources?.length
    ? openGekidoZan(legend2.state, ownerPlayerId, info.gekidoSources, info.phasePlayerId ?? ownerPlayerId)
    : legend2.state;
  // RS-626【メガシールド】「敵軍ターン中、これが撃破されたとき」（rules/legend1/set9NamedEffectsA.ts）。
  const set9a = openSet9ADestroyedEffects(gekido, ownerPlayerId, cardId);
  // ルール: R-TIME-01 — ここで開いた選択は段階 2（「撃破されたとき」）の誘発。
  return { state: tagOpenedDestroyTrigger(state, set9a, "destroyed"), logs: [...aba.logs, ...legend2.logs] };
}

/** UnitLeftZone リスナー本体: 捨札離場時の撃破誘発と自ダメージ。 */
export function resolveUnitLeftZoneEffectsImpl(
  state: GameState,
  ctx: UnitLeftZoneContext,
): { state: GameState; logs: string[] } {
  let nextState = state;
  const logs: string[] = [];
  // 効果を1つ解決するごとに、その結果をその効果の行に書く（log/effectResult.ts createResultCutter）。
  const cut = createResultCutter(nextState, logs);

  if (
    (ctx.fromZone === "rush" || ctx.fromZone === "battle") &&
    // 「ユニットでなくなるとき」はエリアを離れるとき全て（手札・コマンド・山札・除外も。2026-12-16）。
    ctx.toZone !== "rush" && ctx.toZone !== "battle" &&
    ctx.cardId === "RS-580"
  ) {
    const discardBefore = { player1: nextState.players.player1.discard.length, player2: nextState.players.player2.discard.length };
    nextState = applyHungerGodCeaseShuffle(nextState, [ctx.instanceId]);
    // 互いの捨札を何枚山札に戻してシャッフルしたかをログに書く（2026-12-17 ユーザー要望。log/hungerShuffleLog.ts）。
    logs.push(
      buildLogEntry(ctx.ownerPlayerId, "named_effect", "RS-580", nextState.definitions, hungerShuffleDetail(
        discardBefore.player1 - nextState.players.player1.discard.length,
        discardBefore.player2 - nextState.players.player2.discard.length,
      )),
    );
    nextState = cut(nextState);
  }

  const wentToDiscard = ctx.toZone === "discard";
  // ルール: R-DESTROY-02 — 撃破を経ずに捨札になった場合は「撃破されたとき」系は発動しない。
  const destroyed = ctx.destroyed ?? wentToDiscard;
  if (!destroyed) {
    return { state: nextState, logs };
  }
  // 効果の結果のログで「撃破した」と書くため（log/destroyTracker.ts）。
  noteDestroyedForLog(ctx.instanceId);
  nextState = applyDarkLawDrawOnEnemyDestroyed(nextState, ctx);
  nextState = cut(nextState);
  const gekidoSources = gekidoSourcesForDestroyed(nextState, ctx);
  const factInfo: DestroyedFactInfo | undefined =
    gekidoSources.length > 0 ? { gekidoSources, phasePlayerId: ctx.phasePlayerId } : undefined;
  if (nextState.destroyTriggerHold) {
    // ルール: R-TIME-01 — 撃破した側の段階 1「撃破したとき」を先に解決するあいだ、撃破された側の誘発
    // （段階 2・段階 4。自動処理も選択も）は解決せずに待たせる（rules/destroyTriggerQueue.ts）。
    const queued: DeferredDestroyTrigger[] = [
      ...(nextState.deferredDestroyTriggers ?? []),
      {
        kind: "destroyed_fact",
        step: "destroyed",
        ownerPlayerId: ctx.ownerPlayerId,
        cardId: ctx.cardId,
        ...(factInfo ? { battleDestroyInfo: factInfo } : {}),
      },
    ];
    if (wentToDiscard) queued.push({ kind: "after_discard", step: "after_discard", ctx: { ...ctx } });
    return { state: { ...nextState, deferredDestroyTriggers: queued }, logs };
  }
  // ルール: R-TIME-01, R-DESTROY-02 — 段階 2「撃破されたとき」→ 3 捨札へ移動 → 4「撃破されて捨札になったとき」。
  // 段階 2 は捨札以外に置かれても発動し、段階 4 より先に解決する（ユーザー決定 2026-10-11）。
  const fact = resolveDestroyedFactEffects(nextState, ctx.ownerPlayerId, ctx.cardId, factInfo);
  nextState = fact.state;
  logs.push(...fact.logs);
  nextState = cut(nextState);
  if (!wentToDiscard) {
    // 撃破されたが捨札以外（パワーゾーン等）に置かれた: 「撃破されて捨札になったとき」は発動しない（R-REPL-02）。
    return { state: nextState, logs };
  }
  const afterDiscard = resolveAfterDiscardDestroyEffects(nextState, ctx);
  return { state: afterDiscard.state, logs: [...logs, ...afterDiscard.logs] };
}

/**
 * 「撃破されて捨札になったとき」を resolveAfterDiscardDestroyEffects の個別処理だけで解決するカード。
 * RS-427 スーパーゲキイエロー・RS-428 スーパーゲキブルー: 「自軍捨札に「X」のカードがあれば1枚選び、自軍ラッシュエリアに出す」
 * （候補が1枚なら選択なしで出す、2枚以上なら選択）。
 */
const ON_DESTROY_HANDLED_BELOW = new Set(["RS-427", "RS-428"]);

/**
 * 段階 4（R-TIME-01）: 撃破されて実際に捨札に置かれたあとの「撃破されて捨札になったとき」「捨札になったとき」。
 * ここで開いた選択は段階 4 のタイミング。
 */
export function resolveAfterDiscardDestroyEffects(
  state: GameState,
  ctx: UnitLeftZoneContext,
): { state: GameState; logs: string[] } {
  let nextState = state;
  const logs: string[] = [];
  // 効果を1つ解決するごとに、その結果をその効果の行に書く（log/effectResult.ts createResultCutter）。
  const cut = createResultCutter(nextState, logs);
  const beforeAfterDiscard = nextState;

  // 下で個別に解決するカード（RS-427・RS-428）は DSL（文言の正規化で on_destroy の選択になる）を通さない。
  // 両方を通すと、個別処理がゲキイエロー等を出したあとに DSL の古い選択が残る（二重解決）。
  if (!ON_DESTROY_HANDLED_BELOW.has(ctx.cardId)) {
    const destroyDsl = tryResolveDslTriggeredEffects({
      state: nextState,
      cardId: ctx.cardId,
      instanceId: ctx.instanceId,
      playerId: ctx.ownerPlayerId,
      phasePlayerId: ctx.phasePlayerId,
      triggerType: "on_destroy",
      logAction: "destroy_effect",
    });
    nextState = destroyDsl.state;
    logs.push(...destroyDsl.logs);
    nextState = cut(nextState);
  }

  // 「※これが撃破されて捨札になったとき、自軍捨札の「X」を1枚選び…ラッシュエリアに出す」は
  // DSL 正規化（dsl/effectTextNormalization）で on_destroy の効果として上の DSL 解決で扱う。

  if (ctx.cardId === "RS-427") {
    const player = nextState.players[ctx.ownerPlayerId];
    const gekiInDiscard = player.discard.filter(
      (c) => cardName(nextState.definitions, c.cardId) === "ゲキイエロー",
    );
    if (gekiInDiscard.length === 1) {
      nextState = applyReanimate(nextState, {
        playerId: ctx.ownerPlayerId,
        instanceId: gekiInDiscard[0]!.instanceId,
        from: "discard",
        to: "rush",
      });
      logs.push(buildLogEntry(ctx.ownerPlayerId, "destroy_effect", ctx.cardId, nextState.definitions, "super_geki_yellow_reanimate"));
      nextState = cut(nextState);
    } else if (gekiInDiscard.length > 1) {
      const withChoice = startSelectUnitChoice(nextState, {
        playerId: ctx.ownerPlayerId,
        effectId: "super_geki_yellow_reanimate",
        sourceCardId: ctx.cardId,
        phasePlayerId: ctx.phasePlayerId,
        validInstanceIds: gekiInDiscard.map((c) => c.instanceId),
        unitDestination: "rush_from_discard",
        optional: false,
      });
      if (withChoice) {
        nextState = withChoice;
        logs.push(buildLogEntry(ctx.ownerPlayerId, "destroy_effect", ctx.cardId, nextState.definitions, "super_geki_yellow_reanimate_choice"));
        nextState = cut(nextState);
      }
    }
  }

  // RS-428: destroyed → bring ゲキブルー from discard to rush
  if (ctx.cardId === "RS-428") {
    const player = nextState.players[ctx.ownerPlayerId];
    const targets = player.discard.filter(
      (c) => cardName(nextState.definitions, c.cardId) === "ゲキブルー",
    );
    if (targets.length === 1) {
      nextState = applyReanimate(nextState, {
        playerId: ctx.ownerPlayerId,
        instanceId: targets[0]!.instanceId,
        from: "discard",
        to: "rush",
      });
      logs.push(buildLogEntry(ctx.ownerPlayerId, "destroy_effect", ctx.cardId, nextState.definitions, "geki_blue_reanimate"));
      nextState = cut(nextState);
    } else if (targets.length > 1) {
      const withChoice = startSelectUnitChoice(nextState, {
        playerId: ctx.ownerPlayerId,
        effectId: "geki_blue_reanimate",
        sourceCardId: ctx.cardId,
        phasePlayerId: ctx.phasePlayerId,
        validInstanceIds: targets.map((c) => c.instanceId),
        unitDestination: "rush_from_discard",
        optional: false,
      });
      if (withChoice) {
        nextState = withChoice;
        logs.push(buildLogEntry(ctx.ownerPlayerId, "destroy_effect", ctx.cardId, nextState.definitions, "geki_blue_reanimate_choice"));
        nextState = cut(nextState);
      }
    }
  }

  // XG2-099 カメロックSM の同じ効果は rules/xg2/xg2eEffects.ts（DSL の XG2-099::kamerock_return）で解決する。
  // ここでも出すと 2 枚出る・その選択の候補が古くなって止まる（2026-12-11 全カードの撃破時の効果の掃き出しで発見）。

  // XG3-099: destroyed → bring ロボタック from command or discard to rush
  if (ctx.cardId === "XG3-099") {
    const result = reanimateNamedToRush(nextState, ctx, "ロボタック", "robotack_reanimate");
    nextState = result.state;
    nextState = cut(nextState);
    if (result.log) logs.push(result.log);
  }

  // XG5-089: 撃破されて捨札になったときの「カバドス」の選択は rules/xg5/xg5eEffects.ts（DSL on_destroy の xg5:: キーワード。候補を選ばせる）。

  // XG7-063: destroyed → bring シャークラー from command or discard to rush
  if (ctx.cardId === "XG7-063") {
    const result = reanimateNamedToRush(nextState, ctx, "シャークラー", "sharklar_reanimate");
    nextState = result.state;
    nextState = cut(nextState);
    if (result.log) logs.push(result.log);
  }

  // RS-332: destroyed → bring each combo part (RS-334, RS-335, RS-336) from discard to rush
  if (ctx.cardId === "RS-332") {
    const partnerIds = resolveZordFusionPartnerIds("RS-332");
    for (const partnerId of partnerIds) {
      const player = nextState.players[ctx.ownerPlayerId];
      const inDiscard = player.discard.filter((c) => c.cardId === partnerId);
      if (inDiscard.length === 0) continue;
      nextState = applyReanimate(nextState, {
        playerId: ctx.ownerPlayerId,
        instanceId: inDiscard[0]!.instanceId,
        from: "discard",
        to: "rush",
      });
      logs.push(buildLogEntry(ctx.ownerPlayerId, "destroy_effect", ctx.cardId, nextState.definitions, "maji_lion_parts_reanimate"));
      nextState = cut(nextState);
    }
  }

  // RS-426: destroyed → bring スーパーゲキレッド from hand OR ゲキレッド from discard to rush
  if (ctx.cardId === "RS-426") {
    const player = nextState.players[ctx.ownerPlayerId];
    const superInHand = player.hand.filter(
      (c) => cardName(nextState.definitions, c.cardId) === "スーパーゲキレッド",
    );
    const baseInDiscard = player.discard.filter(
      (c) => cardName(nextState.definitions, c.cardId) === "ゲキレッド" || xg7UsableAsName(nextState, ctx.ownerPlayerId, c.cardId, "ゲキレッド"),
    );
    if (superInHand.length === 0 && baseInDiscard.length > 0) {
      // Only discard option: reanimate ゲキレッド
      nextState = applyReanimate(nextState, {
        playerId: ctx.ownerPlayerId,
        instanceId: baseInDiscard[0]!.instanceId,
        from: "discard",
        to: "rush",
      });
      logs.push(buildLogEntry(ctx.ownerPlayerId, "destroy_effect", ctx.cardId, nextState.definitions, "super_geki_red_reanimate"));
      nextState = cut(nextState);
    } else if (superInHand.length > 0 && baseInDiscard.length === 0) {
      // Only hand option: move スーパーゲキレッド from hand to rush
      const target = superInHand[0]!;
      const idx = player.hand.findIndex((c) => c.instanceId === target.instanceId);
      const [, newHand] = removeAt(player.hand, idx);
      nextState = {
        ...nextState,
        ...updatePlayer(nextState, ctx.ownerPlayerId, {
          ...nextState.players[ctx.ownerPlayerId],
          hand: newHand,
          rush: [...nextState.players[ctx.ownerPlayerId].rush, target],
        }),
      };
      logs.push(buildLogEntry(ctx.ownerPlayerId, "destroy_effect", ctx.cardId, nextState.definitions, "super_geki_red_reanimate"));
      nextState = cut(nextState);
    } else if (superInHand.length > 0 && baseInDiscard.length > 0) {
      // 両方あればどちらか1枚をプレイヤーが選ぶ（「どちらか1枚を選び」atwiki/page-509。見送れない）。
      nextState = startSuperGekiRedChoice(
        nextState,
        ctx.ownerPlayerId,
        ctx.phasePlayerId,
        superInHand.map((c) => c.instanceId),
        baseInDiscard.map((c) => c.instanceId),
      );
      logs.push(buildLogEntry(ctx.ownerPlayerId, "destroy_effect", ctx.cardId, nextState.definitions, "super_geki_red_reanimate_choice"));
      nextState = cut(nextState);
    }
  }

  // RS-471 グランドライナー ※: 敵軍ターン中に撃破されて捨札になったとき、自軍コマンドゾーンの「メカ」の M ユニットのカードを
  // 好きな枚数選び、自軍ラッシュエリアに出してもよい（rules/legend1/set7NamedEffectsB.ts）。
  if (ctx.cardId === "RS-471" && ctx.phasePlayerId !== ctx.ownerPlayerId) {
    const withChoice = openGrandLinerRush(nextState, ctx.ownerPlayerId, ctx.cardId, ctx.phasePlayerId);
    if (withChoice) {
      nextState = withChoice;
      logs.push(buildLogEntry(ctx.ownerPlayerId, "destroy_effect", ctx.cardId, nextState.definitions, GRAND_LINER_RUSH));
      nextState = cut(nextState);
    }
  }

  // RS-435 アレ（※常駐）: 敵軍ターン中、特徴「忍者」の自軍ユニットが撃破されて捨札になったとき（rules/legend1/set7NamedEffectsA.ts）。
  nextState = applySet7AAfterDiscard(nextState, ctx);
  nextState = cut(nextState);
  // RS-678【ランドスライサー】: このターン、次に自軍 S ユニットが撃破されて捨札になったとき（rules/legend1/set9NamedEffectsD.ts）。
  nextState = applySet9DAfterDiscard(nextState, ctx);
  nextState = cut(nextState);
  // XG2-041【真・土煙の舞い】: このターン、次に自軍 S ユニットが撃破されて捨札になったとき（rules/legend1/otherLinesNamedEffects.ts）。
  nextState = applyOtherLinesAfterDiscard(nextState, ctx);
  nextState = cut(nextState);
  // RK-003 カイゾーグ（※常駐）: 敵軍ターン中、自軍 S ユニットが撃破されて捨札になったとき（rules/rk/rk1NamedEffects.ts）。
  nextState = applyRk1AfterDiscard(nextState, ctx);
  nextState = cut(nextState);

  return { state: tagOpenedDestroyTrigger(beforeAfterDiscard, nextState, "after_discard"), logs };
}
