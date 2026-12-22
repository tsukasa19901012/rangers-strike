// 盤面を作る: draws the board editor's view model (client-core app/boardEditor.ts). The core lays out every box,
// card and button and answers the taps, so this file only says what each tone looks like.
import { Index, Match, Show, Switch } from "solid-js";
import { Text, View } from "@pocketjs/framework/solid/components";
import type { BoardEditorView, EditorBadgeTone, EditorBoxTone, EditorButtonTone, EditorItem, EditorTextTone } from "@rangers-strike/client-core";
import { ScaledText, type DragView, type PressView, PressRing } from "./MatchView";
import { at, CardFace } from "./ui";

const BOX: Record<EditorBoxTone, string> = {
  top: "absolute bg-[#0b1220]",
  foot: "absolute bg-[#0b1220]",
  field: "absolute rounded-[8] bg-[#111c30] border border-[#334155]",
  sheet: "absolute rounded-[12] bg-[#0b1426] border border-sky-500",
  window: "absolute rounded-[12] bg-[#0b1426] border border-[#475569]",
  menu: "absolute rounded-[12] bg-[#0f1a2e] border border-amber-300 shadow-lg",
  shade: "absolute bg-[#020617c0]",
  detail: "absolute rounded-[8] bg-[#111c30] border border-[#334155]",
  pile: "absolute rounded-[8] bg-[#0b1220] border border-[#334155]",
  cpuStrip: "absolute rounded-[6] bg-[#4c1424]",
  humanStrip: "absolute rounded-[6] bg-[#0c2f4d]",
  battle: "absolute rounded-[8] bg-[#2a1218] border border-[#7f1d1d]",
  rush: "absolute rounded-[8] bg-[#2a2110] border border-[#854d0e]",
  command: "absolute rounded-[8] bg-[#10231c] border border-[#166534]",
  hand: "absolute rounded-[8] bg-[#131c2e] border border-[#334155]",
  slot: "absolute rounded-[6] border border-[#475569]",
  target: "absolute rounded-[8] border-[2] border-sky-400",
  pick: "absolute rounded-[7] border-[2] border-emerald-400",
  fresh: "absolute rounded-[8] bg-[#065f46] border border-emerald-400",
  focus: "absolute rounded-[8] border-[3] border-amber-300",
  drop: "absolute rounded-[9] border-[3] border-emerald-300",
  dim: "absolute rounded-[5] bg-[#02061790]",
};

/** [as it is, under the pointer]. */
const BUTTON: Record<EditorButtonTone, readonly [string, string]> = {
  plain: [
    "absolute flex-row items-center justify-center rounded-[8] bg-[#1e293b] border border-[#334155]",
    "absolute flex-row items-center justify-center rounded-[8] bg-[#2b3a55] border border-sky-400",
  ],
  primary: [
    "absolute flex-row items-center justify-center rounded-[8] bg-gradient-to-b from-sky-500 to-blue-700 border border-sky-300",
    "absolute flex-row items-center justify-center rounded-[8] bg-gradient-to-b from-sky-400 to-blue-600 border border-white",
  ],
  on: [
    "absolute flex-row items-center justify-center rounded-[8] bg-[#fbbf24] border border-amber-100",
    "absolute flex-row items-center justify-center rounded-[8] bg-[#fcd34d] border border-white",
  ],
  danger: [
    "absolute flex-row items-center justify-center rounded-[8] bg-[#7f1d1d] border border-rose-400",
    "absolute flex-row items-center justify-center rounded-[8] bg-rose-700 border border-white",
  ],
  off: [
    "absolute flex-row items-center justify-center rounded-[8] bg-[#0b1220] border border-[#1e293b]",
    "absolute flex-row items-center justify-center rounded-[8] bg-[#0b1220] border border-[#1e293b]",
  ],
  pile: [
    "absolute flex-row items-center justify-center rounded-[8] bg-[#0b1220] border border-[#334155]",
    "absolute flex-row items-center justify-center rounded-[8] bg-[#16233c] border border-sky-400",
  ],
  slot: [
    "absolute flex-row items-center justify-center rounded-[6] bg-[#0b122080] border border-[#475569]",
    "absolute flex-row items-center justify-center rounded-[6] bg-[#1e293b] border border-sky-400",
  ],
};

