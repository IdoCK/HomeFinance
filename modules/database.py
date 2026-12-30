"""SQLite storage for the household finance dashboard.

All data lives in a single local file (data/finance.db). Nothing leaves the
machine except the anonymized summaries sent for AI insights (see ai_insights.py).
"""

import json
import math
import sqlite3
from datetime import datetime, date
from pathlib import Path
from contextlib import contextmanager

from modules.paths import data_dir

# Writable per-machine location: data/ in a dev checkout, or data/ next to the
# .exe when frozen. Read at call time in get_conn()/init_db(), so tests can
# still monkeypatch this attribute.
DB_PATH = data_dir() / "finance.db"

# The household ledger is single-currency (USD); the USD/ILS toggle is a display
# lens, not a true multi-currency book. We model that as ONE global display rate
# stored under a far-past anchor date, so the nearest-prior lookup in modules/fx
# resolves it for transactions of ANY date — every figure converts at the same
# rate. Seeded on init (offline-friendly), overridable in Settings, refreshable
# from the internet. fx.refresh_display_rate / fx.set_display_rate maintain it.
FX_DISPLAY_ANCHOR = "1970-01-01"
# Approximate USD->ILS rate seeded so the toggle converts out of the box without
# a network call. Not a market quote — the user can correct it in Settings.
FX_SEED_USD_ILS = 3.70

# Starter taxonomy seeded for a person with no categories yet. Income categories
# come first so money-in is differentiated (salary vs reimbursement vs rewards)
# instead of collapsing into a single bucket.
_STARTER_CATEGORIES = [
    ("Salary", "payroll, direct dep, salary, des:payroll"),
    ("Reimbursement", "zelle payment from, venmo from, reimburs"),
    ("Rewards & Interest", "cashreward, cash back, cash rewards, rewards, interest"),
    ("Groceries", "whole foods, trader joe, key food, grocery, safeway, costco"),
    ("Eating Out", "restaurant, cafe, coffee, grubhub, doordash, uber eats, bakery, bar"),
    ("Transit", "mta, uber, lyft, path, transit, parking, nyct, ferry"),
    ("Shopping", "amazon, target, walmart, best buy, store"),
    ("Subscriptions", "apple.com/bill, netflix, spotify, hulu, verizon, at&t"),
    ("Health & Fitness", "pharmacy, cvs, walgreens, gym, nysc, fitness, dental, doctor"),
    ("Housing", "rent, mortgage, clickpay, proprtypay, hoa"),
]

# Starter vendor groups: collapse merchant-name variants into one bucket in the
# Analysis drill-down. Seeded for a person with no vendors yet; fully editable.
_STARTER_VENDORS = [
    ("Amazon", "amazon, amzn"),
    ("MTA", "mta, nyct"),
    ("PATH", "path tapp"),
    ("NYSC", "nysc"),
    ("Uber", "uber"),
    ("Lyft", "lyft"),
    ("Whole Foods", "whole foods"),
    ("Apple", "apple.com"),
    ("Verizon", "verizon"),
    ("Grubhub", "grubhub"),
    ("Venmo", "venmo"),
    ("Zelle", "zelle"),
]


def _merge_keywords(values):
    """Union comma-separated keyword rules across rows, dedupe case-insensitively,
    preserving first-seen order."""
    seen, out = set(), []
    for raw in values:
        for k in (raw or "").split(","):
            k = k.strip()
            if k and k.lower() not in seen:
                seen.add(k.lower())
                out.append(k)
    return ",".join(out)


def _migrate_taxonomy_to_global(c, table, has_parent):
    """One-time migration: collapse a per-person taxonomy table (categories or
    vendors) into a single global table keyed by name. Idempotent — a no-op once
    the table no longer has a person_id column. Merges keyword rules (union) and,
    for categories, keeps a non-empty parent (most common; ties broken
    alphabetically)."""
    from collections import Counter, defaultdict
    cols = [r[1] for r in c.execute(f"PRAGMA table_info({table})")]
    if "person_id" not in cols:
        return  # already global
    by_name = defaultdict(list)
    for r in c.execute(f"SELECT * FROM {table}"):
        by_name[r["name"]].append(dict(r))
    merged = []
    for name, group in by_name.items():
        keywords = _merge_keywords(g.get("keywords") for g in group)
        parent = ""
        if has_parent:
            nonempty = [(g.get("parent") or "").strip() for g in group]
            nonempty = [p for p in nonempty if p]
            if nonempty:
                counts = Counter(nonempty)
                parent = sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))[0][0]
        merged.append((name, keywords, parent))
    c.execute(f"ALTER TABLE {table} RENAME TO {table}_old")
    if has_parent:
        c.execute(f"""CREATE TABLE {table} (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT UNIQUE NOT NULL,
            keywords TEXT DEFAULT '',
            parent TEXT DEFAULT '')""")
        c.executemany(
            f"INSERT INTO {table}(name, keywords, parent) VALUES (?,?,?)", merged)
    else:
        c.execute(f"""CREATE TABLE {table} (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT UNIQUE NOT NULL,
            keywords TEXT DEFAULT '')""")
        c.executemany(
            f"INSERT INTO {table}(name, keywords) VALUES (?,?)",
            [(n, k) for (n, k, _p) in merged])
    c.execute(f"DROP TABLE {table}_old")


