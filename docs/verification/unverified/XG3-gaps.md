# XG3 照合：テストで残したエンジンの不具合（it.fails）・確かめられないところ（it.todo）

> 2026-12-23 の総点検で、この一覧の残りはすべて確かめた。XG の it.todo・it.fails は残っていない（最後の3件は XG4-049〜051 の捨札・ゾーンからの置き換え。実装した）。詳しくは docs/verification/xg-audit-2026-12-23.md。

XG3（クロスギャザー ザ・Wインパクト）のカード別スペック（packages/engine/src/cardSpec/XG3-*.test.ts）で、
出典どおりの期待値を `it.fails`（「既知の不具合: CARD-XG3-NNN …」）か `it.todo` で残したものの一覧です。
1行に1つのテストではなく、カードごとにエンジンの足りないところを1行でまとめています。「カタログ」と書いたものはカードデータの誤りです。

## XG3-002〜021（XG3-002-021.{a,b,c}.test.ts）

すべて実装済み（it.fails なし）。

## XG3-022〜041（XG3-022-041.{a,b,c}.test.ts）

すべて実装済み（it.fails なし）。

## XG3-043〜062（XG3-043-062.{a,b,c}.test.ts）

it.fails はすべて実装済み。残るのは it.todo だけ。

| カード | 種類 | エンジンの足りないところ |
|---|---|---|
| XG3-062 仮面ライダーガタックRF | 解決 | 解決。cardSpec/XG3-043-062.c.test.ts・sweep/xgActivationTiming.test.ts |

## XG3-063〜083（XG3-063-083.{a,b,c}.test.ts）

it.fails はすべて実装済み。残るのは it.todo だけ。

| カード | 種類 | エンジンの足りないところ |
|---|---|---|
| XG3-064 仮面ライダードレイクRF | 解決 | 解決。sweep/xgActivationTiming.test.ts |

## XG3-084〜103（XG3-084-103.{a,b,c}.test.ts）

it.fails はすべて実装済み。残るのは it.todo だけ。

| カード | 種類 | エンジンの足りないところ |
|---|---|---|
| XG3-101 イナズマン | 解決 | 解決。cardSpec/XG3-084-103.c.test.ts |
