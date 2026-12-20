import {
  BASE_SEASON_BUDGET, MAX_BUDGET, MAX_BUDGET_FLOOR, HYPE_MAX,
  HYPE_REVENUE_PER_POINT, HYPE_REVENUE_DAMPING,
  PRIZE_CHAMPION, PRIZE_TOP_5, PRIZE_TOP_10, PRIZE_TOP_5_CUTOFF, PRIZE_TOP_10_CUTOFF,
  DIVISION_2_BUDGET_SCALE, NUM_TEAMS,
  difficultyProfile, type Difficulty,
} from "../constants.js";
import { sizeIncome, type ClubSize } from "../teams/clubSize.js";
import type { Competition } from "../competitions.js";
import { competitionOf, competitionBudgetScale } from "../competitions.js";

/**
 * A competition's money scale — its country's scale times its tier's scale.
 * Both income (seasonRevenue/chargeSeasonStart) and the savings ceiling
 * (budgetCap/clampBudget) are multiplied by this, so a weaker/poorer league
 * (France, Portugal, Belgium, Turkey) both earns less and can bank less than the big four, and
 * a tier-2 club less than its tier-1 counterpart. This is THE single scale
 * every finance function takes — call sites pass financeScale(competitions,
 * compId) wherever they used to pass a bare tier.
 */
/**
 * One step of DIVISION_2_BUDGET_SCALE per tier below the top, so the D1-to-D2
 * money gap that constant was tuned for repeats between D2 and D3. Tier 1 is
 * exactly 1 and tier 2 exactly DIVISION_2_BUDGET_SCALE, so no existing world's
 * finances move.
 *
 * Tier 3 therefore lands at 0.36, which is UNAUDITED and is the number most
 * likely to move: the original pass found 0.5 put AI clubs into real deficit at
 * the widened DIVISION_2_OFFSET, and 0.6 was the value that held. A third tier
 * has cheaper squads to pay for (wages are cubic in ovr), which is the same
 * argument that keeps the weak countries solvent on scales this low — but it is
 * an argument, not a measurement. `scripts/weakLeaguesAudit.ts` settles it, and
 * per this repo's own history the finance column fails before the ladder does.
 */
function tierScale(tier: number): number {
  return DIVISION_2_BUDGET_SCALE ** Math.max(0, tier - 1);
}

export function financeScale(competitions: Competition[], compId: number): number {
  const c = competitionOf(competitions, compId);
  return competitionBudgetScale(c) * tierScale(c.tier);
}

/**
 * A club's money scale with the save's difficulty folded in — the ONE seam
 * difficulty uses for finance. Identical to `financeScale` for every AI club;
 * the user's club additionally takes `budgetScale` from his difficulty profile
 * (see the DIFFICULTIES block in constants.ts).
 *
 * Every site where the USER's budget can increase must call this rather than
 * `financeScale`, and it matters that this scales the savings ceiling as well
 * as income: `clampBudget` destroys anything banked above `budgetCap`, so an
 * easier level that raised income but not the ceiling would hand a big club a
 * bonus and then silently delete it.
 *
 * Wages are deliberately NOT scaled (they're country-independent already), so
 * a hard level's squeeze reads as a real income-vs-wage-bill gap rather than a
 * uniform shrinking of the whole economy — the user has to sell his way out.
 */
export function financeScaleFor(
  competitions: Competition[],
  compId: number,
  tid: number,
  userTid: number,
  difficulty: Difficulty | undefined,
): number {
  const base = financeScale(competitions, compId);
  return tid === userTid ? base * difficultyProfile(difficulty).budgetScale : base;
}