@contextmanager
def get_conn():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    try:
        yield conn
        conn.commit()
    finally:
        conn.close()


def init_db():
    """Create tables if they don't exist and seed the two household members."""
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    with get_conn() as conn:
        c = conn.cursor()
        c.executescript(
            """
            CREATE TABLE IF NOT EXISTS people (
                id   INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT UNIQUE NOT NULL
            );

            CREATE TABLE IF NOT EXISTS categories (
                id        INTEGER PRIMARY KEY AUTOINCREMENT,
                name      TEXT UNIQUE NOT NULL,
                keywords  TEXT DEFAULT '',
                parent    TEXT DEFAULT ''
            );

            CREATE TABLE IF NOT EXISTS transactions (
                id          INTEGER PRIMARY KEY AUTOINCREMENT,
                person_id   INTEGER NOT NULL,
                date        TEXT NOT NULL,          -- ISO YYYY-MM-DD
                description TEXT NOT NULL,
                amount      REAL NOT NULL,          -- negative = spend, positive = income
                category    TEXT DEFAULT 'Uncategorized',
                source      TEXT DEFAULT '',        -- e.g. 'amazon', 'credit_card', 'bank'
                included    INTEGER NOT NULL DEFAULT 1,  -- 0 = excluded from all calculations
                balance     REAL,                    -- running balance from the statement, if any
                FOREIGN KEY(person_id) REFERENCES people(id)
            );

            CREATE TABLE IF NOT EXISTS imported_files (
                id          INTEGER PRIMARY KEY AUTOINCREMENT,
                person_id   INTEGER NOT NULL,
                file_hash   TEXT NOT NULL,           -- sha256 of the file bytes
                filename    TEXT NOT NULL,
                count       INTEGER NOT NULL,        -- transactions imported
                imported_at TEXT NOT NULL,           -- ISO timestamp
                UNIQUE(person_id, file_hash),
                FOREIGN KEY(person_id) REFERENCES people(id)
            );

            CREATE TABLE IF NOT EXISTS goals (
                id           INTEGER PRIMARY KEY AUTOINCREMENT,
                person_id    INTEGER,               -- NULL = household/shared goal
                name         TEXT NOT NULL,
                target_amount REAL NOT NULL,
                saved_amount  REAL DEFAULT 0,
                target_date   TEXT,                 -- ISO YYYY-MM-DD
                horizon       TEXT DEFAULT 'short',  -- 'short' or 'long'
                notes         TEXT DEFAULT ''
            );

            -- Net-worth ledger (Wave 2). Decoupled from transactions: an account's
            -- balance is a POSITIVE magnitude; is_asset decides whether it adds to
            -- or subtracts from net worth, never the sign of balance.
            CREATE TABLE IF NOT EXISTS accounts (
                id          INTEGER PRIMARY KEY AUTOINCREMENT,
                person_id   INTEGER,               -- NULL = shared/household
                name        TEXT NOT NULL,
                kind        TEXT NOT NULL,          -- checking|savings|credit_card|investment|property|loan|other
                is_asset    INTEGER NOT NULL,       -- 1 = asset, 0 = liability
                balance     REAL NOT NULL DEFAULT 0,
                updated_at  TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS checklist_tasks (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                person_id INTEGER NOT NULL, name TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS checklist_hidden (
                person_id INTEGER NOT NULL, account_id INTEGER NOT NULL,
                PRIMARY KEY (person_id, account_id)
            );
            CREATE TABLE IF NOT EXISTS checklist_marks (
                person_id INTEGER NOT NULL, item TEXT NOT NULL, month TEXT NOT NULL,
                done INTEGER NOT NULL, source TEXT NOT NULL,
                PRIMARY KEY (person_id, item, month)
            );

            CREATE TABLE IF NOT EXISTS balance_snapshots (
                id          INTEGER PRIMARY KEY AUTOINCREMENT,
                account_id  INTEGER NOT NULL,
                date        TEXT NOT NULL,          -- ISO YYYY-MM-DD
                balance     REAL NOT NULL,          -- positive magnitude, like accounts.balance
                UNIQUE(account_id, date)            -- one snapshot per account per day (upsert)
            );

            -- Keep the original snapshots table intact for older portable databases.
            CREATE TABLE IF NOT EXISTS balance_origins (
                account_id INTEGER NOT NULL, date TEXT NOT NULL, source TEXT NOT NULL,
                PRIMARY KEY (account_id, date)
            );

            -- Per-category monthly spending budget (Wave 3). person_id NULL =
            -- household budget. `category` matches a category (or parent) name.
            CREATE TABLE IF NOT EXISTS budgets (
                id        INTEGER PRIMARY KEY AUTOINCREMENT,
                person_id INTEGER,
                category  TEXT NOT NULL,
                amount    REAL NOT NULL              -- monthly cap, positive
            );

            -- Vendor groups: collapse merchant-name variants (Amazon.com,
            -- AMAZON MKTPL, AMAZON PRIME → "Amazon") into one bucket in the
            -- Analysis drill-down. Same keyword-rule shape as categories.
            CREATE TABLE IF NOT EXISTS vendors (
                id        INTEGER PRIMARY KEY AUTOINCREMENT,
                name      TEXT UNIQUE NOT NULL,
                keywords  TEXT DEFAULT ''
            );

            CREATE TABLE IF NOT EXISTS recurring_reviews (
                person_id INTEGER NOT NULL REFERENCES people(id),
                vendor TEXT NOT NULL COLLATE NOCASE,
                status TEXT NOT NULL CHECK(status IN ('not_recurring', 'ended')),
                reviewed_on TEXT NOT NULL,
                PRIMARY KEY(person_id, vendor)
            );

            -- User-defined events to slice spending by (Analysis filter). person_id
            -- NULL = household. kind: 'window' (start_date..end_date, e.g. a trip),
            -- 'recurring' (rule JSON of dow / day_of_month / month_day, e.g. paydays,
            -- birthdays), or 'tagged' (membership only via transaction_tags).
            CREATE TABLE IF NOT EXISTS events (
                id         INTEGER PRIMARY KEY AUTOINCREMENT,
                person_id  INTEGER,
                name       TEXT NOT NULL,
                kind       TEXT NOT NULL,
                start_date TEXT,
                end_date   TEXT,
                rule       TEXT,
                FOREIGN KEY(person_id) REFERENCES people(id)
            );

            -- Explicit membership of a transaction in an event (unions with the
            -- event's date predicate, so you can add stragglers outside a window).
            CREATE TABLE IF NOT EXISTS transaction_tags (
                transaction_id INTEGER NOT NULL,
                event_id       INTEGER NOT NULL,
                UNIQUE(transaction_id, event_id),
                FOREIGN KEY(transaction_id) REFERENCES transactions(id),
                FOREIGN KEY(event_id) REFERENCES events(id)
            );
            """
        )
        # Migration: rename the legacy default member names (pre-2026-06 DBs
        # seeded "You"/"Spouse") to the household's names. Idempotent and only
        # touches rows still at the old defaults, so user-chosen names are never
        # clobbered. Must run BEFORE the seed below so the INSERT OR IGNORE
        # collides on the new (now-existing) names instead of adding two more
        # people. Guarded by NOT EXISTS so a DB that already carries the
        # canonical name (plus a stray legacy row from a re-seed) doesn't hit a
        # UNIQUE(name) collision on upgrade — the stray is simply left in place.
        c.execute("UPDATE people SET name='Dom' WHERE name='You' "
                  "AND NOT EXISTS (SELECT 1 FROM people WHERE name='Dom')")
        c.execute("UPDATE people SET name='Abby' WHERE name='Spouse' "
                  "AND NOT EXISTS (SELECT 1 FROM people WHERE name='Abby')")
        # Seed an empty household only. Renaming both existing members must not
        # create two fresh default members on the next launch: that would make
        # the person selector prefer empty owners over the historical ledger.
        existing_people = c.execute("SELECT name FROM people ORDER BY id").fetchall()
        if not existing_people:
            for name in ("Dom", "Abby"):
                c.execute("INSERT INTO people(name) VALUES (?)", (name,))
        elif len(existing_people) == 1:
            companion = "Dom" if existing_people[0]["name"] == "Abby" else "Abby"
            c.execute("INSERT OR IGNORE INTO people(name) VALUES (?)", (companion,))

        # Ensure a legacy categories table has the `parent` column before we merge it,
        # so pre-parent DBs don't lose parent data during the global migration.
        cat_cols = [r[1] for r in c.execute("PRAGMA table_info(categories)")]
        if "person_id" in cat_cols and "parent" not in cat_cols:
            c.execute("ALTER TABLE categories ADD COLUMN parent TEXT DEFAULT ''")
        # Collapse per-person taxonomies into one shared, household-wide set.
        _migrate_taxonomy_to_global(c, "categories", has_parent=True)
        _migrate_taxonomy_to_global(c, "vendors", has_parent=False)

        # Seed the shared starter taxonomy once (global, household-wide).
        if not c.execute("SELECT COUNT(*) FROM categories").fetchone()[0]:
            for name, kws in _STARTER_CATEGORIES:
                c.execute("INSERT OR IGNORE INTO categories(name, keywords) VALUES (?,?)",
                          (name, kws))
        if not c.execute("SELECT COUNT(*) FROM vendors").fetchone()[0]:
            for name, kws in _STARTER_VENDORS:
                c.execute("INSERT OR IGNORE INTO vendors(name, keywords) VALUES (?,?)",
                          (name, kws))

        # Migration: link each transaction to the file it was imported from
        # (added after the first releases, so older DBs lack the column).
        cols = [r[1] for r in c.execute("PRAGMA table_info(transactions)")]
        if "file_hash" not in cols:
            c.execute("ALTER TABLE transactions ADD COLUMN file_hash TEXT")
        # Migration: per-row "counts toward calculations" flag. Detected internal
        # transfers (e.g. credit-card payments) are stored with included=0; older
        # rows default to 1 so existing totals are unchanged.
        if "included" not in cols:
            c.execute(
                "ALTER TABLE transactions ADD COLUMN included INTEGER NOT NULL DEFAULT 1"
            )
        # Migration: per-row running balance (for month-end balance history).
        if "balance" not in cols:
            c.execute("ALTER TABLE transactions ADD COLUMN balance REAL")

        # Migration: multi-currency. `currency` = the ORIGINAL entry currency
        # (ISO-4217); `currency_source` records which detection signal set it;
        # `amount_base` is the value in the canonical pivot (USD), derived at
        # write-time. Legacy rows are all USD (US-bank data), so base == amount.
        cols = [r[1] for r in c.execute("PRAGMA table_info(transactions)")]
        if "currency" not in cols:
            c.execute("ALTER TABLE transactions ADD COLUMN currency TEXT NOT NULL DEFAULT 'USD'")
        if "currency_source" not in cols:
            c.execute("ALTER TABLE transactions ADD COLUMN currency_source TEXT NOT NULL DEFAULT 'legacy'")
        if "amount_base" not in cols:
            c.execute("ALTER TABLE transactions ADD COLUMN amount_base REAL")
            # Backfill legacy rows: all USD, so base == amount. No rate lookups.
            c.execute("UPDATE transactions SET currency='USD', currency_source='legacy', "
                      "amount_base=amount WHERE amount_base IS NULL")

        # Currency on the net-worth / planning tables so the display toggle is
        # global. All existing data is USD.
        for tbl in ("accounts", "balance_snapshots", "budgets", "goals"):
            tcols = [r[1] for r in c.execute(f"PRAGMA table_info({tbl})")]
            if "currency" not in tcols:
                c.execute(f"ALTER TABLE {tbl} ADD COLUMN currency TEXT NOT NULL DEFAULT 'USD'")

        # FX rates: one direction only (base='USD'); invert in code for reverse.
        c.execute(
            """CREATE TABLE IF NOT EXISTS fx_rates (
                   rate_date  TEXT NOT NULL,
                   base       TEXT NOT NULL,
                   quote      TEXT NOT NULL,
                   rate       REAL NOT NULL,
                   source     TEXT NOT NULL DEFAULT 'frankfurter',
                   fetched_at TEXT,
                   PRIMARY KEY (rate_date, base, quote)
               )""")
        c.execute("CREATE INDEX IF NOT EXISTS idx_fx_lookup ON fx_rates(base, quote, rate_date)")


