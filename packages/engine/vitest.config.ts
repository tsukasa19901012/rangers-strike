import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@rangers-strike/cards/dsl/registry": path.resolve(
        __dirname,
        "../cards/src/dsl/registry.ts",
      ),
      "@rangers-strike/cards/dsl/loader": path.resolve(
        __dirname,
        "../cards/src/dsl/loader.ts",
      ),
      "@rangers-strike/cards/pipeline/extractEffects": path.resolve(
        __dirname,
        "../cards/src/pipeline/extractEffects.ts",
      ),
      "@rangers-strike/cards/pipeline/hashGrantKeywords": path.resolve(
        __dirname,
        "../cards/src/pipeline/hashGrantKeywords.ts",
      ),
      "@rangers-strike/cards/pipeline/implementedGrantKeywords": path.resolve(
        __dirname,
        "../cards/src/pipeline/implementedGrantKeywords.ts",
      ),
      "@rangers-strike/cards/pipeline/rkClassify": path.resolve(
        __dirname,
        "../cards/src/pipeline/rkClassify.ts",
      ),
      "@rangers-strike/cards/dsl": path.resolve(
        __dirname,
        "../cards/src/dsl/index.ts",
      ),
      "@rangers-strike/cards": path.resolve(__dirname, "../cards/src/index.ts"),
      "@rangers-strike/cards/pipeline": path.resolve(
        __dirname,
        "../cards/src/pipeline/index.ts",
      ),
      "@rangers-strike/cards/dsl/types": path.resolve(
        __dirname,
        "../cards/src/dsl/types.ts",
      ),
    },
  },
  test: {
    environment: "node",
    // 遅い実行環境では、ふだん 2〜3 秒のテストが既定の 5 秒を超えて落ちることがある（client-core と同じ値）。
    testTimeout: 60_000,
    setupFiles: ["src/testing/effectResultGuard.setup.ts", "src/testing/applyAudit.setup.ts"],
  },
});
