import { Count } from "@/components/period-motion";
import { Link } from 'react-router-dom';
import { useCurrency } from '@/lib/currency';
import { cn } from '@/lib/utils';
export function PageHeader({ title, children, action }) {
  return <header className="calm-header"><div><h1>{title}</h1>{children && <p className="calm-subtitle">{children}</p>}</div>{action}</header>;
}
export function Surface({ title, children, className, aside, ...props }) {
  return <section className={cn('calm-surface', className)} {...props}>{title && <div className="calm-section-head"><h2>{title}</h2>{aside}</div>}{children}</section>;
}
export function MoneyValue({ value, currency, className, digits = 0 }) {
  const selected = useCurrency();
  return <span className={cn('calm-money', value == null && 'calm-value-unavailable', className)}>{value == null ? 'Not available yet' : <Count value={value} format={new Intl.NumberFormat('en-US', { style: 'currency', currency: currency || selected.currency, minimumFractionDigits: digits, maximumFractionDigits: digits }).format} />}</span>;
}
export function QueryState({ query, children }) {
  if (query.isPending) return <div className="calm-surface" role="status">Loading your household check-in…</div>;
  if (query.isError) return <div className="calm-surface" role="alert"><h2>Your information couldn’t load</h2><p>Your recorded data is still saved. Try again when the service is available.</p><button className="calm-button" onClick={() => query.refetch()}>Try again</button></div>;
  return children;
}
export function MutationMessage({ mutation, success = 'Saved.' }) {
  return <>{mutation.isError && <p role="alert" className="calm-error">Couldn’t save this change. Check the values and try again.</p>}{mutation.isSuccess && <p role="status" className="calm-note">{success}</p>}</>;
}
export function PlanStrip({ plan, showLink = true }) {
  const { planned_spend: planned, actual_spend: actual } = plan;
  const hasPlan = planned > 0;
  const used = hasPlan && actual != null ? actual / planned * 100 : null;
  const over = used != null && actual > planned;
  const difference = used == null ? null : Math.round(Math.abs(actual - planned) * 100) / 100;
  const progress = Math.min(100, Math.max(0, used ?? 0));
  return <Surface title="This month, at a glance" aside={showLink && <Link to="/plan" className="calm-link">View plan →</Link>}>
    <div className="calm-plan-stats">
      <div><p>Recorded income</p><MoneyValue value={plan.income} digits={2} /></div>
      <div><p>Recorded spending</p><MoneyValue value={actual} digits={2} /></div>
      <div><p>Monthly plan</p>{planned === 0 ? <strong>No plan set</strong> : <MoneyValue value={planned} digits={2} />}</div>
      <div><p>{over ? 'Above plan' : 'Remaining in plan'}</p>
        {planned === 0 ? <span aria-label="No plan set">—</span> :
          <MoneyValue value={difference} digits={2} className={over ? 'plan-over' : undefined} />}
      </div>
    </div>
    {used != null && <div className="calm-meter" role="meter" aria-label="Monthly plan used" aria-valuemin={0}
      aria-valuemax={100} aria-valuenow={progress} aria-valuetext={used < 0 ? 'Net refunds' : `${Math.round(used)}% used`}>
      <span style={{ width: `${progress}%`, background: over ? 'var(--neg)' : undefined }} />
    </div>}
    <p className="calm-note">{planned === 0 ? 'Set a category budget or review recurring bills to start a plan.' :
      'The plan includes category budgets and recurring bills outside those budgets.'}</p>
  </Surface>;
}
export function WeeklyAllowances({ items }) {
  return <Surface title="A little room for the week" aside={<Link className="calm-link" to="/budgets">Edit budgets →</Link>}><p className="calm-note">Selected flexible categories only. Each allowance is the monthly budget × calendar-week days in this month ÷ days in this month. Fixed bills remain in the monthly plan.</p>{!items.length ? <p className="calm-empty">Choose flexible categories on Plan to see weekly guidance.</p> : items.map((item) => <div className="calm-row" key={`${item.category}-${item.week_start}`}><div><strong>{item.category}</strong><p className="calm-note">{item.week_start} – {item.week_end} · {item.days_in_week} of {item.days_in_month} month days</p><p className="calm-note"><MoneyValue value={item.remaining_month} /> left this month</p></div><div className="calm-align-right"><strong><MoneyValue value={item.remaining} /> allowance balance</strong><p className="calm-note"><MoneyValue value={item.spent} /> of <MoneyValue value={item.allowance} /></p></div></div>)}</Surface>;
}
export function Obligations({ items }) {
  return <Surface title="Coming up" aside={<Link className="calm-link" to="/recurring">Recurring details →</Link>}>{!items.length ? <p className="calm-empty">No upcoming obligations recorded. Add statements or a planned expense to fill this in.</p> : items.map((item) => <div key={item.id} className="calm-row"><div><strong>{item.name}</strong><p className="calm-note">{item.due_date}{item.estimated ? ' · Estimated' : ' · Planned'}</p></div><MoneyValue value={item.amount} /></div>)}</Surface>;
}
export function Assumptions({ items }) {
  return <details className="calm-disclosure"><summary>How these estimates work</summary><ul>{items.map((item, i) => <li key={i}>{item}</li>)}</ul><p>Recorded balances and transactions are separate from these estimates. Refresh sources to check the latest information.</p></details>;
}
