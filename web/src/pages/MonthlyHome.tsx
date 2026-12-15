import { PersonaName, holdingPersonaLayout } from "@/components/period-motion";
import { supportsSectionMotion } from "@/lib/section-motion";
import { Count, PeriodFrame, usePeriodData } from "@/components/period-motion";
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight, RefreshCw } from 'lucide-react';
import { usePersona } from '@/lib/persona';
import { useCurrency } from '@/lib/currency';
import { apiGet } from '@/lib/api';
import { pullSources } from '@/lib/planning-api';
import { getMonthlyHome, type HomeMoney } from '@/lib/home-api';
import { MonthlyComparison } from '@/components/home/monthly-comparison';
import { allocateCategoryColors, HOME_CATEGORY_PALETTE, loadCategoryColors, saveCategoryColors } from '@/components/home/category-colors';
import { isBrowserDemo } from '@/lib/browser-demo';
import { shiftMonth } from '@/components/home/home-months';
import { MonthPicker } from '@/components/home/month-picker';
import { SpendingBreakdown } from '@/components/home/spending-breakdown';
import { ChangeComparison } from '@/components/home/change-comparison';
import './MonthlyHome.css';

function recordedDates(first: string | null, last: string | null) {
  const shortDate = (day: string) => new Date(day + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  if (!first || !last) return '';
  return first === last ? shortDate(first) : `${shortDate(first)} – ${shortDate(last)}`;
}

export default function MonthlyHome() {
  const { personId, label } = usePersona();
  const { currency } = useCurrency();
  const [month, setMonth] = useState<string>();
  const [slide, setSlide] = useState<{ from: string; to: string }>();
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
  const connected = (sourceResults?.results ?? []).filter(source => source.status !== 'manual');
  const failedSources = connected.filter(source => source.status !== 'ready');
  const variance = data?.summary.plan_variance ?? data?.summary.remaining_plan;
  const overPlan = variance != null && variance < 0;
  const context = `${personId ?? 'household'}:${currency}:${data?.month ?? ''}`;
  const selectedMonth = month ?? data?.month;
  const chooseMonth = (next: string) => {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(next) || next === selectedMonth) return;
    if (isBrowserDemo && !data?.months.includes(next)) return;
    if (selectedMonth) setSlide({ from: selectedMonth, to: next });
    setMonth(next);
  };
  const previousMonth = selectedMonth && shiftMonth(selectedMonth, -1);
  const nextMonth = selectedMonth && shiftMonth(selectedMonth, 1);
  const canNavigateTo = (period: string | undefined) => Boolean(period && (!isBrowserDemo || data?.months.includes(period)));

  return <PeriodFrame clock={clock}><div className="monthly-home">
    <header className="mh-header">
      <div>
        <div className="mh-month-nav" role="group" aria-label="Month navigation">
          <button className="mh-month-arrow" type="button" aria-label="Previous month"
            disabled={!canNavigateTo(previousMonth)} onClick={() => previousMonth && chooseMonth(previousMonth)}>
            <ArrowLeft strokeWidth={2.5} aria-hidden="true" />
          </button>
          <MonthPicker month={selectedMonth} months={data?.months ?? []} choose={chooseMonth}
            slide={slide} onFinish={() => setSlide(undefined)} />
          <button className="mh-month-arrow" type="button" aria-label="Next month"
            disabled={!canNavigateTo(nextMonth)} onClick={() => nextMonth && chooseMonth(nextMonth)}>
            <ArrowRight strokeWidth={2.5} aria-hidden="true" />
          </button>
        </div>
        <p className="mh-heading-context">
          <span><PersonaName>{personId == null ? 'Household' : label}</PersonaName> · {currency}</span>
          {data && <span role="status" className="mh-status">{query.isPlaceholderData ? 'Loading monthly activity…' : data.coverage.status === 'in_progress' ? 'Month in progress · recorded to date' : data.coverage.status === 'empty' ? 'No recorded activity' : 'Recorded history · coverage unverified'}</span>}
        </p>
      </div>
      {!isBrowserDemo && <button className="mh-button mh-secondary" disabled={pull.isPending} onClick={() => pull.mutate()}><RefreshCw size={16} aria-hidden />{pull.isPending ? 'Checking sources…' : 'Pull latest'}</button>}
    </header>
    {pull.isError && <p className="mh-notice" role="alert">The source check couldn’t finish. Your recorded information is still here. {!isBrowserDemo && <Link viewTransition={supportsSectionMotion()} to="/sources">Review source status</Link>}.</p>}
    {pull.isSuccess && <p className="mh-notice" role="status">
      {sourceResults?.running ? 'Another source check is already running. ' :
        failedSources.length ? `${failedSources.map(source => source.name).join(', ')} could not finish updating. ` :
        !connected.length ? 'No automatic sources are enabled. ' : 'Source check complete. '}
      <Link viewTransition={supportsSectionMotion()} to="/sources">{connected.length || sourceResults?.running ? 'Review sources' : 'Set up a source'}</Link>
    </p>}
    {query.isPending && <p role="status" className="mh-panel">Loading your monthly activity…</p>}
    {query.isError && <div className="mh-panel" role="alert"><p>Your monthly information couldn’t load.</p><button className="mh-button" onClick={() => query.refetch()}>Try again</button></div>}
    {data && <>
      <div className="mh-summary" aria-label="Selected month summary">{([
        ['Recorded income', data.summary.income, 'positive'], ['Actual spending', data.summary.spend, data.summary.spend == null || data.summary.spend === 0 ? '' : data.summary.spend < 0 ? 'positive' : 'negative'],
        ['Income minus spending', data.summary.net, data.summary.net == null || data.summary.net === 0 ? '' : data.summary.net > 0 ? 'positive' : 'negative'], ['Monthly spending plan', data.summary.plan, 'plan'],
      ] as const).map(([title, value, tone]) => (
        <article key={title} className={`mh-summary-cell ${value == null ? '' : tone}`}>
          <h3>{title}</h3>
          <strong className={value == null ? 'mh-unavailable' : undefined}>{value == null ? money(null) : <Count value={value} format={money} />}</strong>
          <p className={title === 'Monthly spending plan' && overPlan ? 'mh-over' : undefined}>
            {title === 'Monthly spending plan' ?
              data.summary.plan == null ? data.plan_status === 'rate_missing' ? 'Plan conversion unavailable' : 'No saved plan for this month'
              : data.summary.spend == null || variance == null ? 'Actual activity unavailable'
              : <><Count value={Math.abs(variance)} format={money} /> {overPlan ? 'above plan' : 'remaining'}</>
            : title === 'Actual spending' ? value != null && value < 0 ? 'Refunds exceeded purchases' : 'Purchases minus refunds'
            : title === 'Income minus spending' ? 'Net cash flow for the month'
            : data.month === data.current_month ? 'Recorded to date' : 'Recorded in this month'}
          </p>
        </article>
      ))}</div>
      {!isBrowserDemo && !hasAnalyticalData && <div className="mh-empty-start"><div><h2>Start with your recorded activity</h2><p>Import a statement to see monthly comparisons and category detail. Files stay under your review before they become part of the ledger.</p></div>{!isBrowserDemo && <Link viewTransition={supportsSectionMotion()} className="mh-button" to="/import">Import statements</Link>}</div>}
      <div className="mh-coverage">
        {data.coverage.status === 'empty' ?
          <p>No recorded activity for this month and scope. Choose another month or person.</p> :
          <details>
            <summary><Count value={data.coverage.transaction_count} /> transactions · {recordedDates(data.coverage.first_transaction, data.coverage.last_transaction)} · Coverage details</summary>
            <p>{data.coverage.note}</p>
            {data.coverage.excluded_count > 0 && <p>Excluded transactions · {data.coverage.excluded_count}</p>}
            {data.summary.plan != null && <p>The plan includes category budgets and recurring bills outside those budgets.</p>}
          </details>}
        {data.summary.plan != null && !isBrowserDemo && <Link viewTransition={supportsSectionMotion()} to="/plan">View plan →</Link>}
        {(data.coverage.missing_rates > 0 || data.display_rate_missing) && <p className="mh-notice" role="status">{data.coverage.missing_rates > 0 ? `${data.coverage.missing_rates} counted rows need conversion rates. ` : ''}{data.display_rate_missing ? `The ${currency} display rate is unavailable. ` : ''}Affected totals remain unavailable. {!isBrowserDemo && <Link viewTransition={supportsSectionMotion()} to="/settings">Review exchange rates</Link>}.</p>}</div>
      {hasAnalyticalData && <section className="mh-panel mh-comparison" aria-labelledby="mh-compare-title"><div className="mh-section-heading"><div><h2 id="mh-compare-title">Income and spending</h2></div><Link viewTransition={supportsSectionMotion()} to="/trends">Trends by month →</Link></div><MonthlyComparison series={data.series} currency={currency} money={value => money(value)} selectedMonth={data.month} onSelect={chooseMonth} />
      </section>}
      {data.categories.length > 0 && <section className="mh-panel" aria-labelledby="mh-categories-title"><div className="mh-section-heading"><div><h2 id="mh-categories-title">Where the spending went</h2></div>{!isBrowserDemo && <Link viewTransition={supportsSectionMotion()} to="/analysis">Full analysis →</Link>}</div>
        {data.composition === 'signed' && <p className="mh-notice">Refunds exceed purchases in at least one category. Signed amounts preserve those credits; they are not a share of a whole.</p>}
        <SpendingBreakdown key={context} data={data} money={money} color={categoryColor}
          scope={personId == null ? 'Household' : label} />
      </section>}
      {hasAnalyticalData && <details className="mh-panel" open={!settings?.calm_home}>
        <summary>Category changes</summary>
        <ChangeComparison data={data} money={money} />
      </details>}
    </>}
    <footer className="mh-footer"><span>More ways to explore</span><Link viewTransition={supportsSectionMotion()} to="/trends">Trends</Link>{!isBrowserDemo && <Link viewTransition={supportsSectionMotion()} to="/analysis">Analysis</Link>}{!isBrowserDemo && <Link viewTransition={supportsSectionMotion()} to="/studio">Chart Studio</Link>}<Link viewTransition={supportsSectionMotion()} to="/transactions">Transaction ledger</Link>{!isBrowserDemo && <Link viewTransition={supportsSectionMotion()} to="/sources">Sources and refresh history</Link>}</footer>
  </div></PeriodFrame>;
}
