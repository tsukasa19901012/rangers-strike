import { describe, expect, it } from "vitest";
import { CPU, HUMAN, type PlayerId } from "../engineApi";
import { measureText } from "../text/wrap";
import { computeWebGuiGeometry } from "../view/webGui";
import { testEngine, testPlatform } from "../testing/engine";
import { AppController } from "./controller";
import { BoardEditor, type EditorSave } from "./boardEditor";
import { parseSharePayload } from "./share";
import { DRAFT_ZONES, type DraftZone } from "./boardDraft";

const PHONE = { width: 390, height: 844 };
const PC = { width: 1280, height: 800 };
const SIZES = [PHONE, { width: 375, height: 553 }, { width: 320, height: 454 }, { width: 430, height: 932 }, { width: 1024, height: 640 }, PC, { width: 1920, height: 1080 }];

const decks = {
  list: () => testEngine.ALL_STARTER_DECK_IDS.map((id) => ({ id, name: testEngine.starterDecks[id]!.name, custom: false })),
  build: (id: string) => (testEngine.starterDecks[id] ? { starter: id } : null),
};
const open = (viewport = PHONE, saved?: unknown) =>
  new BoardEditor(testEngine, viewport, decks, { decks: { player1: "abarenoh", player2: "dekaranger" }, cpuLevel: 3, seed: 7, saved }, () => 0.4);

type Hits = { layout(): { hits: { key: string; rect: { x: number; y: number; w: number; h: number }; cardId?: string }[] } };
const hitsOf = (e: BoardEditor) => (e as unknown as Hits).layout().hits;
const at = (e: BoardEditor, key: string, edge = false) => {
  const hit = hitsOf(e).findLast((h) => h.key === key || h.key.startsWith(`${key}:`));
  if (!hit) throw new Error(`no ${key}`);
  return { x: hit.rect.x + (edge ? 4 : hit.rect.w / 2), y: hit.rect.y + hit.rect.h / 2 };
};
/** Taps what a person would tap: the point has to reach that very button. */
const tap = (e: BoardEditor, key: string) => e.tap(at(e, key, true));
const has = (e: BoardEditor, key: string) => hitsOf(e).some((h) => h.key === key);
const names = (e: BoardEditor, player: PlayerId, zone: DraftZone) => (e.board.players[player][zone] ?? []).map((c) => c.cardId);
const deckIds = (e: BoardEditor) => names(e, HUMAN, "deck");
const search = (e: BoardEditor, id: string) => (tap(e, "source:all"), e.setText("search", id));

