import { isBrowserDemo } from '@/lib/browser-demo';
import { PersonaName, holdingPersonaLayout } from "@/components/period-motion";
import { useCallback, useEffect, useRef, useState } from "react";

import { getBudgets, getBudgetSummary, setBudget, deleteBudget, type Budget, type BudgetSummary } from "@/lib/api";
import { usePersona } from "@/lib/persona";
import { useCurrency } from "@/lib/currency";
import { Money } from "@/components/money";
import { Loading } from "@/components/loading";
import { FinancialUnavailable } from "@/components/financial-unavailable";

const STATUS_COLOR: Record<Budget["status"], string> = {
  on_track: "var(--primary)",
  ahead: "var(--warning)",
  over: "var(--neg)",
};
const STATUS_LABEL: Record<Budget["status"], string> = {
  on_track: "on pace",
  ahead: "ahead of pace",
  over: "over budget",
};


/** Pace bar: fill = used %, with a vertical tick at the pace-expected % (where
 *  you "should" be today). `color` carries the status. Shared shape between the
 *  per-budget meter and the household roll-up. */
function Meter({ fillPct, tickPct, color }: { fillPct: number; tickPct: number | null; color: string }) {
  return (
    <div style={{ position: "relative", height: 10, borderRadius: 4, background: "var(--fl-line)" }}>
      <div style={{ position: "absolute", top: 0, left: 0, height: "100%", width: `${Math.max(0, Math.min(fillPct, 100))}%`, background: color, borderRadius: 4, transition: "width .1s ease-out" }} />
      {tickPct != null && <div style={{ position: "absolute", top: -2, bottom: -2, left: `${Math.min(tickPct, 100)}%`, width: 2, borderRadius: 2, background: "var(--fl-ink)", opacity: 0.5 }} aria-hidden />}
    </div>
  );
}

function PaceMeter({ b }: { b: Budget }) {
  const fillPct = b.budget > 0 ? (b.spent / b.budget) * 100 : 0;
  const tickPct = b.budget > 0 && b.expected_to_date != null ? (b.expected_to_date / b.budget) * 100 : null;
  const split = b.members?.length === 2 && b.members.every(m => m.spent >= 0) && b.spent > 0;
  return split ? <div className="budget-split">
    <div className="budget-bar" role="img" aria-label={Math.round(fillPct) + "% used"}>
      {b.members?.map((m,i) => <i key={i} style={{width: Math.min(100,fillPct)*m.spent/b.spent+'%', background:i ? 'var(--abby)' : 'var(--dom)'}}/>)}
      {tickPct != null && <b style={{left:Math.min(tickPct,100)+'%'}} />}
    </div>
    <div className="ls-row">{b.members?.map((m,i) => <span key={i} style={{color:i ? 'var(--abby)' : 'var(--dom)'}}>{m.name} <Money value={m.spent}/></span>)}</div>
  </div> : <Meter fillPct={fillPct} tickPct={tickPct} color={STATUS_COLOR[b.status]} />;
}

function Rollup({ summary, budgets }: { summary: BudgetSummary; budgets: Budget[] }) {
  const { total_budgeted, total_spent, unbudgeted_spent } = summary;
  const fillPct = total_budgeted > 0 ? (total_spent / total_budgeted) * 100 : 0;
  const color =
    total_spent > total_budgeted ? "var(--neg)"
    : "var(--primary)";
  return (
    <section className="budget-totals" aria-label="Budget roll-up" data-testid="budget-rollup">
      <div><span>Category budgets</span><strong><Money value={total_budgeted} /></strong><small>{budgets.length} categories</small></div>
      <div><span>Spent in these categories</span><strong><Money value={total_spent} /></strong><Meter fillPct={fillPct} tickPct={null} color={color}/></div>
      <div><span>{total_budgeted < total_spent ? 'Over target' : 'Remaining'}</span>
        <strong style={{color: total_spent > total_budgeted ? "var(--error)" : "var(--success)"}}><Money value={Math.abs(total_budgeted - total_spent)}/></strong>
        <small><Money value={unbudgeted_spent}/> unbudgeted spending excluded</small>
      </div>
      <div><span>Over budget</span><strong>{budgets.filter(b => b.spent > b.budget).length} of {budgets.length}</strong><small>Categories this month</small></div>
    </section>
  );
}

