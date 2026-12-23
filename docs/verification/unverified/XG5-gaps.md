# XG5 照合：エンジンの不足（it.fails / it.todo の一覧）

> 2026-12-23 の総点検で、この一覧の残りはすべて確かめた。XG の it.todo・it.fails は残っていない（最後の3件は XG4-049〜051 の捨札・ゾーンからの置き換え。実装した）。詳しくは docs/verification/xg-audit-2026-12-23.md。

テストは packages/engine/src/cardSpec/XG5-<from>-<to>.{a,b,c}.test.ts。「カタログ」はカードデータ（packages/cards）の誤り、それ以外はエンジンの不足です。
XG5 の96枚では、カタログの本文・BP・レアリティと atwiki の食い違いは見つからなかった（「カタログ」の行はない）。XG5-035 は atwiki にレアリティの記載がないため照合していない。
it.todo の行は「（todo）」の後にテストできない理由を書いた。XG5-043〜045・XG5-061〜062 は共通のテスト関数（greatTests・insteadTests）の it.fails をカードごとに数えている。

## XG5-001〜020

it.fails はすべて直した（rules/xg5/xg5aEffects.ts）。XG5-010・016・017 の Q1（RK-251）の it.todo は、コマンドゾーンからの発動ができるようになったのでテストにした。XG5-003 の Q1（0より少なくならない）は XG5-033【封印のモヂカラ】（同じ必要パワーの数字を見る）でテストにした。

| カード | 種類 | 内容 |
|---|---|---|
| XG5-010 | 解決 | Q2（ゴッドホーンで発動した【プテラビーム】は XG7-059【ゲームスタート……】の対象）はテストにした。ゴッドホーンの解決で XG7-059 の窓を開き、見送れば続ける（rules/xg7/xg7GameStartResume.ts。2026-11-11） |

## XG5-021〜040

it.fails はすべて直した（rules/xg5/xg5bEffects.ts）。この範囲に it.todo はない。

## XG5-041〜060

it.fails はすべて直した（rules/xg5/xg5cEffects.ts）。

| カード | 種類 | 内容 |
|---|---|---|
| XG5-058 | 解決 | 解決。「効果名を持たないテキストは無効」（その場に留まる・チェイス）を実装した。sweep/xgHeldBack.test.ts |

## XG5-061〜080

it.fails はすべて直した（rules/xg5/xg5dEffects.ts）。XG5-064 は、敵軍バトルフェイズ開始時に使用の窓（pendingEffectChoice の xg5_064_confine_window。窓の間はこれの支払い・play_counter と見送り）を開くようにし、選んだユニット・ビークルの効果名を持つテキストの無効は共通の判定（rules/legend1/set6NamedEffects348.ts namedTextNegated）に足した。

| カード | 種類 | 内容 |
|---|---|---|
| XG5-064 | 解決 | 解決。無効は全カードで確かめている（sweep/namedTextNegatedAllCards.test.ts）。RK-011 第三の眼はこの窓のカウンターに割り込まない |
| XG5-072 | 解決 | テストにした（保留の it.todo は残っていない） |
| XG5-074 | 解決 | Q1（RS-010 プリズムパワーの代用ホールド）・Q2（RS-519 インフェルシアの花嫁を RK-239 と読み替えたホールド）・Q3 はテストにした（2026-11-11。エンジンの変更なし） |
| XG5-078 | 解決 | テストにした（保留の it.todo は残っていない） |

## XG5-081〜096

it.fails はすべて直した（rules/xg5/xg5eEffects.ts）。

| カード | 種類 | 内容 |
|---|---|---|
| XG5-085 | 解決 | 解決。【ワープ】は山札をオモテにするすべての効果で使える（sweep/grannaskaWarpAllCards.test.ts） |

合計: it.fails 0・it.todo 11
