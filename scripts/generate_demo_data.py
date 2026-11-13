"""Generate a demo raw dataset shaped exactly like the real FPL API responses.

Why this exists: the live FPL API is only reachable from a machine with open
internet access (your laptop, or GitHub Actions) — not from this sandboxed
build environment. So this script fabricates realistic sample data with the
EXACT same schema the real `fetch.py` returns, which lets the rest of the
pipeline (clean -> metrics -> squad -> export) run and be verified end to end,
and gives the dashboard something to render before you've run the pipeline
for real.

Run it, then run the normal pipeline against the fake raw/ directory:

    python scripts/generate_demo_data.py                 # writes data/raw/
    python -c "from fpl_analytics import pipeline; pipeline.run_from_raw(1702239)"

`--out DIR` writes somewhere else, so you can try the demo without touching a
real data/raw/. Running the real `python -m fpl_analytics.pipeline <entry_id>`
overwrites data/raw/ with the live equivalents.
"""
from __future__ import annotations

import argparse
import json
import random
from pathlib import Path

random.seed(27)

REPO_ROOT = Path(__file__).resolve().parents[1]
RAW_DIR = REPO_ROOT / "data" / "raw"

TEAMS = [
    (1, "Arsenal", "ARS", 4), (2, "Aston Villa", "AVL", 3), (3, "Bournemouth", "BOU", 3),
    (4, "Brentford", "BRE", 3), (5, "Brighton", "BHA", 3), (6, "Chelsea", "CHE", 4),
    (7, "Crystal Palace", "CRY", 3), (8, "Everton", "EVE", 2), (9, "Fulham", "FUL", 2),
    (10, "Hull City", "HUL", 2), (11, "Ipswich Town", "IPS", 2), (12, "Leeds United", "LEE", 2),
    (13, "Liverpool", "LIV", 5), (14, "Man City", "MCI", 5), (15, "Man Utd", "MUN", 4),
    (16, "Newcastle", "NEW", 4), (17, "Nott'm Forest", "NFO", 3), (18, "Sunderland", "SUN", 2),
    (19, "Tottenham", "TOT", 4), (20, "Wolves", "WOL", 2),
]

