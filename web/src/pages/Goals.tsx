import { PersonaName } from "@/components/period-motion";
import { useEffect, useState } from "react";
import { pillStyle as pill } from "@/lib/ui";
import { getGoals, addGoal, updateGoalSaved, updateGoalNotes, deleteGoal, type Goal } from "@/lib/api";
import { usePersona } from "@/lib/persona";
import { useCurrency, type Currency } from "@/lib/currency";
import { FinancialUnavailable } from "@/components/financial-unavailable";
import { Money, formatMoney } from "@/components/money";

const horizonBadge: React.CSSProperties = {
  border: "1px solid var(--fl-line)", borderRadius: 999, padding: "1px 9px",
  fontSize: 10.5, textTransform: "uppercase", letterSpacing: "0.05em", color: "var(--fl-muted)",
};

const GOAL_STATUS: Record<"ahead" | "on_track" | "behind" | "overdue", { label: string; color: string }> = {
  ahead: { label: "ahead", color: "var(--pos-ink)" },
  on_track: { label: "on track", color: "var(--persona-solid)" },
  behind: { label: "behind", color: "var(--brand-accent)" },
  overdue: { label: "overdue", color: "var(--neg-ink)" },
};

/** ISO date -> "Mon YYYY" (local-parsed to avoid a UTC off-by-one). */
const monthYear = (iso: string) => {
  const [y, m] = iso.split("-").map(Number);
  return new Date(y, (m || 1) - 1, 1).toLocaleDateString(undefined, { month: "short", year: "numeric" });
};

function GoalCard({ g, onSave, onSaveNotes, onRemove }: {
  g: Goal; onSave: (g: Goal, v: string) => void; onSaveNotes: (g: Goal, v: string) => void; onRemove: (g: Goal) => void;
}) {
  const pct = Math.min(Math.max(g.percent, 0), 100);
  const done = g.percent >= 100;
  const [confirming, setConfirming] = useState(false);
  return (
    <section className="frosted-card" style={{ padding: 18, display: "grid", gridTemplateColumns: "minmax(0,1fr)", gap: 12, minWidth: 0 }}>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
        <h2 style={{ fontWeight: 700, fontSize: 16, overflowWrap: "anywhere" }}>{g.name}</h2>
        <span style={horizonBadge}>{g.horizon === "long" ? "long-term" : "short-term"}</span>
        {!done && g.status && (
          <span data-testid="goal-status" style={{ ...horizonBadge, color: GOAL_STATUS[g.status].color, borderColor: "currentColor" }}>
            {GOAL_STATUS[g.status].label}
          </span>
        )}
        {g.target_date && <span style={{ color: "var(--fl-muted)", fontSize: 12 }}>by {g.target_date}</span>}
        </div>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
        <label style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", fontVariantNumeric: "tabular-nums" }}>
          Saved
          <input
            type="number"
            defaultValue={g.saved_amount}
            aria-label={`Saved toward ${g.name}`}
            min={0}
            step="0.01"
            onBlur={(e) => {
              if (!e.target.value || !e.target.validity.valid) e.target.value = String(g.saved_amount);
              else onSave(g, e.target.value);
            }}
            style={{ ...pill, borderRadius: "var(--radius-control)", width: 116, minHeight: 44, padding: "6px 8px", textAlign: "right" }}
          />{" "}
        </label>
        <span style={{ color: "var(--fl-muted)" }}>of <Money value={g.target_amount} /></span>
        <button className="calm-button quiet" style={{ marginLeft: "auto" }}
          onClick={() => setConfirming(!confirming)} aria-expanded={confirming}
          aria-label={`Remove ${g.name} goal`}>Remove</button>
      </div>
      {confirming && <div role="group" aria-label="Confirm goal removal" style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
        <span style={{ overflowWrap: "anywhere" }}>Remove {g.name} and its saved progress?</span>
        <button className="calm-button secondary" onClick={() => setConfirming(false)}>Keep goal</button>
        <button className="calm-button secondary" style={{ color: "var(--neg-ink)" }} onClick={() => onRemove(g)}>Confirm removal</button>
      </div>}
      <div style={{ height: 10, borderRadius: 999, background: "var(--fl-line)" }}>
        <div style={{ height: 10, width: `${pct}%`, borderRadius: 999, background: done ? "var(--pos)" : "var(--persona)", transition: "width .4s ease" }} />
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, fontSize: 12, color: "var(--fl-muted)" }}>
        <span style={{ fontWeight: 600, color: done ? "var(--pos-ink)" : "var(--persona-solid)" }}>
          {done ? "reached 🎉" : `${Math.round(g.percent)}%`}
        </span>
        {!done && g.monthly_needed != null && (
          <span>· {formatMoney(g.monthly_needed)}/mo to stay on track</span>
        )}
        {!done && g.projected_completion && (
          <span>· projected {monthYear(g.projected_completion)}</span>
        )}
      </div>
      <input
        defaultValue={g.notes ?? ""}
        placeholder="Add a note…"
        aria-label={`Notes for ${g.name}`}
        onBlur={(e) => onSaveNotes(g, e.target.value)}
        style={{ border: "1px solid var(--fl-line)", minWidth: 0, minHeight: 44, borderRadius: "var(--radius-control)", padding: "6px 10px", fontSize: 12.5, background: "var(--fl-card)", color: "var(--fl-ink)", width: "100%" }}
      />
    </section>
  );
}

