import type { Player, PlayerRatings, SkillKey } from "./types.js";
import { computeOvr } from "./ovr.js";
import { changedPosition } from "./positions.js";
import { gaussian, hashInts, mulberry32 } from "../../engine/rng.js";
import {
  BASE_AGE_CURVE_PEAK, PHYSICAL_AGE_SHIFT, SKILL_AGE_SHIFT,
  GK_AGE_SHIFT,
  MINUTES_FACTOR_MIN, MINUTES_FACTOR_MAX, FULL_SEASON_APPEARANCES,
  PROGRESSION_PROFILES, potentialBar, type ProgressionModel, type ProgressionProfile,
  GROWTH_DAMPING_START,
  GENERATIONAL_CHANCE, GENERATIONAL_DAMPING_END, GENERATIONAL_DAMPING_FLOOR,
  GENERATIONAL_BIAS_MIN_Z,
  POTENTIAL_SIM_TRIALS, POTENTIAL_SIM_MAX_AGE, POTENTIAL_SIM_PERCENTILE,
  RATING_MIN, RATING_MAX,
  RETIREMENT_START_AGE, RETIREMENT_BASE_PROB, RETIREMENT_PROB_PER_YEAR,
  RETIREMENT_ROSTERED_DAMPING, RETIREMENT_UNROSTERED_BASE, RETIREMENT_MAX_PROB,
  RETIREMENT_PROSPECT_POT_THRESHOLD, RETIREMENT_PROSPECT_MAX_AGE,
  YOUTH_BASE_REFERENCE_AGE, ACADEMY_GROWTH_TIMING_SPREAD,
} from "../constants.js";

/** Salt distinguishing this hash use from other pid-keyed hashes (e.g. identity rng). */
const DEV_BIAS_SALT = 0x4445_5642; // "DEVB"
/** Salt for the generational-talent flag (must differ from every other pid-keyed salt). */
const GENERATIONAL_SALT = 0x4745_4E54; // "GENT"

/**
 * Whether this player is a once-in-a-generation talent — a fixed, hidden
 * trait derived deterministically from pid (same pattern as developmentBias:
 * never drawn from the shared rng stream, so introducing it shifts nothing
 * else). Generational players develop under a much softer growth-damping
 * curve (see GENERATIONAL_* in constants.ts) and can genuinely reach the
 * 90+ OVR range the normal curve makes unreachable.
 */
export function isGenerational(pid: number): boolean {
  return mulberry32(hashInts(GENERATIONAL_SALT, pid))() < GENERATIONAL_CHANCE;
}

/**
 * A player's fixed development "personality": a standard-normal z-score
 * derived deterministically from their pid, not drawn from the shared rng
 * stream (so introducing/tuning this never shifts other players' generated
 * ratings/names/etc. — see the RNG-stream-order lesson). Positive = trends
 * toward a clean developer every season; negative = trends toward a bust.
 * Same value for a given pid every time it's read, so it applies
 * consistently across a player's whole career.
 */
function developmentBias(pid: number): number {
  return gaussian(mulberry32(hashInts(DEV_BIAS_SALT, pid)));
}

/**
 * Physical ratings peak earliest and decline first.
 *
 * Exported because world generation splits its age offsets along exactly this
 * line (see `ageCurveOffsets` in generate.ts). Two copies of the split would be
 * two chances for generation to age a rating the sim then develops on the other
 * curve.
 */
export const PHYSICAL_KEYS: readonly SkillKey[] = ["speed", "strength", "stamina", "jumping"];
/** Everything else: technical/mental skills (plus goalkeeping) peak later and decline slower. */
const SKILL_KEYS_GROUP: readonly SkillKey[] = [
  "shortPass", "longPass", "crosses", "dribbling", "longShot", "finishing",
  "tackling", "interceptions", "positioning", "goalkeeping",
];

const clampRating = (x: number): number =>
  Math.round(Math.max(RATING_MIN, Math.min(RATING_MAX, x)));

