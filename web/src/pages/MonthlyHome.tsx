import { useViewState } from '@/lib/view-state';
import { PersonaName } from "@/components/period-motion";
import { supportsSectionMotion } from "@/lib/section-motion";
import { Count, PeriodFrame, usePeriodData } from "@/components/period-motion";
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { LayoutDashboard, ArrowLeft, ArrowRight, RefreshCw } from 'lucide-react';
import { usePersona } from '@/lib/persona';
import { useCurrency } from '@/lib/currency';
import { apiGet } from '@/lib/api';
import { pullSources } from '@/lib/planning-api';
import { getMonthlyHome, type HomeMoney } from '@/lib/home-api';
import { isBrowserDemo } from '@/lib/browser-demo';
import { shiftMonth } from '@/components/home/home-months';
import { MonthPicker } from '@/components/home/month-picker';
import { useDashboardChanges } from '@/components/home/use-dashboard-changes';
import { DashboardEditor } from '@/components/home/dashboard-editor';
import { layoutKey, getLayout, initialLayout, type SavedLayout } from '@/components/home/dashboard-layout';
import { LedgerGrid, Headlines } from '@/components/home/ledger-grid';
import './MonthlyHome.css';
import './LedgerHome.css';
import './Dashboard.css';

function recordedDates(first: string | null, last: string | null) {
  const shortDate = (day: string) => new Date(day + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  if (!first || !last) return '';
  return first === last ? shortDate(first) : `${shortDate(first)} – ${shortDate(last)}`;
}

export default function MonthlyHome() {
  const { personId, label, names, persona } = usePersona();
  const { currency } = useCurrency();
  const [month, setMonth] = useViewState<string | undefined>('month', undefined);
  const [slide, setSlide] = useState<{ from: string; to: string }>();
  const refreshed = useRef(false);
  const client = useQueryClient();
  const scope = personId ?? 'household';
  const preferences = useQuery({
    queryKey: layoutKey(personId), queryFn: () => getLayout(personId),
    staleTime: isBrowserDemo ? Infinity : 60_000, gcTime: Infinity,
  });
  const [editing, edit] = useState<{owner: typeof scope; pie:boolean; saved:SavedLayout}>();
  const layout = preferences.data?.layout ?? initialLayout;

  const openEditor = (pie:boolean) => {
    if (preferences.data) edit({owner:scope,pie,saved:preferences.data});
  };
  const query = useQuery({
    queryKey: ['home', scope, month, currency],
    queryFn: () => getMonthlyHome({ personId, month, display: currency }),
    staleTime: 60_000,
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[1] === scope && previousQuery?.queryKey[3] === currency ? previous : undefined,
  });
  const { data: settings } = useQuery({
    queryKey: ['planning', 'settings'],
    enabled: !isBrowserDemo,
    queryFn: () => apiGet<{ refresh_on_open: boolean }>('/planning/settings'),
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
  const ready = !!data && data.person_id === (personId ?? null) && !preferences.isPending;
  const change = useDashboardChanges();
  const sameOwner = change.variables?.owner === personId;
  const saving = sameOwner && change.isPending;
  const canEdit = !saving && ready && !!preferences.data && (persona == null || persona==='joint' || personId!=null);
  useEffect(()=>{
    if(!data || query.isPlaceholderData || data.person_id !== (personId ?? null)) return;
    if (!month) client.setQueryData(['home',scope,data.month,currency],data);
    const timer=setTimeout(()=>{
      for (const offset of [-1,1]) {
        const adjacent=shiftMonth(data.month,offset);
        if(!data.months.includes(adjacent)) continue;
        void client.prefetchQuery({
          queryKey:['home',scope,adjacent,currency], staleTime:60000,
          queryFn:()=>getMonthlyHome({personId,month:adjacent,display:currency}),
        });
      }
    },320);
    return ()=>clearTimeout(timer);
  },[client,scope,data,query.isPlaceholderData,personId,currency,month]);
  const hasSeriesValues = data?.series.some(period => [period.income, period.spend, period.net].some(value => value != null)) ?? false;
  const hasAnalyticalData = hasSeriesValues || (data?.coverage.transaction_count ?? 0) > 0;
  const sourceResults = pull.data as { results?: { source_id: number; name: string; status: string; message: string }[]; running?: boolean } | undefined;
  const connected = (sourceResults?.results ?? []).filter(source => source.status !== 'manual');
  const failedSources = connected.filter(source => source.status !== 'ready');
  const remaining = data && new Date(Number(data.month.slice(0,4)), Number(data.month.slice(5)), 0).getDate() - Number(data.as_of.slice(-2));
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

  return <PeriodFrame clock={clock}><div className="monthly-home ls-home" data-persona={persona}>
    <header className="mh-header ls-header">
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

        <p className="ls-sub" role="status">
          <span className="ls-badge"><PersonaName>{personId == null ? 'Household' : label}</PersonaName></span>
          {personId == null && names && <span className="ls-names">{names.you} &amp; {names.spouse}</span>}
          <span>{currency}</span>
          <span>{query.isPlaceholderData ? 'Updating…' : data && data.month === data.current_month
            ? remaining === 1 ? '1 day left' : remaining + ' days left'
            : data && data.month < data.current_month ? 'Past month' : ''}</span>
        </p>
      </div>
      {ready && <Headlines data={data} layout={layout} money={money}/>}
      <button type="button" className="db-edit" aria-label="Edit dashboard" disabled={!canEdit} onClick={()=>openEditor(false)} aria-haspopup="dialog">
        <LayoutDashboard size={25} strokeWidth={1.7} aria-hidden/>
      </button>
    </header>
    {editing && editing.owner===scope && canEdit && <DashboardEditor label={label} data={data}
      saved={editing.saved} pie={editing.pie} close={()=>edit(undefined)}/>}
    {sameOwner && change.isError && <p className="mh-notice" role="alert">Dashboard change could not be saved. {change.error.message}
      <button onClick={()=>change.reset()}>Dismiss</button></p>}
    {preferences.isError && <p role="alert">Showing the default layout. <button onClick={()=>preferences.refetch()}>Retry saved dashboard</button></p>}
    {pull.isError && <p className="mh-notice" role="alert">The source check couldn’t finish. Your recorded information is still here. {!isBrowserDemo && <Link viewTransition={supportsSectionMotion()} to="/sources">Review source status</Link>}.</p>}
    {pull.isSuccess && <p className="mh-notice" role="status">
      {sourceResults?.running ? 'Another source check is already running. ' :
        failedSources.length ? `${failedSources.map(source => source.name).join(', ')} could not finish updating. ` :
        !connected.length ? 'No automatic sources are enabled. ' : 'Source check complete. '}
      <Link viewTransition={supportsSectionMotion()} to="/sources">{connected.length || sourceResults?.running ? 'Review sources' : 'Set up a source'}</Link>
    </p>}
    {(query.isPending || preferences.isPending) && <p role="status" className="mh-panel">Loading your monthly activity…</p>}
    {query.isError && <div className="mh-panel" role="alert"><p>Your monthly information couldn’t load.</p><button className="mh-button" onClick={() => query.refetch()}>Try again</button></div>}
    {ready && <>
      {!!data.coverage.hints?.length && <div className="db-hints" role="status">
        {data.coverage.hints.map(h=><span key={h}>{h}</span>)}
        {!isBrowserDemo && personId != null && <Link to="/import">Review statements</Link>}
      </div>}
      {hasAnalyticalData && <LedgerGrid key={scope} data={data} layout={layout} choose={chooseMonth} money={money}
        change={canEdit ? next=>change.mutate({owner:personId,update:{revision:preferences.data!.revision,layout:next}}) : undefined}
        editPie={canEdit?()=>openEditor(true):undefined}/>}
      {!isBrowserDemo && !hasAnalyticalData && <div className="mh-empty-start"><div><h2>Start with your recorded activity</h2><p>{personId == null ? 'Choose a person to import a statement.' : 'Import a statement to see monthly comparisons and category detail.'}</p></div>{personId != null && <Link viewTransition={supportsSectionMotion()} className="mh-button" to="/import">Import statements</Link>}</div>}
      <div className="mh-coverage">
        {data.coverage.status === 'empty' ?
          <p>No recorded activity for this month and scope. Choose another month or person.</p> :
          <details>
            <summary><Count value={data.coverage.transaction_count} /> transactions · {recordedDates(data.coverage.first_transaction, data.coverage.last_transaction)} · Coverage details</summary>
            <p>{data.coverage.note}</p>
            {data.coverage.excluded_count > 0 && <p>Excluded transactions · {data.coverage.excluded_count}</p>}
          </details>}
        {(data.coverage.missing_rates > 0 || data.display_rate_missing) && <p className="mh-notice" role="status">{data.coverage.missing_rates > 0 ? `${data.coverage.missing_rates} counted rows need conversion rates. ` : ''}{data.display_rate_missing ? `The ${currency} display rate is unavailable. ` : ''}Affected totals remain unavailable. {!isBrowserDemo && <Link viewTransition={supportsSectionMotion()} to="/settings">Review exchange rates</Link>}.</p>}</div>
    </>}
    {!isBrowserDemo && <footer className="mh-footer">
      <button className="mh-button mh-secondary" disabled={pull.isPending} onClick={() => pull.mutate()}>
        <RefreshCw size={16} aria-hidden />{pull.isPending ? 'Checking sources.' : 'Pull latest'}
      </button><Link to="/sources">Sources</Link>
    </footer>}
  </div></PeriodFrame>;
}