# (first, last, team_id, position 1-4, price_tenths, total_points, form, minutes, ownership)
PLAYERS = [
    ("Yui", "Suzuki", 2, 1, 50, 62, 4.0, 405, 4.5),
    ("David", "Raya", 1, 1, 56, 71, 5.0, 450, 28.4),
    ("Robin", "Kinsky", 19, 1, 46, 44, 3.0, 360, 30.6),
    ("Martin", "Dubravka", 17, 1, 40, 38, 2.0, 405, 0.6),
    ("Oliwier", "Tzolakis", 13, 1, 40, 20, 1.0, 180, 0.2),
    ("Max", "Egan", 19, 2, 46, 55, 3.0, 450, 1.7),
    ("Nico", "O'Reilly", 14, 2, 50, 45, 2.0, 380, 5.1),
    ("Maxim", "De Cuyper", 5, 2, 45, 48, 3.0, 405, 2.2),
    ("Leif", "Ajer", 4, 2, 44, 40, 2.0, 400, 1.4),
    ("Riccardo", "Calafiori", 1, 2, 60, 58, 2.0, 420, 18.9),
    ("Ross", "Konsa", 2, 2, 44, 46, 2.0, 405, 4.6),
    ("Rico", "Hall", 15, 2, 45, 68, 4.0, 410, 6.9),
    ("Trevoh", "Chalobah", 6, 2, 51, 60, 4.0, 395, 7.8),
    ("Marcos", "Senesi", 3, 2, 46, 54, 3.0, 420, 9.4),
    ("Dean", "Egan-Riley", 7, 2, 50, 57, 3.0, 400, 8.1),
    ("Sepp", "van den Berg", 4, 2, 45, 42, 2.0, 390, 6.0),
    ("Bruno", "Fernandes", 15, 3, 90, 88, 6.0, 440, 24.1),
    ("Cole", "Palmer", 6, 3, 105, 76, 3.0, 400, 31.6),
    ("Bukayo", "Saka", 1, 3, 101, 82, 5.0, 420, 32.0),
    ("Antoine", "Semenyo", 3, 3, 76, 79, 6.0, 430, 18.3),
    ("Morgan", "Gibbs-White", 17, 3, 75, 70, 5.0, 410, 14.2),
    ("Jack", "Grealish", 8, 3, 67, 61, 4.0, 395, 10.7),
    ("Florian", "Wirtz", 13, 3, 80, 54, 3.0, 380, 22.4),
    ("Maghnes", "Akliouche", 2, 3, 65, 47, 3.0, 360, 5.6),
    ("Rayan", "Cherki", 14, 3, 65, 60, 4.0, 340, 8.8),
    ("Michael", "Groß", 5, 3, 56, 71, 6.0, 410, 26.9),
    ("Kiernan", "Dewsbury-Hall", 8, 3, 56, 58, 3.0, 420, 10.2),
    ("Jarrod", "Bowen", 7, 3, 78, 59, 4.0, 400, 12.0),
    ("Erling", "Haaland", 14, 4, 155, 101, 6.0, 430, 73.2),
    ("Alexander", "Isak", 13, 4, 104, 73, 4.0, 390, 24.6),
    ("Joao", "Pedro", 6, 4, 77, 66, 2.0, 400, 57.8),
    ("Ollie", "Watkins", 2, 4, 90, 55, 2.0, 370, 11.5),
    ("Igor", "Thiago", 4, 4, 80, 48, 2.0, 360, 9.2),
    ("Jean-Philippe", "Mateta", 7, 4, 75, 63, 4.0, 410, 13.8),
    ("Callum", "Thomas", 20, 4, 45, 51, 3.0, 380, 1.7),
    ("Josh", "King", 9, 3, 45, 33, 3.0, 310, 2.0),
    ("Marcus", "Barry", 14, 4, 50, 46, 4.0, 220, 22.2),
]

STATUS_POOL = ["a"] * 30 + ["d", "i"]  # mostly available, a few doubtful/injured


def build_bootstrap() -> dict:
    teams = [
        {"id": tid, "name": name, "short_name": short, "strength": strength,
         "strength_overall_home": strength + 1, "strength_overall_away": strength}
        for tid, name, short, strength in TEAMS
    ]
    elements = []
    for i, (first, last, team, pos, cost, pts, form, mins, own) in enumerate(PLAYERS, start=1):
        status = "a" if pts > 25 else random.choice(STATUS_POOL)
        elements.append({
            "id": i,
            "first_name": first,
            "second_name": last,
            "web_name": last,
            "team": team,
            "element_type": pos,
            "now_cost": cost,
            "total_points": pts,
            "form": str(form),
            "points_per_game": str(round(pts / 5, 1)),
            "minutes": mins,
            "goals_scored": random.randint(0, 9) if pos in (3, 4) else random.randint(0, 2),
            "assists": random.randint(0, 6),
            "clean_sheets": random.randint(0, 3) if pos in (1, 2) else 0,
            "bonus": random.randint(0, 10),
            "selected_by_percent": str(own),
            "ict_index": str(round(pts * random.uniform(1.1, 1.6), 1)),
            "status": status,
            "chance_of_playing_next_round": 75 if status == "d" else (0 if status == "i" else None),
            "starts": min(5, round(mins / 85)),
            "ep_next": str(form),
            "cost_change_start": random.choice([-1, 0, 0, 1, 2]),
            "news": "Knock - 75% chance of playing" if status == "d" else ("Hamstring injury" if status == "i" else ""),
        })

    events = []
    for gw in range(1, 39):
        events.append({
            "id": gw,
            "name": f"Gameweek {gw}",
            "is_current": gw == 5,
            "is_next": gw == 6,
            "finished": gw <= 5,
            "deadline_time": f"2026-{8 + (gw // 4):02d}-{(gw % 28) + 1:02d}T11:00:00Z",
            "average_entry_score": [54, 49, 57, 51, 46][gw - 1] if gw <= 5 else 0,
            "highest_score": [121, 112, 130, 104, 98][gw - 1] if gw <= 5 else None,
        })

    chips = [{"name": n, "start_event": s, "stop_event": e}
             for n in ("wildcard", "freehit", "bboost", "3xc") for s, e in ((1, 19), (20, 38))]
    return {"elements": elements, "teams": teams, "events": events, "chips": chips,
            "game_settings": {"max_extra_free_transfers": 4}, "total_players": 11_000_000}


