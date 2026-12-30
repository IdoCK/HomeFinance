import { ChartBaseline } from '@/components/charts/chart-baseline';
import { MovableBlock } from './movable-block';
import { moveBlock } from './use-dashboard-changes';
import { useEffect, useLayoutEffect, useRef } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import { Cell, Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis, ReferenceLine } from 'recharts';
import type { HomeMoney, MonthlyHomeData, HomeActuals } from '@/lib/home-api';
import { SpendingMix } from './spending-mix';
import { CategoryTrends } from './category-trends';
import { ChangeComparison } from './change-comparison';
import { CashflowHistory } from './cashflow-history';
import { useCategoryHistory } from './use-category-history';
import { labels, widgetKey, widgetLabel, type Layout, type Widget } from './dashboard-layout';
import { Count } from '../period-motion';
import { monthName } from './home-months';

type Props = {
  data: MonthlyHomeData;
  layout: Layout;
  choose: (month: string) => void;
  money: (value: HomeMoney) => string;
  editPie?: () => void;
  change?: (layout: Layout)=>void;
};
function rate(row: HomeActuals) {
  return row.income != null && row.income>0 && row.net != null ? 100*row.net/row.income : null;
}

export function Headlines({data, layout, money}:Omit<Props,'choose'>) {
  const {summary:s, comparison:c} = data;
  const current = c?.basis==='same_elapsed_days' ? c.current_spend : s.spend;
  const values = {income:s.income, spend:s.spend, net:s.net, rate:rate(s),
    change:current!=null && c?.spend!=null ? current-c.spend : null,
    count:data.coverage.transaction_count, uncategorized:data.uncategorized.count};
  if (!layout.headlines.length) return null;
  return <section className="ls-funds" aria-label="Monthly funds summary" style={{'--total':layout.headlines.length} as React.CSSProperties}>
    {layout.headlines.map(id=>{
      const value=values[id];
      const format=(n:number)=>id==='rate'?n.toFixed(1)+'%':
        id==='count'||id==='uncategorized'?Math.round(n).toLocaleString():
        ((id==='net'||id==='change') && n>0?'+':'')+money(n);
      const tone = id==='income'?'good':id==='spend'?'bad':value && (id==='change' || id==='net') ?
        (id==='change')===(value>0)?'bad':'good':'';
      return <div key={id} title={id==='change' ? 'Compared with '+monthName(data.comparison_month)+(c?.through_day?' through day '+c.through_day:'') : undefined}>
        <span>{labels[id]}</span><strong className="ls-num" data-tone={tone}
          style={{'--characters':value==null ? 3 : format(value).length} as React.CSSProperties}>
          {value==null ? 'N/A' : <Count value={value} format={format}/>}
        </strong></div>;
    })}
  </section>;
}

