# FPL Analytics Dashboard

A weekly data pipeline and interactive dashboard for Fantasy Premier League —
pulls live data from the official FPL API, cleans and analyzes it with
Python/pandas, and publishes a squad tracker, a captaincy + transfer planner
for the next deadline, a mini-league race and a value-pick explorer. Runs
itself on a schedule via GitHub Actions.

**Live dashboard:** _add your GitHub Pages URL here after the first deploy
(Settings → Pages, once the `update_data` workflow has run once)._

![Dashboard — light mode](docs/screenshot-light.png)
<details>
<summary>Dark mode</summary>

![Dashboard — dark mode](docs/screenshot-dark.png)
</details>

## What it does

The dashboard has five views:

- **Overview** — gameweek points against the game-wide average (chips tagged),
  overall rank on a log scale, bench points left on the table, and last
  gameweek's squad on a pitch with each player's score.
- **Next gameweek plan**
  - *Captain pick* — every squad player ranked by projected points (xP) for
    the next gameweek, with fixture difficulty, rotation risk and fitness;
    flags a close call when the top picks are within the model's noise.
  - *Suggested lineup* — the highest-xP legal XI and auto-sub bench order.
  - *Transfer planner* — like-for-like swaps ranked by xP gained over the next
    five gameweeks, within your bank (using real FPL selling prices) and the
    three-per-club rule. Free transfers are estimated from your history and
    adjustable; a −4 hit is only suggested when the points it gains *before a
    free transfer would come round* beat its cost.
  - *Fixture ticker* — every club's next six fixtures as a difficulty heatmap,
    easiest run first, your clubs marked.
- **Mini-leagues** — for each private classic league: your position and
  movement, gaps to the leader and the place above, a race chart of each
  tracked rival's points gap to you, and the standings around you.
- **Player market** — price vs. points scatter for every regular, value
  picks, differentials (≤10% owned) and an injury watch (yours first), all
  filtered by one position control.
- **Seasons** — this season's cumulative points and pace against past
  seasons, and your finishing percentile each year.

It refreshes itself: a scheduled GitHub Action re-runs the pipeline, commits
the new data, and redeploys the dashboard — no manual step once it's set up.

### How the projections work

`xP = base rate × start rate × availability × fixture factor`, summed over a
gameweek's fixtures (a blank scores 0, a double counts twice):

| Term | What it is |
|---|---|
| Base rate | 50% recent form + 50% season points per game |
| Start rate | Share of the club's matches the player started (rotation risk) |
| Availability | FPL's chance of playing next round; flagged players assumed back over 3 gameweeks |
| Fixture factor | FPL difficulty 1→5 mapped to ×1.30…×0.70 for GKP/DEF and ×1.20…×0.80 for MID/FWD, ×1.05 home / ×0.95 away |

It's a transparent heuristic, deliberately simple enough to explain on the
page — FPL's own estimate is shown next to it in each captain tooltip. The
weights live at the top of [`projections.py`](src/fpl_analytics/projections.py).

## Workflow

```
Datenabruf          Bereinigung         Analyse              Visualisierung       Publikation
(fetch.py)    ->    (clean.py)    ->    (metrics.py,   ->    (dashboard/     ->   (GitHub Pages,
official FPL         raw JSON ->         squad.py)            index.html,          GitHub Actions,
API, no auth          tidy pandas        value scores,         inline SVG           daily cron)
needed                 DataFrames         rank trend,           charts, no
                                           bench waste           chart library)
```

Each stage is its own module so it can be tested and reused independently:

