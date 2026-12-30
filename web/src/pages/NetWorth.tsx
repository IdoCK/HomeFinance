import { Presence } from '@radix-ui/react-presence';
import { useEffect, useRef, useState } from "react";
import { CalendarPlus, Check, ChevronLeft, ChevronRight, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { PersonaName, PeriodFrame, usePeriodData } from "@/components/period-motion";
import {
  getNetWorth, getNetWorthGrowth, addAccount, updateAccountBalance,
  deleteAccount, getReconciliation, getAccountHistory, getAccountImports, recordAccountSnapshot,
  populateFromStatements, type Account, type AccountSnapshot, type StatementImport,
  type WorthMonth, type MonthlyPosition, type NetWorthData, type NetWorthGrowth, type ReconciliationResult,
} from "@/lib/api";
import { isBrowserDemo } from "@/lib/browser-demo";
import { usePersona } from "@/lib/persona";
import { useCurrency, type Currency } from "@/lib/currency";
import { formatMoney } from "@/components/money";
import { Sparkline } from "@/components/charts/sparkline";
import { BalanceHistory, WorthHistory } from '@/components/charts/worth-charts';
import { Loading } from "@/components/loading";
import { QuickBalances } from "@/components/new-worth/quick-balances";
import "./NetWorth.css";

const KINDS = ["checking", "savings", "investment", "property", "credit_card", "loan", "other"];
const isAssetKind = (kind: string) => kind !== "credit_card" && kind !== "loan";

// The API returns null for unconvertible balances, including historical ones.
const amount = (value: number, currency: Currency) =>
  Number.isFinite(value) ? formatMoney(value, currency) : "Unavailable";

const dateLabel = (iso: string) => new Date(iso.slice(0, 10) + "T00:00:00").toLocaleDateString(
  "en-US", { month: "short", day: "numeric", year: "numeric" },
);

function Change({ value, percent, currency }: { value: number; percent?: number | null; currency: Currency }) {
  return (
    <strong className={value > 0 ? "nw-gain" : value < 0 ? "nw-loss" : undefined}>
      {value > 0 && "+"}{amount(value, currency)}
      {Number.isFinite(percent) && <span> ({percent! > 0 && "+"}{percent}%)</span>}
    </strong>
  );
}

const monthLabel = (iso: string) => new Date(iso + "T12:00:00").toLocaleDateString(
  "en-US", {month: "long", year: "numeric"},
);

function SnapshotPicker({ months, index, choose }: {
  months: WorthMonth[]; index: number; choose: (iso: string) => void;
}) {
  return <div className="nw-month">
    <button aria-label="Previous snapshot" disabled={index === 0} onClick={() => choose(months[index-1].date)}>
      <ChevronLeft size={23}/>
    </button>
    <select aria-label="Snapshot month" value={months[index].date} onChange={e => choose(e.target.value)}>
      {months.slice().reverse().map(m => <option key={m.date} value={m.date}>{monthLabel(m.date)}</option>)}
    </select>
    <button aria-label="Next snapshot" disabled={index === months.length-1} onClick={() => choose(months[index+1].date)}>
      <ChevronRight size={23}/>
    </button>
  </div>;
}

function Coverage({ month, accounts }: { month: WorthMonth; accounts: Account[] }) {
  const pending = month.accounts.filter(p => p.status !== "current");
  if (!pending.length) return <span className="nw-muted">All {accounts.length} {accounts.length === 1 ? "account" : "accounts"} updated</span>;
  return <div role="status" className="nw-pending">
    <strong>Review {pending.length} of {accounts.length} accounts</strong>
    {pending.map(p => <span key={p.id}>
      {accounts.find(a => a.id === p.id)?.name} &middot; {p.status === "missing" ? "No balance" :
        p.status === "outdated" && p.date ? "Carried from " + dateLabel(p.date) : "Check currency"}
    </span>)}
  </div>;
}

function RecordedWorth({ data, growth, currency, snapshot, historical }: {
  snapshot?: WorthMonth; historical: boolean;
  data: NetWorthData & { warnings?: string[] }; growth: NetWorthGrowth | null; currency: Currency;
}) {
  const { summary, delta, trend } = data;
  const prior = trend.at(-2);
  const dates = new Set(trend.filter(p => Number.isFinite(p.net)).map(p => Date.parse(p.date)).filter(Number.isFinite));
  const missingHistory = !snapshot && trend.some(p => ![p.net, p.assets, p.liabilities].every(Number.isFinite));
  const hasHistory = dates.size >= 2;
  const hasTotal = Number.isFinite(summary.net);
  const partial = historical && snapshot?.accounts.some(p => p.status === "missing");
  return (
    <section className="frosted-card nw-card nw-recorded" aria-label="Recorded net worth">
      <dl className="nw-summary">
        <div>
          <dt>{partial ? "Net worth of recorded accounts" : historical ? "Net worth" : "Current net worth"}</dt>
          <dd data-testid="networth-total">{amount(summary.net, currency)}</dd>
        </div>
        <div><dt>Assets</dt><dd>{amount(summary.assets, currency)}</dd></div>
        <div><dt>Debt</dt><dd>{amount(summary.liabilities, currency)}</dd></div>
      </dl>
      {hasTotal && (
        <dl className="nw-changes">
          {prior && Number.isFinite(delta) && Number.isFinite(prior.net) && (
            <div><dt>{snapshot ? "Since " + monthLabel(prior.date) : "Since " + dateLabel(prior.date)}</dt><dd><Change value={delta!} currency={currency} /></dd></div>
          )}
          {hasHistory && growth && Number.isFinite(growth.trailing_abs) && (
            <div><dt>Past 12 months</dt><dd><Change value={growth.trailing_abs!} percent={growth.trailing_pct} currency={currency} /></dd></div>
          )}
        </dl>
      )}
      {snapshot && <Coverage month={snapshot} accounts={data.accounts}/>}
      {!hasTotal && <p role="status">{snapshot?.accounts.some(p => p.status === "missing")
        ? "A complete total needs a dated balance for each account."
        : "A missing exchange rate prevents a complete total in " + currency + "."}</p>}
      {data.warnings?.map(warning => <p role="status" key={warning}>{warning}</p>)}
      {hasHistory ? (
        <WorthHistory trend={trend} currency={currency} />
      ) : (
        <p className="nw-muted">{missingHistory
          ? "History is unavailable because some balances could not be converted."
          : snapshot ? "Monthly history starts with two recorded months." : "History appears after balances are recorded on two different dates."}</p>
      )}
    </section>
  );
}

function Benchmarks({ growth: g, currency }: { growth: NetWorthGrowth; currency: Currency }) {
  const fire = Number.isFinite(g.fire_number) && Number.isFinite(g.pct_to_fire);
  if (!Number.isFinite(g.cagr) && !fire && !Number.isFinite(g.runway_months)) return null;
  return (
    <details className="frosted-card nw-card nw-details" aria-label="Wealth stats">
      <summary>Growth and spending benchmarks</summary>
      <dl className="nw-benchmarks">
        {Number.isFinite(g.cagr) && <div>
          <dt>Annual net worth growth</dt>
          <dd>{Math.round(g.cagr! * 100)}%</dd>
          <dd>Includes contributions{g.span_years ? ` over ${g.span_years} years` : ""}</dd>
        </div>}
        {fire && <div>
          <dt>Financial independence (FIRE)</dt>
          <dd>{Math.round(g.pct_to_fire! * 100)}% of {amount(g.fire_number!, currency)}</dd>
          <dd>Target of 25 × annual spending{Number.isFinite(g.monthly_expenses) && ` (${amount(g.monthly_expenses * 12, currency)})`}</dd>
        </div>}
        {Number.isFinite(g.runway_months) && <div>
          <dt>Net worth in months of bills</dt>
          <dd>{g.runway_months} mo</dd>
          <dd>Includes noncash assets{g.monthly_committed > 0 && ` · ${amount(g.monthly_committed, currency)} in monthly bills`}</dd>
        </div>}
      </dl>
    </details>
  );
}

type History = AccountSnapshot[] | null | undefined;
type SnapshotResponse = AccountSnapshot & {
  original_balance?: number; original_currency?: string; display_currency?: string;
};
const accountCurrency = (a: Account): Currency => a.currency === "ILS" ? "ILS" : "USD";

// The history endpoint can include a USD conversion alongside the entered balance.
function nativeHistory(account: Account, snapshots: SnapshotResponse[]) {
  const currency = accountCurrency(account);
  const dated = new Map<number, AccountSnapshot>();
  for (const s of snapshots) {
    const time = Date.parse(s.date);
    if (!Number.isFinite(time)) continue;
    const balance = s.original_currency === currency && s.original_balance != null
      ? s.original_balance
      : (s.display_currency ?? s.original_currency ?? currency) === currency ? s.balance : NaN;
    dated.set(time, { date: s.date, balance });
  }
  return [...dated.entries()].sort(([a], [b]) => a - b).map(([, point]) => point);
}

type Save = <T>(request: Promise<T>, onSuccess?: (result: T) => void, message?: string | null) => void;
type Panel = "history" | "today" | "past" | "remove";

function AccountRow({ a, owner, currency, save, history, panel, open, position, asOf, saving }: {
  position?: MonthlyPosition; asOf?: string;
  a: Account; owner?: string; currency: Currency; save: Save; saving: boolean;
  history: History; panel?: Panel; open: (panel?: Panel) => void;
}) {
  const toggle = useRef<HTMLButtonElement>(null);
  const native = accountCurrency(a);
  const plot = usePeriodData(history, asOf ?? "latest", String(a.id));
  const name = a.name.toLowerCase();
  const kind = a.kind.replace("_", " ");
  const description = [
    owner && !name.startsWith(owner.toLowerCase() + " ") && owner,
    !name.includes(kind) && kind,
    a.is_asset ? "Asset" : "Debt",
  ].filter(Boolean).join(" · ");
  const balance = asOf ? position?.balance : a.balance;
  const detailsId = `nw-account-${a.id}`;
  const closeEditor = () => {
    open("history");
    toggle.current?.focus({ preventScroll: true });
  };

  return (
    <li className="nw-account">
      <div className="nw-row">
        <button ref={toggle} type="button" className="nw-history-link" disabled={saving}
          aria-expanded={!!panel} aria-controls={panel ? detailsId : undefined}
          aria-label={`${panel ? "Hide" : "Show"} history for ${a.name}, ${description}, ${balance == null ? "Unavailable" : amount(balance, currency)}`}
          onClick={() => open(panel ? undefined : "history")}>
          <ChevronRight size={18} aria-hidden="true" className="nw-chevron" />
          <span className="nw-account-name">
            <strong>{a.name}</strong>
            <span className="nw-muted">{description}</span>
            {position && <span className={position.status === "current" ? "nw-muted" : "nw-attention"}>
              {position.status === "outdated" && "Outdated · "}
              {position.date ? dateLabel(position.date) : "Missing balance"}
              {position.source && position.source !== "legacy" && " · " + position.source}
            </span>}
          </span>
          <PeriodFrame clock={plot.clock}>
            {plot.data && plot.data.length >= 2 && plot.data.every(p => Number.isFinite(p.balance)) &&
              <span className="nw-spark">
                <Sparkline values={plot.data.map(s => s.balance)} height={28}
                  accent={a.is_asset ? "var(--pos)" : "var(--neg)"} ariaLabel={a.name + " trend"} />
              </span>}
          </PeriodFrame>
          <strong className="nw-amount">{balance == null ? "Unavailable" : amount(balance, currency)}</strong>
        </button>
        {!isBrowserDemo && (
          <div className="nw-tools">
            {!asOf && <button type="button" className="calm-button" disabled={saving}
              onClick={() => open("today")} aria-label={`Update balance for ${a.name}`} aria-expanded={panel === "today"}>
              Update balance
            </button>}
            <button type="button" className="calm-button secondary" disabled={saving}
              onClick={() => open("past")} aria-label={`Add past balance for ${a.name}`} aria-expanded={panel === "past"}>
              <CalendarPlus size={16} aria-hidden="true" /> Add past balance
            </button>
          </div>
        )}
      </div>
      <Presence present={!!panel}><div id={detailsId} className="nw-detail" data-open={!!panel} inert={!panel}>
        {!isBrowserDemo && (panel === "today" || panel === "past") &&
          <BalanceEditor key={panel} a={a} past={panel === "past"} asOf={asOf} history={history}
            save={save} saving={saving} onDone={closeEditor} />}
        <section className="nw-history" aria-label={`Balance history for ${a.name}`}>
          <h3>Balance history · {native}{asOf && ` through ${dateLabel(asOf)}`}</h3>
          {history === undefined ? <p className="nw-muted" role="status">Loading balance history…</p>
            : history === null ? <p role="status">Could not load balance history.</p>
            : <BalanceHistory snapshots={history} currency={native} name={a.name} />}
          {isBrowserDemo && <p className="nw-muted">Read-only demo. Add dated balances in the desktop app.</p>}
        </section>
        {!isBrowserDemo && !asOf && panel === "history" &&
          <button type="button" className="nw-remove" disabled={saving} onClick={() => open("remove")}
            aria-label={`Remove ${a.name} account`}><Trash2 size={15} aria-hidden="true" /> Remove account</button>}
        {!isBrowserDemo && panel === "remove" && <div className="nw-line nw-manage">
          <strong>Remove {a.name} from your accounts?</strong>
          <div className="nw-tools">
            <button type="button" className="calm-button secondary" disabled={saving} onClick={closeEditor}>Cancel</button>
            <button type="button" className="calm-button" disabled={saving}
              onClick={() => save(deleteAccount(a.id), () => open(), `${a.name} removed`)}>Confirm removal</button>
          </div>
        </div>}
      </div></Presence>
    </li>
  );
}

// A date input uses local calendar days, including around midnight and DST changes.
function yesterday() {
  const day = new Date();
  day.setDate(day.getDate() - 1);
  return [day.getFullYear(), String(day.getMonth() + 1).padStart(2, "0"), String(day.getDate()).padStart(2, "0")].join("-");
}

function BalanceEditor({ a, past, asOf, history, save, saving, onDone }: {
  a: Account; past: boolean; asOf?: string; history: History;
  save: Save; saving: boolean; onDone: () => void;
}) {
  const [date, setDate] = useState(asOf ?? "");
  const original = a.original_balance;
  const latest = yesterday();
  const maxDate = asOf && asOf < latest ? asOf : latest;
  const existing = past && history?.find(p => p.date.slice(0, 10) === date);

  return (
    <div className="nw-manage nw-editor" onKeyDown={e => {
      if (e.key === "Escape" && !saving) onDone();
    }}>
      <strong>{past ? "Add a historical balance" : "Update today’s balance"} · {a.name}</strong>
      <form className="nw-fields" onSubmit={event => {
        event.preventDefault();
        const raw = new FormData(event.currentTarget).get("balance");
        const value = raw ? Number(raw) : NaN;
        if (saving || !Number.isFinite(value) || value < 0 || (past && (!date || date > maxDate))) return;
        if (past) {
          save(recordAccountSnapshot(a.id, date, value), onDone,
            `${a.name} · Historical balance saved for ${dateLabel(date)}`);
        } else {
          save(updateAccountBalance(a.id, value), onDone, `${a.name} · Today’s balance updated`);
        }
      }}>
        {past && <label>Past date<input autoFocus required type="date" max={maxDate}
          aria-label={`Snapshot date for ${a.name}`} value={date} onChange={e => setDate(e.target.value)} /></label>}
        <label>{a.is_asset ? "Balance" : "Amount owed"} in {accountCurrency(a)}
          <input autoFocus={!past} required type="number" name="balance" min="0" step="0.01"
            defaultValue={past ? "" : original ?? ""} onFocus={e => e.target.select()}
            aria-label={`${past ? "Snapshot balance" : "Balance"} for ${a.name}`} />
        </label>
        <button className="calm-button" disabled={saving}>
          {past ? "Save past balance" : "Save today’s balance"}
        </button>
        <button type="button" className="calm-button secondary" disabled={saving} onClick={onDone}>Cancel</button>
      </form>
      {existing && <p role="status">Already recorded for {dateLabel(date)}: {amount(existing.balance, accountCurrency(a))}</p>}
      {past && <StatementBalances a={a} save={save} saving={saving} onDone={onDone} />}
    </div>
  );
}

function StatementBalances({ a, save, saving, onDone }: {
  a: Account; save: Save; saving: boolean; onDone: () => void;
}) {
  const [imports, setImports] = useState<StatementImport[]>();
  const [picked, setPicked] = useState<string[]>([]);
  const [note, setNote] = useState("");

  useEffect(() => {
    let alive = true;
    getAccountImports(a.id).then(d => alive && setImports(d.imports))
      .catch(() => alive && setNote("Could not load statements."));
    return () => { alive = false; };
  }, [a.id]);

  const populate = () => {
    setNote("");
    save(populateFromStatements(a.id, picked), result => {
      if (result.recorded) {
        toast.success(`${a.name} · ${result.recorded} month-end ${result.recorded === 1 ? "balance" : "balances"} added`);
        onDone();
      } else {
        const message = result.skipped ? "Existing balances preserved. No new dates to add."
          : "No running balances found. Use a statement with a balance column.";
        setNote(message);
        toast.info(message);
      }
    }, null);
  };

  if (!imports?.length) return note ? <p role="status">{note}</p> : null;
  return (
    <details className="nw-statements">
      <summary>Add month-end balances from statements</summary>
      <p className="nw-muted">Select statements for {a.name}. This checks all months in each file.</p>
      {imports.map(im => (
        <button key={im.file_hash} type="button" disabled={saving} aria-pressed={picked.includes(im.file_hash)}
          onClick={() => setPicked(prev => prev.includes(im.file_hash)
            ? prev.filter(hash => hash !== im.file_hash) : [...prev, im.file_hash])}>
          <span>{im.filename} · {im.count} rows</span>
          {picked.includes(im.file_hash) && <Check size={16} aria-hidden="true" />}
        </button>
      ))}
      <button type="button" className="calm-button secondary" onClick={populate} disabled={saving || !picked.length}>
        Add month-end balances
      </button>
      {note && <p role="status">{note}</p>}
    </details>
  );
}

function AddAccount({ save, personId, currency, saving }: { save: Save; saving: boolean; personId?: number; currency: Currency }) {
  const [adding, setAdding] = useState(false);
  const [kind, setKind] = useState("checking");
  const close = () => { setAdding(false); setKind("checking"); };
  if (!adding) return <button className="calm-button secondary" onClick={() => setAdding(true)}>+ Add an account</button>;
  return (
    <form className="nw-fields" onSubmit={event => {
      event.preventDefault();
      const fields = new FormData(event.currentTarget);
      const name = String(fields.get("name")).trim();
      const balance = fields.get("balance") === "" ? null : Number(fields.get("balance"));
      if (name && (balance === null || (Number.isFinite(balance) && balance >= 0))) {
        save(addAccount({ personId, name, kind, isAsset: isAssetKind(kind), balance, currency }), close, `${name} added`);
      }
    }}>
      <label>Account name<input required name="name" placeholder="Account name" /></label>
      <label>Kind<select value={kind} onChange={e => setKind(e.target.value)}>
        {KINDS.map(k => <option key={k} value={k}>{k.replace("_", " ")}</option>)}
      </select></label>
      <label>{isAssetKind(kind) ? "Balance" : "Debt"} in {currency}
        <input name="balance" placeholder="Optional" type="number" min="0" step="0.01" />
      </label>
      <button className="calm-button" disabled={saving}>Add account</button>
      <button type="button" className="calm-button secondary" onClick={close}>Cancel</button>
    </form>
  );
}

function Reconciliation({ statements }: ReconciliationResult) {
  const issues = statements.filter(s => !s.ok || s.chain_breaks).length;
  return (
    <details className="frosted-card nw-card nw-details">
      <summary>Statement reconciliation · {issues ? `${issues} to review` : "All matched"}</summary>
      {statements.map(stmt => (
        <section key={stmt.filename} aria-label={`Statement reconciliation: ${stmt.filename}`}>
          <div className="nw-line">
            <strong>{stmt.filename}</strong>
            <strong className={stmt.ok ? "nw-gain" : "nw-loss"}>
              {stmt.ok ? "Ties out" : `Off by ${amount(Math.abs(stmt.discrepancy), stmt.currency)}`}
            </strong>
          </div>
          <p className="nw-muted">
            {amount(stmt.begin, stmt.currency)} opening · {amount(stmt.end, stmt.currency)} closing · {stmt.n} rows
            {stmt.chain_breaks > 0 && ` · ${stmt.chain_breaks} balance break${stmt.chain_breaks === 1 ? "" : "s"}`}
          </p>
        </section>
      ))}
    </details>
  );
}

export default function NetWorth() {
  const { personId, persona } = usePersona();
  const { currency } = useCurrency();
  if (persona !== "joint" && personId == null) return <Loading />;
  // Remount synchronously so even a slow or failed read cannot leak the previous scope.
  return <WorthView key={`${persona}:${personId ?? "household"}:${currency}`} personId={personId} currency={currency} />;
}

function WorthView({ personId, currency }: { personId?: number; currency: Currency }) {
  const { label } = usePersona();
  const [data, setData] = useState<NetWorthData | null>(null);
  const [growth, setGrowth] = useState<NetWorthGrowth | null>(null);
  const [recon, setRecon] = useState<ReconciliationResult | null>(null);
  const [revision, setRevision] = useState(0);
  const [chosenMonth, setChosenMonth] = useState<string>();
  const [active, setActive] = useState<{ id: number; panel: Panel }>();
  const [saving, setSaving] = useState(false);
  const [histories, setHistories] = useState<Record<number, History>>({});
  const [failed, setFailed] = useState(false);
  const [saveError, setSaveError] = useState(false);

  useEffect(() => {
    let alive = true;
    const params = { personId, display: currency };
    getNetWorth(params).then(value => {
      if (!alive) return;
      setData(value);
      setHistories({});
      for (const account of value.accounts) {
        const store = (points: History) => {
          if (alive) setHistories(prev => ({ ...prev, [account.id]: points }));
        };
        getAccountHistory(account.id).then(d => store(nativeHistory(account, d.snapshots)))
          .catch(() => store(null));
      }
    }).catch(() => alive && setFailed(true));
    getNetWorthGrowth(params).then(value => alive && setGrowth(value)).catch(() => alive && setGrowth(null));
    if (!isBrowserDemo) {
      getReconciliation(personId).then(value => alive && setRecon(value)).catch(() => alive && setRecon(null));
    }
    return () => { alive = false; };
  }, [personId, currency, revision]);

  const reload = () => {
    setFailed(false);
    setGrowth(null);
    setRevision(n => n + 1);
  };
  const save: Save = (request, onSuccess, message = "Account balances saved") => {
    setSaving(true);
    setSaveError(false);
    request.then(result => {
      if (message) toast.success(message);
      onSuccess?.(result);
      reload();
    }, () => {
      setSaveError(true);
      toast.error("Could not save changes. Please try again.");
    }).finally(() => setSaving(false));
  };

  if (failed) return (
    <div className="nw-line" role="alert">
      Could not load net worth for {label} in {currency}.
      <button className="calm-button secondary" onClick={reload}>Retry</button>
    </div>
  );
  if (!data) return <Loading />;

  const { accounts, summary, trend, split, monthly = [] } = data;
  const wanted = monthly.findIndex(m => m.date === chosenMonth);
  const index = wanted < 0 ? monthly.length - 1 : wanted;
  const snapshot = monthly[index];
  const historical = index < monthly.length - 1;
  const prior = monthly[index-1];
  const sameAccounts = prior && prior.accounts.length === snapshot.accounts.length &&
    prior.accounts.every(p => snapshot.accounts.some(current =>
      current.id === p.id && (current.status === "missing") === (p.status === "missing")));
  const delta = sameAccounts && Number.isFinite(prior.net) && Number.isFinite(snapshot?.net)
    ? Math.round((snapshot.net - prior.net) * 100) / 100 : null;
  const displayData = snapshot ? { ...data, summary: snapshot, trend: monthly.slice(0,index+1), delta } : data;
  const asOf = historical ? snapshot.date : undefined;
  const viewHistories = asOf ? Object.fromEntries(Object.entries(histories).map(([id, points]) =>
    [id, points?.filter(point => point.date <= asOf) ?? points])) : histories;
  const hasBalances = accounts.length > 0 || trend.length > 0 || !!summary.assets || !!summary.liabilities;

  return (
    <div className="nw-page">
      <header className="nw-line nw-heading">
        {snapshot && <SnapshotPicker months={monthly} index={index} choose={date => { setActive(undefined); setSaveError(false); setChosenMonth(date); }}/>}
        <span><PersonaName>{label}</PersonaName> · {currency}{isBrowserDemo && " · Read only"}</span>
        {!isBrowserDemo && <QuickBalances accounts={accounts} histories={viewHistories} saving={saving} save={save} initialDate={asOf} />}
      </header>
      {saveError && <p className="nw-loss" role="alert">Could not save changes. Please try again.</p>}
      {hasBalances && <RecordedWorth data={displayData} snapshot={snapshot} historical={historical} growth={historical ? null : growth} currency={currency} />}
      <section className="frosted-card nw-card nw-accounts" aria-label="Account balances">
        <div className="nw-line">
          <h2>Account balances</h2>
          {!historical && !isBrowserDemo && <AddAccount saving={saving} personId={personId} currency={currency} save={save} />}
        </div>
        {!historical && personId == null && split && split.length > 0 && (
          <dl className="nw-split" aria-label="Household breakdown">
            {split.map(s => (
              <div key={s.person_id ?? "shared"}>
                <dt>{s.name} <span>net</span></dt>
                <dd>{amount(s.net, currency)}</dd>
              </div>
            ))}
          </dl>
        )}
        {accounts.length ? (
          <ul>
            {accounts.map(a => (
              <AccountRow key={a.id} a={a} position={snapshot?.accounts.find(row => row.id === a.id)}
                asOf={asOf} currency={currency} save={save} saving={saving} history={viewHistories[a.id]}
                panel={active?.id === a.id ? active.panel : undefined}
                open={panel => {
                  setSaveError(false);
                  setActive(panel ? { id: a.id, panel } : undefined);
                }}
                owner={personId == null ? split?.find(s => s.person_id === a.person_id)?.name : undefined} />
            ))}
          </ul>
        ) : (
          <p className="nw-muted">{isBrowserDemo ? "No balances recorded for this profile." : "No accounts yet. Add one to start tracking net worth."}</p>
        )}
      </section>
      {!historical && hasBalances && Number.isFinite(summary.net) && growth && <Benchmarks growth={growth} currency={currency} />}
      {!historical && !isBrowserDemo && !!recon?.statements.length && <Reconciliation statements={recon.statements} />}
    </div>
  );
}
