import { Fragment, useMemo, useState, type ReactNode } from "react";
import { useLeague } from "../context/LeagueContext.js";
import { HelpHint } from "../components/HelpHint.js";
import { ClubCrest } from "../components/ClubCrest.js";
import { ClubLink } from "../components/ClubLink.js";
import { EmptyState } from "../components/EmptyState.js";
import { PlayerRefLink } from "../components/PlayerRefLink.js";
import { seasonYear } from "../format.js";
import type { CupTie } from "../../core/cup/types.js";
import type { ClubWorldCup, ClubWorldCupEntrant } from "../../core/clubWorldCup/types.js";
import {
  cwcGroupTable, cwcRoundTies, cwcRoundName, cwcGroupName, cwcStageName, cwcStatLines,
  clubWorldCupPending, CWC_KO_ROUNDS, CWC_GROUP_MATCHDAYS,
} from "../../core/clubWorldCup/clubWorldCup.js";
import {
  CLUB_WORLD_CUP_NAME, CLUB_WORLD_CUP_REGION_PLACES, CLUB_WORLD_CUP_COUNTRY_CAP,
  CLUB_WORLD_CUP_CYCLE_SEASON, INTL_CYCLE_YEARS,
} from "../../core/constants.js";

/** Rows in the top scorers table. */
const TOP_SCORERS = 10;

function routeLabel(e: ClubWorldCupEntrant): string {
  switch (e.route) {
    case "continental-winner": {
      const comp = e.region === "americas" ? "Americas Cup" : "Continental Cup";
      return `${comp} winners ${(e.wonSeasons ?? []).map((s) => seasonYear(s)).join(", ")}`;
    }
    case "ranking": return `Club ranking (${e.points} pts)`;
    case "squad-strength": return "Squad strength";
  }
}

/** The next season whose summer holds one, from `season` on. */
function nextEditionSeason(season: number): number {
  let s = season;
  while (s % INTL_CYCLE_YEARS !== CLUB_WORLD_CUP_CYCLE_SEASON) s++;
  return s;
}