/** Piecewise-linear interpolation over sorted [x, y] control points, clamped at the ends. */
function interpolate(table: readonly (readonly [number, number])[], x: number): number {
  if (x <= table[0][0]) return table[0][1];
  const last = table[table.length - 1];
  if (x >= last[0]) return last[1];
  for (let i = 0; i < table.length - 1; i++) {
    const [x0, y0] = table[i];
    const [x1, y1] = table[i + 1];
    if (x >= x0 && x <= x1) {
      const t = (x - x0) / (x1 - x0);
      return y0 + t * (y1 - y0);
    }
  }
  return last[1];
}

/** Age at the given season, derived from the player's birth season. */
export function ageOf(player: Player, season: number): number {
  return season - player.born;
}

/**
 * Base expected rating delta for an age, read off the model's curve (keyed by
 * age - peak).
 *
 * Exported so world generation can derive its age model from the same curve
 * progression runs on (see `ageCurveOffsets` in generate.ts). It must be this
 * curve and not a second table: the whole point of generating a player at an
 * age-appropriate level is to cancel the growth the sim is about to give him,
 * so a curve retune has to reach both sides or the cancellation drifts.
 */
export function baseAgeDelta(profile: ProgressionProfile, effectiveAge: number): number {
  return interpolate(profile.ageCurve, effectiveAge - BASE_AGE_CURVE_PEAK);
}

/** Linearly interpolate a young/old std dev pair by age (narrows as players age). */
function sdAt(young: number, old: number, age: number): number {
  return young + (old - young) * Math.max(0, Math.min(1, (age - 18) / (RETIREMENT_START_AGE - 18)));
}

/**
 * Development bias's std dev, tapering to 0 by peak age (not retirement age
 * like `sdAt` above). A persistent per-player bias that kept a nonzero
 * contribution all the way through decline years would give a lucky
 * player's rating group a nonzero *expected lifetime delta* over a
 * 15+-season career — precisely the compounding failure mode
 * `SKILL_AGE_SHIFT`/`GK_AGE_SHIFT` were tuned to close (see their comment).
 * Confining the bias to growth years keeps its effect to "how this prospect
 * develops," not "this veteran defies the aging curve forever."
 */
function biasSdAt(young: number, age: number): number {
  return young * Math.max(0, 1 - Math.max(0, age - 18) / (BASE_AGE_CURVE_PEAK - 18));
}

/**
 * Scales down the *positive* part of a season's development as current ovr
 * climbs through [GROWTH_DAMPING_START, GROWTH_DAMPING_END] toward
 * GROWTH_DAMPING_FLOOR — big breakout jumps should get rarer the closer a
 * player already is to elite, independent of age. 1 (no damping) at/below
 * the start of the range, GROWTH_DAMPING_FLOOR at/above the end.
 */
function growthDamping(profile: ProgressionProfile, ovr: number, generational: boolean): number {
  // Generational talents damp on a much softer curve (same start, far higher
  // end and floor) — elite is resistible, legendary is merely rare. Deliberately
  // NOT read off the profile: a generational talent is a property of the player,
  // not of the save's development model, and both shipped models put the same
  // numbers in `dampingEnd`/`dampingFloor` anyway (see PROGRESSION_PROFILES for
  // why relaxing them for "steady" was built, measured and reverted).
  const end = generational ? GENERATIONAL_DAMPING_END : profile.dampingEnd;
  const floor = generational ? GENERATIONAL_DAMPING_FLOOR : profile.dampingFloor;
  if (ovr <= GROWTH_DAMPING_START) return 1;
  if (ovr >= end) return floor;
  const t = (ovr - GROWTH_DAMPING_START) / (end - GROWTH_DAMPING_START);
  return 1 - t * (1 - floor);
}