def seed_fx_display_rate():
    """Seed the global display rate (USD->ILS) so the currency toggle converts
    immediately, even offline. Idempotent: only when no USD/ILS rate exists, so
    it never clobbers a user-set or fetched rate. Stored under the far-past
    anchor date so it applies to transactions of every date.

    Kept separate from init_db (schema/people bootstrap) on purpose: tests that
    build a bare DB via init_db get a clean fx_rates table; only the running app
    (create_app) seeds this starter market datum.
    """
    with get_conn() as c:
        has_ils = c.execute(
            "SELECT 1 FROM fx_rates WHERE base='USD' AND quote='ILS' LIMIT 1").fetchone()
        if has_ils is None:
            c.execute(
                "INSERT OR IGNORE INTO fx_rates(rate_date, base, quote, rate, source, fetched_at) "
                "VALUES (?,?,?,?,?,?)",
                (FX_DISPLAY_ANCHOR, "USD", "ILS", FX_SEED_USD_ILS, "seed",
                 datetime.now().isoformat(timespec="seconds")))


# ---- people ---------------------------------------------------------------

def list_people():
    with get_conn() as conn:
        return [dict(r) for r in conn.execute("SELECT * FROM people ORDER BY id")]


def rename_person(person_id, new_name):
    with get_conn() as conn:
        conn.execute("UPDATE people SET name=? WHERE id=?", (new_name, person_id))