/** The button's words at 16, 14 and 12 px. */
const BUTTON_TEXT: Record<EditorButtonTone, readonly [string, string, string]> = {
  plain: ["text-base text-slate-100", "text-sm text-slate-100", "text-xs text-slate-100"],
  primary: ["text-base text-white font-bold", "text-sm text-white font-bold", "text-xs text-white font-bold"],
  on: ["text-base text-slate-950 font-bold", "text-sm text-slate-950 font-bold", "text-xs text-slate-950 font-bold"],
  danger: ["text-base text-white", "text-sm text-white", "text-xs text-white"],
  off: ["text-base text-slate-500", "text-sm text-slate-500", "text-xs text-slate-500"],
  pile: ["text-base text-slate-300", "text-sm text-slate-300", "text-xs text-slate-300"],
  slot: ["text-base text-slate-300", "text-sm text-slate-300", "text-xs text-slate-300"],
};

const TEXT: Record<EditorTextTone, readonly [string, string, string]> = {
  title: ["text-base text-white font-bold", "text-sm text-white font-bold", "text-xs text-white font-bold"],
  head: ["text-base text-slate-100 font-bold", "text-sm text-slate-100 font-bold", "text-xs text-slate-100 font-bold"],
  body: ["text-base text-slate-300", "text-sm text-slate-300", "text-xs text-slate-300"],
  dim: ["text-base text-slate-400", "text-sm text-slate-400", "text-xs text-slate-400"],
  accent: ["text-base text-amber-300 font-bold", "text-sm text-amber-300 font-bold", "text-xs text-amber-300 font-bold"],
  warn: ["text-base text-rose-300", "text-sm text-rose-300", "text-xs text-rose-300"],
  good: ["text-base text-emerald-300 font-bold", "text-sm text-emerald-300 font-bold", "text-xs text-emerald-300 font-bold"],
  cpu: ["text-base text-rose-300", "text-sm text-rose-300", "text-xs text-rose-300"],
  battle: ["text-base text-red-300", "text-sm text-red-300", "text-xs text-red-300"],
  rush: ["text-base text-amber-300", "text-sm text-amber-300", "text-xs text-amber-300"],
  command: ["text-base text-emerald-300", "text-sm text-emerald-300", "text-xs text-emerald-300"],
  hand: ["text-base text-slate-300", "text-sm text-slate-300", "text-xs text-slate-300"],
  power: ["text-base text-violet-300", "text-sm text-violet-300", "text-xs text-violet-300"],
  operation: ["text-base text-sky-300", "text-sm text-sky-300", "text-xs text-sky-300"],
  exile: ["text-base text-slate-400", "text-sm text-slate-400", "text-xs text-slate-400"],
  blue: ["text-base text-sky-300", "text-sm text-sky-300", "text-xs text-sky-300"],
};

/** [the badge, its words]; the board's ones look as on the match screen. */
const BADGE: Record<EditorBadgeTone, readonly [string, string]> = {
  name: ["absolute flex-row items-center justify-center rounded-[4] bg-[#020617e8] border border-[#475569]", "text-xs text-white font-bold"],
  sp: ["absolute flex-row items-center justify-center rounded-[4] bg-[#fbbf24] border border-amber-100", "text-xs text-slate-950 font-bold"],
  stack: ["absolute flex-row items-center justify-center rounded-[4] bg-[#422006f0] border border-amber-300", "text-xs text-white font-bold"],
  stackHidden: ["absolute flex-row items-center justify-center rounded-[4] bg-[#1e1b4bf0] border border-violet-300", "text-xs text-white font-bold"],
  ride: ["absolute flex-row items-center justify-center rounded-[4] bg-[#0369a1f0] border border-sky-300", "text-xs text-white font-bold"],
  count: ["absolute flex-row items-center justify-center rounded-[4] bg-[#020617e8] border border-[#475569]", "text-xs text-white font-bold"],
  order: ["absolute flex-row items-center justify-center rounded-[4] bg-[#0369a1f0] border border-sky-300", "text-xs text-white font-bold"],
  down: ["absolute flex-row items-center justify-center rounded-[4] bg-[#7f1d1df0] border border-rose-300", "text-xs text-white font-bold"],
};

