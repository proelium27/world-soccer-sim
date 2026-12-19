/**
 * The Frivolities-style boards on the Manager History page: the best players
 * who played for you, your best and worst signings, and your record results.
 * All derived (see core/manager/careerPlayers.ts and careerResults.ts).
 */
import { useEffect, useMemo, useState } from "react";
import type { LeagueStore } from "../../core/leagueState.js";
import type { SeasonStats } from "../../core/players/types.js";
import {
  managedClubSeasons, playersUnderYou, retireesUnderYou, signingsUnderYou,
  type PlayerUnderYou, type SigningUnderYou,
} from "../../core/manager/careerPlayers.js";
import type { BestPointsSeason, CareerTrophy } from "../../core/manager/careerHistory.js";
import type { CareerRecords, CareerResult, CareerRun } from "../../core/manager/careerResults.js";
import { loadRetireeCareer } from "../../db/leagueDb.js";
import { Panel, PlayerCell, ClubCell } from "../components/boards.js";
import { ClubLink } from "../components/ClubLink.js";
import { SortableTh, sortRows, useTableSort } from "../components/SortableTable.js";
import { currency, seasonYear } from "../format.js";

/** Rows drawn at a time; a long career has hundreds of players and flags are heavy. */
const PLAYERS_PAGE = 50;
/** The most rows the board will ever draw, whatever "Show more" is pressed. */
const PLAYERS_MAX = 200;

/**
 * Retirees' goals and ratings live on disk, one row per player, so the boards
 * start without them and fill in once they're read. A retiree with no kept
 * lines just stays at appearances only.
 */
function useRetireeStats(league: LeagueStore): { stats: Map<number, SeasonStats[]>; loading: boolean } {
  // Keyed on a string, not the array: every league commit builds a new array,
  // and re-reading the same retirees from IndexedDB on each one is waste.
  const key = useMemo(() => `${league.lid}:${retireesUnderYou(league).join(",")}`, [league]);
  const [state, setState] = useState<{ key: string; stats: Map<number, SeasonStats[]> }>({ key: "", stats: new Map() });
  useEffect(() => {
    const [lidPart, list] = key.split(":");
    const pids = list ? list.split(",").map(Number) : [];
    if (pids.length === 0) return;
    let cancelled = false;
    void Promise.all(pids.map((pid) => loadRetireeCareer(Number(lidPart), pid).catch(() => undefined)))
      .then((rows) => {
        if (cancelled) return;
        const stats = new Map<number, SeasonStats[]>();
        for (const r of rows) if (r) stats.set(r.pid, r.stats);
        setState({ key, stats });
      });
    return () => { cancelled = true; };
  }, [key]);
  return { stats: state.stats, loading: !key.endsWith(":") && state.key !== key };
}

type PlayerSort = "name" | "pos" | "seasons" | "apps" | "goals" | "assists" | "rating" | "trophies" | "goat";

