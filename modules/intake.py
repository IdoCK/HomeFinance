"""Reviewable statement batches and atomic, file-idempotent ledger writes.

Only additive sidecar tables are created here. Existing ledger rows and their
inclusion flags are never reclassified or deduplicated by intake.
"""
import hashlib
import io
import json
import math
import uuid
import zipfile
from datetime import date, datetime, timezone
from pathlib import Path

import pandas as pd

from modules import agent_parser, checklist, database as db, formats, fx, parsing, statement_balances

MAX_FILE_BYTES = 10 * 1024 * 1024
MAX_BATCH_BYTES = 50 * 1024 * 1024
MAX_FILES = 50
MAX_ROWS = 100_000
SUPPORTED_CURRENCIES = frozenset("USD ILS EUR GBP CAD AUD CHF JPY CNY HKD SGD INR NZD SEK NOK DKK PLN CZK HUF RON AED BRL MXN ZAR KRW TWD TRY THB".split())


class IntakeError(ValueError):
    def __init__(self, message, status_code=422):
        super().__init__(message)
        self.status_code = status_code


def init_tables():
    with db.get_conn() as conn:
        # Initialization can be reached by simultaneous first commits. Hold
        # one SQLite write lock across inspection and additive ALTERs so two
        # requests cannot both decide the same sidecar column is missing.
        conn.execute("BEGIN IMMEDIATE")
        conn.execute("""CREATE TABLE IF NOT EXISTS intake_account_links (
            person_id INTEGER NOT NULL, source_id INTEGER NOT NULL, account_key TEXT NOT NULL,
            account_id INTEGER NOT NULL, PRIMARY KEY(person_id, source_id, account_key))""")
        conn.execute("""CREATE TABLE IF NOT EXISTS intake_previews (
            id TEXT PRIMARY KEY, person_id INTEGER NOT NULL, account_key TEXT,
            file_hash TEXT NOT NULL, filename TEXT NOT NULL, source TEXT NOT NULL,
            payload TEXT NOT NULL, created_at TEXT NOT NULL)""")
        conn.execute("""CREATE TABLE IF NOT EXISTS intake_transaction_metadata (
            transaction_id INTEGER PRIMARY KEY, account_key TEXT, preview_id TEXT,
            filename TEXT NOT NULL, sheet TEXT, row_number INTEGER,
            state TEXT NOT NULL DEFAULT 'posted')""")
        columns = {row["name"] for row in conn.execute("PRAGMA table_info(intake_transaction_metadata)")}
        for column, kind in (("person_id", "INTEGER"), ("source_id", "INTEGER"), ("external_id", "TEXT")):
            if column not in columns:
                conn.execute(f"ALTER TABLE intake_transaction_metadata ADD COLUMN {column} {kind}")
        conn.execute("""CREATE UNIQUE INDEX IF NOT EXISTS intake_provider_identity
            ON intake_transaction_metadata(person_id,source_id,COALESCE(account_key,''),external_id)
            WHERE external_id IS NOT NULL""")


def validate_currency(currency, allow_auto=False):
    code = str(currency or "").strip().upper()
    if allow_auto and code == "AUTO":
        return None
    if code not in SUPPORTED_CURRENCIES:
        raise IntakeError(f"Choose a supported currency for '{currency or 'unknown'}'.")
    return code


def _validate_owner(person_id):
    with db.get_conn() as conn:
        if not conn.execute("SELECT 1 FROM people WHERE id=?", (person_id,)).fetchone():
            raise IntakeError("The selected person does not exist.")


