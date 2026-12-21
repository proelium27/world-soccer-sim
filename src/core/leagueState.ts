import type { Player } from "./players/types.js";
import type { PlayedMatch, SeasonHistoryEntry } from "./standings.js";
import type { StoredTeam } from "./teams/clubs.js";
import type { ScheduleGame } from "./schedule.js";
import type { CompletedTransfer, TransferNegotiation } from "./transfers/negotiation.js";
import type { TransferClause } from "./transfers/clauses.js";
import type { DebtSanction } from "./finance/debt.js";
import type { InboundOffer } from "./transfers/inboundOffers.js";
import type { NewsEvent } from "./newsEvents.js";
import type { ArchivedPlayer } from "./players/archive.js";
import type { PlayerName } from "./players/playerNames.js";
import type { PowerRankingSnapshot } from "./teams/powerRanking.js";
import type { ActiveLoan, LoanListing, LoanRejection } from "./loans.js";
import type { Competition } from "./competitions.js";
import type { DefunctTeam } from "./worldRestructure.js";
import type { CupState } from "./cup/types.js";
import type { DomesticCupState } from "./domesticCup/types.js";
import type { PromotionPlayoff } from "./promotionPlayoff.js";
import type { TitlePlayoff } from "./titlePlayoff.js";
import type { SuperCupTie } from "./superCup/types.js";
import type { ClubWorldCup } from "./clubWorldCup/types.js";
import { buildDomesticCups } from "./domesticCup/cup.js";
import type { InternationalState } from "./international/types.js";
import { emptyInternationalState } from "./international/index.js";
import type { ManagerState } from "./manager/types.js";
import { emptyManagerState } from "./manager/types.js";
import type { NationalManagerState } from "./nationalManager/types.js";
import { emptyNationalManagerState } from "./nationalManager/types.js";
import { generateWorld } from "./league/generate.js";
import { assignIdentities, assignAIFormations } from "./teams/clubs.js";
import { buildCompetitionSchedule } from "./schedule.js";
import { assignConferences } from "./conferences.js";
import { worldCompetitions } from "./competitions.js";
import { reconcileScoutingObserved } from "./scouting/potentialFog.js";
import {
  DEFAULT_DIFFICULTY, DEFAULT_WORLD_CUP_SIZE, OVR_SCALE_SHIFT,
  type Difficulty, type ProgressionModel, type WorldCupSize,
} from "./constants.js";
import { isSpectatorTid } from "./spectator.js";
import type { AwardFormula } from "./awardFormula.js";
import type { ContinentalFormats } from "./cup/cupShape.js";
import { seedReputations } from "./teams/reputationSeed.js";
import { seedClubSizes, sizeIncome, sizeOf } from "./teams/clubSize.js";
import { financeScale } from "./finance/budget.js";

export type { StoredTeam } from "./teams/clubs.js";
export type { ScheduleGame } from "./schedule.js";

/** Every competition's season, concatenated. Lives in schedule.ts; re-exported for the callers that always imported it from here. */
export { buildCompetitionSchedule } from "./schedule.js";

