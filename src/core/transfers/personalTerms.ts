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
  TERMS_GIVE_BASE, TERMS_GIVE_KEEN, TERMS_GIVE_VETERAN, TERMS_GIVE_EXPIRING, TERMS_GIVE_STAR_CUT,
  TERMS_GIVE_CALM, TERMS_GIVE_JITTER, TERMS_GIVE_MIN, TERMS_GIVE_MAX, TERMS_MIN_RAISE,
  TERMS_VETERAN_FLEX_AGE_LO, TERMS_VETERAN_FLEX_AGE_HI,
  TERMS_MOOD_KEEN_GIVE, TERMS_MOOD_OPEN_GIVE,
  TERMS_WALK_KEEN, TERMS_WALK_OPEN, TERMS_WALK_HARD,
  TERMS_CONCEDE_KEEN, TERMS_CONCEDE_OPEN, TERMS_CONCEDE_HARD, TERMS_CONCEDE_NOISE,
  TERMS_IRRITATION_KEEN, TERMS_IRRITATION_OPEN, TERMS_IRRITATION_HARD,
  TERMS_COUNTER_MARGIN_MIN, TERMS_COUNTER_MARGIN_MAX,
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

/**
 * How he haggles, shown in the panel: "keen" flexible on wages, "open" will
 * meet you partway, "hard" holding out for his number. (Not the Interest tag,
 * which is how he feels about the club; this is how he feels about money.)
 */
export type TermsMood = "keen" | "open" | "hard";

/** Why he walked, so the page can say so. */
export type WalkReason = "lowball" | "notImproving" | "outOfOffers";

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
  /**
   * The least he'll ever sign for: his pay before the move plus
   * TERMS_MIN_RAISE. No length trade-off takes him below it.
   */
  minSalary: number;
  /** How he haggles (shown). Sets lowball and concede. */
  mood: TermsMood;
  /** An offer under this fraction of what he needs ends talks (his walk line). Hidden. */
  lowball: number;
  /** Share of the gap to your offer each counter gives up, per round (noise included). Hidden. */
  concede: number[];
  /** How much what he needs rises per offer he turns down (TERMS_IRRITATION_*). Hidden. */
  irritation: number;
  /** Share of the need-to-ask gap a counter always keeps, per round (TERMS_COUNTER_MARGIN_*). Hidden. */
  margin: number[];
  /** The user's wage offers, most recent last. */
  offers: TermsOffer[];
  /** His current counter, which he will sign right now. */
  counter: TermsOffer | null;
  /** Set when he walked, for the page's message. */
  walkReason?: WalkReason;
}

/** Round a season salary to a weekly wage in hundreds, the way contracts are quoted. */
export function roundSalary(seasonSalary: number): number {
  return Math.round(seasonSalary / WEEKS_PER_SEASON / 100) * 100 * WEEKS_PER_SEASON;
}

