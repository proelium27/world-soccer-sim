/**
 * Who flattens the top flights? Part of docs/realism-audit.md.
 *
 * realismAudit.ts shows the within-league squad-power spread shrinking every
 * season (Big 5: ~15 OVR best-to-worst at generation, ~8.5 by season 15). This
 * TAGS the producer: each top-flight club's preseason power change from one
 * season to the next is split, in sequence, into
 *   dev      roster_t at next season's OVR, retirees dropped (progression/aging)
 *   out      players who left (sold, loaned out, released)
 *   youth    arrivals who were on no club's senior roster a year earlier
 *   in       every other arrival (bought, loaned in, free agents)
 * and averaged by the club's preseason power tercile within its league.
 * If "dev" is positive at the bottom and negative at the top, aging/progression
 * is the leveller; if "in"/"out" are, the market is.
 *
 *   SEED=1 SEASONS=8 npx tsx scripts/realismParityProbe.ts
 */
import { mulberry32 } from "../src/engine/rng.js";
import { createLeagueState, type LeagueStore } from "../src/core/leagueState.js";
import { simThrough } from "../src/core/simThrough.js";
import { simOffseason } from "../src/core/offseason.js";
import { SPECTATOR_TID } from "../src/core/spectator.js";
import { resolveXI } from "../src/core/lineup/resolveXI.js";
import { BENCH_SIZE, TEAM_RATING_BENCH_BASE_WEIGHT, TEAM_RATING_BENCH_DECAY } from "../src/core/constants.js";
import { teamSlots } from "../src/core/lineup/formations.js";
import { rollupComposites, withSlots } from "../src/core/composites.js";
import { statsFor, TOTS_SLOTS } from "../src/core/awards.js";
import type { Player, Position } from "../src/core/players/types.js";

/** computeTeamRating's ovr, unrounded (the Power Rankings' squad number). */
function power(roster: Player[], slots: Position[]): number {
  if (roster.length === 0) return 0;
  const xi = resolveXI(roster, slots, null);
  const ids = new Set(xi.map((p) => p.pid));
  const bench = roster.filter((p) => !ids.has(p.pid)).sort((a, b) => b.ovr - a.ovr).slice(0, BENCH_SIZE);
  let w = xi.length, s = xi.reduce((a, p) => a + p.ovr, 0);
  bench.forEach((p, i) => { const k = TEAM_RATING_BENCH_BASE_WEIGHT * TEAM_RATING_BENCH_DECAY ** i; w += k; s += p.ovr * k; });
  return s / w;
}

const SEED = Number(process.env.SEED ?? 1);
const SEASONS = Number(process.env.SEASONS ?? 8);
const BIG5 = new Set(["England", "Spain", "Italy", "Germany", "France"]);
const SCOPE = process.env.SCOPE ?? "big5";

const rng = mulberry32(SEED);
let league: LeagueStore = createLeagueState(SPECTATOR_TID, rng);
type Acc = { n: number; dev: number; out: number; youth: number; inn: number; total: number; age: number; budget: number };
const acc: Record<string, Acc> = {};
const add = (k: string, d: Omit<Acc, "n">) => {
  acc[k] ??= { n: 0, dev: 0, out: 0, youth: 0, inn: 0, total: 0, age: 0, budget: 0 };
  const a = acc[k]; a.n++;
  for (const key of Object.keys(d) as (keyof typeof d)[]) a[key] += d[key];
};

