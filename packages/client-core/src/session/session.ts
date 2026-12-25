// One human-vs-CPU match. Owns the GameState, turns legal actions into labelled
// options, runs CPU moves and records per-move timing and memory samples.
import type { CpuLevel, EngineApi, GameAction, GameState, PlayerId } from "../engineApi";
import { CPU, HUMAN } from "../engineApi";
import { describeAction, humanizeLogEntry, indexInstances, isDuplicateSelfHoldPayment, isReplacedByFusionPick, PLAYER_LABELS } from "../text/labels";
import { replayEvents, type ReplayEvent } from "./replay";
import type { Clock, LogSink, MemoryProbe, MemorySample } from "../platform/interfaces";

/** A normal turn takes well under 100 CPU moves; far more means the CPU is looping. */
const CPU_MOVES_PER_TURN_LIMIT = 400;

export type ActionOption = { label: string; action: GameAction };

export type MoveMetrics = {
  /** CPU moves performed. */
  moves: number;
  /** pickCpuAction time of the last CPU move (ms). */
  lastThinkMs: number;
  avgThinkMs: number;
  maxThinkMs: number;
  /** applyAction time of the last move (ms). */
  lastApplyMs: number;
  totalThinkMs: number;
  memory: MemorySample | null;
};

export type SessionOptions = {
  engine: EngineApi;
  humanDeck: string;
  cpuDeck: string;
  seed: number;
  cpuLevel: CpuLevel;
  /** Who takes the first turn (default player1, the human side). */
  firstPlayer?: PlayerId;
  /** Autoplay (measurement): the human side is played by the CPU at this level. */
  humanLevel?: CpuLevel;
  /** Card lists of custom decks; when set they replace the starter ids above. */
  humanCards?: GameState["definitions"][string][];
  cpuCards?: GameState["definitions"][string][];
  /** Names of those decks: the player's own, or the recipe the CPU drew (for the records and the result screen). */
  humanDeckName?: string;
  cpuDeckName?: string;
  clock: Clock;
  memory?: MemoryProbe;
  log?: LogSink;
  /** Formatted log lines kept in memory. */
  logLimit?: number;
  /** Sample memory every N CPU moves (sampling can be costly). */
  memoryEvery?: number;
  /** What each player is called on screen (default 「あなた」「CPU」). */
  labels?: Readonly<Record<PlayerId, string>>;
  /** Start from this board instead of creating a match (対人戦: the board the server sent). */
  initialState?: GameState;
};

export type StepResult = { ok: true; label: string } | { ok: false; error: string };

/** The board when a turn began (its start phase; turn 1 begins at the charge phase), for 巻き戻し. */
export type TurnStart = {
  turn: number;
  /** Whose turn it is. */
  player: PlayerId;
  state: GameState;
  /** How many of `actions` had been applied (null when the session has no action list: a shared board). */
  actions: number | null;
};

/** Turn starts kept for 巻き戻し (older ones are dropped). */
const TURN_STARTS_KEPT = 30;

export class GameSession {
  readonly engine: EngineApi;
  readonly options: SessionOptions;
  state: GameState;
  /** Formatted (Japanese) game log, oldest first. */
  readonly log: string[] = [];
  /** How many lines have been dropped from the front of `log` (it keeps the newest logLimit lines). */
  logDropped = 0;
  /** Replay steps not taken yet (takeReplay). */
  private readonly replayBuffer: ReplayEvent[] = [];
  private loggedEntries = 0;
  /** Turns ended in the logged entries (the next turn banner's number is this + 1). */
  private loggedTurnEnds = 0;
  /** The start phase heading held back until the turn banner after it (syncLog). */
  private heldStartPhase: string | null = null;
  readonly metrics: MoveMetrics = {
    moves: 0,
    lastThinkMs: 0,
    avgThinkMs: 0,
    maxThinkMs: 0,
    lastApplyMs: 0,
    totalThinkMs: 0,
    memory: null,
  };
  /** Bumped whenever the state changes, for renderers that diff by version. */
  version = 0;
  protected cachedOptions: { version: number; options: ActionOption[] } | null = null;
  lastError: string | null = null;
  /**
   * Every action applied since the match was created, in order: with the seed and the decks it replays
   * the whole match (app/gameRecord.ts). null after loadState (a shared board has no history from the start).
   */
  actions: GameAction[] | null = [];
  /**
   * The board at the start of each turn seen in this session, oldest first (巻き戻し in CPU games, a debugging aid:
   * rewindTurn). A shared board starts with the start of its turn when the share carried it; an older share
   * has none, so its turn cannot be rewound (unless the board is itself at the start phase).
   */
  private turnStarts: TurnStart[] = [];
  /** 巻き戻し was used: the match is no longer one game played through, so it is not recorded (2026-12-16). */
  rewound = false;

