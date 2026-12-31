export type CpuLevel = 1 | 2 | 3 | 4 | 5 | 6 | 7;

export const CPU_LEVELS: CpuLevel[] = [1, 2, 3, 4, 5, 6, 7];

export type CpuLevelConfig = {
  enableSearch: boolean;
  maxCandidates: number;
  maxResponseDepth: number;
  /** 1=手応答のみ、2+=相手の次手まで読む negamax 深さ */
  searchPly: number;
  /** ルートの上位何手を、相手の次のターンの終わりまで進めて評価し直すか（0で行わない）。 */
  rolloutTopK?: number;
  /** チャージ・ラッシュ・バトル進入の決定を先まで進めて比べる試行回数（0／省略で行わない）。 */
  planSamples?: number;
  planPhases?: Array<"charge" | "rush" | "entry">;
  planTurns?: number;
  planChargeTop?: number;
  planMaxSteps?: number;
  comboOrder?: number;
  /** 山札がこの枚数以下で相手より少ないとき、追加ドローをしない（山札切れの負けを遅らせる）。 */
  deckGuard?: number;
  /** チャージの先読みで、デッキの中身から決めた方針（パワーの上限・最初のコマンド）を守る。 */
  deckAwareCharge?: boolean;
  /** 切り札（合体ユニット）とその素材を、最後の 1 枚までチャージしない（ai/level1.ts guardKeyCharges）。 */
  keyCardGuard?: boolean;
  /** 仕上げの計画（ai/level1.ts conserveForFinisher）。相手のダメージが「7 −仕上げの点数」に届くまで、切り札の部品をバトルエリアに出さない。 */
  finisherPlan?: boolean;
  /** 盤面の評価に、同梱の価値ネットワーク（ai/weights）の評価をこの倍率で足す（0／省略で手書きの評価だけ）。 */
  valueNetBlend?: number;
  /** 足す価値ネットワーク。"v1" = weights/valueNetV1.ts（既定）、"v2" = weights/valueNetV2.ts（カードの埋め込みつき）。 */
  valueNet?: "v1" | "v2";
  /** 読みの前に相手の手札を山札と混ぜて配り直す（相手の手札を覗かない）。 */
  hideOpponentHand?: boolean;
  /** 自分のラッシュ・バトルフェイズの決定を、候補ごとにターンの終わりまで指し進めて比べる（1 回の決定で指し進める手の数の上限。0／省略で行わない）。 */
  turnPlanSteps?: number;
  /** バトルフェイズで、出ても何もできない（何も起きない）ユニットをバトルエリアに出さない（ai/idleEntry.ts）。 */
  skipIdleEntry?: boolean;
  /** 深い読みの試作（自己対戦の教師用、遅い。Lv6 には入れていない）: ターン単位の読みを、相手の次のターンまで・手札を配り直して読む深い読みにする（ai/simulation.ts DeepPlan）。 */
  deepPlan?: { samples: number; candidates: number; steps: number; charge?: boolean; opponentNoSearch?: boolean; heuristicInside?: boolean; narrow?: boolean; chargeOnly?: boolean; budget?: number; workBudget?: number };
  /**
   * 迷う場面だけ深く読む（Lv7 の試し、ai/simulation.ts CloseDeepPlan）: ターン単位の読みの一番と二番の点の差が margin 未満なら、
   * 上位 top 手を深い読みで比べ直す。
   */
  closeDeep?: { samples: number; steps: number; margin: number; top: number; opponentNoSearch?: boolean; heuristicInside?: boolean };
  /** 方策ネットワーク（深い読みの手を真似たもの、ai/simulation.ts PolicyPlan）をターン単位の読みの決定とチャージで使う。 */
  policyPlan?: { candidates: number; mode: "pick" | "bonus" | "prior"; weight?: number; top?: number };
  /** 「このターンに勝てるか」を先に探す（ai/lethal.ts）。null／省略で行わない。 */
  lethal?: { work: number; minDamage: number; checks: number; minWin: number } | null;
};

