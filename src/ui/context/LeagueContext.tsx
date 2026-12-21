import { createContext, useContext, useEffect, useState, useCallback, useMemo, useRef, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import type { LeagueStore } from "../../core/leagueState.js";
import type { ProgressionModel, WorldCupSize } from "../../core/constants.js";
import { isCustomAwardFormula, resolveAwardFormula, type AwardFormula } from "../../core/awardFormula.js";
import { isDefaultContinentalFormat, sanitizeContinentalFormat, type ContinentalFormatSettings } from "../../core/cup/cupShape.js";
import {
  queueCountryEdit, discardCountryEdit, queueAddCountry, queueRemoveCountry, userCountryOf, withQueue,
} from "../../core/worldEdit.js";
import type { LeagueSpec } from "../../core/competitions.js";
import type { ForeignRule } from "../../core/foreignRules.js";
import type { CupCompetitionId } from "../../core/constants.js";
import type { SimThrough, IntlMode, PlayoffMode } from "../../worker/protocol.js";
import { useSimWorker, type SimProgress, type JumpProgressUpdate } from "../useSimWorker.js";
import {
  saveLeague, loadLeague, elideWrittenDetail, savePackedRetireeCareers, loadRetireeCareer,
} from "../../db/leagueDb.js";
import { loadCrests, saveCrests } from "../../db/crestDb.js";
import { getActiveLid, setActiveLid, clearActiveLid } from "../../db/activeLeague.js";
import { setSeasonStartYear } from "../format.js";
import { exportLeagueJSON, importLeagueJSON } from "../../db/exportImport.js";
import {
  signFreeAgent, releasePlayer, signToAcademy, promoteFromAcademy, releaseAcademyPlayer,
} from "../../core/freeAgency.js";
import { setAcademyDecision, type AcademyChoice } from "../../core/academyPipeline.js";
import { scoutDirectionsOf, type ScoutDirections } from "../../core/scouting/scoutDirections.js";
import { clampScoutingSpend } from "../../core/finance/scouting.js";
import type { ProposedClause } from "../../core/transfers/clauses.js";
import {
  makeTransferOffer, acceptCounterOffer, offerPersonalTerms, acceptPlayerTerms, withdrawFromTerms,
  FREE_AGENT_TID,
} from "../../core/transfers/negotiation.js";
import { freeAgentSigningWindow } from "../../core/transfers/window.js";
import {
  acceptInboundOffer, rejectInboundOffer, counterInboundOffer, setTransferListed,
} from "../../core/transfers/inboundOffers.js";
import { setMoreMinutes } from "../../core/lineup/moreMinutes.js";
import { setSetPieceTaker, type TakerRole } from "../../core/lineup/setPieceTakers.js";
import { toggleWatched } from "../../core/watchlist.js";
import { extendContract, extendAcademyContract } from "../../core/contracts.js";
import type { RenewalGroup } from "../../core/contractRenewal.js";
import { renewalsDue, extendAllContracts } from "../../core/contractRenewal.js";
import {
  listPlayerForLoan, unlistPlayerForLoan, acceptLoanOffer, rejectLoanOffer,
} from "../../core/loans.js";
import { requestLoan } from "../../core/loanSearch.js";
import { wouldRefuseExtension } from "../../core/ai/breakoutRefusal.js";
import { applyTeamIdentities, type TeamIdentityEdit } from "../../core/teams/customize.js";
import {
  movePlayerToClub, detachPlayer, applyPlayerEdit, createCustomPlayer, setClubFinances,
  unretirePlayer, type PlayerEdit, type NewPlayerSpec,
} from "../../core/godMode.js";
import { switchClub } from "../../core/manager/switchClub.js";
import { takeNationalJob, leaveNationalJob, setNationInterest } from "../../core/nationalManager/index.js";
import { setClubInterest } from "../../core/manager/interests.js";
import {
  editableSquad, writeSquad, isValidNationSquad, squadRating, confederationOf,
} from "../../core/international/index.js";
import { isSpectator } from "../../core/spectator.js";
import { isManagerDecisionPending } from "../../core/manager/index.js";
import { isValidStarters } from "../../core/lineup/resolveXI.js";
import { teamSlots, chooseBestFormation, FORMATIONS, FORMATION_IDS, type FormationId } from "../../core/lineup/formations.js";
import { SimOverlay } from "../components/SimOverlay.js";
import { JumpOverlay, type JumpResult } from "../components/JumpOverlay.js";
import { LiveMatchRedirect, WATCH_PATH } from "../pages/WatchMatch.js";
import { liveCandidates, type LiveCandidate } from "../live/liveCandidates.js";
import { inNextStage, intlLiveView, type IntlWatchTarget } from "../live/intlLive.js";
import { isIntlStagePending, stripQualifyingDetail } from "../../core/international/index.js";
import { playSuperCups, superCupsPending } from "../../core/superCup/superCup.js";
import {
  ensureClubWorldCupDrawn, clubWorldCupPending, playClubWorldCupStage, playClubWorldCupThrough,
} from "../../core/clubWorldCup/clubWorldCup.js";
import { superCupChampion } from "../../core/superCup/types.js";
import type { PlayedMatch } from "../../core/standings.js";
import { trackEvent, trackEventNow } from "../analytics.js";
import { simChunkTargets, simMatchdayCount } from "../../core/simChunks.js";
import { isLowMemoryDevice } from "../lowMemoryDevice.js";
import { userSpendPolicy } from "../userDebt.js";

/** Whose match the live viewer follows, and which one when they play twice. */
export interface LiveFocus {
  tid: number;
  key?: LiveCandidate["key"];
  /** Where closing the viewer goes. The Dashboard when absent. */
  returnTo?: string;
}

interface LeagueContextValue {
  league: LeagueStore | null;
  loadingActiveLeague: boolean;
  /**
   * Custom club badges for the active save, as tid -> data URL.
   *
   * Not part of `league`, and that is deliberate rather than incidental: crest
   * art is megabytes and the league record is rewritten in full on every
   * mutation and cloned to the worker on every sim (see src/db/database.ts).
   * It lives in its own store and is loaded alongside the league instead.
   */
  crests: ReadonlyMap<number, string>;
  setLeague: (l: LeagueStore, crests?: ReadonlyMap<number, string>) => void;
  loadLeagueAction: (lid: number) => Promise<void>;
  switchLeagueAction: () => void;
  customizeTeamsAction: (lid: number, edits: TeamIdentityEdit[]) => Promise<void>;
  /** Overlay a parsed roster file onto a save (identities + optional real squads). Returns a summary of what changed. */
  simAction: (through: SimThrough) => Promise<void>;
  /**
   * Play the next matchday and watch your club's match minute by minute.
   * Same sim as simAction("game") — the result is already decided before the
   * first whistle; the viewer replays its recorded event stream. The matchday
   * is not committed until the viewer is closed.
   *
   * `focus` watches some other club's match instead (the Schedule page's
   * Watch button), and `focus.key` picks which of its matches when it plays
   * twice that day, so the picker is skipped.
   */
  simLiveAction: (focus?: LiveFocus) => Promise<void>;
  /**
   * The uncommitted matchday waiting to be watched, and which of its matches
   * the user picked. Null whenever nothing is pending.
   *
   * Held here rather than on the watch page because it outlives that page's
   * mount: the result is produced by simLiveAction, which the user can fire
   * from the top bar of any screen, and it has to survive the navigation to
   * /watch that follows.
   */
  liveMatch: { candidates: LiveCandidate[]; chosen: string | null } | null;
  /** Watch this one of the matchday's candidates. */
  chooseLiveMatch: (key: string) => void;
  /** Commit the watched matchday and leave the viewer. */
  finishLiveMatch: () => Promise<void>;
  /** Play `seasons` whole seasons with the AI managing the user's club (core/autopilot.ts). */
  jumpSeasonsAction: (seasons: number) => Promise<void>;
  offseasonAction: () => Promise<void>;
  /** Play the next staged international stage ("stage") or every remaining one ("through"). */
  intlStageAction: (mode: IntlMode) => Promise<void>;
  /**
   * Play the next international stage and watch one of its matches, the
   * international counterpart of simLiveAction. Committed when the viewer
   * closes, which then goes to `returnTo` (the National Teams Schedule).
   */
  intlLiveAction: (target: IntlWatchTarget, returnTo?: string) => Promise<void>;
  /** Play the next playoff block ("stage"), or blocks until one the user's club is in ("through"). */
  playoffStageAction: (mode: PlayoffMode) => Promise<void>;
  signFreeAgentAction: (pid: number) => Promise<void>;
  releasePlayerAction: (pid: number) => Promise<void>;
  signToAcademyAction: (pid: number) => Promise<void>;
  /**
   * Set what the youth scouts have been told — countries and positions — as a
   * partial, so a panel can change one without restating the other. See
   * ScoutDirections.
   */
  setScoutDirectionsAction: (next: Partial<ScoutDirections>) => Promise<void>;
  promoteFromAcademyAction: (pid: number) => Promise<void>;
  releaseAcademyPlayerAction: (pid: number) => Promise<void>;
  /**
   * Make (or, with `null`, withdraw) the user's call on an academy kid at the
   * next rollover. A call that doesn't fit is ignored; see setAcademyDecision.
   */
  setAcademyDecisionAction: (pid: number, choice: AcademyChoice | null) => Promise<void>;
  extendAcademyContractAction: (pid: number) => Promise<void>;
  setScoutingSpendAction: (spend: number) => Promise<void>;
  makeOfferAction: (pid: number, amount: number, clauses?: ProposedClause[]) => Promise<void>;
  acceptCounterAction: (pid: number, clauses?: ProposedClause[]) => Promise<void>;
  /** Personal terms after an agreed fee: offer a per-season salary and length. */
  offerTermsAction: (pid: number, salary: number, lengthSeasons: number) => Promise<void>;
  /** Sign him on his own current terms (his counter, else his ask). */
  acceptTermsAction: (pid: number) => Promise<void>;
  /** Walk away from personal terms; the deal is dead for the window. */
  withdrawTermsAction: (pid: number) => Promise<void>;
  acceptInboundOfferAction: (pid: number, clauses?: ProposedClause[]) => Promise<void>;
  rejectInboundOfferAction: (pid: number) => Promise<void>;
  counterInboundOfferAction: (pid: number, amount: number, clauses?: ProposedClause[]) => Promise<void>;
  extendContractAction: (pid: number, lengthSeasons?: number) => Promise<void>;
  extendAllContractsAction: (group: RenewalGroup) => Promise<void>;
  listPlayerForLoanAction: (pid: number, seasons: 1 | 2 | 3) => Promise<void>;
  unlistPlayerForLoanAction: (pid: number) => Promise<void>;
  acceptLoanOfferAction: (pid: number) => Promise<void>;
  rejectLoanOfferAction: (pid: number) => Promise<void>;
  /** Take another club's player on loan for 1-3 seasons (see core/loanSearch.ts). */
  requestLoanAction: (pid: number, seasons: 1 | 2 | 3) => Promise<void>;
  setTransferListedAction: (pid: number, listed: boolean) => Promise<void>;
  setMoreMinutesAction: (pid: number, enabled: boolean) => Promise<void>;
  setSetPieceTakerAction: (role: TakerRole, pid: number | null) => Promise<void>;
  /** Star or unstar any player in the world — the /watchlist shortlist. */
  toggleWatchedAction: (pid: number) => Promise<void>;
  setLineupAction: (starters: number[]) => Promise<void>;
  setFormationAction: (formation: FormationId) => Promise<void>;
  autoPickBestXIAction: () => Promise<void>;
  playSuperCupsAction: () => Promise<void>;
  /** Play the Club World Cup's next stage, or every stage left. */
  playClubWorldCupAction: (mode: "stage" | "through") => Promise<void>;
  /** God Mode: hold future Club World Cups or not. */
  godModeSetClubWorldCupEnabledAction: (on: boolean) => Promise<void>;
  // God Mode sandbox actions (no-ops in the UI unless league.godMode is true).
  setGodModeAction: (on: boolean) => Promise<void>;
  /** Take one of the jobs on the table, handing the current club to the AI. */
  acceptJobOfferAction: (tid: number) => Promise<void>;
  /** Turn down every offer and stay put. Only available while you still have a job. */
  declineJobOffersAction: () => Promise<void>;
  /** Save-level switch for whether the board can sack you at all. */
  setSackingEnabledAction: (on: boolean) => Promise<void>;
  /** Add or remove a club from the jobs you'd like. */
  setClubInterestAction: (tid: number, on: boolean) => Promise<void>;
  /** Add or remove a country from the national jobs you'd like. */
  setNationInterestAction: (nation: string, on: boolean) => Promise<void>;
  /** Take charge of a national team, leaving whichever one you had. */
  takeNationalJobAction: (nation: string) => Promise<void>;
  /** Step down from the national job, going back to club football only. */
  leaveNationalJobAction: () => Promise<void>;
  /** Turn down every national approach on the table. */
  declineNationalOffersAction: () => Promise<void>;
  /** Save-level switch for whether a federation can dismiss you. */
  setNationalSackingEnabledAction: (on: boolean) => Promise<void>;
  /** Name the 23 for your nation's current campaign. */
  setNationalSquadAction: (pids: number[]) => Promise<void>;
  /** Pick your nation's starting eleven. */
  setNationalLineupAction: (starters: number[]) => Promise<void>;
  /** Change your nation's shape, clearing the manual eleven so it re-picks. */
  setNationalFormationAction: (formation: FormationId) => Promise<void>;
  /** Let the game pick your nation's best shape and eleven. */
  autoPickNationalXIAction: () => Promise<void>;
  /**
   * God Mode: take charge of any club in the world, right now, with no offer
   * and no offseason. Same handover as accepting a job offer.
   */
  godModeSwitchClubAction: (tid: number) => Promise<void>;
  /** God Mode: take charge of any country, offer or not. */
  godModeTakeNationalJobAction: (nation: string) => Promise<void>;
  godModeSetProgressionModelAction: (model: ProgressionModel) => Promise<void>;
  /** God Mode: set this save's award weights, or pass null to go back to the shipped ones. */
  godModeSetAwardFormulaAction: (formula: AwardFormula | null) => Promise<void>;
  godModeSetContinentalFormatAction: (competition: CupCompetitionId, settings: ContinentalFormatSettings | null) => Promise<void>;
  /** Queue one country's league settings for next season (see core/worldEdit.ts). `foreignRules` null keeps each division's own. */
  godModeQueueLeagueEditAction: (country: string, spec: LeagueSpec, foreignRules: ForeignRule[] | null) => Promise<void>;
  /** Drop one country's queued league settings. */
  godModeDiscardLeagueEditAction: (country: string) => Promise<void>;
  /** Queue a new country's league for next season (clubs are generated at the rollover). */
  godModeAddLeagueAction: (spec: LeagueSpec, replacing?: string | null) => Promise<void>;
  /** Queue a country's league for removal at the rollover (its clubs fold). */
  godModeRemoveLeagueAction: (country: string) => Promise<void>;
  /** Set how many nations the World Cup takes, from the next qualifying draw on. */
  setWorldCupSizeAction: (size: WorldCupSize) => Promise<void>;
  movePlayerToClubAction: (pid: number, tid: number) => Promise<void>;
  releasePlayerGodModeAction: (pid: number) => Promise<void>;
  editPlayerAction: (pid: number, edit: PlayerEdit) => Promise<void>;
  createPlayerAction: (spec: NewPlayerSpec) => Promise<void>;
  /** God Mode: bring an archived retiree back as a free agent. */
  unretirePlayerAction: (pid: number) => Promise<void>;
  setClubFinancesAction: (tid: number, budget: number, hype: number) => Promise<void>;
  simming: boolean;
  saveToDb: () => Promise<void>;
  exportJSON: () => void;
  importJSON: (file: File) => Promise<void>;
}

/**
 * The empty badge set, as one shared object.
 *
 * A fresh `new Map()` per commit would be a new context value on every
 * mutation, which would re-render every `ClubCrest` on the page — on the news
 * feed that is thousands of them — for a save that has no custom badges at all,
 * which is nearly every save.
 */
const NO_CRESTS: ReadonlyMap<number, string> = new Map();

const Ctx = createContext<LeagueContextValue | null>(null);

export function useLeague(): LeagueContextValue {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useLeague must be inside LeagueProvider");
  return ctx;
}

export function LeagueProvider({ children }: { children: ReactNode }) {
  const [league, setLeagueState] = useState<LeagueStore | null>(null);
  const [crests, setCrests] = useState<ReadonlyMap<number, string>>(NO_CRESTS);
  const [loadingActiveLeague, setLoadingActiveLeague] = useState(
    () => getActiveLid() !== null,
  );
  const { sim, simChunk, runOffseason, runIntlStage, runPlayoffStage, runJump, simming } = useSimWorker();
  // Declared here rather than beside its first user because two of them —
  // finishing a jump and opening the live match viewer — sit either side of the
  // file, and a hook cannot be called twice conditionally.
  const navigate = useNavigate();

  // A multi-season jump owns the screen the same way the sim overlay does, and
  // for the same reason: the league it returns replaces several seasons of
  // state, so nothing else may act on the league meanwhile. Its progress is
  // held here rather than in the context value so a per-season tick doesn't
  // re-render every consumer (see the memo comment further down).
  const [jumpOpen, setJumpOpen] = useState(false);
  const [jumpProgress, setJumpProgress] = useState<JumpProgressUpdate | null>(null);
  const [jumpResult, setJumpResult] = useState<JumpResult | null>(null);
  const jumpOpenRef = useRef(false);

  const [simOverlayOpen, setSimOverlayOpen] = useState(false);
  const [animQueue, setAnimQueue] = useState<SimProgress[]>([]);
  const [animDone, setAnimDone] = useState(false);
  const pendingResultRef = useRef<LeagueStore | null>(null);
  const overlayOpenRef = useRef(false);

  // Everything the live match viewer needs, captured from the pre-sim league
  // plus the simmed matchday. Null whenever no match is being watched.
  const [watchable, setLiveCandidates] = useState<LiveCandidate[] | null>(null);
  // Which candidate is being watched. Null while the picker is up, which only
  // happens when the matchday offered more than one.
  const [liveChoice, setLiveChoice] = useState<string | null>(null);
  const liveOpenRef = useRef(false);
  // Where closing the live viewer returns to (see LiveFocus.returnTo).
  const liveReturnRef = useRef("/dashboard");
  // What /watch reads. Bundled into one object so a consumer that doesn't care
  // about the live viewer isn't re-rendered by the choice changing, and so the
  // "is anything pending" test is a single null check everywhere.
  const liveMatch = useMemo(
    () => (watchable === null ? null : { candidates: watchable, chosen: liveChoice }),
    [watchable, liveChoice],
  );
  const chooseLiveMatch = useCallback((key: string) => setLiveChoice(key), []);

  // Every league mutation runs through runExclusive and reads the league from
  // leagueRef at execution time. React state alone isn't enough: a callback
  // captures the league from the render it was created in, so two actions
  // fired inside one save's IndexedDB round-trip would both compute from the
  // same stale snapshot and the second save would silently revert the first
  // (lost update). The ref gives queued actions the freshest committed value;
  // the promise chain guarantees only one read-modify-save runs at a time.
  const leagueRef = useRef<LeagueStore | null>(null);
  const chainRef = useRef<Promise<unknown>>(Promise.resolve());
  const pendingOpsRef = useRef(0);
  const [busy, setBusy] = useState(false);

  /**
   * Which save's badges `crests` currently holds, so a commit that isn't a
   * change of save doesn't re-read them. `commitLeague` runs on every mutation
   * — a lineup drag, a signing, every matchday — and the badges only ever
   * change when a pack is imported, so keying the load on the lid is the
   * difference between one read per save and one per action.
   *
   * Doubles as the guard against a slow read landing after the user has moved
   * on: the resolved map is only adopted while the lid it was read for is still
   * the one on screen.
   */
  const crestLidRef = useRef<number | null>(null);

  const adoptCrests = useCallback(
    (lid: number | null, known?: ReadonlyMap<number, string>) => {
      if (lid === null || !lid) {
        crestLidRef.current = null;
        setCrests(NO_CRESTS);
        return;
      }
      // The caller already has them — a pack just imported, or a save just
      // brought in from a file — so there is nothing to read back.
      if (known) {
        crestLidRef.current = lid;
        setCrests(known);
        return;
      }
      if (crestLidRef.current === lid) return;
      crestLidRef.current = lid;
      setCrests(NO_CRESTS);
      loadCrests(lid).then((m) => {
        if (crestLidRef.current === lid) setCrests(m);
      });
    },
    [],
  );

  const commitLeague = useCallback((given: LeagueStore | null, knownCrests?: ReadonlyMap<number, string>) => {
    // Drop the event timelines of matches this save just wrote to disk, so a
    // season simmed in one sitting does not climb back to holding every one of
    // them. Here because every committed league passes through here; it is a
    // no-op for anything that was not the league just saved, so it cannot drop
    // a timeline that is only in memory (see elideWrittenDetail).
    // A save that was already in a Club World Cup summer when it was written
    // (an older build, or the God Mode switch turned on after the season
    // ended) has no edition drawn yet. Draw it here, on the full league, so
    // the offseason card offers it rather than the advance playing it
    // silently. A no-op for every other league; the next save persists it.
    const l = given && elideWrittenDetail(ensureClubWorldCupDrawn(given));
    leagueRef.current = l;
    // Every league — loaded, created, imported, or switched away from — passes
    // through here, which is why the season→year display offset is set here
    // rather than at the ~90 places that format a season (see format.ts). The
    // badges follow for the same reason: one funnel, so no action can forget.
    setSeasonStartYear(l?.meta.startYear);
    adoptCrests(l?.lid ?? null, knownCrests);
    setLeagueState(l);
  }, [adoptCrests]);

  const runExclusive = useCallback(<T,>(fn: () => Promise<T>): Promise<T> => {
    pendingOpsRef.current++;
    setBusy(true);
    const run = chainRef.current.then(fn).finally(() => {
      pendingOpsRef.current--;
      if (pendingOpsRef.current === 0) setBusy(false);
    });
    chainRef.current = run.catch(() => {});
    return run;
  }, []);

  /** Serialized read-modify-save; `fn` returning null (or the input) is a no-op. */
  const mutate = useCallback(
    (fn: (league: LeagueStore) => LeagueStore | null) =>
      runExclusive(async () => {
        const current = leagueRef.current;
        if (!current) return;
        const updated = fn(current);
        if (!updated || updated === current) return;
        const lid = await saveLeague(updated);
        commitLeague({ ...updated, lid });
      }),
    [runExclusive, commitLeague],
  );

  useEffect(() => {
    const activeLid = getActiveLid();
    if (activeLid === null) return;
    loadLeague(activeLid).then((l) => {
      if (l) commitLeague(l);
      else clearActiveLid();
      setLoadingActiveLeague(false);
    });
  }, [commitLeague]);

  /**
   * Persist a league and make it the active one, optionally with the custom
   * badges it was created with.
   *
   * The badges are a second argument rather than a separate action because they
   * cannot be written before the league is: a fresh save has no lid until
   * IndexedDB assigns one, and the crest rows are keyed by it. Passing them here
   * means the only caller that has any (the new-league screen) hands them over
   * once and never has to think about the ordering.
   */
  const setLeague = useCallback(async (l: LeagueStore, crests?: ReadonlyMap<number, string>) => {
    const lid = await saveLeague(l);
    const saved = { ...l, lid };
    if (crests && crests.size > 0) await saveCrests(lid, crests);
    setActiveLid(lid);
    commitLeague(saved, crests);
  }, [commitLeague]);

  const loadLeagueAction = useCallback(async (lid: number) => {
    const l = await loadLeague(lid);
    if (l) {
      setActiveLid(lid);
      commitLeague(l);
    }
  }, [commitLeague]);

  const switchLeagueAction = useCallback(() => {
    clearActiveLid();
    commitLeague(null);
  }, [commitLeague]);

  // Unlike the mutate-based actions this can target any save, not just the
  // active one — but it still runs through the exclusive chain, and if the
  // edited save IS the active league the fresh copy is committed so the
  // in-memory state can't later overwrite the customization with stale data.
  const customizeTeamsAction = useCallback(
    (lid: number, edits: TeamIdentityEdit[]) =>
      runExclusive(async () => {
        const active = leagueRef.current;
        const target = active?.lid === lid ? active : await loadLeague(lid);
        if (!target) return;
        const updated = applyTeamIdentities(target, edits);
        await saveLeague(updated);
        if (active?.lid === lid) commitLeague(updated);
      }),
    [runExclusive, commitLeague],
  );

  const closeOverlay = useCallback(() => {
    overlayOpenRef.current = false;
    setSimOverlayOpen(false);
    setAnimQueue([]);
    setAnimDone(false);
  }, []);

  const finishSimAnimation = useCallback(() => runExclusive(async () => {
    const result = pendingResultRef.current;
    pendingResultRef.current = null;
    // Persist before dropping the overlay: the overlay is what blocks other
    // actions, so closing it first would open a window where a click reads
    // pre-sim state and gets clobbered by this save.
    if (result) {
      const lid = await saveLeague(result);
      commitLeague({ ...result, lid });
    }
    closeOverlay();
  }), [runExclusive, commitLeague, closeOverlay]);

  const simAction = useCallback((through: SimThrough) => runExclusive(async () => {
    const current = leagueRef.current;
    if (!current || overlayOpenRef.current) return;
    setAnimQueue([]);
    setAnimDone(false);
    overlayOpenRef.current = true;
    setSimOverlayOpen(true);
    try {
      // On a phone, a long sim goes to the worker a few matchdays at a time,
      // each chunk saved — and its box scores dropped from memory — before the
      // next one starts. One round trip for a whole season is what ran phone
      // tabs out of memory (see core/simChunks.ts). The chunks play exactly the
      // matches one call would, and the overlay sees one continuous run. Each
      // chunk costs a save, so a desktop, which never needed the split, keeps
      // the single round trip (see ui/lowMemoryDevice.ts).
      const targets = isLowMemoryDevice() ? simChunkTargets(current.schedule, through) : [through];
      const total = simMatchdayCount(current.schedule, through);
      const batchStartMatchday = targets.length > 1
        ? Math.min(...current.schedule.map((g) => g.matchday))
        : undefined;
      trackEventNow("sim_started", {
        kind: "sim",
        through: typeof through === "object" ? "matchday" : through,
        ...(targets.length > 1 ? { split: true } : {}),
      });
      let result = current;
      let rngState: number | undefined;
      let shown = 0;
      for (let i = 0; i < targets.length; i++) {
        const before = result;
        const chunk = await simChunk(
          targets[i], before, { rngState, batchStartMatchday },
          (progress) => {
            const md = { ...progress, matchdayIndex: shown++, totalMatchdays: Math.max(total, shown) };
            setAnimQueue((q) => [...q, md]);
          },
        );
        rngState = chunk.rngState;
        result = chunk.league;
        if (i === targets.length - 1) break;
        // Nothing played, or the batch stopped short of this chunk's target
        // (the user's final is next, or the season ended): the rest of the
        // plan no longer applies, and this result is the sim's result.
        const stop = targets[i] as { matchday: number };
        if (
          result.played.length === before.played.length ||
          result.phase !== "regular" ||
          result.schedule.some((g) => g.matchday <= stop.matchday)
        ) break;
        // Persist and commit, which is what lets elideWrittenDetail drop this
        // chunk's box scores before the next chunk adds its own.
        const lid = await saveLeague(result);
        commitLeague({ ...result, lid });
        result = leagueRef.current ?? result;
      }
      // Reference equality can't survive the worker's structured clone, so
      // detect a no-op sim by comparing played-game counts.
      if (result.played.length === current.played.length) {
        // Nothing was simmed (e.g. no schedule left) — skip the overlay.
        pendingResultRef.current = null;
        closeOverlay();
        return;
      }
      pendingResultRef.current = result;
      setAnimDone(true);
      // How far a "sim to matchday" run actually went — bucketed, since the
      // raw number would be a high-cardinality property.
      const matchdaysPlayed =
        new Set(current.schedule.map((g) => g.matchday)).size -
        new Set(result.schedule.map((g) => g.matchday)).size;
      trackEvent("season_simmed", {
        through: typeof through === "object" ? "matchday" : through,
        matchdays:
          matchdaysPlayed <= 1 ? "1"
          : matchdaysPlayed <= 5 ? "2-5"
          : matchdaysPlayed <= 15 ? "6-15"
          : "16+",
      });
    } catch (err) {
      pendingResultRef.current = null;
      closeOverlay();
      console.error("Simulation failed:", err);
    }
  }), [runExclusive, simChunk, commitLeague, closeOverlay]);

  /**
   * Commit the watched matchday and close the viewer.
   *
   * The result has been sitting in pendingResultRef since before kickoff — the
   * match was simulated up front and only *shown* over the following minutes —
   * so this is the same commit the normal sim does, just deferred. Deferring it
   * is what lets a later version re-run the matchday with a substitution the
   * user made while watching, rather than having to undo a committed one.
   */
  const finishLiveMatch = useCallback(() => runExclusive(async () => {
    const result = pendingResultRef.current;
    pendingResultRef.current = null;
    // Persist before clearing the viewer, for the same reason the sim overlay
    // does: the viewer is what blocks every other action.
    if (result) {
      const lid = await saveLeague(result);
      commitLeague({ ...result, lid });
    }
    liveOpenRef.current = false;
    setLiveCandidates(null);
    setLiveChoice(null);
    // Clearing the candidates lifts LiveMatchRedirect's hold, but the user is
    // still standing on /watch, which now has nothing to show. Send them
    // somewhere that reflects what they just watched: back where they started
    // it, when that was a Schedule row, else the Dashboard.
    navigate(liveReturnRef.current);
  }), [runExclusive, commitLeague, navigate]);

  const simLiveAction = useCallback((focus?: LiveFocus) => runExclusive(async () => {
    const current = leagueRef.current;
    if (!current || overlayOpenRef.current || liveOpenRef.current) return;
    try {
      // The progress callback hands over the matchday's results directly, which
      // saves picking them back out of the returned league by matchday number.
      let mdResults: PlayedMatch[] = [];
      trackEventNow("sim_started", { kind: "sim", through: "game" });
      const result = await sim("game", current, (progress) => {
        mdResults = progress.results;
      });
      // Reference equality can't survive the worker's structured clone, so
      // detect a no-op sim by comparing played-game counts.
      if (result.played.length === current.played.length) return;

      const clubName = (tid: number) =>
        current.teams.find((t) => t.tid === tid)?.name ?? `#${tid}`;
      // A cup matchday is an ordinary league matchday too, so this can hand
      // back two matches — the cup tie and the league fixture.
      const candidates = liveCandidates(
        current, result, mdResults, clubName, focus?.tid ?? current.meta.userTid,
      );
      if (candidates.length === 0) {
        // Nothing of the user's to watch — commit it like an ordinary sim
        // rather than opening an empty viewer.
        const lid = await saveLeague(result);
        commitLeague({ ...result, lid });
        return;
      }

      pendingResultRef.current = result;
      liveOpenRef.current = true;
      liveReturnRef.current = focus?.returnTo ?? "/dashboard";
      setLiveCandidates(candidates);
      // Only ask when there is genuinely a choice to make, and not when the
      // Schedule row that started this already said which match it meant.
      const named = focus?.key ? candidates.find((c) => c.key === focus.key) : undefined;
      setLiveChoice(named?.key ?? (candidates.length === 1 ? candidates[0].key : null));
      // The viewer is a route now, and this action fires from the top bar of
      // whatever page you happen to be on, so opening it means going there.
      navigate(WATCH_PATH);
      trackEvent("season_simmed", { through: "game", live: true });
    } catch (err) {
      pendingResultRef.current = null;
      liveOpenRef.current = false;
      setLiveCandidates(null);
      setLiveChoice(null);
      console.error("Live simulation failed:", err);
    }
  }), [runExclusive, sim, commitLeague, navigate]);

  /**
   * Jump forward whole seasons with the AI running the club.
   *
   * Committed in one write at the end rather than season by season: the worker
   * holds the only copy while it runs, and a half-jumped save on disk would be
   * a save whose owner spent five seasons somewhere they never chose to be. If
   * it throws, the pre-jump league is simply still the committed one.
   */
  const jumpSeasonsAction = useCallback((seasons: number) => runExclusive(async () => {
    const current = leagueRef.current;
    if (!current || overlayOpenRef.current || liveOpenRef.current || jumpOpenRef.current) return;
    const from = current.season;
    jumpOpenRef.current = true;
    setJumpProgress(null);
    setJumpResult(null);
    setJumpOpen(true);
    try {
      trackEventNow("sim_started", { kind: "jump" });
      const result = await runJump(seasons, current, setJumpProgress);
      const lid = await saveLeague(result);
      const saved = { ...result, lid };
      commitLeague(saved);
      // Which seasons the AI actually picked the team for — the tail of the
      // save's own record, so the recap can't disagree with the history page.
      setJumpResult({
        league: saved,
        managedSeasons: saved.aiManagedSeasons.filter((s) => s >= from),
      });
      const jumped = saved.season - from;
      trackEvent("seasons_jumped", {
        seasons:
          jumped <= 1 ? "1"
          : jumped <= 5 ? "2-5"
          : jumped <= 10 ? "6-10"
          : "11+",
      });
    } catch (err) {
      jumpOpenRef.current = false;
      setJumpOpen(false);
      setJumpProgress(null);
      console.error("Season jump failed:", err);
    }
  }), [runExclusive, runJump, commitLeague]);

  /**
   * Dismissing the recap lands the user on Season History.
   *
   * A jump is the one action that plays years of the whole world without the
   * user seeing a screen of it, and the recap answers only half of that: it is
   * their club's seasons. Who won everything else is exactly what they are
   * about to go looking for, and clicking through twenty seasons of the Awards
   * and cup pages to find out is the complaint that page was built for.
   *
   * The navigation lives here rather than in `JumpOverlay` because this is the
   * only thing that closes it — the overlay renders its button solely in the
   * finished state, so there is no path that dismisses a running or failed jump
   * through here (a failure clears the overlay in `jumpSeasonsAction`'s catch).
   * It also keeps the overlay a presentational component its render test can
   * mount without a router.
   */
  const closeJump = useCallback(() => {
    jumpOpenRef.current = false;
    setJumpOpen(false);
    setJumpProgress(null);
    setJumpResult(null);
    navigate("/season-history");
  }, [navigate]);

  const offseasonAction = useCallback(() => runExclusive(async () => {
    const current = leagueRef.current;
    if (!current) return;
    // A sacked manager has to answer the offer list before the save moves on.
    // The Dashboard swaps its Advance button for that gate, but /set-scouting
    // renders on phase alone and its own button calls straight through here, so
    // a typed URL or a back-navigation would otherwise advance the season with
    // `sacked` still set and offers belonging to a season that has gone.
    if (isManagerDecisionPending(current.manager)) return;
    try {
      trackEventNow("sim_started", { kind: "offseason" });
      const result = await runOffseason(current);
      // Offers belong to the boundary that produced them. Left in place they
      // survive into the next season, where accepting one is neither the job
      // the user was offered nor a move `switchClub` is safe to make.
      const advanced = { ...result, manager: { ...result.manager, offers: [] } };
      const lid = await saveLeague(advanced);
      commitLeague({ ...advanced, lid });
      trackEvent("offseason_advanced");
    } catch (err) {
      console.error("Offseason failed:", err);
    }
  }), [runExclusive, runOffseason, commitLeague]);

  const intlStageAction = useCallback((mode: IntlMode) => runExclusive(async () => {
    const current = leagueRef.current;
    if (!current) return;
    try {
      const result = await runIntlStage(mode, current);
      const lid = await saveLeague(result);
      commitLeague({ ...result, lid });
      trackEvent("intl_stage_played", { mode });
    } catch (err) {
      console.error("International stage failed:", err);
    }
  }), [runExclusive, runIntlStage, commitLeague]);

  const intlLiveAction = useCallback((target: IntlWatchTarget, returnTo?: string) => runExclusive(async () => {
    const current = leagueRef.current;
    if (!current || overlayOpenRef.current || liveOpenRef.current) return;
    // A Watch button rendered before the stage was played some other way must
    // not quietly play whatever stage comes next instead.
    if (
      current.phase !== "offseason" || !isIntlStagePending(current.international)
      || !inNextStage(current.international, target.comp, target.home, target.away)
    ) return;
    try {
      // Qualifying keeps its box scores for this one stage so there is a match
      // to replay, and they are dropped again before anything is saved: the
      // save ends up exactly as an unwatched stage leaves it.
      const result = await runIntlStage("stage", current, true);
      const committed = { ...result, international: stripQualifyingDetail(result.international) };
      const live = intlLiveView(current.international, result.international, target);
      if (!live) {
        // The match wasn't in this stage after all. Still a played stage.
        const lid = await saveLeague(committed);
        commitLeague({ ...committed, lid });
        return;
      }
      pendingResultRef.current = committed;
      liveOpenRef.current = true;
      liveReturnRef.current = returnTo ?? "/national-teams/schedule";
      setLiveCandidates([{
        key: "intl",
        choice: { key: "intl", title: live.view.competitionName, detail: live.detail },
        view: live.view,
      }]);
      setLiveChoice("intl");
      navigate(WATCH_PATH);
      trackEvent("intl_stage_played", { mode: "stage" });
    } catch (err) {
      pendingResultRef.current = null;
      liveOpenRef.current = false;
      setLiveCandidates(null);
      setLiveChoice(null);
      console.error("Live international stage failed:", err);
    }
  }), [runExclusive, runIntlStage, commitLeague, navigate]);

  const playoffStageAction = useCallback((mode: PlayoffMode) => runExclusive(async () => {
    const current = leagueRef.current;
    if (!current) return;
    try {
      const result = await runPlayoffStage(mode, current);
      const lid = await saveLeague(result);
      commitLeague({ ...result, lid });
      trackEvent("playoff_stage_played", { mode });
    } catch (err) {
      console.error("Playoff stage failed:", err);
    }
  }), [runExclusive, runPlayoffStage, commitLeague]);

  const signFreeAgentAction = useCallback((pid: number) => mutate((l) => {
    const { teams, players } = signFreeAgent(
      l.teams,
      l.players,
      l.meta.userTid,
      pid,
      l.season,
      l.phase,
      l.activeLoans,
      userSpendPolicy(l),
      l.competitions,
      l.progressionModel,
    );
    if (teams === l.teams && players === l.players) return null;
    trackEvent("free_agent_signed");
    // Log the signing as a fee-0 transfer FROM the free-agent sentinel so the
    // player's club-by-season history (profile, OVR chart, champion credit)
    // and the News Feed register that he joined this club — an unrecorded
    // free-agent arrival used to be silently attributed to whatever club his
    // last paid move landed him at.
    const { season, window } = freeAgentSigningWindow(l);
    return {
      ...l, teams, players,
      transfers: [
        ...l.transfers,
        { pid, fromTid: FREE_AGENT_TID, toTid: l.meta.userTid, fee: 0, season, window },
      ],
    };
  }), [mutate]);

  const makeOfferAction = useCallback((pid: number, amount: number, clauses: ProposedClause[] = []) => mutate(
    (l) => {
      const updated = makeTransferOffer(l, pid, amount, clauses);
      if (updated && updated !== l) trackEvent("transfer_offer_made");
      return updated;
    },
  ), [mutate]);

  const acceptCounterAction = useCallback((pid: number, clauses: ProposedClause[] = []) => mutate(
    (l) => acceptCounterOffer(l, pid, clauses),
  ), [mutate]);

  const offerTermsAction = useCallback((pid: number, salary: number, lengthSeasons: number) => mutate(
    (l) => offerPersonalTerms(l, pid, salary, lengthSeasons),
  ), [mutate]);

  const acceptTermsAction = useCallback((pid: number) => mutate(
    (l) => acceptPlayerTerms(l, pid),
  ), [mutate]);

  const withdrawTermsAction = useCallback((pid: number) => mutate(
    (l) => withdrawFromTerms(l, pid),
  ), [mutate]);

  const acceptInboundOfferAction = useCallback((pid: number, clauses: ProposedClause[] = []) => mutate(
    (l) => {
      const updated = acceptInboundOffer(l, pid, clauses);
      if (updated && updated !== l) trackEvent("inbound_offer_accepted");
      return updated;
    },
  ), [mutate]);

  const rejectInboundOfferAction = useCallback((pid: number) => mutate(
    (l) => rejectInboundOffer(l, pid),
  ), [mutate]);

  const counterInboundOfferAction = useCallback((pid: number, amount: number, clauses: ProposedClause[] = []) => mutate(
    (l) => counterInboundOffer(l, pid, amount, clauses),
  ), [mutate]);

  const extendContractAction = useCallback((pid: number, lengthSeasons?: number) => mutate((l) => {
    const player = l.players.find((p) => p.pid === pid);
    // The club he belongs to, which on a loan is not the club he's rostered
    // at: the parent owns the contract, and it's the parent's division the
    // refusal check is about. Looking him up by roster would ask whether he'd
    // re-sign for the club borrowing him.
    const loan = l.activeLoans.find((a) => a.pid === pid);
    // ...and a contract the user doesn't own isn't his to extend at all. A
    // player in on loan is on his roster, so every extend affordance on the
    // Roster page can reach him; the pages hide the control, this refuses it.
    if (loan && loan.parentTid !== l.meta.userTid) return null;
    const team = loan
      ? l.teams.find((t) => t.tid === loan.parentTid)
      : l.teams.find((t) => t.roster.includes(pid));
    if (player && team && wouldRefuseExtension(player, team, l.competitions)) return null;
    trackEvent("contract_extended");
    return { ...l, players: extendContract(l.players, pid, l.season, lengthSeasons) };
  }), [mutate]);

  // Re-signs a whole group in ONE commit rather than looping the single-player
  // action: each mutate writes the save, so N calls would be N IndexedDB
  // writes serialized through the promise chain.
  const extendAllContractsAction = useCallback((group: RenewalGroup) => mutate((l) => {
    const { pids } = renewalsDue(l, group);
    if (pids.length === 0) return null;
    trackEvent("contracts_extended_all", {
      group,
      // Bucketed for the same reason season_simmed.matchdays is: a raw count
      // would be a high-cardinality property.
      count: pids.length <= 1 ? "1" : pids.length <= 5 ? "2-5" : pids.length <= 15 ? "6-15" : "16+",
    });
    return extendAllContracts(l, group);
  }), [mutate]);

  const setTransferListedAction = useCallback((pid: number, listed: boolean) => mutate(
    (l) => setTransferListed(l, pid, listed),
  ), [mutate]);

  const setMoreMinutesAction = useCallback((pid: number, enabled: boolean) => mutate(
    (l) => setMoreMinutes(l, pid, enabled),
  ), [mutate]);

  const setSetPieceTakerAction = useCallback((role: TakerRole, pid: number | null) => mutate(
    (l) => setSetPieceTaker(l, role, pid),
  ), [mutate]);

  const toggleWatchedAction = useCallback((pid: number) => mutate(
    (l) => toggleWatched(l, pid),
  ), [mutate]);

  const releasePlayerAction = useCallback((pid: number) => mutate((l) => {
    const teams = releasePlayer(l.teams, l.players, l.meta.userTid, pid, l.activeLoans);
    if (teams === l.teams) return null;
    trackEvent("player_released");
    return { ...l, teams };
  }), [mutate]);

  const signToAcademyAction = useCallback((pid: number) => mutate((l) => {
    const { teams, players } = signToAcademy(
      l.teams, l.players, l.meta.userTid, pid, l.season, l.phase, l.activeLoans,
      userSpendPolicy(l), l.competitions, l.progressionModel,
    );
    if (teams === l.teams && players === l.players) return null;
    trackEvent("player_signed_to_academy");
    // An academy signing is a free arrival at the club just like a senior one,
    // so it gets the same fee-0 sentinel record. Without it his history would
    // still name whichever club last had a record for him (now more often, not
    // less, since AI free signings are logged) while he sits in your academy.
    // Promotion academy -> senior needs no record: same club, so the owner this
    // record establishes is already correct.
    const { season, window } = freeAgentSigningWindow(l);
    return {
      ...l, teams, players,
      transfers: [
        ...l.transfers,
        { pid, fromTid: FREE_AGENT_TID, toTid: l.meta.userTid, fee: 0, season, window },
      ],
    };
  }), [mutate]);

  const setScoutDirectionsAction = useCallback((next: Partial<ScoutDirections>) => mutate((l) => {
    const team = l.teams.find((t) => t.tid === l.meta.userTid);
    if (!team) return null;
    // Sanitized here rather than trusted from the panel, for the same reason
    // the offseason sanitizes on the way out: this is persisted state, and a
    // save can reach it from an older build or a hand edit.
    const current = scoutDirectionsOf(team);
    const clean = scoutDirectionsOf({
      scoutingRegions: next.regions ?? current.regions,
      scoutingPositions: next.positions ?? current.positions,
    });
    const sameList = (a: readonly string[], b: readonly string[]) =>
      a.length === b.length && a.every((x, i) => x === b[i]);
    // Every mutate writes the whole save, so a no-op change must not.
    if (sameList(current.regions, clean.regions)
      && sameList(current.positions, clean.positions)) return null;
    return {
      ...l,
      teams: l.teams.map((t) => (t.tid === l.meta.userTid
        ? { ...t, scoutingRegions: clean.regions, scoutingPositions: clean.positions }
        : t)),
    };
  }), [mutate]);

  const promoteFromAcademyAction = useCallback((pid: number) => mutate((l) => {
    const { teams, players } = promoteFromAcademy(
      l.teams, l.players, l.meta.userTid, pid, l.season, l.phase, userSpendPolicy(l),
    );
    if (teams === l.teams && players === l.players) return null;
    trackEvent("player_promoted_from_academy");
    return { ...l, teams, players };
  }), [mutate]);

  const releaseAcademyPlayerAction = useCallback((pid: number) => mutate((l) => {
    const teams = releaseAcademyPlayer(l.teams, l.meta.userTid, pid);
    if (teams === l.teams) return null;
    return { ...l, teams };
  }), [mutate]);

  const setAcademyDecisionAction = useCallback((pid: number, choice: AcademyChoice | null) => mutate((l) => {
    const team = l.teams.find((t) => t.tid === l.meta.userTid);
    if (!team) return null;
    const next = setAcademyDecision(team, l.players, l.activeLoans, l.season, pid, choice, l.difficulty);
    if (next === team) return null;
    return { ...l, teams: l.teams.map((t) => (t === team ? next : t)) };
  }), [mutate]);

  const extendAcademyContractAction = useCallback((pid: number) => mutate(
    (l) => ({ ...l, players: extendAcademyContract(l.players, pid, l.season) }),
  ), [mutate]);

  const listPlayerForLoanAction = useCallback((pid: number, seasons: 1 | 2 | 3) => mutate(
    (l) => {
      const updated = listPlayerForLoan(l, pid, seasons);
      if (updated && updated !== l) trackEvent("player_loaned_out", { seasons });
      return updated;
    },
  ), [mutate]);

  const unlistPlayerForLoanAction = useCallback((pid: number) => mutate(
    (l) => unlistPlayerForLoan(l, pid),
  ), [mutate]);

  const acceptLoanOfferAction = useCallback((pid: number) => mutate(
    (l) => {
      const updated = acceptLoanOffer(l, pid);
      if (updated && updated !== l) trackEvent("loan_offer_accepted");
      return updated;
    },
  ), [mutate]);

  const rejectLoanOfferAction = useCallback((pid: number) => mutate(
    (l) => rejectLoanOffer(l, pid),
  ), [mutate]);

  const requestLoanAction = useCallback((pid: number, seasons: 1 | 2 | 3) => mutate(
    (l) => {
      const updated = requestLoan(l, pid, seasons);
      if (updated && updated !== l) trackEvent("player_loaned_in", { seasons });
      return updated;
    },
  ), [mutate]);

  const setLineupAction = useCallback((starters: number[]) => mutate((l) => {
    const user = l.teams.find((t) => t.tid === l.meta.userTid);
    if (!user) return null;
    const rosterSet = new Set(user.roster);
    const rosterPlayers = l.players.filter((p) => rosterSet.has(p.pid));
    // Refuse invalid lineups (duplicate pids, off-roster pids, non-GK in the
    // GK slot) at the action layer so bad state can never be persisted, no
    // matter what the drag-and-drop UI lets through. Validated against the
    // user's current formation, since its slot shape decides which pids are GK.
    if (!isValidStarters(rosterPlayers, teamSlots(user), starters)) return null;
    return {
      ...l,
      teams: l.teams.map((t) => (t.tid === l.meta.userTid ? { ...t, starters } : t)),
    };
  }), [mutate]);

  // Change the user's formation and clear their manual starters, so the new
  // shape auto-picks a fresh best XI (a saved lineup for the old shape would
  // otherwise drop players into positionally-wrong slots). The user can then
  // re-drag. Only the user's team ever has a chosen formation; AI stays 4-3-3.
  const setFormationAction = useCallback((formation: FormationId) => mutate((l) => {
    if (!(FORMATION_IDS as readonly string[]).includes(formation)) return null;
    trackEvent("formation_changed", { formation });
    return {
      ...l,
      teams: l.teams.map((t) =>
        t.tid === l.meta.userTid ? { ...t, formation, starters: null } : t,
      ),
    };
  }), [mutate]);

  // Pick the shape that lets the user field their strongest eleven (the same
  // chooseBestFormation the AI uses on its own squads) and clear the manual
  // lineup so that shape's best XI auto-fills — a one-click "just play my best
  // team" for people who don't want to fiddle with formations and drag-drop.
  const autoPickBestXIAction = useCallback(() => mutate((l) => {
    const user = l.teams.find((t) => t.tid === l.meta.userTid);
    if (!user) return null;
    const rosterSet = new Set(user.roster);
    const rosterPlayers = l.players.filter((p) => rosterSet.has(p.pid));
    if (rosterPlayers.length === 0) return null;
    const formation = chooseBestFormation(rosterPlayers);
    trackEvent("best_xi_auto_picked", { formation });
    return {
      ...l,
      teams: l.teams.map((t) =>
        t.tid === l.meta.userTid ? { ...t, formation, starters: null } : t,
      ),
    };
  }), [mutate]);

  // Play the preseason super cups. Cheap enough to run on the main thread — it
  // is at most one match per country plus the continental one, against a
  // matchday's several hundred — so it needs no worker round trip, and unlike a
  // matchday it draws on its own seeded stream rather than the league's.
  //
  // The user is never *required* to come here: `simThrough` plays anything
  // still pending on its way into the season, so this button is the chance to
  // watch it happen rather than a gate that can trap a save.
  const playSuperCupsAction = useCallback(() => mutate((l) => {
    if (!superCupsPending(l.superCups ?? [])) return null;
    const superCups = playSuperCups(l.superCups, l.competitions, l.teams, l.players, l.lid);
    const won = superCups.some((sc) => superCupChampion(sc) === l.meta.userTid);
    trackEvent("super_cups_played", { count: superCups.length, userWon: won });
    return { ...l, superCups };
  }), [mutate]);

  // The Club World Cup's stages. Like the champions cups this is an offer, not
  // a gate: the advance plays whatever is left (simOffseason), so a save never
  // waits on this button. Every match runs on its own seeded stream, so a stage
  // played here is the same game the advance would have played.
  const playClubWorldCupAction = useCallback((mode: "stage" | "through") => mutate((l) => {
    const drawn = ensureClubWorldCupDrawn(l);
    const cwc = drawn.clubWorldCup;
    if (!clubWorldCupPending(cwc, drawn.season)) return drawn === l ? null : drawn;
    const next = mode === "through"
      ? playClubWorldCupThrough(cwc, drawn.teams, drawn.players, drawn.lid)
      : playClubWorldCupStage(cwc, drawn.teams, drawn.players, drawn.lid);
    if (next.championTid !== null && cwc.championTid === null) {
      trackEvent("club_world_cup_finished", { userWon: next.championTid === l.meta.userTid });
    }
    return { ...drawn, clubWorldCup: next };
  }), [mutate]);

  const godModeSetClubWorldCupEnabledAction = useCallback(
    // Drawn straight away when switched on mid-summer, for the same reason as
    // in commitLeague; switching off never cancels an edition already drawn.
    (on: boolean) => mutate((l) => ensureClubWorldCupDrawn({ ...l, clubWorldCupEnabled: on })),
    [mutate],
  );

  // --- God Mode sandbox actions ---
  // All routed through `mutate` like every other action, so they serialize and
  // can't lose a write. They bypass the realism guardrails on purpose; the UI
  // only exposes them when league.godMode is true.
  const setGodModeAction = useCallback(
    (on: boolean) => mutate((l) => ({ ...l, godMode: on })),
    [mutate],
  );

  const movePlayerToClubAction = useCallback(
    (pid: number, tid: number) => mutate((l) => movePlayerToClub(l, pid, tid)),
    [mutate],
  );

  const acceptJobOfferAction = useCallback(
    (tid: number) => mutate((l) => {
      // Only a club that actually offered — the page can't be trusted to have a
      // fresh list, and taking a job nobody offered is the whole feature bypassed.
      if (!l.manager.offers.some((o) => o.tid === tid)) return null;
      // Offseason only. `switchClub` assumes it runs at the boundary: it opens
      // the new stint at `season + 1`, and the season's wages are already
      // charged to both clubs. Accepting on matchday 20 would date the stint a
      // year into the future and leave the board judging the user on a season
      // they managed half of.
      if (l.phase !== "offseason") return null;
      return switchClub(l, tid, l.manager.sacked ? "sacked" : "left");
    }),
    [mutate],
  );

  const declineJobOffersAction = useCallback(
    () => mutate((l) => (
      // A sacked manager has no club to stay at, so declining is not an option
      // for them — the offer list is the only way the save continues.
      l.manager.sacked ? null : { ...l, manager: { ...l.manager, offers: [] } }
    )),
    [mutate],
  );

  const setSackingEnabledAction = useCallback(
    (on: boolean) => mutate((l) => ({ ...l, manager: { ...l.manager, sackingEnabled: on } })),
    [mutate],
  );

  // Interests only ever change which offers get drawn at the next review, so
  // they're safe at any point in the season and need no phase gate.
  const setClubInterestAction = useCallback(
    (tid: number, on: boolean) => mutate((l) => setClubInterest(l, tid, on)),
    [mutate],
  );

  const setNationInterestAction = useCallback(
    (nation: string, on: boolean) => mutate((l) => setNationInterest(l, nation, on)),
    [mutate],
  );

  // --- National team ------------------------------------------------------
  // Every squad edit goes through the same three steps: find which campaign the
  // pending stage belongs to (editableSquad is the one answer to that), validate
  // against what the sim can actually field, then write that one squad back.
  // Refusing invalid state at the action layer rather than trusting the screen
  // is the same rule setLineupAction follows, and it matters more here: an
  // eleven with no keeper doesn't fail, it silently wrecks the keeping composite.

  const takeNationalJobAction = useCallback(
    (nation: string) => mutate((l) => {
      // Only a country that actually approached. Same reasoning as accepting a
      // club job: the page can't be trusted to hold a fresh list, and taking a
      // job nobody offered bypasses the whole feature.
      if (!l.nationalManager.offers.some((o) => o.nation === nation)) return null;
      trackEvent("national_job_accepted");
      return takeNationalJob(l, nation);
    }),
    [mutate],
  );

  const leaveNationalJobAction = useCallback(
    () => mutate((l) => (l.nationalManager.nation ? leaveNationalJob(l, "left") : null)),
    [mutate],
  );

  const declineNationalOffersAction = useCallback(
    () => mutate((l) => (
      l.nationalManager.offers.length === 0
        ? null
        : { ...l, nationalManager: { ...l.nationalManager, offers: [] } }
    )),
    [mutate],
  );

  const setNationalSackingEnabledAction = useCallback(
    (on: boolean) => mutate((l) => (
      { ...l, nationalManager: { ...l.nationalManager, sackingEnabled: on } }
    )),
    [mutate],
  );

  const setNationalSquadAction = useCallback((pids: number[]) => mutate((l) => {
    const nation = l.nationalManager.nation;
    const found = editableSquad(l.international, nation);
    if (!nation || !found) return null;
    const pool = l.players.filter((p) => p.nationality === nation);
    if (!isValidNationSquad(pids, pool)) return null;
    // A chosen eleven survives a squad change only while every man in it is
    // still called up. resolveXI would fall back on its own, but clearing it
    // here means the screen shows the auto-pick straight away instead of an
    // eleven the sim has quietly stopped using.
    const named = new Set(pids);
    const starters = found.squad.starters?.every((pid) => named.has(pid))
      ? found.squad.starters
      : null;
    const squad = { ...found.squad, pids, starters };
    return {
      ...l,
      international: writeSquad(
        l.international, found.slot, nation,
        // The draw is long since done by the time a squad can be edited, so the
        // rating is only ever redisplayed — see squadRating.
        { ...squad, rating: squadRating(squad, l.players) },
      ),
    };
  }), [mutate]);

  const setNationalLineupAction = useCallback((starters: number[]) => mutate((l) => {
    const nation = l.nationalManager.nation;
    const found = editableSquad(l.international, nation);
    if (!nation || !found) return null;
    const named = new Set(found.squad.pids);
    const squadPlayers = l.players.filter((p) => named.has(p.pid));
    if (!isValidStarters(squadPlayers, FORMATIONS[found.squad.formation], starters)) return null;
    return {
      ...l,
      international: writeSquad(l.international, found.slot, nation, { ...found.squad, starters }),
    };
  }), [mutate]);

  const setNationalFormationAction = useCallback((formation: FormationId) => mutate((l) => {
    const nation = l.nationalManager.nation;
    const found = editableSquad(l.international, nation);
    if (!nation || !found) return null;
    if (!(FORMATION_IDS as readonly string[]).includes(formation)) return null;
    // Clear the eleven with the shape, exactly as the club version does: a
    // lineup picked for the old slots would drop players into the wrong jobs.
    return {
      ...l,
      international: writeSquad(
        l.international, found.slot, nation, { ...found.squad, formation, starters: null },
      ),
    };
  }), [mutate]);

  const autoPickNationalXIAction = useCallback(() => mutate((l) => {
    const nation = l.nationalManager.nation;
    const found = editableSquad(l.international, nation);
    if (!nation || !found) return null;
    const named = new Set(found.squad.pids);
    const squadPlayers = l.players.filter((p) => named.has(p.pid));
    if (squadPlayers.length === 0) return null;
    const formation = chooseBestFormation(squadPlayers);
    return {
      ...l,
      international: writeSquad(
        l.international, found.slot, nation, { ...found.squad, formation, starters: null },
      ),
    };
  }), [mutate]);

  /**
   * God Mode: hand the user any club in the world. Runs the same handover as
   * accepting a job offer (the old club's academy graduates, it goes to the AI
   * with its user-only fields stripped, the new squad arrives fogged, and the
   * career picks up a stint) but skips the two gates that make an offer an
   * offer: that somebody asked, and that it is the offseason.
   *
   * Mid-season the new stint opens on the season in progress rather than the
   * next one, because that is when the user actually starts picking this squad.
   * The board then judges *this* club at season end, on a fresh honeymoon
   * confidence, which is the honest reading of a takeover.
   *
   * Deliberately club-only. The national job is its own appointment with its
   * own offers and its own federation, and `switchClub` does not touch it, so a
   * God Mode move between clubs leaves whatever nation you manage alone.
   */
  const godModeSwitchClubAction = useCallback(
    (tid: number) => mutate((l) => {
      if (!l.godMode) return null;
      if (tid === l.meta.userTid) return null;
      if (!l.teams.some((t) => t.tid === tid)) return null;
      return switchClub(l, tid, "left", l.phase === "offseason" ? l.season + 1 : l.season);
    }),
    [mutate],
  );

  /**
   * God Mode: change how this save develops its players (see
   * `LeagueStore.progressionModel`).
   *
   * The one God Mode action that is not really a sandbox liberty. Both the
   * settings it sits beside on the New League screen are fixed for a save's
   * lifetime for real reasons, and this one is not: the model scales rng draws
   * without changing their count, nothing persisted derives from it, and it is
   * read at one point in the offseason — so flipping it advances the shared
   * stream identically and simply changes how careers move from the next
   * offseason on. It lives here rather than on a settings screen only because
   * God Mode is where a save's own rules are edited, and because someone
   * twenty seasons into a dynasty who wants the other model should not have to
   * start again to get it.
   */
  const godModeSetProgressionModelAction = useCallback(
    (model: ProgressionModel) => mutate((l) => {
      if (!l.godMode) return null;
      if (l.progressionModel === model) return null;
      return { ...l, progressionModel: model };
    }),
    [mutate],
  );

  /**
   * God Mode: how one club continental competition is played (see
   * `LeagueStore.continentalFormats`). Sanitized on the way in, and a format
   * identical to the shipped one is stored as no entry at all, so "absent means
   * the shipped format" stays literally true. Read at the next offseason draw.
   */
  const godModeSetContinentalFormatAction = useCallback(
    (competition: CupCompetitionId, settings: ContinentalFormatSettings | null) => mutate((l) => {
      if (!l.godMode) return null;
      const clean = settings === null ? null : sanitizeContinentalFormat(settings);
      const rest = { ...(l.continentalFormats ?? {}) };
      if (clean === null || isDefaultContinentalFormat(clean)) {
        if (!(competition in rest)) return null;
        delete rest[competition];
      } else {
        rest[competition] = clean;
      }
      if (Object.keys(rest).length === 0) {
        const { continentalFormats: _dropped, ...without } = l;
        return without;
      }
      return { ...l, continentalFormats: rest };
    }),
    [mutate],
  );

  /**
   * God Mode: change a country's league settings from next season on. Queued
   * on `pendingCompetitions` and applied by the offseason after promotion and
   * relegation; an edit that would need a division resized is dropped (the
   * editor never offers one).
   */
  const godModeQueueLeagueEditAction = useCallback(
    (country: string, spec: LeagueSpec, foreignRules: ForeignRule[] | null) => mutate((l) => {
      if (!l.godMode) return null;
      const next = queueCountryEdit(
        l.competitions, l.pendingCompetitions, country, spec, foreignRules, l.retiredCompetitions ?? [],
      );
      return withQueue(l, next);
    }),
    [mutate],
  );

  const godModeAddLeagueAction = useCallback(
    (spec: LeagueSpec, replacing: string | null = null) => mutate((l) => {
      if (!l.godMode) return null;
      return withQueue(l, queueAddCountry(
        l.competitions, l.pendingCompetitions, l.retiredCompetitions ?? [], spec, replacing,
      ));
    }),
    [mutate],
  );

  const godModeRemoveLeagueAction = useCallback(
    (country: string) => mutate((l) => {
      // The user's own country can't go: their club would have nowhere to play.
      if (!l.godMode || userCountryOf(l) === country) return null;
      return withQueue(l, queueRemoveCountry(l.competitions, l.pendingCompetitions, country));
    }),
    [mutate],
  );

  const godModeDiscardLeagueEditAction = useCallback(
    (country: string) => mutate((l) => {
      if (!l.godMode || !l.pendingCompetitions) return null;
      const next = discardCountryEdit(l.competitions, l.pendingCompetitions, country);
      if (next === undefined) {
        const { pendingCompetitions: _dropped, ...without } = l;
        return without;
      }
      return { ...l, pendingCompetitions: next };
    }),
    [mutate],
  );

  /**
   * God Mode: edit the weights the end-of-season awards are scored with (see
   * `LeagueStore.awardFormula`).
   *
   * Sanitized on the way in through `resolveAwardFormula`, so a cleared input
   * can never store a NaN that would break every ranking. A formula identical
   * to the shipped one is stored as no formula at all, which keeps "absent
   * means default" literally true and lets the Awards page's custom-formula
   * note key off the field's presence.
   */
  const godModeSetAwardFormulaAction = useCallback(
    (formula: AwardFormula | null) => mutate((l) => {
      if (!l.godMode) return null;
      if (formula === null || !isCustomAwardFormula(formula)) {
        if (l.awardFormula === undefined) return null;
        const { awardFormula: _dropped, ...rest } = l;
        return rest;
      }
      return { ...l, awardFormula: resolveAwardFormula(formula) };
    }),
    [mutate],
  );

  /**
   * Change how many nations the World Cup takes (see `LeagueStore.worldCupSize`).
   *
   * Not a God Mode action, deliberately. It edits a competition format rather
   * than anyone's squad or money, and it cannot reach a campaign in progress —
   * the one read is the draw of the NEXT qualifying campaign, which records the
   * size it was drawn at. Gating it behind God Mode would make a player turn
   * on a sandbox that un-fogs every potential in the save just to change a
   * tournament's size.
   */
  const setWorldCupSizeAction = useCallback(
    (size: WorldCupSize) => mutate((l) => {
      if (l.worldCupSize === size) return null;
      return { ...l, worldCupSize: size };
    }),
    [mutate],
  );

  /**
   * God Mode: hand the user any country in the world. The national counterpart
   * of the club switch above, and it removes the same single gate — that a
   * federation actually approached — by calling `takeNationalJob` directly
   * rather than reassigning `nationalManager.nation` itself. That function
   * already leaves the old job properly (closing the stint, handing the eleven
   * back so the AI picks its own again) and it is already good at any point in
   * the season, because a national team owns nothing that a mid-season handover
   * could strand.
   *
   * Two things are still refused. A country with no confederation has nothing
   * to ever qualify through (a country that merely lacks players is fine: it
   * joins the next campaign once it has them). And a spectator save is left
   * alone: `reviewNationalCampaign` returns early for one, so a
   * country taken there would never be judged, never be offered another job and
   * never sack you — the whole federation career would be quietly inert. The
   * way in is the Switch Club tab, which ends spectating for good.
   */
  const godModeTakeNationalJobAction = useCallback(
    (nation: string) => mutate((l) => {
      if (!l.godMode) return null;
      if (isSpectator(l)) return null;
      if (l.nationalManager.nation === nation) return null;
      // Only a confederation is required, not a squad: a country that can't
      // field a team yet is a job you can hold, and it joins the next campaign
      // once it has the players.
      if (confederationOf(nation) === null) return null;
      return takeNationalJob(l, nation);
    }),
    [mutate],
  );

  const releasePlayerGodModeAction = useCallback(
    (pid: number) => mutate((l) => detachPlayer(l, pid)),
    [mutate],
  );

  const editPlayerAction = useCallback(
    (pid: number, edit: PlayerEdit) =>
      mutate((l) => ({ ...l, players: applyPlayerEdit(l.players, pid, l.season, edit) })),
    [mutate],
  );

  const createPlayerAction = useCallback(
    (spec: NewPlayerSpec) => mutate((l) => createCustomPlayer(l, spec).league),
    [mutate],
  );

  const unretirePlayerAction = useCallback(
    async (pid: number) => {
      // His stored stat lines, if he retired after they started being kept.
      // Read first, outside the action chain: it is a plain read of a row
      // nothing else writes, and a failure only means he comes back without them.
      const lid = leagueRef.current?.lid;
      const saved = lid ? await loadRetireeCareer(lid, pid).catch(() => undefined) : undefined;
      await mutate((l) => (l.godMode ? unretirePlayer(l, pid, saved) : null));
    },
    [mutate],
  );

  const setClubFinancesAction = useCallback(
    (tid: number, budget: number, hype: number) =>
      mutate((l) => ({ ...l, teams: setClubFinances(l.teams, tid, budget, hype) })),
    [mutate],
  );

  // Scouting spend is only adjustable during the offseason phase, and it edits
  // nextScoutingSpend (the level that locks in for the coming season), never the
  // current season's committed scoutingSpend. This is what prevents the peek
  // exploit: dragging the slider can't sharpen the fog you're currently seeing.
  const setScoutingSpendAction = useCallback((spend: number) => mutate((l) => {
    if (l.phase !== "offseason") return l;
    return {
      ...l,
      teams: l.teams.map((t) => {
        if (t.tid !== l.meta.userTid) return t;
        return { ...t, nextScoutingSpend: clampScoutingSpend(spend, t.budget) };
      }),
    };
  }), [mutate]);

  const saveToDb = useCallback(async () => {
    if (leagueRef.current) await saveLeague(leagueRef.current);
  }, []);

  const doExport = useCallback(async () => {
    if (league) await exportLeagueJSON(league, crests);
  }, [league, crests]);

  const doImport = useCallback(async (file: File) => {
    const {
      league: imported, crests: importedCrests, retireeCareers,
    } = await importLeagueJSON(file);
    // An import always lands as a NEW save. The file still carries the lid it
    // held in whatever browser exported it, and saveLeague keys off that lid —
    // so keeping it silently overwrote whatever league already sat at that key
    // (someone else's save, or your own from another browser), destroying it
    // with no warning and no way back. lid 0 makes saveLeague autoIncrement a
    // fresh key instead, leaving every existing league untouched.
    const lid = await saveLeague({ ...imported, lid: 0 });
    // After the league, because the crest rows are keyed by the lid IndexedDB
    // has only just handed out — the same ordering setLeague documents.
    if (importedCrests.size > 0) await saveCrests(lid, importedCrests);
    await savePackedRetireeCareers(lid, retireeCareers);
    setActiveLid(lid);
    commitLeague({ ...imported, lid }, importedCrests);
  }, [commitLeague]);

  // Memoize the context value so its identity only changes when something a
  // consumer actually reads changes. Without this, the provider re-renders on
  // every rapidly-changing bit of transient state it holds — most importantly
  // the per-matchday `animQueue` push during a sim — and each re-render would
  // rebuild this object, forcing every `useLeague()` consumer (all 23 pages,
  // the sidebar, etc.) to re-render dozens of times per sim. `animQueue` and
  // `animDone` are deliberately NOT read here (they go straight to SimOverlay),
  // so progress ticks no longer touch this value's identity.
  const value = useMemo<LeagueContextValue>(() => ({
    league,
    crests,
    loadingActiveLeague,
    setLeague,
    loadLeagueAction,
    switchLeagueAction,
    customizeTeamsAction,
    simAction,
    simLiveAction,
    liveMatch,
    chooseLiveMatch,
    finishLiveMatch,
    jumpSeasonsAction,
    offseasonAction,
    intlStageAction,
    intlLiveAction,
    playoffStageAction,
    signFreeAgentAction,
    releasePlayerAction,
    signToAcademyAction,
    setScoutDirectionsAction,
    promoteFromAcademyAction,
    releaseAcademyPlayerAction,
    setAcademyDecisionAction,
    extendAcademyContractAction,
    setScoutingSpendAction,
    makeOfferAction,
    acceptCounterAction,
    offerTermsAction,
    acceptTermsAction,
    withdrawTermsAction,
    acceptInboundOfferAction,
    rejectInboundOfferAction,
    counterInboundOfferAction,
    extendContractAction,
    extendAllContractsAction,
    listPlayerForLoanAction,
    unlistPlayerForLoanAction,
    acceptLoanOfferAction,
    rejectLoanOfferAction,
    requestLoanAction,
    setTransferListedAction,
    setMoreMinutesAction,
    setSetPieceTakerAction,
    toggleWatchedAction,
    setLineupAction,
    setFormationAction,
    autoPickBestXIAction,
    playSuperCupsAction,
    playClubWorldCupAction,
    godModeSetClubWorldCupEnabledAction,
    setGodModeAction,
    acceptJobOfferAction, declineJobOffersAction, setSackingEnabledAction,
    setClubInterestAction, setNationInterestAction,
    takeNationalJobAction, leaveNationalJobAction, declineNationalOffersAction,
    setNationalSackingEnabledAction, setNationalSquadAction, setNationalLineupAction,
    setNationalFormationAction, autoPickNationalXIAction,
    movePlayerToClubAction,
    godModeSwitchClubAction,
    godModeTakeNationalJobAction,
    godModeSetProgressionModelAction,
    godModeSetAwardFormulaAction,
    godModeSetContinentalFormatAction,
    godModeQueueLeagueEditAction,
    godModeDiscardLeagueEditAction,
    godModeAddLeagueAction,
    godModeRemoveLeagueAction,
    setWorldCupSizeAction,
    releasePlayerGodModeAction,
    editPlayerAction,
    createPlayerAction,
    unretirePlayerAction,
    setClubFinancesAction,
    // The live viewer blocks other actions the same way the sim overlay does:
    // its matchday is simmed but uncommitted, so anything else acting on the
    // league would be computing from a state that is about to be replaced.
    simming: simming || simOverlayOpen || watchable !== null || jumpOpen || busy,
    saveToDb,
    exportJSON: doExport,
    importJSON: doImport,
  }), [
    league, crests, loadingActiveLeague, setLeague, loadLeagueAction, switchLeagueAction,
    customizeTeamsAction, simAction, simLiveAction, liveMatch, chooseLiveMatch,
    finishLiveMatch, jumpSeasonsAction, offseasonAction,
    intlStageAction, intlLiveAction, playoffStageAction, signFreeAgentAction,
    releasePlayerAction, signToAcademyAction,
    setScoutDirectionsAction,
    promoteFromAcademyAction,
    releaseAcademyPlayerAction, setAcademyDecisionAction, extendAcademyContractAction, setScoutingSpendAction,
    makeOfferAction, acceptCounterAction, offerTermsAction, acceptTermsAction, withdrawTermsAction,
    acceptInboundOfferAction,
    rejectInboundOfferAction, counterInboundOfferAction, extendContractAction,
    extendAllContractsAction,
    listPlayerForLoanAction, unlistPlayerForLoanAction, acceptLoanOfferAction,
    rejectLoanOfferAction, requestLoanAction, setTransferListedAction, setMoreMinutesAction, setSetPieceTakerAction, toggleWatchedAction,
    setLineupAction, setFormationAction,
    autoPickBestXIAction,
    playSuperCupsAction,
    playClubWorldCupAction,
    godModeSetClubWorldCupEnabledAction,
    setGodModeAction, movePlayerToClubAction, releasePlayerGodModeAction,
    godModeSwitchClubAction,
    godModeTakeNationalJobAction,
    godModeSetProgressionModelAction,
    godModeSetAwardFormulaAction,
    godModeSetContinentalFormatAction,
    godModeQueueLeagueEditAction,
    godModeDiscardLeagueEditAction,
    godModeAddLeagueAction,
    godModeRemoveLeagueAction,
    setWorldCupSizeAction,
    acceptJobOfferAction, declineJobOffersAction, setSackingEnabledAction,
    setClubInterestAction, setNationInterestAction,
    takeNationalJobAction, leaveNationalJobAction, declineNationalOffersAction,
    setNationalSackingEnabledAction, setNationalSquadAction, setNationalLineupAction,
    setNationalFormationAction, autoPickNationalXIAction,
    editPlayerAction, createPlayerAction, unretirePlayerAction, setClubFinancesAction,
    simming, simOverlayOpen, watchable, jumpOpen, busy, saveToDb, doExport, doImport,
  ]);

  return (
    <Ctx.Provider value={value}>
      {children}
      <SimOverlay
        open={simOverlayOpen}
        teams={league?.teams ?? []}
        queue={animQueue}
        done={animDone}
        userTid={league?.meta.userTid ?? -1}
        onComplete={finishSimAnimation}
      />
      <JumpOverlay
        open={jumpOpen}
        progress={jumpProgress}
        result={jumpResult}
        onClose={closeJump}
      />
      {/* The match itself is a route (/watch, see WatchMatch.tsx). All that is
          left here is holding the user on it while the matchday it belongs to
          is still uncommitted — the one thing the old modal did that a page
          does not do for free. */}
      <LiveMatchRedirect active={watchable !== null} />
    </Ctx.Provider>
  );
}