def build_fixtures(bootstrap: dict) -> list:
    team_ids = [t["id"] for t in bootstrap["teams"]]
    fixtures = []
    fid = 1
    for gw in range(1, 13):
        shuffled = team_ids[:]
        random.shuffle(shuffled)
        for i in range(0, len(shuffled), 2):
            if i + 1 >= len(shuffled):
                continue
            fixtures.append({
                "id": fid,
                "event": gw,
                "team_h": shuffled[i],
                "team_a": shuffled[i + 1],
                "team_h_difficulty": random.randint(2, 5),
                "team_a_difficulty": random.randint(2, 5),
                "finished": gw <= 5,
                "team_h_score": random.randint(0, 3) if gw <= 5 else None,
                "team_a_score": random.randint(0, 3) if gw <= 5 else None,
                "kickoff_time": f"2026-{8 + (gw // 4):02d}-{(gw % 28) + 1:02d}T14:00:00Z",
            })
            fid += 1
    return fixtures


def build_entry(entry_id: int) -> dict:
    return {
        "id": entry_id,
        "player_first_name": "Srinath",
        "player_last_name": "M",
        "name": "FPL_SRI",
        "summary_overall_points": 290,
        "summary_overall_rank": 45161,
        "started_event": 1,
        "leagues": {"classic": [
            {"id": 314, "name": "Overall", "league_type": "s", "entry_rank": 45161, "rank_count": 11_000_000},
            {"id": DEMO_LEAGUE_ID, "name": "Office League", "league_type": "x",
             "entry_rank": 3, "entry_last_rank": 5, "rank_count": len(RIVALS) + 1},
        ], "h2h": []},
    }


def build_entry_history(entry_id: int) -> dict:
    # Consistent with the known data point: GW5 = 59 pts, overall rank 45,161,
    # and a +52,027 rank climb that week (so GW4 overall rank = 97,188).
    rows = [
        {"event": 1, "points": 85, "total_points": 85, "rank": 1_800_000,
         "overall_rank": 1_800_000, "bank": 2, "value": 1000,
         "event_transfers": 0, "event_transfers_cost": 0, "points_on_bench": 11},
        {"event": 2, "points": 61, "total_points": 146, "rank": 2_100_000,
         "overall_rank": 980_000, "bank": 2, "value": 1002,
         "event_transfers": 1, "event_transfers_cost": 0, "points_on_bench": 6},
        {"event": 3, "points": 58, "total_points": 204, "rank": 2_300_000,
         "overall_rank": 540_000, "bank": 3, "value": 1004,
         "event_transfers": 1, "event_transfers_cost": 0, "points_on_bench": 9},
        {"event": 4, "points": 47, "total_points": 251, "rank": 3_000_000,
         "overall_rank": 97_188, "bank": 3, "value": 1006,
         "event_transfers": 1, "event_transfers_cost": 0, "points_on_bench": 4},
        {"event": 5, "points": 59, "total_points": 310, "rank": 900_000,
         "overall_rank": 45_161, "bank": 3, "value": 1008,
         "event_transfers": 2, "event_transfers_cost": 4, "points_on_bench": 7},
    ]
    past = [
        {"season_name": "2024/25", "total_points": 2051, "rank": 2_950_000, "rank_percentage": "27"},
        {"season_name": "2025/26", "total_points": 2187, "rank": 1_410_000, "rank_percentage": "12"},
    ]
    return {"current": rows, "past": past, "chips": [{"name": "wildcard", "event": 4, "time": "2026-09-13T10:00:00Z"}]}