export function ClubWorldCupPage() {
  const { league, playClubWorldCupAction, simming } = useLeague();
  const [seasonSel, setSeasonSel] = useState<number | null>(null);

  const editions = useMemo<ClubWorldCup[]>(() => {
    if (!league) return [];
    const live = league.clubWorldCup ? [league.clubWorldCup] : [];
    return [...live, ...(league.clubWorldCupHistory ?? [])].sort((a, b) => b.season - a.season);
  }, [league]);

  if (!league) return <p className="p-3">Loading...</p>;

  const userTid = league.meta.userTid;
  const off = league.clubWorldCupEnabled === false;

  const intro = (
    <HelpHint>
      Every four years, in the summer between the confederation cups and the World Cup, the best
      32 clubs in the world meet in one tournament. {CLUB_WORLD_CUP_REGION_PLACES.europe} places go
      to Europe and {CLUB_WORLD_CUP_REGION_PLACES.americas} to the Americas. Every Continental Cup
      and Americas Cup winner from the last four seasons is in, and the rest of the places go on a
      club ranking built from those same competitions over the same four seasons. No country gets
      more than {CLUB_WORLD_CUP_COUNTRY_CAP} clubs, unless more of its clubs won their continent.
      It&apos;s eight groups of four, everyone plays each other once, and the top two go through to
      a Round of 16. Every game is at a neutral ground, and a level knockout game goes to extra time
      and then penalties. There&apos;s no prize money and nothing carries over: injuries and cards
      stay at the tournament.
    </HelpHint>
  );

  if (editions.length === 0) {
    const next = nextEditionSeason(league.season);
    return (
      <div className="container-fluid p-3">
        <h4>{CLUB_WORLD_CUP_NAME}{intro}</h4>
        <EmptyState headline={off ? "The Club World Cup is switched off in this save." : "No Club World Cup has been played yet."}>
          {off ? (
            <p>You can switch it back on in Sandbox Tools, under Cup Formats.</p>
          ) : (
            <p>
              The next one is played in the summer after the {seasonYear(next)} season, once the club
              season is over.
            </p>
          )}
        </EmptyState>
      </div>
    );
  }

  const seasons = editions.map((e) => e.season);
  const season = seasonSel !== null && seasons.includes(seasonSel) ? seasonSel : seasons[0];
  const cwc = editions.find((e) => e.season === season)!;
  const pending = clubWorldCupPending(cwc, league.season) && league.phase === "offseason";

  const teamColors = (tid: number): [string, string] =>
    league.teams.find((t) => t.tid === tid)?.colors ?? ["#888888", "#888888"];
  const teamCell = (tid: number, isWinner = false): ReactNode => (
    <span className={`cup-team${isWinner ? " cup-team-winner" : ""}${tid === userTid ? " cup-team-user" : ""}`}>
      <ClubCrest tid={tid} colors={teamColors(tid)} size={16} />
      <span className="cup-team-name"><ClubLink tid={tid} season={cwc.season} /></span>
    </span>
  );

  const groupsDone = cwc.stagesPlayed >= CWC_GROUP_MATCHDAYS;
  const userEntrant = cwc.entrants.find((e) => e.tid === userTid);

  const renderTie = (tie: CupTie | null, pair: [number, number] | null) => {
    if (!tie && !pair) return <div className="cup-tie-tbd">To be decided</div>;
    if (!tie) {
      return (
        <>
          <div className="cup-tie-row">{teamCell(pair![0])}</div>
          <div className="cup-tie-row">{teamCell(pair![1])}</div>
        </>
      );
    }
    const rowClass = (tid: number) => `cup-tie-row ${tie.winner === tid ? "cup-tie-row--won" : "cup-tie-row--out"}`;
    return (
      <>
        <div className={rowClass(tie.home)}>
          {teamCell(tie.home, tie.winner === tie.home)}
          <span className="cup-tie-score">{tie.homeGoals}</span>
        </div>
        <div className={rowClass(tie.away)}>
          {teamCell(tie.away, tie.winner === tie.away)}
          <span className="cup-tie-score">{tie.awayGoals}</span>
        </div>
        {(tie.wentToExtraTime || tie.wentToPens) && (
          <div className="cup-tie-note">
            {tie.wentToPens ? `${tie.homePens}–${tie.awayPens} on pens` : "after extra time"}
          </div>
        )}
      </>
    );
  };

  // The R16 pairings are known once the groups are done, before anyone kicks a
  // ball in that round; later rounds fill in from the ties above.
  const pairsFor = (round: number): ([number, number] | null)[] => {
    const count = 2 ** (CWC_KO_ROUNDS - 1 - round);
    const out: ([number, number] | null)[] = Array.from({ length: count }, () => null);
    if (round === 0 && groupsDone) {
      const tables = cwc.groups.map((_, g) => cwcGroupTable(cwc, g));
      const pairs: [number, number][] = [[0, 1], [2, 3], [4, 5], [6, 7], [1, 0], [3, 2], [5, 4], [7, 6]];
      pairs.forEach(([w, r], i) => { out[i] = [tables[w][0].tid, tables[r][1].tid]; });
    } else if (round > 0) {
      const prev = cwcRoundTies(cwc, round - 1);
      for (let i = 0; i < count; i++) {
        if (prev[2 * i] && prev[2 * i + 1]) out[i] = [prev[2 * i].winner, prev[2 * i + 1].winner];
      }
    }
    return out;
  };

  const scorers = cwcStatLines(cwc, league.players).filter((l) => l.goals > 0).slice(0, TOP_SCORERS);

  // Roll of honour across every edition.
  const titles = new Map<number, number[]>();
  for (const e of editions) {
    if (e.championTid !== null) titles.set(e.championTid, [...(titles.get(e.championTid) ?? []), e.season]);
  }
  const roll = [...titles.entries()].sort((a, b) => b[1].length - a[1].length || Math.min(...a[1]) - Math.min(...b[1]));

  return (
    <div className="container-fluid p-3">
      <h4>{CLUB_WORLD_CUP_NAME}{intro}</h4>

      <div className="mb-3 d-flex gap-2 flex-wrap align-items-center">
        <select
          className="form-select form-select-sm"
          style={{ width: "auto" }}
          value={season}
          onChange={(e) => setSeasonSel(Number(e.target.value))}
          aria-label="Edition"
        >
          {seasons.map((s) => <option key={s} value={s}>Summer after {seasonYear(s)}</option>)}
        </select>
        {pending && (
          <>
            <button className="btn btn-primary btn-sm" disabled={simming} onClick={() => void playClubWorldCupAction("stage")}>
              Play {cwcStageName(cwc.stagesPlayed)}
            </button>
            <button className="btn btn-outline-secondary btn-sm" disabled={simming} onClick={() => void playClubWorldCupAction("through")}>
              Play the rest
            </button>
          </>
        )}
      </div>

      {cwc.championTid !== null ? (
        <div className="cup-champion-banner mb-3">
          <span className="cup-champion-label">Champions</span>{" "}
          <ClubCrest tid={cwc.championTid} colors={teamColors(cwc.championTid)} size={22} />{" "}
          <strong><ClubLink tid={cwc.championTid} season={cwc.season} /></strong>
        </div>
      ) : userEntrant ? (
        <p className="text-muted small mb-3">
          Your club is in it. It plays with the lineup and tactics you have set, so change them on
          the Roster page between rounds if you want to.
        </p>
      ) : null}

      <div className="cup-league-phase mb-4">
        <div className="cup-round-title">Group stage</div>
        <p className="text-muted small mb-2">
          {cwc.stagesPlayed > 0
            ? "The top two in each group go through to the Round of 16."
            : "The draw is set. Each group plays a single round robin over three matchdays."}
        </p>
        <div className="row g-3">
          {cwc.groups.map((_, gi) => {
            const table = cwcGroupTable(cwc, gi);
            const fixtures = cwc.matches.filter((m) => m.group === gi);
            return (
              <div className="col-12 col-md-6" key={gi}>
                <div className="small fw-semibold mb-1">{cwcGroupName(gi)}</div>
                <table className="table table-sm cup-lp-table cwc-fixed-table mb-1">
                  <thead>
                    <tr>
                      <th>Club</th>
                      <th className="text-end cwc-num-col">P</th>
                      <th className="text-end cwc-num-col">GD</th>
                      <th className="text-end cwc-num-col">Pts</th>
                    </tr>
                  </thead>
                  <tbody>
                    {table.map((r, i) => (
                      <tr
                        key={r.tid}
                        className={`${cwc.stagesPlayed > 0 && i < 2 ? "cup-lp-direct" : "cup-lp-out"}${r.tid === userTid ? " cup-lp-user" : ""}`}
                      >
                        <td>{teamCell(r.tid)}</td>
                        <td className="text-end">{r.played}</td>
                        <td className="text-end">{r.gd > 0 ? `+${r.gd}` : r.gd}</td>
                        <td className="text-end fw-bold">{r.points}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {/* Every group game by matchday, played or not: the score once
                    it's in, a "v" before then. Your club's games are shaded. */}
                <table className="table table-sm cwc-fixed-table cwc-fixtures mb-0">
                  {/* Fixed layout sizes columns off the first row, which is the
                      colspan matchday label, so the widths are set here. */}
                  <colgroup>
                    <col />
                    <col className="cwc-fixture-score-col" />
                    <col />
                  </colgroup>
                  <tbody>
                    {[0, 1, 2].map((md) => (
                      <Fragment key={md}>
                        <tr className="cwc-fixtures-md">
                          <th colSpan={3} scope="colgroup">Matchday {md + 1}</th>
                        </tr>
                        {fixtures.filter((m) => m.matchday === md).map((m) => (
                          <tr
                            key={`${m.home}-${m.away}`}
                            className={m.home === userTid || m.away === userTid ? "team-highlight" : undefined}
                          >
                            <td className="cwc-fixture-home">{teamCell(m.home)}</td>
                            <td className="cwc-fixture-score stat-num">
                              {m.played ? `${m.homeGoals}–${m.awayGoals}` : <span className="text-muted">v</span>}
                            </td>
                            <td>{teamCell(m.away)}</td>
                          </tr>
                        ))}
                      </Fragment>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          })}
        </div>
      </div>

      <div className="cup-bracket cup-bracket--tree mb-4">
        {Array.from({ length: CWC_KO_ROUNDS }, (_, round) => {
          const ties = cwcRoundTies(cwc, round);
          const pairs = pairsFor(round);
          const isFinal = round === CWC_KO_ROUNDS - 1;
          return (
            <div className={`cup-round${round > 0 ? " cup-round--linked" : ""}`} key={round}>
              <div className="cup-round-title">
                <span>{cwcRoundName(round)}</span>
                <span className="cup-round-count">{pairs.length}</span>
              </div>
              <div className="cup-round-body">
                {pairs.map((pair, i) => (
                  <div className="cup-slot" key={i} style={{ gridRow: `span ${2 ** round}` }}>
                    <div className={`cup-tie${isFinal ? " cup-tie--final" : ""}`}>
                      {renderTie(ties[i] ?? null, pair)}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>

      <div className="row g-4">
        <div className="col-12 col-xl-7">
          <h5>Who qualified</h5>
          <div className="table-responsive">
            <table className="table table-sm cwc-fixed-table">
              <thead>
                <tr>
                  <th className="text-end cwc-num-col">Seed</th>
                  <th className="cwc-club-col">Club</th>
                  {/* On a phone, Country goes and How moves under the club's name,
                      so the name keeps enough width to read. */}
                  <th className="d-none d-md-table-cell cwc-country-col">Country</th>
                  <th className="d-none d-md-table-cell">How</th>
                  <th className="cwc-finish-col">Finish</th>
                </tr>
              </thead>
              <tbody>
                {cwc.entrants.map((e) => (
                  <tr key={e.tid} className={e.tid === userTid ? "team-highlight" : undefined}>
                    <td className="text-end stat-num">{e.seed}</td>
                    <td>
                      {teamCell(e.tid, cwc.championTid === e.tid)}
                      <div className="small text-muted d-md-none">{routeLabel(e)}</div>
                    </td>
                    <td className="small d-none d-md-table-cell">{e.country}</td>
                    <td className="small text-muted d-none d-md-table-cell">{routeLabel(e)}</td>
                    <td className="small">{finishOf(cwc, e.tid)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        <div className="col-12 col-xl-5">
          <h5>Top scorers</h5>
          {scorers.length === 0 ? (
            <p className="text-muted small">Nobody has scored yet.</p>
          ) : (
            <table className="table table-sm">
              <thead>
                <tr><th>Player</th><th>Club</th><th className="text-end">G</th><th className="text-end">A</th><th className="text-end">Apps</th></tr>
              </thead>
              <tbody>
                {scorers.map((l) => (
                  <tr key={l.pid}>
                    <td><PlayerRefLink pid={l.pid} fallback={l.name} /></td>
                    <td><ClubLink tid={l.tid} season={cwc.season} variant="abbrev" /></td>
                    <td className="text-end stat-num">{l.goals}</td>
                    <td className="text-end stat-num">{l.assists}</td>
                    <td className="text-end stat-num">{l.appearances}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          <h5 className="mt-4">Roll of honour</h5>
          {roll.length === 0 ? (
            <p className="text-muted small">Nobody has won it yet.</p>
          ) : (
            <table className="table table-sm">
              <thead><tr><th>Club</th><th className="text-end">Titles</th><th>Won</th></tr></thead>
              <tbody>
                {roll.map(([tid, won]) => (
                  <tr key={tid}>
                    <td>{teamCell(tid)}</td>
                    <td className="text-end stat-num">{won.length}</td>
                    <td className="small">{won.map((s) => seasonYear(s)).join(", ")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {off && (
        <p className="text-muted small">The Club World Cup is switched off, so no more will be drawn.</p>
      )}
    </div>
  );
}

function finishOf(cwc: ClubWorldCup, tid: number): string {
  if (cwc.championTid === tid) return "Winners";
  const ties = cwc.ties.filter((t) => t.home === tid || t.away === tid);
  if (ties.length === 0) return cwc.stagesPlayed >= CWC_GROUP_MATCHDAYS ? "Group stage" : "";
  const last = ties[ties.length - 1];
  if (last.winner === tid) return "";
  return last.round === CWC_KO_ROUNDS - 1 ? "Runners-up" : cwcRoundName(last.round);
}
