import { usePlanning, usePlanningMutation } from '@/lib/use-planning';
import { Link } from 'react-router-dom';
import { useState } from 'react';
import { PageHeader, Surface, QueryState, PlanStrip, WeeklyAllowances, Obligations, Assumptions, MutationMessage, MoneyValue } from '@/components/calm';
import { addExpense, updateExpense, transitionExpense, saveWeeklyCategories } from '@/lib/planning-api';
import { useCurrency } from '@/lib/currency';
import { usePersona } from '@/lib/persona';

function WeeklyChoices({ items, personId }) {
  const save = usePlanningMutation(saveWeeklyCategories);
  return <Surface title="Choose your flexible categories"><p className="calm-note">Weekly guidance is optional. Choose categories such as groceries or eating out; keep rent and other fixed bills in the monthly plan. This choice applies to the current view.</p>{!items.length ? <Link className="calm-link" to="/budgets">Add a monthly category budget →</Link> : <form onSubmit={(event) => { event.preventDefault(); save.mutate({ categories: new FormData(event.currentTarget).getAll('categories'), person_id: personId ?? null }); }}><fieldset><legend>Categories for weekly guidance</legend>{items.map((item) => <label className="calm-check" key={item.category}><input type="checkbox" name="categories" value={item.category} defaultChecked={item.selected} />{item.category} · weekly guidance</label>)}</fieldset><button className="calm-button secondary" disabled={save.isPending}>Save weekly categories</button></form>}<MutationMessage mutation={save} /></Surface>;
}

