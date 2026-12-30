import { useCallback, useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { pillStyle as pill } from "@/lib/ui";
import {
  getPeople, renamePerson,
  getCategories, upsertCategory, deleteCategory,
  getVendors, upsertVendor, deleteVendor,
  getDisplayRate, setDisplayRate, refreshDisplayRate, getUntrackedCount,
  type Person, type DisplayRate,
} from "@/lib/api";
import { usePersona } from "@/lib/persona";
import { useCurrency, type Currency } from "@/lib/currency";
import { getAssumedReturn, setAssumedReturn } from "@/lib/prefs";
import { Banner } from "@/components/ui/banner";

const h2: CSSProperties = { fontSize: 12, textTransform: "uppercase", letterSpacing: "0.08em", color: "var(--fl-muted)", margin: 0 };

type Rule = { id: number; name: string; keywords: string; parent?: string | null };

type RuleKind = "category" | "vendor";

function useWrite() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const run = async (action: () => Promise<void>, failure: string) => {
    if (pending) return;
    setPending(true);
    setError("");
    try {
      await action();
    } catch {
      setError(failure);
    } finally {
      setPending(false);
    }
  };
  return { pending, error, setError, run };
}

function WriteError({ message, retry }: { message: string; retry?: () => void }) {
  if (!message) return null;
  return <span role="alert" className="calm-error">{message}{" "}
    {retry && <button type="button" className="calm-button secondary" onClick={retry}>Retry</button>}
  </span>;
}

function PersonName({ person, onSaved }: { person: Person; onSaved: (saved: Person) => void }) {
  const [draft, setDraft] = useState(person.name);
  const write = useWrite();
  const save = () => {
    const name = draft.trim();
    if (!name) return write.setError("Enter a name.");
    if (name === person.name) return setDraft(name);
    write.run(async () => {
      const saved = await renamePerson(person.id, name);
      setDraft(saved.name);
      onSaved(saved);
    }, "Could not save the name for " + person.name + ".");
  };
  return <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
    <input value={draft} readOnly={write.pending} aria-label={`Name for person ${person.id}`}
      onChange={event => { setDraft(event.target.value); write.setError(""); }}
      onBlur={save} style={{ ...pill, width: 220 }} />
    <WriteError message={write.error} retry={draft.trim() ? save : undefined} />
  </div>;
}

function RuleRow({ kind, item, personId, onSaved, onRemoved }: {
  kind: RuleKind; item: Rule; personId: number;
  onSaved: (item: Rule) => void; onRemoved: () => void;
}) {
  const [draft, setDraft] = useState<Partial<Pick<Rule, "keywords" | "parent">>>({});
  const [removing, setRemoving] = useState(false);
  const write = useWrite();
  const keywords = draft.keywords ?? item.keywords;
  const parent = draft.parent ?? item.parent ?? "";
  const save = () => {
    if (removing) return;
    const changedParent = parent !== (item.parent ?? "");
    if (!changedParent && keywords === item.keywords) return setDraft({});
    write.run(async () => {
      const body = { personId, name: item.name, keywords };
      const response = kind === "category"
        ? await upsertCategory(changedParent ? { ...body, parent } : body)
        : await upsertVendor(body);
      if (!response.ok) throw new Error();
      onSaved({ ...item, keywords, parent });
      setDraft({});
    }, "Could not save changes to " + item.name + ".");
  };
  const remove = () => write.run(async () => {
    const response = await (kind === "category" ? deleteCategory : deleteVendor)(item.id);
    if (!response.ok) throw new Error();
    onRemoved();
  }, "Could not remove " + item.name + ".");

  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
      <span style={{ fontWeight: 700, minWidth: 120 }}>{item.name}</span>
      <input value={keywords} readOnly={write.pending || removing}
        aria-label={"Keywords for " + kind + " " + item.name}
        onChange={event => { setDraft({ ...draft, keywords: event.target.value }); write.setError(""); }}
        onBlur={save} placeholder="comma-separated keywords" style={{ ...pill, flex: 1, minWidth: 160 }} />
      {kind === "category" && (
        <input value={parent} readOnly={write.pending || removing}
          aria-label={"Parent group for category " + item.name}
          onChange={event => { setDraft({ ...draft, parent: event.target.value }); write.setError(""); }}
          onBlur={save} placeholder="parent group" style={{ ...pill, width: 130 }} />
      )}
      {removing ? <div role="group" className="calm-actions">
        <span>Remove {item.name} for everyone?</span>
        <button disabled={write.pending} className="calm-button secondary" onClick={() => { setRemoving(false); write.setError(""); }}>Cancel</button>
        <button disabled={write.pending} className="calm-button" onClick={remove}>Confirm removal</button>
      </div> : <button disabled={write.pending} className="budget-edit" onClick={() => { write.setError(""); setRemoving(true); }}
        aria-label={"Remove " + kind + " " + item.name}>Remove</button>}
      <WriteError message={write.error} retry={removing ? undefined : save} />
    </div>
  );
}