  constructor(options: SessionOptions) {
    this.engine = options.engine;
    this.options = options;
    this.state = this.withFusionPickers(
      options.initialState ??
      options.engine.createStarterGame({
        player1Starter: options.humanDeck,
        player2Starter: options.cpuDeck,
        player1Deck: options.humanCards,
        player2Deck: options.cpuCards,
        seed: options.seed,
        ...(options.firstPlayer ? { firstPlayer: options.firstPlayer } : {}),
      }),
    );
    this.syncLog();
    this.sampleMemory();
    if (!options.initialState) this.turnStarts.push(this.turnStartOf(this.state));
    if (!options.initialState) {
      options.log?.(`match start: ${options.humanDeck} vs ${options.cpuDeck} seed=${options.seed} cpu=Lv${options.cpuLevel}`);
    }
  }

  /** What each player is called on screen. */
  get labels(): Readonly<Record<PlayerId, string>> {
    return this.options.labels ?? PLAYER_LABELS;
  }

  get winner(): PlayerId | null {
    return this.state.winner;
  }

  /** The match is over (a winner, or 対人戦 ended by a resignation or time-out). */
  get over(): boolean {
    return !!this.state.winner;
  }

  /** The footer while the person waits: 「CPU の手番」. */
  waitingText(): string {
    return `${this.labels.player2} の手番`;
  }

  /** Whose input the match waits for ("remote": the other person, or the server, in 対人戦). */
  turnOwner(): "human" | "cpu" | "none" | "remote" {
    if (this.state.winner) return "none";
    if (this.engine.isCpuTurn(this.state, CPU)) return "cpu";
    if (this.options.humanLevel) return this.engine.getLegalActions(this.state).length > 0 ? "cpu" : "none";
    if (this.humanOptions().length > 0) return "human";
    // Engine has legal actions but none belongs to the human: let the CPU
    // policy resolve the step for whoever acts (keeps the match moving).
    return this.engine.getLegalActions(this.state).length > 0 ? "cpu" : "none";
  }

  humanOptions(): ActionOption[] {
    if (this.cachedOptions?.version === this.version) return this.cachedOptions.options;
    const index = indexInstances(this.state);
    const legal = this.state.winner
      ? []
      : [...this.engine.getLegalActions(this.state), ...(this.engine.getFusionPickActions?.(this.state) ?? [])];
    const options = legal
      // 「これをホールドして発動」は選ぶだけで発動する。同じ手の支払い経由の行は出さない（text/labels.ts）。
      // 合体の素材を選べるカードは、素材を選ぶ窓から出す（text/labels.ts isReplacedByFusionPick）。
      .filter(
        (a) =>
          (a as { playerId?: PlayerId }).playerId === HUMAN &&
          !isDuplicateSelfHoldPayment(this.state, a, legal) &&
          !isReplacedByFusionPick(a, legal, this.state),
      )
      .map((action) => ({ action, label: describeAction(this.state, action, index) }));
    this.cachedOptions = { version: this.version, options };
    return options;
  }

  chooseHuman(index: number): StepResult {
    const option = this.humanOptions()[index];
    if (!option) return { ok: false, error: "no_such_option" };
    const result = this.engine.applyAction(this.state, option.action);
    if (!result.ok) {
      this.lastError = this.engine.formatActionError(result.error);
      this.version++;
      return { ok: false, error: this.lastError };
    }
    this.commit(result.state, option.action);
    return { ok: true, label: option.label };
  }

  /**
   * Makes several of the human's moves in order (the picks of a check window, then its button): each one must be
   * among the human's options once the one before it is made. Stops at the first that is not.
   */
  chooseHumanActions(actions: readonly GameAction[]): StepResult | null {
    let last: StepResult | null = null;
    for (const action of actions) {
      const key = JSON.stringify(action);
      const index = this.humanOptions().findIndex((o) => JSON.stringify(o.action) === key);
      if (index < 0) return { ok: false, error: "選択できませんでした" };
      last = this.chooseHuman(index);
      if (!last.ok) break;
    }
    return last;
  }