const ALIGN = {
  left: "absolute flex-row items-center",
  center: "absolute flex-row items-center justify-center",
  right: "absolute flex-row items-center justify-end",
} as const;

type Kind<K extends EditorItem["kind"]> = Extract<EditorItem, { kind: K }>;
const as = <K extends EditorItem["kind"]>(item: EditorItem, kind: K): Kind<K> | null => (item.kind === kind ? (item as Kind<K>) : null);
const size = (px: number): 0 | 1 | 2 => (px >= 16 ? 0 : px >= 14 ? 1 : 2);

function Words(props: { cls: readonly [string, string, string]; text: string; px: number }) {
  return (
    <Show when={props.px < 12} fallback={<Text class={props.cls[size(props.px)]}>{props.text}</Text>}>
      <ScaledText cls={props.cls[2]} text={props.text} px={props.px} />
    </Show>
  );
}

/** What a place in the list draws: one is built anew when this changes (a style left out would keep its old value). */
const look = (item: EditorItem): string =>
  item.kind === "card" ? "card" : item.kind === "text" ? `text ${item.tone} ${item.px} ${item.align}` : item.kind === "button" ? `button ${item.tone} ${item.hot} ${item.px}` : `${item.kind} ${item.tone}`;

function Item(props: { item: EditorItem }) {
  return (
    <Switch>
      <Match when={as(props.item, "box")}>{(box) => <View class={BOX[box().tone]} style={at(box().rect)} />}</Match>
      <Match when={as(props.item, "text")}>
        {(text) => (
          <View class={ALIGN[text().align]} style={at(text().rect)}>
            <Text class={TEXT[text().tone][size(text().px)]}>{text().text}</Text>
          </View>
        )}
      </Match>
      <Match when={as(props.item, "button")}>
        {(button) => (
          <View class={BUTTON[button().tone][button().hot ? 1 : 0]} style={at(button().rect)}>
            <Words cls={BUTTON_TEXT[button().tone]} text={button().text} px={button().px} />
          </View>
        )}
      </Match>
      <Match when={as(props.item, "card")}>
        {(card) => <CardFace cardId={card().cardId} name={card().name} hidden={card().hidden} rect={card().rect} sideways={card().sideways} />}
      </Match>
      <Match when={as(props.item, "badge")}>
        {(badge) => (
          <View class={BADGE[badge().tone][0]} style={at(badge().rect)}>
            <ScaledText cls={BADGE[badge().tone][1]} text={badge().text} px={Math.min(12, badge().px)} />
          </View>
        )}
      </Match>
    </Switch>
  );
}

export function EditorView(props: { view: BoardEditorView; drag: DragView | null; press: PressView | null }) {
  return (
    <View class="w-full h-full bg-gradient-to-b from-[#0b1426] to-[#04070d]">
      <Index each={props.view.items}>
        {(item) => (
          <Show when={look(item())} keyed>
            {(_look) => <Item item={item()} />}
          </Show>
        )}
      </Index>
      <Show when={props.drag}>
        {(drag) => (
          <View class="absolute rounded-[8] border-[2] border-amber-300 shadow-lg" style={at({ x: drag().x - drag().w / 2 - 2, y: drag().y - drag().h / 2 - 2, w: drag().w + 4, h: drag().h + 4 })}>
            <CardFace cardId={drag().cardId} rect={{ x: 2, y: 2, w: drag().w, h: drag().h }} />
          </View>
        )}
      </Show>
      <Show when={props.press}>{(press) => <PressRing press={press()} />}</Show>
    </View>
  );
}