/**
 * One season of rating movement: each rating group (physical vs. skill,
 * further shifted for GKs) reads its own expected delta off the base age
 * curve, nudged by `minutesFactor` during growth years only; decline years
 * are age/group-driven alone. On top of that mean, the player's fixed
 * `developmentBias` (same sign/scale every season — a clean developer or a
 * bust) and a per-group "form" roll (fresh gaussian each season, shared
 * across every rating in that group) combine into a single per-group
 * delta; if that combined delta is positive, `growthDamping` scales it down
 * based on the player's *current* ovr (declines are never damped — a bust
 * should decline just as easily whether they're rated 55 or 75). Finally,
 * independent per-rating noise applies on top, undamped. Per-rating noise
 * alone would mostly cancel out once averaged into a weighted ovr across
 * 10+ ratings, making real breakout/bust seasons statistically
 * near-impossible; the shared bias/form terms survive that averaging and
 * are what actually swings ovr season to season. Shared by real progression
 * and potential's forward simulation so both use the exact same development
 * model. Does not mutate the input.
 *
 * Which curve and which spreads it reads come from the save's
 * `ProgressionModel` (see `PROGRESSION_PROFILES`). **The model scales the
 * draws, never the draw COUNT**: both `gaussian(rng)` calls below happen
 * whatever the profile says, and `gaussian` is itself exactly two `rng()`
 * draws with no rejection loop. So switching a save's model advances the
 * shared stream identically — which is what makes the setting safe to flip
 * mid-save, and what lets `"random"` be provably the game as it was.
 */
function stepRatings(
  rng: () => number,
  profile: ProgressionProfile,
  ratings: PlayerRatings,
  age: number,
  pos: Player["pos"],
  minutesFactor: number,
  pid: number,
  heightCm: number,
): PlayerRatings {
  const gkShift = pos === "GK" ? GK_AGE_SHIFT : 0;
  const noiseSd = sdAt(profile.noiseSdYoung, profile.noiseSdOld, age);
  const formSd = sdAt(profile.formSdYoung, profile.formSdOld, age);
  const biasSd = biasSdAt(profile.biasSdYoung, age);
  const generational = isGenerational(pid);
  // A generational talent's development personality is floored at a solidly
  // positive z — never a total bust, though per-season form rolls still vary
  // (a slump season stays possible; the trend doesn't).
  const biasZ = generational
    ? Math.max(developmentBias(pid), GENERATIONAL_BIAS_MIN_Z)
    : developmentBias(pid);
  const bias = biasZ * biasSd;
  const damping = growthDamping(profile, computeOvr(pos, ratings, heightCm), generational);
  const next = { ...ratings };
  for (const [group, shift] of [
    [PHYSICAL_KEYS, gkShift + PHYSICAL_AGE_SHIFT],
    [SKILL_KEYS_GROUP, gkShift + SKILL_AGE_SHIFT],
  ] as const) {
    const base = baseAgeDelta(profile, age + shift);
    const mean = base > 0 ? base * minutesFactor : base;
    const formRoll = gaussian(rng) * formSd;
    const combined = mean + bias + formRoll;
    const dampedCombined = combined > 0 ? combined * damping : combined;
    for (const key of group) {
      next[key] = clampRating(next[key] + dampedCombined + gaussian(rng) * noiseSd);
    }
  }
  return next;
}

