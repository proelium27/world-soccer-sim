import { Fragment, useMemo, useState } from "react";
import { Pagination } from "../components/Pagination.js";
import { Link } from "react-router-dom";
import { useLeague } from "../context/LeagueContext.js";
import { ClubLink } from "../components/ClubLink.js";
import { usePlayerMap } from "../usePlayerMap.js";
import { HelpHint, PotHelp } from "../components/HelpHint.js";
import type { Player } from "../../core/players/types.js";
import type { StoredTeam } from "../../core/teams/clubs.js";
import { teamSlots, teamFormation } from "../../core/lineup/formations.js";
import { resolveXI } from "../../core/lineup/resolveXI.js";
import type { PowerRankingSnapshot } from "../../core/teams/powerRanking.js";
import { livePowerSnapshot } from "../livePowerSnapshot.js";
import { layoutSlots } from "../pitchLayout.js";
import { getRatingColor } from "../utils/ratingColor.js";
import { formatWeeklyWage, seasonYear } from "../format.js";
import { PlayerRatingsTooltip } from "../components/PlayerRatingsTooltip.js";
import { PotDisplay } from "../components/PotDisplay.js";
import { Flag } from "../components/Flag.js";
import { ClubCrest } from "../components/ClubCrest.js";
import { CompetitionSelect } from "../components/CompetitionSelect.js";
import { DivisionBadge } from "../components/DivisionBadge.js";
import { sortByPosThenOvr } from "./Roster.js";
import { shortName } from "../playerName.js";
import { competitionRegion } from "../../core/competitions.js";
import { americasTids, inRegion } from "../../core/americasClubs.js";
import {
  RegionSwitch, defaultRegion, worldHasAmericas, regionFilter, type RegionView,
} from "../components/RegionSwitch.js";
import { REGION_LABELS } from "../continents.js";

/**
 * Rows per page.
 *
 * This page ranks every club in the world, and this app's one known performance
 * failure is DOM weight rather than JavaScript — the /transfers freeze was
 * 10,684 elements at a 147ms JS render (see CLAUDE.md). Measured on the shipped
 * 884-club world one season in, the unpaged page rendered 12,242 elements and
 * 696 crest images down a 20,000px scroll, i.e. already past the size that
 * froze Transfers. Same size the two database pages settled on.
 */
export const POWER_RANKING_PAGE_SIZE = 100;

/** The stored snapshot immediately preceding `snapshot` within the same season, for rank-movement arrows. */
function previousSnapshot(
  history: PowerRankingSnapshot[],
  snapshot: PowerRankingSnapshot,
): PowerRankingSnapshot | null {
  let prev: PowerRankingSnapshot | null = null;
  for (const s of history) {
    if (s.season !== snapshot.season || s.matchday >= snapshot.matchday) continue;
    if (prev === null || s.matchday > prev.matchday) prev = s;
  }
  return prev;
}

