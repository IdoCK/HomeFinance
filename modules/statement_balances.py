"""Resolve statement destinations and validate observed balances before writing."""
import json
import math
from collections import defaultdict
from datetime import date

from modules import database as db


def options(conn, owner, source, currency):
    kinds = {"bank": {"checking", "savings"}, "credit_card": {"credit_card"}}
    return [dict(a) for a in conn.execute(
        """SELECT id, name, currency, person_id, kind, is_asset FROM accounts
           WHERE (person_id=? OR person_id IS NULL) AND currency=? ORDER BY name,id""",
        (owner, currency))
        if a["kind"] in kinds.get(source, ()) and a["is_asset"] == int(source == "bank")]


def _binding(item):
    return (item["person_id"], item.get("mapping_source_id") or 0, item.get("account_key"))


def linked_accounts(conn, binding):
    _, sid, key = binding
    if not key:
        return set()
    ids = {r[0] for r in conn.execute(
        "SELECT account_id FROM intake_account_links WHERE person_id=? AND source_id=? AND account_key=?",
        binding)}
    if sid:
        tables = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        if "source_account_links" in tables:
            ids.update(r[0] for r in conn.execute(
                "SELECT account_id FROM source_account_links WHERE source_id=? AND external_id=?", (sid, key)))
        if "finance_sources" in tables:
            row = conn.execute("SELECT config FROM finance_sources WHERE id=?", (sid,)).fetchone()
            if row:
                mapped = (json.loads(row[0]).get("account_map") or {}).get(key)
                if mapped:
                    ids.add(int(mapped))
    return ids


def destination(conn, binding, accounts, choices):
    owner, sid, key = binding
    linked = linked_accounts(conn, binding) | choices
    if len(linked) > 1:
        return None
    if linked:
        matches = [a for a in accounts if a["id"] in linked]
    elif key:
        # Opaque provider keys are never local IDs or shared account names.
        matches = [a for a in accounts if not sid and a["person_id"] == owner
                   and a["name"].strip().casefold() == key.casefold()]
    else:
        matches = [a for a in accounts if a["person_id"] == owner and a["kind"] in ("checking", "savings")]
    return matches[0]["id"] if len(matches) == 1 else None


def add_preview_options(conn, item):
    rows = [r for r in item["rows"] if r["state"] == "posted"]
    currencies = {r["currency"] for r in rows}
    if len(currencies) != 1 or not any(r.get("balance") is not None for r in rows):
        return
    accounts = options(conn, item["person_id"], item["source"], currencies.pop())
    item["balance_accounts"] = accounts
    item["matched_account_id"] = destination(conn, _binding(item), accounts, set())


def _points(rows, card):
    # The two supported file orders can imply different same-day closing
    # balances. Require a single answer, including for card sign conventions.
    answers = set()
    for ordered in (rows, rows[::-1]):
        if any(a["date"] > b["date"] for a, b in zip(ordered, ordered[1:])):
            continue
        for sign in ((1, -1) if card else (1,)):
            if card and (len(rows) < 2 or any(sign * r["balance"] > 0 for r in rows)
                         or not any(r["amount"] for r in ordered[1:])):
                continue
            if any(not math.isclose(b["balance"] - a["balance"], sign * b["amount"],
                                    rel_tol=0, abs_tol=0.000001)
                   for a, b in zip(ordered, ordered[1:])):
                continue
            months = {r["date"][:7]: (r["date"], abs(r["balance"]) if card else r["balance"])
                      for r in ordered}
            answers.add(tuple(months.values()))
    return answers.pop() if len(answers) == 1 else ()


def record(conn, statements):
    """Only newly inserted statements enter here. Caller holds the write lock."""
    reasons = set()
    candidates = []
    choices = defaultdict(set)
    for item, inserted in statements:
        if item.get("skip_balance"):
            continue
        original = item.get("statement_rows", item["rows"])
        if not any(r.get("balance") is not None for r in original):
            continue
        rows = [r for r in original if r.get("state", "posted") == "posted"]
        posted = [r for r in inserted if r.get("state", "posted") == "posted"]
        # A partial review or a provider retry must not create a different close.
        if (not rows or len(rows) != len(posted)
                or any(r.get("balance") is None for r in rows)
                or len({r["currency"] for r in rows}) != 1
                or len({r.get("provenance", {}).get("sheet") for r in rows}) != 1):
            reasons.add("incomplete")
            continue
        if item.get("preview_id"):
            by_id = {r["row_id"]: r for r in posted}
            fields = ("date", "currency", "amount", "balance", "source", "state")
            if any(r["row_id"] not in by_id or any(r.get(k) != by_id[r["row_id"]].get(k)
                   for k in fields) for r in rows):
                reasons.add("edited")
                continue
        source = item.get("source", "auto")
        sources = {r.get("source", "auto") for r in rows} - {"auto"}
        if source == "auto" and len(sources) == 1:
            source = next(iter(sources))
        if source not in ("bank", "credit_card") or sources - {source}:
            reasons.add("unsupported")
            continue
        points = _points(rows, source == "credit_card")
        if not points:
            reasons.add("inconsistent")
            continue
        binding = _binding(item)
        account_id = item.get("account_id")
        if binding[2] and account_id is not None:
            choices[binding].add(account_id)
        candidates.append((binding, account_id, source, rows[0]["currency"], points))

    dates = defaultdict(set)
    for binding, explicit, source, currency, points in candidates:
        key = binding[2]
        linked = choices[binding].copy() if key else set()
        if explicit is not None:
            linked.add(explicit)
        aid = destination(conn, binding, options(conn, binding[0], source, currency), linked)
        if aid is None:
            reasons.add("unlinked")
            continue
        if explicit is not None and key:
            conn.execute("INSERT OR IGNORE INTO intake_account_links VALUES (?,?,?,?)", (*binding, aid))
        for day, balance in points:
            dates[aid, day].add(balance)

    latest = {}
    conflicts = set()
    for (aid, day), values in sorted(dates.items()):
        month = aid, day[:7]
        if len(values) != 1:
            conflicts.add(month)
            reasons.add("inconsistent")
        else:
            latest[month] = (day, next(iter(values)))
    written = 0
    for (aid, month), (day, balance) in latest.items():
        if (aid, month) in conflicts:
            continue
        if date.fromisoformat(day).isoformat() != day or day > date.today().isoformat():
            reasons.add("incomplete")
            continue
        if db.record_statement_balance(conn, aid, day, balance):
            written += 1
        else:
            reasons.add("preserved")
    return {"balances_recorded": written, "balance_skips": sorted(reasons)} if written or reasons else {}