function PurchaseRow({ expense, onEdit, personId, currency }) {
  const change = usePlanningMutation(transitionExpense);
  const [match, setMatch] = useState('');
  return <article className="calm-source-row"><div className="calm-row"><div><h3>{expense.name}</h3><p className="calm-note">Expected {expense.due_date} · {expense.person_id == null ? 'Household / shared' : 'Personal'} · {expense.budgeted ? 'Included in category budget' : 'Separate reservation'}</p><p className="calm-note">Entered: <MoneyValue value={expense.original_amount} currency={expense.currency} /></p></div><MoneyValue value={expense.amount} currency={expense.display_currency || currency} /></div><div className="calm-actions"><button className="calm-button secondary" onClick={() => onEdit(expense)} disabled={change.isPending}>Edit {expense.name}</button><button className="calm-button secondary" onClick={() => change.mutate({ id: expense.id, status: 'completed', personId })} disabled={change.isPending}>Complete {expense.name} without a match</button><button className="calm-button quiet" onClick={() => change.mutate({ id: expense.id, status: 'cancelled', personId })} disabled={change.isPending}>Cancel {expense.name}</button></div>{expense.match_candidates?.length > 0 ? <div className="calm-form-grid"><label>Match transaction for {expense.name}<select value={match} onChange={(event) => setMatch(event.target.value)}><option value="">Choose an existing expense</option>{expense.match_candidates.map((row) => <option key={row.id} value={row.id}>{row.date} · {row.description} · {row.currency} {Math.abs(row.amount).toFixed(2)} · #{row.id}</option>)}</select></label><button className="calm-button secondary" disabled={!match || change.isPending} onClick={() => change.mutate({ id: expense.id, status: 'completed', transactionId: Number(match), personId })}>Match and complete {expense.name}</button></div> : <p className="calm-note">No unmatched posted expense with this amount and currency in this view. Import or review transactions to match later.</p>}<MutationMessage mutation={change} success="Purchase updated. Its reservation is released; ledger records are unchanged." /></article>;
}

export default function Plan() {
  const { personId } = usePersona();
  return <ProfilePlan key={personId ?? 'household'} personId={personId} />;
}

function ProfilePlan({ personId }) {
  const query = usePlanning();
  const { currency } = useCurrency();
  const [editing, setEditing] = useState(null);
  const [expenseCurrency, setExpenseCurrency] = useState(null);
  const [name, setName] = useState('');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState('');
  const [budgeted, setBudgeted] = useState(false);
  const add = usePlanningMutation(addExpense);
  const update = usePlanningMutation(updateExpense);
  const reset = () => { setEditing(null); setExpenseCurrency(null); setName(''); setAmount(''); setDate(''); setBudgeted(false); };
  const edit = (expense) => { setEditing(expense.id); setName(expense.name); setAmount(String(expense.original_amount)); setDate(expense.due_date); setExpenseCurrency(expense.currency); setBudgeted(Boolean(expense.budgeted)); };
  const submit = (event) => {
    event.preventDefault();
    if (!name.trim() || !Number.isFinite(Number(amount)) || Number(amount) <= 0 || !date) return;
    const body = { name: name.trim(), amount: Number(amount), currency: expenseCurrency ?? currency, due_date: date, budgeted };
    if (editing != null) update.mutate({ id: editing, body, personId }, { onSuccess: reset });
    else add.mutate({ ...body, person_id: personId ?? null }, { onSuccess: reset });
  };
  const data = query.data;
  return <div className="calm-page"><PageHeader title="Monthly plan" action={<Link className="calm-button secondary" to="/budgets">Edit monthly budgets</Link>}>
    Remaining in plan is your monthly plan minus recorded spending. It can include money set aside for upcoming bills.
  </PageHeader><QueryState query={query}>{data && <>
    <PlanStrip plan={data.month_plan} showLink={false} />
    <div className="calm-two-col"><WeeklyAllowances items={data.weekly} /><Obligations items={data.obligations} /></div>
    <WeeklyChoices key={`${personId ?? 'household'}-${JSON.stringify(data.weekly_categories)}`} items={data.weekly_categories || []} personId={personId} />
    <Surface title={editing != null ? 'Edit your planned purchase' : 'Make room for something ahead'}><p className="calm-note">Purchases due within 31 days and overdue purchases reserve near-term money until completed or cancelled; later purchases enter the forecast when due. Match an existing transaction to release the reservation without adding spending twice. Completing without a match does not add a ledger transaction.</p><form className="calm-form-grid" onSubmit={submit}><label>What’s planned?<input required maxLength={160} value={name} onChange={(event) => setName(event.target.value)} placeholder="e.g. Home repairs" /></label><label>Amount<input required type="number" min="0.01" step="0.01" value={amount} onChange={(event) => setAmount(event.target.value)} /></label><label>Currency<select value={expenseCurrency ?? currency} onChange={(event) => setExpenseCurrency(event.target.value)}>{['USD', 'ILS', 'EUR', 'GBP'].map((code) => <option key={code}>{code}</option>)}</select></label><label>Expected date<input required type="date" value={date} onChange={(event) => setDate(event.target.value)} /></label><label className="calm-check calm-full-row"><input type="checkbox" checked={budgeted} onChange={(event) => setBudgeted(event.target.checked)} />Already included in a category budget · avoid an extra plan reservation</label><button className="calm-button" disabled={add.isPending || update.isPending}>{add.isPending || update.isPending ? 'Saving…' : editing != null ? 'Save planned expense' : 'Add planned expense'}</button>{editing != null && <button type="button" className="calm-button secondary" onClick={reset}>Stop editing</button>}</form><MutationMessage mutation={add} success="Planned expense added." /><MutationMessage mutation={update} success="Planned expense updated." />
    {data.planned_expenses.map((expense) => <PurchaseRow key={expense.id} expense={expense} onEdit={edit} personId={personId} currency={data.currency} />)}
    {!!data.expense_history?.length && <details className="calm-disclosure"><summary>Completed and cancelled purchases ({data.expense_history.length})</summary>{data.expense_history.map((expense) => <div className="calm-row" key={expense.id}><div><strong>{expense.name}</strong><p className="calm-note">{expense.status} · {expense.due_date}{expense.linked_transaction_id ? ` · Matched transaction #${expense.linked_transaction_id}` : ' · No linked transaction'}</p></div><MoneyValue value={expense.amount} currency={expense.display_currency || data.currency} /></div>)}</details>}</Surface>
    <Surface title="The full monthly picture"><div className="calm-plan-stats"><div><p>Recorded income</p><MoneyValue value={data.month_plan.income} /></div><div><p>Recurring spending</p><MoneyValue value={data.month_plan.recurring_spend} /></div><div><p>Other spending, including one-time purchases and refunds</p><MoneyValue value={data.month_plan.recurring_spend == null ? null : data.month_plan.actual_spend - data.month_plan.recurring_spend} /></div></div><div className="calm-actions"><Link className="calm-link" to="/analysis">Explore Analysis →</Link><Link className="calm-link" to="/recurring">Review recurring spending →</Link><Link className="calm-link" to="/goals">Savings goals →</Link><Link className="calm-link" to="/networth">Account balances →</Link></div></Surface><Assumptions items={data.assumptions} />
  </>}</QueryState></div>;
}
