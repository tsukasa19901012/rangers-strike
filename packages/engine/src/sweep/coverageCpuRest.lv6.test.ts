import { coverageCpuSuite, DECK_IDS } from "./coverageCpuSuite";

coverageCpuSuite(6, DECK_IDS.filter((_, i) => i % 64 === 2), "デッキを64個おき");
