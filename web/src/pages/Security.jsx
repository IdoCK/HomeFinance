import { usePlanning, usePlanningMutation } from '@/lib/use-planning';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { PageHeader, Surface, QueryState, MoneyValue, Assumptions, MutationMessage } from '@/components/calm';
import { savePlanningSettings, setAccessible } from '@/lib/planning-api';
import { apiGet } from '@/lib/api';

const fields = [
  { name: 'protected_cash', label: 'Protected cash', required: true },
  { name: 'emergency_target', label: 'Emergency target', required: true },
  { name: 'monthly_income', label: 'Monthly income assumption', placeholder: 'Not configured' },
  { name: 'scenario_income_1', label: 'Scenario one income', placeholder: 'Optional' },
  { name: 'scenario_income_2', label: 'Scenario two income', placeholder: 'Optional' },
];

function SecuritySettings({ settings, draft, setDraft }) {
  const save = usePlanningMutation(savePlanningSettings);
  const submit = (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const body = Object.fromEntries(fields.map(({ name }) => [name, Number(form.get(name))]));
    save.mutate(body, { onSuccess: () => setDraft({}) });
  };
  return <Surface title="Build in a little breathing room">
    <p className="calm-note">These are shared household assumptions, entered in <strong>USD</strong>. Summaries follow your display currency. Scenario income replaces the monthly income assumption; it is not extra income. Blank or zero income leaves that estimate unconfigured.</p>
    <form onSubmit={submit} className="calm-form-grid">
      {fields.map(({ name, label, required, placeholder }) => (
        <label key={name}>{label} · USD
          <input name={name} type="number" min="0" step="0.01" required={required} placeholder={placeholder}
            readOnly={save.isPending}
            value={draft[name] ?? (settings[name] || (required ? 0 : ''))}
            onChange={event => {
              setDraft({ ...draft, [name]: event.target.value });
              if (save.isSuccess) save.reset();
            }} />
        </label>
      ))}
      <button className="calm-button" disabled={save.isPending}>{save.isPending ? 'Saving…' : 'Save assumptions'}</button>
    </form>
    <MutationMessage mutation={save} />
  </Surface>;
}

export default function Security() {
  const query = usePlanning();
  // The query boundaries can temporarily unmount the form during a refresh.
  const [draft, setDraft] = useState({});
  const settings = useQuery({ queryKey: ['planning', 'settings'], queryFn: () => apiGet('/planning/settings'), staleTime: 30_000 });
  const accessible = usePlanningMutation(({ id, value }) => setAccessible(id, value));
  const data = query.data;
  return <div className="calm-page"><PageHeader title="Financial security">Know what’s accessible, what’s protected, and what your assumptions mean.</PageHeader><QueryState query={query}>{data && <>
    <div className="calm-three-col"><Surface title="Accessible cash"><MoneyValue className="calm-stat" value={data.cash.accessible} /><p className="calm-note">Balance date: {data.cash.accounts_updated_at || 'Not recorded'}. Oldest selected account snapshot, separate from transaction coverage.</p></Surface><Surface title="Protected reserves"><MoneyValue className="calm-stat" value={data.cash.protected} /><p className="calm-note">Your chosen household buffer</p></Surface><Surface title="After reserves"><MoneyValue className="calm-stat" value={data.cash.available} /><p className="calm-note">Before upcoming commitments</p></Surface></div>
    <Surface title="Your emergency target"><p className="calm-note">Compare the chosen target with recorded accessible cash in this view. Protected reserves are part of that cash, not extra funds. This comparison does not deduct upcoming obligations.</p>{data.emergency?.target == null ? <p className="calm-empty">Set a target below to see progress. No target has been assumed.</p> : <><div className="calm-plan-stats"><div><p>Emergency target</p><MoneyValue value={data.emergency.target} /></div><div><p>Target gap</p><MoneyValue value={data.emergency.gap} /></div></div>{data.emergency.progress_percent != null ? <><div className="calm-meter" role="progressbar" aria-label="Emergency target progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={data.emergency.progress_percent}><span style={{ width: `${data.emergency.progress_percent}%` }} /></div><p className="calm-note">{data.emergency.progress_percent}% of target · Recorded balance as of {data.emergency.balance_as_of || 'date unavailable'}</p></> : <p className="calm-note">Choose dated accessible balances to calculate progress and the gap.</p>}</>}</Surface>
    <Surface title="What counts as everyday cash?" aside={<Link className="calm-link" to="/networth">Manage balances →</Link>}><p className="calm-note">Only asset accounts you explicitly select contribute to cash estimates. Investments may need selling and restricted accounts such as an HSA have limited uses; leave them unselected when they cannot cover everyday spending.</p>{data.accounts.length === 0 ? <p className="calm-empty">Add a manual account balance to start your cash picture.</p> : data.accounts.map((account) => <div className="calm-row" key={account.id}><div><strong>{account.name}</strong><p className="calm-note">{account.kind} · {account.currency} · Balance as of {account.balance_as_of || account.updated_at || 'date unavailable'}</p></div><div className="calm-account-value"><MoneyValue value={account.balance} currency={account.currency} /><label className="calm-check"><input type="checkbox" checked={account.accessible} disabled={accessible.isPending || !account.is_asset} onChange={(event) => accessible.mutate({ id: account.id, value: event.target.checked })} />{account.name} · accessible cash</label></div></div>)}<MutationMessage mutation={accessible} /></Surface>
    <QueryState query={settings}>{settings.data && <SecuritySettings settings={settings.data} draft={draft} setDraft={setDraft} />}</QueryState>
    <Surface title="Looking ahead · estimate"><p className="calm-note">Three full future months, starting from selected dated cash and using entered monthly income and the current monthly plan. Separate planned purchases reduce the month they are due; overdue and current-month purchases are carried into the first point once. No growth, asset sale or additional income is assumed; this is not a bank balance.</p>{!data.forecast.length ? <p className="calm-empty">A projection needs current accessible balances, recent transaction coverage, a monthly budget and an income assumption. Missing currency rates leave it unavailable.</p> : <div className="calm-forecast">{data.forecast.map((point) => <div key={point.date}><p className="calm-note">{point.date}</p><MoneyValue value={point.balance} /></div>)}</div>}</Surface>
    <Surface title="Income scenarios · estimates"><p className="calm-note">Each alternative monthly income minus the current monthly spending plan. Separate purchase reservations are shown in Plan, not in this monthly difference. These assumptions do not change recorded income.</p>{!data.scenarios?.length ? <p className="calm-empty">Add positive income scenarios above and complete planning coverage to compare monthly room.</p> : data.scenarios.map((scenario) => <div className="calm-row" key={scenario.name}><div><strong>{scenario.name}</strong><p className="calm-note">Monthly income <MoneyValue value={scenario.monthly_income} /></p></div><span><MoneyValue value={scenario.monthly_change} /> estimated monthly difference</span></div>)}</Surface><Assumptions items={data.assumptions} />
  </>}</QueryState></div>;
}
