/**
 * Is money what stops a top club buying a star? Static check on a fresh
 * world (docs/realism-audit.md addendum): star transfer values against the
 * Big 5 top-third clubs' budgets and the AI's affordability knee
 * (AI_AFFORD_FREE_FRACTION of budget, above which a buyer marks a player down).
 *
 *   SEED=1 npx tsx scripts/realismAffordProbe.ts
 */
import { mulberry32 } from "../src/engine/rng.js";
import { createLeagueState } from "../src/core/leagueState.js";
import { SPECTATOR_TID } from "../src/core/spectator.js";
import { trueTransferValue } from "../src/core/finance/valuation.js";
import { AI_AFFORD_FREE_FRACTION, AI_AFFORD_SLOPE } from "../src/core/constants.js";
const league = createLeagueState(SPECTATOR_TID, mulberry32(Number(process.env.SEED ?? 1)));
const BIG5 = new Set(["England", "Spain", "Italy", "Germany", "France"]);
const comps = new Set(league.competitions.filter((c) => c.tier === 1 && BIG5.has(c.country)).map((c) => c.id));
const teams = league.teams.filter((t) => comps.has(t.compId));
const pm = new Map(league.players.map((p) => [p.pid, p]));
const med = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const budgets = teams.map((t) => t.budget / 1e6);
for (const lo of [85, 88, 91]) {
  const ps = teams.flatMap((t) => t.roster.map((p) => pm.get(p)!)).filter((p) => p.ovr >= lo && p.ovr < lo + 3);
  const v = ps.map((p) => (trueTransferValue(p, league.season) + p.contract.salary) / 1e6);
  console.log(`OVR ${lo}-${lo + 2}: n=${ps.length}, median cost (value + a season's wage) £${med(v).toFixed(1)}M`);
}
console.log(`Big 5 top-flight budgets: median £${med(budgets).toFixed(1)}M; affordability knee = ${AI_AFFORD_FREE_FRACTION} x budget = £${(AI_AFFORD_FREE_FRACTION * med(budgets)).toFixed(1)}M; above it value is divided by 1 + ${AI_AFFORD_SLOPE} x frugality x excess share`);
