/**
 * Why doesn't club reputation keep big clubs big? Part of docs/realism-audit.md
 * (addendum). MEASUREMENT ONLY.
 *
 * Follows the chain reputation -> money -> transfer pull -> squad, for every
 * Big 5 top-flight club, all-AI world, one seed per process:
 *   1. persistence: do the clubs that start on top keep their reputation, and
 *      their squad rank?
 *   2. money: does reputation (or squad rank) turn into revenue / budget /
 *      spendable money (budget after wages)?
 *   3. pull: when a star (OVR >= STAR) moves, who buys him and who sells him?
 *      Tagged from the transfer log, by the buyer's and seller's preseason
 *      reputation rank in their own league.
 *
 *   SEED=1 SEASONS=15 npx tsx scripts/realismReputationProbe.ts
 */
import { mulberry32 } from "../src/engine/rng.js";
import { createLeagueState, type LeagueStore } from "../src/core/leagueState.js";
import { simThrough } from "../src/core/simThrough.js";
import { simOffseason } from "../src/core/offseason.js";
import { SPECTATOR_TID } from "../src/core/spectator.js";
import { resolveXI } from "../src/core/lineup/resolveXI.js";
import { teamSlots } from "../src/core/lineup/formations.js";
import { teamReputation } from "../src/core/teams/reputation.js";
import { squadStrength, statureOf, clubWealth } from "../src/core/ai/clubContext.js";
import { financeScale, seasonRevenue } from "../src/core/finance/budget.js";
import { BENCH_SIZE, TEAM_RATING_BENCH_BASE_WEIGHT, TEAM_RATING_BENCH_DECAY } from "../src/core/constants.js";
import type { Player, Position } from "../src/core/players/types.js";

const SEED = Number(process.env.SEED ?? 1);
const SEASONS = Number(process.env.SEASONS ?? 15);
const STAR = Number(process.env.STAR ?? 85);
const BIG5 = new Set(["England", "Spain", "Italy", "Germany", "France"]);

function power(roster: Player[], slots: Position[]): number {
  if (roster.length === 0) return 0;
  const xi = resolveXI(roster, slots, null);
  const ids = new Set(xi.map((p) => p.pid));
  const bench = roster.filter((p) => !ids.has(p.pid)).sort((a, b) => b.ovr - a.ovr).slice(0, BENCH_SIZE);
  let w = xi.length, s = xi.reduce((a, p) => a + p.ovr, 0);
  bench.forEach((p, i) => { const k = TEAM_RATING_BENCH_BASE_WEIGHT * TEAM_RATING_BENCH_DECAY ** i; w += k; s += p.ovr * k; });
  return s / w;
}
const rankDesc = (xs: number[]) => { const o = xs.map((x, i) => [x, i] as const).sort((a, b) => b[0] - a[0]); const r = new Array(xs.length); o.forEach(([, i], k) => { r[i] = k + 1; }); return r as number[]; };
const mean = (xs: number[]) => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN;
function spearman(a: number[], b: number[]) { const ra = rankDesc(a), rb = rankDesc(b); const n = a.length; return 1 - 6 * ra.reduce((s, x, i) => s + (x - rb[i]) ** 2, 0) / (n * (n * n - 1)); }

type Club = { tid: number; comp: number; n: number; power: number; pRank: number; rep: number; rRank: number;
  budget: number; wages: number; revenue: number; stature: number; sRank: number; finish?: number };

const rng = mulberry32(SEED);
let league: LeagueStore = createLeagueState(SPECTATOR_TID, rng);
const history: Club[][] = [];
const starMoves: { ovr: number; buyer?: Club; seller?: Club; buyerOther: string; sellerOther: string; loan: boolean; fee: number }[] = [];
const initialTop3 = new Set<number>();

