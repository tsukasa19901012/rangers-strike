/**
 * 1つの効果で複数枚（体）を選ぶのに、2026-12-24 まで画面が1枚ずつだったカードの盤面（実在のカードだけ）。
 *
 * どれも、選ぶ窓が開く直前の盤面。`openMultiPick` が合法手だけで窓が開くまで進める。client-core の
 * app/multiPickTargets.test.ts（チェック式の窓で選ぶ）が使う。
 */
import { getActionPlayerId, getLegalActions } from "../core/legalActions";
import { applyAction } from "../core/applyAction";
import { base } from "../sweep/rushBoard";
import type { GameAction } from "../types/actions";
import type { CardInstance, GameState, PlayerState } from "../types/game";

type Zones = Partial<Pick<PlayerState, "hand" | "rush" | "battle" | "command" | "power" | "discard" | "deck" | "operation" | "damage">>;

export type MultiPickBoard = {
  id: string;
  name: string;
  /** 選ぶ窓の effectId。 */
  effectId: string;
  /** 選べる枚数の上限（文面どおり）。盤面では、どれも候補のほうが多い。好きな数なら undefined。 */
  limit?: number;
  /** ちょうど limit 枚選ぶ（途中では確定できない）。 */
  exact?: boolean;
  state: () => GameState;
};

let seq = 0;
const c = (cardId: string, extra: Partial<CardInstance> = {}): CardInstance => ({ instanceId: `${cardId}-${900 + seq++}`, cardId, ...extra });
const cs = (...ids: string[]) => ids.map((id) => c(id));
const held = (...ids: string[]) => ids.map((id) => c(id, { commandHeld: true }));
const up = (...ids: string[]) => ids.map((id) => c(id, { faceDown: false }));
const down = (n: number) => Array.from({ length: n }, () => c("RS-048", { faceDown: true }));

const DECK = ["RS-048", "RS-059", "RS-164", "RS-099", "RS-341", "RS-040", "RS-161", "RS-055", "RS-632", "RS-082"];
/** 1枚ずつカテゴリの違う、何も起きないカードのコマンド（リリース状態）。 */
const COMMANDS = ["RS-164", "RS-059", "RS-048", "RS-632", "RS-298"];
const POWER = ["RS-048", "RS-059", "RS-164", "RS-099", "RS-341", "RS-040", "RS-161", "RS-163"];

function board(phase: GameState["phase"], me: Zones, foe: Zones = {}): GameState {
  const side = (p: PlayerState, z: Zones): PlayerState => ({
    ...p,
    hand: [],
    rush: [],
    battle: [],
    command: cs(...COMMANDS).map((x) => ({ ...x, commandHeld: false })),
    power: up(...POWER),
    discard: [],
    operation: [],
    exile: [],
    damage: 0,
    deck: cs(...DECK, ...DECK),
    hasChargedThisTurn: true,
    ...z,
  });
  return {
    ...base,
    turn: 5,
    phase,
    activePlayer: "player1",
    log: [],
    players: { player1: side(base.players.player1, me), player2: side(base.players.player2, foe) },
  };
}

/** ビークルに乗せた組（RC はライドオフしたときに発動する）。 */
const ridden = (rider: string): CardInstance[] => {
  const vehicle = c("RK-045");
  return [vehicle, c(rider, { mountedOnInstanceId: vehicle.instanceId })];
};
/** BP の小さい S ユニット（敵軍に並べる）。 */
const SMALL = ["RS-048", "RS-341", "RS-055", "RS-321"];

