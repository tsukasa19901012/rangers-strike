# CPU の学習（自己対戦データ）

手書きの盤面評価（`src/ai/scoring.ts` の `evaluateState`）を、自己対戦で学習した価値ネットワークに置き換えるための道具です。
データ作り（ロードマップの Phase 0〜2）、学習・対戦台での比較（Phase 3〜4）、ゲームへの同梱、学習版で集め直す（Phase 5）ための道具があります。
今の Lv5 は、手書きの評価に同梱のネット（`src/ai/weights/valueNetV1.ts`）の評価を 0.5 倍して足しています。
同梱しているのは、対戦記録の自作デッキの自己対戦（run11）も足して学習した v9r です（2026-11-30）。

## CPU 強化の試行錯誤のまとめ（2026-10-20〜12-27）

CPU を強くするために試したことと結果の一覧です。続きをどう進めるかはまだ決めていません（2026-12-27）。主なものの詳しい説明は、この下の各節にあります。

### 分かったこと

- **はっきり効いたのは「読み」です。** ターン単位の読み（Lv5）と、チャージの決定だけの深い読み（Lv7）は、前の CPU に 54〜57% 勝ちました。
- **価値ネットワークは、最初に入れたときに大きく効き（手書きの評価だけの Lv5 に 62%）、その後は頭打ちです。** 今と同じ作り方でデータを足しても、版ごとの差は 0〜4 ポイントで、同じデータで学習し直したときのぶれ（約 2 ポイント）と見分けにくいものがほとんどです。
- **学習に入れたデッキでは強くなりますが、ほかのデッキには広がりにくいです。** 利用者のデッキを足した v8・v12m はそのデッキで 55〜57% でしたが、スターターでは 46〜49% でした。
- **検証 logloss が下がっても、対戦で強くなるとは限りません。** v13t・w0・w2 などは logloss が下がっても、勝率は五分でした。採用は対戦台で決めます。
- **ネットを大きくする・入力を増やすのは、今のデータ量では効きませんでした。**
- 対戦台は同じデッキ同士の CPU 対 CPU です。人との強さは別で、本番の対戦記録 2,386 件（2026-12-27 まで。CPU のレベルや版は混ざっている）のうち、CPU 戦の勝敗は CPU の 385 勝 1,978 敗（勝率 約 16%）でした。

### 採用したもの

| 時期 | 内容 | 結果 |
|---|---|---|
| 10-20 | チャージの先読み・NC の並べ方・山札切れの回避（Lv2〜5） | 前の Lv2 に Lv2 57.3%、Lv4 61.3%、Lv5 62.3%（各 400 局） |
| 10-21 | デッキの必要パワーに合わせてチャージを止める（`deckAwareCharge`、Lv3〜5） | Lv5 が Lv2 に 61.8%（368 試合）、思考時間は約 3 割減 |
| 10-22 | 価値ネットワーク v1 を手書きの評価に 0.5 倍で足す | 手書きだけの Lv5 に 61.7%（736 試合、±3.6） |
| 10-23 | ターン単位の読み（`turnPlanSteps`、Lv5） | 前の Lv5 に同じデッキで 57.4%（1,840 試合）、違うデッキで 55.8%（1,104 試合） |
| 11-10 | 何もできないユニットをバトルエリアに出さない（`skipIdleEntry`） | スターター 58.0%（368 試合）、共有デッキ 50.3%（736 試合） |
| 10-22〜11-30 | Lv5 の重みを v3b → v5r → v7 → v8 → v9r に更新 | 1 つ前の版に 51〜54%（下の表） |
| 12-06 | Lv6: 見えているカードを番号で見分ける（埋め込み、v12m） | Lv5 に利用者のデッキ 55.4%、大会デッキ 51.5%、スターター 46.4% |
| 12-16 | Lv6 の重みを v14m に（利用者のデッキ 186 個を追加） | v12m に利用者のデッキ 51.7%（5,520 試合、±1.3）、ほかは五分 |
| 12-18 | Lv6 の重みを v16d2 に（深い読みの結果を蒸留） | v14m に 51.8%、Lv5 に 51.0%（各 5,520 試合、±1.3）。スターターは Lv5 に 45.6% |
| 12-20 | Lv7: チャージの決定だけ深い読み（計算回数の上限 1,500 回） | Lv6 に 54.2%（5,520 試合、±1.3）、思考は約 1.6 倍 |

### 試したが採用しなかったもの

勝率は「相手」に対するものです。±は 95% の幅です。

