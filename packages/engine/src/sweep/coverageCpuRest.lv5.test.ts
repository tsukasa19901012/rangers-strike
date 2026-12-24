import { coverageCpuSuite, DECK_IDS } from "./coverageCpuSuite";

// 読みのあるレベルは1局が長いので、デッキを間引く（seed とデッキの組は毎回同じ）。
coverageCpuSuite(5, DECK_IDS.filter((_, i) => i % 48 === 1), "デッキを48個おき");
