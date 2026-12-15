/**
 * Personal-terms strategy probe (PR #427 review): does reading the player's
 * mood pay, and can any fixed script sign everyone near his floor?
 *
 *   SEED=1 BUYERS=0,40 npx tsx scripts/personalTermsProbe.ts
 *
 * For each buyer, opens personal terms with every reachable target (fee agreed
 * at the club's reservation price, winter window) and plays several scripts
 * through the pure respondToTerms, using only what the page shows: his ask,
 * his current wage and his mood. Reports, per script: sign rate, how far over
 * his hidden floor the signing landed, and what share of his ask was paid.
 */
import { createLeagueState, type LeagueStore } from "../src/core/leagueState.js";
import { mulberry32 } from "../src/engine/rng.js";
import {
  makeTransferOffer, reservationPrice, currentNegotiations, isForSale,
} from "../src/core/transfers/negotiation.js";
import {
  respondToTerms, roundSalary, type PersonalTerms, type TermsOffer, type TermsMood,
} from "../src/core/transfers/personalTerms.js";

const SEED = Number(process.env.SEED ?? 1);
const BUYERS = (process.env.BUYERS ?? "0,40").split(",").map(Number);

interface Target { terms: PersonalTerms; current: number; ovr: number }

function targetsFor(userTid: number): { name: string; targets: Target[] } {
  const base = createLeagueState(userTid, mulberry32(SEED), SEED);
  const league: LeagueStore = {
    ...base,
    schedule: base.schedule.filter((g) => g.matchday >= 20),
    teams: base.teams.map((t) => (t.tid === userTid ? { ...t, budget: 5e9 } : t)),
  };
  const pm = new Map(league.players.map((p) => [p.pid, p]));
  const targets: Target[] = [];
  for (const seller of league.teams) {
    if (seller.tid === userTid) continue;
    for (const pid of seller.roster.slice(0, 6)) {
      if (!isForSale(seller, pm, pid)) continue;
      const p = pm.get(pid)!;
      const after = makeTransferOffer(league, pid, reservationPrice(league.lid, league.season, "winter", p));
      const n = currentNegotiations(after).find((x) => x.pid === pid);
      if (n?.status === "terms" && n.terms) targets.push({ terms: n.terms, current: p.contract.salary, ovr: p.ovr });
    }
    if (targets.length >= 400) break;
  }
  return { name: league.teams.find((t) => t.tid === userTid)!.name, targets };
}

type Step = (t: Target, counter: TermsOffer | null, round: number) => TermsOffer | "sign" | "stop";

/** Play one script against one target. Returns the salary signed for, or null. */
function play(t: Target, step: Step): number | null {
  let terms: PersonalTerms = { ...t.terms, offers: [], counter: null };
  for (let round = 0; round < 3; round++) {
    const move = step(t, terms.counter, round);
    if (move === "stop") return null;
    if (move === "sign") return (terms.counter ?? terms.ask).salary;
    const r = respondToTerms(terms, move);
    if (r.kind === "accepted") return move.salary;
    if (r.kind === "walked") return null;
    terms = { ...terms, offers: [...terms.offers, move], counter: r.counter };
  }
  return terms.counter ? terms.counter.salary : null;
}

const at = (t: Target, salary: number): TermsOffer => ({ salary: roundSalary(salary), lengthSeasons: t.terms.ask.lengthSeasons });
/** A point between his current wage (0) and his ask (1): the only scale the page gives you. */
const raiseAt = (t: Target, x: number) => at(t, t.current + (t.terms.ask.salary - t.current) * x);