# ---- transactions ---------------------------------------------------------

def add_transactions(person_id, rows, file_hash=None):
    """rows: list of dicts with keys date, description, amount, category, source,
    currency, currency_source, amount_base, and optional included (defaults to 1).
    file_hash links every row to the imported file (see imported_files)."""
    with get_conn() as conn:
        conn.executemany(
            """INSERT INTO transactions
               (person_id, date, description, amount, category, source,
                file_hash, included, balance, currency, currency_source, amount_base)
               VALUES (:person_id, :date, :description, :amount, :category,
                       :source, :file_hash, :included, :balance,
                       :currency, :currency_source, :amount_base)""",
            [{**r, "person_id": person_id, "file_hash": file_hash,
              "included": int(r.get("included", 1)),
              "balance": r.get("balance"),
              "currency": r.get("currency", "USD"),
              "currency_source": r.get("currency_source", "unknown"),
              "amount_base": r.get("amount_base")} for r in rows],
        )


def recompute_amount_base():
    """Re-derive amount_base (USD) for every transaction from its stored
    amount/currency/date. Returns (updated, stale). Used after a rate refresh."""
    from modules import fx
    with get_conn() as conn:
        rows = [dict(r) for r in conn.execute(
            "SELECT id, amount, currency, date FROM transactions")]
        fx.resolve_rows(rows)  # fills amount_base / sets rate_stale
        updated = stale = 0
        for r in rows:
            if r.get("rate_stale"):
                stale += 1
                continue
            conn.execute("UPDATE transactions SET amount_base=? WHERE id=?",
                         (r["amount_base"], r["id"]))
            updated += 1
    return updated, stale