export interface LeagueStore {
  lid: number;
  meta: {
    name: string;
    created: number;
    userTid: number;
    /**
     * The real-world year this save's season 1 is displayed as, chosen when
     * the league was created. **Cosmetic only** — seasons stay a 1-based
     * counter everywhere in the sim, and nothing reads this but the UI's
     * `seasonYear` formatter. Optional, and deliberately not backfilled: a
     * save written before the picker existed has no answer, and absent
     * already means the 2026 those saves have always displayed.
     */
    startYear?: number;
    /**
     * The club the user really manages, set only on a multi-season jump's
     * working copy while `userTid` is parked at the autopilot sentinel.
     * Everything else in the sim reads `userTid` and so hands the club to the
     * AI; the academy pipeline reads this instead, because it runs on defaults
     * and there is no reason a jump should empty it. `endAutopilot` deletes it,
     * so it never reaches disk, and absent means "same as userTid".
     */
    autopilotTid?: number;
    /**
     * Which rating scale this save's stored ratings are on, as the
     * `OVR_SCALE_SHIFT` in force when they were generated.
     *
     * The one piece of version information a save carries about its own
     * numbers, and it exists because the alternative failed loudly: every
     * threshold in the game moved +11 with the scale, so a save left on the old
     * one would field 65-rated players against an 81-rated Division 2 ceiling
     * and pay wages off a floor 11 points below its own squad — about 5.6x too
     * cheap. `migrate.ts` compares this against the live constant and lifts the
     * stored ratings by the difference.
     *
     * **Absent means 0**, i.e. a save from before the shift, which is exactly
     * right: those saves were generated on the unshifted scale. Once migrated
     * the field is written, so the lift happens once and is not re-applied.
     * Keeping it as a number rather than a boolean is what lets the scale move
     * again later without a second marker.
     */
    ovrScale?: number;
  };
  /** The leagues in this save's world, one entry per division per country (see competitions.ts). */
  competitions: Competition[];
  teams: StoredTeam[];
  players: Player[];
  season: number;
  phase: "regular" | "offseason";
  schedule: ScheduleGame[];
  played: PlayedMatch[];
  /** User↔club transfer talks for the current window (pruned when a new window's talks start). */
  negotiations: TransferNegotiation[];
  /** AI clubs' offers for the user's own players, current window (see transfers/inboundOffers.ts). */
  inboundOffers: InboundOffer[];
  /** Completed transfers, all seasons (newest last). */
  transfers: CompletedTransfer[];
  /**
   * Live contingent money attached to deals the user negotiated: sell-on shares
   * and bonuses (see transfers/clauses.ts).
   *
   * Its own field rather than a column on `CompletedTransfer`, and that is a
   * correctness requirement rather than tidiness. `detachTransfers` windows the
   * transfer log to the last PLAYER_SETTLED_SEASONS seasons before it crosses to
   * the worker — and a bonus settles, and a resale triggers a sell-on, *inside*
   * that worker. A clause older than the window would be read as absent and
   * silently pay nobody. It is also live state that gets deleted when it
   * resolves, where the log is append-only history.
   *
   * Bounded without a cap: a clause dies on payout, on expiry, when the player
   * leaves the club that owes it, and when he leaves the world (scrubbed
   * alongside the watchlist at both retirement and the free-agent cull).
   */
  transferClauses: TransferClause[];
  /**
   * The season whose winter AI transfer market has already run, so it fires
   * exactly once per season no matter how the user batches matchdays. null =
   * hasn't run this season (reset every offseason rollover). The summer
   * market runs inside simOffseason and needs no such flag.
   */
  winterMarketRunSeason: number | null;
  /** Final league table for every completed season, oldest first. */
  seasonHistory: SeasonHistoryEntry[];
  /** Player accomplishments (hat-tricks, standout ratings, goal milestones), all seasons, oldest first. */
  newsEvents: NewsEvent[];
  /**
   * Permanent career records for retirees good enough to stay on the all-time
   * lists (`/frivolities`). Retirement deletes the player from `players`
   * outright, so without this a legend vanishes the season he hangs up.
   *
   * Quality-gated and hard-capped — see players/archive.ts and the
   * `RETIREE_ARCHIVE_*` block in constants.ts — because a 240-club world retires
   * hundreds of players every offseason and an ungated list is exactly the bug
   * that produced the 88 MB save. Old saves backfill to empty and fill from
   * their next offseason on: the players already deleted left no trace to
   * reconstruct.
   */
  retiredPlayers: ArchivedPlayer[];
  /**
   * Who every *other* deleted player was: five fields, no career.
   *
   * The companion to `retiredPlayers` and deliberately not the same list. That
   * one is a leaderboard and is capped for it; this one exists so the records
   * still pointing at a deleted player can name him, which is a question about
   * every referenced pid rather than about the best 2,000 careers. Without it a
   * long save forgets its own history — measured at season 101, the archive's
   * prune bar sits at peak ovr 79 and 78% of historical pid references resolve
   * to nobody.
   *
   * Written only for retirees, and only for pids the history actually
   * references, so it is bounded by the records that need it rather than by a
   * cap (see players/playerNames.ts). ~102 bytes a row.
   *
   * Old saves backfill to empty and fill from their next offseason on. Anyone
   * already deleted stays nameless: this is the same one-way door
   * `awardWinners` documents, and no migration can reopen it.
   */
  playerNames: PlayerName[];
  /**
   * Power-rankings snapshots taken at fixed points during every season (every
   * POWER_SNAPSHOT_INTERVAL matchdays plus the finale — see simThrough),
   * oldest first. Persisted because past rankings can't be recomputed: rosters
   * change mid-season and `played` is wiped at every offseason rollover.
   */
  powerRankingHistory: PowerRankingSnapshot[];
  /** Loans currently in effect (parent club still owns the contract, loanee club fields him and pays wages). */
  activeLoans: ActiveLoan[];
  /** The user's own senior-roster players listed for an outgoing loan, awaiting an AI club's offer. */
  loanListings: LoanListing[];
  /** Incoming loan offers the user has turned down this window (see loans.ts's loanOfferCandidates). */
  loanRejections: LoanRejection[];
  /**
   * Players the user has starred to keep an eye on — a shortlist, in the order
   * they were added. Read by `/watchlist`; see core/watchlist.ts.
   *
   * Stored as bare pids because everything else about a watched player (club,
   * rating, price, whether he's buyable) is a question about the world *now*,
   * not about the day he was starred, so it is all derived on read.
   *
   * The other league-level user lists beside it here are their club's business
   * and are dropped when the user takes a new job; this one deliberately isn't
   * (see manager/switchClub.ts) — it's the manager's own notebook, not the
   * club's. Scrubbed when a watched player retires or is culled, since a pid
   * that names nobody can never be un-starred through the UI.
   *
   * Migrated to `[]`, which is what every save written before it means.
   */
  watchlist: number[];
  /**
   * The Continental Cup being played during the current season, or null when
   * none runs (season 1 always — no prior-season table to qualify from — and
   * any world that can't field a full 16-team bracket). Seeded each offseason
   * from the just-finished tier-1 tables; see core/cup.
   */
  cup: CupState | null;
  /** Every completed Continental Cup, oldest first (archived at offseason rollover). */
  cupHistory: CupState[];
  /**
   * The Continental Shield being played during the current season, or null when
   * none runs (season 1, a world too small to field one, or a save from before
   * the Shield existed — those pick one up at their next offseason).
   *
   * Held as its own field rather than folded into a list of cups: `cup` has
   * some thirty readers across the sim and the UI, and a list would turn every
   * one of them into a lookup. The two share everything structural — see
   * CUP_FORMATS for the handful of numbers that differ.
   */
  shield: CupState | null;
  /** Every completed Continental Shield, oldest first (archived at offseason rollover). */
  shieldHistory: CupState[];
  /**
   * The Americas Cup being played during the current season — the continental
   * competition for the Americas' top flights. Null in season 1 and in any
   * world with too few American leagues to field one.
   *
   * Optional, unlike the two European competitions, so a test fixture or a
   * hand-built league written before the Americas existed still typechecks and
   * simply has none; migrate backfills it for real saves.
   */
  americasCup?: CupState | null;
  /** Every completed Americas Cup, oldest first (archived at offseason rollover). */
  americasCupHistory?: CupState[];
  /**
   * This summer's Club World Cup while it is being played (see
   * core/clubWorldCup), with box scores. Drawn when a `season % 4 == 3` season
   * ends, played in stages during the offseason, and archived into
   * `clubWorldCupHistory` at the advance, which also plays anything left.
   * Optional, no backfill: a save from before it existed simply has none.
   */
  clubWorldCup?: ClubWorldCup | null;
  /** Every finished Club World Cup, oldest first, box scores folded into stat lines. */
  clubWorldCupHistory?: ClubWorldCup[];
  /**
   * God Mode's switch for the Club World Cup. Absent means on. Read only at the
   * draw, so switching it off never cancels an edition already drawn.
   */
  clubWorldCupEnabled?: boolean;
  /**
   * This season's domestic cups, one per country — a straight knockout across
   * both of a country's divisions, drawn open round by round. Unlike the
   * Continental Cup these run from season 1 (nothing has to qualify), so the
   * list is only empty on a world too small to field one. See core/domesticCup.
   */
  domesticCups: DomesticCupState[];
  /** Every completed domestic cup, oldest first (archived at offseason rollover). */
  domesticCupHistory: DomesticCupState[];
  /**
   * The promotion playoffs decided by the season that just ended, one per
   * country that holds one.
   *
   * **Transient, not history.** Filled the moment the season ends (in
   * simThrough, before the board reviews it, so a manager who goes up is told
   * so) and emptied again by the offseason that consumes it — which copies the
   * same records onto that season's `seasonHistory` entry, where they live
   * permanently. So it is non-empty only while the user is sitting in the
   * offseason looking at the result, and the page reads both places for the
   * same reason the Cup page reads `cup` and `cupHistory`.
   *
   * Old saves backfill to empty and pick playoffs up at their next season end.
   * See core/promotionPlayoff.ts.
   */
  promotionPlayoffs: PromotionPlayoff[];
  /**
   * The title playoffs decided by the season that just ended — transient in
   * exactly the way `promotionPlayoffs` is, and for the same reason: filled at
   * the season boundary, copied onto that season's history entry and emptied by
   * the offseason. Optional so a fixture written before them still typechecks.
   * See core/titlePlayoff.ts.
   */
  titlePlayoffs?: TitlePlayoff[];
  /**
   * This preseason's super cups — one per country between its league champions
   * and its domestic cup winners, plus the one worldwide match between the
   * Continental Cup and Shield winners.
   *
   * Seeded during the offseason roll, when every winner that contests them has
   * just been decided, and played before the season's first matchday on the
   * squads that will actually start it. They then sit here unchanged for the
   * rest of the season so the page has something to show, and are copied onto
   * the season's `seasonHistory` entry at the next rollover.
   *
   * `tie === null` on any of them is the preseason gate: `simThrough` will not
   * start the season while one is unplayed. That is *derived* rather than a new
   * `phase` value on purpose — a third phase would need migrating into every
   * save and read by everything that switches on the field, for a state that
   * lasts one click.
   *
   * Old saves backfill to empty and pick super cups up at their next rollover.
   * See core/superCup.
   */
  superCups: SuperCupTie[];
  /**
   * Financial sanctions against the user's club, one record per season it
   * ended too deep in the red — a registration embargo, and past a further
   * threshold a points deduction on top.
   *
   * Appended in the offseason from the balance the club ended the season on
   * (after prize money settles), and read for the season each record names.
   * Nothing else in the sim writes here and AI clubs are never assessed, which
   * is what keeps this off the strength ladder and out of the dynasty audits —
   * see the DEBT_* block in constants.ts.
   *
   * Optional: absent on every save written before debt existed, and
   * `migrate.ts` backfills `[]`. Absent is exact rather than a guess — those
   * saves could not be sanctioned, because nothing was assessing them.
   */
  debtSanctions?: DebtSanction[];
  /**
   * National-team football, played entirely inside the offseason on a two-year
   * cycle (odd seasons qualify, even seasons play the tournament). Starts empty
   * on a new save and fills from the first offseason onward; see
   * src/core/international.
   */
  international: InternationalState;
  /**
   * God Mode sandbox toggle for this save. When true, guardrail-free editing
   * is unlocked (see src/core/godMode.ts) and potential is shown un-fogged
   * everywhere. Purely a save-scoped switch; migrated to false for old saves.
   */
  godMode: boolean;
  /**
   * How hard this save is (see the DIFFICULTIES block in constants.ts).
   * Chosen on the New League screen and fixed for the save's lifetime — every
   * lever it drives is user-club-only, so the world economy is identical on all
   * four levels. Migrated to "normal" for old saves, which is exactly the
   * shipped tuning, so no dynasty in progress changes behaviour.
   */
  difficulty: Difficulty;
  /**
   * Monotonic pid allocator: the next pid a generated player will take.
   *
   * **Must never go backwards.** This used to be derived as
   * `max(players.pid) + 1` at each use, which is only safe while players are
   * never removed — and they are: retirement deletes them (simOffseason step 3)
   * and so does the free-agent cull. If the highest-pid player is removed, a
   * derived allocator hands his pid to a brand-new player, who then silently
   * inherits his transfer history, news events and cup box-score lines (pids
   * are the only link). Storing the cursor makes reuse impossible.
   *
   * Backfilled for old saves as `max(pid) + 1` (see migrate.ts), which is
   * exactly what the derived version would have returned, so no save changes
   * behavior on upgrade.
   */
  nextPid: number;
  /**
   * The user's managerial career: board confidence at the current club, the
   * clubs managed so far, and any job offers on the table.
   *
   * `meta.userTid` remains the single source of truth for *which* club the user
   * owns — this is the career around it, and the reason that field can now
   * change mid-save. Backfilled for old saves at full confidence with one open
   * stint, so upgrading can't get anyone sacked for seasons the board never saw.
   */
  manager: ManagerState;
  /**
   * The user's *international* career, run alongside the club one: which
   * country they manage (if any), how the federation rates them, and which
   * other countries have come calling.
   *
   * A sibling of `manager` rather than a field on it, because the two jobs are
   * held at the same time and judged by different people on different things.
   * Unlike the club career, having no job here is an ordinary permanent state —
   * `nation` null is what every save was before this existed, and is what an
   * old save is backfilled to.
   */
  nationalManager: NationalManagerState;
  /**
   * Seasons the AI managed the user's club, because they jumped forward past
   * them (see core/autopilot.ts). Oldest first, normally empty.
   *
   * Stored rather than derived because nothing else in the save records it: a
   * jumped season looks like any other season afterwards, and "I didn't pick
   * that squad" is the one piece of context the club's own history can't
   * reconstruct. Migrated to `[]`, which is what every dynasty played by hand
   * means anyway.
   */
  aiManagedSeasons: number[];
  /**
   * Whether Continental Cup places are re-earned each season on a rolling
   * country coefficient (see cup/coefficients.ts), or stay fixed at whatever
   * allocation the world was built with.
   *
   * Chosen on the New League screen and fixed for the save's lifetime, like
   * `difficulty`, because it changes how qualification is read: a player who
   * turned it off should never see a shaded row move for a reason the game no
   * longer models. Off, every one of the coefficient's consumers falls back to
   * `Competition.continentalSlots` / the shipped strength-class allocation —
   * which is exactly what the game did before coefficients existed.
   *
   * Migrated to `true` for old saves, which is the behaviour they already had,
   * so no dynasty in progress changes.
   */
  rollingCoefficients: boolean;

