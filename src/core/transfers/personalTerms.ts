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
 * What he asks for reuses existing models rather than inventing a new one:
 *  - the standard rate (`contractTerms`), the same number an extension pays;
 *  - never less than his current salary plus TERMS_MOVE_RAISE (nobody moves
 *    clubs for a pay cut);
 *  - scaled by how he sees the club (`appealScore`, clubAppeal.ts), the same
 *    score that already decides whether he's Keen or Reluctant;
 *  - his preferred length is the age-based default, and what a season off it
 *    is worth depends on his age (lengthFactor): a veteran takes a little less
 *    for a longer deal, a young player wants more to be tied down long.
 *
 * How far he'll come down is one hidden roll per window from the window seed
 * (its own salt, TERMS_SEED_SALT), so it never touches
 * the shared rng and reopening talks can't reroll it.
 *
 * Pure. The stateful actions live in negotiation.ts beside the fee stage.
 */
import type { Player } from "../players/types.js";
import type { ProposedClause } from "./clauses.js";
import { contractTerms, WEEKS_PER_SEASON } from "../contracts.js";
import {
  TERMS_MOVE_RAISE, TERMS_APPEAL_WEIGHT, TERMS_APPEAL_SCORE_MIN, TERMS_APPEAL_SCORE_MAX,
  TERMS_FLEX_MIN, TERMS_FLEX_MAX, TERMS_LENGTH_PREMIUM, TERMS_LOWBALL_FACTOR,
  TERMS_YOUNG_AGE, TERMS_VETERAN_AGE, TERMS_YOUNG_LONG_PREMIUM, TERMS_YOUNG_SHORT_PREMIUM,
  TERMS_VETERAN_LONG_DISCOUNT,
  TERMS_MAX_ROUNDS, TERMS_COUNTER_GAP_SHARE,
  EXTENSION_LENGTH_USER_MIN, EXTENSION_LENGTH_USER_MAX,
} from "../constants.js";

/**
 * The windowSeed salt for the flex roll. Taken: 1 reservation price, 2 scout
 * value, 3 + 1000n recommendation jitter, 4 inbound offers, 5 loans, 7 scout
 * commentary. Sharing one would correlate his hidden bottom line with a
 * visible number (e.g. where he ranks in the recommended list).
 */
export const TERMS_SEED_SALT = 11;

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

/**
 * His opening ask and hidden floor. `season` is league.season (the contract
 * convention signFreeAgent and extensions use), `appeal` his appealScore for
 * the user's club, and `flexRoll` a uniform [0,1) draw from the window seed.
 */
export function openingDemand(
  player: Player,
  season: number,
  appeal: number,
  flexRoll: number,
): Pick<PersonalTerms, "ask" | "floor" | "age" | "minSalary"> {
  const standard = contractTerms(player, season);
  const current = player.contract.salary;
  const base = Math.max(standard.salary, current * (1 + TERMS_MOVE_RAISE));
  const score = Math.max(TERMS_APPEAL_SCORE_MIN, Math.min(TERMS_APPEAL_SCORE_MAX, appeal));
  // Clamped to his current pay AFTER rounding, so rounding to the nearest
  // $100/wk can't sneak him a pay cut.
  const askSalary = Math.max(current, roundSalary(base * (1 - TERMS_APPEAL_WEIGHT * score)));
  const flex = TERMS_FLEX_MIN + flexRoll * (TERMS_FLEX_MAX - TERMS_FLEX_MIN);
  const floor = Math.min(askSalary, Math.max(current, roundSalary(askSalary * (1 - flex))));
  return {
    ask: { salary: askSalary, lengthSeasons: standard.lengthSeasons },
    floor,
    age: season - player.born,
    minSalary: current,
  };
}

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
 * How he answers a wage offer, mirroring how a club answers a fee
 * (respondToOffer): sign at or above what he needs; walk on a way-off offer,
 * one that doesn't improve on the last, or once his patience runs out;
 * otherwise counter partway between his ask and what he needs, giving up
 * more of the gap each round.
 *
 * Offers at different lengths are compared as a fraction of what he needs at
 * that length, so trading a year of contract for wage counts as movement.
 */
export function respondToTerms(
  terms: Pick<PersonalTerms, "ask" | "floor" | "age" | "minSalary" | "offers">,
  offer: TermsOffer,
): TermsOutcome {
  const need = needAt(terms, offer.lengthSeasons);
  if (offer.salary >= need) return { kind: "accepted", terms: offer };
  if (offer.salary < need * TERMS_LOWBALL_FACTOR) return { kind: "walked" };
  const ratio = offerStrength(terms, offer);
  const bestPrior = terms.offers.length > 0
    ? Math.max(...terms.offers.map((o) => offerStrength(terms, o)))
    : null;
  if (bestPrior !== null && ratio <= bestPrior) return { kind: "walked" };
  if (terms.offers.length + 1 >= TERMS_MAX_ROUNDS) return { kind: "walked" };
  const gap = Math.max(0, askAt(terms, offer.lengthSeasons) - need);
  const salary = roundSalary(need + gap * TERMS_COUNTER_GAP_SHARE ** (terms.offers.length + 1));
  return { kind: "countered", counter: { salary: Math.max(salary, need), lengthSeasons: offer.lengthSeasons } };
}