  private turnMoves = { turn: -1, count: 0 };

  /**
   * Safety net against a CPU that repeats a cancelled procedure forever (the
   * game would hang on the device): after too many CPU moves in one turn,
   * take a legal action that moves the game on (end the phase, skip, pass).
   */
  private loopBreakAction(actor: PlayerId): GameAction | null {
    if (this.turnMoves.turn !== this.state.turn) this.turnMoves = { turn: this.state.turn, count: 0 };
    this.turnMoves.count++;
    if (this.turnMoves.count <= CPU_MOVES_PER_TURN_LIMIT) return null;
    const legal = this.engine.getLegalActions(this.state).filter((a) => (a as { playerId?: PlayerId }).playerId === actor);
    const rank = (a: GameAction) =>
      a.type === "end_phase" ? 0 : a.type.startsWith("skip_") ? 1 : a.type.startsWith("pass_") ? 2 : 3;
    const pick = [...legal].sort((a, b) => rank(a) - rank(b))[0];
    if (pick && rank(pick) < 3) {
      this.options.log?.(`cpu loop guard: ${this.turnMoves.count} moves in turn ${this.state.turn}, forcing ${pick.type}`);
      return pick;
    }
    return null;
  }

  /** Performs one CPU move (or an auto-resolved step). Timed with the injected clock. */
  cpuStep(): StepResult {
    if (this.state.winner) return { ok: false, error: "game_over" };
    const engine = this.engine;
    const actor = engine.isCpuTurn(this.state, CPU) ? CPU : engine.getActionPlayerId(this.state);
    const t0 = this.options.clock();
    let action =
      this.loopBreakAction(actor) ??
      engine.pickCpuAction(this.state, actor, actor === HUMAN && this.options.humanLevel ? this.options.humanLevel : this.options.cpuLevel) ??
      engine.pickCpuFallbackAction(this.state, actor);
    const t1 = this.options.clock();
    let result = action ? engine.applyAction(this.state, action) : null;
    if (!result || !result.ok) {
      const fallback = engine.pickCpuFallbackAction(this.state, actor);
      if (fallback) {
        action = fallback;
        result = engine.applyAction(this.state, fallback);
      }
    }
    if (!result || !result.ok) {
      // Last resort: first legal action of the actor that applies.
      for (const candidate of engine.getLegalActions(this.state)) {
        const r = engine.applyAction(this.state, candidate);
        if (r.ok) {
          action = candidate;
          result = r;
          break;
        }
      }
    }
    const t2 = this.options.clock();
    if (!action || !result || !result.ok) {
      this.lastError = "CPU が行動できません";
      return { ok: false, error: this.lastError };
    }
    const label = describeAction(this.state, action);
    const think = t1 - t0;
    const m = this.metrics;
    if (actor === HUMAN && this.options.humanLevel) {
      // Autoplay: only the CPU side's thinking is measured.
      this.commit(result.state, action);
      return { ok: true, label: `${this.labels[actor]}: ${label}` };
    }
    m.moves++;
    m.lastThinkMs = think;
    m.lastApplyMs = t2 - t1;
    m.totalThinkMs += think;
    m.avgThinkMs = m.totalThinkMs / m.moves;
    m.maxThinkMs = Math.max(m.maxThinkMs, think);
    this.commit(result.state, action);
    if (m.moves % (this.options.memoryEvery ?? 10) === 0 || this.state.winner) this.sampleMemory();
    this.options.log?.(
      `cpu move=${m.moves} actor=${actor} think=${think.toFixed(1)}ms apply=${m.lastApplyMs.toFixed(1)}ms ` +
        `${m.memory ? `mem=${m.memory.label}` : ""} ${action.type}`,
    );
    return { ok: true, label: `${this.labels[actor]}: ${label}` };
  }

  /**
   * The person picks 合体 materials when a card's effect brings out a fusion unit and the materials fit
   * two or more ways (engine GameState.fusionPickPlayers; 2026-12-16 「効果の合体でも出す」). Only the person's
   * side in a CPU match: the CPU and autoplay (humanLevel) keep picking automatically. 対人戦 (RemoteSession) takes
   * the server's board, where both players pick (engine match.ts, 2026-12-16 「対人戦にも入れて」).
   */
  protected withFusionPickers(state: GameState): GameState {
    if (this.options.humanLevel) {
      if (!state.fusionPickPlayers) return state;
      const { fusionPickPlayers: _drop, ...rest } = state;
      return rest as GameState;
    }
    return state.fusionPickPlayers?.length === 1 && state.fusionPickPlayers[0] === HUMAN ? state : { ...state, fusionPickPlayers: [HUMAN] };
  }