/**
 * The money scale for **domestic cup prize money**: the club's country, WITHOUT
 * its tier, plus the user's difficulty lever.
 *
 * **The missing `tierScale` is the whole point, not an oversight.** A domestic
 * cup fields both of a country's divisions, and the real ones pay a fourth-tier
 * club exactly what they pay a champion for reaching the same round — which is
 * why a cup run is transformative for a small club and a rounding error for a
 * big one. Running these prizes through `financeScale` instead taxes the very
 * clubs the money is supposed to matter to, by `DIVISION_2_BUDGET_SCALE`, and
 * deletes the one part of the competition worth modelling.
 *
 * The country half is kept because a domestic cup is sold by domestic
 * broadcasters, so England's paying more than Serbia's is realistic — and it is
 * the direction that protects the strength ladder, since a flat payment would
 * be worth proportionally most to the poorest leagues (the documented
 * weaker-but-richer tripwire). That is the opposite call from the continental
 * competitions, which pay flat precisely because UEFA does; see
 * CUP_PRIZE_PARTICIPATION.
 *
 * Takes the difficulty multiplier for the user's club on the same terms as
 * `financeScaleFor`, because **every** site where the user's budget can grow
 * must, or a difficulty level silently stops applying to one income stream.
 */
export function domesticCupScaleFor(
  competitions: Competition[],
  compId: number,
  tid: number,
  userTid: number,
  difficulty: Difficulty | undefined,
): number {
  const base = competitionBudgetScale(competitionOf(competitions, compId));
  return tid === userTid ? base * difficultyProfile(difficulty).budgetScale : base;
}

/**
 * The savings ceiling for a club, scaled by its fame (hype, 0-100) between
 * MAX_BUDGET_FLOOR (a nobody club) and MAX_BUDGET (a famous, successful one),
 * then by its competition's money scale. So a big club can bank/spend a bigger
 * war chest than a struggling one — fame → money → stronger squad → more fame —
 * while a poorer/lower league can never out-save a richer one at the same fame.
 * Hype is clamped to [0, HYPE_MAX] defensively.
 */
export function budgetCap(scale: number, hype: number): number {
  const h = Math.max(0, Math.min(HYPE_MAX, hype)) / HYPE_MAX;
  return (MAX_BUDGET_FLOOR + h * (MAX_BUDGET - MAX_BUDGET_FLOOR)) * scale;
}

/**
 * Caps a budget at the club's fame-scaled ceiling (see budgetCap) — applied
 * everywhere a club's budget can increase, so wealth tracks success and a
 * poorer/lower league can never out-save a richer one at the same fame level.
 * A club can still spend below the line freely; it just can't bank above it.
 * Call sites that can credit the USER's club go through `capCredit` instead.
 */
export function clampBudget(budget: number, scale: number, hype: number): number {
  return Math.min(budget, budgetCap(scale, hype));
}

export type CreditKind = "sale" | "income";

/**
 * What a credit can carry a club's balance up to: `clampBudget` for every AI
 * club, unchanged, and a gentler rule for the USER's club (bug #2, 2026-12-14).
 *
 * Before this, selling a player near the ceiling swapped an asset for nothing:
 * the fee arrived and everything above `budgetCap` was deleted. Now, for the
 * user only:
 *
 * - **Sale receipts are never capped** (`kind: "sale"`): transfer fees, loan
 *   fees, sell-ons and add-ons owed on players he sold. The part of the
 *   balance above the ceiling that came from sales is remembered as
 *   `StoredTeam.saleSurplus` (see `saleSurplusAfter`).
 * - **Income never deletes that sale money** (`kind: "income"`): prize money,
 *   hype revenue and the season allocation are capped at `cap + protected`,
 *   where `protected` is the sale surplus still actually in the bank. So income
 *   can't add to a balance above the line, and can't cut the sale money back
 *   down either. Without this, the next prize cheque would `Math.min` the kept
 *   fee straight back to the line, which just moves the bug later in the season.
 *
 * **Why the surplus is tracked rather than "never cut any balance down".** The
 * simpler rule also protects money above the line that did NOT come from a
 * sale (hype fell and took the ceiling with it). An unmanaged user club in a
 * headless audit banks up to its ceiling and then loses hype, so that rule
 * would leave it richer than before, and every AI club in its division reads
 * the user's balance through `deriveLeagueContexts`' wealth normalization. With
 * the surplus tracked, a club that never sold (every AI club, and the
 * unmanaged user) gets exactly `clampBudget`, so audits are byte-identical.
 *
 * **AI clubs must stay byte-identical**: the weak leagues run on transfer
 * receipts and their solvency is tuned against the plain clamp. `isUser`
 * false is exactly `clampBudget(next)`, including the unconditional clamp on a
 * zero or negative delta that some call sites relied on.
 */
