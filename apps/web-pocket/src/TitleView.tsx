// Title screen: pick both decks and the CPU level, start a match or open the
// deck builder. Built from flex layout and focusable views: the framework's
// desktop pointer gives hover (focus) and click (onPress) to every button.
import { createSignal, For, Index, Show } from "solid-js";
import { Text, View } from "@pocketjs/framework/solid/components";
import { fitLine, RANDOM_CUSTOM_DECK, RANDOM_DECK_LABELS, RANDOM_RECIPE_DECK, RANDOM_STARTER_DECK, START_STEP_LABELS, startOrder, titleFit, type AppController, type FirstPlayerSetting, type ScreenView, type Settings } from "@rangers-strike/client-core";
import { engine } from "./engine";
import type { Lobby } from "./lobby";
import { OnlineView } from "./OnlineView";
import { DeckListStep, PickerWindow, pickerListW, pickerPanelW } from "./DeckPicker";

type DeckKind = "starter" | "custom";
/** Where みんなのデッキからランダム draws from: neither the starters nor only the player's own decks. */
const recipeNote = (count: number | null) => `ブログや大会、ほかの人のデッキ${count === null ? "" : ` ${count}種`}`;
/** The picker's first step; みんなのデッキからランダム (CPU only) is chosen there, without a list. */
type FirstStep = DeckKind | "random";

/** CPU戦の先攻・後攻（設定に保存。初期値はランダム）。 */
const FIRST_PLAYER_CHOICES: [FirstPlayerSetting, string][] = [
  ["human", "自分が先攻"],
  ["cpu", "CPUが先攻"],
  ["random", "ランダム"],
];

type Props = {
  controller: AppController;
  /** Read to re-render when the controller changed. */
  view: () => ScreenView;
  refresh: () => void;
  width: number;
  height: number;
  /** Opens the automatic-move settings (SettingsPanel). */
  openSettings: () => void;
  /** 対人戦のロビー（部屋を作る・参加する）。 */
  lobby: Lobby;
};

function SelectButton(props: { label: string; value: string; width: number; onPress: () => void }) {
  return (
    <View class="flex-col gap-1">
      <Text class="text-xs text-slate-400">{props.label}</Text>
      <View
        focusable
        onPress={props.onPress}
        class="flex-row items-center justify-between px-[14] h-[44] rounded-[10] bg-[#0b1220] border border-[#334155] focus:bg-[#13203a] focus:border-sky-400"
        style={{ width: props.width }}
      >
        <Text class="text-sm text-white">{props.value}</Text>
        <Text class="text-xs text-slate-400">▼</Text>
      </View>
    </View>
  );
}

/** One line on the automatic-move settings for the title screen. */
function assistSummary(s: Readonly<Settings>): string {
  if (!(s.autoAssist ?? true)) return "自動進行 OFF";
  if (!(s.autoStart ?? true)) return "自動進行 ON / スタートフェイズは手動";
  return `自動進行 ON / スタート: ${startOrder(s.startOrder).map((step) => START_STEP_LABELS[step]).join("→")}`;
}