/**
 * Potential (BBGM-style): a scout's *estimate*, not a growth ceiling — it has
 * no influence on progressPlayer. Computed by simulating a player's future
 * career forward POTENTIAL_SIM_TRIALS times using the same age-curve model
 * (assuming average future playing time), tracking the peak ovr reached in
 * each trial, and reading off the POTENTIAL_SIM_PERCENTILE. So on average a
 * player exceeds this number about 25% of the time, matching real careers
 * where most players fall short of their potential but some meet or beat it.
 *
 * Because it forward-simulates with the *save's own* development model, a
 * `"steady"` save's estimate is a far sharper forecast than a `"random"`
 * one's — sixteen trials of a near-deterministic career agree with each other.
 * That is the correct reading rather than a degenerate one: in a world where
 * luck no longer decides careers, a scout genuinely can tell you where a
 * prospect ends up, and the scouting fog (`potentialFog`) becomes the only
 * thing standing between the user and that answer.
 *
 * `model` defaults to `"random"` — the shipped model, and the model every
 * save that predates the setting is on — so a caller that does not care
 * (tests, probes, fixtures) gets the game as it was. The three call paths
 * that *must* pass it are world generation, youth intake and roster import,
 * all of which reach here via `generatePlayer`; a steady save that forgot one
 * would misprice exactly the prospects its Youth Intake screen is asking the
 * user to choose between, so `progressionModel.test.ts` pins each of them.
 */
export function estimatePotential(
  rng: () => number,
  ratings: PlayerRatings,
  ovr: number,
  age: number,
  pos: Player["pos"],
  heightCm: number,
  pid: number,
  model: ProgressionModel = "random",
): number {
  const profile = PROGRESSION_PROFILES[model];
  const peaks: number[] = [];
  for (let trial = 0; trial < POTENTIAL_SIM_TRIALS; trial++) {
    let simRatings = ratings;
    let peak = ovr;
    // Starts at the reference age, not at `age`, for players below it: the model
    // does not step before then (see `progressPlayer`; an academy kid's growth
    // toward his `youthTarget` lands on ratings this was forecast from), so a
    // 15-year-old's ceiling is forecast over exactly the years a 16-year-old's is. Without this clamp a
    // younger intake reads a HIGHER potential purely for having one more
    // simulated year, which then slides every absolute potential gate in the
    // game (AI_PROSPECT_MIN_POT, FREE_AGENT_CULL_MAX_POT).
    const from = Math.max(age, YOUTH_BASE_REFERENCE_AGE);
    for (let simAge = from + 1; simAge <= POTENTIAL_SIM_MAX_AGE; simAge++) {
      simRatings = stepRatings(rng, profile, simRatings, simAge, pos, 1, pid, heightCm);
      const simOvr = computeOvr(pos, simRatings, heightCm);
      if (simOvr > peak) peak = simOvr;
    }
    peaks.push(peak);
  }
  peaks.sort((a, b) => a - b);
  const idx = Math.min(peaks.length - 1, Math.floor(POTENTIAL_SIM_PERCENTILE * peaks.length));
  return peaks[idx];
}

/** Salt for an academy kid's early-or-late growth timing (must differ from every other pid-keyed salt). */
const YOUTH_TIMING_SALT = 0x5954_494d; // "YTIM"

/**
 * One season of growth for a kid below YOUTH_BASE_REFERENCE_AGE, in rating
 * points on every rating.
 *
 * Read off the model's own curve AT the reference age, averaged over the two
 * rating groups at full academy minutes, so the years before sixteen move at the
 * pace of the year just after it. Derived rather than tuned, the same argument
 * generation's age offsets make: a curve retune reaches both sides at once.
 */
export function youthGrowthPerSeason(model: ProgressionModel = "random"): number {
  const profile = PROGRESSION_PROFILES[model];
  const physical = baseAgeDelta(profile, YOUTH_BASE_REFERENCE_AGE + PHYSICAL_AGE_SHIFT);
  const skill = baseAgeDelta(profile, YOUTH_BASE_REFERENCE_AGE + SKILL_AGE_SHIFT);
  return (MINUTES_FACTOR_MAX * (physical + skill)) / 2;
}

/**
 * How far below the ratings he was rolled with an academy kid sits at `age`.
 *
 * A full season's growth per year short, except the final year, which a pid
 * hash splits between early and late developers (`ACADEMY_GROWTH_TIMING_SPREAD`).
 * Zero at and past the reference age — which is the whole guarantee: the path
 * varies, the landing does not.
 */