export function capCredit(
  prev: number,
  next: number,
  scale: number,
  hype: number,
  isUser: boolean,
  kind: CreditKind,
  saleSurplus = 0,
): number {
  if (!isUser) return clampBudget(next, scale, hype);
  if (kind === "sale") return next;
  const cap = budgetCap(scale, hype);
  return Math.min(next, cap + protectedSurplus(prev, cap, saleSurplus));
}

/** The part of a stored sale surplus still actually above the ceiling. */
function protectedSurplus(prev: number, cap: number, saleSurplus: number): number {
  return Math.min(Math.max(0, saleSurplus), Math.max(0, prev - cap));
}

/**
 * The user's `saleSurplus` after a credit moved his balance `prev` → `budget`.
 * A sale adds what it brought in, up to what is actually above the ceiling;
 * income only ever shrinks it (to what is still above the line). Spending
 * needs no call: a stale surplus is reconciled here at the next credit, since
 * only the part still above the ceiling ever counts.
 */
export function saleSurplusAfter(
  prev: number,
  budget: number,
  scale: number,
  hype: number,
  saleSurplus: number | undefined,
  kind: CreditKind,
): number {
  const cap = budgetCap(scale, hype);
  const kept = protectedSurplus(prev, cap, saleSurplus ?? 0);
  const added = kind === "sale" ? Math.max(0, budget - prev) : 0;
  return Math.max(0, Math.min(budget - cap, kept + added));
}

/**
 * `capCredit` + `saleSurplusAfter` for one team, as the fields to spread onto
 * it. An AI club gets `{ budget }` only (no `saleSurplus` key), so its object
 * shape is exactly what it was.
 */
export function creditTeam(
  t: { budget: number; hype: number; saleSurplus?: number },
  next: number,
  scale: number,
  isUser: boolean,
  kind: CreditKind,
): { budget: number; saleSurplus?: number } {
  const budget = capCredit(t.budget, next, scale, t.hype, isUser, kind, t.saleSurplus ?? 0);
  if (!isUser) return { budget };
  return { budget, saleSurplus: saleSurplusAfter(t.budget, budget, scale, t.hype, t.saleSurplus, kind) };
}

export interface SeasonRevenue {
  base: number;
  successPayout: number;
  hypeRevenue: number;
  /**
   * The club-size bonus (CLUB_SIZE_INCOME × scale): what being one of the
   * country's giants or big clubs earns on top, every season. 0 for mid and
   * small clubs. See core/teams/clubSize.ts.
   */
  sizeIncome: number;
  total: number;
}

/**
 * Prize money for a final league position (1-indexed) within the club's own
 * competition, scaled down for tier 2. Three exclusive tiers: the champion's
 * prize, a top-quarter prize, and a top-half prize; the bottom half of the
 * table gets nothing beyond the base.
 *
 * **The cutoffs are a FRACTION of the division, not fixed ranks, and that is a
 * correctness requirement once divisions differ in size (2026-08-29).** They
 * shipped as a flat 5th and 10th, which is the same thing while every league
 * fields 20 clubs and stops being so the moment one doesn't: at fixed ranks a
 * 12-club league pays 10 of its 12 clubs and a 10-club second division pays
 * *every single one*, so mean prize per club runs £8.5M at 20 clubs against
 * £17.0M at 10 — a smaller league is simply richer, per club, for no footballing
 * reason. That lands straight on the documented tripwire that a weaker-but-richer
 * league climbs the ladder over a dynasty, and it did: on the coefficient audit's
 * seed 1, Scotland (12 clubs, generated second-weakest in the world) finished 20
 * seasons with the HIGHEST tier-1 mean OVR of any country, above Germany.
 *
 * The fractions are derived from the shipped constants rather than written
 * separately, so a 20-club division is byte-identical to before (0.25 → 5,
 * 0.5 → 10) and the four big leagues are untouched. `divisionSize` therefore
 * defaults to `NUM_TEAMS`, which is what every pre-existing caller meant.
 *
 * The residual is the champion's prize: it is a lump that does not divide, so a
 * small league still pays marginally more per club (£9.2M at 12 against £8.5M at
 * 20, down from £14.2M). That is deliberate — winning a title is worth the same
 * wherever you win it — and it is ~18% of the distortion the flat cutoffs had.
 */
