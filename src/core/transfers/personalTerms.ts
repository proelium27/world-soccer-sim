/**
 * Personal terms: the second half of the user buying a player.
 *
 * Once the selling club accepts a fee, nothing has happened yet. The player
 * names a wage, the user offers one with a contract length, and he accepts,
 * counters or walks. Only when he signs does the fee move and the transfer
 * execute (negotiation.ts). If he walks, the whole deal is dead for the window
 * and no money moves.
 *
 * The user's purchases only. AI deals keep the player's existing contract, and
 * extensions and free signings stay one-button (contracts.ts), so nothing here
 * can move the world's transfer economy.
 *
 * The haggle differs per player, built from signals the game already has
 * rather than a parallel model (see the TERMS_* block in constants.ts):
 *  - the base is the higher of his current pay and the standard rate
 *    (`contractTerms`, what an extension pays); nobody moves for a pay cut;
 *  - stars ask more and give less; a player who's only lukewarm on your club
 *    (`appealScore`, which already folds in stepping down a level, playing
 *    time, home and language) wants a big raise; a keen one, a veteran, or one
 *    whose deal is running out gives more ground;
 *  - a hidden temperament, fixed per player on its own seeded stream, makes
 *    two otherwise similar players haggle differently;
 *  - his mood (keen / open / hard to convince) is shown so you can read him,
 *    and sets how close an offer must be before he walks and how much each
 *    counter gives up. Counters move by a noisy share of the gap to YOUR offer,
 *    so they never give away his bottom line;
 *  - his preferred length is the age default, and what a season off it is
 *    worth depends on his age (lengthFactor).
 *
 * Every roll is seeded (windowSeed salt TERMS_SEED_SALT for the window's
 * rolls, hashInts for temperament), drawn once when talks open and stored,
 * so nothing touches the shared rng and reopening talks can't reroll him.
 *
 * Pure. The stateful actions live in negotiation.ts beside the fee stage.
 */
import type { Player } from "../players/types.js";
import type { ProposedClause } from "./clauses.js";
import { contractTerms, WEEKS_PER_SEASON } from "../contracts.js";
import { mulberry32, hashInts } from "../../engine/rng.js";
import { INTEREST_KEEN, INTEREST_RELUCTANT } from "./playerChoice.js";
import {
  TERMS_STAR_OVR_LO, TERMS_STAR_OVR_HI,
  TERMS_RAISE_BASE, TERMS_RAISE_STAR, TERMS_RAISE_COOL, TERMS_RAISE_TEMPER,
  TERMS_FLEX_BASE, TERMS_FLEX_KEEN, TERMS_FLEX_VETERAN, TERMS_FLEX_EXPIRING, TERMS_FLEX_NONSTAR,
  TERMS_FLEX_CALM, TERMS_FLEX_JITTER, TERMS_FLEX_MIN, TERMS_FLEX_MAX,
  TERMS_VETERAN_FLEX_AGE_LO, TERMS_VETERAN_FLEX_AGE_HI,
  TERMS_MOOD_KEEN_FLEX, TERMS_MOOD_OPEN_FLEX,
  TERMS_LOWBALL_KEEN, TERMS_LOWBALL_OPEN, TERMS_LOWBALL_HARD,
  TERMS_CONCEDE_KEEN, TERMS_CONCEDE_OPEN, TERMS_CONCEDE_HARD, TERMS_CONCEDE_NOISE,
  TERMS_COUNTER_MARGIN,
  TERMS_LENGTH_PREMIUM,
  TERMS_YOUNG_AGE, TERMS_VETERAN_AGE, TERMS_YOUNG_LONG_PREMIUM, TERMS_YOUNG_SHORT_PREMIUM,
  TERMS_VETERAN_LONG_DISCOUNT,
  TERMS_MAX_ROUNDS,
  EXTENSION_LENGTH_USER_MIN, EXTENSION_LENGTH_USER_MAX,
} from "../constants.js";

/**
 * The windowSeed salt for the flex roll. Taken: 1 reservation price, 2 scout
 * value, 3 + 1000n recommendation jitter, 4 inbound offers, 5 loans, 7 scout
 * commentary. Sharing one would correlate his hidden bottom line with a
 * visible number (e.g. where he ranks in the recommended list).
 */
