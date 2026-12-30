import { useLayoutEffect, useRef, useState } from 'react';
import { Dialog } from 'radix-ui';
import { toast } from 'sonner';
import { ChartColumn, ChartLine, ChartPie, ChartBar, ListChecks, Plus, Trash2, X } from 'lucide-react';
import { MovableBlock } from './movable-block';
import { moveBlock } from './use-dashboard-changes';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { isBrowserDemo } from '@/lib/browser-demo';
import type { MonthlyHomeData } from '@/lib/home-api';
import { cards, labels, initialLayout, layoutKey, saveLayout, widgetLabel, widgetKey,
  type Layout, type SavedLayout, type Headline, type Widget, type Metric } from './dashboard-layout';
import { defaultExcluded, RENT_KEY } from './pie-filter';
import { useCategoryHistory } from './use-category-history';
import './home-dialog.css';

type Props = { saved: SavedLayout; data: MonthlyHomeData; label: string; pie: boolean; close: ()=>void };
const metrics: Metric[] = ['spend','income','net','rate','category'];
function toggle<T>(items:T[], item:T) {
  return items.includes(item) ? items.filter(v=>v!==item) : [...items,item];
}
export function DashboardEditor({saved, data, label, pie, close}:Props) {
  const client = useQueryClient();
  const [open, setOpen] = useState(true);
  const opener = useRef<HTMLElement | null>(null);
  const personId = data.person_id ?? undefined;
  const [draft,set] = useState<Layout>(saved.layout ?? initialLayout);
  const [showPie, setShowPie] = useState(pie);
  const [metric, setMetric] = useState<Metric>('spend');
  const [category, setCategory] = useState('');
  const [chart,setChart] = useState<'line'|'bar'>('bar');
  const history = useCategoryHistory(data);
  const names = [...new Set([...data.categories.map(c=>c.name),
    ...Object.values(history.data ?? {}).flatMap(m=>Object.keys(m.full ?? {})),
    ...(draft.excluded ?? []).filter(c=>c!==RENT_KEY),
  ])].sort((a,b)=>a.localeCompare(b));
  const excluded = draft.excluded ?? defaultExcluded(names);
  const {widgets, headlines} = draft;
  const add = (widget:Widget) => set({...draft, widgets:[...widgets,widget]});
  const grid = useRef<HTMLDivElement>(null);
  const [announcement, announce] = useState('');
  useLayoutEffect(() => {
    // Clear the drag preview once the draft order takes over.
    grid.current?.querySelectorAll<HTMLElement>(':scope > [data-block]').forEach(card => card.style.removeProperty('order'));
  }, [widgets]);
  const move = (from:number, to:number) => {
    set(moveBlock(draft,from,to));
    announce(widgetLabel(widgets[from]) + ' moved to position ' + (to+1));
  };
  const remove = (index:number) => {
    set({...draft,widgets:widgets.filter((_,i)=>i!==index)});
    announce(widgetLabel(widgets[index]) + ' removed');
    const handles = grid.current?.querySelectorAll<HTMLButtonElement>('.db-grip');
    (handles?.[index+1] ?? handles?.[index-1])?.focus({preventScroll:true});
  };
  const save = useMutation({
    mutationFn:()=>saveLayout(personId,{revision:saved.revision,layout:draft}),
    onSuccess:result=>{
      client.setQueryData(layoutKey(personId),result);
      toast.success(isBrowserDemo ? 'Demo layout updated' : 'Dashboard saved', {id:'dashboard'});
      setOpen(false);
    },
    onError:()=>{void client.invalidateQueries({queryKey:layoutKey(personId)});},
  });
  const hasMix = widgets.some(w=>w.kind==='mix');
  const chosen = category || names[0];
  const empty = !headlines.length && !widgets.length;
  return <Dialog.Root open={open} onOpenChange={next=>{if (!save.isPending) setOpen(next);}}>
    <Dialog.Portal><Dialog.Overlay className="dash-shade"/>
      <Dialog.Content className="dash-edit"
        onEscapeKeyDown={event => { if (grid.current?.hasAttribute('data-dragging')) event.preventDefault(); }} aria-describedby={undefined}
        onOpenAutoFocus={()=>{
          if (document.activeElement instanceof HTMLElement) opener.current = document.activeElement;
        }}
        onCloseAutoFocus={event=>{
          // The parent conditionally mounts the editor. Let Radix finish the exit first.
          event.preventDefault();
          if (!open) {
            opener.current?.focus({preventScroll:true});
            close();
          }
        }}>
        <header><div><Dialog.Title>{showPie ? 'Spending categories' : 'Edit dashboard'}</Dialog.Title>
          <p>{label} &middot; {isBrowserDemo ? 'Preview only' : 'All months'}</p></div>
          <Dialog.Close disabled={save.isPending} aria-label="Close editor"><X size={19}/></Dialog.Close></header>
        <div className="dash-body" inert={save.isPending}>
        {showPie ? <>
          <p>Choose what appears in the pie. Spending totals and other charts stay unchanged.</p>
          <div className="dash-buttons"><button onClick={()=>set({...draft,excluded:[]})}>Show all</button>
            <button onClick={()=>set({...draft,excluded:null})}>Exclude rent by default</button></div>
          <div className="dash-checks">
            {[RENT_KEY,...names].map(name=><label key={name}>
              <input type="checkbox" checked={!excluded.includes(name)}
                onChange={()=>set({...draft,excluded:toggle(excluded,name)})}/>
              {name===RENT_KEY ? 'Rent within housing' : name}
            </label>)}
          </div>
          {history.isError && <p role="status">Only current and previously saved categories are available.</p>}
          <button onClick={()=>setShowPie(false)}>Back to dashboard settings</button>
        </> : <>
          <h3>Headline metrics <small>{headlines.length} / 4</small></h3>
          <div className="dash-checks">{(Object.keys(labels) as Headline[]).map(id=>
            <label key={id}><input type="checkbox" checked={headlines.includes(id)}
              disabled={headlines.length>=4 && !headlines.includes(id)}
              onChange={()=>set({...draft,headlines:toggle(headlines,id)})}/>{labels[id]}</label>)}</div>
          <h3>Dashboard layout <small>{widgets.length} / 16</small></h3>
          <span className="sr-only" role="status">{announcement}</span>
          {widgets.length > 0 && <div ref={grid} className="db-grid dash-preview" role="group" aria-label="Dashboard layout">
            {widgets.map((w,i)=>{
              const name = widgetLabel(w);
              const kind = w.kind === 'metric' ? w.chart : w.kind;
              const Icon = { mix: ChartPie, changes: ChartBar, trends: ChartLine,
                history: ChartColumn, review: ListChecks, bar: ChartColumn, line: ChartLine }[kind];
              const hidden = w.kind==='review' && !data.review_count;
              return <MovableBlock key={widgetKey(widgets,i)} id={i} label={name} disabled={widgets.length===1}
                move={move} review={w.kind==='review'} preview={<>
                  <Icon className="dash-graph" size={26} strokeWidth={1.65} aria-hidden/>
                  <span>{name}{w.kind==='metric' && <small>{w.chart==='bar'?'Bars':'Line'}</small>}
                    {hidden && <small>Hidden this month</small>}</span>
                </>}>
                {w.kind==='mix' && <button className="dash-categories" onClick={()=>setShowPie(true)}>Categories</button>}
                <button className="dash-delete" aria-label={'Remove '+name} title={'Remove '+name} onClick={()=>remove(i)}>
                  <Trash2 size={16} aria-hidden/>
                </button>
              </MovableBlock>;
            })}
          </div>}
          <div className="dash-buttons">{(Object.keys(cards) as (keyof typeof cards)[]).filter(k=>!widgets.some(w=>w.kind===k)).map(kind=>
            <button key={kind} disabled={widgets.length>=16} onClick={()=>add({kind})}><Plus size={14}/>{cards[kind]}</button>)}</div>
          <h3>Add a chart</h3>
          <div className="dash-buttons">
            <select aria-label="Chart metric" value={metric} onChange={e=>setMetric(e.target.value as Metric)}>
              {metrics.map(m=><option key={m} value={m}>{m==='category'?'One category':labels[m]}</option>)}
            </select>
            {metric==='category' && <select aria-label="Spending category" value={chosen ?? ''} onChange={e=>setCategory(e.target.value)}>
              {names.map(n=><option key={n}>{n}</option>)}</select>}
            <select aria-label="Chart style" value={chart} onChange={e=>setChart(e.target.value as typeof chart)}>
              <option value="bar">Bars</option><option value="line">Line</option></select>
            <button disabled={widgets.length>=16 || (metric==='category' && !chosen)}
              onClick={()=>add({kind:'metric',metric,chart,...(metric==='category'?{category:chosen}:{})})}><Plus size={15}/>Add chart</button>
          </div>
          {widgets.length>=16 && <p>Remove a block to add another.</p>}
          <button onClick={()=>set(initialLayout)}>Restore defaults</button>
        </>}
        </div>
        {empty && <p role="alert">Keep at least one metric or block.</p>}
        {save.error && <p role="alert">{save.error.message || 'Unable to save. Please retry.'}</p>}
        <footer><Dialog.Close disabled={save.isPending}>Cancel</Dialog.Close>
          <button className="dash-save" disabled={!open || save.isPending || empty || (showPie && !hasMix)}
            onClick={()=>save.mutate()}>{save.isPending?'Saving…':isBrowserDemo?'Apply preview':'Save dashboard'}</button></footer>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
