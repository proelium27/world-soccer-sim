/**
 * How long a God Mode mid-save strength edit takes to land.
 *
 * EDIT=1 queues two edits before the first offseason (Serbia raised to the big
 * four's rung, France dropped to Greece's, money following strength as the
 * Leagues tab does by default); EDIT=0 is the control on the same seed. Prints
 * top-flight mean OVR per season (user club excluded) as JSON lines, so the two
 * runs can be diffed: fraction closed = (edited - control) / (target - control).
 *
 * Run: SEED=1 SEASONS=20 EDIT=1 npx tsx scripts/strengthEditProbe.ts
 *      SEED=1 SEASONS=20 EDIT=1 EDITS=France:13 npx tsx scripts/strengthEditProbe.ts
 */
import { mulberry32 } from "../src/engine/rng.js";
import { createLeagueState, type LeagueStore } from "../src/core/leagueState.js";
import { simThrough } from "../src/core/simThrough.js";
import { simOffseason } from "../src/core/offseason.js";
import { competitionOf, divisionsOf, suggestedBudgetScale } from "../src/core/competitions.js";
import { leagueSpecFromDivisions, queueCountryEdit } from "../src/core/worldEdit.js";

const SEED = Number(process.env.SEED ?? 1);
const SEASONS = Number(process.env.SEASONS ?? 20);
const EDIT = process.env.EDIT === "1";
const USER_TID = 0;
// EDITS=France:13 to override, comma-separated.
const EDITS: Record<string, number> = process.env.EDITS
  ? Object.fromEntries(process.env.EDITS.split(",").map((e) => { const [c, v] = e.split(":"); return [c, Number(v)]; }))
  : { Serbia: 0, France: 13 };
const WATCH = ["England", "Spain", "Italy", "Germany", "France", "Greece", "Serbia"];

function d1Mean(league: LeagueStore, country: string): number {
  const ovr = new Map(league.players.map((p) => [p.pid, p.ovr]));
  let sum = 0; let n = 0;
  for (const t of league.teams) {
    if (t.tid === USER_TID) continue;
    const c = competitionOf(league.competitions, t.compId);
    if (c.country !== country || c.tier !== 1) continue;
    for (const pid of t.roster) { const o = ovr.get(pid); if (o !== undefined) { sum += o; n++; } }
  }
  return Math.round((sum / n) * 100) / 100;
}

const row = (league: LeagueStore, s: number) =>
  console.log(JSON.stringify({ s, ...Object.fromEntries(WATCH.map((c) => [c, d1Mean(league, c)])) }));

let league = createLeagueState(USER_TID, mulberry32(SEED), 0, undefined, undefined, true, null, "random");
if (EDIT) {
  let pending = league.pendingCompetitions;
  for (const [country, strengthOffset] of Object.entries(EDITS)) {
    const spec = leagueSpecFromDivisions(divisionsOf(league.competitions, country));
    const next = queueCountryEdit(league.competitions, pending, country,
      { ...spec, strengthOffset, budgetScale: suggestedBudgetScale(strengthOffset) });
    if (!next) throw new Error(`edit for ${country} did not fit`);
    pending = next;
  }
  league = { ...league, pendingCompetitions: pending };
}
row(league, 0);
for (let s = 0; s < SEASONS; s++) {
  const rng = mulberry32(SEED * 1000 + s);
  league = simThrough(league, "season", rng);
  for (let r = 0; (league.phase as string) !== "offseason"; r++) {
    if (r >= 3) throw new Error("season refuses to finish");
    league = simThrough(league, "season", rng);
  }
  league = simOffseason(league, mulberry32(SEED * 2000 + s));
  row(league, s + 1);
}
