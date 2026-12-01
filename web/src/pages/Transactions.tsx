import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { pillStyle as pill } from "@/lib/ui";
import {
  flexRender,
  getCoreRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type ColumnOrderState,
  type ColumnSizingState,
  type SortingState,
} from "@tanstack/react-table";
import { getTransactions, updateTransaction, getTransferPairs, type Transaction, type TransferPair, type TransactionClassification } from "@/lib/api";
import { classify } from '@/lib/planning-api';
import { usePersona } from "@/lib/persona";
import { personaInkForPerson } from '@/lib/persona-identity';
import { useCurrency } from "@/lib/currency";
import { Count } from "@/components/period-motion";
import { Money, formatMoney } from "@/components/money";
import { isBrowserDemo } from '@/lib/browser-demo';

const classificationChoices: [TransactionClassification, string][] = [['auto', 'Automatic'], ['recurring', 'Recurring'], ['discretionary', 'Discretionary'], ['planned', 'Planned purchase'], ['irregular_essential', 'Irregular essential'], ['transfer', 'Transfer'], ['card_payment', 'Card payment']];

function ClassificationCell({ row, save }: { row: Transaction; save: (id: number, value: TransactionClassification) => Promise<void> }) {
  const [saving, setSaving] = useState(false);
  const classification = row.classification || 'auto';
  const reason = countReason(row);
  return <div style={{ display: 'grid', gap: 3 }}><select aria-label={`Classification for ${row.description}`} value={classification} disabled={saving} onChange={async (event) => {
    const value = event.target.value as TransactionClassification;
    setSaving(true);
    try { await save(row.id, value); } finally { setSaving(false); }
  }} style={{ ...pill, width: '100%', minWidth: 0, padding: '4px 8px' }}>{classificationChoices.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select><small style={{ color: 'var(--fl-muted)', fontSize: 11 }}>{reason ? `Not counted · ${reason}` : 'Counted in totals'}</small></div>;
}
function countReason(row: Transaction) {
  const classification = row.classification || 'auto';
  return row.state === 'pending' ? 'pending' : row.included !== 1 ? 'raw exclusion' : classification === 'transfer' ? 'transfer' : classification === 'card_payment' ? 'card payment' : null;
}
function ledgerFields(t: Transaction, currency: Transaction["original_currency"]): Record<string, string> {
  const classification = classificationChoices.find(([id]) => id === (t.classification || "auto"))?.[1] ?? "";
  const reason = countReason(t);
  return {
    date: t.date,
    description: t.description + (t.state === "pending" ? " Pending" : ""),
    person: t.person ?? "",
    category: t.category,
    amount: [t.amount, currency, formatMoney(t.amount, currency), t.rate_stale ? "no rate" : ""].join(" "),
    original: [t.original_amount, t.original_currency, formatMoney(t.original_amount, t.original_currency), t.original_currency === currency ? "-" : ""].join(" "),
    classification: classification + (reason ? " Not counted " + reason : " Counted in totals"),
    included: t.included ? "yes raw included" : "no raw excluded",
  };
}

type IncludeFilter = "all" | "in" | "out";
type Person = { id: number; name: string };

const personaColor = (personId: number, people: Person[]) =>
  personaInkForPerson(personId, people);

// Default left-to-right order; "person" only exists in Joint view. Reorder + resize
// are user-adjustable (drag headers / drag borders) and persisted per device.
const ORDER_KEY = "homefinance.txn.column_order";
const SIZE_KEY = "homefinance.txn.column_sizing";
const defaultOrder = (joint: boolean): string[] =>
  joint
    ? ["date", "description", "person", "category", "amount", "original", "classification", "included"]
    : ["date", "description", "category", "amount", "original", "classification", "included"];

function loadJSON<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    return v ? (JSON.parse(v) as T) : fallback;
  } catch {
    return fallback;
  }
}
function saveJSON(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* ignore (private mode / disabled storage) */
  }
}