export const MULTI_PICK_BOARDS: MultiPickBoard[] = [
  { id: "XG6-004", name: "フルブラスト・アクション", effectId: "xg6004_full_blast", limit: 6, state: () => board("rush", { hand: cs("XG6-004", "RS-073") }) },
  {
    id: "XG6-010",
    name: "グレートタイタン",
    effectId: "xg6010_titan_nova",
    limit: 2,
    state: () => board("battle", { rush: cs("XG6-010"), power: up("RS-073", "RS-112", "RS-166", "RS-048", "RS-059", "RS-164", "RS-099") }),
  },
  {
    id: "XG6-046",
    name: "仮面ライダーディエンドCF",
    effectId: "xg6046_gekijouban",
    state: () => board("rush", { hand: cs("XG6-046"), deck: cs("XG3-072", "RS-048", "XG4-084", "RK-153", "XG4-085", "RS-059", "RK-329", "RS-164", ...DECK) }),
  },
  {
    id: "XG6-049",
    name: "仮面ライダーオーガ",
    effectId: "xg6049_orphnoch_target",
    state: () => board("battle", { rush: cs("XG6-049"), hand: cs("RS-632"), command: cs("RS-164", "RS-059") }, { battle: cs("RS-048", "RS-341", "RS-099", "RS-161"), command: cs("RS-164") }),
  },
  {
    id: "XG6-050",
    name: "仮面ライダーグレイブ",
    effectId: "xg6050_try_pick",
    limit: 3,
    state: () => board("battle", { battle: cs("RS-048"), rush: cs("XG6-050"), hand: cs("RS-632", "RS-161", "RS-059", "RS-099", "RS-164") }, { hand: cs("RS-048", "RS-341", "RS-055", "RS-040") }),
  },
  {
    id: "XG6-056",
    name: "仮面ライダーオーズ・ガタキリバコンボ",
    effectId: "xg6056_scythe",
    limit: 2,
    state: () => board("battle", { rush: ridden("XG6-056") }, { battle: cs(...SMALL, "RS-161") }),
  },
  { id: "XG7-051", name: "仮面ライダーオーズ・ラトラーターコンボ", effectId: "xg7051_lion", state: () => board("rush", { hand: cs("XG7-051"), discard: cs(...SMALL, "RS-161") }, { discard: cs(...SMALL, "RS-099", "RS-059") }) },
  {
    id: "XG7-068",
    name: "宇宙刑事シャリバン×ギャバン×シャイダー",
    effectId: "xg7068_jouchaku",
    limit: 3,
    exact: true,
    state: () => board("rush", { power: up("XG7-068", ...POWER), command: cs("PK-011", "RK-021", "RK-010", "RK-006", "RS-164") }),
  },
  {
    id: "RS-612",
    name: "スカイエース",
    effectId: "rs612_sky_container_command",
    state: () => board("rush", { hand: cs("RS-612"), rush: cs("RS-048"), command: cs("RS-164", "RS-632", "RS-091", "RS-298"), deck: cs("RS-298", "RS-321", "XG2-096", "XG2-098", ...DECK) }),
  },
  {
    id: "RS-612",
    name: "スカイエース",
    effectId: "rs612_sky_container_deck",
    limit: 2,
    state: () => skyDeck(),
  },
  { id: "SM-001", name: "3人の宇宙刑事", effectId: "sm001_space_sheriffs", limit: 3, state: () => board("rush", { hand: cs("SM-001"), deck: cs("RM-018", "RM-025", "XG1-083", "XG2-083", "XG4-094", "XG7-068", ...DECK) }) },
  {
    id: "SR-007",
    name: "大神龍",
    effectId: "sr007_plasma_destroy",
    state: () => ({ ...board("battle", { rush: cs("SR-007"), battle: cs(...SMALL) }, { rush: cs("RS-048") }), activePlayer: "player2" as const }),
  },
  { id: "XG1-079", name: "アビスラッシャー", effectId: "xg1_079_high_pressure", state: () => board("battle", { rush: cs("XG1-079") }, { battle: cs(...SMALL, "RS-161", "RS-632") }) },
  {
    id: "XG1-097",
    name: "ビーファイターアゲハ",
    effectId: "xg1_097_bloom_cannon",
    limit: 3,
    state: () => board("battle", { battle: cs("RK-219", "XG2-096", "RK-219"), rush: cs("XG1-097") }, { battle: cs(...SMALL, "RS-059", "RS-161"), rush: cs("RS-298") }),
  },
  {
    id: "XG5-030",
    name: "ゲキゴリラ",
    effectId: "xg5_030_gorigori",
    limit: 3,
    state: () => board("rush", { hand: cs("XG5-030"), rush: cs("RS-099") }, { battle: cs("RS-048", "RS-341"), rush: cs("RS-059"), power: [...down(3), ...up("RS-048", "RS-164")], damage: 3 }),
  },
  {
    id: "XG5-038",
    name: "ゴセイピンク",
    effectId: "xg5_038_skyick",
    limit: 2,
    state: () => board("battle", { battle: held("XG1-007", "XG1-021", "XG2-043"), rush: [...cs("XG5-038"), ...held("XG1-025")], hand: cs("RS-048") }),
  },
  { id: "XG5-047", name: "キューユソウル", effectId: "xg5_047_kyuyu_soul", limit: 3, state: () => board("rush", { hand: cs("XG5-047"), power: [...up("RS-048", "RS-059", "RS-164"), ...down(5)], damage: 5 }) },
  {
    id: "XG3-027",
    name: "スティラコサウルス",
    effectId: "xg3027_fireball",
    limit: 3,
    state: () => board("rush", { hand: cs("XG3-027"), command: cs("RS-164", "RS-055", "RS-059", "RS-632"), rush: cs("XG3-023") }, { battle: cs(...SMALL, "RS-161", "RS-632") }),
  },
  {
    id: "RK-080",
    name: "超変身",
    effectId: "rider_pass_material",
    limit: 4,
    exact: true,
    state: () => {
      const stackedCards = cs("SK-004", "XG4-052", "RK-029", "RK-102", "RK-103", "XG2-073");
      return board("rush", { rush: cs("RK-104"), operation: [c("RK-080", { stackedCards })] });
    },
  },
  {
    id: "RS-435",
    name: "アレ",
    effectId: "rs435_are_leave_destroy",
    limit: 3,
    exact: true,
    state: () => board("rush", { hand: cs("RK-022"), rush: cs("RS-048", "RS-341"), battle: cs("RS-161", "RS-632", "RS-059"), operation: [c("RS-435", { stackedCards: cs("RS-099", "RS-101", "RS-464") })] }),
  },
  {
    id: "RK-054",
    name: "仮面ライダーガタックRF",
    effectId: "rk054_rider_cutting_first",
    limit: 2,
    exact: true,
    state: () => board("rush", { hand: cs("RK-054"), rush: cs("RK-053") }, { battle: cs("RS-040", "RS-161", "RS-163", "RS-048", "RS-632", "RS-059") }),
  },
  {
    id: "XG1-058",
    name: "ウルフアンデッド",
    effectId: "xg1_058_werewolf",
    limit: 2,
    exact: true,
    state: () => board("battle", { rush: ridden("XG1-058") }, { battle: held("RS-040", "RS-048", "RS-164", "RS-632") }),
  },
  { id: "XG3-017", name: "猛獣使いオルグ", effectId: "xg3017_whip", limit: 2, exact: true, state: () => board("battle", { rush: cs("XG3-017", "RK-035") }, { battle: cs("RK-034", "RK-119", "RK-039") }) },
  {
    id: "XG5-093",
    name: "ダブルブラザーパワー",
    effectId: "xg5_093_first",
    limit: 2,
    exact: true,
    state: () => board("rush", { hand: cs("XG5-093"), rush: cs("RM-033", "RM-044", "RS-188"), battle: cs("RM-045") }, { battle: cs("RS-161", "RS-632", "RK-034") }),
  },
];