export function PowerRankings() {
  const { league } = useLeague();
  const playerByPid = usePlayerMap(league?.players);
  const [expandedTid, setExpandedTid] = useState<number | null>(null);
  // null = untouched, so the page can open on the user's own division without
  // reaching for the league inside a useState initializer (it may still be
  // loading on the first render).
  const [compSel, setCompSel] = useState<number | "all" | null>(null);
  const [regionSel, setRegionSel] = useState<RegionView | null>(null);
  const [page, setPage] = useState(0);
  // -1 = the live "Current" view; otherwise an index into powerRankingHistory.
  const [viewIndex, setViewIndex] = useState(-1);

  const history = league?.powerRankingHistory ?? [];
  const isCurrent = viewIndex < 0 || viewIndex >= history.length;

  const snapshot = useMemo(() => {
    if (!league) return null;
    if (!isCurrent) return history[viewIndex];
    return livePowerSnapshot(
      league.teams,
      league.players,
      league.played,
      league.season,
      0,
    );
  }, [league, history, isCurrent, viewIndex]);

  if (!league || !snapshot) {
    return <p className="p-3">Loading...</p>;
  }

  const teamByTid = new Map(league.teams.map((t) => [t.tid, t]));

  // Open on your own division. Ranking 884 clubs on one list answers a question
  // nobody asked first — where you sit among the clubs you actually play is the
  // reading the page is for — and it keeps the default view to one division's
  // worth of rows. A spectator save has no club, so it opens on everything.
  const userTeam = teamByTid.get(league.meta.userTid);
  const compId: number | "all" = compSel ?? userTeam?.compId ?? "all";
  const setCompId = (next: number | "all") => {
    setCompSel(next);
    setPage(0);
  };

  // One continent at a time in a world with leagues on both, since the two
  // never meet in a club competition and a club's place among the clubs it
  // actually plays is the reading that needs no explaining. "Both" ranks the
  // world on one list, which is honest here in a way it would not be on a
  // trophy-weighted board: the Power score is engine strength z-scored against
  // ONE world-pooled baseline (engineStrength.ts, never a club's own league's
  // baseline) plus a form bonus scored against the strength gap to each
  // specific opponent, so neither half is scaled to a club's league. A world
  // with no league in the Americas shows everyone, as before.
  const view: RegionView | undefined = worldHasAmericas(league)
    ? (regionSel ?? defaultRegion(league))
    : undefined;
  const region = regionFilter(view);
  const americas = new Set(americasTids(league.teams, league.competitions));
  const inShownRegion = (tid: number) => region === undefined || inRegion(tid, region, americas);
  const regionCompetitions = region === undefined
    ? league.competitions
    : league.competitions.filter((c) => competitionRegion(c) === region);
  // A competition picked on the other continent falls back to all of this one.
  const shownCompId = compId !== "all" && regionCompetitions.some((c) => c.id === compId) ? compId : "all";
  const regionRows = snapshot.rows.filter((r) => inShownRegion(r.tid));
  const rows = regionRows.filter((r) => shownCompId === "all" || r.compId === shownCompId);

  // Rank movement vs the previous stored snapshot of the same season (the
  // live view compares against the season's latest snapshot). Ranks are
  // recomputed within the current competition filter so the arrows always
  // describe movement in the list actually being shown.
  const prev = isCurrent
    ? [...history].reverse().find((s) => s.season === league.season) ?? null
    : previousSnapshot(history, snapshot);
  const prevRankByTid = new Map<number, number>();
  if (prev) {
    prev.rows
      .filter((r) => inShownRegion(r.tid) && (shownCompId === "all" || r.compId === shownCompId))
      .forEach((r, i) => prevRankByTid.set(r.tid, i + 1));
  }

  const divisionRanks = new Map<number, number>();
  const divisionCounts = new Map<number, number>();
  for (const r of rows) {
    const next = (divisionCounts.get(r.compId) ?? 0) + 1;
    divisionCounts.set(r.compId, next);
    divisionRanks.set(r.tid, next);
  }

  // World rank = a club's position among every club in the world by Power
  // score. snapshot.rows is the full, globally-sorted list (before the
  // competition filter), so its index order is exactly that.
  const worldRankByTid = new Map<number, number>();
  // With one continent shown, "world" means that continent; on "Both" it is
  // the world again, which is what regionRows already holds.
  regionRows.forEach((r, i) => worldRankByTid.set(r.tid, i + 1));
  const worldTotal = regionRows.length;
  const rankScope = region === undefined ? "World" : REGION_LABELS[region];

  // When a single competition is selected, everyone shares a division, so the
  // "Div" badge just mirrors the # column — show each club's world rank there
  // instead, which is genuinely new information in that view.
  const showWorldRank = shownCompId !== "all";

  // Ranks, division counts and movement arrows are all computed over the whole
  // filtered list above; only the rendering is paged, so page 3 still says
  // "#247" rather than "#47". A filter change can leave the page past the end.
  const pageCount = Math.max(1, Math.ceil(rows.length / POWER_RANKING_PAGE_SIZE));
  const currentPage = Math.min(page, pageCount - 1);
  const pageStart = currentPage * POWER_RANKING_PAGE_SIZE;
  const shownRows = rows.slice(pageStart, pageStart + POWER_RANKING_PAGE_SIZE);

  // Newest first in the dropdown: seasons descending, matchdays descending
  // within a season. Values are indices into powerRankingHistory.
  const seasonsDesc = [...new Set(history.map((s) => s.season))].sort((a, b) => b - a);

  return (
    <div className="container-fluid p-3">
      <h4>Power Rankings</h4>
      <p className="text-muted small mb-3">
        Every club ranked by Power: how strong the match engine rates the side it would put out
        today, plus this season's form.
        {isCurrent && " Click a club to see its squad."}
      </p>
      <div className="mb-3 d-flex flex-wrap gap-2">
        <select
          className="form-select form-select-sm w-auto"
          aria-label="Snapshot"
          title="Look back at how the rankings stood earlier in this or any past season"
          value={isCurrent ? -1 : viewIndex}
          onChange={(e) => {
            setViewIndex(Number(e.target.value));
            setExpandedTid(null);
            setPage(0);
          }}
        >
          <option value={-1}>Current</option>
          {seasonsDesc.map((season) => (
            <optgroup key={season} label={String(seasonYear(season))}>
              {history
                .map((s, i) => ({ s, i }))
                .filter(({ s }) => s.season === season)
                .sort((a, b) => b.s.matchday - a.s.matchday)
                .map(({ s, i }) => (
                  <option key={i} value={i}>
                    Matchday {s.matchday}
                  </option>
                ))}
            </optgroup>
          ))}
        </select>
        {view && (
          <RegionSwitch
            value={view}
            onChange={(next) => {
              setRegionSel(next);
              setPage(0);
            }}
            includeBoth
          />
        )}
        <CompetitionSelect
          competitions={regionCompetitions}
          value={shownCompId}
          onChange={setCompId}
          allOption
        />
      </div>
      {!isCurrent && (
        <p className="text-muted small mb-2">
          Rankings as they stood after matchday {snapshot.matchday},{" "}
          {seasonYear(snapshot.season)}. Movement is relative to the previous snapshot of that
          season.
        </p>
      )}
      <table className="table table-striped table-sm">
        <thead>
          <tr>
            <th className="text-end">#</th>
            <th className="text-center" style={{ width: "3.5em" }}>
              Move
              <HelpHint>
                How many places the club has moved since the previous snapshot of this season.
              </HelpHint>
            </th>
            <th>Team</th>
            <th className="text-end">{showWorldRank ? rankScope : "Div"}</th>
            <th className="text-end">Record</th>
            <th className="text-end">GD</th>
            <th className="text-end">
              OVR
              <HelpHint>
                The squad's listed rating: the starting XI plus a weighted bench, injured players
                included. It's what the club looks like on paper.
              </HelpHint>
            </th>
            <th className="text-end">
              Power
              <HelpHint>
                What the match engine thinks of the XI the club would field today, put on the OVR
                scale so you can read it next to OVR. Injured and suspended players don't count,
                and anyone playing out of position counts for less. Form goes on top: a win over a
                strong side is worth more than one over a weak side, and goal difference counts
                too. The number in brackets is the form part.
              </HelpHint>
            </th>
            <th className="text-end">POT <PotHelp /></th>
          </tr>
        </thead>
        <tbody>
          {shownRows.map((r, i) => {
            const team = teamByTid.get(r.tid);
            if (!team) return null;
            const rank = pageStart + i + 1;
            const isUser = r.tid === league.meta.userTid;
            const isExpanded = isCurrent && expandedTid === r.tid;
            const prevRank = prevRankByTid.get(r.tid);
            const move = prevRank === undefined ? null : prevRank - rank;
            return (
              <Fragment key={r.tid}>
                <tr
                  className={isUser ? "team-highlight" : undefined}
                  style={isCurrent ? { cursor: "pointer" } : undefined}
                  onClick={
                    isCurrent
                      ? () => setExpandedTid(isExpanded ? null : r.tid)
                      : undefined
                  }
                >
                  <td className="text-end">{rank}</td>
                  <td className="text-center small">
                    {move !== null && move !== 0 && (
                      <span
                        className={move > 0 ? "text-success" : "text-danger"}
                        title={`${move > 0 ? "Up" : "Down"} ${Math.abs(move)} since the previous snapshot`}
                      >
                        {move > 0 ? "▲" : "▼"}
                        {Math.abs(move)}
                      </span>
                    )}
                    {move === 0 && <span className="text-muted">–</span>}
                  </td>
                  <td>
                    <span className="d-inline-flex align-items-center gap-1">
                      {isCurrent && (
                        <span className="text-muted" style={{ width: "1em", display: "inline-block" }}>
                          {isExpanded ? "▾" : "▸"}
                        </span>
                      )}
                      <ClubCrest tid={team.tid} colors={team.colors} />
                      <ClubLink tid={team.tid} season={snapshot.season} />
                    </span>
                  </td>
                  <td className="text-end">
                    {(() => {
                      if (showWorldRank) {
                        return (
                          <span
                            className="text-muted"
                            title={`${rankScope} rank ${worldRankByTid.get(r.tid)} of ${worldTotal} by Power score`}
                          >
                            #{worldRankByTid.get(r.tid)}
                          </span>
                        );
                      }
                      return (
                        <DivisionBadge
                          competitions={league.competitions}
                          compId={r.compId}
                          rank={divisionRanks.get(r.tid)}
                        />
                      );
                    })()}
                  </td>
                  <td className="text-end">
                    {r.played > 0 ? `${r.won}-${r.drawn}-${r.lost}` : "—"}
                  </td>
                  <td className="text-end">
                    {r.played > 0 ? (r.gd > 0 ? `+${r.gd}` : r.gd) : "—"}
                  </td>
                  <td className="text-end">{r.ovr}</td>
                  <td className="text-end">
                    <span className="fw-semibold">{Math.round(r.powerScore)}</span>
                    {r.played > 0 && Math.abs(r.performanceBonus) >= 0.5 && (
                      <span
                        className={
                          "small ms-1 " + (r.performanceBonus > 0 ? "text-success" : "text-danger")
                        }
                      >
                        ({r.performanceBonus > 0 ? "+" : ""}
                        {r.performanceBonus.toFixed(1)})
                      </span>
                    )}
                  </td>
                  <td className="text-end">{r.pot}</td>
                </tr>
                {isExpanded && (
                  <tr>
                    <td colSpan={2}></td>
                    <td colSpan={7}>
                      <RosterPreview
                        team={team}
                        roster={team.roster
                          .map((pid) => playerByPid.get(pid))
                          .filter((p): p is Player => p !== undefined)}
                        season={league.season}
                      />
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
      <Pagination
        page={currentPage}
        pageCount={pageCount}
        total={rows.length}
        pageSize={POWER_RANKING_PAGE_SIZE}
        onPage={setPage}
        noun="clubs"
      />
    </div>
  );
}

function RosterPreview({
  team,
  roster,
  season,
}: {
  team: StoredTeam;
  roster: Player[];
  season: number;
}) {
  if (roster.length === 0) {
    return <p className="text-muted mb-2">No players on roster.</p>;
  }
  const slots = teamSlots(team);
  const coords = layoutSlots(teamFormation(team));
  const xi = resolveXI(roster, slots, team.starters);
  const xiPids = new Set(xi.map((p) => p.pid));
  const bench = sortByPosThenOvr(roster.filter((p) => !xiPids.has(p.pid)));

  return (
    <div className="mb-2">
      <div className="pitch-field">
        <div className="pitch-goal pitch-goal--left" />
        <div className="pitch-goal pitch-goal--right" />
        {xi.map((p, i) => {
          const coord = coords[i];
          return (
            <div
              key={p.pid}
              className="pitch-slot"
              style={{ left: `${coord.x}%`, top: `${coord.y}%` }}
            >
              <PlayerRatingsTooltip player={p}>
                <span
                  className={"pitch-chip" + (p.pos === "GK" ? " pitch-chip--gk" : "")}
                  style={{ borderColor: getRatingColor(p.ovr), cursor: "default" }}
                >
                  <Link to={`/player/${p.pid}`} className="pitch-chip-name">
                    {shortName(p.name)}
                  </Link>
                  <span className="pitch-chip-ovr">{p.ovr}</span>
                </span>
              </PlayerRatingsTooltip>
            </div>
          );
        })}
      </div>
      {bench.length > 0 && (
        <>
          <h6 className="mt-3">Bench</h6>
          <table className="table table-sm mb-0">
            <thead>
              <tr>
                <th>Name</th>
                <th>Pos</th>
                <th className="text-end">Age</th>
                <th className="text-end">Ovr</th>
                <th className="text-end">Pot</th>
                <th className="text-end">Wage</th>
                <th className="text-end">Contract</th>
              </tr>
            </thead>
            <tbody>
              {bench.map((p) => (
                <tr key={p.pid}>
                  <td>
                    <PlayerRatingsTooltip player={p}>
                      <Link to={`/player/${p.pid}`}>{p.name}</Link>
                    </PlayerRatingsTooltip>{" "}
                    <Flag nationality={p.nationality} />
                  </td>
                  <td>{p.pos}</td>
                  <td className="text-end">{season - p.born}</td>
                  <td className="text-end">{p.ovr}</td>
                  <td className="text-end"><PotDisplay player={p} /></td>
                  <td className="text-end">{formatWeeklyWage(p.contract.salary)}</td>
                  <td className="text-end">
                    {p.contract.expiresSeason <= season
                      ? "Final year"
                      : `Through ${seasonYear(p.contract.expiresSeason)}`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </div>
  );
}
