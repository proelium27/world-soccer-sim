import { describe, it, expect } from "vitest";
import { makeLeague } from "../../helpers/league.js";
import type { LeagueStore } from "../../../src/core/leagueState.js";
import {
  budgetCap, capCredit, clampBudget, financeScaleFor, settleSeasonEnd, chargeSeasonStart,
  seasonRevenue,
} from "../../../src/core/finance/budget.js";
import { BASE_SEASON_BUDGET } from "../../../src/core/constants.js";
import { executeTransfer } from "../../../src/core/transfers/negotiation.js";
import { executeLoan } from "../../../src/core/loans.js";
import type { TransferClause } from "../../../src/core/transfers/clauses.js";

// Bug #2: a sale credited to a club near its savings ceiling had the excess
// deleted by clampBudget. Fixed for the USER only; AI clubs must not move.

const capOf = (l: LeagueStore, tid: number): number => {
  const t = l.teams.find((x) => x.tid === tid)!;
  return budgetCap(
    financeScaleFor(l.competitions, t.compId, t.tid, l.meta.userTid, l.difficulty),
    t.hype,
  );
};
const budgetOf = (l: LeagueStore, tid: number): number => l.teams.find((t) => t.tid === tid)!.budget;
const withBudget = (l: LeagueStore, tid: number, budget: number): LeagueStore => ({
  ...l,
  teams: l.teams.map((t) => (t.tid === tid ? { ...t, budget } : t)),
});

describe("capCredit", () => {
  it("is exactly clampBudget for an AI club, for every kind and direction", () => {
    for (const scale of [0.36, 0.6, 1, 1.2]) {
      for (const hype of [0, 37, 100]) {
        const cap = budgetCap(scale, hype);
        for (const prev of [-5e7, 0, cap * 0.5, cap, cap * 1.5]) {
          for (const delta of [-3e7, 0, 1e6, cap]) {
            const next = prev + delta;
            const want = clampBudget(next, scale, hype);
            expect(capCredit(prev, next, scale, hype, false, "sale")).toBe(want);
            expect(capCredit(prev, next, scale, hype, false, "income")).toBe(want);
          }
        }
      }
    }
  });

  it("never caps a sale receipt for the user", () => {
    const cap = budgetCap(1, 50);
    expect(capCredit(cap - 1e6, cap + 4e7, 1, 50, true, "sale")).toBe(cap + 4e7);
  });

  it("caps user income at the ceiling but never below the balance he already has", () => {
    const cap = budgetCap(1, 50);
    // Below the line: income fills up to the ceiling and no further.
    expect(capCredit(cap - 1e6, cap + 1e7, 1, 50, true, "income")).toBe(cap);
    // Already above it: income adds nothing, but nothing is taken away either.
    expect(capCredit(cap + 5e7, cap + 6e7, 1, 50, true, "income")).toBe(cap + 5e7);
    // A net debit passes straight through.
    expect(capCredit(cap + 5e7, cap + 2e7, 1, 50, true, "income")).toBe(cap + 2e7);
  });
});

describe("season settlement keeps a user's balance above the ceiling", () => {
  it("is unchanged for AI clubs (the default)", () => {
    const cap = budgetCap(1, 60);
    const prev = cap + 3e7;
    const r = seasonRevenue(1, 60, 1);
    expect(settleSeasonEnd(prev, 1, 60, 0, 1)).toBe(clampBudget(prev + r.successPayout + r.hypeRevenue, 1, 60));
    expect(chargeSeasonStart(prev, 1e6, 1, 60)).toBe(clampBudget(prev + BASE_SEASON_BUDGET - 1e6, 1, 60));
  });

  it("does not snap the user back down to the ceiling", () => {
    const cap = budgetCap(1, 60);
    const prev = cap + 3e7;
    expect(settleSeasonEnd(prev, 1, 60, 0, 1, undefined, true)).toBe(prev);
    expect(chargeSeasonStart(prev, 1e6, 1, 60, true)).toBe(prev);
    // Wages above the allocation still cost him in full.
    const wages = BASE_SEASON_BUDGET + 2e7;
    expect(chargeSeasonStart(prev, wages, 1, 60, true)).toBe(prev + BASE_SEASON_BUDGET - wages);
  });
});

describe("a sale near the ceiling", () => {
  const base = makeLeague(0, 1);
  const userTid = base.meta.userTid;
  const aiA = base.teams.find((t) => t.tid !== userTid)!.tid;
  const aiB = base.teams.find((t) => t.tid !== userTid && t.tid !== aiA)!.tid;
  const fee = 6e7;

  it("pays the user the whole fee", () => {
    const pid = base.teams.find((t) => t.tid === userTid)!.roster[0];
    const start = capOf(base, userTid) - 1e7;
    const league = withBudget(base, userTid, start);
    const out = executeTransfer(league, pid, userTid, aiA, fee, 0, league.season, "summer");
    expect(budgetOf(out, userTid)).toBe(start + fee);
    expect(budgetOf(out, userTid)).toBeGreaterThan(capOf(out, userTid));
  });

  it("still clamps an AI seller exactly as before", () => {
    const pid = base.teams.find((t) => t.tid === aiA)!.roster[0];
    const start = capOf(base, aiA) - 1e7;
    const league = withBudget(base, aiA, start);
    const out = executeTransfer(league, pid, aiA, aiB, fee, 0, league.season, "summer");
    const t = league.teams.find((x) => x.tid === aiA)!;
    const scale = financeScaleFor(league.competitions, t.compId, t.tid, userTid, league.difficulty);
    expect(budgetOf(out, aiA)).toBe(clampBudget(start + fee, scale, t.hype));
    expect(budgetOf(out, aiA)).toBe(capOf(league, aiA));
  });

  it("pays a sell-on owed to the user in full", () => {
    const pid = base.teams.find((t) => t.tid === aiA)!.roster[0];
    const start = capOf(base, userTid);
    const clause = {
      kind: "sellOn", pid, beneficiaryTid: userTid, obligorTid: aiA,
      season: base.season, expires: base.season + 6, baseFee: 0, share: 0.25,
    } as TransferClause;
    const league: LeagueStore = { ...withBudget(base, userTid, start), transferClauses: [clause] };
    const out = executeTransfer(league, pid, aiA, aiB, fee, 0, league.season, "summer");
    expect(budgetOf(out, userTid)).toBe(start + fee * 0.25);
  });

  it("pays the user a loan fee in full, and clamps an AI parent as before", () => {
    const userPid = base.teams.find((t) => t.tid === userTid)!.roster[0];
    const userStart = capOf(base, userTid);
    const out = executeLoan(
      withBudget(base, userTid, userStart), userPid, userTid, aiA, 1, 5e6, base.season, "summer",
    );
    expect(budgetOf(out, userTid)).toBe(userStart + 5e6);

    const aiPid = base.teams.find((t) => t.tid === aiA)!.roster[0];
    const aiStart = capOf(base, aiA);
    const out2 = executeLoan(withBudget(base, aiA, aiStart), aiPid, aiA, aiB, 1, 5e6, base.season, "summer");
    expect(budgetOf(out2, aiA)).toBe(aiStart);
  });
});