function RuleSection({ kind, personId }: { kind: RuleKind; personId: number | null }) {
  const [name, setName] = useState("");
  const [keywords, setKeywords] = useState("");
  const [items, setItems] = useState<Rule[]>([]);
  const [loadError, setLoadError] = useState(false);
  const [revision, setRevision] = useState(0);
  const write = useWrite();
  useEffect(() => {
    if (personId == null) return;
    let active = true;
    const read = kind === "category" ? getCategories : getVendors;
    read(personId).then(
      rows => { if (active) { setItems(rows); setLoadError(false); } },
      () => { if (active) setLoadError(true); },
    );
    return () => { active = false; };
  }, [kind, personId, revision]);
  const Title = kind === "category" ? "Categories" : "Vendor groups";
  const namePh = kind === "category" ? "New category name" : "New vendor name";
  const kwPh = kind === "category" ? "Category keywords" : "Vendor keywords";
  const addLabel = kind === "category" ? "Add category" : "Add vendor";

  const add = () => {
    if (!name.trim() || personId == null) return;
    write.run(async () => {
      const upsert = kind === "category" ? upsertCategory : upsertVendor;
      const response = await upsert({ personId, name: name.trim(), keywords });
      if (!response.ok) throw new Error();
      setName("");
      setKeywords("");
      setRevision(value => value + 1);
    }, "Could not save " + name.trim() + ". Try adding it again.");
  };

  return (
    <section className="frosted-card" style={{ padding: 20, display: "grid", gap: 10 }}>
      <h2 style={h2}>{Title}</h2>
      <p style={{ margin: 0, fontSize: 12, color: "var(--fl-muted)" }}>Shared across everyone</p>
      {loadError ? <WriteError message={"Could not load " + Title.toLowerCase() + "."} retry={() => setRevision(value => value + 1)} />
        : items.length === 0 && <div style={{ color: "var(--fl-muted)", fontSize: 13 }}>None yet.</div>}
      {personId != null && items.map(item => (
        <RuleRow key={item.id} kind={kind} item={item} personId={personId}
          onSaved={saved => setItems(rows => rows.map(row => row.id === saved.id ? saved : row))}
          onRemoved={() => setItems(rows => rows.filter(row => row.id !== item.id))} />
      ))}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", borderTop: "1px solid var(--fl-line)", paddingTop: 10 }}>
        <label className="finance-rule-field"><span>{kind === 'category' ? 'Category name' : 'Vendor group name'}</span><input placeholder={namePh} value={name} readOnly={write.pending} onChange={(e) => { setName(e.target.value); write.setError(""); }} style={{ ...pill, width: '100%' }} /></label>
        <label className="finance-rule-field finance-rule-keywords"><span>{kwPh}</span><input placeholder={kwPh} value={keywords} readOnly={write.pending} onChange={(e) => { setKeywords(e.target.value); write.setError(""); }} style={{ ...pill, width: '100%' }} /></label>
        <button disabled={personId == null || write.pending || !name.trim()} onClick={add} style={{ ...pill, fontWeight: 700, color: "var(--brand-accent)", alignSelf: 'end' }}>{addLabel}</button>
      </div>
      <WriteError message={write.error} />
    </section>
  );
}