for (let s = 0; s < SEASONS; s++) {
  const pm = new Map(league.players.map((p) => [p.pid, p]));
  const clubs: Club[] = [];
  for (const comp of league.competitions.filter((c) => c.tier === 1 && BIG5.has(c.country))) {
    const ts = league.teams.filter((t) => t.compId === comp.id);
    const rows = ts.map((t) => {
      const roster = t.roster.map((p) => pm.get(p)!).filter(Boolean);
      const rep = teamReputation(t);
      const wealth = clubWealth(league.competitions, comp.id, rep);
      return { tid: t.tid, comp: comp.id, n: ts.length, power: power(roster, teamSlots(t)), rep,
        budget: t.budget / 1e6, wages: roster.reduce((a, p) => a + p.contract.salary, 0) / 1e6,
        stature: statureOf(squadStrength(roster), rep, wealth), revenue: 0, pRank: 0, rRank: 0, sRank: 0 };
    });
    const pr = rankDesc(rows.map((r) => r.power)), rr = rankDesc(rows.map((r) => r.rep)), sr = rankDesc(rows.map((r) => r.stature));
    rows.forEach((r, i) => { r.pRank = pr[i]; r.rRank = rr[i]; r.sRank = sr[i]; clubs.push(r); if (s === 0 && pr[i] <= 3) initialTop3.add(r.tid); });
  }
  const byTid = new Map(clubs.map((c) => [c.tid, c]));
  const key = (t: { pid: number; fromTid: number; toTid: number; season: number; window: string }) => `${t.pid}|${t.fromTid}|${t.toTid}|${t.season}|${t.window}`;
  const seen = new Set(league.transfers.map(key));

  league = simThrough(league, "season", rng);
  const entry = () => league.seasonHistory.at(-1)!;
  league = simOffseason(league, rng);
  const e = entry();
  // finish + this season's revenue (same formula the game uses)
  for (const comp of league.competitions.filter((c) => c.tier === 1 && BIG5.has(c.country))) {
    const tids = new Set(Object.entries(e.compsByTid).filter(([, c]) => c === comp.id).map(([t]) => Number(t)));
    const rows = e.table.filter((r) => tids.has(r.tid)).sort((a, b) => b.points - a.points || b.gd - a.gd);
    rows.forEach((r, i) => {
      const c = byTid.get(r.tid);
      if (!c) return;
      c.finish = i + 1;
      const hype = league.teams.find((t) => t.tid === r.tid)?.hype ?? 0;
      c.revenue = seasonRevenue(i + 1, hype, financeScale(league.competitions, comp.id), rows.length).total / 1e6;
    });
  }
  // Star moves logged since the preseason snapshot (winter window + this offseason's summer window).
  const pmNow = new Map(league.players.map((p) => [p.pid, p]));
  const compOf = new Map(league.teams.map((t) => [t.tid, t.compId]));
  const label = (tid: number) => { const c = league.competitions.find((x) => x.id === compOf.get(tid)); return c ? `${c.country} T${c.tier}` : "free/other"; };
  for (const tr of league.transfers.filter((t) => !seen.has(key(t)))) {
    if (tr.loanReturn) continue;
    const ovr = pmNow.get(tr.pid)?.ovr ?? pm.get(tr.pid)?.ovr ?? 0;
    if (ovr < STAR) continue;
    starMoves.push({ ovr, buyer: byTid.get(tr.toTid), seller: byTid.get(tr.fromTid), buyerOther: label(tr.toTid), sellerOther: label(tr.fromTid), loan: !!tr.loanSeasons, fee: tr.fee / 1e6 });
  }
  history.push(clubs);
  console.error(`seed ${SEED} season ${s + 1}/${SEASONS}`);
}

const out: string[] = [];
const P = (x: string) => out.push(x);
P(`seed ${SEED}, ${SEASONS} seasons, Big 5 top flights, all-AI world. Star = OVR >= ${STAR}.`);

P("\n1. PERSISTENCE (clubs that were top-3 by squad in season 1)");
for (const k of [0, 2, 4, 7, 10, 14]) {
  const h = history[k]; if (!h) continue;
  const top = h.filter((c) => initialTop3.has(c.tid));
  const all = h;
  P(`  season ${String(k + 1).padStart(2)}: still in top flight ${top.length}/${initialTop3.size}  mean rep ${mean(top.map((c) => c.rep)).toFixed(1)} (league mean ${mean(all.map((c) => c.rep)).toFixed(1)})  mean rep rank ${mean(top.map((c) => c.rRank)).toFixed(1)}  mean squad rank ${mean(top.map((c) => c.pRank)).toFixed(1)}  mean stature rank ${mean(top.map((c) => c.sRank)).toFixed(1)}`);
}
P("  within-league rank correlations, averaged (season 1 -> last):");
for (const [a, b, name] of [["rep", "power", "reputation vs squad"], ["rep", "budget", "reputation vs budget"], ["power", "budget", "squad vs budget"], ["power", "wages", "squad vs wage bill"], ["rep", "revenue", "reputation vs revenue"], ["stature", "power", "stature vs squad"]] as const) {
  const per = (h: Club[]) => { const byC = new Map<number, Club[]>(); for (const c of h) { if (!byC.has(c.comp)) byC.set(c.comp, []); byC.get(c.comp)!.push(c); } return mean([...byC.values()].map((g) => spearman(g.map((c) => c[a] as number), g.map((c) => c[b] as number)))); };
  P(`    ${name.padEnd(24)} ${per(history[0]).toFixed(2)} -> ${per(history.at(-1)!).toFixed(2)}  (all-season mean ${mean(history.map(per)).toFixed(2)})`);
}

