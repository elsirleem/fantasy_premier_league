"""Orchestrates the full weekly workflow: fetch -> clean -> analyze -> export.

Run with:
    python -m fpl_analytics.pipeline <your_entry_id>

Produces data/processed/dashboard.json, which dashboard/index.html reads
directly (no backend/server needed — it's a static file).
"""
from __future__ import annotations

import argparse
import json
from datetime import datetime, timezone
from pathlib import Path

import pandas as pd

from . import clean, fetch, leagues, metrics, powerbi, projections, seasons, squad, transfers

REPO_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_RAW_DIR = REPO_ROOT / "data" / "raw"
DEFAULT_PROCESSED_DIR = REPO_ROOT / "data" / "processed"
DASHBOARD_DATA_DIR = REPO_ROOT / "dashboard" / "data"
POWERBI_DIR = REPO_ROOT / "data" / "powerbi"
HISTORY_DIR = REPO_ROOT / "data" / "history"

RAW_FILES = ("bootstrap", "fixtures", "entry", "entry_history", "entry_picks", "entry_transfers",
             "event_live", "picks_by_gw", "mini_leagues", "rival_histories")
INJURY_MIN_OWNERSHIP = 1.0   # % of managers; your own players are always listed
TICKER_GAMEWEEKS = 6
PLAN_MAX_MOVES = 5


def _current_event_from_bootstrap(bootstrap: dict) -> int:
    return next(
        (e["id"] for e in bootstrap["events"] if e.get("is_current")),
        max(e["id"] for e in bootstrap["events"] if e.get("finished")),
    )


def run(entry_id: int, raw_dir: Path = DEFAULT_RAW_DIR,
        processed_dir: Path = DEFAULT_PROCESSED_DIR) -> Path:
    """Full pipeline against the LIVE FPL API (needs internet access)."""
    raw = fetch.fetch_all_for_pipeline(entry_id, raw_dir)
    return _process(entry_id, raw, processed_dir, is_demo=False)


def run_from_raw(entry_id: int, raw_dir: Path = DEFAULT_RAW_DIR,
                 processed_dir: Path = DEFAULT_PROCESSED_DIR, is_demo: bool = True,
                 dashboard_dir: Path = DASHBOARD_DATA_DIR, powerbi_dir: Path = POWERBI_DIR,
                 history_dir: Path = HISTORY_DIR) -> Path:
    """Run the clean/analyze/export stages against already-fetched raw JSON.

    Used for local testing and for the bundled demo dataset, so the pipeline
    logic can be exercised without hitting the live API. `is_demo` is stamped
    into the output so the dashboard can show an honest "sample data" banner.
    """
    raw = {
        name: json.loads((raw_dir / f"{name}.json").read_text())
        for name in RAW_FILES
        if (raw_dir / f"{name}.json").exists()
    }
    raw["current_event"] = _current_event_from_bootstrap(raw["bootstrap"])
    return _process(entry_id, raw, processed_dir, is_demo=is_demo, dashboard_dir=dashboard_dir,
                    powerbi_dir=powerbi_dir, history_dir=history_dir)


def _records(df: pd.DataFrame) -> list[dict]:
    """DataFrame -> JSON-safe records (NaN -> null)."""
    return json.loads(df.to_json(orient="records"))


def _live_points(raw: dict, gw: int) -> dict[int, int] | None:
    live = raw.get("event_live") or {}
    payload = live.get(gw) or live.get(str(gw))
    if not payload:
        return None
    return {el["id"]: int(el["stats"].get("total_points", 0)) for el in payload["elements"]}


