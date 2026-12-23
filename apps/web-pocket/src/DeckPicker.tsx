// The deck-picker window: the title's 対戦設定 (and the online lobby) and every menu of the
// deck builder (始め方, スターター / 自作デッキの一覧, 保存・メニュー) use the same window, so they look and work alike.
// Built from focusable views: the framework's pointer and d-pad move focus and press.
import { createSignal, For, Show, type JSX } from "solid-js";
import { Text, View } from "@pocketjs/framework/solid/components";
import { fitLine, PICKER_TWO_COLUMNS_W, pickerPageSize } from "@rangers-strike/client-core";

/** Window widths: the first step (two big buttons) and a deck list, narrowed to fit a phone held upright. */
export const pickerPanelW = (width: number) => Math.min(480, width - 32);
export const pickerListW = (width: number) => Math.min(760, width - 24);

export type PickerDeck = { id: string; name: string };

/** A small button in the window (閉じる, ‹ 戻る, ‹ 前へ, 次へ ›). */
export function PickerButton(props: { label: string; width: number; onPress: () => void }) {
  return (
    <View
      focusable
      onPress={props.onPress}
      class="flex-row items-center justify-center h-[32] rounded-[8] bg-[#1e293b] border border-[#334155] focus:border-sky-400"
      style={{ width: props.width }}
    >
      <Text class="text-sm text-slate-200">{props.label}</Text>
    </View>
  );
}

/** The dimmed screen and the window, with its title and 閉じる; the steps go inside. */
export function PickerWindow(props: { title: string; width: number; screenW: number; screenH: number; onClose: () => void; children: JSX.Element }) {
  return (
    <View class="absolute flex-col items-center justify-center bg-[#020617d0]" style={{ insetL: 0, insetT: 0, width: props.screenW, height: props.screenH }}>
      <View class="flex-col gap-3 p-[20] rounded-[16] bg-[#111a2e] border-[2] border-sky-500 shadow-lg" style={{ width: props.width }}>
        <View class="flex-row items-center justify-between">
          {/* A deck's name can be long (保存・メニュー's title): cut before 閉じる. */}
          <Text class="text-base text-sky-300 font-bold">{fitLine(props.title, { fontPx: 16, maxWidthPx: props.width - 40 - 96 - 12 })}</Text>
          <PickerButton label="閉じる" width={96} onPress={props.onClose} />
        </View>
        {props.children}
      </View>
    </View>
  );
}

/**
 * One kind of deck as a grid of buttons: 「‹ 戻る」 and the heading, the decks a page at a time: as many
 * as fit the screen, at most 12 (the chosen one lit), and ‹ 前へ / 次へ › when there is more than a page.
 */
export function DeckListStep(props: {
  heading: string;
  decks: PickerDeck[];
  currentId?: string | null;
  /** Window width (the list fills it, less the padding). */
  width: number;
  screenH: number;
  /** Shown in place of the grid when there are no decks. */
  empty?: string;
  onBack: () => void;
  onPick: (deck: PickerDeck) => void;
}) {
  const start = props.decks.findIndex((d) => d.id === props.currentId);
  const perPage = () => pickerPageSize(props.width, props.screenH);
  // The first deck of the page: turning the phone changes how many fit, not where the list is.
  const [first, setFirst] = createSignal(Math.max(0, start));
  const page = () => Math.floor(first() / perPage());
  const setPage = (n: number) => setFirst(n * perPage());
  const pages = () => Math.max(1, Math.ceil(props.decks.length / perPage()));
  const deckW = () => (props.width < PICKER_TWO_COLUMNS_W ? props.width - 40 : 356);
  return (
    <>
      <View class="flex-row items-center gap-3">
        <PickerButton label="‹ 戻る" width={96} onPress={props.onBack} />
        <Text class="text-sm text-slate-300 font-bold">{props.heading}</Text>
      </View>
      <Show when={props.decks.length > 0} fallback={<Text class="text-sm text-slate-400">{props.empty ?? ""}</Text>}>
        <View class="flex-row flex-wrap gap-2">
          <For each={props.decks.slice(page() * perPage(), (page() + 1) * perPage())}>
            {(deck) => {
              const current = () => props.currentId === deck.id;
              // A long name (a starter's full title plus 「改」) is cut with 「…」 to stay inside its button.
              return (
                <View
                  focusable
                  onPress={() => props.onPick(deck)}
                  class={
                    current()
                      ? "flex-row items-center gap-2 px-[12] h-[44] rounded-[10] bg-gradient-to-r from-sky-600 to-blue-700 border border-sky-300"
                      : "flex-row items-center gap-2 px-[12] h-[44] rounded-[10] bg-[#0b1220] border border-[#334155] focus:bg-[#13203a] focus:border-sky-400"
                  }
                  style={{ width: deckW() }}
                >
                  <Text class={current() ? "text-sm text-white font-bold" : "text-sm text-slate-100"}>{fitLine(deck.name, { fontPx: 14, maxWidthPx: deckW() - 30 })}</Text>
                </View>
              );
            }}
          </For>
        </View>
      </Show>
      <Show when={pages() > 1}>
        <View class="flex-row items-center justify-between">
          <PickerButton label="‹ 前へ" width={120} onPress={() => setPage(Math.max(0, page() - 1))} />
          <Text class="text-sm text-slate-400">{`${page() + 1} / ${pages()}`}</Text>
          <PickerButton label="次へ ›" width={120} onPress={() => setPage(Math.min(pages() - 1, page() + 1))} />
        </View>
      </Show>
    </>
  );
}

export type PickerChoice = { index: number; label: string; note?: string; disabled?: boolean; danger?: boolean };

/**
 * A menu's choices as the title's first step draws them: one big button a row, a note on the right
 * (「47種 ›」 for a choice that opens a list), greyed when it can't be pressed. Rows shrink to fit a short screen.
 */
export function ChoiceStep(props: { items: PickerChoice[]; width: number; screenH: number; onPick: (index: number) => void }) {
  const rowH = () => Math.max(36, Math.min(56, Math.floor((props.screenH - 150) / Math.max(1, props.items.length)) - 8));
  const labelW = (note?: string) => props.width - 40 - 32 - (note ? 110 : 0);
  return (
    <View class="flex-col gap-2">
      <For each={props.items}>
        {(item) => (
          <View
            focusable={!item.disabled}
            onPress={() => !item.disabled && props.onPick(item.index)}
            class={
              item.disabled
                ? "flex-row items-center justify-between px-[16] rounded-[12] bg-[#0b1220] border border-[#1e293b]"
                : "flex-row items-center justify-between px-[16] rounded-[12] bg-[#0b1220] border border-[#334155] focus:bg-[#13203a] focus:border-sky-400"
            }
            style={{ width: props.width - 40, height: rowH() }}
          >
            <Text class={item.disabled ? "text-base text-slate-500" : item.danger ? "text-base text-rose-300 font-bold" : "text-base text-white font-bold"}>
              {fitLine(item.label, { fontPx: 16, maxWidthPx: labelW(item.note) })}
            </Text>
            <Show when={item.note}>
              <Text class={item.disabled ? "text-sm text-slate-500" : "text-sm text-slate-400"}>{item.disabled ? item.note! : `${item.note} ›`}</Text>
            </Show>
          </View>
        )}
      </For>
    </View>
  );
}
