"""Season-over-season trends.

The public API only keeps *final* totals for past seasons, so this module does
two things:

1. Compares the current season's cumulative points with past seasons — at their
   average pace (final total ÷ 38) when that's all we know, or week by week when
   an archived season is available.
2. Archives the current season's gameweek-by-gameweek history to
   data/history/<entry_id>_<season>.json on every run. Once a season ends, that
   file is what lets next season's chart compare real curves, not averages.
"""
from __future__ import annotations

import json
from pathlib import Path

import pandas as pd

MAX_PAST_SEASONS = 3


def season_label(bootstrap: dict) -> str:
    """'2026/27' — from the first gameweek's deadline."""
    deadlines = sorted(e["deadline_time"] for e in bootstrap["events"] if e.get("deadline_time"))
    year = int(deadlines[0][:4]) if deadlines else 0
    return f"{year}/{str(year + 1)[-2:]}"


def _archive_path(history_dir: Path, entry_id: int, season: str) -> Path:
    return history_dir / f"{entry_id}_{season.replace('/', '-')}.json"


def archive_current_season(history_df: pd.DataFrame, season: str, entry_id: int, history_dir: Path) -> Path:
    history_dir.mkdir(parents=True, exist_ok=True)
    rows = history_df[["gameweek", "points", "total_points", "overall_rank"]].astype(int).to_dict(orient="records")
    path = _archive_path(history_dir, entry_id, season)
    path.write_text(json.dumps({"entry_id": entry_id, "season": season, "gameweeks": rows}, indent=2))
    return path


def load_archives(history_dir: Path, entry_id: int) -> dict[str, list[dict]]:
    out = {}
    for path in sorted(history_dir.glob(f"{entry_id}_*.json")) if history_dir.exists() else []:
        data = json.loads(path.read_text())
        out[data["season"]] = data["gameweeks"]
    return out


def season_overview(entry_history: dict, history_df: pd.DataFrame, season: str,
                    total_players: int | None, archives: dict[str, list[dict]] | None = None,
                    last_gw: int = 38) -> dict:
    archives = archives or {}
    played = len(history_df)
    latest = history_df.iloc[-1]
    total = int(latest["total_points"])
    rank = int(latest["overall_rank"])
    avg = total / played if played else 0.0

    current = {
        "season": season, "gameweeks_played": played, "total_points": total,
        "overall_rank": rank, "avg_per_gw": round(avg, 1),
        "projected_total": round(avg * last_gw),
        "top_percent": round(rank / total_players * 100, 1) if total_players else None,
    }

    past = []
    for p in entry_history.get("past", [])[-MAX_PAST_SEASONS:]:
        pct = p.get("rank_percentage")
        past.append({
            "season": p["season_name"], "total_points": int(p["total_points"]),
            "rank": int(p["rank"]) if p.get("rank") else None,
            "top_percent": float(pct) if pct not in (None, "") else None,
            "avg_per_gw": round(int(p["total_points"]) / last_gw, 1),
        })

    gws = list(range(1, last_gw + 1))
    so_far = {int(g): int(t) for g, t in zip(history_df["gameweek"], history_df["total_points"])}
    comparisons = []
    for p in reversed(past):  # most recent first
        archived = archives.get(p["season"])
        if archived:
            by_gw = {r["gameweek"]: r["total_points"] for r in archived}
            comparisons.append({"season": p["season"], "kind": "actual",
                                "cumulative": [by_gw.get(g) for g in gws]})
        else:
            comparisons.append({"season": p["season"], "kind": "average pace",
                                "cumulative": [round(p["avg_per_gw"] * g, 1) for g in gws]})

    return {
        "current": current,
        "past": past,
        "pace": {
            "gameweeks": gws,
            "current": [so_far.get(g) for g in gws],
            "comparisons": comparisons,
        },
    }