const SCRIPTS: Record<string, Step> = {
  "sign at his ask": () => "sign",
  "offer current wage, then sign": (t, _c, r) => (r === 0 ? at(t, t.current) : "sign"),
  "88% of ask, midpoint, sign": (t, c, r) =>
    r === 0 ? at(t, t.terms.ask.salary * 0.88)
    : r === 1 && c ? at(t, (c.salary + t.terms.ask.salary * 0.88) / 2) : "sign",
  ...Object.fromEntries([0.8, 0.85, 0.9, 0.95].map((f) => [
    `${Math.round(f * 100)}% of ask, then sign`,
    ((t, _c, r) => (r === 0 ? at(t, t.terms.ask.salary * f) : "sign")) as Step,
  ])),
  ...Object.fromEntries([0.4, 0.6, 0.8].map((x) => [
    `${Math.round(x * 100)}% of the raise, then sign`,
    ((t, _c, r) => (r === 0 ? raiseAt(t, x) : "sign")) as Step,
  ])),
  ...Object.fromEntries([0.3, 0.5, 0.7].map((x) => [
    `${Math.round(x * 100)}% of raise, split the difference, sign`,
    ((t, c, r) => (r === 0 ? raiseAt(t, x)
      : r === 1 && c ? at(t, (c.salary + raiseAt(t, x).salary) / 2) : "sign")) as Step,
  ])),
  "MOOD-AWARE ladder (keen 20% / open 45% / hard 92%), split, sign": (t, c, r) => {
    const x: Record<TermsMood, number> = { keen: 0.2, open: 0.45, hard: 0.92 };
    return r === 0 ? raiseAt(t, x[t.terms.mood])
      : r === 1 && c ? at(t, (c.salary + raiseAt(t, x[t.terms.mood]).salary) / 2) : "sign";
  },
  "MOOD-AWARE one offer (keen 45% / open 72% / hard 96% of raise)": (t, _c, r) => {
    const x: Record<TermsMood, number> = { keen: 0.45, open: 0.72, hard: 0.96 };
    return r === 0 ? raiseAt(t, x[t.terms.mood]) : "sign";
  },
};

for (const buyer of BUYERS) {
  const { name, targets } = targetsFor(buyer);
  const moods = { keen: 0, open: 0, hard: 0 };
  for (const t of targets) moods[t.terms.mood]++;
  const clamp = targets.filter((t) => t.terms.floor <= t.terms.minSalary).length;
  console.log(`\n${name} (tid ${buyer}), ${targets.length} targets; moods ${JSON.stringify(moods)}; floor at the minimum raise ${(100 * clamp / targets.length).toFixed(0)}%`);
  console.log("script".padEnd(66), "signed", " over floor", " of ask");
  for (const [label, step] of Object.entries(SCRIPTS)) {
    let signed = 0, over = 0, ofAsk = 0;
    for (const t of targets) {
      const paid = play(t, step);
      if (paid === null) continue;
      signed++; over += paid / t.terms.floor - 1; ofAsk += paid / t.terms.ask.salary;
    }
    const pct = (x: number) => `${(100 * x).toFixed(1)}%`.padStart(7);
    console.log(label.padEnd(66), pct(signed / targets.length), pct(signed ? over / signed : 0), "  ", pct(signed ? ofAsk / signed : 0));
  }
  // Room he leaves (ask-to-floor gap as a share of his ask), by OVR band: the
  // best players should leave the least.
  const p50 = (xs: number[]) => xs.length ? xs.slice().sort((a, b) => a - b)[Math.floor((xs.length - 1) / 2)] : NaN;
  const gap = (t: Target) => 1 - t.terms.floor / t.terms.ask.salary;
  const band = (lo: number, hi: number) => targets.filter((t) => t.ovr >= lo && t.ovr < hi).map(gap);
  console.log(`room left p50 (ask-to-floor gap / ask): OVR<80 ${(100 * p50(band(0, 80))).toFixed(1)}%, 80-86 ${(100 * p50(band(80, 87))).toFixed(1)}%, 87+ ${(100 * p50(band(87, 200))).toFixed(1)}%`);
  // The review's veteran + longer-contract check: current wage on two seasons more.
  const vets = targets.filter((t) => t.terms.age >= 30);
  const vetSigned = vets.filter((t) => respondToTerms(
    { ...t.terms, offers: [], counter: null },
    { salary: t.current, lengthSeasons: Math.min(4, t.terms.ask.lengthSeasons + 2) },
  ).kind === "accepted").length;
  console.log(`veterans: current wage on +2 seasons signs ${vetSigned}/${vets.length}`);
}