def build_entry_picks(entry_id: int) -> dict:
    # Matches the GW5 screenshot squad: Kinsky; Konsa, Calafiori (C), Hall;
    # Palmer, Cherki, Dewsbury-Hall, Saka, Groß; Barry, Haaland.
    # Bench: Dubravka, Joao Pedro, Thomas, [one more sub].
    name_to_id = {f"{p[0]} {p[1]}": i for i, p in enumerate(PLAYERS, start=1)}

    def pick(name: str, slot: int, mult: int, captain=False, vice=False):
        return {
            "element": name_to_id[name],
            "position": slot,
            "multiplier": mult,
            "is_captain": captain,
            "is_vice_captain": vice,
        }

    picks = [
        pick("Robin Kinsky", 1, 1),
        pick("Ross Konsa", 2, 1),
        pick("Riccardo Calafiori", 3, 2, captain=True),
        pick("Rico Hall", 4, 1),
        pick("Cole Palmer", 5, 1),
        pick("Rayan Cherki", 6, 1),
        pick("Kiernan Dewsbury-Hall", 7, 1, vice=True),
        pick("Bukayo Saka", 8, 1),
        pick("Michael Groß", 9, 1),
        pick("Marcus Barry", 10, 1),
        pick("Erling Haaland", 11, 1),
        pick("Martin Dubravka", 12, 0),
        pick("Joao Pedro", 13, 0),
        pick("Callum Thomas", 14, 0),
        pick("Josh King", 15, 0),
    ]
    return {"picks": picks, "entry_history": {"event": 5, "points": 59}}


def build_entry_transfers(entry_id: int) -> list:
    return [
        {"element_in": 1, "element_out": 2, "element_in_cost": 50, "event": 4, "time": "2026-09-13T10:00:00Z"},
        {"element_in": 3, "element_out": 4, "element_in_cost": 45, "event": 5, "time": "2026-09-20T10:00:00Z"},
    ]


def build_event_live(bootstrap: dict) -> dict:
    """Fake /event/<gw>/live/ payloads for gameweeks 1-5, keyed by gameweek."""
    live = {}
    for gw in range(1, 6):
        elements = []
        for el in bootstrap["elements"]:
            mins = random.choice([0, 0, 60, 90, 90, 90]) if el["minutes"] < 300 else random.choice([60, 90, 90, 90])
            goals = random.choices([0, 1, 2], weights=[70, 24, 6])[0] if el["element_type"] in (3, 4) and mins else 0
            assists = random.choices([0, 1], weights=[80, 20])[0] if mins else 0
            cs = 1 if mins >= 60 and el["element_type"] <= 2 and random.random() < 0.35 else 0
            bonus = random.choices([0, 1, 2, 3], weights=[70, 14, 10, 6])[0] if mins else 0
            pts = (2 if mins >= 60 else (1 if mins else 0)) + goals * (6 if el["element_type"] == 3 else 4 if el["element_type"] == 4 else 6) \
                  + assists * 3 + cs * (4 if el["element_type"] <= 2 else 1 if el["element_type"] == 3 else 0) + bonus
            elements.append({"id": el["id"], "stats": {
                "minutes": mins, "total_points": pts, "goals_scored": goals, "assists": assists,
                "clean_sheets": cs, "goals_conceded": 0, "saves": 0, "bonus": bonus, "bps": bonus * 10,
                "yellow_cards": 0, "red_cards": 0,
                "expected_goals": str(round(random.uniform(0, 0.9), 2)) if mins else "0.00",
                "expected_assists": str(round(random.uniform(0, 0.5), 2)) if mins else "0.00",
                "expected_goal_involvements": "0.00", "defensive_contribution": 0}})
        live[gw] = {"elements": elements}
    return live


