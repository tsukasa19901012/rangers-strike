import { defineConfig, mergeConfig } from "vitest/config";
import base from "/home/user/rs/packages/engine/vitest.config";
export default mergeConfig(base, defineConfig({ test: { setupFiles: ["/tmp/claude-0/audit/audit.setup.ts"], server: { deps: { inline: [/./] } } } }));