export function youthShortfall(pid: number, age: number, model: ProgressionModel = "random"): number {
  const years = YOUTH_BASE_REFERENCE_AGE - age;
  if (years <= 0) return 0;
  const growth = youthGrowthPerSeason(model);
  if (years > 1) return growth * years;
  const timing = mulberry32(hashInts(YOUTH_TIMING_SALT, pid))() * 2 - 1;
  return growth * (1 - ACADEMY_GROWTH_TIMING_SPREAD * timing);
}

/**
 * The ratings an academy kid shows at `age`, given the ratings he was rolled
 * with (`Player.youthTarget`).
 *
 * The SAME amount comes off every rating, deliberately. A uniform shift cancels
 * out of every position's OVR comparison (each weight row sums to 100), so the
 * position a kid rates best at is the same at 14 as at 16 and the snapshots
 * `changedPosition` reads never carry a growth artifact. Clamped at RATING_MIN,
 * which is the only place a kid's shape can bend, and it bends back on landing.
 */
export function youthRatingsAt(
  target: PlayerRatings,
  pid: number,
  age: number,
  model: ProgressionModel = "random",
): PlayerRatings {
  const shortfall = youthShortfall(pid, age, model);
  if (shortfall === 0) return target;
  const shown = { ...target };
  for (const key of Object.keys(target) as SkillKey[]) {
    shown[key] = clampRating(target[key] - shortfall);
  }
  return shown;
}

/**
 * Season-end rating movement (see stepRatings) followed by a fresh potential
 * estimate off the new ratings. Does not mutate the input.
 *
 * `player.ratingsLocked` (God Mode) freezes the outcome, not the work: the rng
 * draws are spent exactly as they would have been and only the result is
 * discarded. That is the whole reason the branch sits at the return rather than
 * at the top — the shared stream's draw count is load-bearing, so an early exit
 * would shift every player generated after this one and make one locked player
 * silently re-roll the rest of the world.
 *
 * A locked player still gets his snapshot appended, carrying the frozen values.
 * `hist` is what the OVR chart plots and what `ovrDuringSeason` reads for the
 * awards, so skipping it would leave a hole in his career rather than a flat
 * line through it.
 */
/**
 * A season's rating movement at a big club (club size, core/teams/clubSize.ts):
 * every gain scaled by `growth`, every loss by `decline`, clamped the way
 * stepRatings is. Ratings are whole numbers and most seasonal moves are 1-2
 * points, so plain rounding would erase the edge; the fractional part is
 * rounded up or down on a hash of (pid, season, skill), which keeps the mean
 * exact and spends no shared rng. Pure.
 *
 * Why it exists: measured on main, a league's top third lost ~0.9 OVR a season
 * to development against ~0.1 for its bottom third, because growthDamping
 * throttles growth above GROWTH_DAMPING_START, so every squad converged on the
 * same level and no market lever could keep the big clubs ahead past about ten
 * seasons (docs/club-size-tuning.md). Better coaching and facilities at the
 * biggest clubs is the real-world counterweight.
 */
const EDGE_SALT = 0x45444745; // "EDGE"

export function withEdge(
  before: PlayerRatings, after: PlayerRatings, edge: { growth: number; decline: number },
  pid: number, season: number,
): PlayerRatings {
  const out = { ...after };
  (Object.keys(after) as SkillKey[]).forEach((k, i) => {
    const d = after[k] - before[k];
    if (d === 0) return;
    const scaled = d * (d > 0 ? edge.growth : edge.decline);
    const floor = Math.floor(scaled);
    const u = mulberry32(hashInts(EDGE_SALT, pid, season, i))();
    const step = floor + (u < scaled - floor ? 1 : 0);
    out[k] = Math.max(RATING_MIN, Math.min(RATING_MAX, before[k] + step));
  });
  return out;
}

