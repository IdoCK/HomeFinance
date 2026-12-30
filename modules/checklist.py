"""Recurring personal tasks. Account items follow the live Net Worth register."""
import re
from pathlib import Path

from modules import statement_balances


def items(conn, owner, month=None):
    # Prefix keys so a custom task and an account can share a numeric ID.
    rows = conn.execute("""
        WITH entries AS (
            SELECT 'a'||a.id AS item, a.name, a.kind, a.id AS account_id, a.currency,
                   h.account_id IS NOT NULL AS hidden, 0 AS custom, a.id AS seq
            FROM accounts a LEFT JOIN checklist_hidden h ON h.person_id=a.person_id AND h.account_id=a.id
            WHERE a.person_id=?
            UNION ALL
            SELECT 't'||id, name, 'task', NULL, NULL, 0, 1, id FROM checklist_tasks WHERE person_id=?
        )
        SELECT e.item AS id, e.name, e.kind, e.account_id, e.currency, e.hidden,
               COALESCE(m.done, EXISTS (
                   SELECT 1 FROM balance_snapshots s WHERE s.account_id=e.account_id
                   AND s.date BETWEEN ?||'-01' AND ?||'-31'
               )) AS done
        FROM entries e LEFT JOIN checklist_marks m ON m.person_id=? AND m.item=e.item AND m.month=?
        ORDER BY e.custom, e.seq
    """, (owner, owner, month, month, owner, month))
    return [dict(row, done=bool(row["done"]), hidden=bool(row["hidden"])) for row in rows]


def mark(conn, owner, item, month, done, source):
    conn.execute("""INSERT OR REPLACE INTO checklist_marks(person_id,item,month,done,source)
                    VALUES (?,?,?,?,?)""", (owner, item, month, done, source))


def _normalized(name):
    return re.sub(r"[\W_]+", " ", name.casefold()).strip()


def statement_options(conn, file, rows):
    owner = file["person_id"]
    entries = items(conn, owner)
    choices = [i for i in entries if not i["hidden"]]
    explicit = file.get("account_id")
    key = file.get("account_key")
    provider = file.get("mapping_source_id") or 0
    sources = {r.get("source") for r in rows} - {None, "auto"}
    source = next(iter(sources)) if len(sources) == 1 else file.get("source")
    currencies = {r["currency"] for r in rows}
    eligible = [i for i in entries if i["kind"] == "task" or
                (i["currency"] in currencies and
                 (source != "credit_card" or i["kind"] == "credit_card") and
                 (source != "bank" or i["kind"] in ("checking", "savings")))]
    # An explicit destination or established provider link takes precedence over guesses.
    linked = statement_balances.linked_accounts(conn, (owner, provider, key))
    if explicit is not None:
        linked.add(explicit)
    elif not file.get("skip_balance") and any(r.get("balance") is not None for r in rows) and len(currencies) == 1:
        # Use exactly the destination shown by the balance selector, even when
        # another task happens to have the same name as the file.
        accounts = statement_balances.options(conn, owner, source, next(iter(currencies)))
        dest = statement_balances.destination(conn, (owner, provider, key), accounts, set())
        if dest is not None:
            linked.add(dest)
    if linked:
        matches = [i for i in choices if i["account_id"] in linked] if len(linked) == 1 else []
    elif provider and key:
        matches = []
    else:
        label = _normalized(key or Path(file.get("filename", "")).stem)
        matches = [i for i in eligible if label and _normalized(i["name"]) == label]
        if not key and not matches and source in ("credit_card", "bank") and len(currencies) == 1:
            matches = [i for i in eligible if i["account_id"] is not None]
    # Removing a card from the checklist cannot make a different card a unique match.
    return choices, matches[0]["id"] if len(matches) == 1 and not matches[0]["hidden"] else None


def add_preview_options(conn, file):
    rows = [r for r in file["rows"] if r.get("state", "posted") == "posted"]
    if not rows:
        return
    choices, match = statement_options(conn, file, rows)
    file["checklist_items"] = [{"id": i["id"], "name": i["name"]} for i in choices]
    file["matched_checklist_id"] = match


def record_statements(conn, statements):
    for file, inserted in statements:
        posted = [r for r in inserted if r.get("state", "posted") == "posted"]
        if not posted:
            continue
        choices, match = statement_options(conn, file, posted)
        target = file.get("checklist_id") or match
        if target and any(i["id"] == target for i in choices):
            month = max(r["date"] for r in posted)[:7]
            mark(conn, file["person_id"], target, month, True, "statement")