| 時期 | 内容 | 相手 | 勝率 |
|---|---|---|---|
| 10-22 | 候補と応答の深さを 2 倍に広げる（`maxCandidates` 128・`maxResponseDepth` 56） | Lv5 | 50.0% ±2.3 |
| 10-22 | チャージの試行を 8 回に増やす（`planSamples`） | Lv5 | 51.9% ±2.3 |
| 10-23 | ラッシュ・バトル進入の決定も先読みする（`planPhases`、試行 4 回） | Lv5 | 51.9% ±2.3 |
| 10-23 | 上位 4 手を相手の次のターンまで進めて比べ直す（`rolloutTopK`） | Lv5 | 54.2%・53.0%（seed 2 つ、各 ±2.3） |
| 10-23 | 上の「広げる」「試行 8 回」「上位 4 手」を全部 | Lv5 | 55.8%・53.9%（seed 2 つ、各 ±2.3） |
| 10-23 | ネットの倍率を 0.25・0.75・1.0 に（v3b） | 0.5 倍の Lv5 | 49.9%・49.9%・49.8%（各 ±2.3） |
| 10 月 | ネットの倍率を 0.75・1.0 に（v5r） | 0.5 倍の Lv5 | 49.9%・51.0%（各 ±1.6） |
| 10-23 | 手書きの評価に捨札・常駐の重ねの点を足す | Lv5 | 47.6〜49.9%（7 通り、各 ±2.3） |
| 10 月 | ネットの幅を 512,256 に広げる（2 回学習） | v5r | 50.2%・50.5%（各 ±1.6） |
| 12-02 | デッキタイプの列を足す（v10） | v9r | 50.2% ±1.1 |
| 12-05 | 深い読みどうしの自己対戦を 2,000・5,000 局足し、重み 16（v11h・v11f） | v9r | 49.2%・48.7%（各 ±1.1） |
| 12-06 | データだけ足して、カードの埋め込みなし（v12c） | v9r | 50.2% ±1.1 |
| 12-06 | カードの枠のある run だけで学習（v12e） | v9r | 51.3% ±1.1（スターター 45.7%） |
| 12-07 | 埋め込みを効果のタグから作る（v13t は補正あり、v13n はタグだけ） | v12m | 49.5%・47.2%（各 ±1.3） |
| 12-12 | 方策ネットワーク p1（一番の手を指す / 読みの点に足す） | Lv6 | 30.0% ±1.6・42.0% ±2.4 |
| 12-15 | 新しいデータだけで学習（v14r） | v12m | 48.1% ±1.3（スターター 44.5%） |
| 12-16 | ネットの幅を 512,256,128 に広げる（v14rw） | v14r | 48.2% ±1.3 |
| 12-17 | 方策ネットワーク p2 で、読む候補を足す（prior） | Lv6 | 49.7% ±1.3 |
| 12-18 | 蒸留データの重みを 8 に（v16d8。採用は重み 2 の v16d2） | v14m | 51.6% ±1.3 |
| 12-18 | 深い読みを軽くする（配り直し 1 回 / 相手のターンを簡単に読む） | 元の深い読み | 44.4%・45.9%（各 200 試合、±7.3） |
| 12-19 | 迷う場面だけ深く読む（closeDeep）/ 毎回上位 4 手を深く読む | Lv6 | 51.4%・51.5%（各 ±1.3） |
| 12-27 | 盤面を再現できる入力で、最初から学習（b1m・b1r） | v16d2 | 49.3%・47.2%（各 ±1.3） |
| 12-27 | 同じ入力を、今までの入力の重みに足して学習（w2）/ その入力を隠した比較用（w0） | v16d2 | 50.7%・51.1%（各 ±1.3） |

### ルールや読みの工夫で採用しなかったもの

上の表のほかに、CPU の選び方そのものを変えてみた結果です。元のログは残っていないため、当時の作業メモの数字です。368 試合の幅は約 ±5 なので、多くは「差が見えなかった」という意味です。

| 時期 | 内容 | 相手 | 勝率 |
|---|---|---|---|
| 10 月 | 評価の重みの調整、試し打ちの選び方を賢くする、ラッシュの先読み（簡単な選び方で進める版） | 当時の CPU | 誤差の範囲 |
| 10-23 | 上位の手の読み直し（`rolloutTopK` 2）を、相手の手札を覗かずに行う | Lv5 | 51.2%（736 試合）、思考は 3〜4 倍。覗く版の伸びの多くは、相手の手札が見えていたためとみられる |
| 10-24 | 合体の部品と合体先をチャージしない（減点する / 候補から外す） | Lv5 | 47.6%・46.3%（各 800 試合）。候補から外すと合体は約 3 倍出たが、勝率は下がった |
| 10-26 | コマンドへのチャージをルールで優先する（常に / コマンド不足のときだけ） | Lv5 | 49.0%・48.1%（各約 900 試合） |
| 10-27 | 相手の手札を 3 通り配って多数決 / 試し打ちごとに配り直す | Lv5 | 48.4%（364 試合、思考 2.4 倍）・50.0%（906 試合） |
| 11-12 | パワーロックの連携を狙う（ロックのデッキを CPU に持たせる） | スターター | 24.0% → 25.0%（各 192 試合） |
| 11-13 | 切り札をパワーに一度も置かない | 変更前 | 29.2% → 28.6%（192 試合） |
| 12-02 | とどめの切り札を、ダメージがたまるまで温存する（例外なし / 劣勢なら使う） | Lv5 | 48.4%・50.0%（各 368 試合） |
| 12-02 | 温存する切り札の範囲を広げる（2 通り） | Lv5 | 47.1%・46.8%（各約 380 試合） |
| 12-02 | デッキごとの使い方の癖（コマンドで使うカードはパワーに置かない等） | Lv5 | 対象の 3 デッキ 47.5%（240 試合）、スターター 50.5%（368 試合） |
| 12-02 | デッキタイプごとに評価の重みを変える | Lv5 | 49.7%（スターター） |
| 12-02 | 人のように早めにフェイズを終える | Lv5 | スターター 48.4〜50.0%、利用者のデッキ 46.8〜47.8%（各 368 試合） |
| 12-20 | 深い読みのチャージだけを真似るネットワーク | - | 深い読みとの一致率 37.8%（手書きの評価は 57.2%）で、対戦台には出していない |

「切り札を温存する」「デッキの狙いどおりに動く」といった人の考え方をルールにして足しても、勝率は上がりませんでした。

### 深い読みの切り分け（2026-12-18〜20、相手は Lv6）

| 読む範囲 | 勝率 |
|---|---|
| 全部の決定を深く読む（遅いので採用しない） | 56.8% ±2.7 |
| Lv6 の候補だけを深く読む（チャージも含む） | 55.1% ±2.6 |
| チャージ以外を深く読む | 52.3% ±2.7 |
| Lv6 の候補だけ、チャージ以外 | 49.9% ±2.6 |
| **チャージだけを深く読む（配り直し 2 回）** | **55.0% ±1.3** |
| チャージだけを深く読む（配り直し 1 回） | 53.6% ±1.3 |

