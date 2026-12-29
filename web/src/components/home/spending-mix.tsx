import { useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, ArrowUpRight, ChevronRight, SlidersHorizontal, X } from 'lucide-react';
import type { HomeMoney, MonthlyHomeData } from '@/lib/home-api';
import { monthName } from './home-months';
import { CategoryHistory } from './category-charts';
import { pieCategories } from './pie-filter';
import './spending-mix.css';
import './home-dialog.css';

type Props = {
  excluded?: string[];
  onEditCategories?: () => void;
  data: MonthlyHomeData;
  whole: (value: HomeMoney) => string;
  money: (value: HomeMoney) => string;
};

type RingProps = Pick<Props, 'whole' | 'money'> & {
  slices: { id?: string; name: string; spend: number; share: number; color: string }[];
  total: number;
  show: (id?: string, group?: boolean) => void;
  selectedIndex?: number;
};

const radius = 56;

function MixRing({ slices, total, whole, money, show, selectedIndex }: RingProps) {
  const [preview, setPreview] = useState<number>();
  const expanded = selectedIndex !== undefined;
  const active = selectedIndex ?? preview ?? -1;
  const highlighted = slices[active];
  return <div className="ls-ring">
    <svg viewBox="0 0 144 144" role="group" aria-label={'Spending by category, ' + money(total) + ' plotted'}>
      {slices.map((c,i) => {
        const offset = slices.slice(0,i).reduce((sum,s)=>sum+s.share,0);
        const sweep = c.share * 360;
        const gap = slices.length === 1 ? 0 : Math.min(24, c.share * 310);
        // A round cap extends half a stroke beyond the dash. Keep it inside
        // the slice boundary even at the widest point of the hover animation.
        const limit = gap ? 2 * radius * Math.sin(gap * Math.PI / 360) * .9 : 18;
        const label = c.name + ' ' + Math.round(c.share * 100) + '%';
        return <g key={c.id ?? 'group:other'} transform={`rotate(${offset * 360 - 90} 72 72)`} fill="none">
          {/* Reset the width transition if filtering changes this slice's angle. */}
          <circle key={sweep} cx="72" cy="72" r={radius} strokeWidth={Math.min(active === i ? 18 : 15, limit)}
            opacity={active < 0 || active === i ? 1 : .35} stroke={c.color} strokeLinecap="round"
            transform={`rotate(${gap / 2} 72 72)`} pathLength="360" strokeDasharray={`${sweep - gap} 360`}
            aria-hidden="true" pointerEvents="none" />
          {/* The full sector remains interactive, including the gaps between caps. */}
          <circle cx="72" cy="72" r={radius} strokeWidth={18} stroke="transparent"
            pathLength="360" strokeDasharray={`${sweep} 360`}
            role="button" tabIndex={0} aria-label={label} aria-haspopup={expanded ? undefined : 'dialog'}
            onMouseEnter={() => setPreview(i)} onMouseLeave={() => setPreview(undefined)}
            onFocus={() => setPreview(i)} onBlur={() => setPreview(undefined)}
            onKeyDown={event => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                if (!event.repeat) show(c.id, c.id == null);
              }
            }}
            onClick={() => show(c.id, c.id == null)}><title>{label} · {money(c.spend)}</title></circle>
          <circle className="mix-focus" cx="72" cy="72" r="68" pathLength="360" strokeLinecap="round"
            strokeDasharray={`${sweep} 360`} strokeWidth="2" pointerEvents="none" aria-hidden="true"/>
        </g>;
      })}
    </svg>
    <div><b className="ls-num">{highlighted ? whole(highlighted.spend) : money(total)}</b>
      <span>{highlighted ? highlighted.name : 'In chart'}</span>
    </div>
  </div>;
}