export function progressPlayer(
  rng: () => number,
  player: Player,
  season: number,
  inAcademy = false,
  model: ProgressionModel = "random",
  /**
   * The development edge of the club he spent the season at (club size:
   * CLUB_SIZE_DEVELOPMENT). Each rating's gain is multiplied by `growth` and
   * each loss by `decline`, after every draw is spent, so it moves no rng.
   * Absent means no edge, which is bit-identical to before it existed.
   */
  edge?: { growth: number; decline: number },
): Player {
  const profile = PROGRESSION_PROFILES[model];
  const age = ageOf(player, season);

  let minutesFactor: number;
  if (inAcademy) {
    // Academy players have no senior appearances to read minutes from, but
    // they train full-time — assume a full season rather than reading their
    // (always-zero) senior stats and penalizing them for not playing games
    // they're not eligible for.
    minutesFactor = MINUTES_FACTOR_MAX;
  } else {
    const lastSeasonStats = player.stats.find((s) => s.season === season);
    const appearances = lastSeasonStats?.appearances ?? 0;
    minutesFactor = MINUTES_FACTOR_MIN
      + (MINUTES_FACTOR_MAX - MINUTES_FACTOR_MIN)
        * Math.max(0, Math.min(1, appearances / FULL_SEASON_APPEARANCES));
  }

  // He trains as what he currently is, so the rating step reads his old
  // position; only once the season's development has landed do we ask whether
  // it has made him something else.
  const rawStep = stepRatings(
    rng, profile, player.ratings, age, player.pos, minutesFactor, player.pid, player.heightCm,
  );
  const stepped = edge ? withEdge(player.ratings, rawStep, edge, player.pid, season) : rawStep;
  const steppedPos = changedPosition(player, stepped) ?? player.pos;
  const steppedOvr = computeOvr(steppedPos, stepped, player.heightCm);
  const steppedPotential = estimatePotential(
    rng, stepped, steppedOvr, age, steppedPos, player.heightCm, player.pid, model,
  );

  // Every draw above has now been spent. From here on a locked player simply
  // keeps what he already had.
  //
  // `preDevelopment` is the second reason to discard the step, and it is what
  // makes a `YOUTH_AGE` below `YOUTH_BASE_REFERENCE_AGE` safe. Ratings are
  // rolled with no age term, so an earlier intake is not a rawer player, it is
  // the same player handed an extra year on the growth side of the curve —
  // measured, +5 OVR across the whole world over 20 seasons. Paying for it at
  // GENERATION does not work: the soft floor and RATING_MIN clamp most of the
  // reduction away (~0.27 OVR per point of YOUTH_BASE_OFFSET), which is why
  // three separate generation-side corrections each moved the world by well
  // under a point. Paying for it here does, because a discarded step is
  // discarded for every player at every academy regardless of where he starts.
  //
  // So the model's own step never runs below the age it was calibrated at. An
  // academy kid carrying a `youthTarget` does still grow, toward ratings rolled
  // at that age (below), which is growth that cannot move where he lands. Inert
  // while YOUTH_AGE >= YOUTH_BASE_REFERENCE_AGE, which is what makes this a
  // no-op for a save at the reference age.
  const preDevelopment = age < YOUTH_BASE_REFERENCE_AGE;
  const locked = player.ratingsLocked === true || preDevelopment;

  // An academy kid carrying the ratings he was rolled with grows toward them
  // instead of holding still, and lands on them exactly the season he reaches
  // the reference age. The shared-rng step above is still spent and discarded,
  // so this changes no draw count; potential stays as it was because it was
  // already forecast from those rolled ratings. God Mode's lock wins, as it
  // does over everything else here.
  const target = preDevelopment && player.ratingsLocked !== true ? player.youthTarget : undefined;
  const grown = target ? youthRatingsAt(target, player.pid, age + 1, model) : undefined;
  const ratings = grown ?? (locked ? player.ratings : stepped);
  const pos = locked ? player.pos : steppedPos;
  const ovr = grown
    ? computeOvr(player.pos, grown, player.heightCm)
    : (locked ? player.ovr : steppedOvr);
  const potential = locked ? player.potential : steppedPotential;
  // Kept while he still has a year to go; dropped the season he lands (and off
  // anyone already past the age, e.g. after a God Mode age edit).
  const { youthTarget: _youthTarget, ...withoutTarget } = player;
  const base = player.youthTarget !== undefined && age + 1 < YOUTH_BASE_REFERENCE_AGE
    ? player
    : withoutTarget;

  // Career peak, kept as a running maximum rather than re-derived from `hist`
  // by everyone who wants it. Compared against the snapshot being appended
  // here, which is the only place a player's ovr ever changes.
  const priorPeak = player.peakOvr ?? player.ovr;
  const beatsPeak = ovr > priorPeak;

  return {
    ...base,
    pos,
    ratings,
    ovr,
    potential,
    peakOvr: beatsPeak ? ovr : priorPeak,
    peakOvrSeason: beatsPeak ? season : (player.peakOvrSeason ?? season),
    hist: [...player.hist, { season, ratings, ovr, potential, academy: inAcademy, pos }],
  };
}

