# Consensus lab: plan, rules and limits

Written 2026-12-30, before any model was scored. The rules in "How a champion is chosen" were fixed first.

## What the site already had
- `index.html` blends five books (Pinnacle 35, FanDuel 20, Bovada 20, BetMGM 15, DraftKings 10) with proportional margin removal, and "Closing Edge" uses power margin removal and log-odds pooling. Both weight lists were chosen by hand and never tested.
- GitHub jobs save data to `data/`; static pages read it. This lab uses the same pattern and changes none of the site's picks.

## What was missing
- No book's own price was ever saved, only the finished blend. For NBA, NFL, NHL and college games the books cannot be compared from what is on file.
- ESPN's archive has about a dozen books up to 2023 but no timestamps, repeats one book under several names, and mixes in live prices. It fails the leakage rules, so it is not used.
- football-data.co.uk has soccer prices from about six books per match, early and closing, with results, since 2019. This is the testing ground.

## Parts
| File | Job |
|---|---|
| `engine.js` | All the math: margin removal, engines A, B and C, walk-forward, scoring, champion rules. No input or output |
| `sources.js` | One adapter per data provider. Add a provider by adding an adapter |
| `run.js` | The scheduled job: collect, predict, grade, research |
| `test.html` | Checks, in a browser |
| `../consensus.html` | The dashboard |
| `../data/consensus/` | Snapshots and predictions (only ever added to), experiments, report |

## Data periods (soccer seasons)
- Warm-up: 2019-20 and 2020-21. Weights learn, nothing is scored.
- Validation: 2021-22, 2022-23, 2023-24. Every configuration is scored here and champions are picked here only.
- Test: 2024-25, 2025-26 and 2026-27 up to 2026-12-27. Opened once, for the picked champions only.
- Forward: everything predicted live after that. The test seasons are used up, so later candidates can only be proven here.

## Leakage rules
- Models see the early price only. Closing prices are used to measure, and to score a book's past matches, never to predict the same match.
- Early prices are collected up to about three days before a match, so a prediction uses only matches played at least 4 days earlier.
- The archive says "early" or "closing", not the minute. Live snapshots carry the exact time.

## How a champion is chosen
1. Main score: log loss. Brier score and calibration are reported too.
2. Baseline: the plain average of all books after proportional margin removal.
3. Pick on validation: find the lowest log loss in each engine, then take the simplest configuration within one standard error of it.
4. Official champion only if, on the test seasons, all of these hold:
   - at least 2,000 matches
   - better than the baseline with Holm-corrected p < .05, over all champion comparisons in all markets
   - the gain is at least 10% of what knowing the closing price would have gained (practical size)
   - calibration error at most .015, and at most .002 worse than the baseline
   - better in every test season with 1,000+ matches, and in at least 60% of leagues
   - the test gain is at least half the validation gain (overfitting check)
   - a hybrid must also beat both the engine A and engine B champions
5. Otherwise the answer is "no statistically defensible winner" and the baseline stays.
6. Matches in one calendar week are treated as one block for every error bar, so matches played together, and two markets on one match, are not counted as independent proof.

## Not possible yet
- Player props, spreads and totals for US sports: no history to test on. The Odds API adapter collects them once a key is set as a GitHub secret.
- Recency of each price: the archive has no minute stamps, so price-age weighting cannot be tested on it.
- Line accuracy per book: the archive has one shared handicap line per match, not one per book.