  /**
   * Continues from another match's state (a shared board): the log is rebuilt
   * from the loaded state's entries and the CPU timings start over.
   */
  loadState(next: GameState, turnStart?: GameState): void {
    this.state = this.withFusionPickers(next);
    this.actions = null;
    // The start of the loaded turn when the share carried it (shares made from 2026-12-16). An older share has
    // none: its turn is not rewound (2026-12-16: an error message, nothing changes), unless it is at the start phase.
    const start =
      turnStart && turnStart.turn === next.turn && turnStart.activePlayer === next.activePlayer
        ? this.withFusionPickers(turnStart)
        : next.phase === "start"
          ? this.state
          : null;
    this.turnStarts = start ? [this.turnStartOf(start)] : [];
    this.lastError = null;
    this.version++;
    this.cachedOptions = null;
    this.logDropped += this.log.length;
    this.log.length = 0;
    this.loggedEntries = 0;
    this.resetTurnCount(next);
    this.turnMoves = { turn: -1, count: 0 };
    this.syncLog();
  }

  /**
   * The turns counted before the log's first entry. A board made with the board editor (app/boardDraft.ts) starts at any turn with an
   * empty log: the banners then count on from its turn, and its own turn gets one.
   */
  private resetTurnCount(state: GameState): void {
    const ends = state.log.filter((entry) => /^player[12]\|end_turn$/.test(entry)).length;
    this.loggedTurnEnds = state.log[0] === "game_created" ? 0 : Math.max(0, state.turn - 1 - ends);
    if (state.log.length === 0) this.log.push(turnBanner(state.turn, state.activePlayer, this.labels));
  }

  private turnStartOf(state: GameState): TurnStart {
    return { turn: state.turn, player: state.activePlayer, state, actions: this.actions ? this.actions.length : null };
  }

  /** The start of the turn being played now (null when the session never saw it start). */
  currentTurnStart(): TurnStart | null {
    const last = this.turnStarts[this.turnStarts.length - 1];
    return last && last.turn === this.state.turn ? last : null;
  }

  /**
   * Where 巻き戻し goes: the start phase of the turn being played. In the CPU's turn, the start of the
   * person's turn before it (back at the CPU's own start, the CPU would only make the same moves again);
   * a shared board loaded in the CPU's turn has only that turn's start. Null after the match ended, and when the
   * session never saw that turn start (a board from an older share).
   */
  rewindTarget(): TurnStart | null {
    if (this.state.winner) return null;
    const current = this.currentTurnStart();
    if (this.state.activePlayer === HUMAN) return current;
    for (let i = this.turnStarts.length - 1; i >= 0; i--) {
      const start = this.turnStarts[i]!;
      if (start.player === HUMAN && start.turn < this.state.turn) return start;
    }
    return current;
  }

  /**
   * 巻き戻し: back to rewindTarget's board, the same deck order and the same random state, so the same moves
   * play out the same (a debugging aid, 2026-12-16). The match is then not recorded (rewound). Returns the turn
   * it went back to, or null when there is nowhere to go.
   */
  rewindTurn(): number | null {
    const target = this.rewindTarget();
    if (!target) return null;
    const index = this.turnStarts.indexOf(target);
    this.turnStarts = this.turnStarts.slice(0, index + 1);
    if (this.actions) {
      if (target.actions === null) this.actions = null;
      else this.actions.length = target.actions;
    }
    this.rewound = true;
    this.state = target.state;
    this.lastError = null;
    this.version++;
    this.cachedOptions = null;
    this.logDropped += this.log.length;
    this.log.length = 0;
    this.loggedEntries = 0;
    this.resetTurnCount(target.state);
    this.heldStartPhase = null;
    this.turnMoves = { turn: -1, count: 0 };
    this.replayBuffer.length = 0;
    this.syncLog();
    this.note(`↩ ${rewoundTo(target.state)}に戻しました`);
    return target.turn;
  }

