import type { ChangelogEntry } from "../types.js";

const entry: ChangelogEntry = {
  date: "2026-12-19",
  title: "Power Rankings now rank clubs the way the match engine sees them",
  items: [
    "Power used to start from squad OVR. The match engine never looks at OVR, though. It plays the eleven a club actually puts out, in the positions they're actually playing, so a club could sit first in Power Rankings while the engine rated it well below that. Power now starts from the engine's own rating of that eleven, put on the OVR scale. Injured and suspended players don't count, and anyone out of position counts for less.",
    "OVR is still in its own column as the squad on paper. When the two disagree, Power is the better guide to where a club will finish.",
    "The Season Preview's top teams, the dashboard's power panel, the Clubs database and each club's season page all use the new number. Snapshots taken before this update keep their old scores.",
    "Matches play exactly as they did before. Only the rankings changed.",
  ],
};

export default entry;
