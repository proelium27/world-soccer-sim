import { describe, it, expect } from "vitest";
import { makeLeague } from "../../helpers/league.js";
import {
  makeTransferOffer, acceptCounterOffer, currentNegotiations, isForSale, reservationPrice,
  offerPersonalTerms, acceptPlayerTerms, withdrawFromTerms, termsBlockReason,
  settleUnsignedTerms, pendingTerms,
} from "../../../src/core/transfers/negotiation.js";
import {
  openingDemand, respondToTerms, needAt, askAt, roundSalary, offerStrength, playerTemperament,
  TERMS_SEED_SALT, TERMS_ROLL_COUNT, type PersonalTerms,
} from "../../../src/core/transfers/personalTerms.js";
import { contractTerms } from "../../../src/core/contracts.js";
import { transferWindowState } from "../../../src/core/transfers/window.js";
import { difficultyProfile } from "../../../src/core/constants.js";
import type { LeagueStore } from "../../../src/core/leagueState.js";
import { spendPolicy } from "../../../src/core/finance/debt.js";
import { financeScaleFor } from "../../../src/core/finance/budget.js";
import type { Player } from "../../../src/core/players/types.js";
import {
  TERMS_MAX_ROUNDS, TERMS_LENGTH_PREMIUM, TERMS_MOOD_KEEN_GIVE, TERMS_MOOD_OPEN_GIVE,
  TERMS_MIN_RAISE,
} from "../../../src/core/constants.js";
import { INTEREST_KEEN } from "../../../src/core/transfers/playerChoice.js";

/** A league sitting in the winter window with a rich user club. */
function windowLeague(seed = 1): LeagueStore {
  const league = makeLeague(0, seed);
  return {
    ...league,
    schedule: league.schedule.filter((g) => g.matchday >= 20),
    teams: league.teams.map((t) => (t.tid === 0 ? { ...t, budget: 500_000_000 } : t)),
  };
}

function firstTarget(league: LeagueStore): { pid: number; sellerTid: number } {
  const seller = league.teams[1];
  const playerMap = new Map(league.players.map((p) => [p.pid, p]));
  const pid = seller.roster.find((q) => isForSale(seller, playerMap, q))!;
  return { pid, sellerTid: seller.tid };
}

function price(league: LeagueStore, pid: number): number {
  const ws = transferWindowState(league);
  const player = league.players.find((p) => p.pid === pid)!;
  return reservationPrice(
    league.lid, ws.season!, ws.window!, player, difficultyProfile(league.difficulty).buyPriceScale,
  );
}

/** Fee agreed, talks at personal terms. */
function atTerms(): { league: LeagueStore; base: LeagueStore; pid: number; sellerTid: number; terms: PersonalTerms } {
  const base = windowLeague();
  const { pid, sellerTid } = firstTarget(base);
  const league = makeTransferOffer(base, pid, price(base, pid));
  const n = currentNegotiations(league).find((x) => x.pid === pid)!;
  expect(n.status).toBe("terms");
  return { league, base, pid, sellerTid, terms: n.terms! };
}

function fakePlayer(ovr: number, salary: number, born = 1999, expiresSeason = 2028): Player {
  return { pid: 7, ovr, born, contract: { salary, expiresSeason } } as unknown as Player;
}

const MID = Array.from({ length: TERMS_ROLL_COUNT }, () => 0.5);
const S = 2025;

/** The share of his raise (ask over current pay) he'll give up. */
const giveOf = (d: { ask: { salary: number }; floor: number }, current: number) =>
  1 - (d.floor - current) / (d.ask.salary - current);

