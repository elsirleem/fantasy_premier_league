"""Expected-points (xP) projections — the engine behind captaincy and transfers.

A deliberately transparent model, so every number on the dashboard can be
explained in a sentence:

    xP(player, gw) = base_rate × start_rate × availability(gw) × Σ fixture_factor

base_rate       points per appearance: a blend of recent form and season-long
                points per game (FORM_WEIGHT).
start_rate      share of their club's finished matches the player started —
                rotation risk (a backup goalkeeper is ~0).
availability    chance_of_playing_next_round for the next gameweek; flagged
                players are then assumed to recover linearly over RECOVERY_GWS
                gameweeks. Players who have left the league ('u') stay at 0.
fixture_factor  FPL's fixture difficulty rating (1 easiest … 5 hardest) mapped to
                a multiplier — steeper for goalkeepers/defenders, whose clean
                sheets swing more with the opponent — times a small home/away
                nudge. A blank gameweek sums to 0; a double sums both fixtures.
"""
from __future__ import annotations

from collections import defaultdict

import pandas as pd

FORM_WEIGHT = 0.5
RECOVERY_GWS = 3
DEFAULT_HORIZON = 5

FDR_FACTOR = {
    "defensive": {1: 1.30, 2: 1.15, 3: 1.00, 4: 0.85, 5: 0.70},  # GKP / DEF
    "attacking": {1: 1.20, 2: 1.10, 3: 1.00, 4: 0.90, 5: 0.80},  # MID / FWD
}
HOME_FACTOR = {True: 1.05, False: 0.95}
DEFENSIVE_POSITIONS = {"GKP", "DEF"}
GONE_STATUSES = {"u", "n"}   # left the club / not eligible — no return expected
OUT_STATUSES = {"i", "s"}    # injured / suspended

# Starting XI rules: exactly one keeper, then at least 3-2-1 outfield.
FORMATION_MIN = {"GKP": 1, "DEF": 3, "MID": 2, "FWD": 1}
FORMATION_MAX = {"GKP": 1, "DEF": 5, "MID": 5, "FWD": 3}


# ---------------------------------------------------------------------------
# Gameweek / fixture helpers
# ---------------------------------------------------------------------------
def current_gameweek(bootstrap: dict) -> int | None:
    events = bootstrap["events"]
    cur = next((e["id"] for e in events if e.get("is_current")), None)
    if cur is not None:
        return cur
    finished = [e["id"] for e in events if e.get("finished")]
    return max(finished) if finished else None


def next_gameweek(bootstrap: dict) -> int | None:
    """The gameweek whose deadline comes next, or None once the season is over."""
    events = bootstrap["events"]
    nxt = next((e["id"] for e in events if e.get("is_next")), None)
    if nxt is not None:
        return nxt
    last = max(e["id"] for e in events)
    cur = current_gameweek(bootstrap)
    if cur is None:
        return min(e["id"] for e in events)
    return cur + 1 if cur < last else None


def last_gameweek(bootstrap: dict) -> int:
    return max(e["id"] for e in bootstrap["events"])


def team_games_played(fixtures: list) -> dict[int, int]:
    """Finished matches per club — the denominator for start_rate."""
    games: dict[int, int] = defaultdict(int)
    for f in fixtures:
        if f.get("finished") or f.get("finished_provisional"):
            games[f["team_h"]] += 1
            games[f["team_a"]] += 1
    return dict(games)


def fixtures_by_team_gw(fixtures: list, gameweeks: list[int]) -> dict[tuple[int, int], list[dict]]:
    """{(team_id, gw): [{opponent, is_home, difficulty, kickoff_time}, ...]}."""
    wanted = set(gameweeks)
    out: dict[tuple[int, int], list[dict]] = defaultdict(list)
    for f in sorted(fixtures, key=lambda f: (f.get("event") or 0, f.get("kickoff_time") or "")):
        gw = f.get("event")
        if gw not in wanted:
            continue
        out[(f["team_h"], gw)].append({
            "opponent": f["team_a"], "is_home": True,
            "difficulty": f.get("team_h_difficulty") or 3, "kickoff_time": f.get("kickoff_time"),
        })
        out[(f["team_a"], gw)].append({
            "opponent": f["team_h"], "is_home": False,
            "difficulty": f.get("team_a_difficulty") or 3, "kickoff_time": f.get("kickoff_time"),
        })
    return dict(out)