  /**
   * How this save develops its players — see `ProgressionModel`.
   *
   * Unlike `difficulty` and `rollingCoefficients` beside it, this one is **safe
   * to change mid-save**, and God Mode offers exactly that. It is read at one
   * point (the offseason's progression pass, plus the generation paths that
   * forecast a potential off the same model) and it scales rng draws without
   * changing their count, so flipping it advances the shared stream identically
   * and merely changes how careers move from the next offseason on. Nothing
   * persisted derives from it, so there is no stale state to unwind either way.
   *
   * Migrated to `"random"` for old saves, which is the only model that has ever
   * existed, so no dynasty in progress changes.
   */
  progressionModel: ProgressionModel;

  /**
   * The weights this save scores its end-of-season awards with, as edited in
   * God Mode. Absent means the shipped formula, which is every save until
   * someone edits it, so there is nothing to migrate. Read through
   * `resolveAwardFormula`, never directly: that merges it over the shipped
   * weights field by field, so a formula stored before a new weight existed
   * still reads a sensible value for it.
   *
   * Read at one point (offseason step 3, both award passes) and never
   * retroactively: seasons already played keep the winners they had. It does
   * reach beyond the trophy cabinet, because a Team of the Season place helps
   * put a player on the protected-star list, so a different XI changes who AI
   * clubs will sell and every season after moves with it. Stays in force if
   * God Mode is switched back off, like a ratings lock.
   */
  awardFormula?: AwardFormula;