P("\n2. MONEY by reputation third within league (all seasons, £M)");
for (const [lo, hi, name] of [[1, 6, "top-rep third   "], [7, 13, "middle-rep third"], [14, 30, "bottom-rep third"]] as const) {
  const cs = history.flat().filter((c) => c.rRank >= lo && c.rRank <= hi);
  P(`  ${name} rep ${mean(cs.map((c) => c.rep)).toFixed(1)}  revenue ${mean(cs.map((c) => c.revenue)).toFixed(1)}  wages ${mean(cs.map((c) => c.wages)).toFixed(1)}  budget(preseason, after wages) ${mean(cs.map((c) => c.budget)).toFixed(1)}  squad ${mean(cs.map((c) => c.power)).toFixed(1)}  finish ${mean(cs.filter((c) => c.finish).map((c) => c.finish!)).toFixed(1)}`);
}
for (const [lo, hi, name] of [[1, 6, "top-squad third   "], [7, 13, "middle-squad third"], [14, 30, "bottom-squad third"]] as const) {
  const cs = history.flat().filter((c) => c.pRank >= lo && c.pRank <= hi);
  P(`  ${name} rep ${mean(cs.map((c) => c.rep)).toFixed(1)}  revenue ${mean(cs.map((c) => c.revenue)).toFixed(1)}  wages ${mean(cs.map((c) => c.wages)).toFixed(1)}  budget ${mean(cs.map((c) => c.budget)).toFixed(1)}`);
}

P(`\n3. PULL: ${starMoves.length} star moves (OVR >= ${STAR}, loans incl.: ${starMoves.filter((m) => m.loan).length})`);
const big5 = starMoves.filter((m) => m.buyer || m.seller);
const bucket = (c?: Club) => !c ? "outside Big5 T1" : c.rRank <= 3 ? "rep top-3" : c.rRank <= 6 ? "rep 4-6" : c.rRank <= c.n / 2 ? "rep 7-mid" : "rep bottom half";
const tally = new Map<string, number>();
for (const m of big5) { const k = `${bucket(m.seller)} -> ${bucket(m.buyer)}`; tally.set(k, (tally.get(k) ?? 0) + 1); }
for (const [k, v] of [...tally].sort((a, b) => b[1] - a[1])) P(`  ${k.padEnd(40)} ${v}`);
const net = new Map<string, number>();
for (const m of big5) { if (m.buyer) net.set(bucket(m.buyer), (net.get(bucket(m.buyer)) ?? 0) + 1); if (m.seller) net.set(bucket(m.seller), (net.get(bucket(m.seller)) ?? 0) - 1); }
P(`  net star flow by reputation bucket: ${[...net].map(([k, v]) => `${k} ${v >= 0 ? "+" : ""}${v}`).join(", ")}`);
const within = big5.filter((m) => m.buyer && m.seller && m.buyer.comp === m.seller.comp);
P(`  same-league star moves: ${within.length}; buyer has higher reputation in ${within.filter((m) => m.buyer!.rep > m.seller!.rep).length}, higher squad in ${within.filter((m) => m.buyer!.power > m.seller!.power).length}`);
P(`  where Big 5 stars went when they left the Big 5 top flights: ${[...new Set(big5.filter((m) => m.seller && !m.buyer).map((m) => m.buyerOther))].map((k) => `${k} ${big5.filter((m) => m.seller && !m.buyer && m.buyerOther === k).length}`).join(", ")}`);
console.log(out.join("\n"));