def fixture_factor(position: str, fixtures: list[dict]) -> float:
    """Sum of difficulty × venue multipliers across a gameweek's fixtures."""
    table = FDR_FACTOR["defensive" if position in DEFENSIVE_POSITIONS else "attacking"]
    return sum(table.get(int(f["difficulty"]), 1.0) * HOME_FACTOR[bool(f["is_home"])] for f in fixtures)


def availability(status: str, chance, offset: int) -> float:
    """Probability the player is available `offset` gameweeks after the next one."""
    if status in GONE_STATUSES:
        return 0.0
    if chance is None or pd.isna(chance):
        p0 = 0.0 if status in OUT_STATUSES else (0.75 if status == "d" else 1.0)
    else:
        p0 = max(0.0, min(1.0, float(chance) / 100.0))
    if offset <= 0:
        return p0
    return p0 + (1.0 - p0) * min(1.0, offset / RECOVERY_GWS)


# ---------------------------------------------------------------------------
# The projection itself
# ---------------------------------------------------------------------------
def project(players: pd.DataFrame, fixtures: list, start_gw: int,
            horizon: int = DEFAULT_HORIZON, last_gw: int = 38) -> pd.DataFrame:
    """Add xP columns for gameweeks start_gw .. start_gw + horizon - 1.

    Expects the cleaned players table (clean.players_df). Adds:
    base_rate, start_rate, avail_next, xp_gw<N> per gameweek, xp_next, xp_horizon.
    """
    gws = [g for g in range(start_gw, start_gw + horizon) if g <= last_gw]
    fx = fixtures_by_team_gw(fixtures, gws)
    games = team_games_played(fixtures)

    df = players.copy()
    form = pd.to_numeric(df["form"], errors="coerce").fillna(0.0)
    ppg = pd.to_numeric(df["points_per_game"], errors="coerce").fillna(0.0)
    df["base_rate"] = (FORM_WEIGHT * form + (1 - FORM_WEIGHT) * ppg).round(3)

    team_games = df["team"].map(games).fillna(0).astype(float)
    starts = pd.to_numeric(df.get("starts"), errors="coerce") if "starts" in df else None
    if starts is not None and starts.notna().any():
        rate = starts.fillna(0) / team_games.where(team_games > 0)
    else:  # older payloads without 'starts': fall back to share of available minutes
        rate = df["minutes"] / (90.0 * team_games.where(team_games > 0))
    df["start_rate"] = rate.fillna(1.0).clip(0.0, 1.0).round(3)  # no games yet -> assume nailed

    xp_cols = []
    for k, gw in enumerate(gws):
        col = f"xp_gw{gw}"
        xp_cols.append(col)
        df[col] = [
            round(base * start * availability(status, chance, k)
                  * fixture_factor(pos, fx.get((team, gw), [])), 2)
            for base, start, status, chance, pos, team in zip(
                df["base_rate"], df["start_rate"], df["status"],
                df["chance_of_playing_next_round"], df["position"], df["team"])
        ]
    df["avail_next"] = [availability(s, c, 0) for s, c in
                        zip(df["status"], df["chance_of_playing_next_round"])]
    df["xp_next"] = df[xp_cols[0]] if xp_cols else 0.0
    df["xp_horizon"] = df[xp_cols].sum(axis=1).round(2) if xp_cols else 0.0
    df.attrs["projection_gameweeks"] = gws
    return df


def xp_columns(proj: pd.DataFrame) -> list[str]:
    return [f"xp_gw{gw}" for gw in proj.attrs.get("projection_gameweeks", [])]


# ---------------------------------------------------------------------------
# Presentation helpers
# ---------------------------------------------------------------------------
def team_fixture_strip(bootstrap: dict, fixtures: list, gameweeks: list[int]) -> dict[int, list[dict]]:
    """Per club: one entry per gameweek with its fixtures (empty list = blank)."""
    short = {t["id"]: t["short_name"] for t in bootstrap["teams"]}
    fx = fixtures_by_team_gw(fixtures, gameweeks)
    strip = {}
    for t in bootstrap["teams"]:
        strip[t["id"]] = [
            {"gw": gw, "fixtures": [
                {"opponent": short.get(f["opponent"], "?"), "is_home": f["is_home"],
                 "difficulty": int(f["difficulty"])}
                for f in fx.get((t["id"], gw), [])
            ]}
            for gw in gameweeks
        ]
    return strip