def build_picks_by_gw(entry_id: int) -> dict:
    """Same 15-man squad every week (demo), with GW5 captain Calafiori and one auto-sub."""
    final = build_entry_picks(entry_id)
    out = {}
    for gw in range(1, 6):
        picks = [dict(p) for p in final["picks"]]
        payload = {"picks": picks, "automatic_subs": []}
        if gw == 3:  # demo: bench player replaces a starter who did not play
            payload["automatic_subs"] = [{"element_in": picks[11]["element"], "element_out": picks[9]["element"], "event": 3}]
        out[gw] = payload
    return out


DEMO_LEAGUE_ID = 900001
# (entry_id, team, manager, points per GW 1-5)
RIVALS = [
    (5001, "Hakuna Matata", "Ama Owusu", [79, 70, 52, 55, 61]),
    (5002, "Klopp Dogg", "Ben Ito", [70, 66, 61, 50, 63]),
    (5003, "Saka Potatoes", "Chloe Park", [62, 58, 65, 49, 55]),
    (5004, "Expected Toulouse", "Dev Patel", [58, 60, 59, 47, 52]),
    (5005, "Murder on Zidane's Floor", "Erin Walsh", [55, 52, 50, 61, 49]),
]


def _cumulative(points: list[int]) -> list[dict]:
    total, rows = 0, []
    for gw, p in enumerate(points, start=1):
        total += p
        rows.append({"event": gw, "points": p, "total_points": total})
    return rows


def build_mini_leagues(entry_id: int, my_history: dict) -> tuple[list, dict]:
    mine = [r["points"] - r["event_transfers_cost"] for r in my_history["current"]]
    managers = [(entry_id, "FPL_SRI", "Srinath M", mine)] + RIVALS
    ranked = sorted(managers, key=lambda m: -sum(m[3]))
    before = sorted(managers, key=lambda m: -sum(m[3][:-1]))
    last_rank = {m[0]: i for i, m in enumerate(before, start=1)}
    standings = [{
        "entry": eid, "entry_name": team, "player_name": who, "rank": i, "rank_sort": i,
        "last_rank": last_rank[eid], "event_total": pts[-1], "total": sum(pts),
    } for i, (eid, team, who, pts) in enumerate(ranked, start=1)]
    league = {"league": {"id": DEMO_LEAGUE_ID, "name": "Office League", "start_event": 1, "league_type": "x"},
              "standings": standings, "has_more": False}
    histories = {str(eid): _cumulative(pts) for eid, _, _, pts in RIVALS}
    return [league], histories


def main(entry_id: int = 1702239, raw_dir: Path = RAW_DIR) -> None:
    raw_dir.mkdir(parents=True, exist_ok=True)
    bootstrap = build_bootstrap()
    history = build_entry_history(entry_id)
    mini_leagues, rival_histories = build_mini_leagues(entry_id, history)
    payload = {
        "bootstrap": bootstrap,
        "fixtures": build_fixtures(bootstrap),
        "entry": build_entry(entry_id),
        "entry_history": history,
        "mini_leagues": mini_leagues,
        "rival_histories": rival_histories,
        "entry_picks": build_entry_picks(entry_id),
        "entry_transfers": build_entry_transfers(entry_id),
        "event_live": build_event_live(bootstrap),
        "picks_by_gw": build_picks_by_gw(entry_id),
    }
    for name, data in payload.items():
        (raw_dir / f"{name}.json").write_text(json.dumps(data, indent=2))
    print(f"Demo raw data written to {raw_dir} (entry_id={entry_id}, current_event=5)")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Write a demo raw FPL dataset.")
    parser.add_argument("--out", type=Path, default=RAW_DIR, help="Directory to write (default: data/raw)")
    parser.add_argument("--entry-id", type=int, default=1702239)
    args = parser.parse_args()
    main(args.entry_id, args.out)
