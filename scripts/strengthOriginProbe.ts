/**
 * Why a God Mode league dropped mid-save stalls above its new level.
 *
 * Same world and edit as strengthEditProbe.ts (EDIT=1 drops France to Greece's
 * rung, money linked; EDIT=0 is the control). Each season, for the top flights
 * of WATCH, it splits every club's best XI (by OVR, user club excluded) by
 * where the player was FIRST seen: already in the world at season 0 ("orig"),
 * first seen at this same club ("own": AI youth intake lands on the senior
 * roster), first seen at another club in the same country ("dom"), first seen
 * at a foreign club ("abroad"), or first seen as a free agent ("fa"). For each
 * group it prints share of XI slots and mean OVR, plus the clubs' mean budget,
 * reputation and stature.
 *
 * BASE=1 instead generates the world with the EDITS already in place (strength
 * and linked money from season 0): the level an edited league should arrive at.
 *
 * Run: SEED=1 SEASONS=20 EDIT=1 npx tsx scripts/strengthOriginProbe.ts
 *      SEED=1 SEASONS=20 BASE=1 npx tsx scripts/strengthOriginProbe.ts
 */
import { mulberry32 } from "../src/engine/rng.js";
import { createLeagueState, type LeagueStore } from "../src/core/leagueState.js";
import { simThrough } from "../src/core/simThrough.js";
import { simOffseason } from "../src/core/offseason.js";
import { competitionOf, divisionsOf, suggestedBudgetScale, worldCompetitions } from "../src/core/competitions.js";
import { leagueSpecFromDivisions, queueCountryEdit } from "../src/core/worldEdit.js";
import { teamReputation } from "../src/core/teams/reputation.js";
import { clubStatures } from "../src/core/ai/clubContext.js";

const SEED = Number(process.env.SEED ?? 1);
const SEASONS = Number(process.env.SEASONS ?? 20);
const EDIT = process.env.EDIT === "1";
const BASE = process.env.BASE === "1";
const USER_TID = 0;
const EDITS: Record<string, number> = process.env.EDITS
  ? Object.fromEntries(process.env.EDITS.split(",").map((e) => { const [c, v] = e.split(":"); return [c, Number(v)]; }))
  : { France: 13 };
const WATCH = (process.env.WATCH ?? "France,Greece").split(",");

type Origin = "orig" | "own" | "dom" | "abroad" | "fa";
/** pid -> first-seen club tid (or -1 for a free agent) and that club's country. */
const firstSeen = new Map<number, { tid: number; country: string | null; orig: boolean }>();

function observe(league: LeagueStore, orig: boolean): void {
  const onRoster = new Set<number>();
  for (const t of league.teams) {
    const country = competitionOf(league.competitions, t.compId).country;
    for (const pid of t.roster) {
      onRoster.add(pid);
      if (!firstSeen.has(pid)) firstSeen.set(pid, { tid: t.tid, country, orig });
    }
  }
  for (const p of league.players) {
    if (!onRoster.has(p.pid) && !firstSeen.has(p.pid)) firstSeen.set(p.pid, { tid: -1, country: null, orig });
  }
}

function originOf(pid: number, tid: number, country: string): Origin {
  const f = firstSeen.get(pid);
  if (!f || f.orig) return "orig";
  if (f.tid === -1) return "fa";
  if (f.tid === tid) return "own";
  return f.country === country ? "dom" : "abroad";
}

const r2 = (x: number) => Math.round(x * 100) / 100;

function row(league: LeagueStore, s: number): void {
  const byPid = new Map(league.players.map((p) => [p.pid, p]));
  const stat = clubStatures(league.teams, league.players, league.competitions);
  const out: Record<string, unknown> = { s };
  for (const country of WATCH) {
    const groups: Record<Origin, { n: number; sum: number }> = {
      orig: { n: 0, sum: 0 }, own: { n: 0, sum: 0 }, dom: { n: 0, sum: 0 }, abroad: { n: 0, sum: 0 }, fa: { n: 0, sum: 0 },
    };
    let clubs = 0; let budget = 0; let rep = 0; let stature = 0; let xi = 0; let xiN = 0;
    for (const t of league.teams) {
      if (t.tid === USER_TID) continue;
      const c = competitionOf(league.competitions, t.compId);
      if (c.country !== country || c.tier !== 1) continue;
      clubs++; budget += t.budget; rep += teamReputation(t); stature += stat.get(t.tid) ?? 0;
      const best = t.roster.map((pid) => byPid.get(pid)).filter((p) => p != null)
        .sort((a, b) => b.ovr - a.ovr).slice(0, 11);
      for (const p of best) {
        const g = groups[originOf(p.pid, t.tid, country)];
        g.n++; g.sum += p.ovr; xi += p.ovr; xiN++;
      }
    }
    out[country] = {
      xi: r2(xi / xiN),
      budget: Math.round(budget / clubs), rep: r2(rep / clubs), stature: r2(stature / clubs),
      ...Object.fromEntries(Object.entries(groups).map(([k, g]) =>
        [k, [r2(g.n / xiN), g.n ? r2(g.sum / g.n) : null]])),
    };
  }
  console.log(JSON.stringify(out));
}

const comps = BASE
  ? worldCompetitions().map((c) => c.country in EDITS
    ? { ...c, strengthOffset: EDITS[c.country], budgetScale: suggestedBudgetScale(EDITS[c.country]) }
    : c)
  : undefined;
let league = createLeagueState(USER_TID, mulberry32(SEED), 0, undefined, comps, true, null, "random");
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
observe(league, true);
row(league, 0);
for (let s = 0; s < SEASONS; s++) {
  const rng = mulberry32(SEED * 1000 + s);
  league = simThrough(league, "season", rng);
  observe(league, false);
  for (let r = 0; (league.phase as string) !== "offseason"; r++) {
    if (r >= 3) throw new Error("season refuses to finish");
    league = simThrough(league, "season", rng);
    observe(league, false);
  }
  league = simOffseason(league, mulberry32(SEED * 2000 + s));
  observe(league, false);
  row(league, s + 1);
}
