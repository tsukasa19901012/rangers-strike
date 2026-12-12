#!/usr/bin/env node
// Runs scripts/peek-layout-check.ts (the enlarged zone cards vs the zone's menu) with the toolchain's bun,
// which loads the app's .tsx sources directly:  npm run web:peek-check
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { bunBinary, ensureToolchain } from "../../vita/scripts/toolchain.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
ensureToolchain();
const result = spawnSync(bunBinary(), [join(HERE, "peek-layout-check.ts")], { stdio: "inherit", cwd: join(HERE, "..") });
process.exit(result.status ?? 1);