  /**
   * How each club continental competition is played, when God Mode has changed
   * it (see core/cup/cupShape.ts): the opening stage, league-phase length,
   * bracket size, playoff round and legs. A missing competition plays the
   * shipped format. Read only at the offseason draw, and the cup records the
   * shape it was drawn with, so a change takes effect next season and never
   * reshapes a competition in progress. Optional with no migration: no save
   * written before this had a custom format.
   */
  continentalFormats?: ContinentalFormats;

  /**
   * League settings God Mode has changed for next season: the whole
   * competitions table as it will read once applied (see core/worldEdit.ts).
   * Applied and cleared by the offseason right after promotion and relegation,
   * so the season just played is settled under its own rules. Same ids,
   * countries, tiers and club counts as `competitions`; only settings differ.
   * Optional with no migration: absent means nothing is queued.
   */
  pendingCompetitions?: Competition[];

  /**
   * Competitions God Mode has removed from the world (see
   * core/worldRestructure.ts). Kept so a past season's compId still resolves on
   * the history pages; never simulated. Their ids are never reused. Optional,
   * no migration: absent means none.
   */
  retiredCompetitions?: Competition[];

  /**
   * Clubs that folded when God Mode shrank or removed their division, with the
   * name and colours they had, so history can still say who they were. Optional,
   * no migration: absent means none.
   */
  defunctTeams?: DefunctTeam[];

