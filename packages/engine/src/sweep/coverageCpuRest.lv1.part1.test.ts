import { coverageCpuSuite, DECK_IDS } from "./coverageCpuSuite";

coverageCpuSuite(1, DECK_IDS.filter((_, i) => i % 4 === 0), "全デッキの 1/4");
