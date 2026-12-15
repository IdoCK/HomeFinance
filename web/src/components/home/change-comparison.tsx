import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Popover } from 'radix-ui';
import { ChevronDown } from 'lucide-react';
import { monthLabel } from '@/components/charts/chart-kit';
import { Count } from '@/components/period-motion';
import { apiGet } from '@/lib/api';
import type { MonthlyHomeData } from '@/lib/home-api';
import { categoryAverage, type CategoryHistory } from './category-average';
import { monthName } from './home-months';

type Props = { data: MonthlyHomeData; money: (value: number) => string };

export function ChangeComparison({ data, money }: Props) {
  const [mode, setMode] = useState<'previous' | 'custom'>('previous');
  const [chosen, setChosen] = useState<string[]>([]);
  const history = useQuery({
    queryKey: ['home', 'category-history', data.person_id, data.display_currency, data.as_of],
    enabled: mode !== 'previous',
    queryFn: () => apiGet<CategoryHistory>('/home/category-history', {
      person_id: data.person_id ?? undefined, display: data.display_currency,
    }),
    staleTime: 60_000,
  });
  const prior = data.months.filter(period => period < data.month && period < data.current_month);
  const selected = prior.filter(period => chosen.includes(period));
  const allSelected = selected.length === prior.length;
  const average = mode !== 'previous' && history.data
    ? categoryAverage(history.data, data.month, selected, data.as_of)
    : undefined;
  const select = (periods: string[]) => {
    setChosen(periods);
    setMode(periods.length ? 'custom' : 'previous');
  };
  const toggle = (period: string) => select(selected.includes(period)
    ? selected.filter(value => value !== period) : [...selected, period]);

  return <>
    <div className="mh-options" role="group" aria-label="Compare spending with">
      <button aria-label="Compare with previous month" aria-pressed={mode === 'previous'} onClick={() => setMode('previous')}>Previous month</button>
      <Popover.Root>
        <Popover.Trigger asChild>
          <button aria-pressed={mode === 'custom'} onClick={() => { if (selected.length) setMode('custom'); }}>
            Choose months{selected.length > 0 && ' (' + selected.length + ')'} <ChevronDown size={15} />
          </button>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content className="mh-popover" aria-label="Choose comparison months" sideOffset={6} collisionPadding={12}>
            <div className="mh-picker-actions">
              <button onClick={() => select(prior)} disabled={allSelected}>Select all</button>
              <button onClick={() => select([])} disabled={!selected.length}>Clear</button>
              <Popover.Close>Done</Popover.Close>
            </div>
            {!prior.length && <p>No earlier months available.</p>}
            {[...new Set(prior.map(period => period.slice(0, 4)))].reverse().map(year =>
              <fieldset key={year}>
                <legend>{year}</legend>
                <div className="mh-months">
                  {prior.filter(period => period.startsWith(year)).map(period =>
                    <button key={period} aria-label={monthName(period)} aria-pressed={selected.includes(period)}
                      onClick={() => toggle(period)}>{monthName(period).slice(0, 3)}</button>)}
                </div>
              </fieldset>)}
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </div>
    {mode === 'previous' ? <>
      <p className="mh-note">{monthLabel(data.month)} minus {monthLabel(data.comparison_month)}
        {data.comparison?.basis === 'same_elapsed_days' && ' · through day ' + data.comparison.through_day + ' in both months'}</p>
      {data.changes.length ? <CategoryChanges changes={data.changes} money={money} /> :
        <p className="mh-note">Both months need recorded amounts to compare spending.</p>}
    </> : history.isError ? <p role="alert">Category history could not load. <button onClick={() => history.refetch()}>Retry</button></p>
      : !average ? <p role="status">Loading recorded months…</p>
      : <>
        <p role="status" className="mh-note">
          {!selected.length ? 'Choose earlier months to compare.'
            : !average.available ? 'A comparison needs recorded amounts in this month and at least one earlier month.'
            : <>{monthLabel(data.month)} minus the monthly average of {average.count} prior {average.count === 1 ? 'month' : 'months'}
              {average.day != null && ' · through day ' + average.day + ' in each month'}
              {!allSelected && ' · ' + selected.filter(m => !average.excluded.includes(m)).map(m => monthLabel(m)).join(', ')}</>}
        </p>
        {average.excluded.length > 0 && <p className="mh-note">Excluded due to missing amounts or rates · {average.excluded.map(m => monthLabel(m)).join(', ')}</p>}
        {average.changes.length > 0 && <CategoryChanges changes={average.changes} money={money} />}
        {average.available && !average.changes.length && <p className="mh-note">No spending recorded in these periods.</p>}
      </>}
  </>;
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