function MetricChart({widget:w,data,money}:Pick<Props,'data'|'money'> & {widget:Extract<Widget,{kind:'metric'}>}) {
  const history=useCategoryHistory(data,w.metric==='category');
  const title=widgetLabel(w);
  const points=data.series.map(row=>{
    const amounts=history.data?.[row.month]?.full;
    const value=w.metric==='category' ? amounts ? Object.hasOwn(amounts,w.category!) ? amounts[w.category!] : 0 : null
      : w.metric==='rate'?rate(row):row[w.metric];
    return {month:monthName(row.month),value};
  });
  const format=(n:HomeMoney)=>n==null?'Unavailable':w.metric==='rate'?n.toFixed(1)+'%':money(n);
  const color=w.metric==='income'?'var(--pos)':w.metric==='spend'||w.metric==='category'?'var(--neg)':'var(--primary)';
  const Plot=w.chart==='line'?LineChart:BarChart;
  return <section className="ls-card db-metric">
    <div className="ls-row"><h2>{title}</h2><b className="ls-num">{format(points.at(-1)?.value ?? null)}</b></div>
    {w.metric==='category' && history.isError ? <button onClick={()=>history.refetch()}>Retry category history</button> :
      !points.some(p=>p.value!=null) ? <p>{w.metric==='category' && history.isPending?'Loading history…':'No recorded values available.'}</p> :
      <ResponsiveContainer width="100%" height={210}>
        <Plot data={points} aria-label={title+' by month'} margin={{right:12,top:8}}>
          <ChartBaseline />
          <CartesianGrid vertical={false} stroke="var(--rule)"/>
          <XAxis dataKey="month" tickFormatter={s=>s.slice(0,3)} tickLine={false} axisLine={false} fontSize={12}/>
          <YAxis width={54} tickFormatter={n=>new Intl.NumberFormat('en',{notation:'compact'}).format(n)+(w.metric==='rate'?'%':'')} tickLine={false} axisLine={false} fontSize={12}/>
          <ReferenceLine y={0} stroke="var(--fl-muted)"/>
          <Tooltip formatter={n=>format(Number(n))} contentStyle={{background:'var(--panel)',borderColor:'var(--rule)'}}/>
          {w.chart==='line'?<Line name={title} type="linear" dataKey="value" stroke={color} strokeWidth={2.5} isAnimationActive={false}/>:
            <Bar name={title} dataKey="value" fill={color} maxBarSize={40} radius={3} isAnimationActive={false}>
              {points.map(p => <Cell key={p.month} className={(p.value ?? 0) < 0 ? 'reverse' : undefined}/>)}
            </Bar>}
        </Plot>
      </ResponsiveContainer>}
  </section>;
}

export function LedgerGrid({data,layout,choose,money,editPie,change}:Props) {
  const grid = useRef<HTMLDivElement>(null);
  // Keep the preview across the asynchronous save. Once editing resumes, React
  // has rendered either the saved order or a rollback. Hand off before paint.
  useLayoutEffect(() => {
    if (!change || !grid.current || grid.current.hasAttribute('data-dragging')) return;
    grid.current.querySelectorAll<HTMLElement>(':scope > [data-block][style]').forEach(tile => {
      tile.style.removeProperty('order');
    });
  }, [layout.widgets, change]);
  const report=useOutletContext<((count:number)=>void)|null>();
  useEffect(()=>{report?.(data.review_count ?? 0);return ()=>report?.(0);},[data.review_count,report]);
  const formatter=new Intl.NumberFormat('en-US',{style:'currency',currency:data.display_currency,maximumFractionDigits:0});
  const whole=(n:HomeMoney)=>n==null?'–':formatter.format(n);
  const reviewOnly = !layout.headlines.length && layout.widgets.every(w=>w.kind==='review');
  return <div className="db-grid" ref={grid}>
    {reviewOnly && !data.review_count && <p>No transactions need review.</p>}
    {layout.widgets.map((w,i)=>{
      if(w.kind==='review' && !data.review_count) return null;
      const key=widgetKey(layout.widgets,i);
      function renderBlock() {
        switch(w.kind) {
          case 'mix':return <SpendingMix key={data.month} data={data} whole={whole} money={money} excluded={layout.excluded ?? undefined} onEditCategories={editPie}/>;
          case 'trends':return <CategoryTrends data={data} whole={whole} money={money}
            selection={layout.trends ?? undefined} onChange={change ? trends=>change({...layout,trends}) : undefined}/>;
          case 'changes':return <section className="ls-card db-changes">
            <h2>Category changes</h2><ChangeComparison data={data} money={money}/>
          </section>;
          case 'history':return <CashflowHistory data={data} money={money} choose={choose}/>;
          case 'metric':return <MetricChart widget={w} data={data} money={money}/>;
          case 'review':return <Link className="ls-card db-review" to={'/transactions?month='+data.month+'&review=1'}>
            <strong>{data.review_count} {data.review_count===1?'transaction needs':'transactions need'} review</strong><span>Open Ledger →</span>
          </Link>;
        }
      }
      return <MovableBlock key={key} id={i} label={widgetLabel(w)} review={w.kind==='review'}
        disabled={!change} move={(from,to)=>change?.(moveBlock(layout,from,to))}>
        {renderBlock()}
      </MovableBlock>;
    })}
  </div>;
}
