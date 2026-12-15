import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { makeLeague } from "../helpers/league.js";
import type { LeagueStore } from "../../src/core/leagueState.js";
import {
  drawClubWorldCup, playClubWorldCupStage, playClubWorldCupThrough, archiveClubWorldCup,
} from "../../src/core/clubWorldCup/clubWorldCup.js";

/**
 * Render harness for the Club World Cup page, same pattern as the Champions
 * Cups one: no DOM environment here, so a throw in the page only shows up as a
 * failure of a server render. No season is simmed; an edition is drawn and
 * played directly off a cached world.
 */
const leagueRef: { current: LeagueStore | null } = { current: null };

vi.mock("../../src/ui/context/LeagueContext.js", () => ({
  useLeague: () => ({ league: leagueRef.current, playClubWorldCupAction: () => {}, simming: false }),
}));

const { ClubWorldCupPage } = await import("../../src/ui/pages/ClubWorldCup.js");

function render(league: LeagueStore): string {
  leagueRef.current = league;
  return renderToStaticMarkup(createElement(MemoryRouter, null, createElement(ClubWorldCupPage)));
}

const base = makeLeague(0, 1);
const drawn = drawClubWorldCup({
  lid: base.lid, season: 3, competitions: base.competitions, teams: base.teams,
  players: base.players, cup: null, cupHistory: [],
})!;

describe("Club World Cup page render", () => {
  it("says when the first one is when there's none yet", () => {
    const html = render({ ...base, clubWorldCup: null, clubWorldCupHistory: [] });
    expect(html).toContain("empty-state");
    expect(html).toContain("No Club World Cup has been played yet");
  });

  it("says it's switched off when it is", () => {
    const html = render({ ...base, clubWorldCup: null, clubWorldCupHistory: [], clubWorldCupEnabled: false });
    expect(html).toContain("switched off");
  });

  it("renders a drawn edition with its groups and a stage button", () => {
    const html = render({ ...base, season: 3, phase: "offseason", clubWorldCup: drawn });
    expect(html).toContain("Group A");
    expect(html).toContain("Group H");
    expect(html).toContain("Play group matchday 1");
    expect(html).toContain("Who qualified");
  });

  it("renders part-way through and finished editions", () => {
    let partly = drawn;
    for (let i = 0; i < 4; i++) partly = playClubWorldCupStage(partly, base.teams, base.players, base.lid);
    expect(render({ ...base, season: 3, phase: "offseason", clubWorldCup: partly })).toContain("Play the quarter-finals");

    const done = archiveClubWorldCup(playClubWorldCupThrough(drawn, base.teams, base.players, base.lid), base.players);
    const html = render({ ...base, season: 4, clubWorldCup: null, clubWorldCupHistory: [done] });
    expect(html).toContain("Champions");
    expect(html).toContain("Roll of honour");
    expect(html).not.toContain("Play ");
  });
});
