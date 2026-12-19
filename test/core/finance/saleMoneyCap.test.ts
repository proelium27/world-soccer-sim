import { describe, it, expect } from "vitest";
import { makeLeague } from "../../helpers/league.js";
import type { LeagueStore } from "../../../src/core/leagueState.js";
import {
  budgetCap, capCredit, clampBudget, financeScaleFor, settleSeasonEnd, chargeSeasonStart,
  seasonRevenue, saleSurplusAfter, creditTeam,
} from "../../../src/core/finance/budget.js";
import { BASE_SEASON_BUDGET } from "../../../src/core/constants.js";
import { acquisitionWageCharge, executeTransfer } from "../../../src/core/transfers/negotiation.js";
import { executeLoan } from "../../../src/core/loans.js";
import type { TransferClause } from "../../../src/core/transfers/clauses.js";
import { switchClub } from "../../../src/core/manager/switchClub.js";
import { beginAutopilot } from "../../../src/core/autopilot.js";

// Bug #2: a sale credited to a club near its savings ceiling had the excess
// deleted by clampBudget. Fixed for the USER only; AI clubs must not move, and
// neither may a user club that never sold (the unmanaged one in audits).

const capOf = (l: LeagueStore, tid: number): number => {
  const t = l.teams.find((x) => x.tid === tid)!;
  return budgetCap(
    financeScaleFor(l.competitions, t.compId, t.tid, l.meta.userTid, l.difficulty),
    t.hype,
  );
};
const teamOf = (l: LeagueStore, tid: number) => l.teams.find((t) => t.tid === tid)!;
const budgetOf = (l: LeagueStore, tid: number): number => teamOf(l, tid).budget;
const withBudget = (l: LeagueStore, tid: number, budget: number, saleSurplus?: number): LeagueStore => ({
  ...l,
  teams: l.teams.map((t) => (t.tid === tid
    ? { ...t, budget, ...(saleSurplus !== undefined ? { saleSurplus } : {}) }
    : t)),
});

const SCALES = [0.36, 0.6, 1, 1.2];
const HYPES = [0, 37, 100];

describe("capCredit", () => {
  it("is exactly clampBudget for an AI club, for every kind and direction", () => {
    for (const scale of SCALES) {
      for (const hype of HYPES) {
        const cap = budgetCap(scale, hype);
        for (const prev of [-5e7, 0, cap * 0.5, cap, cap * 1.5]) {
          for (const delta of [-3e7, 0, 1e6, cap]) {
            const next = prev + delta;
            const want = clampBudget(next, scale, hype);
            for (const surplus of [0, 1e8]) {
              expect(capCredit(prev, next, scale, hype, false, "sale", surplus)).toBe(want);
              expect(capCredit(prev, next, scale, hype, false, "income", surplus)).toBe(want);
            }
          }
        }
      }
    }
  });

  it("is exactly clampBudget for USER income when he has no sale surplus", () => {
    // The unmanaged user in a headless audit never sells, so this is what keeps
    // audits byte-identical, including a balance left above a shrunken ceiling.
    for (const scale of SCALES) {
      for (const hype of HYPES) {
        const cap = budgetCap(scale, hype);
        for (const prev of [-5e7, 0, cap * 0.5, cap, cap * 1.5]) {
          for (const delta of [-3e7, 0, 1e6, cap]) {
            const next = prev + delta;
            expect(capCredit(prev, next, scale, hype, true, "income", 0))
              .toBe(clampBudget(next, scale, hype));
          }
        }
      }
    }
  });

  it("never caps a sale receipt for the user", () => {
    const cap = budgetCap(1, 50);
    expect(capCredit(cap - 1e6, cap + 4e7, 1, 50, true, "sale")).toBe(cap + 4e7);
  });

  it("lets income neither add to nor cut down the user's sale money", () => {
    const cap = budgetCap(1, 50);
    // Below the line: income fills up to the ceiling and no further.
    expect(capCredit(cap - 1e6, cap + 1e7, 1, 50, true, "income", 0)).toBe(cap);
    // $50M above it, all from a sale: income adds nothing, takes nothing.
    expect(capCredit(cap + 5e7, cap + 6e7, 1, 50, true, "income", 5e7)).toBe(cap + 5e7);
    // A net debit passes straight through.
    expect(capCredit(cap + 5e7, cap + 2e7, 1, 50, true, "income", 5e7)).toBe(cap + 2e7);
    // Only $20M of the excess is sale money: the other $30M is still trimmed.
    expect(capCredit(cap + 5e7, cap + 6e7, 1, 50, true, "income", 2e7)).toBe(cap + 2e7);
  });
});

describe("saleSurplusAfter", () => {
  const cap = budgetCap(1, 50);
  it("records what a sale took the user above the line", () => {
    expect(saleSurplusAfter(cap - 1e7, cap + 3e7, 1, 50, 0, "sale")).toBe(3e7);
    expect(saleSurplusAfter(cap + 3e7, cap + 5e7, 1, 50, 3e7, "sale")).toBe(5e7);
  });
  it("shrinks to what is still above the line after spending, and never grows from income", () => {
    expect(saleSurplusAfter(cap + 1e7, cap + 1e7, 1, 50, 5e7, "income")).toBe(1e7);
    expect(saleSurplusAfter(cap - 1e7, cap, 1, 50, 5e7, "income")).toBe(0);
  });
  it("creditTeam leaves an AI club's object shape alone", () => {
    expect(creditTeam({ budget: 1, hype: 50 }, 2, 1, false, "sale")).toEqual({ budget: 2 });
  });
});