export const TERMS_SEED_SALT = 11;

/** hashInts tag for a player's temperament stream (per save and player, never per window). */
const TEMPERAMENT_STREAM = 0x7e3a11;

/** How he comes across in talks, shown in the panel. */
export type TermsMood = "keen" | "open" | "hard";

/** A contract offer: per-season salary (shown weekly) and length in seasons. */
export interface TermsOffer {
  salary: number;
  lengthSeasons: number;
}

/** Talks over personal terms, held on the negotiation once the fee is agreed. */
export interface PersonalTerms {
  /** The fee the selling club accepted. Nothing is paid until he signs. */
  agreedFee: number;
  /** Add-ons agreed with the selling club, attached when the deal executes. */
  clauses: ProposedClause[];
  /** His opening demand, at his preferred length. Shown to the user. */
  ask: TermsOffer;
  /** The lowest salary he'll take at his preferred length. Hidden. */
  floor: number;
  /** His age when talks opened; sets how he values contract length. */
  age: number;
  /** His salary before the move. No length trade-off takes him below it. */
  minSalary: number;
  /** How he comes across (shown). Sets lowball and concede. */
  mood: TermsMood;
  /** An offer under this fraction of what he needs ends talks. Hidden. */
  lowball: number;
  /** Share of the gap to your offer each counter gives up, per round (noise included). Hidden. */
  concede: number[];
  /** Where in [0, TERMS_COUNTER_MARGIN) above his need a counter stops, per round. Hidden. */
  margin: number[];
  /** The user's wage offers, most recent last. */
  offers: TermsOffer[];
  /** His current counter, which he will sign right now. */
  counter: TermsOffer | null;
}

/** Round a season salary to a weekly wage in hundreds, the way contracts are quoted. */
export function roundSalary(seasonSalary: number): number {
  return Math.round(seasonSalary / WEEKS_PER_SEASON / 100) * 100 * WEEKS_PER_SEASON;
}

/** True if a length is one the user may offer (the same range as an extension). */
export function validTermsLength(lengthSeasons: number): boolean {
  return Number.isInteger(lengthSeasons)
    && lengthSeasons >= EXTENSION_LENGTH_USER_MIN
    && lengthSeasons <= EXTENSION_LENGTH_USER_MAX;
}

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

/** A player's hidden temperament in [0,1): 0 easy-going, 1 hard-nosed. Fixed per save and player. */
export function playerTemperament(lid: number, pid: number): number {
  return mulberry32(hashInts(lid, pid, TEMPERAMENT_STREAM))();
}

/**
 * The signals his demand is built from, each in [0,1] (age in years).
 * Exported for tests and probes; the panel shows only his mood.
 */
export function termsSignals(player: Player, season: number, appeal: number, temperament: number) {
  const star = clamp01((player.ovr - TERMS_STAR_OVR_LO) / (TERMS_STAR_OVR_HI - TERMS_STAR_OVR_LO));
  const keen = clamp01((appeal - INTEREST_RELUCTANT) / (INTEREST_KEEN - INTEREST_RELUCTANT));
  const age = season - player.born;
  const veteran = clamp01((age - TERMS_VETERAN_FLEX_AGE_LO) / (TERMS_VETERAN_FLEX_AGE_HI - TERMS_VETERAN_FLEX_AGE_LO));
  const yearsLeft = player.contract.expiresSeason - season;
  const expiring = yearsLeft <= 1 ? 1 : yearsLeft === 2 ? 0.5 : 0;
  return { star, keen, age, veteran, expiring, temperament };
}

/**
 * His opening ask, hidden floor and haggling style. `season` is league.season
 * (the contract convention extensions use), `appeal` his appealScore for the
 * user's club, `temperament` from playerTemperament, and `rolls` uniform
 * [0,1) draws from the window seed: rolls[0] jitters the flex, then two per
 * round (concede noise, counter margin).
 */
