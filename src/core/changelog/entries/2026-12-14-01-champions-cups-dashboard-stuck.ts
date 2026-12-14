import type { ChangelogEntry } from "../types.js";

const entry: ChangelogEntry = {
  date: "2026-12-14",
  title: "The Dashboard no longer gets stuck on the champions cups",
  items: [
    "Some seasons the Dashboard kept showing the champions cups buttons after the games were played, so the usual Sim One Game, Watch and Sim To controls never came back and you had to sim from the top bar.",
    "It happened when a club in the Continental Champions Cup or the Intercontinental Cup was playing outside a top flight, like a second-division cup winner who went on to win the Shield. That match never got played, so the game thought the champions cups were still to come.",
    "Those matches play normally now. If a save of yours is stuck right now, hit Play the champions cups once (or just sim a game) and the normal controls come back.",
  ],
};

export default entry;
