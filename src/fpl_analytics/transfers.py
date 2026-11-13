"""Transfer planner: who to sell, who to buy, and whether a hit is worth it.

Works from the public API only (no login), so two things are reconstructed:

* Free transfers — rebuilt from the gameweek history: one is added before each
  deadline after the manager's first gameweek (capped at the game's banking
  limit), transfers under a Wildcard / Free Hit don't use them, anything beyond
  the bank was a points hit. The dashboard lets you correct the estimate.
* Selling prices — FPL only gives you half of any rise (rounded down to £0.1m)
  since you bought a player, and the full amount of any fall.

The plan itself is greedy: repeatedly make the single like-for-like swap with
the biggest projected gain over the horizon that the bank and the three-per-
club rule allow. The dashboard decides how many of those moves are free and
which are worth a hit — see `hit_worth_it`.
"""
from __future__ import annotations

from collections import Counter

import pandas as pd

from .projections import GONE_STATUSES

DEFAULT_MAX_BANKED = 5
HIT_COST = 4
CLUB_LIMIT = 3
ROLL_THRESHOLD = 1.0      # a move gaining less than this (xP over the horizon) isn't worth a free transfer
MIN_GAIN = 0.05           # below this a "move" is noise
TRANSFER_FREE_CHIPS = {"wildcard", "freehit"}

CHIP_LABELS = {"wildcard": "Wildcard", "freehit": "Free Hit", "bboost": "Bench Boost",
               "3xc": "Triple Captain", "manager": "Assistant Manager"}


# ---------------------------------------------------------------------------
# Bank, chips, pending moves
# ---------------------------------------------------------------------------
def max_banked_free_transfers(bootstrap: dict) -> int:
    extra = bootstrap.get("game_settings", {}).get("max_extra_free_transfers")
    return int(extra) + 1 if extra is not None else DEFAULT_MAX_BANKED


def estimate_free_transfers(history_rows: list[dict], chips_used: list[dict], started_event: int,
                            next_gw: int, max_banked: int = DEFAULT_MAX_BANKED) -> int | None:
    """Free transfers available before `next_gw`'s deadline (None = unlimited, pre-season).

    history_rows: entry_history["current"] (needs event, event_transfers).
    chips_used:   entry_history["chips"] (needs name, event).
    """
    if next_gw <= started_event:
        return None
    chip_by_gw = {c["event"]: c["name"] for c in chips_used}
    made = {r["event"]: int(r.get("event_transfers", 0)) for r in history_rows}
    ft = 0
    for gw in range(started_event + 1, next_gw + 1):
        ft = min(max_banked, ft + 1)      # one more before each deadline
        if gw == next_gw:
            break
        if chip_by_gw.get(gw) in TRANSFER_FREE_CHIPS:
            continue                     # wildcard / free hit: bank untouched
        ft = max(0, ft - made.get(gw, 0))
    return ft


def chips_available(bootstrap: dict, chips_used: list[dict], next_gw: int) -> list[dict]:
    """Chips the manager can still play in next_gw's half of the season."""
    out = []
    for chip in bootstrap.get("chips", []):
        start, stop = chip.get("start_event", 1), chip.get("stop_event", 38)
        if not (start <= next_gw <= stop):
            continue
        used = any(c["name"] == chip["name"] and start <= c["event"] <= stop for c in chips_used)
        if not used:
            out.append({"name": chip["name"], "label": CHIP_LABELS.get(chip["name"], chip["name"]),
                        "until_gw": stop})
    return out


def pending_transfers(transfers: list[dict], next_gw: int) -> list[dict]:
    """Transfers already made for the upcoming deadline (oldest first)."""
    return sorted((t for t in transfers if t.get("event") == next_gw), key=lambda t: t.get("time", ""))


def apply_pending(squad_ids: list[int], pending: list[dict]) -> list[int]:
    """The squad as it stands right now, after transfers made since the last deadline."""
    ids = list(squad_ids)
    for t in pending:
        if t["element_out"] in ids:
            ids[ids.index(t["element_out"])] = t["element_in"]
    return ids


# ---------------------------------------------------------------------------
# Prices
# ---------------------------------------------------------------------------
def purchase_prices(squad_ids: list[int], transfers: list[dict], players: pd.DataFrame) -> dict[int, int]:
    """What you paid for each squad player, in £0.1m units.

    The most recent transfer-in wins; players held since the start of the
    season cost their opening price (now_cost - cost_change_start).
    """
    latest_in: dict[int, int] = {}
    for t in sorted(transfers, key=lambda t: (t.get("event", 0), t.get("time", ""))):
        if t.get("element_in_cost") is not None:
            latest_in[t["element_in"]] = int(t["element_in_cost"])
    lookup = players.set_index("id")
    out = {}
    for pid in squad_ids:
        if pid in latest_in:
            out[pid] = latest_in[pid]
        else:
            row = lookup.loc[pid]
            change = row.get("cost_change_start")
            out[pid] = int(row["now_cost"] - (0 if change is None or pd.isna(change) else change))
    return out