def _tables(raw, filename):
    suffix = Path(filename).suffix.lower()
    if suffix not in {".csv", ".tsv", ".xlsx", ".xls"}:
        raise IntakeError(f"{filename}: use CSV, TSV, XLSX or XLS.")
    if suffix in {".xlsx", ".xls"}:
        if suffix == ".xlsx":
            with zipfile.ZipFile(io.BytesIO(raw)) as archive:
                if sum(info.file_size for info in archive.infolist()) > 100 * 1024 * 1024:
                    raise IntakeError(f"{filename}: expanded workbook is too large.", 413)
        sheets = pd.read_excel(io.BytesIO(raw), sheet_name=None, header=None, dtype=str)
        if len(sheets) > 50:
            raise IntakeError(f"{filename}: too many workbook sheets.", 413)
        return list(sheets.items())
    # Preserve blank physical rows so source_row points back to the uploaded
    # statement, unlike the legacy reader which removes blank lines first.
    import csv
    text = raw.decode("utf-8-sig", errors="replace")
    lines = [line for line in text.splitlines() if line.strip()]
    if not lines:
        return [(None, pd.DataFrame())]
    best_sep, best_width = ",", 0
    for separator in (",", "\t", ";", "|"):
        widths = {}
        for line in lines[:30]:
            width = len(next(csv.reader([line], delimiter=separator)))
            widths[width] = widths.get(width, 0) + 1
        mode = max(widths, key=widths.get)
        if mode > best_width:
            best_sep, best_width = separator, mode
    reader = csv.reader(io.StringIO(text), delimiter=best_sep)
    values, source_rows = [], []
    previous_line = 0
    for row in reader:
        source_rows.append(previous_line + 1)
        previous_line = reader.line_num
        values.append(row)
    width = max((len(row) for row in values), default=0)
    table = pd.DataFrame([row + [""] * (width - len(row)) for row in values], dtype=str)
    table.attrs["source_rows"] = source_rows
    return [(None, table)]


def _parse_table(table, filename, sheet, source, default_currency, rules, registry, source_id=None):
    label = f"{filename} / {sheet}" if sheet else filename
    if table.empty:
        return [], [f"{label}: no transaction rows found."]
    if len(table) > MAX_ROWS:
        raise IntakeError(f"{label}: too many rows.", 413)
    # Text matching must work for each sheet, including file_contains rules.
    table_text = table.to_csv(index=False, header=False)
    fmt, header_row = formats.match_format(table, table_text, registry)
    source_warning = None
    if fmt is not None:
        if source == "auto":
            source = fmt.get("source") or "auto"
            if source_id is None and "generic" in fmt.get("identifier", "").casefold():
                source_warning = f"{label}: generic layout interpreted as {source}; choose Bank explicitly for a bank statement."
        if default_currency:
            fmt = {**fmt, "parse": {**fmt.get("parse", {}), "default_currency": default_currency}}
        # Generic signed-amount layouts omit the optional balance column.
        # Only use an exact, unique header, never an available/summary balance.
        headers = [formats._norm(v) for v in table.iloc[header_row].tolist()]
        balance_headers = [h for h in headers if h in {"balance", "running balance", "running bal.", "running_balance"}]
        if len(balance_headers) == 1 and not fmt["parse"].get("balance_header") and not source_warning:
            fmt = {**fmt, "parse": {**fmt["parse"], "balance_header": balance_headers[0]}}
        rows, skipped, _ = formats.parse_with_format(table, fmt, header_row, source, parsing.categorize, rules)
        currency_header = fmt.get("parse", {}).get("currency_header")
        currency_column = formats._col_of([formats._norm(v) for v in table.iloc[header_row].tolist()], currency_header)
    else:
        # Summary/holdings sheets are not transaction tables. In particular, do
        # not ask the model to manufacture spending rows from balance summaries.
        has_dates = any("date" in str(cell).lower() or "תאריך" in str(cell) for cell in table.head(30).to_numpy().flat)
        if not has_dates:
            return [], [f"{label}: no recognizable transaction table; sheet skipped."]
        spec = agent_parser._call_ollama(agent_parser.DEFAULT_MODEL, agent_parser._sample_text(table), label)
        rows, skipped, _ = agent_parser._apply_spec(table, spec, source, parsing.categorize, rules, file_default=default_currency)
        currency_column = spec.get("currency_col")
        header_row = int(spec.get("header_row", 0))
    header_cells = [formats._norm(value) for value in table.iloc[header_row].tolist()]
    if currency_column is None:
        currency_column = next((index for index, name in enumerate(header_cells) if name in {"currency", "ccy", "מטבע"}), None)
    state_column = next((index for index, name in enumerate(header_cells) if name in {"status", "state", "transaction status"}), None)
    external_column = next((index for index, name in enumerate(header_cells) if name in {"external_id", "transaction_id"}), None)
    provider_source_column = formats._col_of(header_cells, "source") if source_id is not None else None
    provider_category_column = formats._col_of(header_cells, "category") if source_id is not None else None
    warnings = [f"{label}: skipped {skipped} unparseable row(s)."] if skipped else []
    if source_warning:
        warnings.append(source_warning)
    if source == "auto" and source_id is None:
        warnings.append(f"{label}: choose Bank or Credit card before saving; the statement type could not be identified.")
    output = []
    for ordinal, parsed in enumerate(rows):
        row = dict(parsed)
        source_row = row.pop("source_row", None)
        if source_row is None:
            raise IntakeError(f"{label}: parser did not supply the original row location.")
        # A populated but unrecognized currency column must never silently
        # become USD through the legacy parser's person-default fallback.
        if currency_column is not None:
            raw_currency = str(table.iloc[source_row - 1, currency_column]).strip().upper()
            if raw_currency and raw_currency != "NAN":
                code = agent_parser._CODE_CCY.get(raw_currency, raw_currency)
                if code in SUPPORTED_CURRENCIES:
                    row.update(currency=code, currency_source="column")
                else:
                    row.update(currency=raw_currency, currency_source="unknown")
        if row.get("currency_source") in {"person_default", "unknown"}:
            row.update(currency="", currency_source="unknown")
        physical_rows = table.attrs.get("source_rows")
        row_number = physical_rows[source_row - 1] if physical_rows else source_row
        state = "pending" if state_column is not None and str(table.iloc[source_row - 1, state_column]).strip().casefold() == "pending" else "posted"
        row.update(row_id=f"{sheet or 'file'}:{source_row}:{ordinal}",
                   provenance={"filename": filename, "sheet": sheet, "row_number": row_number},
                   duplicate_candidate=False, state=state)
        if state == "pending":
            row["included"] = False
        if source_id is not None:
            row["source_id"] = source_id
            for field, column in (("source", provider_source_column), ("category", provider_category_column)):
                if column is not None:
                    value = str(table.iloc[source_row - 1, column]).strip()
                    if value and value.casefold() != "nan":
                        row[field] = value
            if external_column is not None:
                external_id = str(table.iloc[source_row - 1, external_column]).strip()
                if external_id and external_id.casefold() != "nan":
                    row["external_id"] = external_id
        output.append(row)
    unknown = sum(row.get("currency") not in SUPPORTED_CURRENCIES for row in output)
    if unknown:
        warnings.append(f"{label}: {unknown} row(s) need a currency before import.")
    return output, warnings