describe("season settlement", () => {
  it("is unchanged for AI clubs (no surplus argument)", () => {
    const cap = budgetCap(1, 60);
    const prev = cap + 3e7;
    const r = seasonRevenue(1, 60, 1);
    expect(settleSeasonEnd(prev, 1, 60, 0, 1)).toBe(clampBudget(prev + r.successPayout + r.hypeRevenue, 1, 60));
    expect(chargeSeasonStart(prev, 1e6, 1, 60)).toBe(clampBudget(prev + BASE_SEASON_BUDGET - 1e6, 1, 60));
  });

  it("does not snap the user's sale money back down to the ceiling", () => {
    const cap = budgetCap(1, 60);
    const prev = cap + 3e7;
    expect(settleSeasonEnd(prev, 1, 60, 0, 1, undefined, 3e7)).toBe(prev);
    expect(chargeSeasonStart(prev, 1e6, 1, 60, 3e7)).toBe(prev);
    // Wages above the allocation still cost him in full.
    const wages = BASE_SEASON_BUDGET + 2e7;
    expect(chargeSeasonStart(prev, wages, 1, 60, 3e7)).toBe(prev + BASE_SEASON_BUDGET - wages);
  });
});

describe("a sale near the ceiling", () => {
  const base = makeLeague(0, 1);
  const userTid = base.meta.userTid;
  const aiA = base.teams.find((t) => t.tid !== userTid)!.tid;
  const aiB = base.teams.find((t) => t.tid !== userTid && t.tid !== aiA)!.tid;
  const fee = 6e7;

  it("pays the user the whole fee and records the surplus", () => {
    const pid = teamOf(base, userTid).roster[0];
    const start = capOf(base, userTid) - 1e7;
    const league = withBudget(base, userTid, start);
    // A mid-season sale also hands back the rest of his season wages, which is sale money too.
    const refund = acquisitionWageCharge(league, league.players.find((p) => p.pid === pid)!);
    const out = executeTransfer(league, pid, userTid, aiA, fee, 0, league.season, "summer");
    expect(budgetOf(out, userTid)).toBe(start + fee + refund);
    expect(teamOf(out, userTid).saleSurplus).toBe(start + fee + refund - capOf(out, userTid));
  });

  it("still clamps an AI seller exactly as before, and adds no field to it", () => {
    const pid = teamOf(base, aiA).roster[0];
    const start = capOf(base, aiA) - 1e7;
    const league = withBudget(base, aiA, start);
    const out = executeTransfer(league, pid, aiA, aiB, fee, 0, league.season, "summer");
    const t = teamOf(league, aiA);
    const scale = financeScaleFor(league.competitions, t.compId, t.tid, userTid, league.difficulty);
    expect(budgetOf(out, aiA)).toBe(clampBudget(start + fee, scale, t.hype));
    expect(budgetOf(out, aiA)).toBe(capOf(league, aiA));
    expect("saleSurplus" in teamOf(out, aiA)).toBe(false);
  });

  it("pays a sell-on owed to the user in full", () => {
    const pid = teamOf(base, aiA).roster[0];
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
    const userPid = teamOf(base, userTid).roster[0];
    const userStart = capOf(base, userTid);
    const refund = acquisitionWageCharge(base, base.players.find((p) => p.pid === userPid)!);
    const out = executeLoan(
      withBudget(base, userTid, userStart), userPid, userTid, aiA, 1, 5e6, base.season, "summer",
    );
    expect(budgetOf(out, userTid)).toBe(userStart + 5e6 + refund);

    const aiPid = teamOf(base, aiA).roster[0];
    const aiStart = capOf(base, aiA);
    const out2 = executeLoan(withBudget(base, aiA, aiStart), aiPid, aiA, aiB, 1, 5e6, base.season, "summer");
    expect(budgetOf(out2, aiA)).toBe(aiStart);
  });
});

describe("the sale surplus does not outlive the manager", () => {
  // A stale surplus would later protect money that never came from a sale, so
  // it goes whenever the club stops being run by the user.
  const base = makeLeague(0, 1);
  const userTid = base.meta.userTid;
  const other = base.teams.find((t) => t.tid !== userTid)!.tid;
  const rich = withBudget(base, userTid, capOf(base, userTid) + 5e7, 5e7);

  it("is cleared on the club the user leaves", () => {
    const after = switchClub(rich, other, "left");
    expect(teamOf(after, userTid).saleSurplus).toBeUndefined();
  });

  it("is cleared when a jump hands the club to the AI", () => {
    const after = beginAutopilot(rich);
    expect(teamOf(after, userTid).saleSurplus).toBeUndefined();
  });
});