describe("board editor", () => {
  it("puts cards from the player's own deck in the zone tapped, and undoes it", () => {
    const e = open();
    tap(e, "plus:player1:battle");
    tap(e, "shelf:RS-052");
    tap(e, "lie:held");
    tap(e, "shelf:RS-052");
    tap(e, "shelf:close");
    const row = e.board.players[HUMAN].battle;
    expect(row.map((c) => [c.cardId, !!c.commandHeld])).toEqual([["RS-052", false], ["RS-052", true]]);
    expect(deckIds(e)).toHaveLength(38);
    tap(e, "undo");
    tap(e, "undo");
    expect(names(e, HUMAN, "battle")).toEqual([]);
    expect(deckIds(e)).toHaveLength(40);
    e.redo();
    expect(names(e, HUMAN, "battle")).toEqual(["RS-052"]);
  });

  it("finds any card of the game and puts it in every place", () => {
    const e = open();
    for (const [player, zone] of [[HUMAN, "hand"], [HUMAN, "command"], [CPU, "rush"], [CPU, "hand"]] as const) {
      tap(e, `plus:${player}:${zone}`);
      search(e, "RS-061");
      tap(e, "shelf:RS-061");
      tap(e, "shelf:close");
      expect(names(e, player, zone)).toEqual(["RS-061"]);
    }
    for (const zone of ["discard", "power", "exile", "deck"] as const) {
      tap(e, `pile:${CPU}:${zone}`);
      tap(e, "pile:add");
      search(e, "RS-061");
      tap(e, "shelf:RS-061");
      tap(e, "shelf:close");
      tap(e, "pile:close");
      expect(names(e, CPU, zone)[0]).toBe("RS-061");
    }
    expect(names(e, CPU, "deck")).toHaveLength(41);
  });

  it("changes the order of the deck with buttons, by naming a place, and by dragging", () => {
    for (const viewport of [PHONE, PC]) {
      const e = open(viewport);
      const start = deckIds(e);
      const card = (i: number) => `pile:${e.board.players[HUMAN].deck[i]!.instanceId}`;
      tap(e, `pile:${HUMAN}:deck`);
      tap(e, card(3));
      tap(e, "pileact:first");
      expect(deckIds(e).slice(0, 4)).toEqual([start[3], start[0], start[1], start[2]]);
      tap(e, "pileact:down");
      expect(deckIds(e).slice(0, 4)).toEqual([start[0], start[3], start[1], start[2]]);
      tap(e, "pileact:up");
      tap(e, "pileact:last");
      expect(deckIds(e).at(-1)).toBe(start[3]);
      // The window follows the card to its page.
      tap(e, "pileact:first");
      tap(e, "pileact:place");
      tap(e, card(4));
      expect(deckIds(e).slice(0, 5)).toEqual([start[0], start[1], start[2], start[3], start[4]]);
      const from = at(e, card(3));
      const drag = e.grab(from)!;
      expect(drag.cardId).toBe(start[3]);
      e.drop(drag, at(e, card(0)));
      expect(deckIds(e).slice(0, 4)).toEqual([start[3], start[0], start[1], start[2]]);
      expect(deckIds(e)).toHaveLength(40);
    }
  });

  it("puts a new card at the chosen place of the deck", () => {
    for (const viewport of [PHONE, PC]) {
      const e = open(viewport);
      const start = deckIds(e);
      tap(e, `pile:${HUMAN}:deck`);
      tap(e, `pile:${e.board.players[HUMAN].deck[2]!.instanceId}`);
      if (viewport === PHONE) tap(e, "pileact:before");
      search(e, "RS-061");
      tap(e, "shelf:RS-061");
      tap(e, "shelf:RS-061");
      expect(deckIds(e).slice(0, 5)).toEqual([start[0], start[1], "RS-061", "RS-061", start[2]]);
    }
  });

  it("drags cards from the shelf and between zones, and says why one cannot go somewhere", () => {
    const e = open(PC);
    search(e, "RS-061");
    e.drop(e.grab(at(e, "shelf:RS-061"))!, at(e, `row:${CPU}:battle`));
    expect(names(e, CPU, "battle")).toEqual(["RS-061"]);
    const card = () => `card:${e.board.players[CPU].battle[0]!.instanceId}`;
    e.drop(e.grab(at(e, card()))!, at(e, `row:${HUMAN}:rush`));
    expect([names(e, CPU, "battle"), names(e, HUMAN, "rush")]).toEqual([[], ["RS-061"]]);
    // Dropped outside every place: nothing changes.
    e.drop(e.grab(at(e, `card:${e.board.players[HUMAN].rush[0]!.instanceId}`))!, { x: PC.width - 4, y: PC.height - 4 });
    expect(names(e, HUMAN, "rush")).toEqual(["RS-061"]);
    const operation = testEngine.deckApi.cards.find((c) => c.type === "operation")!.id;
    e.setText("search", operation);
    e.drop(e.grab(at(e, `shelf:${operation}`))!, at(e, `row:${HUMAN}:battle`));
    expect(names(e, HUMAN, "battle")).toEqual([]);
    expect(e.view().items.some((i) => i.kind === "text" && i.text.includes("しか置けません"))).toBe(true);
  });

  it("holds, stacks, mounts, copies and removes from a card's menu", () => {
    const e = open();
    tap(e, "plus:player1:battle");
    search(e, "RS-061");
    tap(e, "shelf:RS-061");
    const vehicle = testEngine.deckApi.cards.find((c) => c.type === "vehicle")!.id;
    e.setText("search", vehicle);
    tap(e, `shelf:${vehicle}`);
    tap(e, "shelf:close");
    const id = e.board.players[HUMAN].battle[0]!.instanceId;
    const unit = () => e.board.players[HUMAN].battle.find((c) => c.instanceId === id)!;
    tap(e, `card:${id}`);
    tap(e, "act:hold");
    expect(unit().commandHeld).toBe(true);
    tap(e, "act:ride");
    expect(unit().mountedOnInstanceId).toBe(e.board.players[HUMAN].battle.find((c) => c.cardId === vehicle)!.instanceId);
    tap(e, "act:off");
    expect(unit().mountedOnInstanceId).toBeUndefined();
    tap(e, "act:stack");
    tap(e, "source:own");
    e.setText("search", "RS-052");
    tap(e, "shelf:RS-052");
    e.back();
    e.back();
    expect(unit().stackedCards?.map((c) => c.cardId)).toEqual(["RS-052"]);
    tap(e, `card:${id}`);
    tap(e, "act:copy");
    expect(names(e, HUMAN, "battle").filter((c) => c === "RS-061")).toHaveLength(2);
    tap(e, "act:values");
    tap(e, "val:bpModifier:1000");
    expect(unit().bpModifier).toBe(1000);
    e.back();
    tap(e, `card:${id}`);
    tap(e, "act:remove");
    expect(unit()).toBeUndefined();
  });

  it("sets the turn, whose it is and the phase, and changes a deck without touching what is placed", () => {
    const e = open();
    tap(e, "plus:player1:hand");
    tap(e, "top");
    tap(e, "shelf:close");
    const hand = names(e, HUMAN, "hand");
    tap(e, "timing");
    tap(e, "win:turn+");
    tap(e, `win:active:${CPU}`);
    tap(e, "win:phase:battle");
    tap(e, "win:lv:7");
    tap(e, "win:close");
    expect([e.board.turn, e.board.activePlayer, e.board.phase, e.cpuLevel]).toEqual([6, CPU, "battle", 7]);
    tap(e, "decks");
    tap(e, `win:deck:${HUMAN}`);
    tap(e, "deck:dekaranger");
    e.back();
    expect(names(e, HUMAN, "hand")).toEqual(hand);
    expect([...deckIds(e)].sort()).toEqual([...names(e, CPU, "deck")].sort());
  });

  it("reaches every place and button with the arrow keys, and presses with Enter", () => {
    for (const viewport of [PHONE, PC]) {
      const e = open(viewport);
      // Breadth first over the four arrows, from where the keys start.
      const cursor = () => (e as unknown as { cursor: { x: number; y: number } | null }).cursor!;
      const put = (p: { x: number; y: number }) => ((e as unknown as { cursor: unknown }).cursor = p);
      e.move(0, 1);
      const seen = new Map([[JSON.stringify(cursor()), cursor()]]);
      const reached = new Set<string>();
      for (const p of seen.values()) {
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
          put(p);
          e.move(dx, dy);
          seen.set(JSON.stringify(cursor()), cursor());
        }
        reached.add(hitsOf(e).findLast((h) => p.x >= h.rect.x && p.x < h.rect.x + h.rect.w && p.y >= h.rect.y && p.y < h.rect.y + h.rect.h && "run" in h)!.key);
      }
      for (const key of ["play", "share", "clear", "leave", "decks", "load", "timing", `pile:${HUMAN}:deck`, `pile:${CPU}:exile`, `plus:${CPU}:hand`, `plus:${HUMAN}:battle`]) expect(reached, `${viewport.width} ${key}`).toContain(key);
      put(at(e, "timing"));
      e.press();
      expect(has(e, "win:turn+")).toBe(true);
      // With the window open the keys stay in it.
      for (let i = 0; i < 12; i++) e.move(0, 1);
      const p = cursor();
      expect(hitsOf(e).findLast((h) => p.x >= h.rect.x && p.x < h.rect.x + h.rect.w && p.y >= h.rect.y && p.y < h.rect.y + h.rect.h)!.key).toMatch(/^win:/);
    }
  });

  it("clears the board but keeps the turn, and asks to leave, share, load and play", () => {
    const e = open();
    tap(e, "plus:player1:hand");
    tap(e, "top");
    tap(e, "shelf:close");
    tap(e, "timing");
    tap(e, "win:turn+");
    e.back();
    tap(e, "clear");
    expect([names(e, HUMAN, "hand").length, deckIds(e).length, e.board.turn]).toEqual([0, 40, 6]);
    tap(e, "undo");
    expect(names(e, HUMAN, "hand")).toHaveLength(1);
    tap(e, "share");
    expect(e.request?.type).toBe("share");
    tap(e, "play");
    const request = e.request!;
    expect(request.type).toBe("play");
    if (request.type === "play") expect(parseSharePayload(JSON.parse(JSON.stringify(request.payload)))?.cpuLevel).toBe(3);
    tap(e, "load");
    e.setText("url", " https://x/?s=abc ");
    tap(e, "win:load");
    expect(e.request).toEqual({ type: "loadUrl", text: "https://x/?s=abc" });
    e.request = null;
    e.back();
    e.back();
    expect(e.request).toEqual({ type: "close" });
  });

  it("changes the sides with one button: every zone, the turn and the decks' names, and undoes it", () => {
    const texts = (e: BoardEditor) => e.view().items.flatMap((i) => (i.kind === "text" ? [i.text] : []));
    for (const viewport of [PHONE, PC]) {
      const e = open(viewport);
      tap(e, `plus:${HUMAN}:battle`);
      search(e, "RS-061");
      tap(e, "shelf:RS-061");
      if (viewport === PHONE) tap(e, "shelf:close");
      const before = e.board;
      const names = () => texts(e).filter((t) => t === testEngine.starterDecks.abarenoh!.name || t === testEngine.starterDecks.dekaranger!.name);
      // The CPU's strip is drawn first.
      const [cpuDeck, ownDeck] = names();
      expect(cpuDeck).not.toBe(ownDeck);
      expect(texts(e)).toContain("自分の番");
      tap(e, "swap");
      expect(texts(e)).toContain("自分とCPUの盤面を入れ替えました");
      for (const zone of DRAFT_ZONES) {
        expect(e.board.players[CPU][zone]).toEqual(before.players[HUMAN][zone]);
        expect(e.board.players[HUMAN][zone]).toEqual(before.players[CPU][zone]);
      }
      expect([e.board.turn, e.board.phase, e.board.activePlayer]).toEqual([before.turn, before.phase, CPU]);
      expect(texts(e)).toContain("CPUの番");
      expect(names()).toEqual([ownDeck, cpuDeck]);
      expect(e.save().decks).toEqual({ player1: "dekaranger", player2: "abarenoh" });
      const swapped = e.board;
      tap(e, "undo");
      expect(e.board).toBe(before);
      expect(names()).toEqual([cpuDeck, ownDeck]);
      e.redo();
      expect(e.board).toBe(swapped);
      expect(names()).toEqual([ownDeck, cpuDeck]);
      // Pressed over and over: always one board or the other, and undo still works.
      for (let i = 0; i < 251; i++) tap(e, "swap");
      expect(e.board).toEqual(before);
      tap(e, "undo");
      expect(e.board).toEqual(swapped);
    }
  });

  it("undoing a deck change brings back the deck's name too", () => {
    const e = open();
    tap(e, "decks");
    tap(e, `win:deck:${HUMAN}`);
    tap(e, "deck:dekaranger");
    expect(e.save().decks.player1).toBe("dekaranger");
    tap(e, "undo");
    expect(e.save().decks.player1).toBe("abarenoh");
    expect([...deckIds(e)].sort()).toEqual([...deckIds(open())].sort());
  });

  it("closes what was open when the sides change (its cards are the other side's now)", () => {
    const e = open(PC);
    tap(e, `pile:${HUMAN}:deck`);
    tap(e, `pile:${e.board.players[HUMAN].deck[2]!.instanceId}`);
    tap(e, "swap");
    expect(has(e, "pile:close")).toBe(false);
    // The next card from the shelf goes to the person's own battle area, as after 全部消去.
    search(e, "RS-061");
    tap(e, "shelf:RS-061");
    expect(names(e, HUMAN, "battle")).toEqual(["RS-061"]);
  });

  it("comes back as it was saved, and starts afresh from anything else", () => {
    const e = open();
    tap(e, "plus:player2:battle");
    search(e, "RS-061");
    tap(e, "shelf:RS-061");
    const saved = JSON.parse(JSON.stringify(e.save())) as EditorSave;
    expect(open(PHONE, saved).board).toEqual(JSON.parse(JSON.stringify(e.board)));
    for (const bad of [null, 3, {}, { v: 1 }, { v: 1, state: { players: {} } }]) expect(deckIds(open(PHONE, bad))).toHaveLength(40);
    // A card this version does not know is left out.
    saved.state.players[CPU].battle[0]!.cardId = "ZZ-999";
    expect(names(open(PHONE, saved), CPU, "battle")).toEqual([]);
  });

  it("stays on the screen with every text inside its place, at every size and in every window", () => {
    for (const viewport of SIZES) {
      const e = open(viewport);
      const phone = viewport.width < viewport.height;
      const check = (where: string) => {
        const v = e.view();
        const wrong: string[] = [];
        for (const item of v.items) {
          const r = item.rect;
          if (r.x < -4 || r.y < -4 || r.x + r.w > v.width + 4 || r.y + r.h > v.height + 4 || r.w <= 0 || r.h <= 0) wrong.push(`${item.kind} ${JSON.stringify(r)}`);
          if ((item.kind === "text" || item.kind === "button" || item.kind === "badge") && measureText(item.text, item.px) > r.w + 1) wrong.push(`「${item.text}」 ${item.px}px in ${r.w}`);
          if (item.kind === "text" && item.px > r.h + 1) wrong.push(`「${item.text}」 is higher than ${r.h}`);
        }
        expect(wrong, `${viewport.width}x${viewport.height} ${where}`).toEqual([]);
      };
      const shut = () => phone && tap(e, "shelf:close");
      check("empty");
      for (const player of [CPU, HUMAN]) {
        for (const zone of ["hand", "command", "rush", "battle"] as const) {
          tap(e, `plus:${player}:${zone}`);
          search(e, "RS-061");
          for (let i = 0; i < 9; i++) {
            if (i === 6 && zone !== "hand") tap(e, "lie:held");
            tap(e, "shelf:RS-061");
          }
          check(`shelf ${zone}`);
          shut();
        }
        for (const zone of ["discard", "power", "operation", "exile"] as const) {
          tap(e, `pile:${player}:${zone}`);
          if (phone) tap(e, "pile:add");
          const card = zone === "operation" ? testEngine.deckApi.cards.find((c) => c.type === "operation")!.id : "RS-061";
          search(e, card);
          for (let i = 0; i < 12; i++) tap(e, `shelf:${card}`);
          if (has(e, "lie:down")) {
            tap(e, "lie:down");
            for (let i = 0; i < 3; i++) tap(e, `shelf:${card}`);
          }
          check(`shelf over ${zone}`);
          shut();
          tap(e, hitsOf(e).find((h) => h.key.startsWith("pile:") && h.cardId)!.key);
          check(`pile ${zone}`);
          tap(e, "pile:close");
        }
      }
      check("full board");
      const longest = [...testEngine.deckApi.cards].filter((c) => c.type === "unit").sort((a, b) => b.name.length - a.name.length)[0]!.id;
      tap(e, `pile:${HUMAN}:deck`);
      if (phone) tap(e, "pile:add");
      search(e, longest);
      tap(e, `shelf:${longest}`);
      shut();
      tap(e, `pile:${e.board.players[HUMAN].deck[0]!.instanceId}`);
      check("deck");
      tap(e, "pileact:place");
      check("deck, choosing a place");
      tap(e, "pileact:place");
      tap(e, "pileact:move");
      check("move");
      tap(e, `to:${CPU}:battle:end`);
      tap(e, "pile:close");
      const id = e.board.players[CPU].battle.at(-1)!.instanceId;
      tap(e, `card:${id}`);
      check("menu");
      tap(e, "act:values");
      check("values");
      e.back();
      for (const key of ["timing", "decks", "load"]) {
        tap(e, key);
        check(key);
        e.back();
      }
      tap(e, "decks");
      tap(e, `win:deck:${CPU}`);
      check("deck list");
      tap(e, "win:next");
      check("deck list 2");
      e.back();
      e.back();
      if (phone) tap(e, `plus:${HUMAN}:hand`);
      tap(e, "filters");
      check("filters");
    }
  });
});