export function TitleView(props: Props) {
  const c = props.controller;
  const [picking, setPicking] = createSignal<"humanDeck" | "cpuDeck" | null>(null);
  /** The picker's first step chooses スターター or 自作デッキ; the list of that kind follows. */
  const [kind, setKind] = createSignal<DeckKind | null>(null);
  const settings = () => (props.view(), c.matchSettings);
  const choices = () => (props.view(), c.deckChoices());
  const nameOf = (id: string) => RANDOM_DECK_LABELS[id] ?? choices().find((d) => d.id === id)?.name ?? id;
  const ofKind = (k: DeckKind) => choices().filter((d) => d.custom === (k === "custom"));
  const listed = () => (kind() ? ofKind(kind()!) : []);
  /** The rows of the open list: for the CPU, ランダム from that list comes first. */
  const listRows = (k: DeckKind) => [
    ...(picking() === "cpuDeck" && c.canDrawDecks ? [{ id: k === "custom" ? RANDOM_CUSTOM_DECK : RANDOM_STARTER_DECK, name: k === "custom" ? "ランダム（自作デッキから）" : "ランダム（スターターから）" }] : []),
    ...listed().map((d) => ({ id: d.id, name: d.custom ? d.name.replace(/^自作: /, "") : d.name })),
  ];
  /** The kind of the deck now chosen for the open picker (marks its button). */
  const currentKind = (): FirstStep | null => {
    const which = picking();
    if (which === "cpuDeck") {
      const id = settings().cpuDeck;
      if (id === RANDOM_RECIPE_DECK) return "random";
      if (id === RANDOM_STARTER_DECK) return "starter";
      if (id === RANDOM_CUSTOM_DECK) return "custom";
    }
    const deck = which ? choices().find((d) => d.id === settings()[which]) : undefined;
    return deck ? (deck.custom ? "custom" : "starter") : null;
  };
  /** The first step's rows: [kind, label, count]. */
  const firstSteps = (): [FirstStep, string, string][] => {
    const recipes = (props.view(), c.recipeCount);
    return [
      ...(picking() === "cpuDeck" && c.canDrawDecks ? ([["random", RANDOM_DECK_LABELS[RANDOM_RECIPE_DECK], recipeNote(recipes)]] as [FirstStep, string, string][]) : []),
      ["starter", "スターター", `${ofKind("starter").length}種`],
      ["custom", "自作デッキ", ofKind("custom").length ? `${ofKind("custom").length}件` : "まだありません"],
    ];
  };
  const notice = () => (props.view(), c.notice);
  // On a low screen the heading, then 最近の対戦, give way to the settings and the three buttons (client-core titleFit).
  const fit = () => (props.view(), titleFit(props.height, c.matchRecords().length, !!c.notice));
  const records = () => (props.view(), c.matchRecords().slice(0, fit().records));
  // Fixed widths for a desktop window, narrowed to fit a phone held upright.
  const panelW = () => pickerPanelW(props.width);
  const pickerW = () => pickerListW(props.width);

  const openPicker = (which: "humanDeck" | "cpuDeck") => {
    setKind(null);
    setPicking(which);
    // The count on the ランダム button, and the decks themselves, before they are needed.
    if (which === "cpuDeck") c.prefetchRecipes();
  };
  const openKind = (k: FirstStep) => (k === "random" ? pick({ id: RANDOM_RECIPE_DECK }) : setKind(k));
  const pick = (deck: { id: string }) => {
    const which = picking();
    if (which) c.updateSettings({ [which]: deck.id });
    setPicking(null);
    props.refresh();
  };

  return (
    <View
      class={
        fit().compact
          ? "w-full h-full flex-col items-center justify-center gap-2 bg-gradient-to-b from-[#0f1b33] to-[#04070d]"
          : "w-full h-full flex-col items-center justify-center gap-4 bg-gradient-to-b from-[#0f1b33] to-[#04070d]"
      }
    >
      <Show when={fit().heading}>
        <Text class="text-xl text-sky-300 font-bold">レンジャーズストライク</Text>
      </Show>
      <Show when={fit().subtitle}>
        <Text class="text-sm text-slate-400">{`全カード（${engine.deckApi.cards.length}枚）— CPU対戦（Lv1〜7）・対人戦`}</Text>
      </Show>

      <View
        class={
          fit().compact
            ? "flex-col gap-3 p-[20] rounded-[16] bg-[#111a2e] border border-[#25324d] shadow-lg"
            : "flex-col gap-4 p-[20] rounded-[16] bg-[#111a2e] border border-[#25324d] shadow-lg"
        }
        style={{ width: panelW() }}
      >
        <Text class="text-xs text-slate-400 font-bold">対戦設定</Text>
        <SelectButton label="あなたのデッキ" width={panelW() - 40} value={nameOf(settings().humanDeck)} onPress={() => openPicker("humanDeck")} />
        <SelectButton label="CPUのデッキ" width={panelW() - 40} value={nameOf(settings().cpuDeck)} onPress={() => openPicker("cpuDeck")} />
        <View class="flex-col gap-1">
          <Text class="text-xs text-slate-400">CPUレベル</Text>
          <View class="flex-row gap-2">
            <Index each={[1, 2, 3, 4, 5, 6, 7]}>
              {(level) => (
                <View
                  focusable
                  onPress={() => {
                    c.updateSettings({ cpuLevel: level() });
                    props.refresh();
                  }}
                  class={
                    settings().cpuLevel === level()
                      ? "flex-row items-center justify-center h-[40] rounded-[10] bg-gradient-to-b from-sky-500 to-blue-700 border border-sky-300"
                      : "flex-row items-center justify-center h-[40] rounded-[10] bg-[#0b1220] border border-[#334155] focus:bg-[#13203a] focus:border-sky-400"
                  }
                  style={{ width: Math.floor((panelW() - 40 - 6 * 8) / 7) }}
                >
                  <Text class={settings().cpuLevel === level() ? "text-sm text-white font-bold" : "text-sm text-slate-300"}>{`Lv${level()}`}</Text>
                </View>
              )}
            </Index>
          </View>
        </View>
        <View class="flex-col gap-1">
          <Text class="text-xs text-slate-400">先攻・後攻</Text>
          <View class="flex-row gap-2">
            <Index each={FIRST_PLAYER_CHOICES}>
              {(choice) => (
                <View
                  focusable
                  onPress={() => {
                    c.updateSettings({ firstPlayer: choice()[0] });
                    props.refresh();
                  }}
                  class={
                    (settings().firstPlayer ?? "random") === choice()[0]
                      ? "flex-row items-center justify-center h-[40] rounded-[10] bg-gradient-to-b from-sky-500 to-blue-700 border border-sky-300"
                      : "flex-row items-center justify-center h-[40] rounded-[10] bg-[#0b1220] border border-[#334155] focus:bg-[#13203a] focus:border-sky-400"
                  }
                  style={{ width: Math.floor((panelW() - 40 - 2 * 8) / 3) }}
                >
                  <Text class={(settings().firstPlayer ?? "random") === choice()[0] ? "text-sm text-white font-bold" : "text-sm text-slate-300"}>{choice()[1]}</Text>
                </View>
              )}
            </Index>
          </View>
        </View>
        <View
          focusable
          onPress={props.openSettings}
          class="flex-row items-center justify-between px-[14] h-[48] rounded-[10] bg-[#0b1220] border border-[#334155] focus:bg-[#13203a] focus:border-sky-400"
          style={{ width: panelW() - 40 }}
        >
          <View class="flex-col">
            <Text class="text-sm text-white">自動進行の設定</Text>
            <Text class="text-xs text-slate-400">{fitLine(assistSummary(settings()), { fontPx: 12, maxWidthPx: panelW() - 40 - 28 - 24 })}</Text>
          </View>
          <Text class="text-xs text-slate-400">▶</Text>
        </View>
      </View>

      <View class={fit().compact ? "flex-col gap-2 items-center" : "flex-col gap-3 items-center"} style={{ width: panelW() }}>
        <View
          focusable
          onPress={() => {
            c.startMatch();
            props.refresh();
          }}
          class="flex-row items-center justify-center h-[52] rounded-[26] bg-gradient-to-b from-sky-400 to-blue-700 border-[2] border-sky-300 shadow-lg focus:border-white"
          style={{ width: panelW() }}
        >
          <Text class="text-base text-white font-bold">ゲーム開始</Text>
        </View>
        <View
          focusable
          onPress={() => {
            c.openDeckBuilder();
            props.refresh();
          }}
          class="flex-row items-center justify-center h-[44] rounded-[22] bg-[#1e293b] border border-[#334155] focus:bg-[#2b3a55] focus:border-sky-400"
          style={{ width: panelW() }}
        >
          <Text class="text-sm text-slate-100">デッキを作る</Text>
        </View>
        <View
          focusable
          onPress={() => props.lobby.open()}
          class="flex-row items-center justify-center h-[44] rounded-[22] bg-[#1e293b] border border-[#334155] focus:bg-[#2b3a55] focus:border-sky-400"
          style={{ width: panelW() }}
        >
          <Text class="text-sm text-slate-100">対人戦（オンライン）</Text>
        </View>
        <Show when={notice()}>
          <Text class="text-sm text-amber-300">{notice()}</Text>
        </Show>
      </View>

      <Show when={records().length > 0}>
        <View class="flex-col gap-1 items-center" style={{ width: panelW() }}>
          <Text class="text-xs text-slate-500 font-bold">最近の対戦</Text>
          <For each={records()}>
            {(r) => (
              <Text class="text-xs text-slate-400">
                {/* Long deck names are cut, never the turn count at the end. */}
                {`${fitLine(`${r.winner === "player1" ? "勝ち" : r.winner ? "負け" : "-"}  ${c.recordDeckNames(r).human} vs ${c.recordDeckNames(r).cpu}`, { fontPx: 12, maxWidthPx: panelW() - 80 })}  ${r.turns}ターン`}
              </Text>
            )}
          </For>
        </View>
      </Show>

      <Show when={props.lobby.state().kind !== "closed"}>
        <OnlineView
          lobby={props.lobby}
          deckName={nameOf(settings().humanDeck)}
          width={props.width}
          height={props.height}
          pickDeck={() => openPicker("humanDeck")}
          createDeck={() => c.onlineDeck()}
        />
      </Show>

      {/* deck picker: スターター or 自作デッキ first, then that list (DeckPicker, shared with the deck builder) */}
      <Show when={picking()}>
        <PickerWindow
          title={picking() === "humanDeck" ? "あなたのデッキを選ぶ" : "CPUのデッキを選ぶ"}
          width={kind() ? pickerW() : panelW()}
          screenW={props.width}
          screenH={props.height}
          onClose={() => setPicking(null)}
        >
          <Show
            when={kind()}
            keyed
            fallback={
              <View class="flex-col gap-3">
                <Text class="text-xs text-slate-400">{`今のデッキ: ${fitLine(picking() ? nameOf(settings()[picking()!]) : "", { fontPx: 12, maxWidthPx: panelW() - 40 - 72 })}`}</Text>
                <For each={firstSteps()}>
                  {([k, label, count]) => {
                    const empty = () => k === "custom" && ofKind("custom").length === 0;
                    const current = () => currentKind() === k;
                    return (
                      <View
                        focusable={!empty()}
                        onPress={() => !empty() && openKind(k)}
                        class={
                          empty()
                            ? "flex-row items-center justify-between px-[16] h-[56] rounded-[12] bg-[#0b1220] border border-[#1e293b]"
                            : current()
                              ? "flex-row items-center justify-between px-[16] h-[56] rounded-[12] bg-gradient-to-r from-sky-600 to-blue-700 border border-sky-300 focus:border-white"
                              : "flex-row items-center justify-between px-[16] h-[56] rounded-[12] bg-[#0b1220] border border-[#334155] focus:bg-[#13203a] focus:border-sky-400"
                        }
                        style={{ width: panelW() - 40 }}
                      >
                        <View class="flex-row items-center gap-2">
                          <Show when={k === "custom"}>
                            <View class="flex-row items-center px-[6] h-[20] rounded-[4] bg-amber-500">
                              <Text class="text-xs text-slate-950 font-bold">自作</Text>
                            </View>
                          </Show>
                          <View class="flex-col">
                            <Text class={empty() ? "text-base text-slate-500" : "text-base text-white font-bold"}>{label}</Text>
                            <Show when={k === "random"}>
                              <Text class={current() ? "text-xs text-sky-100" : "text-xs text-slate-400"}>{fitLine(count, { fontPx: 12, maxWidthPx: panelW() - 40 - 32 })}</Text>
                            </Show>
                          </View>
                        </View>
                        <Show when={k !== "random"}>
                          <Text class={empty() ? "text-sm text-slate-500" : current() ? "text-sm text-sky-100" : "text-sm text-slate-400"}>{empty() ? count : `${count} ›`}</Text>
                        </Show>
                      </View>
                    );
                  }}
                </For>
              </View>
            }
          >
            {(k) => (
              <DeckListStep
                heading={k === "custom" ? `自作デッキ（${listed().length}件）` : `スターター（${listed().length}種）`}
                decks={listRows(k)}
                currentId={picking() ? settings()[picking()!] : null}
                width={pickerW()}
                screenH={props.height}
                onBack={() => setKind(null)}
                onPick={pick}
              />
            )}
          </Show>
        </PickerWindow>
      </Show>
    </View>
  );
}