```
src/fpl_analytics/
├── fetch.py        # HTTP calls to the official FPL API (bootstrap-static,
│                   #   fixtures, entry history/picks/transfers, league
│                   #   standings, rivals' histories)
├── clean.py        # raw JSON -> tidy pandas DataFrames
├── metrics.py      # value-pick scoring, differentials, injury watch
├── squad.py        # season summary, rank trend, bench-waste tracking
├── projections.py  # expected-points model, best XI, fixture ticker
├── transfers.py    # free-transfer bank, selling prices, transfer planner
├── leagues.py      # mini-league standings and the rival race
├── seasons.py      # season-over-season trends + per-season archive
├── powerbi.py      # star-schema CSVs for Power BI / Tableau / Excel
└── pipeline.py     # orchestrates the four stages, exports dashboard.json

dashboard/
├── index.html      # page shell + tabs
└── assets/         # styles.css, charts.js (tiny SVG chart kit), app.js
```

## Tech stack

Python · pandas · requests · pytest · vanilla JS/SVG (no chart library,
so the dashboard is a single dependency-free static page) · GitHub Actions ·
GitHub Pages.

## Running it yourself

```bash
git clone <this-repo-url>
cd fpl-analytics
pip install -e .

# find your entry ID: open your team on fantasy.premierleague.com,
# it's the number in the URL — fantasy.premierleague.com/entry/<id>/event/<gw>
python -m fpl_analytics.pipeline <your_entry_id>

# serve the dashboard locally
python -m http.server --directory dashboard 8000
# open http://localhost:8000
```

That writes `data/processed/dashboard.json` (+ CSVs for Excel, including
`projections.csv` with every player's xP for the next five gameweeks) and
mirrors it to `dashboard/data/dashboard.json`, which the dashboard reads
directly — no backend needed. It also archives the season's gameweek-by-
gameweek history to `data/history/`, which is what lets next season's
Seasons view compare real week-by-week curves (the API only keeps past
seasons' final totals).

### Running the tests

```bash
pip install pytest
pytest tests/ -v
```

### Automating it (GitHub Actions)

1. Push this repo to GitHub.
2. **Settings → Secrets and variables → Actions → Variables** — add
   `FPL_ENTRY_ID` set to your entry ID (or edit `DEFAULT_ENTRY_ID` in
   `.github/workflows/update_data.yml`).
3. **Settings → Pages** — set Source to "GitHub Actions".
4. Run the **"Update FPL data & deploy dashboard"** workflow once manually
   (Actions tab → select it → "Run workflow") to generate the first live
   deploy. After that it runs twice a day on its own (05:17 and 16:17 UTC),
   so the next gameweek's plan is up within hours of the last one finishing,
   even in midweek rounds. GitHub can start scheduled runs hours late, so
   for last-minute injury news before a deadline, use "Run workflow" by hand.

### Demo data

This repo ships with sample data (`scripts/generate_demo_data.py`) so the
dashboard works out of the box before you've connected a real entry ID —
you'll see a "Sample data" banner until you run the pipeline for real.
Regenerate it with:

```bash
python scripts/generate_demo_data.py            # overwrites data/raw/
python -c "from fpl_analytics import pipeline; pipeline.run_from_raw(1702239)"
```

`generate_demo_data.py --out <dir>` writes the demo somewhere else, so it
won't clobber a real `data/raw/`; `run_from_raw` takes `raw_dir=`,
`dashboard_dir=` and friends to match.

## Power BI report

The pipeline also writes a Power BI-ready star schema to `data/powerbi/`
(`dim_player`, `dim_team`, `dim_gameweek`, `fact_player_gw`, `fact_my_squad`,
`fact_my_gw`, `fact_team_fixture`). Everything needed to build the report is
in [`powerbi/`](powerbi/): Power Query loaders, DAX measures, a theme and a
step-by-step [build guide](powerbi/BUILD_GUIDE.md). The same tables work in
Tableau or Excel.

## Possible extensions

- Multi-week transfer planning (roll now, double up next week) instead of one deadline at a time
- Chip planner: best gameweeks for Bench Boost / Triple Captain from the fixture ticker
- Head-to-head league view
- Backtest the xP model against actual points from `fact_player_gw` to tune its weights

## License

MIT — do whatever you like with it.