def set_transaction_included(txn_id, included):
    """Toggle whether a single transaction counts toward calculations."""
    with get_conn() as conn:
        conn.execute(
            "UPDATE transactions SET included=? WHERE id=?",
            (int(bool(included)), txn_id),
        )


def set_transaction_category(txn_id, category):
    """Recategorize a single transaction."""
    with get_conn() as conn:
        conn.execute(
            "UPDATE transactions SET category=? WHERE id=?", (category, txn_id))


def get_transactions(person_id=None):
    q = "SELECT t.*, p.name AS person FROM transactions t JOIN people p ON p.id=t.person_id"
    params = ()
    if person_id is not None:
        q += " WHERE person_id=?"
        params = (person_id,)
    q += " ORDER BY date"
    with get_conn() as conn:
        return [dict(r) for r in conn.execute(q, params)]


def get_effective_transactions(person_id=None, *, rows=None):
    """Read-only analytics view with classification and pending-state overlays.

    Historic amount/inclusion fields remain untouched in storage and in
    get_transactions. Optional sidecars are read only when already present.
    """
    if rows is None:
        rows = get_transactions(person_id)
    with get_conn() as conn:
        tables = {r['name'] for r in conn.execute(
            "SELECT name FROM sqlite_master WHERE type='table' AND name IN "
            "('plan_classifications','intake_transaction_metadata')")}
        classifications = ({r['transaction_id']: r['classification'] for r in conn.execute(
            'SELECT transaction_id,classification FROM plan_classifications')}
            if 'plan_classifications' in tables else {})
        states = ({r['transaction_id']: r['state'] for r in conn.execute(
            'SELECT transaction_id,state FROM intake_transaction_metadata')}
            if 'intake_transaction_metadata' in tables else {})
    out = []
    for row in rows:
        classification = classifications.get(row['id']) or 'auto'
        state = states.get(row['id']) or 'posted'
        included = 0 if state == 'pending' or classification in ('transfer', 'card_payment') else row.get('included', 1)
        out.append({**row, 'classification': classification, 'state': state, 'included': included})
    return out


def clear_transactions(person_id):
    with get_conn() as conn:
        conn.execute("DELETE FROM transactions WHERE person_id=?", (person_id,))
        # Forget import history too, so files can be re-imported after a clear.
        conn.execute("DELETE FROM imported_files WHERE person_id=?", (person_id,))


# ---- import dedup ---------------------------------------------------------

def get_import(person_id, file_hash):
    """Return the import record for this file (dict) if already imported, else None."""
    with get_conn() as conn:
        row = conn.execute(
            "SELECT * FROM imported_files WHERE person_id=? AND file_hash=?",
            (person_id, file_hash),
        ).fetchone()
        return dict(row) if row else None


def record_import(person_id, file_hash, filename, count, imported_at):
    with get_conn() as conn:
        conn.execute(
            """INSERT OR IGNORE INTO imported_files
               (person_id, file_hash, filename, count, imported_at)
               VALUES (?, ?, ?, ?, ?)""",
            (person_id, file_hash, filename, count, imported_at),
        )


def list_imports(person_id=None):
    """Imported-file records with the person name and the live count of rows
    still in the DB for each. person_id=None returns every person's imports."""
    q = """SELECT f.*, p.name AS person,
                  (SELECT COUNT(*) FROM transactions t
                   WHERE t.person_id=f.person_id AND t.file_hash=f.file_hash)
                  AS live_count
           FROM imported_files f JOIN people p ON p.id=f.person_id"""
    params = ()
    if person_id is not None:
        q += " WHERE f.person_id=?"
        params = (person_id,)
    q += " ORDER BY f.imported_at DESC"
    with get_conn() as conn:
        return [dict(r) for r in conn.execute(q, params)]


def delete_import(person_id, file_hash):
    """Remove an imported file: its transactions and its import record."""
    with get_conn() as conn:
        cur = conn.execute(
            "DELETE FROM transactions WHERE person_id=? AND file_hash=?",
            (person_id, file_hash),
        )
        conn.execute(
            "DELETE FROM imported_files WHERE person_id=? AND file_hash=?",
            (person_id, file_hash),
        )
        return cur.rowcount


def count_untracked_transactions(person_id=None):
    """Rows imported before file-tracking existed (no file_hash). These can't be
    tied to a file in the UI and may contain whole-file duplicates.

    person_id=None (household/Joint) returns the count across ALL people.
    """
    with get_conn() as conn:
        if person_id is None:
            return conn.execute(
                "SELECT COUNT(*) FROM transactions WHERE file_hash IS NULL",
            ).fetchone()[0]
        return conn.execute(
            "SELECT COUNT(*) FROM transactions WHERE person_id=? AND file_hash IS NULL",
            (person_id,),
        ).fetchone()[0]


def clear_untracked_transactions(person_id):
    """Delete the untracked rows so the file(s) can be re-imported cleanly.
    Returns the number removed. (Exact-duplicate auto-merge is intentionally
    avoided: a statement can legitimately contain two identical rows, e.g. two
    equal wire-transfer fees on the same day.)"""
    with get_conn() as conn:
        cur = conn.execute(
            "DELETE FROM transactions WHERE person_id=? AND file_hash IS NULL",
            (person_id,),
        )
        return cur.rowcount