export function PlayersBoard({ league, trophies }: { league: LeagueStore; trophies: readonly CareerTrophy[] }) {
  const { stats, loading } = useRetireeStats(league);
  const managed = useMemo(() => managedClubSeasons(league), [league]);
  const rows = useMemo(
    () => playersUnderYou(league, stats, managed, trophies),
    [league, stats, managed, trophies],
  );
  const { sort, toggle } = useTableSort<PlayerSort>("goat");
  const [shown, setShown] = useState(PLAYERS_PAGE);
  const sorted = useMemo(() => sortRows(rows, sort, {
    name: (r: PlayerUnderYou) => r.name,
    pos: (r) => r.pos,
    seasons: (r) => r.seasons,
    apps: (r) => r.apps,
    goals: (r) => r.goals ?? -1,
    assists: (r) => r.assists ?? -1,
    rating: (r) => r.avgRating ?? -1,
    trophies: (r) => r.trophies,
    // Ties (common low down the pyramid, where only longevity scores) go to
    // whoever played more for you.
    goat: (r) => r.goat * 100_000 + r.apps,
  }), [rows, sort]);

  return (
    <Panel
      title="Best players under you"
      note="Each player is counted on his seasons at your clubs while you were in charge, and nothing else. GOAT points use the Frivolities formula on those seasons."
    >
      {rows.length === 0 ? (
        <p className="text-muted small mb-0">Nobody has played a game for you yet.</p>
      ) : (
        <>
          {loading && <p className="text-muted small mb-2">Reading your retired players' stats...</p>}
          <div className="sh-scroll">
            <table className="table table-sm table-striped align-middle mb-0 sh-table">
              <thead>
                <tr>
                  <th className="sh-season text-end">#</th>
                  <SortableTh sortKey="name" sort={sort} onSort={toggle} defaultDir="asc">Player</SortableTh>
                  <SortableTh sortKey="pos" sort={sort} onSort={toggle} defaultDir="asc">Pos</SortableTh>
                  <th>Club</th>
                  <SortableTh sortKey="seasons" sort={sort} onSort={toggle} className="text-end sh-divide">Seasons</SortableTh>
                  <SortableTh sortKey="apps" sort={sort} onSort={toggle} className="text-end">Apps</SortableTh>
                  <SortableTh sortKey="goals" sort={sort} onSort={toggle} className="text-end">Goals</SortableTh>
                  <SortableTh sortKey="assists" sort={sort} onSort={toggle} className="text-end">Assists</SortableTh>
                  <SortableTh sortKey="rating" sort={sort} onSort={toggle} className="text-end">Rating</SortableTh>
                  <SortableTh sortKey="trophies" sort={sort} onSort={toggle} className="text-end sh-divide">Trophies</SortableTh>
                  <SortableTh sortKey="goat" sort={sort} onSort={toggle} className="text-end">GOAT</SortableTh>
                </tr>
              </thead>
              <tbody>
                {sorted.slice(0, shown).map((r, i) => (
                  <tr key={r.pid}>
                    <td className="sh-season text-end text-muted">{i + 1}</td>
                    <td className="text-nowrap">
                      <PlayerCell pid={r.pid} name={r.name} nationality={r.nationality} active={r.active} />
                    </td>
                    <td className="text-muted">{r.pos}</td>
                    <td className="text-nowrap"><ClubCell tid={r.tid} /></td>
                    <td className="text-end sh-divide">{r.seasons}</td>
                    <td className="text-end">{r.apps}</td>
                    <td className="text-end">{r.goals ?? <span className="text-muted" title="Not kept for this player">-</span>}</td>
                    <td className="text-end">{r.assists ?? <span className="text-muted" title="Not kept for this player">-</span>}</td>
                    <td className="text-end">{r.avgRating !== null ? r.avgRating.toFixed(2) : <span className="text-muted">-</span>}</td>
                    <td className="text-end sh-divide">{r.trophies}</td>
                    <td className="text-end fw-semibold">{r.goat.toFixed(1)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {rows.length > shown && shown < PLAYERS_MAX && (
            <button
              className="btn btn-link btn-sm px-0"
              onClick={() => setShown(Math.min(PLAYERS_MAX, shown + PLAYERS_PAGE))}
            >
              Show {Math.min(PLAYERS_PAGE, rows.length - shown, PLAYERS_MAX - shown)} more of {rows.length}
            </button>
          )}
          {shown >= PLAYERS_MAX && rows.length > PLAYERS_MAX && (
            <p className="text-muted small mt-2 mb-0">
              That's the top {PLAYERS_MAX} of {rows.length}. Sort by another column to see a different top {PLAYERS_MAX}.
            </p>
          )}
        </>
      )}
    </Panel>
  );
}

function SigningsTable({ rows, empty }: { rows: SigningUnderYou[]; empty: string }) {
  if (rows.length === 0) return <p className="text-muted small mb-0">{empty}</p>;
  return (
    <div className="table-responsive">
      <table className="table table-sm align-middle mb-0">
        <thead>
          <tr>
            <th>Player</th>
            <th>Signed</th>
            <th className="text-end">Fee</th>
            <th className="text-end">Apps</th>
            <th className="text-end">Goals</th>
            <th className="text-end" title="GOAT points he earned for you after arriving">GOAT</th>
            <th className="text-end" title="GOAT points per million you paid, with any fee under a million counted as one">Per $1M</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={`${r.pid}-${r.season}`}>
              <td className="text-nowrap">
                <PlayerCell pid={r.pid} name={r.name} nationality={r.nationality} active={r.active} />
              </td>
              <td className="text-nowrap small">
                {seasonYear(r.season)}{" "}
                <ClubLink tid={r.tid} season={r.season} variant="abbrev" />
              </td>
              <td className="text-end text-nowrap">
                {r.free ? <span className="badge bg-secondary">Free</span> : currency.format(r.fee)}
              </td>
              <td className="text-end">{r.apps}</td>
              <td className="text-end">{r.goals ?? <span className="text-muted">-</span>}</td>
              <td className="text-end">{r.goat.toFixed(1)}</td>
              <td className="text-end fw-semibold">{r.perMillion.toFixed(1)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function SigningsBoard({ league }: { league: LeagueStore }) {
  const { stats } = useRetireeStats(league);
  const { best, flops } = useMemo(() => signingsUnderYou(league, stats), [league, stats]);
  return (
    <>
      <p className="text-secondary small">
        Players you bought, weighed on what they gave you after arriving (GOAT points at that club,
        in your seasons only) against what you paid. Loans are left out because you never bought
        those players. A free signing counts as if he cost a million and can't be a flop.
      </p>
      <div className="row g-3">
        <div className="col-lg-6">
          <Panel title="Best signings" note="Most GOAT points for the money.">
            <SigningsTable rows={best} empty="No signing has paid off yet. Give them time." />
          </Panel>
        </div>
        <div className="col-lg-6">
          <Panel title="Biggest flops" note="Your bigger fees that gave you the least back, after at least one season.">
            <SigningsTable rows={flops} empty="No flops yet. Either you shop well or you haven't shopped much." />
          </Panel>
        </div>
      </div>
    </>
  );
}

function ResultRow({ r }: { r: CareerResult }) {
  return (
    <li className="list-group-item d-flex align-items-baseline gap-2">
      <span className="fw-semibold text-nowrap" style={{ minWidth: "2.75rem" }}>{r.gf}-{r.ga}</span>
      <span className="flex-grow-1">
        <span className="text-muted small">{r.home ? "vs " : "at "}</span>
        <ClubLink tid={r.opponent} season={r.season} />
        <span className="d-block text-muted small">
          {seasonYear(r.season)}, <ClubLink tid={r.tid} season={r.season} />
        </span>
      </span>
    </li>
  );
}

function RunLine({ label, run, noun }: { label: string; run: CareerRun | null; noun: string }) {
  return (
    <div className="mb-2">
      <div className="text-muted small">{label}</div>
      {run ? (
        <div>
          <span className="fs-5 fw-semibold">{run.length}</span> {run.length === 1 ? noun.replace(/s$/, "") : noun}{" "}
          <span className="text-muted small">
            at <ClubLink tid={run.tid} season={run.toSeason} />,{" "}
            {run.fromSeason === run.toSeason
              ? seasonYear(run.fromSeason)
              : `${seasonYear(run.fromSeason)} to ${seasonYear(run.toSeason)}`}
          </span>
        </div>
      ) : (
        <div className="text-muted small">Nothing yet.</div>
      )}
    </div>
  );
}

export function RecordsBoard({ records, best, firstManagedSeason }: {
  records: CareerRecords;
  best: BestPointsSeason | null;
  /** Your first season in charge of a club, so the note only fires when results are missing. */
  firstManagedSeason: number | null;
}) {
  return (
    <>
      <p className="text-secondary small">
        League games only.{" "}
        {records.firstSeason === null
          ? "Your results are kept from the season you're playing now on, so this fills in as you go."
          : firstManagedSeason !== null && records.firstSeason > firstManagedSeason
            ? `Your results are kept from ${seasonYear(records.firstSeason)} on, so anything earlier isn't here.`
            : ""}
      </p>
      <div className="row g-3">
        <div className="col-md-6">
          <Panel title="Biggest wins">
            {records.wins.length === 0
              ? <p className="text-muted small mb-0">No wins on record yet.</p>
              : <ul className="list-group list-group-flush">{records.wins.map((r, i) => <ResultRow key={i} r={r} />)}</ul>}
          </Panel>
        </div>
        <div className="col-md-6">
          <Panel title="Heaviest defeats">
            {records.defeats.length === 0
              ? <p className="text-muted small mb-0">No defeats on record. Long may that last.</p>
              : <ul className="list-group list-group-flush">{records.defeats.map((r, i) => <ResultRow key={i} r={r} />)}</ul>}
          </Panel>
        </div>
        <div className="col-md-6">
          <Panel title="Runs">
            <RunLine label="Longest unbeaten run" run={records.longestUnbeaten} noun="games" />
            <RunLine label="Longest losing run" run={records.longestLosing} noun="games" />
          </Panel>
        </div>
        <div className="col-md-6">
          <Panel title="Best points season" note="Points per game, so divisions of any size compare fairly.">
            {best ? (
              <div>
                <span className="fs-5 fw-semibold">{best.perGame.toFixed(2)}</span> per game
                <div className="text-muted small">
                  {best.points} points from {best.played} games in the {best.competitionName},{" "}
                  {seasonYear(best.season)}, at <ClubLink tid={best.tid} season={best.season} />
                </div>
              </div>
            ) : (
              <p className="text-muted small mb-0">Finish a season first.</p>
            )}
          </Panel>
        </div>
      </div>
    </>
  );
}