def _fingerprint(row):
    return (row["date"], str(row["description"]).strip().casefold(), float(row["amount"]), row.get("currency", "USD"))


def parse_batch(files, person_id, currency="auto", source="auto", account_key=None, source_id=None, mapping_source_id=None):
    """Parse [(filename, bytes)] and persist owner-bound review tokens."""
    if not files or len(files) > MAX_FILES:
        raise IntakeError(f"Choose between 1 and {MAX_FILES} files.")
    if sum(len(raw) for _, raw in files) > MAX_BATCH_BYTES:
        raise IntakeError("The batch is larger than 50 MB.", 413)
    default_currency = validate_currency(currency, allow_auto=True)
    _validate_owner(person_id)
    if account_key is not None:
        account_key = str(account_key).strip() or None
        if account_key and len(account_key) > 200:
            raise IntakeError("Account key is too long.")
    init_tables()
    rules = [(category["name"], (category["keywords"] or "").split(",")) for category in db.get_categories()]
    registry = formats.load_formats()
    previews = []
    for filename, raw in files:
        if len(raw) > MAX_FILE_BYTES:
            raise IntakeError(f"{filename}: file is larger than 10 MB.", 413)
        file_hash = hashlib.sha256(raw).hexdigest()
        known = db.get_import(person_id, file_hash) is not None
        rows, warnings = [], []
        if known:
            warnings.append(f"{filename}: already imported for this person.")
        else:
            try:
                for sheet, table in _tables(raw, filename):
                    parsed, messages = _parse_table(table, filename, sheet, source, default_currency, rules, registry, source_id)
                    rows.extend(parsed)
                    warnings.extend(messages)
            except IntakeError:
                raise
            except Exception as exc:
                raise IntakeError(f"{filename}: could not parse the statement ({type(exc).__name__}).") from exc
        row_sources = {row.get("source", "auto") for row in rows}
        file_source = next(iter(row_sources)) if len(row_sources) == 1 else source
        previews.append({"preview_id": uuid.uuid4().hex, "filename": filename, "file_hash": file_hash,
                         "person_id": person_id, "account_key": account_key, "source": file_source,
                         "mapping_source_id": mapping_source_id or source_id,
                         "already_imported": known, "rows": rows, "warnings": warnings})
    if sum(len(preview["rows"]) for preview in previews) > MAX_ROWS:
        raise IntakeError("The batch contains too many transaction rows.", 413)
    # Potential overlaps are review hints only. Repeated purchases within one
    # statement are left alone; comparisons are across distinct files/history.
    fingerprints = {}
    with db.get_conn() as conn:
        historical = list(conn.execute("""SELECT t.date,t.description,t.amount,t.currency,t.file_hash,m.account_key
            FROM transactions t LEFT JOIN intake_transaction_metadata m ON m.transaction_id=t.id
            WHERE t.person_id=?""", (person_id,)))
    for row in historical:
        if row["account_key"] is None or account_key is None or row["account_key"] == account_key:
            fingerprints.setdefault(_fingerprint(dict(row)), set()).add("history:" + str(row["file_hash"]))
    for preview in previews:
        for row in preview["rows"]:
            fingerprints.setdefault(_fingerprint(row), set()).add(preview["file_hash"])
    for preview in previews:
        for row in preview["rows"]:
            matches = fingerprints[_fingerprint(row)]
            row["duplicate_candidate"] = bool(matches - {preview["file_hash"], "history:" + preview["file_hash"]})
    with db.get_conn() as conn:
        conn.executemany("""INSERT INTO intake_previews
            (id,person_id,account_key,file_hash,filename,source,payload,created_at) VALUES (?,?,?,?,?,?,?,?)""",
            [(p["preview_id"], person_id, account_key, p["file_hash"], p["filename"], source,
              json.dumps(p), datetime.now(timezone.utc).isoformat()) for p in previews])
        for preview in previews:
            statement_balances.add_preview_options(conn, preview)
            checklist.add_preview_options(conn, preview)
    unified = [{**row, "preview_id": p["preview_id"], "person_id": person_id, "account_key": account_key}
               for p in previews for row in p["rows"]]
    return {"files": previews, "rows": unified,
            "warnings": [warning for p in previews for warning in p["warnings"]],
            "duplicate_candidates": sum(row["duplicate_candidate"] for row in unified)}