export default function Goals() {
  const { personId, label } = usePersona();
  const { currency } = useCurrency();
  return <ScopedGoals key={`${personId ?? "household"}:${currency}`} personId={personId} label={label} currency={currency} />;
}

function ScopedGoals({ personId, label, currency }: {
  personId?: number; label: string; currency: Currency;
}) {
  const [result, setResult] = useState<Goal[] | "loading" | "error">("loading");
  const goals = Array.isArray(result) ? result : [];
  const [revision, setRevision] = useState(0);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [target, setTarget] = useState("");
  const [targetDate, setTargetDate] = useState("");
  const [horizon, setHorizon] = useState("short");
  const [notes, setNotes] = useState("");

  const load = () => setRevision(value => value + 1);
  useEffect(() => {
    let active = true;
    getGoals({ personId, display: currency }).then(
      data => { if (active) setResult(data); },
      () => { if (active) setResult("error"); },
    );
    return () => { active = false; };
  }, [personId, currency, revision]);

  const commitSaved = (g: Goal, value: string) => {
    const amount = Number(value);
    if (Number.isFinite(amount) && amount >= 0 && amount !== g.saved_amount) {
      updateGoalSaved(g.id, amount, currency).then(load);
    }
  };
  const remove = (g: Goal) => deleteGoal(g.id).then(load);
  const commitNotes = (g: Goal, value: string) => {
    if (value !== (g.notes ?? "")) updateGoalNotes(g.id, value).then(load);
  };
  const submit = () => {
    const targetAmount = Number(target);
    const nm = name.trim();
    if (nm && Number.isFinite(targetAmount) && targetAmount > 0) {
      addGoal({ personId, name: nm, targetAmount, targetDate: targetDate || undefined, horizon, notes: notes.trim() || undefined, currency }).then(() => {
        setName(""); setTarget(""); setTargetDate(""); setHorizon("short"); setNotes(""); setAdding(false); load();
      });
    }
  };

  return (
    <div style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr)", gap: 16 }}>
      <header style={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", gap: 12 }}>
        <h1 style={{ fontWeight: 800, letterSpacing: "-0.03em", fontSize: 24, margin: 0 }}>Goals · <PersonaName>{label}</PersonaName></h1>
        <span style={{ color: "var(--fl-muted)", fontSize: 13 }}>savings targets</span>
      </header>

      {personId == null && goals.length > 0 && (() => {
        const saved = goals.reduce((a, g) => a + g.saved_amount, 0);
        const targ = goals.reduce((a, g) => a + g.target_amount, 0);
        const pct = targ > 0 ? Math.min(100, (saved / targ) * 100) : 0;
        return (
          <section className="frosted-card" aria-label="Household progress" style={{ padding: 20, display: "grid", gap: 10 }}>
            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", gap: 10 }}>
              <span style={{ fontSize: 10.5, textTransform: "uppercase", letterSpacing: "0.07em", color: "var(--fl-muted)", fontWeight: 700 }}>
                Household progress
              </span>
              <span style={{ marginLeft: "auto", fontVariantNumeric: "tabular-nums", fontWeight: 700 }}>
                <Money value={saved} /> <span style={{ color: "var(--fl-muted)", fontWeight: 400 }}>/ <Money value={targ} /></span>
              </span>
            </div>
            <div style={{ height: 10, borderRadius: 999, background: "var(--fl-line)" }}>
              <div style={{ height: 10, width: `${pct}%`, borderRadius: 999, background: "var(--persona)", transition: "width .4s ease" }} />
            </div>
          </section>
        );
      })()}

      {result === "loading" && <p role="status">Loading goals…</p>}
      {result === "error" && <FinancialUnavailable retry={() => { setResult("loading"); load(); }} />}
      {Array.isArray(result) && goals.length === 0 && !adding && (
        <section className="frosted-card" style={{ padding: 32, textAlign: "center", color: "var(--fl-muted)" }}>
          No goals yet. Add a savings target to track your progress.
        </section>
      )}

      <div style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr)", gap: 12 }}>
        {goals.map((g) => <GoalCard key={`${g.id}-${currency}`} g={g} onSave={commitSaved} onSaveNotes={commitNotes} onRemove={remove} />)}
      </div>

      <p className="calm-note">Amounts entered here are in {currency}.</p>
      {adding ? (
        <section className="frosted-card" style={{ padding: 20, display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <input placeholder="Goal name" value={name} onChange={(e) => setName(e.target.value)} style={pill} />
          <input type="number" placeholder="Target amount" value={target} onChange={(e) => setTarget(e.target.value)} style={{ ...pill, width: 140 }} />
          <input type="date" aria-label="Target date" value={targetDate} onChange={(e) => setTargetDate(e.target.value)} style={pill} />
          <select aria-label="Horizon" value={horizon} onChange={(e) => setHorizon(e.target.value)} style={pill}>
            <option value="short">Short-term</option>
            <option value="long">Long-term</option>
          </select>
          <input placeholder="Notes (optional)" aria-label="Notes" value={notes} onChange={(e) => setNotes(e.target.value)} style={{ ...pill, width: 200 }} />
          <button onClick={submit} style={{ ...pill, fontWeight: 700, color: "var(--persona-solid)" }}>Add goal</button>
          <button onClick={() => setAdding(false)} style={{ ...pill, color: "var(--fl-muted)" }}>Cancel</button>
        </section>
      ) : (
        <button onClick={() => setAdding(true)} style={{ ...pill, justifySelf: "start", color: "var(--persona-solid)" }}>＋ Add a goal</button>
      )}
    </div>
  );
}
