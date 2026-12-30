import { useState, type PointerEvent } from 'react';
import { Dialog, Popover } from 'radix-ui';
import { ArrowUpRight, SlidersHorizontal, X } from 'lucide-react';
import type { HomeMoney, MonthlyHomeData } from '@/lib/home-api';
import type { CategoryHistory } from './category-average';
import { monthName } from './home-months';
import { trendWindow } from './trend-window';
import { useCategoryHistory } from './use-category-history';
import './category-trends.css';
import './home-dialog.css';

type Props = {
  data: MonthlyHomeData;
  money: (amount: HomeMoney) => string;
  whole: (amount: HomeMoney) => string;
  selection?: string[];
  onChange?: (names?: string[])=>void;
};

const colors = ['var(--mix-blue)', 'var(--mix-amber)', 'var(--mix-green)', 'var(--primary)',
  'var(--category-5, #c75684)', 'var(--category-4, #985ecb)', 'var(--category-8, #b45e38)', 'var(--category-7, #74983f)'];

function isPartial(data: MonthlyHomeData) {
  return data.month === data.current_month && Number(data.as_of.slice(-2)) <
    new Date(Number(data.month.slice(0,4)), Number(data.month.slice(5)), 0).getDate();
}

type PlotProps = {
  series: ReturnType<typeof trendWindow>;
  selected: string[];
  data: MonthlyHomeData;
  format: Props['money'];
  expanded?: boolean;
  onChange?: Props['onChange'];
};

function TrendPlot({ series, selected, data, format, expanded, onChange }: PlotProps) {
  const [inspect, setInspect] = useState<number>();
  const [highlight, setHighlight] = useState<string>();
  const { months, values } = series;
  const last = months.length - 1;
  const index = Math.min(inspect ?? last, last);
  const lines = selected.map((name,i) => ({ name, color: colors[i], amounts: values(name) }));
  const numbers = lines.flatMap(l => l.amounts).filter((n): n is number => n != null);
  const max = Math.max(0, ...numbers);
  const min = Math.min(0, ...numbers);
  const step = Math.pow(10, Math.floor(Math.log10(Math.max(max, -min) || 1))) / 2;
  const top = !max && !min ? 1 : Math.ceil(max / step) * step;
  const bottom = Math.floor(min / step) * step;
  const span = top - bottom || 1;
  const x = (i: number) => last ? 100 * i / last : 50;
  const y = (value: number) => 100 * (top - value) / span;
  const partial = isPartial(data);
  const label = index === last && partial
    ? 'Through ' + new Date(data.as_of + 'T12:00:00').toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'})
    : monthName(months[index]);
  const axis = new Intl.NumberFormat('en-US', {style:'currency',currency:data.display_currency,notation:'compact',maximumFractionDigits:1});
  const stride = Math.ceil(last / 5) || 1;
  const describe = lines.map(l => l.name + ' ' + format(l.amounts[index])).join(', ');
  function inspectPoint(event: PointerEvent<HTMLDivElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    setInspect(Math.min(last, Math.max(0, Math.round((event.clientX - rect.left) / rect.width * last))));
  }
  return <div className="ct-chart" data-large={!!expanded}>
    <div className="ct-caption">{label}</div>
    <div className="ct-plot" role="slider" aria-label="Inspect monthly category spending" tabIndex={0}
      aria-valuemin={0} aria-valuemax={last} aria-valuenow={index} aria-valuetext={label + ', ' + describe}
      onPointerMove={inspectPoint} onPointerDown={inspectPoint}
      onPointerLeave={e => { if (e.pointerType === 'mouse') setInspect(undefined); }}
      onBlur={() => setInspect(undefined)}
      onKeyDown={e => {
        const next: Record<string,number> = {ArrowLeft:index-1, ArrowDown:index-1, ArrowRight:index+1, ArrowUp:index+1, Home:0, End:last};
        if (Object.hasOwn(next,e.key)) { e.preventDefault(); setInspect(Math.max(0,Math.min(last,next[e.key]))); }
      }}>
      {[top, min < 0 && max > 0 ? 0 : (top + bottom)/2, bottom].map(tick =>
        <span key={tick} className="ct-grid" style={{top:y(tick)+'%'}}><b>{axis.format(tick)}</b></span>)}
      {months.map((m,i) => (i === 0 || ((last-i)%stride === 0 && i >= stride/2)) &&
        <span key={m} className="ct-month" style={{left:x(i)+'%'}}>{monthName(m).slice(0,3)}{last >= 12 && <small> ’{m.slice(2,4)}</small>}</span>)}
      <span className="ct-rule" style={{left:x(index)+'%'}}/>
      {lines.map(({name,color,amounts}) => <div key={name} aria-hidden="true" className="ct-line"
        style={{color,transformOrigin:'center '+y(0)+'%',opacity:highlight && selected.includes(highlight) && highlight !== name ? .18 : 1}}>
        <svg viewBox="0 0 100 100" preserveAspectRatio="none">
          {amounts.map((v,i) => {
            const prev = amounts[i-1];
            if (v == null || prev == null) return null;
            return <line key={i} x1={x(i-1)} y1={y(prev)} x2={x(i)} y2={y(v)}
              stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" vectorEffect="non-scaling-stroke"
              strokeDasharray={partial && i === last ? '4 5' : undefined}/>;
          })}
        </svg>
        {amounts.map((v,i) => v != null && <i key={i} data-active={i===index} style={{left:x(i)+'%',top:y(v)+'%'}}/>)}
      </div>)}
    </div>
    <div className="ct-legend ls-divider" onMouseLeave={() => setHighlight(undefined)}>
      {lines.map(line => <button type="button" key={line.name}
        aria-label={'Remove '+line.name+' from trends'} disabled={!onChange || selected.length===1}
        onClick={()=>onChange?.(selected.filter(n=>n!==line.name))}
        onMouseEnter={() => setHighlight(line.name)} onMouseLeave={()=>setHighlight(undefined)}
        onFocus={()=>setHighlight(line.name)} onBlur={()=>setHighlight(undefined)}>
        <i style={{background:line.color}}/><span title={line.name}>{line.name}</span>
        <b className="ls-num">{line.amounts[index] == null ? '—' : format(line.amounts[index])}</b>
        {selected.length>1 && <X size={12} aria-hidden/>}
      </button>)}
    </div>
  </div>;
}