describe("openingDemand: the haggle differs per player", () => {
  it("never moves for nothing: his floor is at least his pay plus the minimum raise, after rounding", () => {
    // $40,040/wk: rounding to the nearest $100 must not undercut the minimum.
    const p = fakePlayer(60, 52 * 40_040);
    const d = openingDemand(p, S, 0.5, 0, [1, ...MID.slice(1)]);
    expect(d.minSalary).toBeGreaterThanOrEqual(p.contract.salary * (1 + TERMS_MIN_RAISE));
    expect(d.floor).toBeGreaterThanOrEqual(d.minSalary);
    expect(d.ask.salary).toBeGreaterThan(d.floor);
  });

  it("starts from the higher of his pay and the standard rate", () => {
    const p = fakePlayer(80, 52 * 1_000);
    const d = openingDemand(p, S, 0, 0.5, MID);
    expect(d.ask.salary).toBeGreaterThan(contractTerms(p, S).salary);
    expect(d.ask.lengthSeasons).toBe(contractTerms(p, S).lengthSeasons);
  });

  it("a lukewarm player needs much more and gives up less of his raise than a keen one", () => {
    const p = fakePlayer(80, 52 * 30_000);
    const keen = openingDemand(p, S, INTEREST_KEEN, 0.5, MID);
    const cool = openingDemand(p, S, -0.04, 0.5, MID);
    expect(cool.ask.salary).toBeGreaterThan(keen.ask.salary);
    expect(cool.floor / keen.floor).toBeGreaterThan(1.1);
    expect(giveOf(cool, p.contract.salary)).toBeLessThan(giveOf(keen, p.contract.salary) - 0.15);
  });

  it("a star asks far more and gives up less of it than a squad player", () => {
    const pay = 52 * 30_000;
    const star = openingDemand(fakePlayer(91, pay), S, 0.05, 0.5, MID);
    const squad = openingDemand(fakePlayer(72, pay), S, 0.05, 0.5, MID);
    expect(star.ask.salary / squad.ask.salary).toBeGreaterThan(1.3);
    expect(giveOf(star, pay)).toBeLessThan(giveOf(squad, pay));
  });

  it("the best players leave the least room, even though they ask the most", () => {
    const room = (d: { ask: { salary: number }; floor: number }) => 1 - d.floor / d.ask.salary;
    const pay = 52 * 30_000;
    const star = openingDemand(fakePlayer(91, pay), S, 0.05, 0.5, MID);
    const squad = openingDemand(fakePlayer(72, pay), S, 0.05, 0.5, MID);
    expect(star.ask.salary).toBeGreaterThan(squad.ask.salary);
    expect(room(star)).toBeLessThan(room(squad) * 0.6);
  });

  it("a veteran on an expiring deal gives up more of his raise than a prime player tied down", () => {
    const pay = 52 * 25_000;
    const vet = openingDemand(fakePlayer(78, pay, S - 33, S + 1), S, 0.05, 0.5, MID);
    const prime = openingDemand(fakePlayer(78, pay, S - 25, S + 3), S, 0.05, 0.5, MID);
    expect(giveOf(vet, pay)).toBeGreaterThan(giveOf(prime, pay) + 0.15);
  });

  it("temperament alone separates two otherwise identical players", () => {
    const p = fakePlayer(80, 52 * 30_000);
    const easy = openingDemand(p, S, 0.05, 0, MID);
    const hard = openingDemand(p, S, 0.05, 1, MID);
    expect(hard.ask.salary / easy.ask.salary).toBeGreaterThan(1.15);
    expect(hard.floor / easy.floor).toBeGreaterThan(1.2);
  });

  it("his mood follows his give, and sets where he walks and how his price climbs", () => {
    for (const [appeal, temper] of [[INTEREST_KEEN, 0], [0.02, 0.5], [-0.04, 1]] as const) {
      const pay = 52 * 1_000;
      const d = openingDemand(fakePlayer(84, pay), S, appeal, temper, MID);
      const give = giveOf(d, pay);
      expect(d.mood).toBe(give >= TERMS_MOOD_KEEN_GIVE - 0.01 ? "keen"
        : give >= TERMS_MOOD_OPEN_GIVE - 0.01 ? "open" : "hard");
    }
    const keen = openingDemand(fakePlayer(70, 52 * 10_000, S - 33, S + 1), S, INTEREST_KEEN, 0, MID);
    const hard = openingDemand(fakePlayer(90, 52 * 70_000), S, -0.04, 1, MID);
    expect(keen.mood).toBe("keen");
    expect(hard.mood).toBe("hard");
    expect(hard.lowball).toBeGreaterThan(keen.lowball);
    expect(hard.irritation).toBeGreaterThan(keen.irritation);
  });

  it("temperament is fixed per save and player", () => {
    expect(playerTemperament(1, 42)).toBe(playerTemperament(1, 42));
    expect(playerTemperament(1, 42)).not.toBe(playerTemperament(1, 43));
    expect(playerTemperament(1, 42)).not.toBe(playerTemperament(2, 42));
  });

  it("uses a windowSeed salt no other mechanism uses", () => {
    // 1 reservation, 2 scout value, 3 + 1000n recommendations, 4 inbound, 5 loans, 7 commentary.
    expect([1, 2, 3, 4, 5, 7]).not.toContain(TERMS_SEED_SALT);
    expect((TERMS_SEED_SALT - 3) % 1000).not.toBe(0);
  });
});