# ---- categories -----------------------------------------------------------

def get_categories(person_id=None):
    """All categories (global/household-wide). `person_id` is accepted but
    ignored — categories are shared across everyone."""
    with get_conn() as conn:
        return [dict(r) for r in conn.execute(
            "SELECT * FROM categories ORDER BY name")]


def upsert_category(name, keywords, parent=None):
    """Insert or update a global category. `parent` is an optional rollup group;
    pass None to leave an existing category's parent untouched."""
    with get_conn() as conn:
        if parent is None:
            conn.execute(
                """INSERT INTO categories(name, keywords) VALUES (?,?)
                   ON CONFLICT(name) DO UPDATE SET keywords=excluded.keywords""",
                (name, keywords))
        else:
            conn.execute(
                """INSERT INTO categories(name, keywords, parent) VALUES (?,?,?)
                   ON CONFLICT(name) DO UPDATE SET
                       keywords=excluded.keywords, parent=excluded.parent""",
                (name, keywords, parent))


def delete_category(category_id):
    with get_conn() as conn:
        conn.execute("DELETE FROM categories WHERE id=?", (category_id,))


# ---- vendor groups (drill-down rollups) -----------------------------------

def get_vendors(person_id=None):
    """All vendor groups (global). `person_id` accepted but ignored."""
    with get_conn() as conn:
        return [dict(r) for r in conn.execute(
            "SELECT * FROM vendors ORDER BY name")]


def upsert_vendor(name, keywords):
    with get_conn() as conn:
        conn.execute(
            """INSERT INTO vendors(name, keywords) VALUES (?,?)
               ON CONFLICT(name) DO UPDATE SET keywords=excluded.keywords""",
            (name, keywords))


def group_vendor(target, keyword):
    """Fold the merchant `keyword` into the global vendor group `target`."""
    target = (target or "").strip()
    keyword = (keyword or "").strip()
    existing = {v["name"]: v for v in get_vendors()}
    if target in existing:
        kws = [k.strip() for k in (existing[target]["keywords"] or "").split(",") if k.strip()]
    else:
        kws = [target]
    lowered = {k.lower() for k in kws}
    if keyword and keyword.lower() not in lowered:
        kws.append(keyword)
    upsert_vendor(target, ",".join(kws))
    return kws


def ungroup_vendor(target, keyword):
    """Pull a merchant `keyword` out of global vendor group `target`. Deletes the
    rule when its last keyword is removed."""
    target = (target or "").strip()
    keyword = (keyword or "").strip().lower()
    existing = {v["name"]: v for v in get_vendors()}
    if target not in existing:
        return []
    kws = [k.strip() for k in (existing[target]["keywords"] or "").split(",") if k.strip()]
    kws = [k for k in kws if k.lower() != keyword]
    if kws:
        upsert_vendor(target, ",".join(kws))
    else:
        delete_vendor(existing[target]["id"])
    return kws


def delete_vendor(vendor_id):
    with get_conn() as conn:
        conn.execute("DELETE FROM vendors WHERE id=?", (vendor_id,))


def category_parents():
    """Map of {category_name: parent_name} (global; parent '' when unset)."""
    with get_conn() as conn:
        return {r["name"]: (r["parent"] or "")
                for r in conn.execute("SELECT name, parent FROM categories")}


# ---- budgets --------------------------------------------------------------

def get_budgets(person_id=None):
    """Budgets for a person, or household (person_id None) budgets."""
    with get_conn() as conn:
        if person_id is None:
            rows = conn.execute("SELECT * FROM budgets WHERE person_id IS NULL")
        else:
            rows = conn.execute("SELECT * FROM budgets WHERE person_id=?", (person_id,))
        return [dict(r) for r in rows]


def set_budget(person_id, category, amount, currency="USD"):
    """Upsert a monthly budget cap for a category (manual upsert so it also works
    for household budgets where person_id IS NULL — SQLite treats NULLs as
    distinct in UNIQUE constraints)."""
    with get_conn() as conn:
        if person_id is None:
            cur = conn.execute(
                "UPDATE budgets SET amount=?, currency=? WHERE person_id IS NULL AND category=?",
                (amount, currency, category))
        else:
            cur = conn.execute(
                "UPDATE budgets SET amount=?, currency=? WHERE person_id=? AND category=?",
                (amount, currency, person_id, category))
        if cur.rowcount == 0:
            conn.execute(
                "INSERT INTO budgets(person_id, category, amount, currency) VALUES (?,?,?,?)",
                (person_id, category, amount, currency))


def delete_budget(budget_id):
    with get_conn() as conn:
        conn.execute("DELETE FROM budgets WHERE id=?", (budget_id,))


# ---- events & transaction tags --------------------------------------------

def create_event(person_id, name, kind, start_date=None, end_date=None, rule=None):
    """Create an event. `rule` may be a dict (stored as JSON) or a JSON string.
    Returns the new event id."""
    if isinstance(rule, (dict, list)):
        rule = json.dumps(rule)
    with get_conn() as conn:
        cur = conn.execute(
            """INSERT INTO events(person_id, name, kind, start_date, end_date, rule)
               VALUES (?,?,?,?,?,?)""",
            (person_id, name, kind, start_date, end_date, rule))
        return cur.lastrowid


