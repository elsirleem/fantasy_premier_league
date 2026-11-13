"""Checks for free-transfer banking, selling prices and the transfer planner — run with: pytest"""
import pandas as pd

from fpl_analytics import transfers


def _history(transfers_by_gw):
    return [{"event": gw, "event_transfers": n} for gw, n in transfers_by_gw.items()]


def test_free_transfers_bank_one_per_week_up_to_cap():
    # no transfers in GW2-9: banks 1 per deadline, capped at 5
    hist = _history({gw: 0 for gw in range(1, 10)})
    assert transfers.estimate_free_transfers(hist, [], started_event=1, next_gw=4) == 3
    assert transfers.estimate_free_transfers(hist, [], started_event=1, next_gw=10) == 5


def test_transfers_use_up_the_bank_and_hits_floor_it_at_zero():
    hist = _history({1: 0, 2: 1, 3: 3})  # GW3: 3 transfers with only 1 free (two were hits)
    assert transfers.estimate_free_transfers(hist, [], started_event=1, next_gw=4) == 1


def test_wildcard_and_free_hit_leave_the_bank_untouched():
    hist = _history({1: 0, 2: 0, 3: 9, 4: 0})
    chips = [{"name": "wildcard", "event": 3}]
    # GW2 -> 1, GW3 -> 2 (wildcard: 9 transfers cost nothing), GW4 -> 3, GW5 -> 4
    assert transfers.estimate_free_transfers(hist, chips, started_event=1, next_gw=5) == 4


def test_matches_real_season_shape():
    # ghost_fc 2026/27 GW1-10 transfers, wildcard GW4 -> 2 free transfers for GW11
    made = {1: 0, 2: 1, 3: 1, 4: 0, 5: 0, 6: 1, 7: 2, 8: 1, 9: 1, 10: 1}
    chips = [{"name": "wildcard", "event": 4}, {"name": "3xc", "event": 7}]
    assert transfers.estimate_free_transfers(_history(made), chips, 1, 11) == 2


def test_late_joiner_and_preseason():
    assert transfers.estimate_free_transfers([], [], started_event=5, next_gw=5) is None
    assert transfers.estimate_free_transfers(_history({5: 0}), [], started_event=5, next_gw=6) == 1


def test_selling_price_keeps_half_of_a_rise_rounded_down():
    assert transfers.selling_price(now_cost=53, purchase_cost=50) == 51   # +0.3 -> +0.1
    assert transfers.selling_price(now_cost=54, purchase_cost=50) == 52   # +0.4 -> +0.2
    assert transfers.selling_price(now_cost=47, purchase_cost=50) == 47   # falls in full


def test_purchase_price_uses_latest_transfer_in_or_opening_price():
    players = pd.DataFrame([{"id": 1, "now_cost": 60, "cost_change_start": 5},
                            {"id": 2, "now_cost": 80, "cost_change_start": 0}])
    tx = [{"element_in": 2, "element_out": 9, "element_in_cost": 75, "event": 3, "time": "a"},
          {"element_in": 2, "element_out": 8, "element_in_cost": 78, "event": 6, "time": "b"}]
    assert transfers.purchase_prices([1, 2], tx, players) == {1: 55, 2: 78}


def test_chips_available_per_half_season():
    bootstrap = {"chips": [{"name": "wildcard", "start_event": 2, "stop_event": 19},
                           {"name": "bboost", "start_event": 1, "stop_event": 19},
                           {"name": "wildcard", "start_event": 20, "stop_event": 38}]}
    used = [{"name": "wildcard", "event": 4}]
    assert [c["name"] for c in transfers.chips_available(bootstrap, used, 11)] == ["bboost"]
    assert [c["name"] for c in transfers.chips_available(bootstrap, used, 21)] == ["wildcard"]


def test_pending_transfers_update_the_squad():
    tx = [{"element_in": 7, "element_out": 2, "event": 11, "time": "x"},
          {"element_in": 5, "element_out": 6, "event": 10, "time": "y"}]
    pending = transfers.pending_transfers(tx, next_gw=11)
    assert transfers.apply_pending([1, 2, 3], pending) == [1, 7, 3]