def fixture_ticker(bootstrap: dict, fixtures: list, start_gw: int, n_gws: int = 6,
                   highlight_team_ids: set[int] | None = None) -> dict:
    """Every club's next n_gws fixtures, easiest run first (lower avg difficulty).

    A blank gameweek counts as difficulty 5 (no points available), a double
    as the mean of its two fixtures minus one (two chances to score).
    """
    last = last_gameweek(bootstrap)
    gws = [g for g in range(start_gw, start_gw + n_gws) if g <= last]
    strip = team_fixture_strip(bootstrap, fixtures, gws)
    highlight_team_ids = highlight_team_ids or set()
    rows = []
    for t in bootstrap["teams"]:
        scores = []
        for cell in strip[t["id"]]:
            diffs = [f["difficulty"] for f in cell["fixtures"]]
            if not diffs:
                scores.append(5.0)
            elif len(diffs) == 1:
                scores.append(float(diffs[0]))
            else:
                scores.append(max(1.0, sum(diffs) / len(diffs) - 1.0))
        rows.append({
            "team_id": t["id"], "team": t["name"], "short_name": t["short_name"],
            "in_squad": t["id"] in highlight_team_ids,
            "avg_difficulty": round(sum(scores) / len(scores), 2) if scores else None,
            "gameweeks": strip[t["id"]],
        })
    rows.sort(key=lambda r: (r["avg_difficulty"] if r["avg_difficulty"] is not None else 9, r["team"]))
    return {"gameweeks": gws, "teams": rows}


def best_lineup(squad: pd.DataFrame) -> dict:
    """Pick the highest-xP legal XI from a 15-man squad.

    `squad` needs columns id, position, xp_next. Greedy is optimal here: fill
    each position's minimum with its best players, then the remaining outfield
    places with the best of the rest (the per-position maximums can't bind with
    a legal 2-5-5-3 squad, but are respected anyway).
    """
    ranked = squad.sort_values(["xp_next", "id"], ascending=[False, True])
    chosen: list[int] = []
    counts = {pos: 0 for pos in FORMATION_MIN}
    for pos, need in FORMATION_MIN.items():
        for pid in ranked[ranked["position"] == pos]["id"].head(need):
            chosen.append(int(pid))
            counts[pos] += 1
    for _, row in ranked.iterrows():
        if len(chosen) >= 11:
            break
        pid, pos = int(row["id"]), row["position"]
        if pid in chosen or pos == "GKP" or counts[pos] >= FORMATION_MAX[pos]:
            continue
        chosen.append(pid)
        counts[pos] += 1

    order = {"GKP": 0, "DEF": 1, "MID": 2, "FWD": 3}
    xi = ranked[ranked["id"].isin(chosen)].copy()
    xi["_o"] = xi["position"].map(order)
    xi = xi.sort_values(["_o", "xp_next"], ascending=[True, False])
    bench = ranked[~ranked["id"].isin(chosen)].copy()
    # bench slot 1 is always the spare keeper, then outfield by xP
    bench["_o"] = (bench["position"] != "GKP").astype(int)
    bench = bench.sort_values(["_o", "xp_next"], ascending=[True, False])

    by_xp = xi.sort_values(["xp_next", "id"], ascending=[False, True])["id"].tolist()
    return {
        "starting_xi": [int(i) for i in xi["id"]],
        "bench": [int(i) for i in bench["id"]],
        "captain": int(by_xp[0]) if by_xp else None,
        "vice_captain": int(by_xp[1]) if len(by_xp) > 1 else None,
        "formation": f"{counts['DEF']}-{counts['MID']}-{counts['FWD']}",
        "xp_total": round(float(xi["xp_next"].sum()) + (float(xi["xp_next"].max()) if len(xi) else 0.0), 2),
    }
