import { coverageCpuSuite, DECK_IDS } from "./coverageCpuSuite";

coverageCpuSuite(1, DECK_IDS.filter((_, i) => i % 4 === 3), "全デッキの 4/4");