describe("respondToTerms", () => {
  // A prime-age player on a small current wage, open to a deal.
  const terms = {
    ask: { salary: 52 * 100_000, lengthSeasons: 3 }, floor: 52 * 90_000, age: 26, minSalary: 0,
    lowball: 0.8, concede: [0.4, 0.4, 0.4], margin: [0.2, 0.2, 0.2], irritation: 0,
    offers: [] as { salary: number; lengthSeasons: number }[],
    counter: null as { salary: number; lengthSeasons: number } | null,
  };

  it("signs at or above what he needs", () => {
    expect(respondToTerms(terms, { salary: terms.floor, lengthSeasons: 3 }).kind).toBe("accepted");
  });

  it("needs more the further the length is from his preference", () => {
    expect(needAt(terms, 1)).toBeGreaterThan(needAt(terms, 3));
    expect(needAt(terms, 1)).toBe(roundSalary(terms.floor * (1 + 2 * TERMS_LENGTH_PREMIUM)));
    expect(askAt(terms, 4)).toBeGreaterThan(terms.ask.salary);
    expect(respondToTerms(terms, { salary: terms.floor, lengthSeasons: 1 }).kind).not.toBe("accepted");
  });

  it("values length by age: a veteran takes less for longer, a young player wants more", () => {
    const veteran = { ...terms, age: 31, ask: { ...terms.ask, lengthSeasons: 2 } };
    expect(needAt(veteran, 4)).toBeLessThan(needAt(veteran, 2));
    expect(needAt(veteran, 1)).toBeGreaterThan(needAt(veteran, 2));
    expect(askAt(veteran, 4)).toBeLessThan(veteran.ask.salary);
    // ...but security never takes him below his current pay.
    const paid = { ...veteran, minSalary: veteran.floor };
    expect(needAt(paid, 4)).toBe(veteran.floor);
    const young = { ...terms, age: 21 };
    expect(needAt(young, 4) - needAt(young, 3)).toBeGreaterThan(needAt(young, 2) - needAt(young, 3));
    expect(needAt(young, 4)).toBeGreaterThan(needAt(terms, 4));
    expect(needAt(young, 2)).toBeLessThan(needAt(terms, 2));
  });

  it("offerStrength orders offers exactly as he judges improvement", () => {
    const a = { salary: Math.round(terms.floor * 0.9), lengthSeasons: 3 };
    // A shorter deal needs more, so the same wage at 1 season is weaker.
    const b = { salary: a.salary, lengthSeasons: 1 };
    expect(offerStrength(terms, b)).toBeLessThan(offerStrength(terms, a));
    expect(respondToTerms({ ...terms, offers: [a] }, b).kind).toBe("walked");
  });

  it("walks below his own lowball line, which depends on his mood", () => {
    const low = Math.floor(terms.floor * 0.8) - 52;
    expect(respondToTerms(terms, { salary: low, lengthSeasons: 3 })).toEqual({ kind: "walked", reason: "lowball" });
    expect(respondToTerms({ ...terms, lowball: 0.7 }, { salary: low, lengthSeasons: 3 }).kind).toBe("countered");
  });

  it("a closer offer moves him further, so a counter doesn't reveal his floor", () => {
    const counterFor = (salary: number) => {
      const r = respondToTerms(terms, { salary, lengthSeasons: 3 });
      if (r.kind !== "countered") throw new Error("expected a counter");
      return r.counter.salary;
    };
    const a = counterFor(Math.round(terms.floor * 0.85));
    const b = counterFor(Math.round(terms.floor * 0.95));
    // A better offer moves him further, so the counter is a function of the
    // offer, not of the floor alone (the old model's 2*counter - ask = floor).
    expect(b).toBeLessThan(a);
    expect(2 * a - terms.ask.salary).not.toBe(terms.floor);
    for (const c of [a, b]) {
      expect(c).toBeGreaterThanOrEqual(terms.floor);
      expect(c).toBeLessThanOrEqual(terms.ask.salary);
    }
  });

  it("a counter always keeps a rolled share of the gap, so his counter is never his floor", () => {
    const close = respondToTerms({ ...terms, concede: [1, 1, 1] }, { salary: terms.floor - 52 * 100, lengthSeasons: 3 });
    if (close.kind !== "countered") throw new Error("expected a counter");
    expect(close.counter.salary).toBe(roundSalary(terms.floor + (terms.ask.salary - terms.floor) * 0.2));
  });

  it("each offer he turns down nudges his price up by his irritation", () => {
    const irritable = { ...terms, irritation: 0.05 };
    const o1 = { salary: Math.round(terms.floor * 0.9), lengthSeasons: 3 };
    // Exactly his original floor no longer signs him once he has turned one down.
    expect(respondToTerms(irritable, { salary: terms.floor, lengthSeasons: 3 }).kind).toBe("accepted");
    expect(respondToTerms({ ...irritable, offers: [o1] }, { salary: terms.floor, lengthSeasons: 3 }).kind)
      .not.toBe("accepted");
  });

  it("says why he walked", () => {
    const o = { salary: Math.round(terms.floor * 0.9), lengthSeasons: 3 };
    expect(respondToTerms({ ...terms, offers: [o] }, o)).toEqual({ kind: "walked", reason: "notImproving" });
    const offers = [o, { salary: Math.round(terms.floor * 0.92), lengthSeasons: 3 }];
    expect(respondToTerms({ ...terms, offers }, { salary: Math.round(terms.floor * 0.95), lengthSeasons: 3 }))
      .toEqual({ kind: "walked", reason: "outOfOffers" });
  });

  it("each counter starts from his last one and runs out of patience", () => {
    const o1 = { salary: Math.round(terms.floor * 0.88), lengthSeasons: 3 };
    const r1 = respondToTerms(terms, o1);
    if (r1.kind !== "countered") throw new Error("expected a counter");
    const o2 = { salary: Math.round(terms.floor * 0.93), lengthSeasons: 3 };
    const r2 = respondToTerms({ ...terms, offers: [o1], counter: r1.counter }, o2);
    if (r2.kind !== "countered") throw new Error("expected a counter");
    expect(r2.counter.salary).toBeLessThan(r1.counter.salary);
    // The same offer again is not an improvement.
    expect(respondToTerms({ ...terms, offers: [o1, o2], counter: r2.counter }, o2).kind).toBe("walked");
    // Out of rounds.
    const offers = Array.from({ length: TERMS_MAX_ROUNDS - 1 }, (_, i) => ({
      salary: Math.round(terms.floor * (0.85 + 0.01 * i)), lengthSeasons: 3,
    }));
    expect(respondToTerms({ ...terms, offers }, { salary: Math.round(terms.floor * 0.97), lengthSeasons: 3 }).kind)
      .toBe("walked");
  });
});