def parse_staged(paths=None, person_id=None, currency="auto", source="auto", account_key=None):
    """Read only registered folder statements, retaining every original file.

    Source configuration supplies per-file defaults; request values fill gaps.
    A supplied path must be both staged and still inside its configured folder.
    """
    from modules import sources
    staged = sources.list_staged_files()
    wanted = None if paths is None else {str(Path(path).resolve()) for path in paths}
    allowed = {str(Path(item["path"]).resolve()) for item in staged}
    if wanted is not None and not wanted.issubset(allowed):
        raise IntakeError("Select only files currently staged by a configured folder source.")
    selected = [item for item in staged if wanted is None or str(Path(item["path"]).resolve()) in wanted]
    if len(selected) > MAX_FILES:
        raise IntakeError(f"Select up to {MAX_FILES} staged files.", 413)
    groups, total = {}, 0
    for item in selected:
        try:
            registered_source = sources.get_source(item["source_id"])
        except ValueError as exc:
            raise IntakeError("The statement's source no longer exists.", 409) from exc
        if registered_source is None:
            raise IntakeError("The statement's source no longer exists.")
        config = registered_source.get("config", {})
        configured_folder = config.get("folder")
        provider = registered_source.get("provider")
        if not configured_folder and provider not in {"plaid", "ibkr", "israeli"}:
            raise IntakeError("Only configured folder sources can stage local statements.")
        folder = Path(configured_folder).expanduser().resolve() if configured_folder and provider == "folder" else (db.DB_PATH.parent / "source-cache" / str(item["source_id"])).resolve()
        statement = Path(item["path"]).expanduser().resolve()
        if not statement.is_relative_to(folder) or not statement.is_file():
            raise IntakeError("A staged statement is outside its configured folder or is no longer available.")
        owner = item.get("person_id") if item.get("person_id") is not None else config.get("person_id")
        owner = person_id if owner is None else owner
        if owner is None:
            raise IntakeError(f"Choose a person for {item['filename']} before reviewing it.")
        key = (int(owner), config.get("currency") or currency, config.get("source") or source,
               item.get("account_key") or config.get("account_key") or account_key,
               item["source_id"] if provider != "folder" else None, item["source_id"])
        try:
            with statement.open("rb") as handle:
                raw = handle.read(MAX_FILE_BYTES + 1)
        except OSError as exc:
            raise IntakeError(f"{item['filename']}: statement is no longer readable.") from exc
        total += len(raw)
        if len(raw) > MAX_FILE_BYTES or total > MAX_BATCH_BYTES:
            raise IntakeError("Use files up to 10 MB and batches up to 50 MB.", 413)
        groups.setdefault(key, []).append((statement.name, raw))
    combined = {"files": [], "rows": [], "warnings": [], "duplicate_candidates": 0}
    for (owner, file_currency, file_source, file_account, source_id, mapping_source_id), files in groups.items():
        result = parse_batch(files, owner, file_currency, file_source, file_account, source_id, mapping_source_id)
        for field in ("files", "rows", "warnings"):
            combined[field].extend(result[field])
        combined["duplicate_candidates"] += result["duplicate_candidates"]
    if not selected:
        combined["warnings"].append("No staged statements are ready for review.")
    return combined


