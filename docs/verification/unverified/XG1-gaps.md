# XG1 照合：エンジンの不足（it.fails / it.todo の一覧）

> 2026-12-23 の総点検で、この一覧の残りはすべて確かめた。XG の it.todo・it.fails は残っていない（最後の3件は XG4-049〜051 の捨札・ゾーンからの置き換え。実装した）。詳しくは docs/verification/xg-audit-2026-12-23.md。

テストは packages/engine/src/cardSpec/XG1-<from>-<to>.{a,b,c}.test.ts。「カタログ」はカードデータ（packages/cards）の誤り、それ以外はエンジンの不足です。

## XG1-001〜020

すべて実装済み（it.fails なし）。

## XG1-021〜040

すべて実装済み（it.fails なし）。

## XG1-041〜060

すべて実装済み（it.fails なし）。

## XG1-061〜080

すべて実装済み（it.fails なし）。

## XG1-081〜100

すべて実装済み（it.fails なし）。

## テストのない残り（XG1-081〜100）

| カード | 内容 |
|---|---|
| XG1-081 | 解決。相手が選ぶすべての効果の候補から外す（rules/pendingChoices.ts guardedChoice。sweep/residentsGuarded.test.ts） |
| XG1-099 | 解決。必要パワーを読む効果はいまの値を見る（rules/fieldUnitPowerCost.ts。sweep/powerCostChangeAllCards・powerCostStaticReadersAllCards.test.ts） |