describe("the personal-terms stage", () => {
  it("fixes his demand for the window: the same deal reached twice asks the same", () => {
    const a = atTerms();
    const b = atTerms();
    expect(a.terms).toEqual(b.terms);
    expect(a.terms.agreedFee).toBe(price(a.base, a.pid));
  });

  it("moves no money and no player until he signs, and a fresh fee bid is refused", () => {
    const { league, base, pid } = atTerms();
    expect(league.teams).toBe(base.teams);
    expect(league.players).toBe(base.players);
    expect(league.transfers).toBe(base.transfers);
    expect(makeTransferOffer(league, pid, price(base, pid) * 2)).toBe(league);
  });

  it("signs on an offer he accepts: new contract, fee and his new wage charged", () => {
    const { league, base, pid, sellerTid, terms } = atTerms();
    const offer = { salary: terms.ask.salary, lengthSeasons: 4 };
    const need = needAt(terms, 4);
    const salary = Math.max(offer.salary, need);
    const after = offerPersonalTerms(league, pid, salary, 4);
    expect(after.teams.find((t) => t.tid === 0)!.roster).toContain(pid);
    expect(after.teams.find((t) => t.tid === sellerTid)!.roster).not.toContain(pid);
    expect(after.players.find((p) => p.pid === pid)!.contract)
      .toEqual({ salary, expiresSeason: base.season + 4 });
    expect(after.teams.find((t) => t.tid === 0)!.budget).toBe(500_000_000 - terms.agreedFee - salary);
    expect(currentNegotiations(after).find((n) => n.pid === pid)!.status).toBe("accepted");
  });

  it("a counter can be accepted, and signs at his counter", () => {
    const { league, pid, terms } = atTerms();
    // Just inside his walk line, so he counters whatever his mood.
    const countered = offerPersonalTerms(
      league, pid, Math.ceil(terms.floor * (terms.lowball + 0.01)), terms.ask.lengthSeasons,
    );
    const n = currentNegotiations(countered).find((x) => x.pid === pid)!;
    expect(n.status).toBe("terms");
    expect(n.terms!.counter).not.toBeNull();
    const done = acceptPlayerTerms(countered, pid);
    expect(done.players.find((p) => p.pid === pid)!.contract.salary).toBe(n.terms!.counter!.salary);
  });

  it("if he walks, the deal is dead for the window and nothing moved", () => {
    const { league, base, pid, terms } = atTerms();
    const walked = offerPersonalTerms(league, pid, Math.round(terms.floor * 0.5), terms.ask.lengthSeasons);
    expect(currentNegotiations(walked).find((n) => n.pid === pid)!.status).toBe("collapsed");
    expect(walked.teams).toBe(base.teams);
    expect(walked.players).toBe(base.players);
    expect(walked.transfers).toBe(base.transfers);
    expect(walked.transferClauses).toBe(base.transferClauses);
    // Dead for the window: no fresh bid, no signing.
    expect(makeTransferOffer(walked, pid, price(base, pid))).toBe(walked);
    expect(acceptPlayerTerms(walked, pid)).toBe(walked);
  });

  it("withdrawing kills the deal the same way", () => {
    const { league, base, pid } = atTerms();
    const gone = withdrawFromTerms(league, pid);
    expect(currentNegotiations(gone).find((n) => n.pid === pid)!.status).toBe("collapsed");
    expect(gone.teams).toBe(base.teams);
    expect(acceptPlayerTerms(gone, pid)).toBe(gone);
  });

  it("is a no-op once the window has shut", () => {
    const { league, pid } = atTerms();
    const closed: LeagueStore = { ...league, schedule: league.schedule.filter((g) => g.matchday > 22) };
    expect(transferWindowState(closed).open).toBe(false);
    expect(acceptPlayerTerms(closed, pid)).toBe(closed);
    expect(offerPersonalTerms(closed, pid, 1e9, 2)).toBe(closed);
  });

  it("re-checks the budget at signing against the NEW wage, and doesn't burn a round", () => {
    const { league, pid, terms } = atTerms();
    const user = league.teams.find((t) => t.tid === 0)!;
    const policy = spendPolicy(
      league.debtSanctions, league.season, 0,
      financeScaleFor(league.competitions, user.compId, 0, 0, league.difficulty),
    );
    // Room for the fee plus half his ask, not the fee plus all of it.
    const budget = policy.minBalance + terms.agreedFee + Math.round(terms.ask.salary * 0.75);
    const tight: LeagueStore = {
      ...league,
      teams: league.teams.map((t) => (t.tid === 0 ? { ...t, budget } : t)),
    };
    expect(offerPersonalTerms(tight, pid, terms.ask.salary, terms.ask.lengthSeasons)).toBe(tight);
    expect(acceptPlayerTerms(tight, pid)).toBe(tight);
    // A cheaper offer the budget can carry is heard.
    expect(offerPersonalTerms(tight, pid, Math.round(terms.ask.salary * 0.5), terms.ask.lengthSeasons))
      .not.toBe(tight);
  });

  it("re-checks that the seller still has him, and calls the deal dead when he's gone", () => {
    const { league, pid, sellerTid } = atTerms();
    expect(termsBlockReason(league, pid)).toBeNull();
    const gone: LeagueStore = {
      ...league,
      teams: league.teams.map((t) => (t.tid === sellerTid ? { ...t, roster: t.roster.filter((p) => p !== pid) } : t)),
    };
    expect(acceptPlayerTerms(gone, pid)).toBe(gone);
    expect(termsBlockReason(gone, pid)).toBe("dead");
    // A full squad is a block you can clear, not a dead deal.
    const full: LeagueStore = {
      ...league,
      teams: league.teams.map((t) => (t.tid === 0
        ? { ...t, roster: [...t.roster, ...Array.from({ length: 40 }, (_, i) => 900_000 + i)] }
        : t)),
    };
    expect(termsBlockReason(full, pid)).toBe("blocked");
  });

  it("add-ons agreed with the club attach only when he signs", () => {
    const base = windowLeague();
    const { pid } = firstTarget(base);
    const agreed = makeTransferOffer(base, pid, price(base, pid), [{ kind: "sellOn", share: 0.2 }]);
    expect(agreed.transferClauses).toHaveLength(base.transferClauses.length);
    const done = acceptPlayerTerms(agreed, pid);
    expect(done.transferClauses).toHaveLength(base.transferClauses.length + 1);
  });

  it("accepting the club's counter also goes to terms first", () => {
    const base = windowLeague();
    const { pid } = firstTarget(base);
    const countered = makeTransferOffer(base, pid, Math.round(price(base, pid) * 0.8));
    const agreed = acceptCounterOffer(countered, pid);
    const n = currentNegotiations(agreed).find((x) => x.pid === pid)!;
    expect(n.status).toBe("terms");
    expect(n.terms!.agreedFee).toBe(n.counter);
    expect(agreed.teams).toBe(base.teams);
  });

  it("rejects lengths outside the extension range", () => {
    const { league, pid, terms } = atTerms();
    expect(offerPersonalTerms(league, pid, terms.ask.salary, 0)).toBe(league);
    expect(offerPersonalTerms(league, pid, terms.ask.salary, 5)).toBe(league);
  });

  it("a deal left at terms lapses when the window shuts, with a news item", () => {
    const { league, base, pid, terms } = atTerms();
    expect(pendingTerms(league).map((n) => n.pid)).toEqual([pid]);
    expect(settleUnsignedTerms(league)).toBe(league);
    const closed: LeagueStore = { ...league, schedule: league.schedule.filter((g) => g.matchday > 22) };
    const settled = settleUnsignedTerms(closed);
    expect(settled.negotiations.find((n) => n.pid === pid)!.status).toBe("collapsed");
    expect(settled.newsEvents.at(-1)).toMatchObject({
      type: "termsLapsed", pid, tid: 0, detail: terms.agreedFee, matchday: 22,
    });
    expect(settled.newsEvents).toHaveLength(base.newsEvents.length + 1);
    expect(settled.teams).toBe(base.teams);
  });

  it("a deal killed by another move is closed quietly", () => {
    const { league, base, pid, sellerTid } = atTerms();
    const gone: LeagueStore = {
      ...league,
      teams: league.teams.map((t) => (t.tid === sellerTid ? { ...t, roster: t.roster.filter((p) => p !== pid) } : t)),
    };
    const settled = settleUnsignedTerms(gone);
    expect(settled.negotiations.find((n) => n.pid === pid)!.status).toBe("collapsed");
    expect(settled.newsEvents).toHaveLength(base.newsEvents.length);
  });
});