/**
 * Retirement probability for one offseason. Age sets the curve's shape,
 * `wanted` sets its scale — see the `RETIREMENT_*` block in constants.ts for
 * why roster status is (almost) the whole quality signal and why it has to be
 * read from last season rather than live.
 *
 * A wanted player gets the age curve damped but never zeroed; an unwanted one
 * gets a flat per-season chance at any age on top of the undamped curve, so
 * players nobody will sign drift out of the game instead of accumulating in
 * the free-agent pool forever.
 */
export function retirementProbability(age: number, wanted = true): number {
  const ageTerm = age < RETIREMENT_START_AGE
    ? 0
    : RETIREMENT_BASE_PROB + (age - RETIREMENT_START_AGE) * RETIREMENT_PROB_PER_YEAR;
  return Math.min(
    RETIREMENT_MAX_PROB,
    wanted
      ? ageTerm * RETIREMENT_ROSTERED_DAMPING
      : RETIREMENT_UNROSTERED_BASE + ageTerm,
  );
}

/**
 * Whether retirement treats this player as wanted: a club rostered him last
 * season, or he's young enough and high-ceilinged enough that one plainly will.
 * The second clause stops a high-ceiling teenager who happens to be between
 * clubs from washing out at journeyman rates.
 *
 * The age bound is essential, not cosmetic: `estimatePotential` never returns
 * less than current ovr, so without it every unsigned player above ovr 65 —
 * veterans included — would be exempted onto the damped curve and retire *less*
 * than under the old age-only model. See `RETIREMENT_PROSPECT_MAX_AGE`.
 *
 * The ceiling bar moves with the save's development model. A steady save lists
 * lower potentials for the same players, so a fixed bar would exempt half as
 * many prospects and wash the pool's young free agents out — which measurably
 * starves AI free agency of the useful under-24s it fills holes with. See
 * `potentialBar`.
 */
export function isWantedForRetirement(
  player: Player,
  rostered: boolean,
  age: number,
  model: ProgressionModel = "random",
): boolean {
  return rostered
    || (age < RETIREMENT_PROSPECT_MAX_AGE
      && player.potential > potentialBar(RETIREMENT_PROSPECT_POT_THRESHOLD, model));
}

/**
 * Roll whether a player retires at the end of the given season. Consumes
 * exactly one `rng()` draw whether or not he's rostered, so the shared stream's
 * draw *count* is unchanged from the age-only version (the outcomes move, of
 * course — that's the point).
 */
export function rollRetirement(
  rng: () => number,
  player: Player,
  season: number,
  rostered = true,
  model: ProgressionModel = "random",
): boolean {
  const age = ageOf(player, season);
  return rng() < retirementProbability(age, isWantedForRetirement(player, rostered, age, model));
}
