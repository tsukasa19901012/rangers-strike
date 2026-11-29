// Whose turn it is, so a turn that the assist or the auto end passed on is not missed (2026-11-29):
// - TurnCutIn: a band 「CPUのターン」 (red) / 「あなたのターン」 (blue) across the middle when the turn passes
//   (client-core TurnCutIn: after the replay of the moves before it, ~1.6 s). Drawn only: input never stops for it.
// - TurnEdge: the screen's edge glows red on the other side's turn and blue on the person's, all the time.
import { Show } from "solid-js";
import { Text, View } from "@pocketjs/framework/solid/components";
import { isPortrait, type GuiView, type TurnCutInView } from "@rangers-strike/client-core";
import { at } from "./ui";

const clamp = (x: number) => Math.max(0, Math.min(1, x));
const easeOut = (x: number) => 1 - Math.pow(1 - clamp(x), 3);

/** The band slides in for this long, and out for this long at the end (seconds). */
const SLIDE_IN = 0.25;
const SLIDE_OUT = 0.3;

export function TurnCutIn(props: { view: GuiView; cutIn: TurnCutInView | null }) {
  const g = () => props.view.geometry;
  const portrait = () => isPortrait(g());
  return (
    <Show when={props.cutIn}>
      {(cut) => {
        const s = () => cut().frame / 60;
        const end = () => cut().frames / 60;
        // In from the right, out to the left.
        const inQ = () => easeOut(s() / SLIDE_IN);
        const outQ = () => easeOut((s() - (end() - SLIDE_OUT)) / SLIDE_OUT);
        const x = () => (1 - inQ()) * g().width - outQ() * g().width;
        const shown = () => Math.min(inQ(), 1 - outQ());
        const h = () => (portrait() ? 104 : 132);
        const band = () => ({ x: 0, y: Math.round(g().height / 2 - h() / 2), w: g().width, h: h() });
        return (
          <>
            <View class="absolute bg-[#000000]" style={{ ...at({ x: 0, y: 0, w: g().width, h: g().height }), opacity: 0.35 * shown() }} />
            <View class="absolute" style={{ ...at(band()), translateX: x(), opacity: shown() }}>
              <View
                class={cut().mine ? "absolute bg-gradient-to-r from-blue-800 to-sky-600" : "absolute bg-gradient-to-r from-red-800 to-red-600"}
                style={at({ x: 0, y: 0, w: band().w, h: band().h })}
              />
              <View class={cut().mine ? "absolute bg-sky-200" : "absolute bg-rose-300"} style={at({ x: 0, y: 0, w: band().w, h: 3 })} />
              <View class={cut().mine ? "absolute bg-sky-200" : "absolute bg-rose-300"} style={at({ x: 0, y: band().h - 3, w: band().w, h: 3 })} />
              <View class="absolute flex-col items-center justify-center" style={at({ x: 0, y: 0, w: band().w, h: band().h })}>
                <Text class={portrait() ? "text-sm text-white font-bold" : "text-lg text-white font-bold"}>{cut().sub}</Text>
                {/* text-xl drawn larger: a baked 36 / 54 px font would add every glyph at that size to the app (~33 MB) */}
                <View class={portrait() ? "mt-[14]" : "mt-[24]"} style={{ scale: portrait() ? 1.7 : 2.4 }}>
                  <Text class="text-xl text-white font-bold">{cut().title}</Text>
                </View>
              </View>
            </View>
          </>
        );
      }}
    </Show>
  );
}

/** The screen's edge in the turn's colour (red: the other side's turn, blue: the person's). */
export function TurnEdge(props: { view: GuiView }) {
  const g = () => props.view.geometry;
  const full = () => ({ x: 0, y: 0, w: g().width, h: g().height });
  const inner = () => (props.view.turnMine ? { x: 3, y: 3, w: g().width - 6, h: g().height - 6 } : { x: 4, y: 4, w: g().width - 8, h: g().height - 8 });
  return (
    <Show when={!props.view.topBar.startsWith("決着")}>
      <View class={props.view.turnMine ? "absolute border-[3] border-sky-400" : "absolute border-[4] border-rose-500"} style={at(full())} />
      <View class={props.view.turnMine ? "absolute border-[4] border-[#38bdf833]" : "absolute border-[8] border-[#f43f5e55]"} style={at(inner())} />
    </Show>
  );
}