/** RS-612【スカイコンテナ】の2つ目の窓: コマンドを2枚捨札にして、山札のカードを選ぶ。 */
function skyDeck(): GameState {
  const first = MULTI_PICK_BOARDS.find((b) => b.effectId === "rs612_sky_container_command")!;
  let s = openMultiPick(first)!;
  for (let i = 0; i < 2; i++) s = step(s, getLegalActions(s).find((a) => a.type === "resolve_effect_choice" && !a.instanceId.startsWith("__"))!);
  return step(s, getLegalActions(s).find((a) => a.type === "confirm_effect_choice")!);
}

function step(s: GameState, a: GameAction): GameState {
  const r = applyAction(s, a);
  if (!r.ok) throw new Error(`${a.type}: ${r.error}`);
  return r.state!;
}

const WALK = /^(rush|play_operation|initiate_command_payment|resolve_command_payment|begin_zord_setup|resolve_zord_setup|self_rush_from_zone|move_to_battle|resolve_ride_off_choice|activate_resident_operation|resolve_effect_choice|confirm_effect_choice|end_phase|pick_fusion_materials)$/;

/** 選ぶ窓（player1 が選ぶ）が開くまで、合法手だけで進めた盤面。開かなければ null。 */
export function openMultiPick(b: MultiPickBoard): GameState | null {
  let level: GameState[] = [b.state()];
  for (let depth = 0; depth < 9 && level.length > 0; depth++) {
    const next: GameState[] = [];
    for (const s of level) {
      if (s.pendingEffectChoice?.effectId === b.effectId && s.pendingEffectChoice.playerId === "player1") return s;
      const actor = getActionPlayerId(s);
      const mine = getLegalActions(s).filter((a) => a.playerId === actor && WALK.test(a.type));
      // 対象のカードを使う手を先に。なければ（ターンを始める SR-007 など）進める手。
      const about = mine.filter((a) => JSON.stringify(a).includes(`"${b.id}-`));
      const pool = s.pendingEffectChoice || s.pendingCommandPayment || s.pendingZordSetup || about.length === 0 ? mine : about;
      for (const a of pool.slice(0, 8)) {
        const r = applyAction(s, a);
        if (r.ok && r.state) next.push(r.state);
      }
    }
    level = next.slice(0, 60);
  }
  return null;
}