def list_events(scope="all"):
    """Events for a scope: 'all' = everyone + household, None = household only,
    an int = that person's events plus household (person_id NULL)."""
    with get_conn() as conn:
        if scope == "all":
            rows = conn.execute("SELECT * FROM events ORDER BY name")
        elif scope is None:
            rows = conn.execute(
                "SELECT * FROM events WHERE person_id IS NULL ORDER BY name")
        else:
            rows = conn.execute(
                "SELECT * FROM events WHERE person_id=? OR person_id IS NULL "
                "ORDER BY name", (scope,))
        return [dict(r) for r in rows]


def delete_event(event_id):
    with get_conn() as conn:
        conn.execute("DELETE FROM transaction_tags WHERE event_id=?", (event_id,))
        conn.execute("DELETE FROM events WHERE id=?", (event_id,))


def event_transaction_ids(event_id):
    """Transaction ids explicitly tagged to an event."""
    with get_conn() as conn:
        return [r["transaction_id"] for r in conn.execute(
            "SELECT transaction_id FROM transaction_tags WHERE event_id=?",
            (event_id,))]


def set_event_tags(event_id, transaction_ids):
    """Replace an event's explicit transaction membership with `transaction_ids`."""
    with get_conn() as conn:
        conn.execute("DELETE FROM transaction_tags WHERE event_id=?", (event_id,))
        conn.executemany(
            "INSERT OR IGNORE INTO transaction_tags(transaction_id, event_id) "
            "VALUES (?,?)", [(int(t), event_id) for t in transaction_ids])


# ---- goals ----------------------------------------------------------------

def get_goals(person_id="all"):
    """person_id: an int for one person, None for shared goals, 'all' for everything."""
    with get_conn() as conn:
        if person_id == "all":
            rows = conn.execute("SELECT * FROM goals ORDER BY horizon, target_date")
        elif person_id is None:
            rows = conn.execute("SELECT * FROM goals WHERE person_id IS NULL")
        else:
            rows = conn.execute("SELECT * FROM goals WHERE person_id=?", (person_id,))
        return [dict(r) for r in rows]


def add_goal(person_id, name, target_amount, saved_amount, target_date, horizon, notes,
             currency="USD"):
    with get_conn() as conn:
        conn.execute(
            """INSERT INTO goals
               (person_id, name, target_amount, saved_amount, target_date, horizon, notes, currency)
               VALUES (?,?,?,?,?,?,?,?)""",
            (person_id, name, target_amount, saved_amount, target_date, horizon, notes, currency),
        )


def update_goal_saved(goal_id, saved_amount):
    with get_conn() as conn:
        conn.execute("UPDATE goals SET saved_amount=? WHERE id=?", (saved_amount, goal_id))


def update_goal_notes(goal_id, notes):
    with get_conn() as conn:
        conn.execute("UPDATE goals SET notes=? WHERE id=?", (notes, goal_id))


def delete_goal(goal_id):
    with get_conn() as conn:
        conn.execute("DELETE FROM goals WHERE id=?", (goal_id,))


# ---- accounts / net worth -------------------------------------------------

def add_account(person_id, name, kind, is_asset, balance, currency="USD"):
    """An empty opening value means no observation yet. Zero is a real balance."""
    with get_conn() as conn:
        cur = conn.execute(
            """INSERT INTO accounts(person_id, name, kind, is_asset, balance, updated_at, currency)
               VALUES (?,?,?,?,?,?,?)""",
            (person_id, name, kind, int(bool(is_asset)), 0, "", currency),
        )
        aid = cur.lastrowid
        if balance is not None:
            _record_balance(conn, aid, date.today().isoformat(), balance, "manual")
        return aid


def get_account(account_id):
    """One account row (dict) or None — used to resolve an account's owner before
    populating its history from that person's imported statements."""
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM accounts WHERE id=?", (account_id,)).fetchone()
        return dict(row) if row else None


def list_accounts(person_id="all"):
    """Read the latest dated amount, including for old backfills with a stale current cache."""
    where, args = "", [date.today().isoformat()]
    if person_id is None:
        where = "WHERE a.person_id IS NULL"
    elif person_id != "all":
        where = "WHERE a.person_id=?"
        args.append(person_id)
    with get_conn() as conn:
        rows = conn.execute(f"""
            SELECT a.*, s.date AS balance_date, s.balance AS latest, s.currency AS latest_currency,
                   COALESCE(o.source, 'legacy') AS balance_source
            FROM accounts a LEFT JOIN balance_snapshots s ON s.account_id=a.id AND s.date=(
                SELECT MAX(date) FROM balance_snapshots WHERE account_id=a.id AND date<=?)
            LEFT JOIN balance_origins o ON o.account_id=a.id AND o.date=s.date
            {where} ORDER BY a.is_asset DESC, a.name""", args)
        accounts = []
        for row in rows:
            account = dict(row)
            latest, currency = account.pop("latest"), account.pop("latest_currency")
            if latest is not None:
                account["balance"] = latest if currency == account["currency"] else None
            elif not account["updated_at"]:
                account["balance"] = None
            accounts.append(account)
        return accounts


