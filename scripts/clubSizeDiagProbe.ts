/**
 * Why do giants stop defending their squad level? Tags what each Big 5 giant
 * and big club looks like every preseason (roster size against ROSTER_CAP,
 * budget, wage bill, size gap) and what it did in the market since the last
 * preseason (buys and sells by OVR), so the binding constraint can be read
 * straight off the rows rather than inferred. Club size tuning, 2026-12-21.
 *
 *   SEED=1 SEASONS=12 npx tsx scripts/clubSizeDiagProbe.ts
 */
import { mulberry32 } from "../src/engine/rng.js";
import { createLeagueState, type LeagueStore } from "../src/core/leagueState.js";
import { simThrough } from "../src/core/simThrough.js";
import { simOffseason } from "../src/core/offseason.js";
import { SPECTATOR_TID } from "../src/core/spectator.js";
import { deriveLeagueContexts } from "../src/core/ai/clubContext.js";
import { ROSTER_CAP } from "../src/core/constants.js";

const SEED = Number(process.env.SEED ?? 1);
const SEASONS = Number(process.env.SEASONS ?? 12);
const BIG5 = new Set(["England", "Spain", "Italy", "Germany", "France"]);
const key = (t: { pid: number; fromTid: number; toTid: number; season: number; window: string }) =>
  `${t.pid}|${t.fromTid}|${t.toTid}|${t.season}|${t.window}`;

const rng = mulberry32(SEED);
let league: LeagueStore = createLeagueState(SPECTATOR_TID, rng);
const lines: string[] = [];
for (let s = 0; s < SEASONS; s++) {
  const ctx = deriveLeagueContexts(league);
  const comps = new Set(league.competitions.filter((c) => c.tier === 1 && BIG5.has(c.country)).map((c) => c.id));
  const watch = league.teams.filter((t) => comps.has(t.compId) && (t.size === "giant" || t.size === "big"));
  const pm = new Map(league.players.map((p) => [p.pid, p]));
  const before = new Map(watch.map((t) => {
    const c = ctx.get(t.tid)!;
    const wages = t.roster.reduce((a, pid) => a + (pm.get(pid)?.contract.salary ?? 0), 0);
    return [t.tid, { size: t.size!, roster: t.roster.length, budget: t.budget / 1e6, wages: wages / 1e6, strength: c.squadStrength, gap: c.sizeGap ?? 0 }];
  }));
  const seen = new Set(league.transfers.map(key));
  league = simThrough(league, "season", rng);
  league = simOffseason(league, rng);
  const pmNow = new Map(league.players.map((p) => [p.pid, p]));
  const agg = new Map<string, { n: number; roster: number; atCap: number; budget: number; wages: number; gap: number; buys: number; buyOvr: number; sells: number; sellOvr: number; strength: number }>();
  for (const t of watch) {
    const b = before.get(t.tid)!;
    const a = agg.get(b.size) ?? { n: 0, roster: 0, atCap: 0, budget: 0, wages: 0, gap: 0, buys: 0, buyOvr: 0, sells: 0, sellOvr: 0, strength: 0 };
    a.n++; a.roster += b.roster; a.atCap += b.roster >= ROSTER_CAP - 1 ? 1 : 0; a.budget += b.budget; a.wages += b.wages; a.gap += b.gap; a.strength += b.strength;
    for (const tr of league.transfers.filter((x) => !seen.has(key(x)) && !x.loanReturn && !x.loanSeasons)) {
      const ovr = pmNow.get(tr.pid)?.ovr ?? 0;
      if (tr.toTid === t.tid) { a.buys++; a.buyOvr += ovr; }
      if (tr.fromTid === t.tid) { a.sells++; a.sellOvr += ovr; }
    }
    agg.set(b.size, a);
  }
  for (const [size, a] of agg) {
    lines.push(`season ${String(s + 1).padStart(2)} ${size.padEnd(5)} n${a.n}: roster ${(a.roster / a.n).toFixed(1)} (near cap ${a.atCap})  budget £${(a.budget / a.n).toFixed(0)}M wages £${(a.wages / a.n).toFixed(0)}M  squad ${(a.strength / a.n).toFixed(1)} gap ${(a.gap / a.n).toFixed(2)}  buys ${(a.buys / a.n).toFixed(2)} @${a.buys ? (a.buyOvr / a.buys).toFixed(1) : "-"}  sells ${(a.sells / a.n).toFixed(2)} @${a.sells ? (a.sellOvr / a.sells).toFixed(1) : "-"}`);
  }
  console.error(`seed ${SEED} season ${s + 1}/${SEASONS}`);
}
console.log(lines.join("\n"));
