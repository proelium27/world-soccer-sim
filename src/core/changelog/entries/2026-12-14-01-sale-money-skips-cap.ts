import type { ChangelogEntry } from "../types.js";

const entry: ChangelogEntry = {
  date: "2026-12-14",
  title: "Money from selling players no longer vanishes at your savings cap",
  items: [
    "If your club was close to its savings cap, selling a player could make you poorer: the fee came in and anything above the cap was simply deleted. That's fixed. Transfer fees, loan fees, sell-ons and add-ons from players you sold now always arrive in full, even when they take you past the cap.",
    "The cap never takes that money back later, either. Prize money, hype revenue and your season allocation still can't push you above the cap, but they no longer knock your sale money back down to it.",
    "This only changes your club. AI clubs handle their money exactly as before.",
  ],
};

export default entry;