Lv6 と深い読みの差のほとんどはチャージの決定から来ていたので、Lv7 はチャージだけを深く読みます。

### 数字の見方

- 勝率は引き分けを除いた値です。相手の版がそれぞれ違うので、表の行どうしの勝率は足したり比べたりできません。
- 1 回の比較は、多くが 3〜4 つのデッキのグループ × seed 2 つ × 920 試合です。±1.3 の幅に入る差は、五分とみます。
- 表の試合数が書いていない行は、±1.1 が 7,360 試合、±1.3 が 5,520 試合、±1.6 が 3,680 試合、±2.3 が 1,840 試合です（切り分けの表の ±2.6〜2.7 は 1,380 試合）。
- 採用を決めるときは 1,840 試合以上で比べます。368 試合（約 ±5）では、数ポイントの差は見分けられません。
- 元のログは学習に使った Mac の `packages/engine/.cache/`（git の管理外）にあります。

## 価値ネットワークの版ごとの記録（v1〜v9r）

| 版 | 学習データ | v1 の Lv5 との対戦 |
|---|---|---|
| v1 | 手書き評価の CPU 同士 21.8 万試合（run1・run2） | ―（手書きだけの Lv5 に 62%） |
| v2 | run1〜run3（新しい Lv5 中心の 4 万試合を足す） | 52.0%（736 試合、±3.7%） |
| v3a | run1〜run4（run3・run4 を 2 倍に重み付け） | 50.6%（720 試合、±3.7%） |
| **v3b** | **run3・run4 だけ（新しい Lv5 中心の 16 万試合）** | **54.3%（6 seed 2,154 試合、±2.1%）。手書きだけの Lv5 には 65.2%** |

古い CPU の試合を混ぜた v2・v3a は検証 logloss では同等以上でも、対戦では v1 と差がありませんでした。強くなった CPU 同士の試合だけで学び直すのが効きます。

v3b のあとは、デッキを `--decks starters,arena`（スターター 46 個＋ブログ・wiki 等 135 個）にして集め直しました。比べた相手は v3b の Lv5（Lv5 同士、ミラー、starters と arena × seed 2 つ × 920 試合）。

| 版 | 学習データ | v3b の Lv5 との対戦 |
|---|---|---|
| v4 / v4r | run3・run4・run6（run6 は starters,arena の 10 万試合。v4r は同じデータで学習し直したもの） | 53.2% / 54.9%（各 3,670 試合、±1.6%） |
| **v5r** | **run3・run4・run6・run7（run7 も starters,arena の 10 万試合、2026-10-26 の CPU）** | **53.8%（3,671 試合、±1.6%）。v4r には 50.4%（v5・v5r の 7,338 試合、±1.1%）** |

- run6 を 1/4・1/2・全部と増やすと v3b への勝率は 50.4%・52.6%・54.0% と上がりましたが、run7 でさらに 10 万試合足しても v4r との差はほぼありませんでした（今の幅 256,128 では、このデータの足し方では頭打ち）。
- 同じデータで学習し直すと、勝率は 2 ポイントほどぶれます（v4 と v4r）。

v5r のあとは、デッキを `--decks starters=1,arena=1,livedoor=1,blog2=1`（4 つのグループから同じ割合で選ぶ。livedoor 373 個、blog2 90 個）にして集め直しました。比べた相手は v5r の Lv5（Lv5 同士、ミラー、ブレンド 0.5、920 試合 × seed 4 つ）。地域対抗戦のデッキ（`rstournament`、56 個）は学習に使わず、計測用にしています。

| 版 | 学習データ | v5r の Lv5 との対戦（rstournament / starters） |
|---|---|---|
| v6 / v6r | run3・run4・run6・run7・run8（run8 は starters,arena の 10 万試合） | ―（arena 50.0% / 51.7%、starters 49.5% / 49.5%、各 seed 2 つ 1,830 試合前後） |
| v7b | run9 だけ（starters=1,arena=1,livedoor=1,blog2=1 の 10 万試合） | 51.4% / 45.1%（seed 2 つ、各 1,830 試合前後、±2.3%） |
| **v7** | **run3・run4・run6〜run9** | **52.5%（3,651 試合、±1.6%） / 50.2%（3,672 試合、±1.6%）** |

- 参考に、v5r は v3b に rstournament で 52.7%（1,823 試合、±2.3%）でした。新しいデッキへの強さは、v3b→v5r と同じくらい v5r→v7 でも上がっています。
- run9 だけで学んだ v7b はスターターで弱くなります。前の run と混ぜるのが効きます。
- 検証 logloss は v7 が 0.4154、v7b が 0.4289（手書き評価だけだと 0.559〜0.564）。