let overrides: Partial<Record<CpuLevel, Partial<CpuLevelConfig>>> = {};
/** 対戦台（scripts/cpu-arena.ts）でレベルの設定を試しに変える。 */
export function setCpuLevelOverrides(next: Partial<Record<CpuLevel, Partial<CpuLevelConfig>>>): void {
  overrides = next;
}

const LEVEL_CONFIG: Record<CpuLevel, CpuLevelConfig> = {
  1: { enableSearch: false, maxCandidates: 0, maxResponseDepth: 0, searchPly: 0 },
  // comboOrder: バトルフェイズで NC が成立する並べ方を先に読んで出す。deckGuard: 山札が少なく相手より先に尽きそうなら追加ドローをしない。
  2: { enableSearch: true, maxCandidates: 28, maxResponseDepth: 10, searchPly: 1, comboOrder: 2, deckGuard: 10 },
  // Lv3 以上はチャージの判断を、探索なしの CPU で相手の次のターンの終わりまで進めて比べる。
  // 探索の広さ・深さだけを増やした以前の Lv3〜5 は、Lv2 と同じ手しか選ばなかった（2026-10-20 scripts/cpu-arena.ts、
  // 340 局面で差 0）。対 旧Lv2（comboOrder・deckGuard なし、各 400 局、席入れ替え、2026-10-20）:
  // Lv2 57.3%、Lv4 61.3%、Lv5 62.3%。バトル進入の先読み（"entry"）は効果が見えなかったので外した。
  // deckAwareCharge: デッキの一番重いカードの必要パワーに届いたら先読みしない等（ai/deckProfile.ts）。先読みが逆効果だった
  // XG1-C・ライダーEXP1-C などで勝ち数が戻り（32 局で 7→12・10→17）、全体では同等で考える時間が 3 割減（2026-10-21）。
  3: { enableSearch: true, maxCandidates: 44, maxResponseDepth: 14, searchPly: 1, planSamples: 1, planPhases: ["charge"], planChargeTop: 2, comboOrder: 2, deckGuard: 10, deckAwareCharge: true },
  4: { enableSearch: true, maxCandidates: 56, maxResponseDepth: 20, searchPly: 2, planSamples: 1, planPhases: ["charge"], comboOrder: 2, deckGuard: 10, deckAwareCharge: true },
  // hideOpponentHand: 読みの前に相手の手札を山札と混ぜて配り直し、相手の手札を覗かない（強さは同等、1,104 局で 50.1%）。
  // turnPlanSteps: ラッシュ・バトルフェイズの決定を、候補ごとに自分のターンの終わりまで指し進めて比べる（ターン単位の読み）。
  // 前の Lv5 に、同デッキ 1,840 試合で 57.4%・違うデッキ 1,104 試合で 55.8%。1 手の平均の思考は約 20 ms → 約 40 ms（2026-10-23）。
  // skipIdleEntry: 出ても何もできない（アタック・ストライク・効果のどれも無い、負けるアタックしか無い）ユニットをバトルエリアに出さない。
  // NC の並べ方の先出しと、あとから出すユニットにできることが増える先出し（コンビネーション等）は残す。何もしない進入 -36%、
  // skipIdleEntry なしに同デッキ戦でスターター 58.0%（368 試合）・共有デッキ 50.3%（736 試合。先出しを残す前は 42.7%）（2026-11-10）。
  5: { enableSearch: true, maxCandidates: 64, maxResponseDepth: 28, searchPly: 2, planSamples: 2, planPhases: ["charge"], comboOrder: 2, deckGuard: 10, deckAwareCharge: true, keyCardGuard: true, valueNetBlend: 0.5, hideOpponentHand: true, turnPlanSteps: 60, skipIdleEntry: true },
  // Lv6 = Lv5 の読み＋カードの埋め込みつきの価値ネットワーク（weights/valueNetV2.ts。見えているカードの ID をゾーンごとに覚えたもの）。
  // 同梱 v9r の Lv5 に、各 2 seed: スターター 46.4%（1,840 局）・利用者のデッキ（記録・共有）55.4%（3,680 局）・
  // 学習に使っていない大会デッキ 51.5%（1,840 局）。1 手の平均の思考は約 1 割増え約 20 ms（2026-12-06、ユーザーの判断で Lv6 として追加）。
  // 2026-12-16 重みを v14m に替えた（利用者のデッキが 32→186 個に増えたので、今の Lv6 の自己対戦 10 万局 run16 を足して学び直し）。
  // 前の Lv6（v12m）に: 利用者のデッキ 51.7%（6 seed・5,504 局、±1.3%）、大会デッキ 49.6%・スターター 49.3%（各 1,840 局）、思考時間は同じ。
  // 2026-12-18 重みを v16d2 に替えた（深い読みの 2 ターン先の勝つ確率を教師にした蒸留データを足して学び直し。v14m に 51.8%、Lv5 に 51.0%）。
  6: { enableSearch: true, maxCandidates: 64, maxResponseDepth: 28, searchPly: 2, planSamples: 2, planPhases: ["charge"], comboOrder: 2, deckGuard: 10, deckAwareCharge: true, keyCardGuard: true, valueNetBlend: 0.5, valueNet: "v2", hideOpponentHand: true, turnPlanSteps: 60, skipIdleEntry: true },
  // Lv7 = Lv6 ＋ チャージの決定だけ深い読み（相手の次のターンの終わりまで、相手の手札を 2 回配り直して読む。ai/simulation.ts DeepPlan.chargeOnly）。
  // 深い読みの切り分けで、Lv6 との差のほとんどがチャージの決定から来ていた（全部深く読む 56.8%・チャージを外すと 52.3%、2026-12-19）。
  // Lv6 に各 2 seed で 55.0%（5,510 局、±1.3%）、思考は約 2.3 倍（2026-12-20）。1 回の決定でエンジンが計算する回数は 1,500 回まで（workBudget）。上限 1,500 で Lv6 に 54.3%、3,000 で 54.7%（各 5,520 局、差は誤差の内）、1 秒を超える手は 1,500 の方が約半分（Mac で 1 局 0.7 回 / 1.3 回）、思考は Lv6 の約 1.6 倍 / 1.85 倍で、20 秒を超える手はどちらも 0（2026-12-21）。
  // 超えたら Lv6 と同じチャージの決め方に戻す（上限なしでは Mac でも 1 手 20 秒以上が約 100 試合に 1 回あった）。
  // 2026-12-31 「このターンに勝てるか」の探索（ai/lethal.ts）を足した。コンボのパズル 113 問で 65 問 → 108 問、足す前の Lv7 に同じデッキで 52.8%（792 局、±1.1%）。
  // 相手のダメージが 4 以上のときだけ探す（配り替えない 80 局では、勝てるターンは全部 4 以上だった）。
  7: { enableSearch: true, maxCandidates: 64, maxResponseDepth: 28, searchPly: 2, planSamples: 2, planPhases: ["charge"], comboOrder: 2, deckGuard: 10, deckAwareCharge: true, keyCardGuard: true, valueNetBlend: 0.5, valueNet: "v2", hideOpponentHand: true, turnPlanSteps: 60, skipIdleEntry: true, deepPlan: { samples: 2, candidates: 16, steps: 200, charge: true, chargeOnly: true, workBudget: 1500 }, lethal: { work: 1200, minDamage: 4, checks: 5, minWin: 0.6 } },
};

export function getCpuLevelConfig(level: CpuLevel): CpuLevelConfig {
  const extra = overrides[level];
  return extra ? { ...LEVEL_CONFIG[level], ...extra } : LEVEL_CONFIG[level];
}