const sdLog: string[] = [];
const wxi: { ovrRankAtPos: number; tier: number; country: string; teamPos: number; n: number; pos: string }[] = [];
for (let s = 0; s < SEASONS; s++) {
  const before = league;
  {
    // Raw (pre-normalization) composite spread of each Big 5 top flight: the
    // sd the engine divides by. Smaller sd = every in-season wobble (injury,
    // sub, winter signing) is worth more z.
    const pm = new Map(before.players.map((p) => [p.pid, p]));
    const sds: number[] = []; const rng5: number[] = [];
    for (const comp of before.competitions.filter((c) => c.tier === 1 && BIG5.has(c.country))) {
      const vals = before.teams.filter((t) => t.compId === comp.id).map((t) => {
        const roster = t.roster.map((p) => pm.get(p)!).filter((p) => p && !p.injury);
        const slots = teamSlots(t);
        const c = rollupComposites(withSlots(resolveXI(roster, slots, null), slots), t.name);
        return (c.attack + c.defense + c.control) / 3;
      });
      const m = vals.reduce((a, b) => a + b, 0) / vals.length;
      sds.push(Math.sqrt(vals.reduce((a, b) => a + (b - m) ** 2, 0) / vals.length));
      rng5.push(Math.max(...vals) - Math.min(...vals));
    }
    sdLog.push(`season ${s + 1}: Big 5 raw composite sd ${(sds.reduce((a, b) => a + b, 0) / sds.length).toFixed(4)}  range ${(rng5.reduce((a, b) => a + b, 0) / rng5.length).toFixed(4)}`);
  }
  const rostered0 = new Set(before.teams.flatMap((t) => t.roster));
  league = simThrough(league, "season", rng);
  league = simOffseason(league, rng);
  const p0 = new Map(before.players.map((p) => [p.pid, p]));
  const p1 = new Map(league.players.map((p) => [p.pid, p]));
  const teams1 = new Map(league.teams.map((t) => [t.tid, t]));
  {
    // World Team of the Year makeup.
    const entry = league.seasonHistory.at(-1)!;
    const compOf = new Map(league.competitions.map((c) => [c.id, c]));
    const t1Players = league.players.flatMap((p) => {
      const st = statsFor(p, entry.season);
      const cid = st ? entry.compsByTid[st.tid] : undefined;
      return st && cid !== undefined && compOf.get(cid)!.tier === 1 && st.appearances >= 19 ? [{ p, st, cid }] : [];
    });
    entry.world.worldTeamOfYear.forEach((pid, i) => {
      if (pid === null) return;
      const me = league.players.find((p) => p.pid === pid);
      const st = me && statsFor(me, entry.season);
      if (!me || !st) return;
      const ovr0 = p0.get(pid)?.ovr ?? me.ovr;
      const cid = entry.compsByTid[st.tid];
      const comp = compOf.get(cid)!;
      const pos = TOTS_SLOTS[i];
      const rank = 1 + t1Players.filter((x) => x.p.pos === pos && (p0.get(x.p.pid)?.ovr ?? x.p.ovr) > ovr0).length;
      const rows = entry.table.filter((r) => entry.compsByTid[r.tid] === cid).sort((a, b) => b.points - a.points || b.gd - a.gd);
      wxi.push({ ovrRankAtPos: rank, tier: comp.tier, country: comp.country, teamPos: 1 + rows.findIndex((r) => r.tid === st.tid), n: rows.length, pos });
    });
  }
  for (const comp of before.competitions) {
    if (comp.tier !== 1 || (SCOPE === "big5" && !BIG5.has(comp.country))) continue;
    const ts = before.teams.filter((t) => t.compId === comp.id);
    const pw = (pids: number[], map: Map<number, Player>, slots: ReturnType<typeof teamSlots>) =>
      power(pids.map((p) => map.get(p)).filter((p): p is Player => !!p), slots);
    const rows = ts.map((t) => {
      const t1 = teams1.get(t.tid)!;
      const slots = teamSlots(t);
      const P0 = pw(t.roster, p0, slots);
      const alive = t.roster.filter((p) => p1.has(p));
      const P1 = pw(alive, p1, slots);
      const stay = alive.filter((p) => t1.roster.includes(p));
      const Pd = pw(stay, p1, slots);
      const arrivals = t1.roster.filter((p) => !t.roster.includes(p));
      const youth = arrivals.filter((p) => !rostered0.has(p));
      const Py = pw([...stay, ...youth], p1, slots);
      const P2 = pw(t1.roster, p1, teamSlots(t1));
      const ages = t.roster.map((p) => before.season - (p0.get(p)?.born ?? before.season));
      return { P0, d: { dev: P1 - P0, out: Pd - P1, youth: Py - Pd, inn: P2 - Py, total: P2 - P0,
        age: ages.reduce((a, b) => a + b, 0) / ages.length, budget: t.budget / 1e6 } };
    });
    const sorted = [...rows].sort((a, b) => b.P0 - a.P0);
    const third = Math.ceil(sorted.length / 3);
    sorted.forEach((r, i) => add(i < third ? "1 top third" : i < 2 * third ? "2 middle third" : "3 bottom third", r.d));
  }
  console.error(`seed ${SEED} season ${s + 1}/${SEASONS}`);
}
console.log(`seed ${SEED}, ${SEASONS} seasons, ${SCOPE} top flights. Mean preseason-to-preseason change in squad power (OVR pts) per club-season:`);
console.log("tercile            n    dev(aging)   out    youth     in    total | mean age  budget(M)");
for (const [k, a] of Object.entries(acc).sort()) {
  const f = (x: number) => (x / a.n >= 0 ? "+" : "") + (x / a.n).toFixed(2);
  console.log(`${k.padEnd(16)} ${String(a.n).padStart(4)}   ${f(a.dev).padStart(7)}  ${f(a.out).padStart(6)}  ${f(a.youth).padStart(6)}  ${f(a.inn).padStart(6)}  ${f(a.total).padStart(6)} | ${(a.age / a.n).toFixed(1).padStart(6)}  ${(a.budget / a.n).toFixed(1).padStart(7)}`);
}
console.log("\n" + sdLog.join("\n"));
if (wxi.length) {
  const med = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
  console.log(`\nWorld Team of the Year, ${wxi.length} places: OVR rank at his position among world top-flight regulars median ${med(wxi.map((x) => x.ovrRankAtPos))}, rank>20 ${wxi.filter((x) => x.ovrRankAtPos > 20).length}`);
  console.log(`  from Big 5 ${wxi.filter((x) => BIG5.has(x.country)).length}, club top-4 ${wxi.filter((x) => x.teamPos <= 4).length}, club champion ${wxi.filter((x) => x.teamPos === 1).length}, club bottom half ${wxi.filter((x) => x.teamPos > x.n / 2).length}`);
  console.log(`  countries: ${[...new Set(wxi.map((x) => x.country))].map((c) => `${c} ${wxi.filter((x) => x.country === c).length}`).join(", ")}`);
}