def gameweek_plan(entry_id: int, raw: dict, players: pd.DataFrame,
                  picks: pd.DataFrame) -> tuple[dict, pd.DataFrame] | None:
    """Everything for the next deadline: projections, captaincy, lineup, transfers, fixtures.

    Returns (plan, projections table), or None once the season is over.
    """
    bootstrap, fixtures = raw["bootstrap"], raw["fixtures"]
    nxt = projections.next_gameweek(bootstrap)
    if nxt is None:
        return None  # season over
    last = projections.last_gameweek(bootstrap)
    proj = projections.project(players, fixtures, nxt, projections.DEFAULT_HORIZON, last)
    gws = proj.attrs["projection_gameweeks"]
    xp_cols = projections.xp_columns(proj)

    # squad as it stands now, including any transfers already made for this deadline
    history_raw = raw["entry_history"]
    chips_used = history_raw.get("chips", [])
    all_transfers = raw.get("entry_transfers", [])
    pending = transfers.pending_transfers(all_transfers, nxt)
    last_squad = [int(p) for p in picks["player_id"]]
    squad_ids = transfers.apply_pending(last_squad, pending)

    paid = transfers.purchase_prices(sorted(set(last_squad) | set(squad_ids)), all_transfers, players)
    now_cost = players.set_index("id")["now_cost"].to_dict()
    sell = {pid: transfers.selling_price(int(now_cost[pid]), paid[pid]) for pid in paid}
    bank = int(history_raw["current"][-1]["bank"]) if history_raw.get("current") else 0
    for t in pending:  # money already moved by this week's transfers
        bank += sell.get(t["element_out"], 0) - int(t.get("element_in_cost") or now_cost[t["element_in"]])

    squad_proj = proj[proj["id"].isin(squad_ids)].copy()
    lineup = projections.best_lineup(squad_proj)
    strip = projections.team_fixture_strip(bootstrap, fixtures, gws)
    last_captain = picks.loc[picks["role"] == "Captain", "player_id"]
    last_captain = int(last_captain.iloc[0]) if not last_captain.empty else None

    captaincy = []
    for _, r in squad_proj.sort_values(["xp_next", "xp_horizon"], ascending=False).iterrows():
        pid = int(r["id"])
        captaincy.append({
            "id": pid, "web_name": r["web_name"], "team_short": r["team_short"], "position": r["position"],
            "price_m": float(r["price_m"]), "xp_next": float(r["xp_next"]), "xp_horizon": float(r["xp_horizon"]),
            "xp_by_gw": [float(r[c]) for c in xp_cols],
            "fpl_ep_next": None if pd.isna(r["ep_next"]) else float(r["ep_next"]),
            "form": None if pd.isna(r["form"]) else float(r["form"]),
            "points_per_game": None if pd.isna(r["points_per_game"]) else float(r["points_per_game"]),
            "start_rate": float(r["start_rate"]), "availability": round(float(r["avail_next"]), 2),
            "status": r["status"], "news": r["news"],
            "selling_price_m": round(sell.get(pid, int(r["now_cost"])) / 10, 1),
            "fixtures": strip.get(int(r["team"]), []),
            "in_suggested_xi": pid in lineup["starting_xi"],
            "suggested_role": "C" if pid == lineup["captain"] else ("V" if pid == lineup["vice_captain"] else ""),
            "was_captain": pid == last_captain,
        })

    max_banked = transfers.max_banked_free_transfers(bootstrap)
    ft = transfers.estimate_free_transfers(history_raw.get("current", []), chips_used,
                                           int(raw["entry"].get("started_event") or 1), nxt, max_banked)
    names = players.set_index("id")["web_name"].to_dict()
    deadline = next((e.get("deadline_time") for e in bootstrap["events"] if e["id"] == nxt), None)

    return {
        "gameweek": nxt,
        "deadline_time": deadline,
        "horizon_gameweeks": gws,
        "model": {
            "form_weight": projections.FORM_WEIGHT,
            "recovery_gameweeks": projections.RECOVERY_GWS,
            "fdr_factor": projections.FDR_FACTOR,
            "home_factor": {"home": projections.HOME_FACTOR[True], "away": projections.HOME_FACTOR[False]},
        },
        "free_transfers": None if ft is None else max(0, ft - len(pending)),
        "free_transfers_before_pending": ft,
        "max_banked_free_transfers": max_banked,
        "pending_transfers": [{"out": names.get(t["element_out"]), "in": names.get(t["element_in"])}
                              for t in pending],
        "bank_m": round(bank / 10, 1),
        "hit_cost": transfers.HIT_COST,
        "roll_threshold": transfers.ROLL_THRESHOLD,
        "chips_available": transfers.chips_available(bootstrap, chips_used, nxt),
        "captaincy": captaincy,
        "lineup": lineup,
        "transfer_plan": transfers.plan_transfers(squad_ids, proj, bank, sell, max_moves=PLAN_MAX_MOVES),
        "fixture_ticker": projections.fixture_ticker(
            bootstrap, fixtures, nxt, TICKER_GAMEWEEKS,
            highlight_team_ids={int(t) for t in squad_proj["team"]}),
    }, proj