def selling_price(now_cost: int, purchase_cost: int) -> int:
    """FPL sell-on rule: keep half of any rise (rounded down), lose all of a fall."""
    if now_cost <= purchase_cost:
        return int(now_cost)
    return int(purchase_cost + (now_cost - purchase_cost) // 2)


# ---------------------------------------------------------------------------
# The planner
# ---------------------------------------------------------------------------
def _player_card(row, **extra) -> dict:
    gw_cols = sorted((c for c in row.index if c.startswith("xp_gw")), key=lambda c: int(c[5:]))
    card = {
        "id": int(row["id"]), "web_name": row["web_name"], "team_short": row.get("team_short"),
        "position": row["position"], "price_m": round(float(row["now_cost"]) / 10, 1),
        "xp_next": round(float(row["xp_next"]), 2), "xp_horizon": round(float(row["xp_horizon"]), 2),
        "xp_by_gw": [round(float(row[c]), 2) for c in gw_cols],
        "status": row["status"],
        "selected_by_percent": float(row["selected_by_percent"]) if pd.notna(row["selected_by_percent"]) else None,
    }
    card.update(extra)
    return card


def early_gain(move: dict, weeks: int) -> float:
    """xP a move gains over its first `weeks` gameweeks."""
    gin, gout = move["in"]["xp_by_gw"], move["out"]["xp_by_gw"]
    return round(sum(gin[:weeks]) - sum(gout[:weeks]), 2)


def hit_worth_it(move: dict, index: int, free_transfers: int, hit_cost: int = HIT_COST) -> bool:
    """Is the move at position `index` (0-based) in the plan worth paying for?

    The real choice isn't "this move or nothing" — it's "pay the hit now, or
    wait for a free transfer". With one new free transfer a week, the first
    move past your bank waits one week, the next two, and so on, so a hit only
    pays off if the points gained in those weeks beat its cost. Comparing the
    hit against the whole horizon's gain would overvalue it badly.
    """
    weeks_early = index - free_transfers + 1
    return early_gain(move, weeks_early) > hit_cost


def plan_transfers(squad_ids: list[int], proj: pd.DataFrame, bank: int, sell_prices: dict[int, int],
                   max_moves: int = 5, club_limit: int = CLUB_LIMIT, n_alternatives: int = 3) -> list[dict]:
    """Greedy sequence of up to `max_moves` like-for-like swaps, best first.

    proj:  projections.project() output (needs id, team, position, now_cost,
           xp_next, xp_horizon, status, web_name, team_short, selected_by_percent).
    bank:  money in the bank, £0.1m units. sell_prices: {player_id: £0.1m}.
    """
    by_id = proj.set_index("id", drop=False)
    pool = proj[~proj["status"].isin(GONE_STATUSES) & (proj["xp_horizon"] > 0)]
    owned = list(squad_ids)
    clubs = Counter(int(by_id.loc[p, "team"]) for p in owned)
    bought: set[int] = set()
    moves = []

    for step in range(1, max_moves + 1):
        best = None
        for out_id in owned:
            if out_id in bought:
                continue
            out = by_id.loc[out_id]
            budget = bank + sell_prices[out_id]
            cands = pool[(pool["position"] == out["position"]) & (~pool["id"].isin(owned))
                         & (pool["now_cost"] <= budget)]
            if cands.empty:  # nobody affordable in this position
                continue
            # club limit after the sale: selling a player frees his club's slot
            room = cands["team"].map(lambda t: clubs[int(t)] - (1 if int(t) == int(out["team"]) else 0) < club_limit)
            cands = cands[room.astype(bool)].sort_values(["xp_horizon", "now_cost"], ascending=[False, True])
            if cands.empty:
                continue
            gain = float(cands.iloc[0]["xp_horizon"]) - float(out["xp_horizon"])
            if best is None or gain > best[0]:
                best = (gain, out_id, cands.head(n_alternatives + 1))
        if best is None or best[0] < MIN_GAIN:
            break

        gain, out_id, ranked = best
        out = by_id.loc[out_id]
        pick = ranked.iloc[0]
        in_id = int(pick["id"])
        bank = bank + sell_prices[out_id] - int(pick["now_cost"])
        owned[owned.index(out_id)] = in_id
        bought.add(in_id)
        clubs[int(out["team"])] -= 1
        clubs[int(pick["team"])] += 1
        moves.append({
            "step": step,
            "out": _player_card(out, selling_price_m=round(sell_prices[out_id] / 10, 1)),
            "in": _player_card(pick),
            "gain": round(gain, 2),
            "bank_after_m": round(bank / 10, 1),
            "alternatives": [
                _player_card(r, gain=round(float(r["xp_horizon"]) - float(out["xp_horizon"]), 2))
                for _, r in ranked.iloc[1:].iterrows()
            ],
        })
    return moves