function CategoryChoices({names,chosen,onChange}: {names:string[]; chosen:string[]; onChange?:Props['onChange']}) {
  const choices = [...new Set([...names,...chosen])];
  return <>
    <div className="ls-row"><strong>Categories ({chosen.length} / {colors.length})</strong>
      <button className="ls-inline" disabled={!onChange} onClick={()=>onChange?.()}>Reset</button></div>
    <div className="ct-choices">
      {choices.map(name => {
        const i=chosen.indexOf(name);
        return <button type="button" key={name} aria-pressed={i>=0}
          disabled={!onChange || (i>=0 ? chosen.length===1 : chosen.length>=colors.length)}
          onClick={()=>onChange?.(i>=0 ? chosen.filter(c=>c!==name) : [...chosen,name])}>
          <i style={{background:colors[i]}}/>{name}
        </button>;
      })}
    </div>
  </>;
}

function ExpandedTrends({history, data, money, selection, onChange}: Pick<Props,'data'|'money'|'selection'|'onChange'> & {history:CategoryHistory}) {
  const [range,setRange] = useState(6);
  const series = trendWindow(history,data.month,range);
  const chosen = selection ?? series.defaults;
  const partial = isPartial(data);
  return <Dialog.Portal>
    <Dialog.Overlay className="ct-overlay"/>
    <Dialog.Content className="ct-dialog ls-home">
      <div className="ls-row">
        <Dialog.Title>Category trends</Dialog.Title>
        <Dialog.Close className="ls-icon" aria-label="Close category trends"><X size={18}/></Dialog.Close>
      </div>
      <div className="ls-row">
        <Dialog.Description>{monthName(series.months[0])} – {monthName(data.month)} · {data.display_currency}</Dialog.Description>
        <div className="ls-view" role="group" aria-label="Trend period">
          {[6,12,0].map(n => <button key={n} aria-pressed={n===range} onClick={()=>setRange(n)}>{n ? n+'M' : 'All'}</button>)}
        </div>
      </div>
      <TrendPlot key={range} series={series} data={data} selected={chosen} format={money} expanded onChange={onChange}/>
      <CategoryChoices names={series.names} chosen={chosen} onChange={onChange}/>
      <p>{partial && 'The dashed segment shows the current month so far. '}Gaps indicate missing records or exchange rates.</p>
    </Dialog.Content>
  </Dialog.Portal>;
}

export function CategoryTrends({data,money,whole,selection,onChange}: Props) {
  const history = useCategoryHistory(data);
  const series = trendWindow(history.data ?? {}, data.month, 6);
  const ready = series.names.length > 0;
  const chosen = selection ?? series.defaults;
  return <section className="ls-card ls-split ct-card">
    <Dialog.Root>
      <div className="ls-row">
        <h2>Category trends</h2>
        <div className="ct-tools">
          {ready && <Popover.Root>
            <Popover.Trigger asChild>
              <button className="ls-icon" title="Select categories" aria-label="Select trend categories">
                <SlidersHorizontal size={16}/>
              </button>
            </Popover.Trigger>
            <Popover.Portal>
              <Popover.Content className="ct-picker ls-home" aria-label="Trend categories" align="end" sideOffset={6} collisionPadding={12}>
                <CategoryChoices chosen={chosen} names={series.names} onChange={onChange}/>
                <Popover.Close className="ls-inline">Done</Popover.Close>
              </Popover.Content>
            </Popover.Portal>
          </Popover.Root>}
          {ready && <Dialog.Trigger className="ls-icon" aria-label="Expand category trends"><ArrowUpRight size={16}/></Dialog.Trigger>}
        </div>
      </div>
      {history.isPending ? <p>Loading category trends…</p> :
        history.isError ? <button className="ls-inline" onClick={()=>history.refetch()}>Retry category history</button> :
        ready ? <TrendPlot key={data.month} series={series} selected={chosen} onChange={onChange} data={data} format={whole}/> :
        <p>No category spending recorded for this period.</p>}
      {ready && history.data && <ExpandedTrends key={'expanded-'+data.month} data={data} history={history.data} money={money} selection={selection} onChange={onChange}/>}
    </Dialog.Root>
  </section>;
}
