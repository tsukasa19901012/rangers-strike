"use client";

import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import type { CardDefinition } from "@rangers-strike/cards";
import type { CardInstance, PlayerId } from "@rangers-strike/engine";
import { COMMAND_ZONE_MAX, isRushable, isUnit, rushCardsForDisplay, battleCardsForDisplay } from "@rangers-strike/engine";
import { type DragCardPayload, type DropTarget } from "@/lib/dnd";
import { useDropTarget } from "@/lib/PointerDragContext";
import { CardImage } from "./CardImage";

type DropZoneProps = {
  zoneId: DropTarget;
  title: string;
  /** プレイシート準拠の英字サブタイトル（例: Battle Area）。 */
  subtitle?: string;
  /** バンド背景のウォーターマーク文字。 */
  watermark?: string;
  count?: number;
  accepts?: boolean;
  highlighted?: boolean;
  inactive?: boolean;
  emptyLabel?: string;
  className?: string;
  onDrop?: (payload: DragCardPayload) => void;
  children: ReactNode;
  cardsRef?: React.RefObject<HTMLDivElement | null>;
  scrollX?: boolean;
  scrollY?: boolean;
};

export function DropZone({
  zoneId,
  title,
  subtitle,
  watermark,
  count,
  accepts,
  highlighted,
  inactive,
  emptyLabel = "—",
  className,
  onDrop,
  children,
  cardsRef,
  scrollX,
  scrollY,
}: DropZoneProps) {
  const zoneRef = useRef<HTMLElement>(null);

  useDropTarget(zoneRef, {
    accepts: () => !!(accepts && onDrop),
    drop: (payload) => onDrop?.(payload),
  });

  return (
    <section
      ref={zoneRef}
      className={[
        "zone",
        "drop-zone",
        className ?? "",
        inactive ? "drop-zone--inactive" : "",
        accepts ? "drop-zone--accepts" : "",
        highlighted ? "drop-zone--highlight" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      data-zone={zoneId}
    >
      {watermark && (
        <span className="zone__watermark" aria-hidden>
          {watermark}
        </span>
      )}
      <header className="zone__title">
        {title}
        {count !== undefined && <span className="zone__count">{count}</span>}
      </header>
      {subtitle && (
        <span className="zone__subtitle" aria-hidden>
          {subtitle}
        </span>
      )}
      <div
        className={[
          "zone__cards",
          scrollX ? "zone__cards--scroll-x" : "",
          scrollY ? "zone__cards--scroll-y" : "",
        ]
          .filter(Boolean)
          .join(" ")}
        ref={cardsRef}
      >
        {children}
        {count === 0 && emptyLabel && (
          <span className="zone__empty">{emptyLabel}</span>
        )}
      </div>
    </section>
  );
}

type ZoneCardsProps = {
  title: string;
  subtitle?: string;
  watermark?: string;
  zoneId: DropTarget;
  cards: CardInstance[];
  /** ライド重ね表示用のゾーン全カード（表示リストと別の場合）。 */
  zoneCards?: CardInstance[];
  definitions: Record<string, CardDefinition>;
  playerId: PlayerId;
  fromZone: DragCardPayload["fromZone"];
  accepts?: boolean;
  highlighted?: boolean;
  inactive?: boolean;
  onDrop?: (payload: DragCardPayload) => void;
  onPreview?: (card: CardDefinition) => void;
  draggable?: boolean;
  getDraggable?: (card: CardInstance, definition?: CardDefinition) => boolean;
  getDisabled?: (card: CardInstance, definition?: CardDefinition) => boolean;
  onCardDragStart?: (payload: DragCardPayload) => void;
  onCardDragEnd?: () => void;
  selectedId?: string | null;
  selectedIds?: Set<string>;
  selectableIds?: Set<string>;
  strikeableIds?: Set<string>;
  interceptableIds?: Set<string>;
  counterIds?: Set<string>;
  substituteIds?: Set<string>;
  onSelectTarget?: (instanceId: string) => void;
  onInterceptSelect?: (instanceId: string) => void;
  onCounterSelect?: (instanceId: string) => void;
  onSubstituteSelect?: (instanceId: string) => void;
  onCardClick?: (card: CardInstance) => void;
  onCardDrop?: (targetInstanceId: string, payload: DragCardPayload) => void;
  emptyLabel?: string;
  className?: string;
  imageOnly?: boolean;
  getCommandHeld?: (card: CardInstance) => boolean | undefined;
  cardsScrollX?: boolean;
  cardsScrollY?: boolean;
};

function CardDropWrap({
  instanceId,
  onCardDrop,
  className,
  onClick,
  children,
}: {
  instanceId: string;
  onCardDrop?: (targetInstanceId: string, payload: DragCardPayload) => void;
  className: string;
  onClick?: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useDropTarget(ref, {
    accepts: () => !!onCardDrop,
    drop: (payload) => onCardDrop?.(instanceId, payload),
  });

  return (
    <div ref={ref} className={className} onClick={onClick}>
      {children}
    </div>
  );
}

function ZoneCards({
  title,
  subtitle,
  watermark,
  zoneId,
  cards,
  zoneCards,
  definitions,
  playerId,
  fromZone,
  accepts,
  highlighted,
  inactive,
  onDrop,
  onPreview,
  draggable,
  getDraggable,
  getDisabled,
  onCardDragStart,
  onCardDragEnd,
  selectedId,
  selectedIds,
  selectableIds,
  strikeableIds,
  interceptableIds,
  counterIds,
  substituteIds,
  onSelectTarget,
  onInterceptSelect,
  onCounterSelect,
  onSubstituteSelect,
  onCardClick,
  onCardDrop,
  emptyLabel,
  className,
  imageOnly,
  getCommandHeld,
  cardsScrollX,
  cardsScrollY,
}: ZoneCardsProps) {
  const cardsRef = useRef<HTMLDivElement>(null);
  const selectableKey = selectableIds ? [...selectableIds].sort().join(",") : "";
  const mountLookup = zoneCards ?? cards;

  useEffect(() => {
    if (!selectableKey || !cardsRef.current) return;
    const target = cardsRef.current.querySelector<HTMLElement>(".card-wrap--target");
    target?.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
  }, [selectableKey]);

  return (
    <DropZone
      zoneId={zoneId}
      title={title}
      subtitle={subtitle}
      watermark={watermark}
      count={cards.length}
      accepts={accepts}
      highlighted={highlighted}
      inactive={inactive}
      onDrop={onDrop}
      emptyLabel={emptyLabel}
      className={className}
      cardsRef={cardsRef}
      scrollX={cardsScrollX}
      scrollY={cardsScrollY}
    >
      {cards.map((card) => {
        const definition = definitions[card.cardId];
        // 「ビークルとして扱う」が無効の間は、ライド中ではなく重ねられているカード（エンジンの rules/pausedRide.ts）。並べ方は同じ。
        const mountId = card.mountedOnInstanceId ?? card.ridePausedOnInstanceId;
        const mountCard = mountId
          ? mountLookup.find((c) => c.instanceId === mountId)
          : undefined;
        const mountDefinition = mountCard
          ? definitions[mountCard.cardId]
          : undefined;
        const isSelectable = selectableIds?.has(card.instanceId);
        const isSelected =
          selectedIds?.has(card.instanceId) || card.instanceId === selectedId;
        const cardDraggable =
          getDraggable?.(card, definition) ?? draggable ?? false;
        const cardDisabled = getDisabled?.(card, definition) ?? false;
        const canPreview =
          !!onPreview &&
          !!definition &&
          !(fromZone === "power" && card.faceDown);
        const preview = canPreview ? () => onPreview!(definition) : undefined;
        const isSpecialSelect =
          substituteIds?.has(card.instanceId) ||
          interceptableIds?.has(card.instanceId) ||
          counterIds?.has(card.instanceId);
        const select = isSpecialSelect
          ? undefined
          : isSelectable && onSelectTarget
            ? () => onSelectTarget(card.instanceId)
            : onCardClick
              ? () => onCardClick(card)
              : undefined;

        return (
        <CardDropWrap
          key={card.instanceId}
          instanceId={card.instanceId}
          onCardDrop={onCardDrop}
          className={[
            "card-wrap",
            isSelectable && !isSelected ? "card-wrap--target" : "",
            interceptableIds?.has(card.instanceId) ? "card-wrap--target" : "",
            counterIds?.has(card.instanceId) ? "card-wrap--target" : "",
            substituteIds?.has(card.instanceId) ? "card-wrap--target" : "",
            strikeableIds?.has(card.instanceId) ? "card-wrap--strikeable" : "",
            isSelected ? "card-wrap--selected" : "",
          ]
            .filter(Boolean)
            .join(" ")}
          onClick={() => {
            if (substituteIds?.has(card.instanceId) && onSubstituteSelect) {
              onSubstituteSelect(card.instanceId);
              return;
            }
            if (interceptableIds?.has(card.instanceId) && onInterceptSelect) {
              onInterceptSelect(card.instanceId);
              return;
            }
            if (counterIds?.has(card.instanceId) && onCounterSelect) {
              onCounterSelect(card.instanceId);
              return;
            }
            if (selectableIds?.has(card.instanceId) && onSelectTarget) {
              onSelectTarget(card.instanceId);
            }
          }}
        >
          <div
            className={[
              mountCard ? "card-stack card-stack--riding" : "",
            ]
              .filter(Boolean)
              .join(" ")}
          >
            {mountCard && mountDefinition && (
              <div className="card-stack__mount" aria-hidden>
                <CardImage
                  card={mountDefinition}
                  instanceId={mountCard.instanceId}
                  fromZone={fromZone}
                  playerId={playerId}
                  small
                  hideMeta={imageOnly}
                />
              </div>
            )}
            <CardImage
              card={definition}
              instanceId={card.instanceId}
              fromZone={fromZone}
              playerId={playerId}
              small
              draggable={cardDraggable}
              disabled={cardDisabled}
              onDragStartExtra={
                onCardDragStart && cardDraggable
                  ? () =>
                      onCardDragStart({
                        instanceId: card.instanceId,
                        cardId: card.cardId,
                        fromZone,
                        playerId,
                      })
                  : undefined
              }
              onDragEnd={onCardDragEnd}
              selected={isSelected}
              onPreview={preview}
              onSelect={select}
              commandHeld={getCommandHeld?.(card)}
              hideMeta={imageOnly}
              faceDown={fromZone === "power" ? card.faceDown : undefined}
            />
          </div>
        </CardDropWrap>
        );
      })}
    </DropZone>
  );
}

export type PlayerBoardProps = {
  label: string;
  playerId: PlayerId;
  player: import("@rangers-strike/engine").PlayerState;
  definitions: Record<string, CardDefinition>;
  isOpponent?: boolean;
  isActive?: boolean;
  isHuman?: boolean;
  isHumanTurn?: boolean;
  phase?: import("@rangers-strike/engine").Phase;
  onPreview?: (card: CardDefinition) => void;
  onZoneDrop?: (target: DropTarget, payload: DragCardPayload) => void;
  onBattleCardDrop?: (defenderId: string, payload: DragCardPayload) => void;
  onRushCardDrop?: (vehicleInstanceId: string, payload: DragCardPayload) => void;
  pendingOperationTargets?: Set<string>;
  onOperationTarget?: (instanceId: string) => void;
  pendingZordTargets?: Set<string>;
  onZordMaterial?: (instanceId: string) => void;
  canAcceptStrike?: boolean;
  strikeHighlight?: boolean;
  onStrikeDrop?: (payload: DragCardPayload) => void;
  onBattleDragStart?: (payload: DragCardPayload) => void;
  onBattleDragEnd?: () => void;
  strikeableIds?: Set<string>;
  interceptableIds?: Set<string>;
  counterIds?: Set<string>;
  onInterceptSelect?: (instanceId: string) => void;
  onCounterSelect?: (instanceId: string) => void;
  substituteIds?: Set<string>;
  onSubstituteSelect?: (instanceId: string) => void;
  entryAttackerIds?: Set<string>;
  wingRushSelectableIds?: Set<string>;
  wingRushSelectedIds?: Set<string>;
  onWingRushSelect?: (instanceId: string) => void;
  wingAttackDragIds?: Set<string>;
  attackTargetIds?: Set<string>;
  onAttackTargetSelect?: (defenderInstanceId: string) => void;
  pendingEffectChoiceTargets?: Set<string>;
  onEffectChoiceSelect?: (instanceId: string) => void;
  pendingCommandPaymentTargets?: Set<string>;
  commandPaymentSelectedIds?: Set<string>;
  onCommandPaymentToggle?: (instanceId: string) => void;
  commandPaymentHighlightCommand?: boolean;
  commandPaymentHighlightRush?: boolean;
  commandPaymentHighlightBattle?: boolean;
  zordSetupHighlightRush?: boolean;
  zordSetupHighlightBattle?: boolean;
  effectChoiceHighlightCommand?: boolean;
  effectChoiceHighlightPower?: boolean;
  effectChoiceHighlightRush?: boolean;
  effectChoiceHighlightBattle?: boolean;
  onViewPile?: (pile: "deck" | "discard") => void;
  onOperationCardClick?: (card: CardInstance) => void;
  boardRef?: RefObject<HTMLDivElement | null>;
  /** 表示用の利用可能パワー（自軍パワーゾーン + 相手マルチコマンド加算）。 */
  availablePower?: number;
  /** タップ操作: 手札カードのアクションシートを開く。 */
  onHandCardTap?: (card: CardInstance) => void;
  /** タップ操作: 自軍バトルエリアカードのアクションシートを開く。 */
  onBattleCardTap?: (card: CardInstance) => void;
  /** タップ操作: 自軍ラッシュエリアカードのアクションシートを開く。 */
  onRushCardTap?: (card: CardInstance) => void;
  /** タップ操作: 自軍コマンド/パワーのカード（自己ラッシュ等）。 */
  onCommandCardTap?: (card: CardInstance) => void;
  onPowerCardTap?: (card: CardInstance) => void;
};

export function PlayerBoard({
  label,
  playerId,
  player,
  definitions,
  isOpponent,
  isActive,
  isHuman,
  isHumanTurn,
  phase,
  onPreview,
  onZoneDrop,
  onBattleCardDrop,
  onRushCardDrop,
  pendingOperationTargets,
  onOperationTarget,
  pendingZordTargets,
  onZordMaterial,
  canAcceptStrike,
  strikeHighlight,
  onStrikeDrop,
  onBattleDragStart,
  onBattleDragEnd,
  strikeableIds,
  interceptableIds,
  counterIds,
  onInterceptSelect,
  onCounterSelect,
  substituteIds,
  onSubstituteSelect,
  entryAttackerIds,
  wingRushSelectableIds,
  wingRushSelectedIds,
  onWingRushSelect,
  wingAttackDragIds,
  attackTargetIds,
  onAttackTargetSelect,
  pendingEffectChoiceTargets,
  onEffectChoiceSelect,
  pendingCommandPaymentTargets,
  commandPaymentSelectedIds,
  onCommandPaymentToggle,
  commandPaymentHighlightCommand,
  commandPaymentHighlightRush,
  commandPaymentHighlightBattle,
  zordSetupHighlightRush,
  zordSetupHighlightBattle,
  effectChoiceHighlightCommand,
  effectChoiceHighlightPower,
  effectChoiceHighlightRush,
  effectChoiceHighlightBattle,
  onViewPile,
  onOperationCardClick,
  boardRef,
  availablePower,
  onHandCardTap,
  onBattleCardTap,
  onRushCardTap,
  onCommandCardTap,
  onPowerCardTap,
}: PlayerBoardProps) {
  const interactive = isHuman && isHumanTurn;
  const [dragging, setDragging] = useState<DragCardPayload | null>(null);
  const strikeRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setDragging(null);
  }, [phase, interactive]);

  const draggingDefinition = dragging ? definitions[dragging.cardId] : undefined;
  const draggingOperation = draggingDefinition?.type === "operation";
  const draggingUnit = isRushable(draggingDefinition);

  const canDropPower =
    interactive && phase === "charge" && !!onZoneDrop && !player.hasChargedThisTurn;
  const canDropCommand =
    interactive &&
    phase === "charge" &&
    !!onZoneDrop &&
    player.command.length < COMMAND_ZONE_MAX &&
    !player.hasChargedThisTurn;
  const canDropOperation =
    interactive && !!onZoneDrop && phase === "rush";
  const canDropRush =
    interactive && phase === "rush" && !!onZoneDrop;
  const canDropBattle =
    interactive && phase === "battle" && !!onZoneDrop;

  const highlightPower =
    effectChoiceHighlightPower ||
    (canDropPower &&
      (!dragging || (dragging.fromZone === "hand" && phase === "charge")));
  const highlightCommand =
    commandPaymentHighlightCommand ||
    effectChoiceHighlightCommand ||
    (canDropCommand &&
      (!dragging || (dragging.fromZone === "hand" && phase === "charge")));
  const highlightOperation =
    canDropOperation && (!dragging || (draggingOperation && dragging.fromZone === "hand"));
  const highlightRush =
    commandPaymentHighlightRush ||
    zordSetupHighlightRush ||
    effectChoiceHighlightRush ||
    (canDropRush && (!dragging || (draggingUnit && dragging.fromZone === "hand")));
  const highlightBattle =
    commandPaymentHighlightBattle ||
    zordSetupHighlightBattle ||
    effectChoiceHighlightBattle ||
    (canDropBattle && (!dragging || dragging.fromZone === "rush"));

  const operationZoneInactive = isHuman && phase !== "rush";

  const canDragFromHand = (card: CardInstance, definition?: CardDefinition): boolean => {
    if (!interactive || !definition) return false;
    if (phase === "charge") {
      return !player.hasChargedThisTurn;
    }
    if (phase === "rush") {
      return definition.type === "operation" || isRushable(definition);
    }
    return false;
  };

  const isHandCardDisabled = (definition?: CardDefinition): boolean => {
    if (!interactive || !definition) return false;
    if (phase === "charge") {
      return player.hasChargedThisTurn ?? false;
    }
    if (phase === "rush") {
      return definition.type !== "operation" && !isRushable(definition);
    }
    return true;
  };

  const selectableIds = (() => {
    const ids = new Set<string>();
    pendingOperationTargets?.forEach((id) => ids.add(id));
    pendingZordTargets?.forEach((id) => ids.add(id));
    pendingEffectChoiceTargets?.forEach((id) => ids.add(id));
    pendingCommandPaymentTargets?.forEach((id) => ids.add(id));
    attackTargetIds?.forEach((id) => ids.add(id));
    return ids.size > 0 ? ids : undefined;
  })();

  const handleSelectTarget = (instanceId: string) => {
    if (wingRushSelectableIds?.has(instanceId)) {
      onWingRushSelect?.(instanceId);
      return;
    }
    if (attackTargetIds?.has(instanceId)) {
      onAttackTargetSelect?.(instanceId);
      return;
    }
    if (pendingCommandPaymentTargets?.has(instanceId)) {
      onCommandPaymentToggle?.(instanceId);
      return;
    }
    if (pendingEffectChoiceTargets?.has(instanceId)) {
      onEffectChoiceSelect?.(instanceId);
      return;
    }
    if (pendingZordTargets?.has(instanceId)) {
      onZordMaterial?.(instanceId);
      return;
    }
    if (pendingOperationTargets?.has(instanceId)) {
      onOperationTarget?.(instanceId);
    }
  };

  const powerZone = (
    <ZoneCards
      title={availablePower !== undefined ? `パワー ${availablePower}` : "パワーゾーン"}
      subtitle="POWER ZONE"
      zoneId="power"
      className="playsheet__power"
      cardsScrollY
      imageOnly
      cards={player.power}
      definitions={definitions}
      playerId={playerId}
      fromZone="power"
      accepts={canDropPower}
      highlighted={highlightPower}
      onDrop={(payload) => onZoneDrop?.("power", payload)}
      onPreview={onPreview}
      selectableIds={selectableIds}
      onSelectTarget={handleSelectTarget}
      onCardClick={interactive ? onPowerCardTap : undefined}
      emptyLabel="—"
    />
  );

  const battleZone = (
    <ZoneCards
      title="バトルエリア"
      subtitle="Battle Area"
      watermark="BA"
      zoneId="battle"
      className="playsheet__battle"
      cardsScrollX
      imageOnly
      cards={battleCardsForDisplay(player.battle)}
      zoneCards={player.battle}
      definitions={definitions}
      playerId={playerId}
      fromZone="battle"
      accepts={canDropBattle && !isOpponent}
      highlighted={highlightBattle && !isOpponent}
      onDrop={(payload) => onZoneDrop?.("battle", payload)}
      onPreview={onPreview}
      selectableIds={selectableIds}
      substituteIds={substituteIds}
      strikeableIds={!isOpponent ? strikeableIds : undefined}
      onSelectTarget={handleSelectTarget}
      onSubstituteSelect={onSubstituteSelect}
      onCardClick={!isOpponent && interactive ? onBattleCardTap : undefined}
      getCommandHeld={(card) => card.commandHeld || card.registerHeld}
      getDraggable={(card) =>
        !!(
          interactive &&
          phase === "battle" &&
          !isOpponent &&
          (!entryAttackerIds || entryAttackerIds.has(card.instanceId))
        )
      }
      onCardDragStart={
        !isOpponent && onBattleDragStart
          ? (payload) => onBattleDragStart(payload)
          : undefined
      }
      onCardDragEnd={!isOpponent ? onBattleDragEnd : undefined}
      onCardDrop={isOpponent && interactive ? onBattleCardDrop : undefined}
      emptyLabel="—"
    />
  );

  const rushSelectableIds = (() => {
    if (!wingRushSelectableIds?.size) return selectableIds;
    const ids = new Set(selectableIds ?? []);
    wingRushSelectableIds.forEach((id) => ids.add(id));
    return ids;
  })();

  const rushSelectedIds = (() => {
    const ids = new Set<string>();
    commandPaymentSelectedIds?.forEach((id) => ids.add(id));
    wingRushSelectedIds?.forEach((id) => ids.add(id));
    return ids.size > 0 ? ids : undefined;
  })();

  const rushZone = (
    <ZoneCards
      title="ラッシュエリア"
      subtitle="Rush Area"
      watermark="RA"
      zoneId="rush"
      className="playsheet__rush"
      cardsScrollX
      imageOnly
      cards={rushCardsForDisplay(player.rush)}
      zoneCards={player.rush}
      definitions={definitions}
      playerId={playerId}
      fromZone="rush"
      accepts={canDropRush}
      highlighted={highlightRush}
      onDrop={(payload) => onZoneDrop?.("rush", payload)}
      onPreview={onPreview}
      selectableIds={rushSelectableIds}
      selectedIds={rushSelectedIds}
      substituteIds={substituteIds}
      interceptableIds={isHuman ? interceptableIds : undefined}
      onSelectTarget={handleSelectTarget}
      onInterceptSelect={onInterceptSelect}
      onSubstituteSelect={onSubstituteSelect}
      onCardClick={!isOpponent && interactive ? onRushCardTap : undefined}
      getCommandHeld={(card) => card.commandHeld || card.registerHeld}
      getDraggable={(card) =>
        !!(
          interactive &&
          phase === "battle" &&
          (wingAttackDragIds?.has(card.instanceId) || !card.commandHeld)
        )
      }
      onCardDrop={
        !isOpponent && interactive && phase === "battle" ? onRushCardDrop : undefined
      }
      emptyLabel="—"
    />
  );

  const commandZone = (
    <ZoneCards
      title={`コマンドゾーン ${player.command.length}/${COMMAND_ZONE_MAX}`}
      subtitle="Command Zone"
      watermark="CZ"
      zoneId="command"
      className="playsheet__command"
      cardsScrollX
      imageOnly
      cards={player.command}
      definitions={definitions}
      playerId={playerId}
      fromZone="command"
      accepts={canDropCommand}
      highlighted={highlightCommand}
      onDrop={(payload) => onZoneDrop?.("command", payload)}
      onPreview={onPreview}
      selectableIds={selectableIds}
      selectedIds={commandPaymentSelectedIds}
      onSelectTarget={handleSelectTarget}
      onCardClick={interactive ? onCommandCardTap : undefined}
      getCommandHeld={(card) => card.commandHeld || card.registerHeld}
      emptyLabel="—"
    />
  );

  const piles = (
    <div className="playsheet__piles">
      <button
        type="button"
        className="pile pile--deck pile--clickable"
        onClick={() => onViewPile?.("deck")}
        disabled={!onViewPile || player.deck.length === 0}
      >
        <span className="pile__stack" aria-hidden />
        <span className="pile__label">山札</span>
        <span className="pile__count">{player.deck.length}</span>
      </button>
      <button
        type="button"
        className="pile pile--discard pile--clickable"
        onClick={() => onViewPile?.("discard")}
        disabled={!onViewPile || player.discard.length === 0}
      >
        <span className="pile__stack pile__stack--discard" aria-hidden />
        <span className="pile__label">捨札</span>
        <span className="pile__count">{player.discard.length}</span>
      </button>
    </div>
  );

  const operationZone = (
    <ZoneCards
      title="常駐置き場"
      zoneId="operation"
      className="playsheet__operation"
      imageOnly
      cards={player.operation}
      definitions={definitions}
      playerId={playerId}
      fromZone="operation"
      accepts={canDropOperation}
      highlighted={highlightOperation}
      inactive={operationZoneInactive}
      onDrop={(payload) => onZoneDrop?.("operation", payload)}
      onPreview={onPreview}
      onCardClick={
        interactive && (phase === "rush" || phase === "battle")
          ? onOperationCardClick
          : undefined
      }
      emptyLabel={phase === "rush" ? "使用可" : "—"}
    />
  );

  const sideColumn = (
    <div className="playsheet__side">
      {isOpponent ? (
        <>
          {operationZone}
          {piles}
        </>
      ) : (
        <>
          {piles}
          {operationZone}
        </>
      )}
    </div>
  );

  const mainZones = isOpponent ? (
    <>
      {commandZone}
      {rushZone}
      {battleZone}
    </>
  ) : (
    <>
      {battleZone}
      {rushZone}
      {commandZone}
    </>
  );

  useDropTarget(strikeRef, {
    accepts: () => !!(isOpponent && canAcceptStrike && onStrikeDrop),
    drop: (payload) => onStrikeDrop?.(payload),
  });

  return (
    <div
      ref={boardRef}
      className={`board ${isOpponent ? "board--opponent" : "board--self"} ${isActive ? "board--active" : ""}`}
    >
      <div
        ref={strikeRef}
        className={[
          "board__header",
          isOpponent && canAcceptStrike ? "board__header--strike-target" : "",
          isOpponent && strikeHighlight ? "board__header--strike-highlight" : "",
        ]
          .filter(Boolean)
          .join(" ")}
      >
        <h2>{label}</h2>
        <div className="board__header-meta">
          {isOpponent ? (
            <span className="board__hand-count" aria-label={`手札 ${player.hand.length}枚`}>
              手札 <span className="board__hand-count-value">{player.hand.length}</span>
            </span>
          ) : null}
          <div className="damage">
            {Array.from({ length: 7 }).map((_, index) => (
              <span
                key={index}
                className={`damage__pip ${index < player.damage ? "damage__pip--filled" : ""}`}
              />
            ))}
            <span className="damage__label">{player.damage}/7</span>
          </div>
        </div>
      </div>

      <div className={`playsheet ${isOpponent ? "playsheet--opponent" : "playsheet--self"}`}>
        <div className="playsheet__main">{mainZones}</div>
        {sideColumn}
        {powerZone}
      </div>

      {isHuman && (
        <>
          <ZoneCards
            title="手札"
            zoneId="power"
            className="playsheet__hand"
            cardsScrollX
            imageOnly
            cards={player.hand}
            definitions={definitions}
            playerId={playerId}
            fromZone="hand"
            onPreview={onPreview}
            getDraggable={canDragFromHand}
            getDisabled={(_, definition) => isHandCardDisabled(definition)}
            onCardDragStart={setDragging}
            onCardDragEnd={() => setDragging(null)}
            selectableIds={selectableIds}
            counterIds={counterIds}
            onSelectTarget={handleSelectTarget}
            onCounterSelect={onCounterSelect}
            onCardClick={interactive ? onHandCardTap : undefined}
            emptyLabel="なし"
          />
          {(pendingOperationTargets?.size ||
            pendingZordTargets?.size ||
            substituteIds?.size ||
            pendingEffectChoiceTargets?.size ||
            pendingCommandPaymentTargets?.size ||
            wingRushSelectableIds?.size ||
            attackTargetIds?.size) ? (
            <p className="target-hint">
              {pendingCommandPaymentTargets?.size
                ? "ホールドするコマンドをタップ · 長押しで詳細"
                : substituteIds?.size
                ? "身代わりにするユニットをタップ"
                : wingRushSelectableIds?.size
                  ? "ウイングするユニットをタップ · 長押しで詳細"
                : attackTargetIds?.size
                  ? "アタック対象をタップ"
                  : pendingZordTargets?.size
                  ? "追加条件の素材をタップ"
                  : pendingEffectChoiceTargets?.size
                  ? "効果の対象をタップ"
                  : "対象カードをタップしてオペレーションを完了"}
            </p>
          ) : null}
        </>
      )}
    </div>
  );
}
