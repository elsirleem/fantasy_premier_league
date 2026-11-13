"""Mini-league comparison: where you stand against the people you actually play.

Uses the public classic-league standings endpoint plus each tracked rival's
gameweek history. Only invitational ('x') classic leagues are treated as
mini-leagues — the system leagues (Overall, your country, your club …) run to
millions of entries and are already covered by overall rank.
"""
from __future__ import annotations

MAX_LEAGUES = 5
MAX_STANDINGS_PAGES = 4        # 50 managers per page
MAX_RIVAL_HISTORIES = 30       # API calls are one per rival, across all leagues
TOP_N = 3
NEIGHBOURS = 2
MAX_RIVALS_PER_LEAGUE = 7      # + you = 8 lines on the race chart
STANDINGS_ROWS = 10


def private_classic_leagues(entry: dict, max_leagues: int = MAX_LEAGUES) -> list[dict]:
    classic = entry.get("leagues", {}).get("classic", [])
    return [lg for lg in classic if lg.get("league_type") == "x"][:max_leagues]


def _sorted(rows: list[dict]) -> list[dict]:
    return sorted(rows, key=lambda r: (r.get("rank_sort") or r.get("rank") or 0))


def select_rivals(standings: list[dict], entry_id: int, top_n: int = TOP_N,
                  neighbours: int = NEIGHBOURS, cap: int = MAX_RIVALS_PER_LEAGUE) -> list[int]:
    """Who's worth tracking: the leader, the managers either side of you, then the podium."""
    ids = [r["entry"] for r in _sorted(standings)]
    picked: list[int] = []

    def add(i: int) -> None:
        if i != entry_id and i not in picked:
            picked.append(i)

    if ids:
        add(ids[0])
    if entry_id in ids:
        k = ids.index(entry_id)
        for i in reversed(ids[max(0, k - neighbours):k]):
            add(i)
        for i in ids[k + 1:k + 1 + neighbours]:
            add(i)
    for i in ids[:top_n]:
        add(i)
    return picked[:cap]


def _cumulative_from(history_rows: list[dict], start_event: int) -> dict[int, int]:
    """League points per gameweek: overall total minus whatever came before the league started."""
    by_gw = {r["event"]: r["total_points"] for r in history_rows}
    base = by_gw.get(start_event - 1, 0) if start_event > 1 else 0
    return {gw: tot - base for gw, tot in by_gw.items() if gw >= start_event}


def summarize_league(league_payload: dict, entry_id: int, my_history: list[dict],
                     rival_histories: dict[str, list[dict]], meta: dict | None = None,
                     current_gw: int | None = None) -> dict:
    meta = meta or {}
    league = league_payload["league"]
    rows = _sorted(league_payload["standings"])
    start_event = int(league.get("start_event") or 1)

    you = next((r for r in rows if r["entry"] == entry_id), None)
    mine = _cumulative_from(my_history, start_event)
    my_total = you["total"] if you else (mine[max(mine)] if mine else 0)
    your_rank = (you or {}).get("rank") or meta.get("entry_rank")
    your_last_rank = (you or {}).get("last_rank") or meta.get("entry_last_rank")

    def table_row(r: dict) -> dict:
        last = r.get("last_rank") or r.get("rank")
        return {
            "rank": r["rank"], "last_rank": r.get("last_rank"),
            "movement": (last - r["rank"]) if last else 0,
            "entry": r["entry"], "entry_name": r.get("entry_name"), "player_name": r.get("player_name"),
            "event_total": r.get("event_total"), "total": r.get("total"),
            "gap": r.get("total", 0) - my_total, "is_you": r["entry"] == entry_id,
        }

    shown = rows[:STANDINGS_ROWS]
    if you and you not in shown:
        k = rows.index(you)
        shown = shown + rows[max(STANDINGS_ROWS, k - 2):k + 3]

    gws = sorted(mine) if mine else []
    if current_gw:
        gws = [g for g in gws if g <= current_gw]
    rival_ids = select_rivals(rows, entry_id)
    by_entry = {r["entry"]: r for r in rows}
    series = [{
        "entry": entry_id, "entry_name": (you or {}).get("entry_name"),
        "player_name": (you or {}).get("player_name"), "rank": your_rank, "is_you": True,
        "cumulative": [mine.get(g) for g in gws],
    }]
    for rid in rival_ids:
        hist = rival_histories.get(str(rid))
        if not hist:
            continue
        cum = _cumulative_from(hist, start_event)
        r = by_entry.get(rid, {})
        series.append({
            "entry": rid, "entry_name": r.get("entry_name"), "player_name": r.get("player_name"),
            "rank": r.get("rank"), "is_you": False,
            "cumulative": [cum.get(g) for g in gws],
        })

    leader = rows[0] if rows else None
    return {
        "id": league["id"], "name": league.get("name"), "start_event": start_event,
        "size": meta.get("rank_count") or (None if league_payload.get("has_more") else len(rows)),
        "your_rank": your_rank, "your_last_rank": your_last_rank,
        "your_total": my_total,
        "leader_name": leader.get("entry_name") if leader else None,
        "gap_to_leader": (my_total - leader["total"]) if leader else None,
        "standings": [table_row(r) for r in shown],
        "race": {"gameweeks": gws, "series": series},
    }


def summarize_leagues(entry: dict, entry_id: int, my_history: list[dict], league_payloads: list[dict],
                      rival_histories: dict[str, list[dict]], current_gw: int | None = None) -> list[dict]:
    meta = {lg["id"]: lg for lg in entry.get("leagues", {}).get("classic", [])}
    return [
        summarize_league(lp, entry_id, my_history, rival_histories, meta.get(lp["league"]["id"]), current_gw)
        for lp in league_payloads if lp.get("standings")
    ]