本番のデッキ（共有デッキ `shared` と対戦記録のデッキ `records`）は、毎朝 Actions が取り込みの PR を作ります（[arena-decks/README.md](../../arena-decks/README.md#毎朝の自動取り込み)）。学習し直すのは、その PR でデッキがたまってから（目安 10 個）、次の run で `--decks` に `shared` と `records` を入れたときです。

v7 のあとは、アプリで共有されたデッキ（`shared`、6 個）を足して `--decks starters=1,arena=1,livedoor=1,blog2=1,shared=1` で 10 万試合集め直しました（run10、seed 5,000,000〜。CPU は「何もできないユニットをバトルエリアに出さない」修正（PR #91・#92）の入った Lv5）。比べた相手は v7 の Lv5（Lv5 同士、ミラー、ブレンド 0.5、920 試合 × seed 2 つ、±2.3%）。

| 版 | 学習データ | v7 の Lv5 との対戦（shared / rstournament / starters） |
|---|---|---|
| **v8** | **run3・run4・run6〜run10** | **56.8% / 51.9% / 49.0%** |
| v8r | 同じデータで学習し直したもの | 56.8% / 51.6% / 48.9% |

- 強くなったのは学習に加えた共有デッキで、rstournament はわずかに上、スターターは誤差の範囲です。
- 検証 logloss は v8 が 0.4136、v8r が 0.4139（手書き評価だけだと 0.5593）。1 手の思考時間は v7 と同じ。

v8 のあとは、対戦記録の自作デッキ（`records`、11 個）を足して `--decks starters=1,arena=1,livedoor=1,blog2=1,shared=1,records=1` で 10 万試合集め直しました（run11、seed 6,000,000〜。CPU は同梱 v8 の Lv5）。比べた相手は v8 の Lv5（Lv5 同士、ミラー、ブレンド 0.5、920 試合 × seed 2 つ、±2.3%）。

| 版 | 学習データ | v8 の Lv5 との対戦（shared / records / rstournament / starters / 合計） |
|---|---|---|
| v9 | run3・run4・run6〜run11 | 51.9% / 54.5% / 49.9% / 50.2% / 51.6% |
| **v9r** | **同じデータで学習し直したもの** | **52.3% / 53.3% / 52.8% / 52.0% / 52.6%** |

- v9r は 4 つのグループすべてで v8 に勝ち越しました（合計 7,344 試合で ±1.2%）。v9 は records と shared で勝ち越しましたが、rstournament・スターターは五分でした。
- 検証 logloss は v9 が 0.4131、v9r が 0.4129（手書き評価だけだと 0.5605）。1 手の思考時間は v8 と同じ。

| ファイル | 役割 |
|---|---|
| `src/ai/valueFeatures.ts` | 盤面を 413 個の数値にする。自分から見える情報だけを使う（相手の手札・山札は枚数だけ） |
| `scripts/selfplay.ts` | CPU 同士を対戦させ、途中の盤面と勝敗を書き出す |
| `scripts/selfplay-par.sh` | `selfplay.ts` をコア数ぶん並列に回す |
| `scripts/nn/check_data.py` | 書き出したデータの件数と、勝敗の当てやすさを確かめる（numpy だけで動く） |
| `scripts/nn/train.py` | 価値ネットワークを学習して、重みを JSON で書き出す（PyTorch） |
| `scripts/nn/archdecks.ts` | デッキごとのデッキタイプの列を JSON に書く（古いデータに `train.py --arch-decks` で足す） |
| `src/ai/valueNet.ts` | その JSON を読んで盤面を評価する（TypeScript だけで計算） |
| `scripts/nn/pack.py` | 重みの JSON を、ゲームに同梱する TS ファイル（float16 + base64）に詰める |

## M1 Max で 10 万試合を集める（Phase 2）

```sh
cd packages/engine
npm ci                        # リポジトリの直下で一度だけ
npx turbo run build --filter=@rangers-strike/cards   # 初回だけ（cards の dist が無いと selfplay が起動しない）
caffeinate -i scripts/selfplay-par.sh --games 100000 --seed 1 --out .cache/selfplay/run1
python3 scripts/nn/check_data.py .cache/selfplay/run1
```

- `caffeinate -i` は回している間 Mac をスリープさせないためのものです。
- 既定ではコア数（M1 Max なら 10）のプロセスで回ります。`SELFPLAY_PROCS=8` のように減らすと、その間も Mac を使いやすくなります。
- 途中経過は `.cache/selfplay/run1/shard-<k>.jsonl`（1 試合 1 行）の行数で分かります: `cat .cache/selfplay/run1/shard-*.jsonl | wc -l`
- 時間の目安は、既定の組み合わせで M1 Max（10 プロセス、ほかの重い処理を止めた状態）が約 7 試合/秒、10 万試合で約 3.5 時間です（2026-10-21 の実測）。Lv5 同士を 50% にした組み合わせでは約 3.7 試合/秒に落ちます。開発用コンテナでは 1 試合あたり約 3〜4 コア秒です。最初に `--games 2000` で測ると確実です。
- 出力は 1 試合 約 40 KB、10 万試合で約 4 GB です。`.cache/` は git の管理外です。
- 途中で止めた場合は、`--seed` を変えて別の `--out` に続きを回せば、あとでまとめて学習に使えます。
- 対戦するデッキは既定でスターター 46 個です。`--decks starters,arena` で [arena-decks/](../../arena-decks/README.md) の大会・atwiki・ブログのデッキも混ぜられます（`wiki`・`blog`・`livedoor`・`blog2` だけ、や id の列挙もできます。`livedoor`・`blog2` は `arena` に入らないので、混ぜるときは `--decks starters,arena,livedoor,blog2`。`rstournament` は計測用なので学習用の自己対戦には混ぜないでください）。「名前=重み」と書くとグループごとの割合を決められます。たとえば `--decks starters=1,arena=1,livedoor=1,blog2=1` なら、グループを 1/4 ずつの確率で選び、その中から 1 つを同じ確率で選びます（livedoor の 373 個がスターターの 46 個を押し流さないように）。
- エンジンの例外で 1 試合が落ちても、そのシャードの残りは続けます。落ちた試合は `shard-<k>.jsonl` に `error` 付きで残るので、`selfplay.ts --seed <同じ値> --only <試合番号>` で再現できます。

## 入力に入れているもの

- 盤面: フェイズ、手番、ダメージ、各ゾーンの枚数、バトルエリア 7 枠とラッシュエリア 5 枠のユニット（BP・SP・サイズ・行動済み・NC が成立しているか）。自分と相手の両方。
- 今の手書き評価（`evaluateState`）の値。ネットはここからの補正を学べばよい。
- 自分の手札: 種類、出せる枚数、必要パワー別の枚数、効果の種類別の枚数。
- 自分の残り山札: 必要パワー・ナンバー・カテゴリ別の枚数、ゾードアップとその素材、回収・サーチ効果を持つカード。
- 自分のデッキレシピ全体（デッキの性格）: 必要パワーの分布、ナンバー、カテゴリ、サイズ、SP、ゾードアップと素材の割合、一番多い特徴の割合、回収効果と効果の種類（撃破・BP 増減・カウンター・常駐・特徴参照など）の割合。
- 相手の手札・山札の中身は入れません（枚数だけ）。

カードは ID ではなく性能と効果の種類で表すので、スターターやカードが増えても同じ列のまま使えます。
効果の種類はカードの効果文の言い回しから見分けています（`valueFeatures.ts` の `EFFECT_KINDS`・`RECOVERY_KINDS`）。

## 対戦の組み合わせ

- デッキは 46 スターターから毎試合無作為に 2 つ選びます（ミラー以外も入ります）。
- レベルは `--mix` で決めます。既定は `2:2=45,3:2=20,3:3=20,5:5=15`（Lv2 同士 45%、Lv3 と Lv2 が 20%、…）。
- `--explore 0.03` で、3% の手を無作為な合法手にできます（似た局面ばかりになるのを防ぐ）。既定は 0 です。
- 1 試合から `--positions`（既定 12）個の盤面を無作為に選び、両方のプレイヤーから見た行を書くので、1 試合 24 行になります。
- 決着しなかった試合（2,500 手を超えたもの）は捨てます。

## データの形式

`<out>/shard-<k>.f32` は Float32 の行の並びで、列名は `<out>/features.json` にあります。
1 行 = `[label, game, turn, ...特徴]`。`label` はその行のプレイヤーが最後に勝ったら 1 です。
学習と検証は `game` で分けてください（同じ試合の盤面が両方に入ると、当たりやすく見えてしまいます）。

```python
import json, numpy as np
cols = json.load(open("features.json"))["columns"]
rows = np.fromfile("shard-0.f32", dtype=np.float32).reshape(-1, len(cols))
```

特徴の列を変えたら `valueFeatures.ts` の `FEATURE_VERSION` を上げてください。古いデータとは混ぜられません。

FEATURE_VERSION 3（2026-12-02）では、最後にデッキタイプの列（`src/ai/archetype.ts`、23 列）を足しました。FEATURE_VERSION 2 の重み（同梱の v9r など）は先頭の列だけを見るので、そのまま使えます。2 の自己対戦データは、デッキごとの列を書き出してから `--arch-decks` を付けて学習すると、各行のデッキ（`shard-*.jsonl` の d1・d2）の列を後から足して 3 として読みます。

```bash
npx tsx scripts/nn/archdecks.ts > .cache/nn/arch-decks.json
python3 scripts/nn/train.py .cache/selfplay/run3 ... .cache/selfplay/run11 --arch-decks .cache/nn/arch-decks.json --out .cache/nn/value-v10.json
```

### カードの枠（カード埋め込み用、2026-12-05〜）

`shard-<k>.ids` は、行ごとに見えているカードを `src/ai/cardSlots.ts` の枠（14 ゾーン、除外を含む、合計 224 枠）に並べた uint16 の列です。値は `features.json` の `cardVocab` の番号（1 始まり、0 は空き）です。相手の手札・山札とウラのパワーは入れません。`features.json` の `cardZones` に枠の並びがあります。この日より前の run には `.ids` がありません。

`train.py --embed 16` で、カードごとに 16 次元のベクトルを学び、ゾーンごとに足して（1/sqrt(枠の数) 倍）特徴の後ろにつなぎます。`.ids` の無い run の行は、カードのベクトルが 0 のまま学習に入ります。`--embed-min`（既定 20）より少ない行にしか出ないカードは語彙に入れず、初めて見るカードと同じく 0 にします。書き出した JSON の `embed`（語彙と表）は `src/ai/valueNet.ts` が読み、`pack.py` も float16 にして詰めます。

### 盤面を再現できる入力（2026-12-25〜）

そのプレイヤーに見えている盤面を組み立て直せるだけの情報を、枠の上限なしで書きます（`src/ai/boardTokens.ts`。`selfplay.ts` は既定で書き、`--no-board` で止める。`replay-game-records.ts --nn-out` も書く）。行ごとに件数の違う並びなので、ファイルを分けてつなげています（すべて int16。件数だけ uint16）。

| ファイル | 1 件の中身 |
|---|---|
| `shard-<k>.brn` | 行ごとの plain・field・events の件数（3 個） |
| `shard-<k>.brp` | plain: `[置き場, カード]`。手札・捨札・山札の残り・知られている手札・一度公開されたカード・使ったカードなど 25 種類の置き場 |
| `shard-<k>.brf` | field: 場・コマンド・常駐・重ねたカード 1 枚ずつの並び順・ホールド・行動済み・BP・SP・サイズ・乗っているビークルなどと、続いている効果 1 つずつ（1 ターンに 1 回の使用済み・このターンだけの変化） |
| `shard-<k>.bre` | events: このターンと 1 つ前のターンの出来事。使ったカード・対象のカード・種類・どこからどこへ・フェイズ・順番・撃破されたか、を対象ごとに 1 件 |
| `shard-<k>.brg` | globals: ダメージ・枚数・処理待ちの種類など（値は 100 倍） |

- 列の意味は `features.json` の `board`（`BOARD_SCHEMA`）にあります。列や並びを変えたら `BOARD_VERSION` を上げてください。違う表のデータは混ぜられず、違う表で学習した重みは `createValueNet` が読みません。
- 出来事は `src/history/boardHistory.ts` が、`startBoardHistory` で始めた盤面でだけ、操作ごとに書き足します（ふだんの対戦では持たない）。CPU の探索の中でも同じ中身になり、あっても CPU の選ぶ手は変わりません。
- 出来事は件数で切りません。このターンと 1 つ前のターンの分を全部入れます（100 試合の実測で中央値 12〜13 件、99% が 38 件以下、最大 51 件）。
- 相手の手札・山札・デッキレシピ、ウラ向きのカードの中身、山札の順番は入れません。相手が見えないまま選んだカードは「何かを選んだ」とだけ入ります。自分のウラ向きのパワーは本人にも見えないので、山札の残りと合わせて「どこかにあるカード」（`self_unseen`）に入れます。
- `src/ai/boardTokens.test.ts` が、トークンから盤面を組み立て直して `viewFor` と同じになること、見えないカードを入れ替えてもトークンが変わらないことを確かめます。

## 学習する（Phase 3）

```sh
pip3 install torch numpy      # M1 では GPU（MPS）が自動で使われる
python3 scripts/nn/train.py .cache/selfplay/run1 --out .cache/nn/value-v1.json
```

- 検証の logloss が一番よかったエポックの重みを書き出します。手書き評価だけの場合の logloss も並べて出すので、下回っていれば Phase 3 の完了条件を満たします。
- 隠れ層の幅は `--hidden 256,128`（既定）で変えられます。
- 複数の run をまとめて学習できます: `train.py .cache/selfplay/run1 .cache/selfplay/run2 ...`
- `features.json` の無いフォルダを渡すと、その下の run（`run2/chunk-0` など、小分けにして回したもの）をまとめて読みます。
- 途中で止めたシャードの最後の欠けた行は、読むときに切り捨てます。
- run3・run4 は `--mix 5:5=50,5:3=20,3:3=15,2:2=15` で集めたものです。v3b は `train.py .cache/selfplay/run3 .cache/selfplay/run4 --out .cache/nn/value-v3b.json`。run6・run7 は同じ `--mix` に `--decks starters,arena` を足したもので、v5r は `train.py .cache/selfplay/run3 .cache/selfplay/run4 .cache/selfplay/run6 .cache/selfplay/run7 --out .cache/nn/value-v5r.json`。run9 は同じ `--mix` に `--decks starters=1,arena=1,livedoor=1,blog2=1` を足したもので、v7 は `train.py .cache/selfplay/run3 .cache/selfplay/run4 .cache/selfplay/run6 .cache/selfplay/run7 .cache/selfplay/run8 .cache/selfplay/run9 --out .cache/nn/value-v7.json`。run10 は同じ `--mix` に `--decks starters=1,arena=1,livedoor=1,blog2=1,shared=1` を足したもので、v8 は v7 の run に `.cache/selfplay/run10` を足して `--out .cache/nn/value-v8.json`。run11 は同じ `--mix` に `--decks starters=1,arena=1,livedoor=1,blog2=1,shared=1,records=1` を足したもので、v9・v9r は v8 の run に `.cache/selfplay/run11` を足して `--out .cache/nn/value-v9.json`（v9r は同じコマンドで `--out .cache/nn/value-v9r.json`）。
- `--run-weights 1,1,4` のように、run ごとに学習での重みを付けられます（run と同じ順）。新しい CPU の試合を重く見たいときに使います。run を 2 つ以上渡すと、最後に run ごとの検証 logloss も出します。
- データは CPU のメモリに置き、バッチごとに GPU へ送ります。MPS は 1 つのテンソルに約 21 億要素までしか載らないので、以前は 500 万行を超えると落ちていました。 特徴は標準化して float16、カードの枠は int16 の番号で持ちます（float32 のままでは、2,770 万行で 64GB の Mac に収まらず止められました。2026-12-27）。
- 2026-10-22 の value-v1（21.8 万試合、513 万行）は、MPS で 11 エポック約 100 秒でした。検証 logloss は 0.4145 で、手書き評価だけだと 0.5590 です。

### 盤面を再現できる入力で学習する（train_board.py）

```bash
python3 scripts/nn/train_board.py .cache/selfplay/run20 .cache/selfplay/run16 .cache/selfplay/web --run-weights 1,1,4 --out .cache/nn/value-b1.json
```

- カードごとのベクトル（16 次元）を置き場ごとに足し、field・events は 1 件ずつ小さな 2 層のネットに通してから置き場・ターンごとに足して、特徴の後ろにつなぎます（`scripts/nn/board_net.py`）。
- `.br*` の無い古い run も混ぜられます。カードの枠（`.ids`）だけを plain に直し、場の状態と出来事は「分からない」（`has_history` = 0）として読みます。
- 書き出した JSON は `src/ai/valueNet.ts` が読み（`board`）、`cpu-arena.ts --nna` と `pack.py` にそのまま渡せます。対戦台は、この入力の重みを使う側にだけ流れの記録を渡します。
- 計算を変えたら、学習側とゲーム側の一致を確かめてください（2026-12-25 の実測で logit の差は最大 1.2e-4、`pack.py` で詰めたあとは 1.6e-4）。

```bash
python3 scripts/nn/train_board.py <run> --out b.json --dump dump.json --epochs 3
npx tsx scripts/nn/check_board.ts b.json dump.json
```

run27brd（2026-12-27、10 万試合）では、何もないところから学習した新しい入力の重み（b1m・b1r）は 1 周目から過学習し、v16d2 に 49.3%・47.2%（各 5,520 戦、±1.3）で勝てませんでした。同じデータ・同じ検証の試合の logloss も、今までの入力（c1m）の 0.4277 に対して b1m は 0.4316 です。`--init <今までの入力の重み>` は、その重みから始めて新しい情報の重みを 0 から足す学習です（`--freeze-base` で元の重みを固定、`--board-only` で新しい入力のある行だけを使う）。

同じ日に、c1m から始める学習を試した結果です。検証は run27brd の試合、対戦は v16d2 と各 5,520 戦（±1.3%）です。

| 重み | 学習 | 検証 logloss | v16d2 への勝率 |
| --- | --- | --- | --- |
| c1m | 今までの入力（`train.py --embed 16`） | 0.4383 | 50.1% |
| w1 | c1m から、`--lr 1e-4` | 良くならず | - |
| w2 | w1 に `--dropout 0.3` | 0.4204 | 50.7% |
| w3 | c1m を固定、`--lr 3e-4` | 0.4288 | - |
| w4 | w3 に `--dropout 0.3` | 0.4218 | - |
| w0 | w2 と同じで、新しい情報を隠す（`--old-only`） | 0.4204 | 51.1% |

w2 と w0 が同じなので、logloss が下がったのは dropout をかけて学習し直した効果で、盤面の情報を増やした効果は見えていません。本番の重みは v16d2 のままです。

## 対戦台で比べる（Phase 4）

```sh
scripts/cpu-arena-par.sh --a 5 --b 5 --mirror --games 368 --decks <46 デッキ> --nna .cache/nn/value-v1.json
```

`--nna` / `--nnb` を付けた側だけが、決着していない盤面の評価に学習したネットを使います。`--nn-blend 0.5` を足すと、ネットだけでなく「手書き評価 + ネットの評価 × 0.5」を使います（21.8 万試合の value-v1 で、Lv5 同士 62.2% と 61.2%（seed 2 つ）、ネットだけでは 56.9%。Lv2 ではネットだけだと 46.1% で、手書きに負けます）。`ARENA_PROCS=10` で M1 Max の全コアを使えます。
46 デッキの一覧は、`src/verticalSlice/starterDeckIds.ts` の `ALL_STARTER_DECK_IDS` をカンマでつないだものです（以下では `.cache/decks.txt` に書いておいたものを使います）。

## 学習版で集め直す（Phase 5）

Lv5 は同梱のネットをもう使っているので、`--nn` は付けずに、Lv5 を多めにした組み合わせで集めます。

```sh
scripts/selfplay-par.sh --games 2000 --seed 500000 --mix 5:5=50,5:3=20,3:3=15,2:2=15 --out .cache/selfplay/run3/chunk-0
```

`--nn <JSON>` を付けると、どのレベルも手書きの評価を使わず、ネットの評価だけで指します。本番の Lv5 とは違う CPU になるので、ネットだけの CPU を試すとき以外は使いません。
集めたら前の run と合わせて学習し、新しい重みを `--nna <新しい JSON> --nn-blend 0.5` の側にして、同梱の重みを使う Lv5（`--nnb` なし）と対戦台で比べます。

## 方策ネットワーク（深い読みの手を真似る、2026-12-07〜試し）

価値ネットワーク（勝つ確率）をデータで鍛えても伸びなくなったので、深い読み（`deepPlan`。相手の次のターンまで手札を配り直して読む、
遅いが Lv5 に 55〜57%）が選んだ手を真似るネットワークを作る。手そのものは数値にせず、**候補の手を指した直後の盤面**の特徴
（`valueFeatures.ts` + `cardSlots.ts`）に点を 1 つ付け、同じ決定の候補どうしで softmax をとる。

```bash
# 深い読みの Lv6 どうしの自己対戦。決定ごとに候補を shard-<k>.pol.f32 / .pol.ids に書く
SELFPLAY_PROCS=10 scripts/selfplay-par.sh --games 1000 --mix 6:6=1 \
  --o6 '{"deepPlan":{"samples":2,"candidates":16,"steps":200,"charge":true}}' --policy-out \
  --decks starters=1,arena=1,livedoor=1,blog2=1,shared=1,records=1 --out .cache/selfplay/run15/chunk-0
# 価値ネットワーク（v12m）の重みから始めて学習。深い読みとの一致率（top-1）を手書き評価・学習前と比べて出す
python3 scripts/nn/train_policy.py .cache/selfplay/run15 --init .cache/nn/value-v12m.json --out .cache/nn/policy-p1.json
# 対戦台: --pa で方策ネットワーク、--oa の policyPlan で使い方（pick = 一番の手をそのまま指す、bonus = 読みの点に足す）
scripts/cpu-arena-par.sh --a 6 --b 6 --mirror --pa .cache/nn/policy-p1.json \
  --oa '{"policyPlan":{"candidates":16,"mode":"pick"}}' --games 920 --decks rstournament
```

書き出す JSON は価値ネットワークと同じ形なので、ゲーム側は `createValueNet` で読み、logit を手の点に使う
（`ai/simulation.ts` の `setPolicyEvaluator`、`CpuLevelConfig.policyPlan`）。決着しなかった試合の決定は書かない。

結果（2026-12-12）: p1 は深い読みとの一致率 65% まで上がったが、pick で Lv6 に 28%（同じ局面をくり返す引き分けが多い）、
bonus でも 42% と大きく負けた。

### p2: 手そのものに点を付ける（2026-12-16〜試し）

DeNA のポケポケ RL 講演（CEDEC 2026）を参考に、p1 の弱点（盤面が変わらない手を見分けられない、選んだ 1 手だけを教える、
方策の手をそのまま指すと間違いが積み重なる）を直したもの。中身は `scripts/nn/policy_action.py` の先頭の説明を参照。

- **手の特徴**: 手の種類と、動かすカード・対象のカード（`ai/actionFeatures.ts`）。指す前の盤面を「盤面の塔」で 1 回読み、
  候補ごとに [盤面の塔の出力, 手の特徴, カードの埋め込み, 盤面の変化] を「手の塔」で採点する（ゲーム側 `ai/policyNet.ts`）。
- **教師**: 読みの点を `softmax(点/temp)` にした分布（`--temp`）。点は「その手のあと読みの終わりまで指し進めた点」なので、
  支払いの開始など途中の手にも、手が完了したときの伸びがそのまま付く。
- **罰則**: 盤面が進まない手（特徴もカードも変わらない、フェイズを終える手以外）で選ばれなかったものの確率に罰則（`--noprog-penalty`）。
- **使い方** `policyPlan.mode = "prior"`: 方策の手をそのまま指さず、いつもの読みの一番の手に方策の上位 `top` 手を足して
  ターン単位の読みで比べる（読む候補を選ぶだけ）。

```bash
# 教師データ（.pol2.f32 / .pol2.ids）。--policy-source deep（既定）は深い読みの決定、turn はターン単位の読みの決定（安い）
SELFPLAY_PROCS=10 scripts/selfplay-par.sh --games 500 --mix 6:6=1 \
  --o6 '{"deepPlan":{"samples":2,"candidates":16,"steps":200,"charge":true}}' --policy-out \
  --decks starters=1,arena=1,livedoor=1,blog2=1,shared=1,records=1 --out .cache/selfplay/run18pol/chunk-0
python3 scripts/nn/train_policy.py .cache/selfplay/run18pol --arch action --init .cache/nn/value-v14m.json \
  --temp 2500 --noprog-penalty 0.5 --out .cache/nn/policy-p2.json
scripts/cpu-arena-par.sh --a 6 --b 6 --mirror --pa .cache/nn/policy-p2.json \
  --oa '{"policyPlan":{"candidates":64,"mode":"prior","top":7}}' --games 920 --decks rstournament
```

盤面の上で区別できない候補（指した後の盤面・カード・手の特徴がすべて同じ。同じカードの別の 1 枚など）は 1 つにまとめてから学習する
（読みはどれか 1 つを選ぶので、まとめないと正解が揺れる。Kaggle PTCG コンペの解法を参考に。`--keep-duplicates` で無効）。
検証では top-1 のほか、深い読みの手が方策の上位 3・7 手に入る割合（prior で読む候補に入るか）を出す。
`--dump-val N` で検証の最初の N 決定の生の入力と logit を `<out>.val.json` に書き、ゲーム側の計算と突き合わせられる。
教師データのファイル（`shard-*.pol*.f32`）は、価値ネットワークの学習（`train.py`）と `check_data.py` では読まない。

## 蒸留: 深い読みの結果を価値ネットワークに覚えさせる（2026-12-17〜試し）

p1・p2 の結果（深い読みの手は Lv6 の候補の上位 7 手に 98% 入っている）から、Lv6 と深い読みの差は候補の選び方ではなく
盤面の評価の深さと分かったので、深い読みの「2 ターン先の結果」を価値ネットワークの教師にする（AlphaZero 系の、読みの値を教師にするやり方）。

- `selfplay.ts --distill-out <dir>`: 深い読みの決定ごとに、候補を指した直後の盤面（`<dir>/after/`）と、読みの筋で自分のターンを
  終えた盤面（`<dir>/own-end/`、配り直しごと。Lv6 のターン単位の読みが評価するのと同じ時点）を書く。
- label は 0/1 ではなく、読みの終わり（相手のターンの終わり）の盤面を同梱の価値ネットワーク（v2）で見た勝つ確率（決着していれば 1/0）。
  after は配り直しの平均。形は普通の価値データと同じなので、`train.py` に run としてそのまま渡せる（soft label の logloss）。
- 試合の勝敗の label（何十手も先の運が混ざる）より揺れが小さい教師を、Lv6 が評価する盤面に付けられる。

```bash
SELFPLAY_PROCS=10 scripts/selfplay-par.sh --games 500 --mix 6:6=1 \
  --o6 '{"deepPlan":{"samples":2,"candidates":16,"steps":200,"charge":true}}' --distill-out .cache/selfplay/run19dst/chunk-0/dst \
  --decks starters=1,arena=1,livedoor=1,blog2=1,shared=1,records=3 --out .cache/selfplay/run19dst/chunk-0
python3 scripts/nn/train.py <いつもの run> .cache/selfplay/run19dst/chunk-*/dst/own-end ... --embed 16 --run-weights ...
```

## 迷う場面だけ深く読む（closeDeep、2026-12-18〜試し）

ターン単位の読み（Lv5/Lv6）で一番と二番の点の差が `margin` 未満のときだけ、上位 `top` 手を深い読み（相手の次のターンの終わりまで、
手札を配り直して）で比べ直す（`CpuLevelConfig.closeDeep`、`ai/simulation.ts closeDeepCandidates`）。点が同じ・決着する手があるときは読み直さない。
Lv6 のターン単位の読みで点の近い決定は 1 局に数回なので、深い読み全部より軽い。

```bash
scripts/cpu-arena-par.sh --a 6 --b 6 --mirror --oa '{"closeDeep":{"samples":2,"steps":200,"margin":3000,"top":4}}' --games 920 --decks rstournament
```

## ゲームに同梱する

Lv5 は、手書きの評価に同梱のネットの評価を 0.5 倍して足す（`ai/types.ts` の `valueNetBlend`）。重みを入れ替えるときは:

```bash
python3 scripts/nn/pack.py .cache/nn/value-v9r.json --out src/ai/weights/valueNetV1.ts
# Lv6（valueNet "v2"）の重みは名前も指定する
python3 scripts/nn/pack.py .cache/nn/value-v16d2.json --out src/ai/weights/valueNetV2.ts --name VALUE_NET_V2
```

- 層の重みは float16 を base64 にした文字列になる（2.9 MB の JSON が 400 KB ほど）。詰める前後の logit の差の最大値も出す。
- 入れ替える前に、今の Lv5 と対戦台で比べる: `scripts/cpu-arena-par.sh --a 5 --b 5 --ob '{"valueNetBlend":0}' --decks "$(cat .cache/decks.txt)" --mirror --games 368`（B が手書きの評価だけの Lv5）。
- `setValueEvaluator` で外から評価を差し替えているとき（`--nna` など）は、そちらが優先される。
