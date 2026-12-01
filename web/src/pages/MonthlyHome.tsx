import { PersonaName, holdingPersonaLayout } from "@/components/period-motion";
import { supportsSectionMotion } from "@/lib/section-motion";
import { Count, PeriodFrame, usePeriodData } from "@/components/period-motion";
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, CalendarDays, ChevronLeft, ChevronRight, RefreshCw } from 'lucide-react';
import { usePersona } from '@/lib/persona';
import { useCurrency } from '@/lib/currency';
import { apiGet } from '@/lib/api';
import { pullSources } from '@/lib/planning-api';
import { getMonthlyHome, type HomeCategory, type HomeMoney, type MonthlyHomeData } from '@/lib/home-api';
import { MonthlyComparison } from '@/components/home/monthly-comparison';
import { DonutChart } from '@/components/charts/r-donut-chart';
import { SignedCategories, CategoryHistory } from '@/components/home/category-charts';
import { monthLabel } from '@/components/charts/chart-kit';
import { allocateCategoryColors, HOME_CATEGORY_PALETTE, loadCategoryColors, saveCategoryColors } from '@/components/home/category-colors';
import './MonthlyHome.css';
import { isBrowserDemo } from '@/lib/browser-demo';

function monthName(month: string) {
  const [year, number] = month.split('-').map(Number);
  return new Date(year, number - 1, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
}
function shiftMonth(month: string, offset: number) {
  const [year, number] = month.split('-').map(Number);
  const date = new Date(year, number - 1 + offset, 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}
function MonthTitle({ month, months, change }: { month: string; months: string[]; change: (value: string) => void }) {
  return <div className="mh-title-picker">
    <button className="mh-icon-button" aria-label="Previous month" disabled={isBrowserDemo && month === months[0]} onClick={() => change(shiftMonth(month, -1))}><ChevronLeft size={19} /></button>
    <div className="mh-title-input">
      <h1>{monthName(month)}</h1><CalendarDays size={18} aria-hidden />
      <input type="month" aria-label="Selected month" value={month} min={isBrowserDemo ? months[0] : undefined} max={isBrowserDemo ? months.at(-1) : undefined} list="mh-imported-months"
        onClick={event => { try { event.currentTarget.showPicker?.(); } catch { /* Native keyboard entry remains available. */ } }}
        onChange={event => change(event.target.value)} />
      <datalist id="mh-imported-months">{months.map(period => <option key={period} value={period}>{monthLabel(period)}</option>)}</datalist>
    </div>
    <button className="mh-icon-button" aria-label="Next month" disabled={isBrowserDemo && month === months.at(-1)} onClick={() => change(shiftMonth(month, 1))}><ChevronRight size={19} /></button>
  </div>;
}
export default function MonthlyHome() {
  const { personId, label } = usePersona();
  const { currency } = useCurrency();
  const [month, setMonth] = useState<string>();
  const [detail, setDetail] = useState<{ id: string; context: string } | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const refreshed = useRef(false);
  const client = useQueryClient();
  const scope = personId ?? 'household';
  const query = useQuery({
    queryKey: ['home', scope, month, currency],
    queryFn: () => getMonthlyHome({ personId, month, display: currency }),
    staleTime: 60_000,
    placeholderData: (previous, previousQuery) =>
      (previousQuery?.queryKey[1] === scope || holdingPersonaLayout()) && previousQuery?.queryKey[3] === currency ? previous : undefined,
  });
  const { data: settings } = useQuery({
    queryKey: ['planning', 'settings'],
    enabled: !isBrowserDemo,
    queryFn: () => apiGet<{ refresh_on_open: boolean; calm_home: boolean }>('/planning/settings'),
    staleTime: 30_000,
  });
  const pull = useMutation({ mutationFn: pullSources, onSuccess: () => client.invalidateQueries() });
  const pullLatest = pull.mutate;
  useEffect(() => {
    if (settings?.refresh_on_open && !refreshed.current) { refreshed.current = true; pullLatest(); }
  }, [settings?.refresh_on_open, pullLatest]);
  const formatter = new Intl.NumberFormat('en-US', { style: 'currency', currency, minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const money = (value: HomeMoney) => value == null ? 'Not available' : formatter.format(value);
  const { data, clock } = usePeriodData(query.data, query.data?.month ?? "", `${scope}:${currency}`);
  const hasSeriesValues = data?.series.some(period => [period.income, period.spend, period.net, period.plan].some(value => value != null)) ?? false;
  const hasAnalyticalData = hasSeriesValues || (data?.coverage.transaction_count ?? 0) > 0;
  const colors = useMemo(() => allocateCategoryColors(loadCategoryColors(), data?.categories.map(category => category.id) ?? []), [data?.categories]);
  useEffect(() => { saveCategoryColors(colors); }, [colors]);
  const categoryColor = (id: string) => HOME_CATEGORY_PALETTE[colors[id] ?? 0];
  const sourceResults = pull.data as { results?: { source_id: number; name: string; status: string; message: string }[]; running?: boolean } | undefined;
  const failedSources = sourceResults?.results?.filter(source => source.status !== 'ready') ?? [];
  const context = `${personId ?? 'household'}:${currency}:${data?.month ?? ''}`;
  const selected = detail?.context === context ? data?.categories.find(category => category.id === detail.id) : undefined;
  const chooseMonth = (next: string) => { if (/^\d{4}-(0[1-9]|1[0-2])$/.test(next)) { if (isBrowserDemo && !data?.months.includes(next)) return; setMonth(next); setDetail(null); } };
  const closeDetail = () => { setDetail(null); requestAnimationFrame(() => trigger.current?.focus()); };

  return <PeriodFrame clock={clock}><div className="monthly-home">
    <header className="mh-header"><div>{data ? <MonthTitle month={month ?? data.month} months={data.months} change={chooseMonth} /> : <h1>Monthly check-in</h1>}<p><PersonaName>{personId == null ? 'Household' : label}</PersonaName> · Monthly activity · {currency}</p></div>{!isBrowserDemo && <button className="mh-button mh-secondary" disabled={pull.isPending} onClick={() => pull.mutate()}><RefreshCw size={16} aria-hidden />{pull.isPending ? 'Checking sources…' : 'Pull latest'}</button>}</header>
    {pull.isError && <p className="mh-notice" role="alert">The source check couldn’t finish. Your recorded information is still here. {!isBrowserDemo && <Link viewTransition={supportsSectionMotion()} to="/sources">Review source status</Link>}.</p>}
    {pull.isSuccess && <p className="mh-notice" role="status">{sourceResults?.running ? 'Another source check is already running. ' : failedSources.length ? `${failedSources.map(source => source.name).join(', ')} could not finish updating. Previously recorded data is retained. ` : 'Source check complete. '} {!isBrowserDemo && <Link viewTransition={supportsSectionMotion()} to="/sources">See individual source results and last successful refresh dates</Link>}.</p>}
    {query.isPending && <p role="status" className="mh-panel">Loading your monthly activity…</p>}
    {query.isError && <div className="mh-panel" role="alert"><p>Your monthly information couldn’t load.</p><button className="mh-button" onClick={() => query.refetch()}>Try again</button></div>}
    {data && <>
      <section className="mh-month-heading" aria-label="Selected financial context"><div><span role="status" className="mh-status">{query.isPlaceholderData && month ? `Loading ${monthName(month)}…` : data.coverage.status === 'in_progress' ? 'Month in progress · recorded to date' : data.coverage.status === 'empty' ? 'No recorded activity' : 'Recorded history · coverage unverified'}</span></div></section>
      <div className="mh-summary" aria-label="Selected month summary">{([
        ['Recorded income', data.summary.income, 'positive'], ['Actual spending', data.summary.spend, 'negative'],
        ['Income minus spending', data.summary.net, data.summary.net == null || data.summary.net === 0 ? '' : data.summary.net > 0 ? 'positive' : 'negative'], ['Monthly spending plan', data.summary.plan, 'plan'],
      ] as const).map(([title, value, tone]) => <article key={title} className={`mh-summary-cell ${value == null ? '' : tone}`}><h3>{title}</h3><strong>{value == null ? money(null) : <Count value={value} format={money} />}</strong><p>{title === 'Monthly spending plan' ? data.summary.plan == null ? data.plan_status === 'rate_missing' ? 'Plan conversion unavailable' : 'No saved plan for this month' : data.summary.spend == null ? 'Actual activity unavailable' : (data.summary.plan_variance ?? data.summary.remaining_plan ?? 0) < 0 ? <><Count value={-(data.summary.plan_variance ?? data.summary.remaining_plan ?? 0)} format={money} /> above plan</> : <>{data.summary.remaining_plan == null ? money(null) : <Count value={data.summary.remaining_plan} format={money} />} remaining</>  : title === 'Actual spending' ? 'Purchases minus refunds' : title === 'Income minus spending' ? 'Transaction net · not an account balance' : data.month === data.current_month ? 'Recorded to date' : 'Recorded in this month'}</p></article>)}</div>
      {data.summary.plan != null && <p className="mh-note">Category budgets plus recurring bills outside those budgets. {!isBrowserDemo && <Link viewTransition={supportsSectionMotion()} to="/plan">View plan →</Link>}</p>}
      {!isBrowserDemo && !hasAnalyticalData && <div className="mh-empty-start"><div><h2>Start with your recorded activity</h2><p>Import a statement to see monthly comparisons and category detail. Files stay under your review before they become part of the ledger.</p></div>{!isBrowserDemo && <Link viewTransition={supportsSectionMotion()} className="mh-button" to="/import">Import statements</Link>}</div>}
      <div className="mh-coverage"><p>{data.coverage.status === 'empty' ? <>No recorded activity for this month and scope. {!isBrowserDemo && <Link viewTransition={supportsSectionMotion()} to="/import">Import statements</Link>} or choose another month or person.</> : <><Count value={data.coverage.transaction_count} /> counted rows · recorded dates {data.coverage.first_transaction}–{data.coverage.last_transaction}. {data.coverage.note}</>}</p>{(data.coverage.missing_rates > 0 || data.display_rate_missing) && <p role="status">{data.coverage.missing_rates > 0 ? `${data.coverage.missing_rates} counted rows need conversion rates. ` : ''}{data.display_rate_missing ? `The ${currency} display rate is unavailable. ` : ''}Affected totals remain unavailable. {!isBrowserDemo && <Link viewTransition={supportsSectionMotion()} to="/settings">Review exchange rates</Link>}.</p>}</div>
      {hasAnalyticalData && <section className="mh-panel mh-comparison" aria-labelledby="mh-compare-title"><div className="mh-section-heading"><div><h2 id="mh-compare-title">The recent picture</h2></div><Link viewTransition={supportsSectionMotion()} to="/trends">Advanced trends →</Link></div><MonthlyComparison series={data.series} currency={currency} money={value => money(value)} selectedMonth={data.month} onSelect={chooseMonth} />
      </section>}
      {data.categories.length > 0 && <section className="mh-panel" aria-labelledby="mh-categories-title"><div className="mh-section-heading"><div><h2 id="mh-categories-title">Where the spending went</h2></div>{!isBrowserDemo && <Link viewTransition={supportsSectionMotion()} to="/analysis">Full analysis →</Link>}</div>
        {data.composition === 'signed' && <p className="mh-notice">Refunds exceed purchases in at least one category. Signed amounts preserve those credits; they are not a share of a whole.</p>}
        {data.categories.length ? <div className="mh-category-grid"><div className="mh-category-chart">{data.composition === 'composition' && data.categories.some(c => (c.spend ?? 0) > 0) ? <DonutChart showLegend={false} onSelect={id => {
          trigger.current = document.getElementById(`mh-explore-${id}`) as HTMLButtonElement | null;
          setDetail({ id, context });
        }} slices={data.categories.map(c => ({ name: c.name, value: c.spend ?? 0, color: categoryColor(c.id) }))} height={224} ariaLabel={`Spending by category, ${monthName(data.month)}`} valueFormat={value => money(value)} /> : data.composition === 'signed' ? <SignedCategories categories={data.categories} color={categoryColor} money={value => money(value)} /> : <p className="mh-note">A composition chart is unavailable while amounts need conversion.</p>}</div><ul className="mh-category-list">{data.categories.map(category => <li key={category.id}><button id={`mh-explore-${category.id}`} aria-label={`Explore ${category.name}`} aria-expanded={selected?.id === category.id} onClick={event => { trigger.current = event.currentTarget; setDetail({ id: category.id, context }); }}><span className="mh-category-name"><i style={{ background: categoryColor(category.id) }} aria-hidden />{category.name}</span><strong>{category.spend == null ? money(null) : <Count value={category.spend} format={money} />}</strong><ChevronRight size={16} aria-hidden /></button></li>)}</ul></div> : <p className="mh-note">No counted purchases or refunds are recorded for this month.</p>}
        {selected && <CategoryDetail category={selected} color={categoryColor(selected.id)} data={data} scope={personId == null ? 'Household' : label} money={money} close={closeDetail} />}
      </section>}
      {hasAnalyticalData && <details className="mh-panel" open={!settings?.calm_home}>
        <summary>Category changes</summary>
        <p className="mh-note">{monthLabel(data.month)} minus {monthLabel(data.comparison_month)}
          {data.comparison?.basis === 'same_elapsed_days' && ` · through day ${data.comparison.through_day} in both months`}</p>
        {data.changes.length ? <CategoryChanges changes={data.changes} money={money} /> :
          <p className="mh-note">Both months need recorded amounts to compare spending.</p>}
      </details>}
    </>}
    <footer className="mh-footer"><span>More ways to explore</span><Link viewTransition={supportsSectionMotion()} to="/trends">Trends</Link>{!isBrowserDemo && <Link viewTransition={supportsSectionMotion()} to="/analysis">Analysis</Link>}{!isBrowserDemo && <Link viewTransition={supportsSectionMotion()} to="/studio">Chart Studio</Link>}<Link viewTransition={supportsSectionMotion()} to="/transactions">Transaction ledger</Link>{!isBrowserDemo && <Link viewTransition={supportsSectionMotion()} to="/sources">Sources and refresh history</Link>}</footer>
  </div></PeriodFrame>;
}

function CategoryDetail({ category, color, data, scope, money, close }: { category: HomeCategory; color: string; data: MonthlyHomeData; scope: string; money: (value: HomeMoney) => string; close: () => void }) {
  const heading = useRef<HTMLHeadingElement | null>(null);
  useEffect(() => { heading.current?.focus(); }, [category.id, data.month]);
  const merchants = [...category.merchants].sort((a, b) =>
    (b.spend ?? -Infinity) - (a.spend ?? -Infinity) || a.name.localeCompare(b.name));
  return <section className="mh-detail" aria-labelledby="mh-detail-title">
    <button className="mh-button mh-secondary" onClick={close}><ArrowLeft size={16} aria-hidden />Back to categories</button>
    <h3 id="mh-detail-title" tabIndex={-1} ref={heading}>{category.name} · {monthName(data.month)}</h3>
    <p className="mh-note">{scope} · {data.display_currency} · net spending {money(category.spend)}</p>
    <div className="mh-detail-grid">
      <div><h4>Recent category values</h4><CategoryHistory category={category} color={color} money={money} />
        <dl className="mh-values">{[...category.trend].reverse().map(point =>
          <div key={point.month}><dt>{monthLabel(point.month)}</dt><dd>{money(point.spend)}</dd></div>)}</dl>
      </div>
      <div><h4>Merchants · purchases minus refunds</h4><dl className="mh-values">{merchants.map(merchant =>
        <div key={merchant.name}><dt>{merchant.name}</dt><dd>{money(merchant.spend)}</dd></div>)}</dl></div>
    </div>
  </section>;
}

function CategoryChanges({ changes, money }: { changes: MonthlyHomeData['changes']; money: (value: number) => string }) {
  const largest = Math.max(1, ...changes.map(item => Math.abs(item.change)));
  return <ul className="mh-change-bars" aria-label="Change in spending by category">
    {changes.map(({ id, name, change }) => <li key={id}>
      <span>{name}</span>
      <span className="mh-change-track" aria-hidden="true"><i data-direction={change < 0 ? "down" : "up"} style={{
        width: `${Math.abs(change) / largest * 50}%`,
        left: change < 0 ? `${50 - Math.abs(change) / largest * 50}%` : '50%',
        background: change < 0 ? 'var(--pos)' : 'var(--neg)',
      }} /></span>
      <strong><Count value={change} format={n => (n > 0 ? '+' : '') + money(n)} /></strong>
    </li>)}
  </ul>;
}