def _normalize_rows(rows):
    normalized = []
    if len(rows) > MAX_ROWS:
        raise IntakeError("Too many transaction rows.", 413)
    for original in rows:
        row = dict(original)
        row["currency"] = validate_currency(row.get("currency"))
        try:
            date.fromisoformat(row["date"])
            row["amount"] = float(row["amount"])
            if not math.isfinite(row["amount"]):
                raise ValueError("non-finite amount")
            if row.get("balance") is not None:
                row["balance"] = float(row["balance"])
                if not math.isfinite(row["balance"]):
                    raise ValueError("non-finite balance")
        except (KeyError, ValueError, TypeError) as exc:
            raise IntakeError("Every transaction needs a valid date and finite amount.") from exc
        if not isinstance(row.get("description"), str):
            raise IntakeError("Every transaction needs a description.")
        if row.get("state", "posted") not in {"pending", "posted"}:
            raise IntakeError("Transaction state must be pending or posted.")
        normalized.append(row)
    # Resolve conversion before taking SQLite's write lock: a missing FX rate
    # can require an offline-safe fetch/cache write on a different connection.
    fx.resolve_rows(normalized)
    return normalized


def commit_files(files):
    """Commit all reviewed files in one transaction, including their records.

    A preview_id means metadata and ownership come from the server. The legacy
    route supplies a trusted file descriptor directly, preserving its API.
    """
    if not files or len(files) > MAX_FILES:
        raise IntakeError(f"Choose between 1 and {MAX_FILES} files.")
    if sum(len(item.get("rows", [])) for item in files) > MAX_ROWS:
        raise IntakeError("The batch contains too many transaction rows.", 413)
    init_tables()
    prepared = []
    with db.get_conn() as conn:
        for supplied in files:
            item = dict(supplied)
            if item.get("preview_id"):
                preview_row = conn.execute("SELECT payload FROM intake_previews WHERE id=?", (item["preview_id"],)).fetchone()
                if preview_row is None:
                    raise IntakeError("This review could not be found. Parse the files again.", 404)
                preview = json.loads(preview_row["payload"])
                if item["person_id"] != preview["person_id"] or item.get("account_key") != preview["account_key"]:
                    raise IntakeError("This review belongs to a different person or account. Parse the files again.", 409)
                originals = {row["row_id"]: row for row in preview["rows"]}
                seen = set()
                reviewed = []
                for row in item["rows"]:
                    row_id = row.get("row_id")
                    if row_id not in originals or row_id in seen:
                        raise IntakeError("Review rows must retain their original unique row IDs.")
                    seen.add(row_id)
                    original = originals[row_id]
                    reviewed.append({**row, "provenance": original["provenance"],
                                     "source_id": original.get("source_id"), "external_id": original.get("external_id")})
                item = {**preview, "rows": reviewed, "statement_rows": preview["rows"],
                        "checklist_id": item.get("checklist_id"),
                        "account_id": item.get("account_id"), "skip_balance": item.get("skip_balance")}
            # A fully deselected statement must remain eligible for a later import.
            # Only known duplicates count toward skipped_files.
            if not item["rows"]:
                continue
            item["rows"] = _normalize_rows(item["rows"])
            prepared.append(item)
    imported = skipped_files = provider_duplicates = 0
    statements = []
    with db.get_conn() as conn:
        conn.execute("BEGIN IMMEDIATE")
        try:
            for item in prepared:
                owner = item["person_id"]
                if not conn.execute("SELECT 1 FROM people WHERE id=?", (owner,)).fetchone():
                    raise IntakeError("The selected person does not exist.")
                if conn.execute("SELECT 1 FROM imported_files WHERE person_id=? AND file_hash=?", (owner, item["file_hash"])).fetchone():
                    skipped_files += 1
                    continue
                conn.execute("""INSERT INTO imported_files(person_id,file_hash,filename,count,imported_at)
                    VALUES (?,?,?,?,?)""", (owner, item["file_hash"], item["filename"], len(item["rows"]), datetime.now(timezone.utc).isoformat()))
                inserted = []
                for row in item["rows"]:
                    if row.get("external_id") and row.get("source_id") is not None:
                        known = conn.execute("""SELECT 1 FROM intake_transaction_metadata
                            WHERE person_id=? AND source_id=? AND COALESCE(account_key,'')=? AND external_id=?""",
                            (owner, row["source_id"], item.get("account_key") or "", row["external_id"])).fetchone()
                        if known:
                            provider_duplicates += 1
                            continue
                    transaction = conn.execute("""INSERT INTO transactions
                        (person_id,date,description,amount,category,source,file_hash,included,balance,currency,currency_source,amount_base)
                        VALUES (?,?,?,?,?,?,?,?,?,?,?,?)""",
                        (owner, row["date"], row["description"], row["amount"], row.get("category", "Uncategorized"),
                         row.get("source", item.get("source", "auto")), item["file_hash"], int(row.get("included", True)), row.get("balance"),
                         row["currency"], row.get("currency_source", "unknown"), row.get("amount_base")))
                    origin = row.get("provenance", {"filename": item["filename"]})
                    conn.execute("""INSERT INTO intake_transaction_metadata
                        (transaction_id,account_key,preview_id,filename,sheet,row_number,state,person_id,source_id,external_id) VALUES (?,?,?,?,?,?,?,?,?,?)""",
                        (transaction.lastrowid, item.get("account_key"), item.get("preview_id"), origin["filename"],
                         origin.get("sheet"), origin.get("row_number"), row.get("state", "posted"), owner, row.get("source_id"), row.get("external_id")))
                    inserted.append(row)
                    imported += 1
                if inserted:
                    statements.append((item, inserted))
                conn.execute("""UPDATE imported_files SET count=(SELECT COUNT(*) FROM transactions WHERE person_id=? AND file_hash=?)
                    WHERE person_id=? AND file_hash=?""", (owner, item["file_hash"], owner, item["file_hash"]))
            balance_result = statement_balances.record(conn, statements)
            checklist.record_statements(conn, statements)
        except Exception:
            conn.rollback()
            raise
    return {"imported": imported, "skipped_files": skipped_files, "duplicates": skipped_files + provider_duplicates,
            **balance_result}
