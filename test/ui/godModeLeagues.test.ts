import { describe, expect, it } from "vitest";
import { divisionsOf, worldCompetitions } from "../../src/core/competitions.js";
import { leagueSpecFromDivisions } from "../../src/core/worldEdit.js";
import { rolloverLines } from "../../src/ui/pages/GodModeLeagues.js";

const england = divisionsOf(worldCompetitions(), "England");
const counts = england.map((d) => d.teamCount ?? 20);
const weaker = { ...leagueSpecFromDivisions(england), strengthOffset: 2 };

describe("rolloverLines for a strength edit", () => {
  it("quotes the new places when they're fixed", () => {
    const lines = rolloverLines(england, counts, weaker, true, false);
    expect(lines).toContain("It sends 2 to the Continental Cup, not 4.");
    expect(lines.at(-1)).toBe("Set the places above if you'd rather keep them.");
  });

  it("says Cup places follow the coefficient when they're earned", () => {
    const lines = rolloverLines(england, counts, weaker, true, true);
    expect(lines.some((l) => l.startsWith("Continental Cup places go by coefficient"))).toBe(true);
    expect(lines.some((l) => l.includes("2 fewer places into the pot"))).toBe(true);
    expect(lines.some((l) => l.startsWith("It sends 2 to the Continental Cup"))).toBe(false);
  });

  it("doesn't promise your club won't fold when nothing folds", () => {
    expect(rolloverLines(england, counts, weaker, true, false).some((l) => l.startsWith("Your club never folds")))
      .toBe(false);
  });
});