export function openingDemand(
  player: Player,
  season: number,
  appeal: number,
  temperament: number,
  rolls: number[],
): Pick<PersonalTerms, "ask" | "floor" | "age" | "minSalary" | "mood" | "lowball" | "concede" | "margin"> {
  const sig = termsSignals(player, season, appeal, temperament);
  const standard = contractTerms(player, season);
  const current = player.contract.salary;
  const raise = TERMS_RAISE_BASE + TERMS_RAISE_STAR * sig.star
    + TERMS_RAISE_COOL * (1 - sig.keen) ** 2 + TERMS_RAISE_TEMPER * sig.temperament;
  // Clamped to his current pay AFTER rounding, so rounding to the nearest
  // $100/wk can't sneak him a pay cut.
  const askSalary = Math.max(current, roundSalary(Math.max(standard.salary, current) * (1 + raise)));
  const flex = Math.max(TERMS_FLEX_MIN, Math.min(TERMS_FLEX_MAX,
    TERMS_FLEX_BASE + TERMS_FLEX_KEEN * sig.keen + TERMS_FLEX_VETERAN * sig.veteran
    + TERMS_FLEX_EXPIRING * sig.expiring + TERMS_FLEX_NONSTAR * (1 - sig.star)
    + TERMS_FLEX_CALM * (1 - sig.temperament)
    + TERMS_FLEX_JITTER * (2 * (rolls[0] ?? 0.5) - 1),
  ));
  const floor = Math.min(askSalary, Math.max(current, roundSalary(askSalary * (1 - flex))));
  // The label is read off his willingness to give (flex), before the
  // no-pay-cut clamp: a keen player whose ask is already barely over his pay
  // can't come down far, but he isn't hard to convince either.
  const mood: TermsMood = flex >= TERMS_MOOD_KEEN_FLEX ? "keen"
    : flex >= TERMS_MOOD_OPEN_FLEX ? "open" : "hard";
  const baseConcede = mood === "keen" ? TERMS_CONCEDE_KEEN
    : mood === "open" ? TERMS_CONCEDE_OPEN : TERMS_CONCEDE_HARD;
  const concede: number[] = [];
  const margin: number[] = [];
  for (let r = 0; r < TERMS_MAX_ROUNDS; r++) {
    const noise = rolls[1 + 2 * r] ?? 0.5;
    concede.push(clamp01(baseConcede + TERMS_CONCEDE_NOISE * (2 * noise - 1)));
    margin.push((rolls[2 + 2 * r] ?? 0.5) * TERMS_COUNTER_MARGIN);
  }
  return {
    ask: { salary: askSalary, lengthSeasons: standard.lengthSeasons },
    floor,
    age: sig.age,
    minSalary: current,
    mood,
    lowball: mood === "keen" ? TERMS_LOWBALL_KEEN
      : mood === "open" ? TERMS_LOWBALL_OPEN : TERMS_LOWBALL_HARD,
    concede,
    margin,
  };
}

/** How many window rolls openingDemand wants. */
export const TERMS_ROLL_COUNT = 1 + 2 * TERMS_MAX_ROUNDS;

export type LengthOutlook = "young" | "prime" | "veteran";

/** How a player of this age values contract length (see TERMS_LENGTH_PREMIUM). */
export function lengthOutlook(age: number): LengthOutlook {
  if (age <= TERMS_YOUNG_AGE) return "young";
  if (age >= TERMS_VETERAN_AGE) return "veteran";
  return "prime";
}

type LengthTerms = Pick<PersonalTerms, "ask" | "age" | "minSalary">;

function lengthFactor(terms: LengthTerms, lengthSeasons: number): number {
  const off = lengthSeasons - terms.ask.lengthSeasons;
  if (off === 0) return 1;
  const seasonsOff = Math.abs(off);
  switch (lengthOutlook(terms.age)) {
    case "young":
      return 1 + seasonsOff * (off > 0 ? TERMS_YOUNG_LONG_PREMIUM : TERMS_YOUNG_SHORT_PREMIUM);
    case "veteran":
      return off > 0
        ? 1 - seasonsOff * TERMS_VETERAN_LONG_DISCOUNT
        : 1 + seasonsOff * TERMS_LENGTH_PREMIUM;
    case "prime":
      return 1 + seasonsOff * TERMS_LENGTH_PREMIUM;
  }
}

