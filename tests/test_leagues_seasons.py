"""Checks for mini-league comparison and season-over-season trends — run with: pytest"""
import pandas as pd

from fpl_analytics import leagues, seasons

ME = 100


def _row(entry, rank, total, last_rank=None):
    return {"entry": entry, "rank": rank, "rank_sort": rank, "last_rank": last_rank or rank,
            "total": total, "event_total": 50, "entry_name": f"Team {entry}", "player_name": f"M {entry}"}


STANDINGS = [_row(1, 1, 700), _row(2, 2, 690), _row(3, 3, 680), _row(4, 4, 670),
             _row(5, 5, 660), _row(ME, 6, 650, last_rank=8), _row(7, 7, 640), _row(8, 8, 630), _row(9, 9, 620)]


def test_private_leagues_only():
    entry = {"leagues": {"classic": [{"id": 1, "league_type": "s"}, {"id": 2, "league_type": "x"}]}}
    assert [lg["id"] for lg in leagues.private_classic_leagues(entry)] == [2]


def test_rivals_are_leader_neighbours_then_podium():
    assert leagues.select_rivals(STANDINGS, ME) == [1, 5, 4, 7, 8, 2, 3]


def test_rivals_when_you_lead():
    standings = [_row(ME, 1, 700), _row(2, 2, 690), _row(3, 3, 680)]
    assert leagues.select_rivals(standings, ME) == [2, 3]


def _hist(points_per_gw):
    total, rows = 0, []
    for gw, p in enumerate(points_per_gw, start=1):
        total += p
        rows.append({"event": gw, "total_points": total})
    return rows


def test_league_summary_gaps_and_race_from_league_start():
    payload = {"league": {"id": 9, "name": "Mates", "start_event": 2}, "standings": STANDINGS, "has_more": False}
    my_hist = _hist([50, 60, 70])
    rivals = {"1": _hist([90, 40, 80])}
    out = leagues.summarize_league(payload, ME, my_hist, rivals)
    assert out["your_rank"] == 6 and out["your_last_rank"] == 8
    assert out["gap_to_leader"] == -50
    you_row = next(r for r in out["standings"] if r["is_you"])
    assert you_row["movement"] == 2 and you_row["gap"] == 0
    # league started GW2, so GW1 points don't count: me 60, 130; leader 40, 120
    race = out["race"]
    assert race["gameweeks"] == [2, 3]
    assert race["series"][0]["is_you"] and race["series"][0]["cumulative"] == [60, 130]
    leader = next(s for s in race["series"] if s["entry"] == 1)
    assert leader["cumulative"] == [40, 120]


def test_season_label_from_first_deadline():
    bootstrap = {"events": [{"deadline_time": "2027-01-01T00:00:00Z"}, {"deadline_time": "2026-08-15T10:00:00Z"}]}
    assert seasons.season_label(bootstrap) == "2026/27"


def test_season_overview_projects_pace_and_compares_past(tmp_path):
    history = pd.DataFrame({"gameweek": [1, 2], "points": [60, 70], "total_points": [60, 130],
                            "overall_rank": [500_000, 250_000]})
    entry_history = {"past": [{"season_name": "2025/26", "total_points": 1900, "rank": 1_000_000,
                               "rank_percentage": "9"}]}
    seasons.archive_current_season(history, "2026/27", ME, tmp_path)
    archives = seasons.load_archives(tmp_path, ME)
    assert archives["2026/27"][1]["total_points"] == 130

    out = seasons.season_overview(entry_history, history, "2026/27", 10_000_000, archives)
    assert out["current"]["projected_total"] == 65 * 38
    assert out["current"]["top_percent"] == 2.5
    assert out["pace"]["current"][:3] == [60, 130, None]
    past = out["pace"]["comparisons"][0]
    assert past["kind"] == "average pace" and past["cumulative"][37] == 1900.0