// Keep a saved order valid as columns appear/disappear (the Joint "person" column):
// drop unknown ids, then splice any missing ones back at their default position.
function reconcileOrder(defaults: string[], saved: string[]): string[] {
  const result = saved.filter((id) => defaults.includes(id));
  for (const id of defaults) {
    if (result.includes(id)) continue;
    const di = defaults.indexOf(id);
    let at = result.length;
    for (let i = di - 1; i >= 0; i--) {
      const pos = result.indexOf(defaults[i]);
      if (pos !== -1) { at = pos + 1; break; }
    }
    result.splice(at, 0, id);
  }
  return result;
}

export default function Transactions({ onChanged }: { onChanged?: () => void } = {}) {
  const { personId, persona, people } = usePersona();
  const { currency } = useCurrency();
  const [params, setParams] = useSearchParams();
  const linkedId = Number(params.get('transaction_id')) || null;
  const focusLinkedRow = useCallback((node: HTMLTableRowElement | null) => { node?.focus(); }, []);
  const [data, setData] = useState<Transaction[]>([]);
  const [mutationError, setMutationError] = useState('');
  const [sorting, setSorting] = useState<SortingState>([]);
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [search, setSearch] = useState("");
  // Allow deep-linking a category filter, e.g. /transactions?category=Uncategorized
  // from the Overview uncategorized badge. Read once at mount (BrowserRouter keeps
  // window.location in sync after a <Link> navigation).
  const [category, setCategory] = useState(
    () => params.get("category") ?? "all",
  );
  const [include, setInclude] = useState<IncludeFilter>("all");
  const [ccyFilter, setCcyFilter] = useState<string>("all");
  const [fileFilter, setFileFilter] = useState<string>("all");

  const [pairs, setPairs] = useState<TransferPair[]>([]);

  // Excel-like grid state: column order + per-column widths, persisted per device.
  const [columnOrder, setColumnOrder] = useState<ColumnOrderState>(() => loadJSON(ORDER_KEY, [] as string[]));
  const [columnSizing, setColumnSizing] = useState<ColumnSizingState>(() => loadJSON(SIZE_KEY, {}));
  const dragCol = useRef<string | null>(null);
  const scopeEpoch = useRef(0);

  useEffect(() => {
    let alive = true;
    scopeEpoch.current += 1;
    getTransactions({ personId, display: currency }).then((d) => alive && setData(d)).catch(() => alive && setData([]));
    if (!isBrowserDemo) getTransferPairs(personId).then((p) => alive && setPairs(p)).catch(() => alive && setPairs([]));
    return () => { alive = false; scopeEpoch.current += 1; };
  }, [personId, currency]);

  const isJoint = persona === "joint";

  // Keep the persisted order coherent with the columns that currently exist.
  useEffect(() => {
    setColumnOrder((prev) => reconcileOrder(defaultOrder(isJoint), prev));
  }, [isJoint]);
  useEffect(() => { saveJSON(ORDER_KEY, columnOrder); }, [columnOrder]);
  useEffect(() => { saveJSON(SIZE_KEY, columnSizing); }, [columnSizing]);

  // Exclude both sides of a detected transfer, then refresh the list + suggestions.
  const excludePair = async (p: TransferPair) => {
    const epoch = scopeEpoch.current;
    setMutationError('');
    const ids = [p.out_id, p.in_id].filter((x): x is number => x != null);
    try {
      // Invalidate after every persisted leg, including a partially failed pair.
      await Promise.all(ids.map(async (id) => {
        await updateTransaction(id, { included: false });
        onChanged?.();
      }));
    } catch {
      if (scopeEpoch.current === epoch) setMutationError('Could not exclude both transfer sides. Check their raw inclusion flags and try again.');
      return;
    }
    if (scopeEpoch.current !== epoch) return;
    try {
      const [txns, next] = await Promise.all([getTransactions({ personId, display: currency }), getTransferPairs(personId)]);
      if (scopeEpoch.current !== epoch) return;
      setData(txns);
      setPairs(next);
    } catch {
      if (scopeEpoch.current === epoch) setMutationError('Transfer exclusions saved. Could not refresh the ledger; reload this page to check the latest records.');
    }
  };

  // Only suggest pairs whose sides are still both counted (nothing to do otherwise).
  const openPairs = pairs.filter((p) => p.both_included);

  const categories = useMemo(
    () => Array.from(new Set(data.map((t) => t.category))).sort(),
    [data],
  );

  // Source-file options for the "by file" filter. Rows imported before
  // file-tracking have no filename — group them under a single sentinel.
  const UNTRACKED = "\u0000untracked"; // sentinel that can't collide with a filename
  const fileOptions = useMemo(
    () => Array.from(new Set(data.map((t) => t.filename ?? UNTRACKED))).sort(),
    [data],
  );

  // Refetch in display currency after writing; PATCH may return storage amounts.
  const patch = useCallback(async (id: number, body: { category?: string; included?: boolean }) => {
    const epoch = scopeEpoch.current;
    setMutationError('');
    try {
      await updateTransaction(id, body);
    } catch {
      if (scopeEpoch.current === epoch) setMutationError('Could not save this transaction. Please try again.');
      return;
    }
    onChanged?.();
    if (scopeEpoch.current !== epoch) return;
    try {
      const next = await getTransactions({ personId, display: currency });
      if (scopeEpoch.current === epoch) setData(next);
    } catch {
      if (scopeEpoch.current === epoch) setMutationError('Transaction saved. Could not refresh the ledger; reload this page to check the latest records.');
    }
  }, [personId, currency, onChanged]);

  const setClassification = useCallback(async (id: number, value: TransactionClassification) => {
    const epoch = scopeEpoch.current;
    setMutationError('');
    try {
      await classify(id, value);
    } catch {
      if (scopeEpoch.current === epoch) setMutationError('Could not save this classification. Your original transaction is unchanged; try again.');
      return;
    }
    onChanged?.();
    if (scopeEpoch.current !== epoch) return;
    setData((current) => current.map((row) => row.id === id ? { ...row, classification: value } : row));
    try {
      const next = await getTransactions({ personId, display: currency });
      if (scopeEpoch.current === epoch) setData(next);
    } catch {
      if (scopeEpoch.current === epoch) setMutationError('Classification saved. Could not refresh the ledger; reload this page to check the latest records.');
    }
  }, [personId, currency, onChanged]);

  const indexed = useMemo(() => data.map(row => {
    const fields = ledgerFields(row, currency);
    if (!isJoint) delete fields.person;
    for (const id of Object.keys(fields)) fields[id] = fields[id].toLowerCase();
    return { row, fields, text: [...Object.values(fields), row.filename ?? ""].join(" ").toLowerCase() };
  }), [data, currency, isJoint]);
  const rows = useMemo(() => {
    const query = search.trim().toLowerCase();
    const active = Object.entries(filters).filter(([id, term]) => term.trim() && (id !== "person" || isJoint))
      .map(([id, term]) => [id, term.trim().toLowerCase()]);
    return indexed.filter(({ row, fields, text }) =>
      (!query || text.includes(query)) && active.every(([id, term]) => fields[id]?.includes(term)) &&
      (category === "all" || row.category === category) && (linkedId === null || row.id === linkedId) &&
      (include === "all" || row.included === (include === "in" ? 1 : 0)) &&
      (ccyFilter === "all" || row.original_currency === ccyFilter) &&
      (fileFilter === "all" || (row.filename ?? UNTRACKED) === fileFilter)
    ).map(({ row }) => row);
  }, [indexed, search, filters, isJoint, category, linkedId, include, ccyFilter, fileFilter]);

  // Match the rendered typeface and cell padding. Stop measuring as soon as
  // one description reaches the wrapping limit, even for a large import.
  const descriptionWidth = useMemo(() => {
    const cap = 300;
    const canvas = document.createElement("canvas");
    const pen = typeof CanvasRenderingContext2D === "undefined" ? null : canvas.getContext("2d");
    if (pen) pen.font = "14px " + getComputedStyle(document.body).fontFamily;
    let width = 126;
    for (const row of rows) {
      const textWidth = pen ? pen.measureText(row.description).width : row.description.length * 8;
      width = Math.max(width, Math.ceil(textWidth) + 23);
      if (width >= cap) return cap;
    }
    return width;
  }, [rows]);

  const columns = useMemo<ColumnDef<Transaction>[]>(() => {
    const cols: ColumnDef<Transaction>[] = [
      {
        accessorKey: "date",
        header: "Date",
        size: 100,
        minSize: 76,
        cell: (c) => <span style={{ color: "var(--fl-muted)", fontVariantNumeric: "tabular-nums" }}>{c.getValue<string>()}</span>,
      },
      {
        accessorKey: "description",
        header: "Description",
        size: descriptionWidth,
        minSize: 112,
        maxSize: descriptionWidth,
        cell: (c) => {
          const v = c.getValue<string>();
          return <span title={v} style={{ display: "block", whiteSpace: "normal", overflowWrap: "anywhere", lineHeight: 1.45 }}>{v}{c.row.original.state === 'pending' && <small className="calm-status" style={{ marginLeft: 8 }}>Pending · not counted</small>}</span>;
        },
      },
    ];
    if (isJoint) {
      cols.push({
        accessorKey: "person",
        header: "Person",
        enableSorting: false,
        size: 140,
        minSize: 90,
        cell: (c) => (
          <span title={c.getValue<string>()} style={{ display: "flex", alignItems: "center", gap: 6, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            <span style={{ flex: "none", width: 8, height: 8, borderRadius: 999, background: personaColor(c.row.original.person_id, people) }} />
            {c.getValue<string>()}
          </span>
        ),
      });
    }
    cols.push(
      {
        accessorKey: "category",
        header: "Category",
        enableSorting: false,
        size: 180,
        minSize: 110,
        cell: (c) => {
          const row = c.row.original;
          if (isBrowserDemo) return row.category;
          return (
            <input
              list="hf-categories"
              defaultValue={row.category}
              aria-label={`Category for ${row.description}`}
              onBlur={(e) => {
                const v = e.target.value.trim();
                if (v && v !== row.category) patch(row.id, { category: v });
              }}
              style={{ ...pill, padding: "4px 10px", width: "100%", minWidth: 0 }}
            />
          );
        },
      },
      {
        accessorKey: "amount",
        header: "Amount",
        size: 128,
        minSize: 90,
        cell: (c) => <div style={{ textAlign: "right" }}><Money value={c.getValue<number>()} colored rateMissing={c.row.original.rate_stale} /></div>,
      },
      {
        id: "original",
        header: "Original",
        enableSorting: false,
        size: 116,
        minSize: 76,
        cell: (c) => {
          const t = c.row.original;
          if (t.original_currency === currency) return <span style={{ color: "var(--fl-muted)" }}>—</span>;
          return (
            <span style={{ color: "var(--fl-muted)", fontSize: 12, fontVariantNumeric: "tabular-nums" }}>
              <Count value={t.original_amount} format={value => formatMoney(value, t.original_currency)} />
            </span>
          );
        },
      },
      {
        accessorKey: 'classification',
        header: 'Classification',
        enableSorting: false,
        size: 200,
        minSize: 160,
        cell: (c) => isBrowserDemo ? classificationChoices.find(([value]) => value === (c.row.original.classification ?? 'auto'))?.[1] : <ClassificationCell row={c.row.original} save={setClassification} />,
      },
      {
        accessorKey: "included",
        header: "Raw",
        enableSorting: false,
        size: 52,
        minSize: 44,
        maxSize: 72,
        cell: (c) => {
          const row = c.row.original;
          if (isBrowserDemo) return row.included ? 'Yes' : 'No';
          return (
            <div style={{ textAlign: "center" }}>
              <input
                type="checkbox"
                checked={row.included === 1}
                disabled={row.state === 'pending'}
                title={row.state === 'pending' ? 'Pending activity is not counted in spending until posted.' : undefined}
                aria-label={`Include ${row.description}`}
                onChange={(e) => patch(row.id, { included: e.target.checked })}
              />
            </div>
          );
        },
      },
    );
    return cols;
  }, [descriptionWidth, isJoint, people, currency, patch, setClassification]);

  const table = useReactTable({
    data: rows,
    columns,
    // Key rows by their real transaction id (not the default row index), so React
    // keeps each <tr> tied to its transaction across filtering/sorting. Without
    // this, the uncontrolled category <input> in a reused row would keep a stale
    // value (wrong category shown) and flicker on edit.
    getRowId: (t) => String(t.id),
    state: { sorting, columnOrder, columnSizing },
    onSortingChange: setSorting,
    onColumnOrderChange: setColumnOrder,
    onColumnSizingChange: setColumnSizing,
    columnResizeMode: "onChange",
    enableColumnResizing: true,
    initialState: { pagination: { pageIndex: 0, pageSize: 100 } },
    getPaginationRowModel: getPaginationRowModel(),
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });

  const visible = table.getRowModel().rows;
  const leafColumns = table.getVisibleLeafColumns();

  // Move to the target position, including the last column.
  const moveColumn = (to: string) => {
    const from = dragCol.current;
    dragCol.current = null;
    if (!from || from === to) return;
    setColumnOrder((prev) => {
      const base = prev.length ? prev : defaultOrder(isJoint);
      const next = base.filter((id) => id !== from);
      next.splice(base.indexOf(to), 0, from);
      return next;
    });
  };
  const moveColumnByKey = (id: string, direction: number) => {
    const order = leafColumns.map((column) => column.id);
    const position = order.indexOf(id);
    const target = position + direction;
    if (position < 0 || target < 0 || target >= order.length) return;
    [order[position], order[target]] = [order[target], order[position]];
    setColumnOrder(order);
  };

  return (
    // minmax(0,1fr) caps the single column at the container width so a wide table
    // scrolls inside its own card instead of stretching the whole page (grid items
    // default to min-width:auto, which would otherwise grow to the table's width).
    <div className="ledger-page">
      {mutationError && <p role="alert" className="calm-error">{mutationError}</p>}<header style={{ display: "grid", gap: 12 }}>
        <h1 style={{ fontWeight: 800, letterSpacing: "-0.03em", fontSize: 24, margin: 0 }}>Transactions</h1>
        <p style={{ margin: 0, color: "var(--fl-muted)", fontSize: 13 }}>Review categories and classifications in this ledger. “Raw” preserves the original inclusion flag. Pending rows, transfers and card payments are not counted in spending or income even when that flag is checked. Other classifications keep actual spending included.</p>
        {linkedId !== null && <div className="calm-actions"><span>Reviewing transaction {linkedId} from Home.</span><button type="button" className="calm-button secondary" onClick={() => { const next = new URLSearchParams(params); next.delete('transaction_id'); setParams(next); }}>Show all transactions</button></div>}
        <div className="ledger-toolbar">
          <input type="search" aria-label="Search transactions" placeholder="Search…" value={search} onChange={(e) => setSearch(e.target.value)} style={pill} />
          <select aria-label="Filter by category" value={category} onChange={(e) => setCategory(e.target.value)} style={pill}>
            <option value="all">All categories</option>
            {categories.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          <select aria-label="Filter by inclusion" value={include} onChange={(e) => setInclude(e.target.value as IncludeFilter)} style={pill}>
            <option value="all">All</option>
            <option value="in">Raw included</option>
            <option value="out">Raw excluded</option>
          </select>
          <select aria-label="Filter by original currency" value={ccyFilter} onChange={(e) => setCcyFilter(e.target.value)} style={pill}>
            <option value="all">Any currency</option>
            <option value="ILS">₪ entered</option>
            <option value="USD">$ entered</option>
          </select>
          <select value={fileFilter} onChange={(e) => setFileFilter(e.target.value)} style={pill} aria-label="Filter by file">
            <option value="all">All files</option>
            {fileOptions.map((f) =>
              f === UNTRACKED
                ? <option key={f} value={f}>(no file)</option>
                : <option key={f} value={f}>{f}</option>,
            )}
          </select>
          {!isBrowserDemo && <Link to="/import" style={{ ...pill, textDecoration: "none", fontWeight: 700, color: "var(--brand-accent)", display: "inline-flex", alignItems: "center" }}>
            + Import
          </Link>}
        </div>
      </header>

      <datalist id="hf-categories">
        {categories.map((c) => <option key={c} value={c} />)}
      </datalist>

      {openPairs.length > 0 && (
        <section aria-label="Transfer pairs" className="frosted-card ledger-pairs" style={{ padding: 16, display: "grid", gap: 10 }}>
          <div style={{ fontSize: 13 }}>
            <strong>{openPairs.length} transfer {openPairs.length === 1 ? "pair" : "pairs"} detected.</strong>{" "}
            <span style={{ color: "var(--fl-muted)" }}>Money moved between accounts isn't spend or income — exclude both sides so it doesn't double-count.</span>
          </div>
          {openPairs.map((p, i) => (
            <div key={`${p.out_id}-${p.in_id}-${i}`} style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", fontSize: 13 }}>
              <span style={{ fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>
                <Money
                  value={-(p.out_amount ?? p.amount)}
                  currency={(p.out_currency as import("@/lib/currency").Currency) ?? "USD"}
                  colored
                />
                {" → "}
                <Money
                  value={p.in_amount ?? p.amount}
                  currency={(p.in_currency as import("@/lib/currency").Currency) ?? "USD"}
                  colored
                />
              </span>
              <span style={{ color: "var(--fl-muted)" }}>{p.out_desc} → {p.in_desc}</span>
              {p.cross_person && <span style={{ ...pill, padding: "2px 8px", fontSize: 11 }}>cross-person</span>}
              <button onClick={() => excludePair(p)} style={{ ...pill, marginLeft: "auto", fontWeight: 700, color: "var(--persona-solid)" }}>
                Exclude both
              </button>
            </div>
          ))}
        </section>
      )}

      {/* Spreadsheet viewport: a fixed-height scroll region you pan in both
          directions (like Excel), with the header row frozen at the top. The
          table sizes to its columns, so a too-wide grid scrolls here instead of
          widening the page. */}
      <section className="frosted-card ledger-card">
        {table.getPageCount() > 1 && <nav className="calm-actions" aria-label="Transaction pages">
          <button className="calm-button secondary" disabled={!table.getCanPreviousPage()} onClick={() => table.previousPage()}>Previous</button>
          <span>Page {table.getState().pagination.pageIndex + 1} of {table.getPageCount()}</span>
          <button className="calm-button secondary" disabled={!table.getCanNextPage()} onClick={() => table.nextPage()}>Next</button>
        </nav>}
        <div className="ledger-scroll" tabIndex={0} role="region" aria-label="Transaction table">
          <table style={{ width: table.getTotalSize(), borderCollapse: "collapse", tableLayout: "fixed", fontSize: 14 }}>
            <colgroup>
              {leafColumns.map((col) => <col key={col.id} style={{ width: col.getSize() }} />)}
            </colgroup>
            <thead>
              {table.getHeaderGroups().map((hg) => (
                <tr key={hg.id}>
                  {hg.headers.map((h) => {
                    const sortable = h.column.getCanSort();
                    const dir = h.column.getIsSorted();
                    const right = h.column.id === "amount";
                    return (
                      <th
                        key={h.id}
                        tabIndex={0}
                        title="Drag to reorder, or focus and press Alt + Left or Right"
                        draggable
                        onDragStart={event => {
                          dragCol.current = h.column.id;
                          event.dataTransfer.setData('text/plain', h.column.id);
                          event.dataTransfer.effectAllowed = 'move';
                        }}
                        onDragEnd={() => { dragCol.current = null; }}
                        onDragOver={event => event.preventDefault()}
                        onDrop={event => { event.preventDefault(); moveColumn(h.column.id); }}
                        onKeyDown={event => {
                          if (!event.altKey || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
                          event.preventDefault();
                          moveColumnByKey(h.column.id, event.key === 'ArrowLeft' ? -1 : 1);
                        }}
                        scope="col"
                        aria-sort={sortable ? dir === 'asc' ? 'ascending' : dir === 'desc' ? 'descending' : 'none' : undefined}
                        style={{
                          cursor: "grab", position: "sticky", top: 0, zIndex: 1, background: "var(--fl-card)",
                          textAlign: right ? "right" : "left",
                          padding: "0 10px", height: 38,
                          borderBottom: "1px solid var(--fl-line)", borderRight: "1px solid var(--fl-line)",
                          color: dir ? "var(--persona-solid)" : "var(--fl-muted)",
                          textTransform: "uppercase", fontSize: 11, letterSpacing: "0.06em", fontWeight: 700,
                        }}
                      >
                        <span
                          style={{
                            display: "inline-flex", alignItems: "center", gap: 4, maxWidth: "100%",
                            cursor: sortable ? "pointer" : "grab", userSelect: "none",
                          }}
                        >
                          {sortable ? <button type="button" aria-label={`Sort by ${String(h.column.columnDef.header)}`} onClick={h.column.getToggleSortingHandler()} style={{ font: 'inherit', color: 'inherit', textTransform: 'inherit', background: 'none', border: 0, padding: 0, cursor: 'pointer', display: 'inline-flex', gap: 4, alignItems: 'center', minHeight: 38 }}>
                            {flexRender(h.column.columnDef.header, h.getContext())}<span aria-hidden>{dir === 'asc' ? '▲' : dir === 'desc' ? '▼' : ''}</span>
                          </button> : <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{flexRender(h.column.columnDef.header, h.getContext())}</span>}
                        </span>
                        <input type="text" className="ledger-column-filter"
                          aria-label={`Search ${h.column.columnDef.header} column`} placeholder="Filter"
                          value={filters[h.column.id] ?? ""}
                          onChange={event => setFilters(current => ({ ...current, [h.column.id]: event.target.value }))}
                          onDragStart={event => event.stopPropagation()} />
                        {h.column.getCanResize() && (
                          <div
                            role="separator"
                            tabIndex={0}
                            aria-label={`Resize ${String(h.column.columnDef.header)} column`}
                            aria-orientation="vertical"
                            aria-valuemin={h.column.columnDef.minSize ?? 20}
                            aria-valuemax={Math.min(h.column.columnDef.maxSize ?? 5000, 5000)}
                            aria-valuenow={h.column.getSize()}
                            onKeyDown={(event) => {
                              if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
                              event.preventDefault();
                              const delta = (event.shiftKey ? 50 : 10) * (event.key === 'ArrowRight' ? 1 : -1);
                              const size = Math.max(h.column.columnDef.minSize ?? 20, Math.min(h.column.columnDef.maxSize ?? 5000, 5000, h.column.getSize() + delta));
                              setColumnSizing((current) => ({ ...current, [h.column.id]: size }));
                            }}
                            onMouseDown={h.getResizeHandler()}
                            onTouchStart={h.getResizeHandler()}
                            onClick={(e) => e.stopPropagation()}
                            style={{
                              position: "absolute", top: 0, right: 0, height: "100%", width: 6,
                              cursor: "col-resize", touchAction: "none", userSelect: "none",
                              background: h.column.getIsResizing() ? "var(--persona-solid)" : "transparent",
                            }}
                          />
                        )}
                      </th>
                    );
                  })}
                </tr>
              ))}
            </thead>
            <tbody>
              {visible.map((r) => {
                const muted = r.original.included === 0;
                return (
                  <tr
                    key={r.id}
                    ref={r.original.id === linkedId ? focusLinkedRow : undefined}
                    tabIndex={r.original.id === linkedId ? -1 : undefined}
                    style={{
                      background: muted ? 'var(--brand-soft)' : undefined,
                    }}
                  >
                    {r.getVisibleCells().map((cell) => (
                      <td
                        key={cell.id}
                        style={{
                          padding: "8px 10px", height: 40,
                          borderBottom: "1px solid var(--fl-line)", borderRight: "1px solid var(--fl-line)",
                          overflow: "hidden", whiteSpace: "nowrap",
                        }}
                      >
                        {flexRender(cell.column.columnDef.cell, cell.getContext())}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
          {visible.length === 0 && (
            <p style={{ color: "var(--fl-muted)", padding: 24, textAlign: "center" }}>No transactions match these filters.</p>
          )}
        </div>
      </section>
    </div>
  );
}