/** What he'd open at for a given length: his ask, adjusted for the length (never below his current pay). */
export function askAt(terms: LengthTerms, lengthSeasons: number): number {
  return Math.max(terms.minSalary, roundSalary(terms.ask.salary * lengthFactor(terms, lengthSeasons)));
}

/** The lowest salary he'll sign for at a given length. Hidden from the user. */
export function needAt(terms: LengthTerms & Pick<PersonalTerms, "floor">, lengthSeasons: number): number {
  return Math.max(terms.minSalary, roundSalary(terms.floor * lengthFactor(terms, lengthSeasons)));
}

/**
 * How strong an offer is: its salary as a fraction of what he needs at its
 * length. This is the exact comparison respondToTerms makes, so the UI can
 * refuse a non-improving offer that would end talks. Never displayed.
 */
export function offerStrength(
  terms: LengthTerms & Pick<PersonalTerms, "floor">,
  offer: TermsOffer,
): number {
  return offer.salary / needAt(terms, offer.lengthSeasons);
}

export type TermsOutcome =
  | { kind: "accepted"; terms: TermsOffer }
  | { kind: "countered"; counter: TermsOffer }
  | { kind: "walked" };

/**
 * Where he stands at a given length right now: his last counter (moved to that
 * length by the length factor) or, before any counter, his ask.
 */
function standingAt(terms: Pick<PersonalTerms, "ask" | "age" | "minSalary" | "counter">, lengthSeasons: number): number {
  if (!terms.counter) return askAt(terms, lengthSeasons);
  const moved = terms.counter.salary
    * lengthFactor(terms, lengthSeasons) / lengthFactor(terms, terms.counter.lengthSeasons);
  return Math.max(terms.minSalary, roundSalary(moved));
}

/**
 * How he answers a wage offer: sign at or above what he needs; walk on an
 * offer under his `lowball` share of it, one no better than your last, or once
 * his patience runs out; otherwise counter.
 *
 * A counter gives up a share of the distance from where he stood to what he
 * needs. The share is his mood's `concede` with per-round noise, scaled up the
 * closer your offer came, so a better offer moves him further, and the number
 * he lands on never pins down his bottom line. He never counters under what
 * he needs plus a small rolled margin.
 *
 * Offers at different lengths are compared as a fraction of what he needs at
 * that length, so trading a year of contract for wage counts as movement.
 */
export function respondToTerms(
  terms: Pick<PersonalTerms,
    "ask" | "floor" | "age" | "minSalary" | "offers" | "counter" | "lowball" | "concede" | "margin">,
  offer: TermsOffer,
): TermsOutcome {
  const need = needAt(terms, offer.lengthSeasons);
  if (offer.salary >= need) return { kind: "accepted", terms: offer };
  if (offer.salary < need * terms.lowball) return { kind: "walked" };
  const ratio = offerStrength(terms, offer);
  const bestPrior = terms.offers.length > 0
    ? Math.max(...terms.offers.map((o) => offerStrength(terms, o)))
    : null;
  if (bestPrior !== null && ratio <= bestPrior) return { kind: "walked" };
  const round = terms.offers.length;
  if (round + 1 >= TERMS_MAX_ROUNDS) return { kind: "walked" };
  const standing = standingAt(terms, offer.lengthSeasons);
  // How close your offer came, from his walk-away line (0) to what he needs (1).
  const walkLine = need * terms.lowball;
  const closeness = Math.max(0, Math.min(1, (offer.salary - walkLine) / Math.max(1, need - walkLine)));
  // He gives up a noisy share of the distance to his need, more the closer you
  // came. You see where he lands, never the need it was measured against.
  const share = (terms.concede[round] ?? 0.4) * (0.4 + 0.6 * closeness);
  const moved = standing - share * Math.max(0, standing - need);
  const stop = need * (1 + (terms.margin[round] ?? 0));
  const salary = Math.min(standing, Math.max(roundSalary(Math.max(moved, stop)), need));
  return { kind: "countered", counter: { salary, lengthSeasons: offer.lengthSeasons } };
}