export default function Budgets() {
  const { personId } = usePersona();
  const { currency } = useCurrency();
  return <BudgetView key={String(personId) + currency} />;
}

function BudgetView() {
  const { personId, label } = usePersona();
  const { currency } = useCurrency();
  const scope = `${personId ?? 'household'}:${currency}`;
  const [result, setResult] = useState<{ scope: string; budgets: Budget[]; summary: BudgetSummary | null; error: boolean } | null>(null);
  const budgets = result && (result.scope === scope || holdingPersonaLayout()) ? result.budgets : [];
  const summary = result && (result.scope === scope || holdingPersonaLayout()) ? result.summary : null;
  const error = result?.scope === scope && result.error;
  const loading = !result || (result.scope !== scope && !holdingPersonaLayout());
  const request = useRef(0);
  const [draft, setDraft] = useState<{ original?: Budget; category: string; amount: string; removing?: boolean }>();
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [undo, setUndo] = useState<Budget>();
  const [failure, setFailure] = useState('');
  const valid = draft && draft.amount.trim() !== '' && Number.isFinite(Number(draft.amount)) && Number(draft.amount) >= 0
    && draft.category.trim() && (draft.original || !budgets.some(b => b.category.toLowerCase() === draft.category.trim().toLowerCase()));

  const load = useCallback(
    () => {
      const version = ++request.current;
      return Promise.all([getBudgets({ personId, display: currency }), getBudgetSummary({ personId, display: currency })])
        .then(([budgets, summary]) => { if (request.current === version) setResult({ scope, budgets, summary, error: false }); })
        .catch(() => { if (request.current === version) setResult({ scope, budgets: [], summary: null, error: true }); });
    },
    [personId, currency, scope],
  );
  useEffect(() => { load(); return () => { request.current += 1; }; }, [load]);

  async function save(category: string, amount: number, previous?: Budget, remove = false, unit = currency) {
    if (saving) return;
    setSaving(true);
    setFailure('');
    try {
      if (remove && previous) await deleteBudget(previous.id);
      else await setBudget({ personId, category, amount, currency: unit });
      setMessage(category + (remove ? ' budget removed.' : ' budget saved.'));
      setUndo(previous);
      setDraft(undefined);
      await load();
    } catch {
      setFailure('Could not update this budget. Please try again.');
    } finally { setSaving(false); }
  }

  return (
    <div className="budget-page">
      <header><h1>{new Date().toLocaleDateString('en-US', {month:'long',year:'numeric'})}</h1>
        <p>Current month only · <PersonaName>{personId == null ? 'Household' : label}</PersonaName> · {currency}</p>
      </header>

      {summary && budgets.length > 0 && <Rollup summary={summary} budgets={budgets} />}

      {!isBrowserDemo && <div className="calm-actions">
        <button className="calm-button" disabled={!!draft || saving || loading || !!error} onClick={() => { setFailure(''); setDraft({category:'', amount:''}); }}>+ Add a budget</button>
        {!draft && <span role="status">{message}</span>}
        {!draft && undo && <button className="calm-button secondary" disabled={saving} onClick={() => save(undo.category, undo.native_amount ?? undo.budget, undefined, false, undo.native_amount == null ? currency : undo.currency ?? currency)}>Undo</button>}
      </div>}
      {failure && <p role="alert">{failure}</p>}
      {draft && <form className="budget-editor frosted-card" onSubmit={event => {
        event.preventDefault();
        if (valid) void save(draft.category.trim(), Number(draft.amount), draft.original, draft.removing);
      }} onKeyDown={event => { if (event.key === 'Escape' && !saving) setDraft(undefined); }}>
        {draft.removing ? <p>Remove the {draft.category} budget for {personId == null ? 'the household' : label}?</p> : <>
          <label>Category<input required readOnly={!!draft.original} autoFocus={!draft.original} value={draft.category} onChange={e => setDraft({...draft, category:e.target.value})}/></label>
          <label>Monthly budget ({currency})<input required autoFocus={!!draft.original} type="number" min="0" step="0.01" aria-label={'Monthly cap for '+draft.category} value={draft.amount} onChange={e => setDraft({...draft, amount:e.target.value})}/></label>
          {draft.category && draft.amount && !valid && <p>Use a unique category and a nonnegative amount.</p>}
        </>}
        <button className="calm-button" disabled={!valid || saving}>{draft.removing ? 'Confirm removal' : 'Save budget'}</button>
        <button type="button" className="calm-button secondary" disabled={saving} onClick={() => {setFailure('');setDraft(undefined);}}>Cancel</button>
        {draft.original && !draft.removing && <button type="button" className="calm-button secondary" disabled={saving} onClick={() => setDraft({...draft, amount:String(draft.original?.budget), removing:true})}>Remove budget</button>}
      </form>}
      {error && <FinancialUnavailable retry={load} />}
      {loading && <Loading rows={2} />}
      {budgets.length === 0 && !draft && !error && !loading && (
        <section className="frosted-card" style={{ padding: 32, textAlign: "center", color: "var(--fl-muted)" }}>
          No budgets yet. Set a monthly cap for a category to track it.
        </section>
      )}

      {!!budgets.length && <h2>{personId == null ? 'Spending by category & member' : 'Spending by category'}</h2>}
      <div className="budget-envelopes">
        {budgets.map((b) => (
          <section key={b.id} className="frosted-card budget-envelope" style={{ padding: 20, display: "grid", gap: 10 }}>
            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", gap: 12 }}>
              <span style={{ fontWeight: 700 }}>{b.category}</span>
              <span className="ls-num" style={{ marginLeft:"auto" }}>
                <Money value={b.spent} /> <span style={{ color: "var(--fl-muted)" }}>/</span>{" "}
                <Money value={b.budget} />
              </span>
              {!isBrowserDemo && <button className="budget-edit" disabled={!!draft || saving} aria-label={'Edit '+b.category+' budget'}
                onClick={() => {setFailure('');setDraft({original:b,category:b.category,amount:String(b.budget)});}}>Edit</button>}
            </div>
            <PaceMeter b={b} />
            <div style={{ display: "flex", flexWrap:"wrap", gap: 8, fontSize: 12, color: STATUS_COLOR[b.status] }}>
              <span style={{ fontWeight: 600 }}>{b.status === 'over' ? 'Over budget' : b.paced === false ? 'Within budget' : STATUS_LABEL[b.status]}</span>
              <span style={{ color: "var(--fl-muted)" }}>
                {b.budget > 0 && Math.round(b.pct * 100)+'% used · '}
                {b.projected_eom == null ? b.budget ? 'Includes fixed costs' : 'Zero budget' : <>~<Money value={b.projected_eom}/> at this daily pace</>}
              </span>
            </div>
          </section>
        ))}
      </div>

      {!!budgets.length && <section className="budget-history">
        <h2>Category variance &amp; 6-month average</h2>
        <p>Average of the previous six calendar months with recorded activity and exchange rates.</p>
        <div><table>
          <thead><tr><th>Category</th>{budgets[0].members?.map((m,i)=><th key={i}>{m.name}</th>)}<th>Spent</th><th>6-mo avg</th><th>Target</th><th>Remaining</th></tr></thead>
          <tbody>{budgets.map(b=><tr key={b.id}>
            <th scope="row">{b.category}</th>
            {b.members?.map((m,i)=><td key={i} data-label={m.name}><Money value={m.spent}/></td>)}
            <td data-label="Spent"><Money value={b.spent}/></td><td data-label="6-mo avg">{b.average == null ? 'Incomplete history' : <Money value={b.average}/>}</td>
            <td data-label="Target"><Money value={b.budget}/></td><td data-label="Remaining" style={{color:b.spent>b.budget?'var(--error)':'var(--success)'}}><Money value={b.budget-b.spent}/></td>
          </tr>)}</tbody>
        </table></div>
      </section>}
      {isBrowserDemo && <p className="calm-note">Demo budgets are read-only.</p>}
    </div>
  );
}