def _process(entry_id: int, raw: dict, processed_dir: Path, is_demo: bool,
             dashboard_dir: Path = DASHBOARD_DATA_DIR, powerbi_dir: Path = POWERBI_DIR,
             history_dir: Path = HISTORY_DIR) -> Path:
    bootstrap = raw["bootstrap"]
    current_gw = raw["current_event"]

    # 2. Clean -------------------------------------------------------------
    players = clean.players_df(bootstrap)
    history = clean.entry_history_df(raw["entry_history"])
    picks = clean.entry_picks_df(raw["entry_picks"], players)
    chips_used = raw["entry_history"].get("chips", [])
    owned = {int(p) for p in picks["player_id"]}

    # 3. Analyze -------------------------------------------------------------
    players_scored = metrics.add_value_score(players)
    value_picks_overall = metrics.top_value_picks(players, top_n=15)
    value_picks_by_position = {
        pos: metrics.top_value_picks(players, position=pos, top_n=8)
        for pos in ["GKP", "DEF", "MID", "FWD"]
    }
    diffs = metrics.differentials(players, top_n=10)
    injuries = metrics.injury_watch(players, owned_ids=owned, min_ownership=INJURY_MIN_OWNERSHIP)
    landscape = metrics.value_landscape(players, owned_ids=owned)

    summary = squad.season_summary(raw["entry"], history)
    trend = squad.rank_trend(history, bootstrap, chips_used)
    bench_waste = squad.bench_waste_by_gw(history)
    squad_now = squad.current_squad_breakdown(picks, _live_points(raw, current_gw))

    plan, proj = gameweek_plan(entry_id, raw, players, picks) or (None, None)
    if proj is not None:  # projected points ride along on every player list
        xp = proj.set_index("id")[["xp_next", "xp_horizon"]]
        def with_xp(df: pd.DataFrame) -> pd.DataFrame:
            return df.join(xp, on="id")
        value_picks_overall, diffs, landscape = map(with_xp, (value_picks_overall, diffs, landscape))
        value_picks_by_position = {k: with_xp(v) for k, v in value_picks_by_position.items()}

    mini_leagues = leagues.summarize_leagues(
        raw["entry"], entry_id, raw["entry_history"].get("current", []),
        raw.get("mini_leagues", []), raw.get("rival_histories", {}), current_gw)

    season = seasons.season_label(bootstrap)
    if not is_demo:
        seasons.archive_current_season(history, season, entry_id, history_dir)
    season_trends = seasons.season_overview(
        raw["entry_history"], history, season, bootstrap.get("total_players"),
        seasons.load_archives(history_dir, entry_id), projections.last_gameweek(bootstrap))

    # 4. Visualize / Export --------------------------------------------------
    processed_dir.mkdir(parents=True, exist_ok=True)
    dashboard_payload = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "is_demo": is_demo,
        "entry_id": entry_id,
        "season": season,
        "current_gameweek": current_gw,
        "total_players": bootstrap.get("total_players"),
        "summary": summary,
        "rank_trend": _records(trend),
        "bench_waste": _records(bench_waste),
        "current_squad": squad_now,
        "gameweek_plan": plan,
        "mini_leagues": mini_leagues,
        "seasons": season_trends,
        "value_picks_overall": _records(value_picks_overall),
        "value_picks_by_position": {k: _records(v) for k, v in value_picks_by_position.items()},
        "value_landscape": _records(landscape),
        "differentials": _records(diffs),
        "injury_watch": _records(injuries),
    }

    out_path = processed_dir / "dashboard.json"
    payload_json = json.dumps(dashboard_payload, indent=2, default=str)
    out_path.write_text(payload_json)

    # mirror into dashboard/data/ so the static dashboard (served from the
    # dashboard/ folder on GitHub Pages, or opened locally) always has the
    # latest data without a separate copy step
    dashboard_dir.mkdir(parents=True, exist_ok=True)
    (dashboard_dir / "dashboard.json").write_text(payload_json)

    # also drop tidy CSVs for anyone who wants to open this in Excel,
    # matching the "Python und Excel" half of the workflow
    players_scored.to_csv(processed_dir / "players_scored.csv", index=False)
    history.to_csv(processed_dir / "gameweek_history.csv", index=False)
    if proj is not None:
        keep = ["id", "web_name", "team_name", "position", "price_m", "status", "base_rate",
                "start_rate", "avail_next", *projections.xp_columns(proj), "xp_next", "xp_horizon"]
        proj[keep].sort_values("xp_horizon", ascending=False).to_csv(
            processed_dir / "projections.csv", index=False)

    # Power BI / Tableau / Excel tables (star schema), only when per-gameweek
    # data was fetched
    if "event_live" in raw and "picks_by_gw" in raw:
        tables = powerbi.export_all(raw, history, powerbi_dir)
        print(f"Power BI tables -> {powerbi_dir} ({', '.join(tables)})")

    print(f"Pipeline complete -> {out_path}")
    return out_path


def main() -> None:
    parser = argparse.ArgumentParser(description="Run the full FPL analytics pipeline.")
    parser.add_argument("entry_id", type=int, help="Your FPL team/entry ID")
    args = parser.parse_args()
    run(args.entry_id)


if __name__ == "__main__":
    main()