describe("the board editor in the app", () => {
  const app = (platform = testPlatform()) =>
    new AppController({ platform, viewport: PC, gui: true, cardArt: true, layouts: { match: computeWebGuiGeometry }, cpuDelayFrames: 0, seed: () => 5 });
  /** What the shell does after passing something on. */
  const press = (c: AppController, key: string) => (tap(c.boardEditor!, key), c.editorChanged());

  it("plays the board against the CPU and comes back to it as it was made", () => {
    const c = app();
    c.openBoardEditor();
    expect(c.view().screen).toBe("editor");
    search(c.boardEditor!, "RS-061");
    press(c, "shelf:RS-061");
    const made = c.boardEditor!.board;
    expect(press(c, "play")).toBeNull();
    expect(c.view().gui).toBeDefined();
    expect(c.session!.state.players[HUMAN].battle.map((x) => x.cardId)).toEqual(["RS-061"]);
    expect(c.fromEditor).toBe(true);
    c.session!.chooseHuman(0);
    c.leaveMatch();
    expect(c.view().screen).toBe("editor");
    expect(c.boardEditor!.board).toBe(made);
    // The result screen's button leads back too, and nothing is recorded.
    press(c, "play");
    c.session!.state.winner = CPU;
    for (let i = 0; i < 50 && c.currentScreen === "match"; i++) c.tick();
    expect(c.currentScreen).toBe("result");
    c.backToTitle();
    expect(c.boardEditor!.board).toBe(made);
    expect(c.matchRecords()).toEqual([]);
    // Leaving the editor and coming back finds the board again, also after a restart.
    press(c, "leave");
    expect(c.currentScreen).toBe("title");
    c.openBoardEditor();
    expect(names(c.boardEditor!, HUMAN, "battle")).toEqual(["RS-061"]);
  });

  it("keeps the board on the device at every change", () => {
    const platform = testPlatform();
    const c = app(platform);
    c.openBoardEditor();
    press(c, "source:all");
    c.boardEditor!.setText("search", "RS-061");
    press(c, "shelf:RS-061");
    const again = app(platform);
    again.openBoardEditor();
    expect(names(again.boardEditor!, HUMAN, "battle")).toEqual(["RS-061"]);
  });

  it("opens the board of the match being played, one undo away from the board before it", () => {
    const c = app();
    c.startMatch();
    for (let i = 0; i < 300 && c.session!.state.turn < 3; i++) if (!c.tick() && c.session!.humanOptions().length) c.session!.chooseHuman(c.session!.humanOptions().length - 1);
    expect(c.canEditBoard()).toBe(true);
    const state = c.session!.state;
    expect(c.editMatchBoard()).toBe(true);
    const e = c.boardEditor!;
    expect(c.view().screen).toBe("editor");
    for (const player of [HUMAN, CPU]) for (const zone of ["deck", "hand", "command", "power", "discard"] as const) expect(names(e, player, zone)).toEqual(state.players[player][zone].map((x) => x.cardId));
    e.undo();
    expect(names(e, HUMAN, "hand")).toEqual([]);
    expect(c.editMatchBoard()).toBe(false);
  });

  // 入れ替えた盤面で止まらない・ループしないこと: a board from the middle of a match, its sides changed once, played to the end.
  it.each([1, 2, 3, 4, 5, 6])("plays on from a match's board with the sides changed, without stopping or looping (%i)", (seed) => {
    const c = new AppController({ platform: testPlatform(), viewport: PC, gui: true, cardArt: true, layouts: { match: computeWebGuiGeometry }, cpuDelayFrames: 0, seed: () => seed, defaults: { cpuLevel: 1 } });
    c.updateSettings({ firstPlayer: seed % 2 ? "human" : "cpu" });
    /** Plays both sides by the CPU's policy (the person's moves are made for them) until `until` or the end. */
    const play = (until: () => boolean) => {
      const s = c.session!;
      for (let i = 0; i < 6000 && !s.over && !until(); i++) {
        const owner = s.turnOwner();
        expect(owner, `turn ${s.state.turn} ${s.state.phase}`).not.toBe("none");
        if (owner === "cpu") expect(s.cpuStep().ok).toBe(true);
        else {
          const pick = testEngine.pickCpuAction(s.state, HUMAN, 1);
          const index = Math.max(0, s.humanOptions().findIndex((o) => JSON.stringify(o.action) === JSON.stringify(pick)));
          if (!s.chooseHuman(index).ok) expect(s.cpuStep().ok).toBe(true);
        }
      }
      expect(s.over || until(), `stuck at turn ${s.state.turn} ${s.state.phase}`).toBe(true);
    };
    c.startMatch();
    // Odd seeds stop in the person's turn (the CPU goes on with it), even ones in the CPU's.
    const owner = seed % 2 ? HUMAN : CPU;
    play(() => c.session!.state.turn >= 5 && c.session!.state.activePlayer === owner && c.session!.state.phase === (seed % 3 ? "rush" : "battle"));
    const played = c.session!.state;
    expect(played.winner).toBeNull();
    expect(c.editMatchBoard()).toBe(true);
    press(c, "swap");
    const made = c.boardEditor!.board;
    for (const zone of ["deck", "hand", "command", "rush", "battle", "power"] as const) expect(names(c.boardEditor!, HUMAN, zone)).toEqual(played.players[CPU][zone].map((x) => x.cardId));
    press(c, "play");
    const s = c.session!;
    expect(s.state.activePlayer).toBe(owner === HUMAN ? CPU : HUMAN);
    // In the app's own loop the CPU goes on with the turn it was given.
    if (owner === HUMAN) {
      const version = s.version;
      for (let i = 0; i < 600 && s.version === version; i++) c.tick();
      expect(s.version).toBeGreaterThan(version);
    }
    play(() => false);
    expect(s.over).toBe(true);
    c.leaveMatch();
    expect(c.boardEditor!.board).toBe(made);
  });

  it("starts an ordinary match as before after the editor was used", () => {
    const c = app();
    c.openBoardEditor();
    press(c, "play");
    c.leaveMatch();
    press(c, "leave");
    c.startMatch();
    expect(c.fromEditor).toBe(false);
    c.leaveMatch();
    expect(c.currentScreen).toBe("title");
  });
});
