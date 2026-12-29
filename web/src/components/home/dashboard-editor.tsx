import { useRef, useState } from 'react';
import { Dialog } from 'radix-ui';
import { ArrowDown, ArrowUp, Plus, X } from 'lucide-react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { isBrowserDemo } from '@/lib/browser-demo';
import type { MonthlyHomeData } from '@/lib/home-api';
import { cards, labels, initialLayout, layoutKey, saveLayout, widgetLabel,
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
  const move = (index:number, offset:number) => {
    const updated = [...widgets];
    updated.splice(index+offset,0,...updated.splice(index,1));
    set({...draft,widgets:updated});
  };
  const save = useMutation({
    mutationFn:()=>saveLayout(personId,{revision:saved.revision,layout:draft}),
    onSuccess:result=>{client.setQueryData(layoutKey(personId),result); setOpen(false);},
    onError:()=>{void client.invalidateQueries({queryKey:layoutKey(personId)});},
  });
  const hasMix = widgets.some(w=>w.kind==='mix');
  const chosen = category || names[0];
  const empty = !headlines.length && !widgets.length;
  return <Dialog.Root open={open} onOpenChange={next=>{if (!save.isPending) setOpen(next);}}>
    <Dialog.Portal><Dialog.Overlay className="dash-shade"/>
      <Dialog.Content className="dash-edit" aria-describedby={undefined}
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
          <h3>Blocks</h3>
          <ol>{widgets.map((w,i)=>{
            const name=widgetLabel(w);
            return <li key={i}><span>{name}{w.kind==='metric' && <small> / {w.chart}</small>}</span>
              {w.kind==='mix' && <button onClick={()=>setShowPie(true)}>Categories</button>}
              <button disabled={!i} aria-label={'Move '+name+' up'} onClick={()=>move(i,-1)}><ArrowUp size={16}/></button>
              <button disabled={i===widgets.length-1} aria-label={'Move '+name+' down'} onClick={()=>move(i,1)}><ArrowDown size={16}/></button>
              <button aria-label={'Remove '+name} onClick={()=>set({...draft,widgets:widgets.filter((_,j)=>i!==j)})}><X size={16}/></button>
            </li>;
          })}</ol>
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