def _record_balance(conn, account_id, day, balance, source):
    """Update history and the current cache inside the caller's transaction."""
    if date.fromisoformat(day).isoformat() != day or day > date.today().isoformat():
        raise ValueError("Use a valid date through today")
    if not math.isfinite(float(balance)):
        raise ValueError("Invalid balance")
    account = conn.execute("SELECT currency FROM accounts WHERE id=?", (account_id,)).fetchone()
    if not account:
        raise LookupError("Account not found")
    if source == "statement":
        previous = conn.execute("""
            SELECT s.balance, o.source FROM balance_snapshots s
            LEFT JOIN balance_origins o USING(account_id, date)
            WHERE s.account_id=? AND s.date=?""", (account_id, day)).fetchone()
        if previous and (previous["source"] != "statement" or previous["balance"] == balance):
            return False
    conn.execute(
        """INSERT INTO balance_snapshots(account_id, date, balance, currency) VALUES (?,?,?,?)
           ON CONFLICT(account_id, date) DO UPDATE SET balance=excluded.balance, currency=excluded.currency""",
        (account_id, day, float(balance), account["currency"]))
    # A new observation supersedes a manual uncheck for this month only.
    conn.execute("DELETE FROM checklist_marks WHERE item=? AND month=? AND done=0",
                 (f"a{account_id}", day[:7]))
    conn.execute("INSERT OR REPLACE INTO balance_origins(account_id,date,source) VALUES (?,?,?)",
                 (account_id, day, source))
    conn.execute(
        """UPDATE accounts SET balance=?, updated_at=? WHERE id=? AND NOT EXISTS
           (SELECT 1 FROM balance_snapshots WHERE account_id=? AND date>? AND date<=?)""",
        (float(balance), day + "T00:00:00", account_id, account_id, day, date.today().isoformat()))
    return True


def record_statement_balance(conn, account_id, snapshot_date, balance):
    return _record_balance(conn, account_id, snapshot_date, balance, "statement")


def update_balances(entries, day):
    with get_conn() as conn:
        conn.execute("BEGIN IMMEDIATE")
        for account_id, value in entries:
            _record_balance(conn, account_id, day, value, "manual")


def write_snapshot(account_id, snap_date, balance):
    update_balances([(account_id, balance)], snap_date)


def update_account_balance(account_id, balance, snapshot_date=None):
    write_snapshot(account_id, snapshot_date or date.today().isoformat(), balance)


def account_snapshots(account_id):
    """All snapshots for one account, oldest first — for its balance history chart."""
    with get_conn() as conn:
        return [dict(r) for r in conn.execute(
            "SELECT s.date, s.balance, s.currency, a.currency AS account_currency "
            "FROM balance_snapshots s JOIN accounts a ON a.id=s.account_id WHERE s.account_id=? "
            "ORDER BY s.date", (account_id,))]


def transactions_for_file(person_id, file_hash):
    """All transactions imported from one file, in file order (date, id) — used to
    derive month-end balances for a Net Worth account."""
    with get_conn() as conn:
        return [dict(r) for r in conn.execute(
            "SELECT * FROM transactions WHERE person_id=? AND file_hash=? "
            "ORDER BY date, id", (person_id, file_hash))]


def delete_account(account_id):
    """Delete an account and its snapshots (cascade in app logic)."""
    with get_conn() as conn:
        conn.execute("DELETE FROM balance_origins WHERE account_id=?", (account_id,))
        conn.execute("DELETE FROM balance_snapshots WHERE account_id=?", (account_id,))
        conn.execute("DELETE FROM checklist_hidden WHERE account_id=?", (account_id,))
        conn.execute("DELETE FROM checklist_marks WHERE item=?", (f"a{account_id}",))
        conn.execute("DELETE FROM accounts WHERE id=?", (account_id,))


def get_snapshots(person_id="all"):
    """Snapshots tagged with their account's is_asset (and person_id), scoped by
    view. Feeds analytics.net_worth_trend, which needs is_asset per snapshot."""
    q = ("SELECT s.account_id, s.date, s.balance, s.currency, a.currency AS account_currency, a.is_asset, a.person_id, o.source "
         "FROM balance_snapshots s JOIN accounts a ON a.id=s.account_id "
         "LEFT JOIN balance_origins o ON o.account_id=s.account_id AND o.date=s.date")
    with get_conn() as conn:
        if person_id == "all":
            rows = conn.execute(q + " ORDER BY s.date")
        elif person_id is None:
            rows = conn.execute(q + " WHERE a.person_id IS NULL ORDER BY s.date")
        else:
            rows = conn.execute(q + " WHERE a.person_id=? ORDER BY s.date", (person_id,))
        return [dict(r) for r in rows]


def get_uncategorized_descriptions(person_id):
    with get_conn() as conn:
        rows = conn.execute(
            "SELECT DISTINCT description FROM transactions "
            "WHERE person_id=? AND category='Uncategorized' AND description != ''",
            (person_id,),
        )
        return [r["description"] for r in rows]


def apply_category_mapping(person_id, mapping):
    """mapping: {description: category}. Updates all matching transactions."""
    with get_conn() as conn:
        for desc, cat in mapping.items():
            conn.execute(
                "UPDATE transactions SET category=? WHERE person_id=? AND description=?",
                (cat, person_id, desc),
            )