  /** `mover`: who made the move, when `action` does not say (a poll in 対人戦). */
  protected commit(next: GameState, action: GameAction | null, mover?: PlayerId): void {
    if (action) this.actions?.push(action);
    const prev = this.state;
    const added = next.log.slice(this.loggedEntries);
    this.state = next;
    if (next.turn !== prev.turn) {
      this.turnStarts.push(this.turnStartOf(next));
      if (this.turnStarts.length > TURN_STARTS_KEPT) this.turnStarts.splice(0, this.turnStarts.length - TURN_STARTS_KEPT);
    }
    if (added.length) {
      this.replayBuffer.push(...replayEvents(this.engine, prev, next, added, this.labels, action?.playerId ?? mover));
      // Nobody takes them on a screen without the replay (Vita, tests): keep only the newest.
      if (this.replayBuffer.length > 16) this.replayBuffer.splice(0, this.replayBuffer.length - 16);
    }
    this.lastError = null;
    this.version++;
    this.syncLog();
    if (next.winner) {
      this.options.log?.(
        `match end: winner=${next.winner} turn=${next.turn} cpuMoves=${this.metrics.moves} ` +
          `avgThink=${this.metrics.avgThinkMs.toFixed(1)}ms maxThink=${this.metrics.maxThinkMs.toFixed(1)}ms`,
      );
    }
  }

  /** The steps to replay for the moves since the last call (the screen plays them one by one). */
  takeReplay(): ReplayEvent[] {
    return this.replayBuffer.splice(0);
  }

  /** Adds a line of the client's own to the match log (not part of the game state, so a shared board does not carry it). */
  note(text: string): void {
    this.log.push(text);
    this.trimLog();
    this.version++;
  }

  protected syncLog(): void {
    const entries = this.state.log;
    for (let i = this.loggedEntries; i < entries.length; i++) {
      const entry = entries[i]!;
      const formatted = this.engine.formatGameLog(entry, this.state.definitions, this.labels);
      const text = formatted ? humanizeLogEntry(formatted, this.state, this.labels) : null;
      // The engine logs the move to the next turn's start phase just before end_turn:
      // that heading goes after the turn banner, so it reads as the new turn's.
      if (entry === "phase:end->start" && entries[i + 1]?.endsWith("|end_turn")) {
        this.heldStartPhase = text;
        continue;
      }
      if (text) this.log.push(text);
      // Who plays now stands out: a banner when the game starts and whenever the turn passes.
      if (entry === "game_created") this.log.push(turnBanner(1, this.state.firstPlayer, this.labels));
      const ended = /^(player[12])\|end_turn$/.exec(entry);
      if (ended) {
        this.loggedTurnEnds++;
        this.log.push(turnBanner(this.loggedTurnEnds + 1, this.nextTurnPlayer(entries, i, ended[1] as PlayerId), this.labels));
        if (this.heldStartPhase) this.log.push(this.heldStartPhase);
      }
      this.heldStartPhase = null;
    }
    this.loggedEntries = entries.length;
    this.trimLog();
  }

  /**
   * Who plays the turn after the end_turn at `index`: the player of the next entry (the new turn's
   * start phase), or the active player when it is the newest entry. Usually the other player,
   * but RS-484【ハリーアップ！】 gives a player another turn.
   */
  private nextTurnPlayer(entries: readonly string[], index: number, ended: PlayerId): PlayerId {
    if (index === entries.length - 1) return this.state.activePlayer;
    for (let j = index + 1; j < entries.length; j++) {
      const who = /^(player[12])\|/.exec(entries[j]!);
      if (who) return who[1] as PlayerId;
    }
    return ended === "player1" ? "player2" : "player1";
  }

  /** Keeps the newest logLimit lines. */
  private trimLog(): void {
    const limit = this.options.logLimit ?? 1000;
    if (this.log.length <= limit) return;
    const drop = this.log.length - limit;
    this.log.splice(0, drop);
    this.logDropped += drop;
  }

  sampleMemory(): void {
    const sample = this.options.memory?.sample(this.state) ?? null;
    if (sample) this.metrics.memory = sample;
  }
}

/** Where 巻き戻し went: a turn's start phase, or the board as it was made (a board from the board editor starts part-way through a turn). */
export function rewoundTo(state: GameState): string {
  return state.phase === "start" || state.log.length > 0 ? `ターン${state.turn}のスタートフェイズ` : "作った盤面";
}

/** 「━━ ターン5：CPUのターン ━━」, the line that marks a new turn player in the log. */
export function turnBanner(turn: number, player: PlayerId, labels: Readonly<Record<PlayerId, string>> = PLAYER_LABELS): string {
  return `━━ ターン${turn}：${labels[player] ?? player}のターン ━━`;
}
