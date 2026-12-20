// Probe: dump every tier-1 player-season plus its club's table row, for scoring award
// formulas offline on identical seasons (awards never feed the season they score).
//   SEED=1 SEASONS=4 OUT=/tmp/awards-1.jsonl npx tsx scripts/awardDump.ts
import { writeFileSync, appendFileSync } from "node:fs";
import { mulberry32 } from "../src/engine/rng.js";
import { createLeagueState, type LeagueStore } from "../src/core/leagueState.js";
import { simThrough } from "../src/core/simThrough.js";
import { simOffseason } from "../src/core/offseason.js";
import { SPECTATOR_TID } from "../src/core/spectator.js";
import { statsFor, ovrDuringSeason } from "../src/core/awards.js";
const SEED = Number(process.env.SEED ?? 1), SEASONS = Number(process.env.SEASONS ?? 4);
const OUT = process.env.OUT!;
writeFileSync(OUT, "");
const emit = (r: object) => appendFileSync(OUT, JSON.stringify(r) + "\n");
const rng = mulberry32(SEED);
let league: LeagueStore = createLeagueState(SPECTATOR_TID, rng);
for (let s = 0; s < SEASONS; s++) {
  const season = league.season;
  for (let g = 0; g < 10 && league.phase === "regular"; g++) league = simThrough(league, "season", rng);
  league = simOffseason(league, rng);
  const e = league.seasonHistory.at(-1)!;
  for (const comp of league.competitions.filter((c) => c.tier === 1)) {
    const tids = new Set(Object.entries(e.compsByTid).filter(([, c]) => c === comp.id).map(([t]) => Number(t)));
    const rows = e.table.filter((r) => tids.has(r.tid));
    emit({ k: "comp", seed: SEED, season, comp: comp.id, country: comp.country, champ: e.championTidByCompId[comp.id],
      table: rows.map((r) => ({ tid: r.tid, pts: r.points, gd: r.gd, gf: r.gf, played: r.played })), awards: e.awards[comp.id] });
    for (const p of league.players) {
      const st = statsFor(p, season);
      if (!st || st.appearances === 0 || !tids.has(st.tid)) continue;
      emit({ k: "p", seed: SEED, season, comp: comp.id, pid: p.pid, pos: p.pos, tid: st.tid, ovr: ovrDuringSeason(p, season),
        apps: st.appearances, g: st.goals, a: st.assists, r: st.avgRating, ti: st.tackles + st.interceptions,
        sv: st.saves, ga: st.goalsAgainst });
    }
  }
  console.error(`seed ${SEED} season ${s + 1}/${SEASONS}`);
}