  /**
   * How many nations the World Cup takes: 16, 24, 32 or 48, or "auto" to size
   * it off how many nations the world can field (resolveWorldCupSize).
   *
   * Safe to change mid-save, and the National Teams → Qualifying page offers
   * exactly that, because it is read at ONE point — the draw of a new
   * qualifying campaign, which records the size it was drawn at. A campaign
   * already under way, and the World Cup it feeds, keep the size they started
   * with; the change arrives with the next cycle. It feeds no club result, no
   * rating and no money.
   *
   * Optional, and absent means INTL_FIELD_SIZE (32) rather than the "auto" a new
   * save starts on. That is deliberate: Auto on a save generated before the
   * world reached 626 clubs (44 eligible nations) would resolve to 24, quietly
   * shrinking a World Cup the player never asked to change. So no migration,
   * and an existing save plays exactly the World Cup it always has.
   */
  worldCupSize?: WorldCupSize;
}

export function createLeagueState(
  /**
   * The club the user manages, or `SPECTATOR_TID` for a save nobody manages.
   *
   * A spectator tid needs no special handling in here: it matches no club, so
   * the identity/formation passes skip it exactly as they already skip an
   * unmatched tid, the fog-of-war stamp is guarded on finding a team, and
   * `emptyManagerState` opens no stint. See `core/spectator.ts`.
   */
  userTid: number,
  rng: () => number,
  seed = 0,
  difficulty: Difficulty = DEFAULT_DIFFICULTY,
  competitions: Competition[] = worldCompetitions(),
  rollingCoefficients = true,
  /**
   * The national team the user takes charge of, or null for club football only.
   * Takes no rng draw and touches nothing in generation — the world is built
   * first and the appointment is simply recorded against it, so two saves that
   * differ only in this are the same world.
   */
  userNation: string | null = null,
  /**
   * How careers develop (see `LeagueStore.progressionModel`). Passed into
   * generation as well as stored, so the world's opening potentials are a
   * forecast of the model the save will actually run — a steady save whose
   * first squad was scouted on the random model would over-rate every prospect
   * in it until his first offseason re-estimate.
   */
  progressionModel: ProgressionModel = "random",
  /** See `LeagueStore.worldCupSize`. Takes no rng draw and touches no generation. */
  worldCupSize: WorldCupSize = DEFAULT_WORLD_CUP_SIZE,
): LeagueStore {
  const league = generateWorld(rng, seed, competitions, progressionModel);
  // Each AI club lines up in the formation that fields its strongest XI; the
  // user's club keeps the neutral 4-3-3 default and picks its own on the Roster page.
  // Each club in a split top flight is given its conference here, so it keeps
  // it from season to season (see core/conferences.ts).
  // Every club starts with a reputation seeded off where its squad ranks in its
  // division (core/teams/reputationSeed.ts). Rng-free.
  // Club size follows from those reputations (core/teams/clubSize.ts). Rng-free.
  //
  // A new world's giants and big clubs are generated stronger, so their opening
  // wage bill is bigger, while their size income only arrives at the season's
  // settlement. They are handed one season's size income up front so the
  // opening charge can't put them in deficit (measured without it: 15 of 882
  // clubs in deficit in season 1). Rng-free.
  const teams = seedClubSizes(seedReputations(assignConferences(assignAIFormations(
    assignIdentities(league, competitions, userTid, difficulty), league.players, userTid,
  ), competitions), competitions, league.players), competitions).map((t) => {
    const grant = sizeIncome(sizeOf(t)) * financeScale(competitions, t.compId);
    return grant > 0 ? { ...t, budget: t.budget + grant } : t;
  });
  const schedule = buildCompetitionSchedule(teams, competitions);

  // Fog-of-war: stamp the user's initial senior roster as first-observed in
  // season 1 so their potential estimates clear over the first few seasons,
  // same as any later signing (see src/core/scouting/potentialFog.ts).
  const userTeam = teams.find((t) => t.tid === userTid);
  if (userTeam) {
    userTeam.scoutingObserved = reconcileScoutingObserved({}, userTeam.roster, 1);
  }

  return {
    lid: 0,
    meta: {
      name: "My League",
      created: Date.now(),
      userTid,
      // Stamped at creation so this save is never mistaken for a pre-shift one
      // and lifted a second time. See meta.ovrScale.
      ovrScale: OVR_SCALE_SHIFT,
    },
    competitions,
    teams,
    players: league.players,
    season: 1,
    phase: "regular",
    schedule,
    played: [],
    negotiations: [],
    inboundOffers: [],
    transfers: [],
    transferClauses: [],
    winterMarketRunSeason: null,
    seasonHistory: [],
    newsEvents: [],
    retiredPlayers: [],
    playerNames: [],
    powerRankingHistory: [],
    activeLoans: [],
    loanListings: [],
    loanRejections: [],
    watchlist: [],
    // No cup in season 1: it's seeded from the previous season's final tables,
    // and there is none yet. The first Continental Cup runs in season 2.
    cup: null,
    cupHistory: [],
    // Same for the Shield — both are seeded together at the first offseason.
    shield: null,
    shieldHistory: [],
    // And the Americas Cup, seeded the same way from the same tables.
    americasCup: null,
    americasCupHistory: [],
    clubWorldCup: null,
    clubWorldCupHistory: [],
    // Domestic cups need no qualification, so unlike the Continental Cup they
    // run from season 1. Drawn with no tables to rank on, which the field
    // builder handles by falling back to tid order.
    domesticCups: buildDomesticCups(competitions, teams, new Map(), 1),
    domesticCupHistory: [],
    promotionPlayoffs: [],
    titlePlayoffs: [],
    // Season 1 has no super cups: nothing has been won yet to contest one.
    superCups: [],
    debtSanctions: [],
    international: emptyInternationalState(),
    godMode: false,
    manager: emptyManagerState(userTid, 1),
    // Chosen on the New League screen, and legitimately null: managing a country
    // is opt-in, and declining is not a lesser save. Forced null when nobody
    // manages a club, so the invariant "a spectator manages nothing" holds
    // against every caller rather than only against the one screen that offers
    // the choice.
    nationalManager: emptyNationalManagerState(
      isSpectatorTid(userTid) ? null : userNation, 1,
    ),
    difficulty,
    // Same value the old derived `max(pid) + 1` produced at first use, so a
    // fresh world generates identically to before.
    nextPid: Math.max(0, ...league.players.map((p) => p.pid)) + 1,
    aiManagedSeasons: [],
    rollingCoefficients,
    progressionModel,
    worldCupSize,
  };
}