export function successPayout(rank: number, scale: number, divisionSize = NUM_TEAMS): number {
  if (rank === 1) return PRIZE_CHAMPION * scale;
  const size = Number.isFinite(divisionSize) && divisionSize > 0 ? divisionSize : NUM_TEAMS;
  if (rank <= Math.round((PRIZE_TOP_5_CUTOFF / NUM_TEAMS) * size)) return PRIZE_TOP_5 * scale;
  if (rank <= Math.round((PRIZE_TOP_10_CUTOFF / NUM_TEAMS) * size)) return PRIZE_TOP_10 * scale;
  return 0;
}

/**
 * Season income: an equal base share for every club in the competition,
 * tiered prize money on top, and a heavily damped hype->revenue channel —
 * all scaled down for tier 2 to reflect the real financial gap between
 * top-flight and second-tier football.
 */
export function seasonRevenue(
  rank: number, hype: number, scale: number, divisionSize = NUM_TEAMS, size: ClubSize = "mid",
): SeasonRevenue {
  const base = BASE_SEASON_BUDGET * scale;
  const payout = successPayout(rank, scale, divisionSize);
  const hypeRevenue = hype * HYPE_REVENUE_PER_POINT * HYPE_REVENUE_DAMPING * scale;
  const sizeIncomeScaled = sizeIncome(size) * scale;
  return {
    base, successPayout: payout, hypeRevenue, sizeIncome: sizeIncomeScaled,
    total: base + payout + hypeRevenue + sizeIncomeScaled,
  };
}

/**
 * A club's per-season wage bill: the sum of `player.contract.salary` across
 * the roster (per-season totals set at signing by `seasonSalaryForOvr`),
 * charged once per season here; the contract UI presents them as weekly
 * figures, but the stored number is the season total.
 */
export function wageBill(roster: number[], playerSalary: Map<number, number>): number {
  return roster.reduce((sum, pid) => sum + (playerSalary.get(pid) ?? 0), 0);
}

/**
 * Season-end settlement: performance money in (success payout by final rank
 * within the club's own competition, plus hype revenue), scouting spend out.
 * Wages are NOT charged here — they are paid up front at each season's
 * start (chargeSeasonStart).
 */
export function settleSeasonEnd(
  currentBudget: number,
  rank: number,
  hype: number,
  scoutingSpend: number,
  scale: number,
  divisionSize = NUM_TEAMS,
  /** The USER's `saleSurplus`; leave undefined for an AI club (see capCredit). */
  userSaleSurplus?: number,
  /** The club's size, for its size income (core/teams/clubSize.ts). */
  size: ClubSize = "mid",
): number {
  const { successPayout: payout, hypeRevenue, sizeIncome: sizeMoney } =
    seasonRevenue(rank, hype, scale, divisionSize, size);
  return capCredit(
    currentBudget, currentBudget + payout + hypeRevenue + sizeMoney - scoutingSpend, scale, hype,
    userSaleSurplus !== undefined, "income", userSaleSurplus,
  );
}

/**
 * Season-start charge, applied when a season begins (league creation and
 * every offseason rollover, on the finalized new-season roster): the base
 * allocation (scaled down for tier 2) arrives and the squad's wages for
 * the season are paid out of it immediately.
 */
export function chargeSeasonStart(
  currentBudget: number, wages: number, scale: number, hype: number,
  /** The USER's `saleSurplus`; leave undefined for an AI club (see capCredit). */
  userSaleSurplus?: number,
): number {
  return capCredit(
    currentBudget, currentBudget + BASE_SEASON_BUDGET * scale - wages, scale, hype,
    userSaleSurplus !== undefined, "income", userSaleSurplus,
  );
}
