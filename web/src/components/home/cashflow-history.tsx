import { usePeriodData, PeriodFrame } from '../period-motion';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getOverview, type OverviewSeriesPoint } from '@/lib/api';
import type { MonthlyHomeData, HomeMoney } from '@/lib/home-api';
import { useViewState } from '@/lib/view-state';
import { monthName, shiftMonth } from './home-months';
import { MonthlyComparison } from './monthly-comparison';

const modes = ['Income and spending', 'Net cash flow', 'Savings rate'] as const;
type Mode = typeof modes[number];
type Props = {
  data: MonthlyHomeData;
  money: (n: HomeMoney) => string;
  choose: (month: string) => void;
};

const percent = (rate: number) => (rate * 100).toFixed(1) + '%';
function latestAverage(points: OverviewSeriesPoint[]) {
  for (let i = points.length - 1; i >= 2; i--) {
    const window = points.slice(i - 2, i + 1);
    if (window.every((p,j) => p.complete && p.savings_rate != null && shiftMonth(p.month, 2-j) === points[i].month)) {
      return { through: points[i].month, rate: window.reduce((total,p) => total + Number(p.savings_rate), 0) / 3 };
    }
  }
}

export function CashflowHistory({data, money, choose}: Props) {
  const [chosen, setMode] = useViewState<Mode>('home:chart:'+data.person_id, modes[0]);
  const {data:mode, clock} = usePeriodData(chosen, chosen, String(data.person_id), "--measure-fill");
  const [hover, setHover] = useState<string>();
  const {person_id, display_currency, month} = data;
  const history = useQuery({
    queryKey:['trends',person_id,display_currency],
    queryFn:()=>getOverview({personId:person_id ?? undefined,display:display_currency}),
    enabled:chosen !== modes[0] || mode !== modes[0], staleTime:60000
  });
  // The series covers the entire ledger. Never use a later month to describe an earlier one.
  const points = (history.data?.series ?? []).filter(p=>p.month <= month);
  const end = points.at(-1);
  const isRate = mode === modes[2];
  const value = (p:OverviewSeriesPoint) => isRate ? p.savings_rate : p.net;
  const label = (p:OverviewSeriesPoint) => {
    const n = value(p);
    return monthName(p.month)+' · '+(n == null ? 'Unavailable' : isRate ? percent(n) : money(n))+(p.complete ? '' : ' · Partial');
  };
  const displayed = points.filter(p=>p.month > shiftMonth(month,-12));
  const selected = displayed.find(p=>p.month === hover) ?? end;
  const average = isRate && latestAverage(points);
  const high = Math.max(0,...displayed.map(p=>value(p) ?? 0));
  const low = Math.min(0,...displayed.map(p=>value(p) ?? 0));
  const span = high-low || 1;
  return <section className="mh-panel mh-comparison" aria-label="Monthly history">
    <div className="ls-history-head">
      <h2>{mode}</h2>
      <div role="group" className="ls-view" aria-label="History measure">
        {modes.map(m=><button key={m} aria-pressed={chosen===m} onClick={()=>{setHover(undefined);setMode(m);}}>{m===modes[0]?'Cash flow':m}</button>)}
      </div>
    </div>
    <PeriodFrame clock={clock}>
    {mode===modes[0] ? <MonthlyComparison series={data.series} currency={display_currency} money={money} selectedMonth={month} onSelect={choose}/> :
      history.isPending ? <p role="status">Loading history…</p> : history.isError ?
        <p role="alert">History unavailable. <button onClick={()=>history.refetch()}>Try again</button></p> :
      !displayed.length ? <p>No recorded activity in the past 12 months.</p> : <>
        <div className="ls-history-caption">
          <strong>{selected && label(selected)}</strong>
          {isRate && <span>{average ? '3-month average through '+monthName(average.through)+' · '+percent(average.rate) : 'An average needs three consecutive complete months with a savings rate.'}</span>}
        </div>
        <div className="ls-year-bars" onMouseLeave={()=>setHover(undefined)}>
          <i style={{bottom:(-low/span*100)+'%'}}/>
          {displayed.map(p=>{
            const n=value(p);
            return <button key={p.month} aria-label={label(p)} title={label(p)} aria-pressed={p.month===month}
              onClick={()=>choose(p.month)} onMouseEnter={()=>setHover(p.month)} onFocus={()=>setHover(p.month)} onBlur={()=>setHover(undefined)}>
              {n == null ? <span>–</span> : <i data-negative={n<0} data-partial={!p.complete}
                style={{bottom:((Math.min(0,n)-low)/span*100)+'%', height:Math.abs(n)/span*100+'%'}}/>}
              <b>{monthName(p.month).slice(0,3)}</b>
            </button>;
          })}
        </div>
        <p className="mh-note">Stripes mark partial months.{isRate && ' A dash means no rate is available.'}</p>
      </>}
    </PeriodFrame>
  </section>;
}
