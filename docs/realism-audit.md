# Realism audit: sim vs real football (team results, top scorers, awards)

*Measured 2026-12-19 on `main` @ `a12a873`. Measurement only: no game code changed.*

## The question

You reported three things that feel wrong:

1. You build the best squad in the Power Rankings and still get relegated.
2. A random ~70-OVR striker outscores the great finisher and wins the Golden Boot.
3. Player of the Season (POTS) winners miss Team of the Season (TOTS), and bad players make the team.

This compares the sim with the Big 5 leagues (England, Spain, Italy, Germany, France) from 2015-16 to 2024-25.

## How it was measured

- **Sim:** full worlds with every club AI-managed (a spectator save, so there's no rotting user club to filter out). 4 seeds × 15 seasons. The "Big 5" rows use only the sim's English, Spanish, Italian, German and French top flights: **300 league-seasons**. The "all" figures (every top flight, 960 league-seasons) are in `docs/realism-audit-data/pooled-ai-4seeds.txt` and tell the same story.
- **"Best squad"** means the club's Power Rankings squad number (`computeTeamRating`, the depth-weighted squad OVR), taken before a ball is kicked each season. **"Engine strength"** means the five match composites the engine actually plays with.
- **Real world:** mostly my own knowledge, because the facts are well known (champions, Golden Boot winners and their clubs, PFA Teams of the Year). Rows marked *(memory)* come from recall and could be slightly off. Rows marked *(web)* came from a search on the day. Where the real figure involves judgement (for example who the "pre-season favourite" was), I say so.
- **Scripts (all in `scripts/`):**
  - `realismAudit.ts` writes the raw rows.
  - `realismAuditPool.ts` pools them.
  - `realismParityProbe.ts` splits each club's yearly squad change by cause.
  - `realismStackProbe.ts` builds superteams by hand and prices them in the engine.
  - `realismCeilingProbe.ts` gives the engine's points as a function of how far clear a club is.

  Outputs are in `docs/realism-audit-data/`.

## Side by side (Big 5 top flights)

| | Sim | Real Big 5, 2015-16 to 2024-25 |
|---|---|---|
| **TEAMS** | | |
| Best squad (Power #1) wins the league | **23%** | ~65% for the pre-season favourite (33 of 50, my judgement of the betting favourite) *(memory)* |
| ...in seasons 1-3 of a save / seasons 13-15 | 30% / **13%** | |
| Best squad's average finish | 4.5th (31% finish outside the top 5) | ~1.5th *(memory)* |
| Different champions per league per 10 seasons | **6.4** | **3.2** (EPL 4, La Liga 3, Serie A 4, Bundesliga 2, Ligue 1 3) *(memory)* |
| Most successful club's share of titles | 32% | 66% (City 6, Barça 5, Juve 5, Bayern 9, PSG 8) *(memory)* |
| A top-4 squad finishes in the bottom half | **16%** | ~2% (Chelsea 15-16 and 22-23, Man Utd and Spurs 24-25) *(memory)* |
| A top-3 squad is relegated | 0.9% (8 of 900) | 0 of 150 *(memory)* |
| Squad rank vs final position (rank correlation, 1 = perfect) | 0.62 overall; **0.78 → 0.55** from seasons 1-3 to 13-15 | wage bill vs points r ≈ 0.89 (EPL 2023-24) *(web)*; wages explain ~90% of position over the long run (Soccernomics) *(web)* |
| Champion's points (per 38 games) | **77** | **~90** *(memory)* |
| Last place's points (per 38) | 27 | ~21 *(memory)* |
| **TOP SCORERS** | | |
| Golden Boot winner's goals | 31.6 | 28.9 *(memory)* |
| ...share of all league goals | 3.0% | ~2.8% *(memory)* |
| Winner's club finishes top 3 | **45%** | **~82%** (41 of 50) *(memory)* |
| Winner's club wins the league | 21% | 50% *(memory)* |
| Winner's club finishes in the bottom half | **15%** | ~2% (1 of 50, Füllkrug's shared 2022-23 award) *(memory)* |
| Winner is his league's best striker by rating | **17%** (median: 5th-best) | most years; exceptions like Quagliarella, Dovbyk and Retegui are notable because they're rare (judgement) |
| League's best striker (by OVR) scores | 22.7 goals | elite strikers average ~27-32 (Lewandowski, Kane, Haaland, Mbappé, Immobile) *(memory)* |
| **AWARDS** | | |
| POTS is in TOTS | **100%** (already fixed) | 100% (PFA) |
| POTS is a striker | **94%** | 1 of 10 PFA winners (Haaland). The others: 4 wingers, 3 midfielders, 2 centre-backs *(memory)* |
| POTS's club finishes top 3 | 51% | nearly always *(memory)* |
| TOTS players from bottom-half clubs | **21%** (89% of XIs have at least one) | near zero; e.g. all 11 of the 2016-17 PFA XI came from top-7 clubs *(web)* |
| TOTS players from the champion | 1.9 per XI | usually 3-5 per XI *(memory)* |
| TOTS players below their position's median OVR | 5.9% (0.8% in the bottom quarter) | n/a |
| Golden Boot winner is in TOTS | 75% | nearly always *(memory)* |
| World Team of the Year from champion clubs | 81 of 110 (2 from bottom-half clubs) | real World XIs come from top clubs too |

### What the table says, in plain terms

- **Teams.** Leagues are far too even at the top, and they get more even every season you play. By season 13-15 the five best squads in a league sit within **1.4 OVR** of each other. "Best by Power Rankings" then means 0.5 OVR better than second, and that buys almost nothing. Relegating a top-3 squad is rare (about 1 in 100 club-seasons). Over a 75-100 season save, though, a top-4 squad finishing in the bottom half 16% of the time means you'll see it repeatedly.
- **Top scorers.** Goal totals and goal share are realistic. *Who* wins is the problem. A league's best striker expects ~23 goals and it takes ~31 to win, so the boot goes to whichever of ~35 decent strikers runs hot.
- **Awards.** POTS-in-TOTS is fixed (100%). "Really bad players" is mostly **not** true in OVR terms: only 0.8% of TOTS places go to bottom-quarter players at their position. What *is* off is that **one in five TOTS places goes to a player at a bottom-half club**, and POTS is a striker award 94% of the time.

## Top causes, ranked by how far off they are

### 1. Leagues flatten every season, so the best squad isn't really better (the biggest gap)

**What happens.** Measured on 4 seeds, Big 5 top flights:

| Seasons | Best-to-worst squad gap | #1 to #5 gap | Best squad wins | Rank correlation |
|---|---|---|---|---|
| 1-3 | 15.5 OVR | 3.4 OVR | 30% | 0.78 |
| 13-15 | 8.8 OVR | 1.4 OVR | 13% | 0.55 |

The engine's own spread shrinks in step. The raw composite standard deviation that each league is divided by falls from 0.052 to 0.023 in 10 seasons (−56%, `parity-seed1.txt`).

The shape is also wrong: **power skew goes from −0.08 to −0.94**. A league spreads out because it has a few weak clubs (promoted sides), not because it has superclubs. Real leagues are the other way round.

**Producer (tagged, not inferred):** `realismParityProbe.ts` splits each club's change in squad power from one pre-season to the next (OVR points per club-season, seed 1, 10 seasons, Big 5):

| League third (by squad) | Aging/progression | Net transfers (in + out) | Youth | Total |
|---|---|---|---|---|
| Top | **−0.93** | +0.91 | −0.61 | −0.62 |
| Middle | −0.59 | **+1.19** | −0.93 | −0.33 |
| Bottom | **−0.14** | +0.47 | −1.25 | −0.92 |

- **Aging and progression pull the top down hardest.** Top clubs lose ~0.8 OVR a year more than bottom clubs from development alone. That is the anti-inflation design doing its job: `growthDamping` scales only positive growth and damps it harder from `GROWTH_DAMPING_START` (76 OVR, `src/core/constants.ts:1631`) upward (`docs/ledger/core-invariants.md`, "Anti-inflation is a fragile equilibrium"). Elite squads regress toward the middle.
- **The market doesn't push back.** Mid-table clubs gain *more* from transfers than the top clubs do (+1.19 vs +0.91), and they have *more money*. Mean budget is £167M for the middle third vs £153M for the top third. Nothing in the AI market keeps a big club big. The bottom is held down only because relegation swaps in weaker promoted clubs.

**Why it turns into upsets (the z-score amplifier).** Each league's composites are z-normalized within that league: `src/core/league/normalize.ts:33`, `0.5 + NORMALIZE_K * z`, with `NORMALIZE_K = 0.08` at `src/core/constants.ts:703`. As the league's spread shrinks, the same injury, substitution or winter signing becomes a bigger z-score swing, because the recompute at `src/core/league/composites.ts` (`recompute` → `normalizeWith(stats, …)`) divides by the now-small league sd. That's why even the *engine's own* pre-season composites predict the table less well over time: rank correlation 0.80 → 0.63. And Power (raw listed OVR) agrees with the engine's ranking less and less: 0.96 → 0.74.

**Engine ceiling (not the problem by itself).** `realismCeilingProbe.ts` shows the engine *can* produce real champions. A club 2 sd clear expects 81 points, 3 sd clear expects 92. The sim's top club sits only **1.1 to 1.45 sd** clear (~70-74 expected points), so it never gets there. That's a world-composition problem, not an engine-cap problem.

**What about stacking OVR regardless of position?** Ruled out (`stack-probe.txt`). A squad of the league's 25 highest-OVR players, with positions ignored, plays as well as a balanced one (77.6 vs 78.7 expected points). The lineup picker seats them sensibly. Even that superteam, 5 OVR clear of anyone, expects only ~77 points. Each league's z-scaling is the reason.

**Rare extra:** 3 of the 8 top-3 relegations were clubs on a hidden "season from hell" (`TEAM_SEASON_FORM_PROB = 0.015`, `TEAM_SEASON_FORM_DELTA = 0.12`, `src/core/constants.ts:743`, applied in `src/core/simThrough.ts:372`). That's 1.5% of club-seasons, so a long save will hit your club with one now and then.

**Fix options:**

| Option | What it does | Risk | Effort |
|---|---|---|---|
| **A. Give clubs a lasting "stature" the AI market defends** (recommended direction) | Each club gets a target squad level from its stature (like `academyBase`, but for the senior squad). Big clubs keep buying to it and their money tracks it (revenue tied to stature and finish). | Touches AI market volume and money, so it lands on the weak-league solvency tripwire. Needs `weakLeaguesAudit` (20 × 4, both sides) + `marketRealismAudit` + `slotChurnAudit`. Shifts the RNG stream through the market (expected; dynasty audit, not a hash check). | High (several days, 1-2 tuning rounds) |
| **B. Stop the z-score amplifier** | Floor each league's normalizing sd at a fixed value (or at its generation-time spread) so a flattening league can't blow up in-season noise. | Every league result moves. M1 table-spread gate, cups and internationals (shared pools) need re-checking. No new rng draws, so no stream-order break, but scorelines change (rebase the touchStats hash). Dynasty audit for the ladder. | Low-medium |
| **C. Show the engine's strength in Power Rankings** | Rank on the composites the engine plays, plus injuries, instead of listed OVR. Doesn't make the game more realistic; makes the ranking honest about who will win. | UI/derivation only, zero sim risk. | Low |

Don't touch progression damping to fix this. It's the anti-inflation equilibrium, and the ledger documents how fragile it is.

### 2. Top scorers: individual finishing barely moves goals, so the Golden Boot is a lottery among good strikers

**What happens.** An 85+ OVR striker averages 23 goals per 38 games; a ≤72 one averages 11 (`pooled-ai-4seeds.txt`). Fine on average. But the winner needs ~31, so it goes to whoever of ~35 regular strikers has the luckiest season:

- The league's best striker by OVR wins it only **17%** of the time.
- The median winner is the 5th-best striker.
- 17% of winners are below the league's median striker.
- The winner's club finishes in the bottom half 15% of the time (real: ~2%).

**Producer, with code:**

- **Who takes the shot.** `pickShooter` (`src/engine/attribution.ts:287`) weights each player by `slot weight × (shooting + 10)^2` (exponent `ATTRIBUTION_RATING_EXPONENT = 2`, `src/engine/constants.ts:71`). A 90-shooting striker takes only (100/80)² ≈ 1.56× the shots of a 70-shooting one in the same slot. Real elite strikers take nearly 2× the shots *and* convert about twice as often.
- **Whether it goes in.** `finisherAdj` (`src/engine/matchSim.ts:284`) adds `SHOOTER_FINISH_WEIGHT (0.3) × (his shooting − team average) / 100`. Being 20 points better than your teammates adds 0.06 to finishing, a few percent on conversion.
- **Stars aren't on the best teams.** Striker OVR vs his team's goals correlates only 0.43 in the sim, so stars spread out across clubs (cause 1 again) instead of clustering at the champion.

**Fix options:**

| Option | What it does | Risk | Effort |
|---|---|---|---|
| **A. A separate, steeper exponent for the shooter draw** (e.g. 3-4, leaving tackles/assists at 2) | Concentrates shots on good finishers. | Same number of rng draws (no stream-order break), but scorelines move: rebase the touchStats hash. The ledger measured top scorer 24 → 30 at exponent 3, so the M3 top-scorer gate (18-36) needs watching. Goals per game barely move. No solvency risk. | Low (constant + gate check) |
| **B. Raise `SHOOTER_FINISH_WEIGHT`** (0.3 → ~0.6) | Good finishers convert more. It's centred on the team average, so league scoring stays flat. | Same as A, plus the shot-zone conversion gates. | Low |
| **C. Fix cause 1** | Stars end up at top clubs, so top clubs' strikers top-score. | See cause 1. | (part of cause 1) |

A + B together is the cheap fix for "the great striker should win the Golden Boot". C is what makes the winner come from a top club.

### 3. Awards ignore team success, and POTS is a striker award

**What happens.**

- 21% of TOTS places go to bottom-half clubs (real: ~0).
- Only 1.9 per XI come from the champion (real: 3-5).
- POTS is a striker 94% of the time (real PFA: 1 in 10).
- POTS's club finishes top 3 only 51% of the time.

The *world* awards, which do pay for a title, look realistic: 81 of 110 World XI places came from champions.

**Producer, with code:** `potyScore` (`src/core/awards.ts:152`) is `avgRating + goals × weight + assists × weight + OVR bonus`, with no term for how the club did. `totsScore` adds per-game defending and save %. With goals worth 0.08 each for forwards (`POTY_GOAL_WEIGHT`, `src/core/constants.ts:3620`), a 30-goal striker gets +2.4 while an elite centre-back gets about +0.4 from his few goals. Average match rating only spreads about ±1 between players, so goals decide POTS. The ledger already notes the Ballon d'Or is "structurally a striker award" for the same reason. The world awards add `WORLD_AWARD_LEAGUE_TITLE_BONUS` (0.8, `src/core/constants.ts:4034`), which is why they look right and the league awards don't.

**About "really bad players make TOTY":** not supported in OVR terms. TOTS members average the 83rd percentile at their position, and 0.8% are in the bottom quarter. World XI members are a median 6th-best at their position worldwide. What reads as "bad" is (a) players from bad clubs and (b) modest-OVR strikers riding a lucky goal season into POTS (POTS winners are only at the 76th OVR percentile league-wide in the Big 5).

**Fix options:**

| Option | What it does | Risk | Effort |
|---|---|---|---|
| **A. Add a club-finish term to the league awards**, like the world awards' title bonus (e.g. scaled by league position per game) | Pulls TOTS and POTS toward the top clubs. | TOTS feeds protected stars, which gate the AI market, so the world diverges from the next season on (inherent, documented in `awards.ts`). Needs a `marketRealismAudit`. No solvency risk expected. | Low |
| **B. Cut the POTS goal weights, or price goals per position against the league average** | POTS stops being a top-scorer award. | Same RNG note as A. The ledger records one per-position normalization (world awards) built and reverted, so read `match-stats-awards.md` §"Normalizing the production term" first. | Medium |
| **C. Two strikers and one winger in the TOTS shape** | Golden Boot-in-XI goes 75% → ~90% (ledger, 2026-09-13). | Same RNG note. History is not recomputed. Left as a user call in the ledger. | Low |

### 4. Smaller: the "user club" code path is not the cause

`MODE=user` hands the world's #1 squad to `meta.userTid` for each season's play. That exercises everything that skips the user in-season: no winter market, no formation refresh. Over 10 seasons (seed 1, `pooled-user-seed1.txt`), that club finished **1, 1, 3, 5, 1, 14, 4, 7, 2, 1**: 4 titles, average 3.9th.

For comparison, the world's #1 squad under the AI across all 4 seeds (60 seasons) won 18 titles (30%), averaged 4.2nd, finished in the bottom half 9 times (15%) and was never relegated. Its finishes include 15th and 17th.

The user path isn't measurably worse. **The best squad in the world finishes in the bottom half about one season in seven no matter who runs it.** That is cause 1 as you'd experience it. Over a long save it comes up often, and with a bad run of injuries or a "season from hell" it gets close to relegation.

(Your own lineup and tactics choices aren't modelled here. The stacked-squad probe shows that picking players by OVR regardless of position doesn't cost anything by itself.)

## What I'd pick (for you to decide)

1. **Cheap and visible:** cause 2A + 2B (Golden Boot goes to the great striker more often) and cause 3A (TOTS and POTS favour winning clubs). Both are constant changes with one gate each and no solvency exposure.
2. **The real fix for "best team gets relegated":** cause 1A (club stature the AI market defends) and/or 1B (sd floor). 1B is cheaper, but on its own it only stops the noise getting worse. It doesn't bring back superclubs. 1A is the one that makes a decade look like real football (3 champions, one dominant club), and it's a market + finance change, so it needs the full dynasty audit set.
3. **Zero-risk quick win:** 1C. Make Power Rankings reflect engine strength so "best squad" means what the engine thinks.

## Caveats

- 4 seeds × 15 seasons. Real saves run 75-100 seasons, and the flattening trend had not levelled off by season 15. Late-save numbers are likely worse than the pooled ones here.
- Real-world numbers marked *(memory)* weren't checked against a database in this run. The champions, title counts and Golden Boot clubs are well-known facts. "Pre-season favourite" is my judgement.
- The parity split is one seed (10 seasons). Its direction is consistent with the 4-seed spread trend, but the exact per-third numbers will wobble.

---

## Addendum: why club reputation isn't keeping big clubs big (plan only)

*Asked after the report above: you built club reputation and stature to keep big clubs big, so where does that chain break? Measured 2026-12-19, 2 seeds × 15 seasons, all-AI world, Big 5 top flights. Script: `scripts/realismReputationProbe.ts`. Outputs: `docs/realism-audit-data/reputation-seed{1,2}.txt` and `afford-seed1.txt`.*

The chain is **reputation → money → winning the best players → squad → results**. Each link, measured:

| Link | Holds? | Evidence (seed 1 / seed 2) |
|---|---|---|
| 1. Big clubs keep their reputation | **Yes** | The clubs that started top-3 by squad are still a mean 2nd in reputation after 15 seasons (rep ~78 vs league mean ~62). The reputation system works. |
| 2. Reputation earns money | **No (the main break)** | Revenue: top-reputation third £111-113M vs bottom third £101M, only ~10% more. Wages: £36-38M vs £19M. So after wages the top third has **no more money**: preseason budget £147-149M vs £138-144M. Reputation vs budget rank correlation averages **0.0** over all seasons (it's **−0.99** at generation: big clubs start poorer). By squad, the *middle* third is richest (£148-156M vs top £138-139M). |
| 3. Money and reputation win the best players | **Partly** | Top-3-reputation clubs are net importers of 85+ OVR players (+172 / +143 over 15 seasons). But so are 4th-6th (+63 / +143) and mid-table (+91 / +87); only the bottom half exports. When a star moves *within* a league, the buyer is the better-known club only 58-62% of the time. |
| 4. The squad stays on top | **No** | The founding top 3's squad rank slides **2.0 → 7.7 / 10.2** by season 15, and 4-5 of the 15 have been relegated by then. Reputation vs squad rank correlation falls from 1.00 to 0.35-0.40. |

### Where it breaks, with code

- **Reputation is not in revenue at all.** `seasonRevenue` (`src/core/finance/budget.ts:177-186`) is `BASE_SEASON_BUDGET × league scale` (the same £88M for every club in a league, line 180), plus prize money for finishing position, plus hype. Reputation only enters `clubWealth` (`src/core/ai/clubContext.ts:197`). That is a number that *players* read to judge a club's appeal; no club ever receives it as money. Meanwhile a strong squad's higher wages come straight out of its budget (`chargeSeasonStart`), so being good makes a club poorer. Money does bind: an 88-90 OVR star costs about £69M (fee plus a season's wages). That's above the whole median top-flight budget at generation (£56M) and about half of it later (~£145M). The AI starts marking a player down at 35% of budget (`AI_AFFORD_FREE_FRACTION`).
- **The AI values a star more the WORSE its own team is.** `needMultiplier` (`src/core/ai/evaluate.ts:110`) multiplies a player's value by `1 + 0.03 × (his OVR − the buyer's weakest starter at that position)`. Take a 90 OVR striker:
  - A top club whose weakest striker is 86 values him ×1.12.
  - A mid-table club whose weakest is 78 values him ×1.36, about 20% more.

  Deals then execute biggest surplus first (`src/core/ai/transferMarket.ts:268`). So the weaker club with the bigger upgrade usually gets there first. The player's say (`moveAppealBetween`, stature) only *vetoes* a clear step down; it never lets him pick the biggest club among those bidding.
- **The top keeps losing value to aging** (−0.93 OVR a year from development for the top third vs −0.14 for the bottom, first report). With no money edge and no first pick of stars, the big clubs can't buy enough to replace it.

So reputation is doing its own job: it persists, and it makes players willing to come. The problem is that **nothing turns it into money or into first pick**.

### The fix: extend reputation/stature, in three parts

| Part | What changes | Expected effect | Risk | Effort |
|---|---|---|---|---|
| **R1. Reputation earns money** (do first) | Add a commercial-income term to `seasonRevenue` that scales with reputation on the world scale it already uses, never ranked within a league (that's the rule the stature ledger entry records). Rough size: enough that a rep-80 club out-earns a rep-50 club in the same league by clearly more than the ~£20M wage gap, e.g. £40-60M a year at league scale 1. Also let reputation lift `budgetCap`, which today rises only with hype. | Top clubs can afford and keep stars. This fixes the money break directly. On its own it won't stop mid clubs out-bidding them (see R3). | **Solvency and the ladder.** More money at big clubs means more buying from weak leagues. That should *help* weak-league receipts, but it widens the country ladder (Stage 2 already pushed BIG4→Serbia to ~12.4). Low-reputation weak-league clubs earn relatively less. Needs `weakLeaguesAudit` (20 × 4, both sides, pooled) + `marketRealismAudit`. No new rng draws. | Low-medium (one formula, a constant or two, plus audits) |
| **R2. A squad level the club defends** | Each AI club gets a target squad strength from its stature/reputation (for example its country's band, placed by reputation). In `needMultiplier`, measure a player's upgrade against what the club *should* field, not just its weakest starter, and raise ambition when the squad sits below target. A famous club with an aging XI then shops for stars at their full value. | Removes the "weaker club values him more" bias for clubs below their stature. Directly counters the aging drain at the top. | **Market realism and volume.** It changes who buys whom everywhere. Watch moves to a weaker squad (the ledger tracks 5-8%) and total market volume, which the weak leagues live on. Dynasty audits: `weakLeaguesAudit`, `marketRealismAudit`, `slotChurnAudit`. | Medium-high |
| **R3. The player picks the biggest club in a bidding war** | When several AI clubs clear a player's asking price in a window, he joins the one he rates highest (stature appeal), not whichever offer has the biggest surplus. The game already works this way for free agents and for the user (`transfers/playerChoice.ts`, `freeAgencyMatch.ts`); this applies it to AI-to-AI deals. | Big clubs win most head-to-head chases for stars, the way they do in real life. | **RNG-safe:** every jitter draw happens while candidates are assembled, before any deal executes, so regrouping the execution order adds no draws. Market realism changes (stars flow up harder), so it needs the same audits as R2. Keep the fee as it is, so finance isn't touched. | Medium |

**Order:** R1 + R3 first. They're the smallest changes that make reputation pay and give big clubs first pick. Then re-measure with `realismAudit.ts` and `realismReputationProbe.ts`, and add R2 only if the founding big clubs still slide.

**Targets to measure against (Big 5, seasons 10-15):**
- The founding top 3 still have a mean squad rank of about 3 or better.
- The #1-#5 squad gap is at least 3 OVR.
- The best squad wins the title 45-60% of the time.
- At most ~4.5 different champions per decade.

### Is the sd floor (1B) also needed?

**Not at first, but keep it ready.** The amplifier only bites when a league flattens. If R1-R3 bring back superclubs, the league's spread stays wide and the top club's z-score climbs back toward the 2.5-3 a real champion needs (`realismCeilingProbe.ts`). Re-measure the "rank correlation with the engine's own strength" line in `realismAudit.ts`:
- If it still decays (0.80 → 0.6), add the floor.
- Leagues the fix won't reach (low-reputation weak leagues, lower divisions) will still flatten, so the floor may be wanted there anyway.
- It's a cheap, separate change with its own gates (M1 table spread, cups, internationals).

### Caveats

- 2 seeds. Both agree on every link above.
- A "star" here is OVR 85+, which is a good Big 5 starter rather than world class, so the counts are large. The direction of flow is the finding, not the counts.
- Moves into clubs that were promoted that summer show up as "outside Big 5 top flight", because the probe buckets by pre-season division.
- Effects are estimates, not measurements: nothing here was built.

### Broader options, not tied to reputation

*Added after a follow-up from you: "reputation may not be the answer". The measurements above still explain why today's design fails. These are three genuinely different ways to get dominant clubs.*

What any fix has to beat, from the measurements:
- Development drags the top third down ~0.9 OVR a season (`realismParityProbe.ts`).
- Today nothing pushes back: no money edge (the reputation probe), and no first pick of stars (`evaluate.ts:110`, `transferMarket.ts:268`).
- The engine turns whatever spread is left into results through the per-league z-score (`normalize.ts:33`).

| | **A. Money and choice** (R1 + R3 above) | **B. Club size the AI defends** (new mechanism) | **C. Engine-side only** |
|---|---|---|---|
| Idea | Big clubs earn more and win bidding wars. Dominance *emerges* from the market. | Every club gets a hidden, slow-moving **size** (giant / big / mid / small), set at generation the way `academyBase` is, and drifting over decades with results (reputation can be what drifts it, or it can replace reputation). Each AI club holds a **target squad strength for its size**. Below target, it values players against the target and spends to get there, and gets income scaled by size. Small clubs sell their stars up. | Leave squads as they are. Make the engine read a strength gap more strongly: an sd floor (1B), or normalize against the world's generation-time spread so a flat league stops amplifying noise. |
| Expected effect | Partial. Gives the top a ~£40-60M/yr edge and first pick of stars. Whether that outruns the −0.9/yr drain is unproven: the money has to be spent on the right players, and every AI pricing rule still applies. Likely gets the best squad to ~35-45% of titles. | Strong and predictable. The drain is met head-on every window, because a giant below target keeps buying until it isn't. The spread you *tune* (the size bands) is roughly the spread you get. Could reach real-world levels: best squad wins ~55-65%, ~3-4 champions a decade. | Small. It stops late-save upsets getting *worse*, but can't create superclubs: the top club stays ~1.1-1.4 sd clear, about 70-74 expected points. Doesn't fix the core complaint. |
| Main risk | Solvency and the country ladder: money moves around the world. Market realism. | Market volume and realism (every AI buy decision changes), weak-league receipts (small clubs selling up should *raise* them, which needs checking), and **processions**: giants winning forever. Size has to drift, and the band widths need tuning against churn. | Every result moves. M1 table-spread gate, cups and internationals need re-checking. |
| RNG order | Safe (no new draws). | Safe if size is derived without the shared rng (hash, as `teamSeasonForm` does) and targets only change how existing candidates are valued. | Safe (no new draws). |
| Effort | Medium (2 changes + full audits) | High (new persisted field + migrate.ts, AI valuation, income, a size-drift rule, full audits, 2-3 tuning rounds) | Low |

**My pick: B, with A's money side as one of its levers.** It's the only option that counters the measured drain directly instead of hoping a market edge adds up to it. It's also what makes real football look the way it does: a handful of clubs are simply bigger, and they rebuild rather than fade. Concretely:
- Size sets income (A's R1, keyed to size rather than reputation).
- Size sets the target the AI defends (R2, made central).
- The player picks the biggest bidder (R3) comes along cheaply.
- Reputation can stay as the slow force that moves a club up or down a size class, so a club can still rise or fall over decades.
- Keep C (the sd floor) in reserve. Add it only if leagues still lose predictability after B.
