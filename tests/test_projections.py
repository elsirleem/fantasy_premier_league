"""Checks for the expected-points model and lineup picker — run with: pytest"""
import pandas as pd
import pytest

from fpl_analytics import projections

BOOTSTRAP = {
    "teams": [{"id": 1, "name": "Alpha", "short_name": "ALP"},
              {"id": 2, "name": "Beta", "short_name": "BET"},
              {"id": 3, "name": "Gamma", "short_name": "GAM"}],
    "events": [{"id": 1, "finished": True, "is_current": True, "deadline_time": "2026-08-15T10:00:00Z"},
               {"id": 2, "finished": False, "is_next": True, "deadline_time": "2026-08-22T10:00:00Z"},
               {"id": 3, "finished": False, "deadline_time": "2026-08-29T10:00:00Z"}],
}

FIXTURES = [
    # GW1, finished — two games for team 1 so start_rate has a denominator
    {"event": 1, "team_h": 1, "team_a": 2, "team_h_difficulty": 3, "team_a_difficulty": 3, "finished": True},
    {"event": 1, "team_h": 3, "team_a": 1, "team_h_difficulty": 3, "team_a_difficulty": 3, "finished": True},
    # GW2: team 1 easy at home, team 2 hard away; team 3 blanks
    {"event": 2, "team_h": 1, "team_a": 2, "team_h_difficulty": 2, "team_a_difficulty": 5, "finished": False},
    # GW3: team 3 has a double
    {"event": 3, "team_h": 3, "team_a": 1, "team_h_difficulty": 3, "team_a_difficulty": 3, "finished": False},
    {"event": 3, "team_h": 2, "team_a": 3, "team_h_difficulty": 3, "team_a_difficulty": 3, "finished": False},
]


def _player(pid, team, pos, form=6.0, ppg=6.0, starts=2, status="a", chance=None, minutes=180):
    return {"id": pid, "web_name": f"P{pid}", "team": team, "team_short": "X", "position": pos,
            "form": form, "points_per_game": ppg, "starts": starts, "minutes": minutes,
            "status": status, "chance_of_playing_next_round": chance, "now_cost": 50}


def test_next_gameweek_prefers_is_next_flag():
    assert projections.next_gameweek(BOOTSTRAP) == 2


def test_next_gameweek_is_none_after_final_gameweek():
    done = {"events": [{"id": 1, "finished": True, "is_current": False},
                       {"id": 2, "finished": True, "is_current": True}]}
    assert projections.next_gameweek(done) is None


def test_easy_home_fixture_beats_hard_away_fixture():
    players = pd.DataFrame([_player(1, 1, "MID"), _player(2, 2, "MID", starts=1)])
    proj = projections.project(players, FIXTURES, start_gw=2, horizon=1, last_gw=3).set_index("id")
    # same base rate; team 1 is FDR 2 at home, team 2 FDR 5 away
    assert proj.loc[1, "xp_next"] > proj.loc[2, "xp_next"]
    assert proj.loc[1, "xp_next"] == pytest.approx(6.0 * 1.0 * 1.10 * 1.05, rel=1e-3)


def test_blank_gameweek_scores_zero_and_double_scores_twice():
    players = pd.DataFrame([_player(3, 3, "FWD", starts=1)])
    proj = projections.project(players, FIXTURES, start_gw=2, horizon=2, last_gw=3).set_index("id")
    assert proj.loc[3, "xp_gw2"] == 0  # blank
    single = 6.0 * 1.0 * (1.0 * 1.05)
    assert proj.loc[3, "xp_gw3"] == pytest.approx(single + 6.0 * (1.0 * 0.95), rel=1e-3)


def test_rotation_risk_scales_projection():
    players = pd.DataFrame([_player(1, 1, "DEF", starts=2), _player(4, 1, "DEF", starts=1)])
    proj = projections.project(players, FIXTURES, start_gw=2, horizon=1, last_gw=3).set_index("id")
    assert proj.loc[4, "start_rate"] == 0.5
    assert proj.loc[4, "xp_next"] == pytest.approx(proj.loc[1, "xp_next"] / 2, rel=1e-2)


def test_injured_player_recovers_over_following_gameweeks():
    assert projections.availability("i", 0, 0) == 0.0
    assert 0 < projections.availability("i", 0, 1) < projections.availability("i", 0, 3) == 1.0
    assert projections.availability("d", 75, 0) == 0.75
    assert projections.availability("u", None, 5) == 0.0  # left the league: never comes back


def test_best_lineup_respects_formation_and_picks_captain():
    rows = (
        [{"id": 1, "position": "GKP", "xp_next": 4.0}, {"id": 2, "position": "GKP", "xp_next": 5.0}]
        + [{"id": 10 + i, "position": "DEF", "xp_next": 1.0 + i} for i in range(5)]
        + [{"id": 20 + i, "position": "MID", "xp_next": 6.0 + i} for i in range(5)]
        + [{"id": 30 + i, "position": "FWD", "xp_next": 0.5} for i in range(3)]
    )
    lineup = projections.best_lineup(pd.DataFrame(rows))
    xi = set(lineup["starting_xi"])
    assert len(xi) == 11
    assert 2 in xi and 1 not in xi                     # better keeper starts
    assert len(xi & {10, 11, 12, 13, 14}) >= 3          # minimum three defenders even though weak
    assert len(xi & {30, 31, 32}) >= 1                  # and one forward
    assert lineup["captain"] == 24 and lineup["vice_captain"] == 23
    assert lineup["bench"][0] == 1                     # spare keeper is first on the bench
    # after the 3-2-1 minimums, the 4th defender (2.0) beats a 2nd forward (0.5)
    assert lineup["formation"] == "4-5-1"


def test_fixture_ticker_ranks_easiest_run_first():
    ticker = projections.fixture_ticker(BOOTSTRAP, FIXTURES, start_gw=2, n_gws=2)
    order = [t["short_name"] for t in ticker["teams"]]
    # ALP: 2 then 3 (avg 2.5); GAM: blank (5) then a double (3,3 -> 2) = 3.5; BET: 5 then 3 = 4
    assert order == ["ALP", "GAM", "BET"]