/** roundSalary, but never down: for a lower bound that rounding mustn't undercut. */
function roundUpSalary(seasonSalary: number): number {
  return Math.ceil(seasonSalary / WEEKS_PER_SEASON / 100) * 100 * WEEKS_PER_SEASON;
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
): Pick<PersonalTerms,
  "ask" | "floor" | "age" | "minSalary" | "mood" | "lowball" | "concede" | "margin" | "irritation"> {
  const sig = termsSignals(player, season, appeal, temperament);
  const standard = contractTerms(player, season);
  const current = player.contract.salary;
  const least = roundUpSalary(current * (1 + TERMS_MIN_RAISE));
  const raise = TERMS_RAISE_BASE + TERMS_RAISE_STAR * sig.star
    + TERMS_RAISE_COOL * (1 - sig.keen) ** 2 + TERMS_RAISE_TEMPER * sig.temperament;
  const askSalary = Math.max(least, roundSalary(Math.max(standard.salary, current) * (1 + raise)));
  // The share of his raise he'll give up. Measured on the raise, not the ask,
  // so the floor stays above his current pay instead of clamping to it.
  // Scaled down for stars, so the best players leave the least room in money
  // even though they ask the most.
  const give = Math.max(TERMS_GIVE_MIN, Math.min(TERMS_GIVE_MAX,
    (TERMS_GIVE_BASE + TERMS_GIVE_KEEN * sig.keen + TERMS_GIVE_VETERAN * sig.veteran
      + TERMS_GIVE_EXPIRING * sig.expiring + TERMS_GIVE_CALM * (1 - sig.temperament)
      + TERMS_GIVE_JITTER * (2 * (rolls[0] ?? 0.5) - 1))
    * (1 - TERMS_GIVE_STAR_CUT * sig.star),
  ));
  const floor = Math.min(askSalary, Math.max(least, roundSalary(current + (askSalary - current) * (1 - give))));
  const mood: TermsMood = give >= TERMS_MOOD_KEEN_GIVE ? "keen"
    : give >= TERMS_MOOD_OPEN_GIVE ? "open" : "hard";
  const baseConcede = mood === "keen" ? TERMS_CONCEDE_KEEN
    : mood === "open" ? TERMS_CONCEDE_OPEN : TERMS_CONCEDE_HARD;
  const concede: number[] = [];
  const margin: number[] = [];
  for (let r = 0; r < TERMS_MAX_ROUNDS; r++) {
    const noise = rolls[1 + 2 * r] ?? 0.5;
    concede.push(clamp01(baseConcede + TERMS_CONCEDE_NOISE * (2 * noise - 1)));
    margin.push(TERMS_COUNTER_MARGIN_MIN
      + (rolls[2 + 2 * r] ?? 0.5) * (TERMS_COUNTER_MARGIN_MAX - TERMS_COUNTER_MARGIN_MIN));
  }
  return {
    ask: { salary: askSalary, lengthSeasons: standard.lengthSeasons },
    floor,
    age: sig.age,
    minSalary: least,
    mood,
    lowball: mood === "keen" ? TERMS_WALK_KEEN : mood === "open" ? TERMS_WALK_OPEN : TERMS_WALK_HARD,
    concede,
    margin,
    irritation: mood === "keen" ? TERMS_IRRITATION_KEEN
      : mood === "open" ? TERMS_IRRITATION_OPEN : TERMS_IRRITATION_HARD,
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
  | { kind: "walked"; reason: WalkReason };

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
 * he lands on never pins down his bottom line. A counter always keeps a rolled
 * share of the gap between his need and his ask, so naming the right number
 * yourself beats waiting for him to come down.
 *
 * Offers at different lengths are compared as a fraction of what he needs at
 * that length, so trading a year of contract for wage counts as movement.
 */
export function respondToTerms(
  terms: Pick<PersonalTerms,
    "ask" | "floor" | "age" | "minSalary" | "offers" | "counter" | "lowball" | "concede" | "margin"
    | "irritation">,
  offer: TermsOffer,
): TermsOutcome {
  // Each offer he has already turned down has nudged his number up.
  const need = Math.min(
    askAt(terms, offer.lengthSeasons),
    roundSalary(needAt(terms, offer.lengthSeasons) * (1 + (terms.irritation ?? 0) * terms.offers.length)),
  );
  if (offer.salary >= need) return { kind: "accepted", terms: offer };
  if (offer.salary < need * terms.lowball) return { kind: "walked", reason: "lowball" };
  const ratio = offerStrength(terms, offer);
  const bestPrior = terms.offers.length > 0
    ? Math.max(...terms.offers.map((o) => offerStrength(terms, o)))
    : null;
  if (bestPrior !== null && ratio <= bestPrior) return { kind: "walked", reason: "notImproving" };
  const round = terms.offers.length;
  if (round + 1 >= TERMS_MAX_ROUNDS) return { kind: "walked", reason: "outOfOffers" };
  const standing = standingAt(terms, offer.lengthSeasons);
  // How close your offer came, from his walk-away line (0) to what he needs (1).
  const walkLine = need * terms.lowball;
  const closeness = Math.max(0, Math.min(1, (offer.salary - walkLine) / Math.max(1, need - walkLine)));
  // He gives up a noisy share of the distance to his need, more the closer you
  // came. You see where he lands, never the need it was measured against.
  const share = (terms.concede[round] ?? 0.3) * (0.3 + 0.7 * closeness);
  const moved = standing - share * Math.max(0, standing - need);
  const gap = Math.max(0, askAt(terms, offer.lengthSeasons) - need);
  const stop = need + gap * (terms.margin[round] ?? TERMS_COUNTER_MARGIN_MIN);
  const salary = Math.min(standing, Math.max(roundSalary(Math.max(moved, stop)), need));
  return { kind: "countered", counter: { salary, lengthSeasons: offer.lengthSeasons } };
}