export default function Settings({ beforeSections }: { beforeSections?: ReactNode } = {}) {
  const [group,setGroup] = useState(beforeSections ? 'Preferences' : 'People');
  const { personId: activePersonId } = usePersona();
  const { currency, setCurrency } = useCurrency();
  const [people, setPeople] = useState<Person[]>([]);
  const selected = activePersonId ?? people[0]?.id ?? null;
  const [rate, setRate] = useState<DisplayRate | null>();
  const [rateDraft, setRateDraft] = useState<string | null>(null);
  const [fxMsg, setFxMsg] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const rateWrite = useWrite();
  useEffect(() => {
    let active = true;
    getDisplayRate("ILS").then(
      value => { if (active) setRate(value); },
      () => { if (active) setRate(null); },
    );
    return () => { active = false; };
  }, []);

  const saveRate = () => {
    if (rateDraft == null) return;
    const value = Number(rateDraft);
    if (!Number.isFinite(value) || value <= 0) return rateWrite.setError("Enter an exchange rate greater than zero.");
    if (value === rate?.rate) return setRateDraft(null);
    rateWrite.run(async () => {
      const saved = await setDisplayRate("ILS", value);
      if (!saved.ok) throw new Error();
      setRate({ base: "USD", quote: "ILS", rate: saved.rate, source: "manual" });
      setRateDraft(null);
      setFxMsg("");
    }, "Could not confirm the exchange rate change.");
  };
  const refreshRate = async () => {
    setRefreshing(true);
    setFxMsg("");
    try {
      const result = await refreshDisplayRate("ILS");
      if (!result.ok || result.rate == null) throw new Error();
      const updated = await getDisplayRate("ILS").catch(() => null);
      setRate(updated ?? { base: "USD", quote: "ILS", rate: result.rate, source: "online" });
      setFxMsg("Updated from the internet.");
    } catch {
      setFxMsg("Refresh failed. Enter the rate manually.");
    } finally {
      setRefreshing(false);
    }
  };
  // Legacy rows imported before file-tracking can't be tied to a statement and
  // may hide whole-file duplicates — surface the count as an audit banner.
  const [untracked, setUntracked] = useState(0);
  useEffect(() => {
    getUntrackedCount(activePersonId ?? undefined).then((r) => setUntracked(r.count)).catch(() => setUntracked(0));
  }, [activePersonId]);
  const CUR: { key: Currency; label: string }[] = [{ key: "USD", label: "$ USD" }, { key: "ILS", label: "₪ ILS" }];

  const loadPeople = useCallback(() => getPeople().then(setPeople).catch(() => setPeople([])), []);
  useEffect(() => { loadPeople(); }, [loadPeople]);


  return (
    <div className="finance-settings" style={{ display: "grid", gap: 16 }}>
      <header style={{ display: "flex", alignItems: "baseline", gap: 12 }}>
        <h1 style={{ fontWeight: 800, letterSpacing: "-0.03em", fontSize: 24, margin: 0 }}>Settings</h1>
      </header>

      {beforeSections && <nav className="planning-nav" aria-label="Settings sections">{['Preferences','People','Money','Categories','Vendor groups'].map(name=>
        <button key={name} aria-pressed={group===name} onClick={()=>setGroup(name)}>{name}</button>)}</nav>}
      <div className="settings-group" hidden={group!=='Preferences'}>{beforeSections}</div>
      {untracked > 0 && (
        <Banner tone="warn" icon={<span style={{ fontWeight: 800 }}>!</span>}>
          <strong style={{ fontWeight: 700 }}>{untracked.toLocaleString()}</strong> {untracked === 1 ? "transaction predates" : "transactions predate"} file tracking and aren't tied to a statement. Review these rows in Ledger before reimporting. The app cannot automatically merge older untracked rows.
        </Banner>
      )}

      <div className="settings-group" hidden={!!beforeSections && group!=='People'}>
      <section className="frosted-card" style={{ padding: 20, display: "grid", gap: 10 }}>
        <h2 style={h2}>People</h2>
        {people.map(person => (
          <PersonName key={person.id} person={person}
            onSaved={saved => setPeople(rows => rows.map(row => row.id === saved.id ? saved : row))} />
        ))}
      </section>

      </div>
      <div className="settings-group" hidden={!!beforeSections && group!=='Money'}>
      <section className="frosted-card" style={{ padding: 20, display: "grid", gap: 12 }}>
        <h2 style={h2}>Money</h2>
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <span style={{ fontSize: 13, color: "var(--fl-muted)" }}>Default display currency</span>
          {CUR.map((c) => (
            <button className="finance-choice" key={c.key} onClick={() => setCurrency(c.key)} aria-pressed={currency === c.key}>
              {c.label}
            </button>
          ))}
        </div>
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", borderTop: "1px solid var(--fl-line)", paddingTop: 12 }}>
          <span style={{ fontSize: 13, color: "var(--fl-muted)" }}>Exchange rate</span>
          <span style={{ fontSize: 13, fontVariantNumeric: "tabular-nums" }}>1&nbsp;$&nbsp;=</span>
          <input
            type="number"
            step="0.01"
            min="0"
            aria-label="US dollar to shekel exchange rate"
            value={rateDraft ?? rate?.rate ?? ""}
            readOnly={rate === undefined || rateWrite.pending || refreshing}
            placeholder="3.70"
            onChange={event => { setRateDraft(event.target.value); rateWrite.setError(""); setFxMsg(""); }}
            onBlur={saveRate}
            style={{ ...pill, width: 90, textAlign: "right" }}
          />
          <span style={{ fontSize: 13 }}>₪</span>
          <button onClick={refreshRate} disabled={rate === undefined || refreshing || rateWrite.pending || rateDraft != null} style={{ ...pill, fontWeight: 600, opacity: refreshing ? 0.6 : 1 }}>
            {refreshing ? "Refreshing…" : "Refresh from internet"}
          </button>
        </div>
        {rateWrite.error && <div className="calm-actions">
          <WriteError message={rateWrite.error} retry={Number(rateDraft) > 0 ? saveRate : undefined} />
          <button type="button" className="calm-button secondary" onClick={() => { setRateDraft(null); rateWrite.setError(""); }}>
            Discard change
          </button>
        </div>}
        <div style={{ fontSize: 12, color: "var(--fl-muted)" }}>
          {rate === undefined ? "Loading exchange rate…"
            : rate === null ? "Could not load the saved exchange rate."
            : rate.rate == null ? "Enter a rate to convert amounts to ₪."
            : `Last confirmed rate · $1 = ₪${rate.rate} · ${rate.source ?? 'Unknown source'}`}
          {fxMsg ? ` · ${fxMsg}` : ""}
        </div>
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", borderTop: "1px solid var(--fl-line)", paddingTop: 12 }}>
          <span style={{ fontSize: 13, color: "var(--fl-muted)" }}>Assumed annual return (net-worth projection)</span>
          <input
            type="number"
            aria-label="Assumed annual return percent"
            defaultValue={Math.round(getAssumedReturn() * 100)}
            onBlur={(e) => {
              const pct = Number(e.target.value);
              if (Number.isFinite(pct) && pct >= 0) setAssumedReturn(pct / 100);
            }}
            style={{ ...pill, width: 80, textAlign: "right" }}
          />
          <span style={{ fontSize: 13, color: "var(--fl-muted)" }}>% · an estimate, not a guarantee</span>
        </div>
      </section>

      </div>
      <div className="settings-group" hidden={!!beforeSections && group!=='Categories'}>
      <RuleSection kind="category" personId={selected} />
      </div>
      <div className="settings-group" hidden={!!beforeSections && group!=='Vendor groups'}>
      <RuleSection kind="vendor" personId={selected} />
      </div>
    </div>
  );
}