PROJ = pd.DataFrame([
    # squad
    {"id": 1, "web_name": "Owned Bad", "team": 1, "team_short": "A", "position": "MID", "now_cost": 50,
     "xp_next": 1.0, "xp_horizon": 5.0, "status": "a", "selected_by_percent": 1.0},
    {"id": 2, "web_name": "Owned Good", "team": 2, "team_short": "B", "position": "MID", "now_cost": 90,
     "xp_next": 7.0, "xp_horizon": 35.0, "status": "a", "selected_by_percent": 1.0},
    # market
    {"id": 3, "web_name": "Star Too Pricey", "team": 3, "team_short": "C", "position": "MID", "now_cost": 120,
     "xp_next": 9.0, "xp_horizon": 45.0, "status": "a", "selected_by_percent": 50.0},
    {"id": 4, "web_name": "Affordable", "team": 4, "team_short": "D", "position": "MID", "now_cost": 55,
     "xp_next": 5.0, "xp_horizon": 25.0, "status": "a", "selected_by_percent": 5.0},
    {"id": 5, "web_name": "Wrong Club", "team": 2, "team_short": "B", "position": "MID", "now_cost": 55,
     "xp_next": 6.0, "xp_horizon": 30.0, "status": "a", "selected_by_percent": 5.0},
    {"id": 6, "web_name": "Defender", "team": 5, "team_short": "E", "position": "DEF", "now_cost": 40,
     "xp_next": 9.0, "xp_horizon": 50.0, "status": "a", "selected_by_percent": 5.0},
])


def test_plan_respects_budget_position_and_club_limit():
    sell = {1: 50, 2: 90}
    moves = transfers.plan_transfers([1, 2], PROJ, bank=5, sell_prices=sell, max_moves=3, club_limit=1)
    assert len(moves) == 1
    m = moves[0]
    # can't afford the star (50 + 5 < 120), defender is the wrong position,
    # "Wrong Club" would be a second player from club 2 (limit 1 here)
    assert m["out"]["id"] == 1 and m["in"]["id"] == 4
    assert m["gain"] == 20.0
    assert m["bank_after_m"] == 0.0


def test_plan_stops_when_no_move_improves_the_squad():
    sell = {2: 90}
    assert transfers.plan_transfers([2], PROJ[PROJ["id"] != 3], bank=0, sell_prices=sell) == []


def _move(in_by_gw, out_by_gw):
    return {"in": {"xp_by_gw": in_by_gw}, "out": {"xp_by_gw": out_by_gw},
            "gain": sum(in_by_gw) - sum(out_by_gw)}


def test_hit_only_pays_for_the_weeks_before_the_move_would_be_free():
    # +14 over five weeks, but only +2 in the one week you'd be waiting: wait, don't pay 4
    slow_burner = _move([5, 7, 7, 7, 7], [3, 4, 4, 4, 4])
    assert slow_burner["gain"] > transfers.HIT_COST
    assert not transfers.hit_worth_it(slow_burner, index=2, free_transfers=2)
    # an injured starter: +6 straight away justifies the hit
    urgent = _move([6, 6, 6, 6, 6], [0, 3, 6, 6, 6])
    assert transfers.hit_worth_it(urgent, index=2, free_transfers=2)
    # the second extra move waits two weeks, so two weeks of gain count
    assert transfers.early_gain(slow_burner, 2) == 5
    assert transfers.hit_worth_it(slow_burner, index=3, free_transfers=2)


def test_plan_skips_positions_with_nobody_affordable():
    # the only goalkeeper on the market costs more than selling ours + the bank
    proj = pd.concat([PROJ, pd.DataFrame([
        {"id": 7, "web_name": "Our Keeper", "team": 6, "team_short": "F", "position": "GKP", "now_cost": 40,
         "xp_next": 1.0, "xp_horizon": 5.0, "status": "a", "selected_by_percent": 1.0},
        {"id": 8, "web_name": "Dear Keeper", "team": 7, "team_short": "G", "position": "GKP", "now_cost": 60,
         "xp_next": 6.0, "xp_horizon": 30.0, "status": "a", "selected_by_percent": 1.0},
    ])], ignore_index=True)
    moves = transfers.plan_transfers([7, 1], proj, bank=5, sell_prices={7: 40, 1: 50}, max_moves=2)
    assert [m["out"]["id"] for m in moves] == [1]  # keeper can't be upgraded, the midfielder can
