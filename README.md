# レンジャーズストライク（Rangers Strike）

カードゲーム「レンジャーズストライク」（レジェンド 1〜9 弾、ライダー系、クロスギャザー等）の対戦シミュレーターです。
カードデータ・ルールエンジン・UI を npm workspaces + Turborepo のモノレポで管理しています。

- **プレイ形式:** 1 人 vs CPU（CPU レベル Lv1〜Lv7）
- **対応カード:** フルプレイアブル **1,832 枚**（コア 1,052 枚 + promoted 780 枚。コマンダーカードは対象外）
- **UI:** [PocketJS](https://github.com/pocket-stack/pocketjs)（Solid）で書いたブラウザ版と PS Vita 版。ゲーム進行は共有パッケージ `packages/client-core` にまとめ、各アプリは描画と入力だけを持ちます
- Next.js 版（`apps/web`）は旧版で、削除予定です。新しい機能は PocketJS 版に入れます

## リポジトリ構成

```
rangers-strike/
├── apps/
│   ├── web-pocket/     # ブラウザ版（PocketJS）。Web の本番はこちら
│   ├── vita/           # PS Vita 版（PocketJS）。PocketJS ツールチェーンもここに置く
│   └── web/            # 旧 Next.js 版（削除予定）
├── packages/
│   ├── cards/          # カード定義・生成カタログ・DSL・スターターデッキ・デッキ構築ルール
│   ├── engine/         # ルールエンジン（状態・合法手・アクション適用）と CPU AI
│   └── client-core/    # 画面に依存しないクライアント層（試合進行・表示モデル・入力・保存）
├── docs/               # ルールブック（docs/rules）・設計・Wiki 収集物・検証記録
└── scripts/            # リポジトリ横断のメンテナンススクリプト
```

| パッケージ | 役割 | README |
|---|---|---|
| `@rangers-strike/web-pocket` | ブラウザ版。静的サイトとしてビルドする | [apps/web-pocket](apps/web-pocket/README.md) |
| `@rangers-strike/vita` | PS Vita 版（VPK） | [apps/vita](apps/vita/README.md) |
| `@rangers-strike/web` | 旧 Next.js 版（削除予定） | [apps/web](apps/web/README.md) |
| `@rangers-strike/client-core` | DOM・Node・PocketJS に依存しない共有クライアント層 | [packages/client-core](packages/client-core/README.md) |
| `@rangers-strike/engine` | ゲームルールエンジン・CPU AI | [packages/engine](packages/engine/README.md) |
| `@rangers-strike/cards` | カードカタログ・効果データ・デッキルール | [packages/cards](packages/cards/README.md) |

依存の向きは `cards` ← `engine` ← `client-core` ← `web-pocket` / `vita` です（`apps/web` は `cards` と `engine` を直接使います）。

## 必要環境

- Node.js 20 以上
- npm 10 以上（`packageManager` は `npm@10.8.2`。`npm ci` を推奨）
- PS Vita 向け VPK を作る場合のみ VitaSDK・Rust（[apps/vita/README.md](apps/vita/README.md) 参照）

## セットアップと起動

```bash
git clone https://github.com/tsukasa19901012/rangers-strike.git
cd rangers-strike
npm ci
npm run build                 # cards → engine → client-core（と apps/web）を turbo でビルド
```

ブラウザ版（PocketJS）:

```bash
cd apps/web-pocket
npm run setup                 # PocketJS ツールチェーン（apps/vita/toolchain）と Noto Sans JP を取得
npm run web:dev               # dist/ をビルドして http://127.0.0.1:8140/ で配信
```

Vita 版のブラウザ確認（実機・エミュレータ不要）:

```bash
cd apps/vita
npm run setup
npm run web:preview           # http://127.0.0.1:8130/ を開いて "main" を選ぶ
```

ルートの `npm run dev` は旧 Next.js 版（`apps/web`、http://localhost:3000）を起動します。

## ビルド・テスト・型チェック

ルートのスクリプトは Turborepo で各ワークスペースの同名スクリプトを実行します。

| コマンド | 内容 |
|---|---|
| `npm run build` | `cards` / `engine` / `client-core` の `tsc` と `apps/web` の `next build` |
| `npm test` | `cards` / `engine` / `client-core` / `apps/web` の Vitest（engine は長時間のシミュレーションテストを含む） |
| `npm run typecheck` | 各ワークスペースの `tsc --noEmit`（`apps/vita` はビルドスクリプトのみ。UI は `pocket:check` で検査） |

PocketJS 版（`apps/web-pocket`・`apps/vita`）のビルドと検査は、turbo / CI に乗らないよう `web:*` / `pocket:*` という名前のスクリプトにしてあり、各ディレクトリで実行します。

個別に実行する例:

```bash
npm test -w @rangers-strike/client-core
npm run test:unit -w @rangers-strike/engine    # シミュレーション以外
npm run test:sim -w @rangers-strike/engine     # 縦切り・モンキーテスト（長時間）
npm run audit:catalog-parity -w @rangers-strike/cards
```

## CI

`.github/workflows/ci.yml` が `main` / `master` への push と全 PR で、`npm test` と `npm run build` と同じ内容を 3 種類のジョブに分けて並列に実行します（Node 20）。

- `test-and-build`: engine 以外のテストと全パッケージのビルド
- `engine-unit`: engine の `test:unit` を 2 分割
- `engine-sim`: engine の `test:sim` を `test:sim:starters` / `test:sim:monkey` / `test:sim:rest` の 3 グループに分けたもの

各ジョブは turbo のキャッシュ（`.turbo/cache`）を actions/cache で次の実行に引き継ぎます。入力が変わっていないタスク（UI だけの PR での engine のテストなど）は、実行せずにキャッシュの結果を再生します。

## デプロイ

Web 版は `apps/web-pocket` の静的サイト（`dist/`）を Vercel で配信します。設定は [apps/web-pocket/README.md](apps/web-pocket/README.md#vercel-で公開) を参照してください。
旧 Next.js 版の Vercel 設定（`apps/web/vercel.json`）は、Next.js 版の削除とともに不要になります。

## CPU AI（Lv1〜Lv7）

設定は `packages/engine/src/ai/types.ts` の `getCpuLevelConfig`、入口は `packages/engine/src/ai/index.ts` の `pickCpuAction(state, playerId, level)` です。

| レベル | 方式 |
|---|---|
| Lv1 | ヒューリスティックのみ（探索なし） |
| Lv2 | 1 手探索（候補 28・応答深度 10）。NC が成立する並べ方の先読み（`comboOrder`）と、山札切れを避ける追加ドロー抑制（`deckGuard`） |
| Lv3 | Lv2 に加え、チャージの判断を相手の次のターンの終わりまで進めて比べる（候補 44・応答深度 14） |
| Lv4 | 2 手読み（候補 56・応答深度 20）＋チャージの先読み |
| Lv5 | 2 手読み（候補 64・応答深度 28）＋チャージの先読み（試行 2 回）。盤面の評価は、手書きの評価に、自己対戦から学習した価値ネットワークの評価を 0.5 倍して足す（`valueNetBlend`）。読むときは相手の手札を山札と混ぜて配り直し、本物の手札は覗かない（`hideOpponentHand`。強さは覗く場合と同等で、1,104 試合で 50.1%）。ラッシュ・バトルフェイズの決定は、候補の手ごとに自分のターンの終わりまで指し進めて、ターンの終わりの盤面で比べる（ターン単位の読み、`turnPlanSteps`。1 回の決定で指し進める手は合わせて 60 手まで。時間でなく手の数で区切るので、端末の速さで選ぶ手は変わらない）。どの段の探索でも、候補の手で自分の効果の選択（対象選び・効果を使うかどうか）が始まったら、その選択を済ませた盤面で比べる（選択の途中の盤面で比べると、追加の選択がある効果を使わなくなっていた。2026-10-26、強さは同等で 368 試合 51.6%）。手札・山札から選ぶ選択、重ねたカードの置き換え（RK-022 等）、RS-257、出た直後の【ジュウクンドー】にも CPU の選び方を足した（同日、368 試合 51.4%）。バトルフェイズでは、出ても何もできないユニット（アタック・ストライク・効果のどれも無い、または負けるアタックしか無い）をバトルエリアに出さない（`skipIdleEntry`、`src/ai/idleEntry.ts`。NC を成立させるための先出しと、あとから出すユニットにできることが増える先出し（デンライナーイスルギ → SP1/4 の S ユニットのコンビネーション等）は残す。何もしない進入が 36% 減り、`skipIdleEntry` なしの Lv5 に同デッキ戦でスターター 58.0%（368 試合）、共有デッキ 6 個 50.3%（736 試合）。2026-11-10） |
| Lv6 | Lv5 と同じ読みで、価値ネットワークだけをカードの埋め込みつきの版（v12m、`valueNet: "v2"`）に替えたもの。盤面の数値に加えて、見えているカードの ID をゾーンごとに見る（`src/ai/cardSlots.ts`）。Lv5（v9r）との対戦（各 2 seed）で、スターター 46.4%（1,840 試合）、利用者のデッキ（対戦記録・共有）55.4%（3,680 試合）、学習に使っていない地域対抗戦のデッキ 51.5%（1,840 試合）。1 手の思考は約 1 割増え約 20 ms（2026-12-06）。2026-12-16 に重みを v14m（利用者のデッキ 186 個を入れた Lv6 の自己対戦 10 万局を追加）に替え、前の Lv6 に利用者のデッキで 51.7%（5,504 試合、±1.3%）、地域対抗戦のデッキ 49.6%・スターター 49.3%（各 1,840 試合）、思考時間は同じ。2026-12-18 に重みを v16d2（深い読みが相手の次のターンの終わりまで読んだ先の勝つ確率を教師にした蒸留データを追加）に替え、前の Lv6（v14m）に 51.8%（5,514 試合、±1.3%）、Lv5 に 51.0%（5,512 試合。スターターは 45.6% で負け越し、v14m も Lv5 に 49.6%）、思考時間は同じ |
| Lv7 | Lv6 に加え、チャージの判断だけを深い読み（相手の次のターンの終わりまで、相手の手札を 2 回配り直して読む）で決める。深い読みの切り分けで、Lv6 との差のほとんどがチャージの判断から来ていたため（2026-12-19）。Lv6 に 55.0%（5,510 試合、±1.3%）、思考時間は約 2.3 倍。1 回の判断でエンジンが計算する回数に上限（1,500 回）をかけ、届いたら Lv6 と同じ決め方に戻す。上限込みで Lv6 に 54.2%（5,520 試合）、思考時間は約 1.6 倍、Mac で 20 秒を超える手は 0（2026-12-21）。2026-12-31 に、相手のダメージが 4 以上の自分のターンで「このターンに勝てるか」を先に探す読み（`lethal`、`src/ai/lethal.ts`）を足した。手順の途中から変えながら自分のターンの終わりまでを何度も指し進め、見つけた手順は相手の手札と山札を配り直した 5 通りのうち 3 通り以上で勝てるときだけ指す。コンボのパズルは 113 問中 65 問 → 108 問、足す前の Lv7 に同じデッキで 52.8%（792 試合、±1.1%） |

Lv6・Lv7 の重み（v16d2）は `packages/engine/src/ai/weights/valueNetV2.ts`（約 640 kB。run3〜11・run13・run16 の自己対戦と、本番の対戦記録の盤面、深い読みの結果の蒸留データ run19dst で学習）です。Lv5 の価値ネットワークの重みは `packages/engine/src/ai/weights/valueNetV1.ts`（約 380 kB）に同梱しています。重みは、Lv5 中心の自己対戦（run3・run4 の 16 万試合、スターターとブログ・wiki 等のデッキで集めた run6〜run8 の 30 万試合、livedoor・ブログ・OCTGN のデッキも混ぜた run9 の 10 万試合、アプリで共有されたデッキも混ぜた run10 の 10 万試合、対戦記録の自作デッキ（records）も混ぜた run11 の 10 万試合）で学習した版（v9r、2026-11-30）です。前の版（v8）との対戦では、Lv5 同士のミラー戦（920 試合 × seed 2 つ、±2.3%）で、共有されたデッキ（shared）で 52.3%、対戦記録のデッキ（records）で 53.3%、学習に使っていない地域対抗戦のデッキ（rstournament）で 52.8%、スターターで 52.0%、合わせて 52.6%（±1.2%）勝ちます。学習のしかたは [packages/engine/scripts/nn/README.md](packages/engine/scripts/nn/README.md) を見てください。

これまでの CPU 強化で効いたこと・効かなかったことは、[CPU 強化の試行錯誤のまとめ](packages/engine/scripts/nn/README.md#cpu-強化の試行錯誤のまとめ2026-10-2012-27)にあります。

強さの比較は `packages/engine/scripts/cpu-arena.ts`（並列版 `cpu-arena-par.sh`）で行います。
スターターのほかに、atwiki の大会のデッキ・デッキサンプルから組んだ 43 デッキと共有されたデッキ 6 個・対戦記録のデッキ 11 個（[packages/engine/arena-decks](packages/engine/arena-decks/README.md)）でも測れます。

どのレベルでも、常駐の起動は、自分の選択まで済ませて評価が下がるなら選びません（RK-242 クライマックス刑事でパワーを毎ターン山札に戻し、対戦が終わらなかったため）。

どのレベルでも、空撃ち（山札から探す効果を、探すものが山札に無いのに手札・コマンドなどの代償を払って使い、山札を見るだけで終わる手）はしません（`skipDryFire`、`packages/engine/src/ai/dryFire.ts`）。XG3-068 仮面ライダーディケイド【この世界でやるべきこと】を、山札に FFR が無いのに手札を捨てて使っていたのを直したもので、起動・オペレーション・コマンドを払って使う手と、ラッシュしたときの「…捨札にしてもよい。そうしたとき、自軍山札を見て…」（RK-319・RS-612 など）のどれにも効きます。捨札の枚数が効くカードがデッキにあるとき、捨てるカードが捨札にある間・捨札になったときに働くとき、デッキのカードが自軍捨札からそのカードを使うときは、捨札に送ること自体が得なので、これまでどおり使います。キーカードのデッキ（ディケイド）では空撃ちが 48 試合で 90 回から 0 回になり、山札を探すカードの入った 16 デッキで直す前の Lv3 と比べて 53.4%（±7.1、192 試合）でした（2026-11-30）。

## 対人戦（オンライン）

ブラウザ版のタイトルの「対人戦（オンライン）」で部屋を作り、招待 URL（`/?m=<8文字>`、QR も出ます）を送ると、知り合いとネット対戦できます。判定はサーバー（`apps/web-pocket/api/match.js`、Upstash Redis に保存）が行い、ブラウザには自分に見える盤面だけを渡します（相手の手札・山札の中身・シードは渡しません）。ブラウザは 1〜3 秒ごとに問い合わせて相手の手を受け取ります。持ち時間は 1 ターン 3 分（相手の手番中の選択は 30 秒）、時間切れはサーバーが自動で進め、3 回目で負けです。結果画面では、両者が同意したときだけ相手のデッキを公開できます。決着した対戦は CPU 戦と同じく対戦の記録に残し、CPU の学習に使えます。

- 見える盤面を作る部品: `packages/engine/src/view/viewFor.ts`（[説明](packages/engine/README.md#対人戦の自分から見える盤面viewfor)）
- 部屋・操作の受け付け・持ち時間: `packages/engine/src/match/match.ts`（[説明](packages/engine/README.md#対人戦の対戦進行match)）
- 画面側（自分を常に下に描く・1 手ずつ送る・再送）: `packages/client-core/src/session/remoteSession.ts`（[説明](packages/client-core/README.md)）
- 部屋の API・ロビー: [apps/web-pocket](apps/web-pocket/README.md)
- 要件・決めたことと理由・仕様からの変更点・今後: [docs/architecture/pvp-spec.md](docs/architecture/pvp-spec.md)

## カードとデッキ

| Tier | 枚数 | 内容 |
|---|---|---|
| `core-playable` | 1,052 | RS-001〜690、BK / RK / SR、レジェンド 1〜3 のベース |
| `vanilla-promoted` | 160 | 単純な効果の昇格カード |
| `complexity-promoted` | 620 | 複合効果の昇格カード |
| `full-playable` | **1,832** | 上の合計（`fullPlayableCatalog`）。対戦とデッキ構築で使うプール |

スターターデッキは 46 種（各 40 枚）で、`packages/cards/src/index.ts` の `starterDecks` にあります。

| シリーズ | デッキ ID |
|---|---|
| レジェンド 1 | `abarenoh` / `dekaranger` / `magiking` |
| レジェンド 3 | `roaring-wings` / `silver-adventurer` |
| レジェンド 5（五龍の逆鱗） | `five-dragons-a`〜`d` |
| レジェンド 7（七忍の炎陣） | `seven-ninja-a`〜`c` |
| レジェンド 9（青の九の翼） | `blue-nine-a`〜`c` |
| ライダー EXP vol.1〜4 | `rider-exp-1-a`〜`d`、`rider-exp-2-a`〜`d`、`rider-exp-3-a` / `b`、`rider-exp-4-1`〜`3` |
| ザ・ファーストエンカウント（XG1） | `first-encounter-a`〜`c` |
| ザ・ドラゴンタイガー（XG2） | `dragon-tiger-a`〜`c`（コマンダーカードは未対応のため除外） |
| ザ・W インパクト（XG3） | `w-impact-a`〜`c`（コマンダーカードは未対応のため除外） |
| ザ・ジェットアクセル（XG4） | `jet-accel-a`〜`c`（コマンダーカードは未対応のため除外） |
| ザ・チケットブレイカー（XG5） | `ticket-breaker-a`〜`c` |
| ザ・ベストパートナー アニバーサリーセット | `best-partner-a`〜`c` |

デッキ構築のルール（40 枚以上・同名 3 枚まで、例外あり）は `packages/cards/src/deckRules.ts` の `validateDeckEntries` です。

## 保存データ

PocketJS 版の設定・自作デッキ・戦績は `client-core` の `KeyValueStore` に保存します（キー `rs.settings.v1` / `rs.decks.v1` / `rs.records.v1`）。

- ブラウザ版: localStorage（端末・ブラウザごと。サーバーには送りません）
- Vita 版: `ux0:data/rangers-strike/<key>.json`

旧 Next.js 版は別のキー（localStorage の `rangers-strike/custom-decks/v1`）を使っており、PocketJS 版とは共有しません。

## ルールと資料

- ゲームルールの正: [docs/rules/README.md](docs/rules/README.md)（ルール ID `R-XXX-NN` で引用）
- カタログ生成パイプライン: [docs/architecture/card-generation-pipeline.md](docs/architecture/card-generation-pipeline.md)
- 全カード実装の進め方: [docs/architecture/full-card-rollout-process.md](docs/architecture/full-card-rollout-process.md)
- Wiki 収集状況: [docs/wiki/report.md](docs/wiki/report.md)

カード効果テキストと Wiki の照合:

```bash
node scripts/verify-wiki-effects.mjs                      # 全弾
node scripts/verify-wiki-effects.mjs --expansion=legend3  # レジェンド 3 のみ
```

## Next.js 版を削除するときの注意

PocketJS 版は次のものを `apps/web` から借りています。`apps/web` を消す前に移す必要があります。

- **カード画像:** `apps/web/public/cards`（約 38 MB）。`apps/web-pocket/scripts/build.mjs` と `apps/vita/scripts/bake-card-images.ts` がここから読みます
- **sharp:** Vita 版のカード画像変換が使う `sharp` は、いまは `next` の依存として入っています。消すとカード画像なし（文字タイル）でビルドされます

## 免責事項

本プロジェクトは **非公式のファン制作** です。
「レンジャーズストライク」および関連カードの権利は各権利者に帰属します。