export function SpendingMix({data, whole, money, excluded, onEditCategories}: Props) {
  const headingId = useId();
  const tile = useRef<HTMLElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLElement | SVGElement | null>(null);
  const [open, setOpen] = useState(false);
  const [selection, setSelection] = useState<string>();
  const [others, setOthers] = useState(false);
  const { visible, filtered, historyIncludesRent } = pieCategories(data.categories, excluded);
  const available = data.composition !== 'unavailable' && data.summary.spend != null && visible.every(c => c.spend != null);
  const positive = available ? visible.filter(c => (c.spend ?? 0) > 0) : [];
  const refunds = available && visible.some(c => (c.spend ?? 0) < 0);
  const total = positive.reduce((sum, c) => sum + Math.round(c.spend! * 100), 0) / 100;
  const valid = total > 0;
  const empty = data.categories.length > 0 && !visible.length ? 'All categories hidden'
    : !available ? 'No spending breakdown available' : refunds ? 'Net refunds only' : 'No spending this month';
  const rest = positive.length > 4 ? positive.slice(3) : [];
  const entries = rest.length ? [...positive.slice(0,3), {name:'Other categories', id:undefined, spend:rest.reduce((sum,c)=>sum+(c.spend ?? 0),0)}] : positive;
  const colors = ['var(--primary)','var(--mix-blue)','var(--mix-amber)','var(--mix-green)'];
  const slices = entries.map(({ id, name, spend }, i) => ({ id, name, spend: spend!, color: colors[i], share: spend! / total }));
  const category = visible.find(c => c.id === selection);
  const selectedIndex = category ? slices.findIndex(c => c.id === category.id || (c.id == null && rest.includes(category))) : others ? 3 : -1;
  const period = monthName(data.month);

  function show(id?: string, group = false) {
    if (dialog.current?.dataset.state === 'closed') return;
    if (!open) {
      const target = document.activeElement;
      opener.current = (target instanceof HTMLElement || target instanceof SVGElement) && tile.current?.contains(target)
        ? target : tile.current?.querySelector('[aria-label="All spending categories"]') ?? null;
    }
    setSelection(id);
    setOthers(group);
    setOpen(true);
    dialog.current?.querySelectorAll('.mix-content,.mix-detail').forEach(node=>node.scrollTo?.(0,0));
  }

  useLayoutEffect(() => {
    if (!open || !dialog.current) return;
    const node = dialog.current;
    // Only reserve a gutter if opening the native dialog removes a scrollbar.
    node.toggleAttribute('data-gutter', document.documentElement.clientWidth < window.innerWidth);
    if (node.showModal) node.showModal();
    else node.setAttribute('open','');
    return () => {
      node.close?.();
      opener.current?.focus({preventScroll:true});
    };
  },[open]);

  function dismiss() {
    const node = dialog.current;
    if (!node || node.dataset.state === 'closed') return;
    node.dataset.state = 'closed';
    const exit = node.getAnimations?.().find(a => 'animationName' in a && a.animationName === 'home-panel-out');
    const finish = () => { if (dialog.current === node) setOpen(false); };
    if (exit) void exit.finished.then(finish, finish);
    else finish();
  }

  const ringProps = { slices, total, whole, money, show };

  return <section className="ls-card ls-mix" ref={tile}>
    <div className="ls-row"><div><h2>Spending mix</h2><p>{period}</p></div>
      <div className="mix-actions">
        {onEditCategories && <button type="button" className="ls-icon" onClick={onEditCategories}
          title="Edit categories" aria-label="Edit categories" aria-haspopup="dialog"><SlidersHorizontal size={16}/></button>}
        <button type="button" disabled={!visible.length} className="ls-icon" onClick={() => show()}
          aria-haspopup="dialog" aria-label="All spending categories" title="All spending categories"><ArrowUpRight size={16}/></button>
      </div>
    </div>
    {valid ? <MixRing {...ringProps}/> : <p className="mix-empty">{empty}</p>}
    {valid && (filtered || refunds) && <p className="mix-note">
      {[filtered && (excluded == null ? 'Rent excluded' : 'Filtered categories'), refunds && 'Net refunds outside chart'].filter(Boolean).join(' · ')}
    </p>}
    {open && createPortal(<dialog ref={dialog} className="mix-dialog ls-home" data-state="open" aria-labelledby={headingId}
      onCancel={event => {event.preventDefault();dismiss();}}
      onClick={event => {if (event.target === event.currentTarget) dismiss();}}>
      <div className="mix-panel">
        <header className="ls-row"><div><h2 id={headingId}>Spending mix</h2><p>{period} · {valid ? money(total) + ' in chart' : empty}</p></div>
          <button type="button" className="ls-icon" onClick={dismiss} aria-label="Close spending mix"><X size={20}/></button></header>
        <div className="mix-content" data-ring={valid}>
          {valid && <div className="mix-side"><MixRing {...ringProps} selectedIndex={selectedIndex}/></div>}
          <div className="mix-detail">
            {(others || category) && <button type="button" className="mix-back" onClick={() => show()}><ArrowLeft size={16}/> All categories</button>}
            {category ? <section key={category.id}>
              <h3 className="ls-row" aria-live="polite">{category.name}<strong className="ls-num">{money(category.spend)}</strong></h3>
              {valid && category.spend != null && category.spend > 0 && <p>{(100*category.spend/total).toFixed(1)}% of chart</p>}
              {category.spend != null && category.spend < 0 && <p>Net refund · outside chart</p>}
              {category.trend.some(t => t.spend != null) && <details>
                <summary>Spending over time{historyIncludesRent(category.name) && ' (including rent)'}</summary>
                <CategoryHistory category={{ ...category, trend: [...category.trend].sort((a,b) => b.month.localeCompare(a.month)) }}
                  color={colors[selectedIndex] ?? colors[0]} money={money}/>
              </details>}
              <h4>Merchants</h4>
              <dl className="mh-values">{[...category.merchants].sort((a,b)=>(b.spend ?? -Infinity)-(a.spend ?? -Infinity)).map(m=>
                <div key={m.name}><dt>{m.name}</dt><dd>{money(m.spend)}</dd></div>)}</dl>
              {!category.merchants.length && <p>No merchant details available.</p>}
            </section> : <><h3>{others ? 'Other categories' : 'All categories'}</h3>
              {(others ? rest : visible).map(c=><button type="button" className="mix-line" aria-label={c.name + ' ' + money(c.spend)} key={c.id} onClick={()=>show(c.id)}>
                <span>{c.name}</span><b className="ls-num">{money(c.spend)}</b><ChevronRight size={16}/></button>)}</>}
          </div>
        </div>
      </div>
    </dialog>,document.body)}
  </section>;
}
