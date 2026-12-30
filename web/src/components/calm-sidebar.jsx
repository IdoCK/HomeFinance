import { supportsSectionMotion } from "@/lib/section-motion";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { House, CalendarDays, List, ShieldCheck, Layers, Menu, X, Moon, Sun, ChartLine, BarChart3, Target, Repeat, Landmark, CalendarRange, SlidersHorizontal, Settings, BookOpen, Upload } from 'lucide-react';
import { usePersona } from '@/lib/persona';
import { useCurrency } from '@/lib/currency';
import { useTheme } from '@/lib/theme';
import { LockKeyhole, Lightbulb } from 'lucide-react';
import { browserDemoRoutes, isBrowserDemo } from '@/lib/browser-demo';
import { MonthlyChecklist } from './monthly-checklist';
import { BrandLockup } from '@/components/brand-lockup';

const fullDemo = import.meta.env.MODE === 'local-demo';
const tabs = [['/', 'Home', House], ['/transactions', 'Ledger', List], ['/budgets', 'Budgets', SlidersHorizontal], ['/networth', 'Net worth', Landmark]];
const styles = ['Stacked', 'Underline', 'Pills', 'Segmented', 'Outline'];
const groups = [
  { name: 'Review', links: [['/analysis', 'Analysis', BarChart3], ...(fullDemo ? [['/insights', 'Insights', Lightbulb]] : [])] },
  { name: 'Plan', links: [['/plan', 'Plan', CalendarDays], ['/recurring', 'Recurring', Repeat], ['/goals', 'Goals', Target], ['/events', 'Events', CalendarRange]] },
  { name: 'Accounts', links: [['/sources','Sources',Layers], ['/security', 'Financial security', ShieldCheck]] },
  { name: 'Tools', links: [['/settings', 'Settings', Settings], ['/guide', 'Guide', BookOpen], ['/studio', 'Chart Studio', ChartLine]] },
];
export function CalmSidebar({ onMobileOpenChange, reviews }) {
  const route = useLocation().pathname;
  const [open, setOpen] = useState(false);
  const [style, setStyle] = useState(() => {
    const saved = localStorage.getItem('hf-tab-style');
    return styles.includes(saved) ? saved : styles[0];
  });
  const nav = useRef(null);
  useLayoutEffect(() => {
    const bar = nav.current;
    const active = bar.querySelector('.active, [data-active="true"]');
    const align = () => {
      const frame = bar.parentElement;
      const right = frame.getBoundingClientRect().right - trigger.current.getBoundingClientRect().right;
      frame.style.setProperty('--menu-right', Math.max(0, right) + 'px');
      bar.style.setProperty('--x', (active?.offsetLeft ?? 0) + 'px');
      bar.style.setProperty('--w', (active?.offsetWidth ?? 0) + 'px');
    };
    align();
    if (!window.ResizeObserver) return;
    const observer = new ResizeObserver(align);
    observer.observe(bar.parentElement);
    observer.observe(bar);
    for (const item of bar.children) observer.observe(item);
    return () => observer.disconnect();
  });
  const trigger = useRef(null);
  const lastControl = useRef(null);
  const close = useCallback((restoreFocus = true) => {
    setOpen(false);
    onMobileOpenChange(false);
    if (restoreFocus && open) trigger.current?.focus();
  }, [onMobileOpenChange, open]);
  useEffect(() => {
    const media = window.matchMedia?.('(max-width: 640px)');
    const resized = (event) => { if (!event.matches) close(false); };
    media?.addEventListener('change', resized);
    return () => media?.removeEventListener('change', resized);
  }, [close]);
  useEffect(() => {
    if (!open) return;
    const escape = (event) => { if (event.key === 'Escape') { event.preventDefault(); close(); } };
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, [open, close]);
  const { persona, selectedPersona = persona, setPersona, names, personId } = usePersona();
  const [direction, setDirection] = useState('right');
  const choices = [['joint', 'Household'], ['you', names.you], ['spouse', names.spouse]];
  const choose = (button, index) => {
    const key = choices[index][0];
    if (selectedPersona === key) return;
    const rail = button.parentElement;
    let movingRight = index > choices.findIndex(([id]) => id === selectedPersona);
    // When retargeting mid-stretch, the thumb can still be on the other
    // side of the new destination. Use its live center in that case.
    if (rail.getAnimations?.({ subtree: true }).length) {
      const thumb = getComputedStyle(rail, '::before');
      movingRight = button.offsetLeft + button.offsetWidth / 2 >
        parseFloat(thumb.left) + parseFloat(thumb.width) / 2;
    }
    setDirection(movingRight ? 'right' : 'left');
    setPersona(key);
  };
  const moveSelection = (event, index) => {
    const offsets = { ArrowLeft: -1, ArrowRight: 1, Home: -index, End: choices.length - 1 - index };
    if (!Object.hasOwn(offsets, event.key)) return;
    event.preventDefault();
    const next = (index + offsets[event.key] + choices.length) % choices.length;
    const target = event.currentTarget.parentElement.querySelectorAll('button')[next];
    target.focus({ preventScroll: true });
    target.click();
  };
  const { currency, setCurrency } = useCurrency();
  const { theme, toggle } = useTheme();
  const link = ([to, label, Icon]) => {
    const content = <><Icon size={20} strokeWidth={1.85} aria-hidden />{label}{to === '/transactions' && reviews > 0 && <span aria-hidden className="ls-badge warn">{reviews}</span>}</>;
    if (to === '/import' && selectedPersona === 'joint') return <span key={to} role="link" aria-disabled="true" title="Select a person to import statements">{content}</span>;
    if (isBrowserDemo && !browserDemoRoutes.has(to)) return <span key={to} role="link" aria-disabled="true" title="Available in the Windows app">{content}</span>;
    return <NavLink viewTransition={supportsSectionMotion()} key={to} to={to} end={to === '/'} onClick={() => close()}>{content}</NavLink>;
  };
  return <header className="ls-bar" data-member={selectedPersona} onBlur={event => {
    if (open && event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) close(false);
  }}>
    <div className="ls-inner">
      <div className="ls-identity">
        <NavLink to="/" aria-label="HomeFinance home" onClick={() => close()}><BrandLockup /></NavLink>
        <span className="ls-badge good"><LockKeyhole size={13} />{isBrowserDemo || fullDemo ? 'Demo' : 'On device'}</span>
      </div>
      <nav ref={nav} data-style={style} className="ls-tabs" aria-label="Main navigation">
        {tabs.map(link)}
        {link(['/import', 'Import', Upload])}
        <MonthlyChecklist key={selectedPersona} owner={personId} name={names[selectedPersona]}
          disabled={selectedPersona === 'joint' || persona !== selectedPersona || isBrowserDemo || !personId}
          onOpen={() => close(false)} />
        <button className="ls-menu" data-active={groups.some(g=>g.links.some(([to])=>to===route))} ref={trigger} aria-label={open ? 'Close navigation' : 'Open navigation'} aria-expanded={open}
          aria-controls="ls-tools" onClick={() => { setOpen(!open); onMobileOpenChange(!open && Boolean(window.matchMedia?.('(max-width: 640px)').matches)); }}
          onKeyDown={event => { if (open && event.key === 'Tab' && event.shiftKey) { event.preventDefault(); lastControl.current?.focus(); } }}>
          {open ? <X size={21}/> : <Menu size={21}/>}
        </button>
      </nav>
      {open && <div className="ls-dismiss" onClick={() => close()} />}
        <div id="ls-tools" className="ls-tools" data-open={open} inert={!open} aria-hidden={!open}>
          <nav aria-label="More tools">{groups.map(group => <div key={group.name}><h2>{group.name}</h2>{group.links.map(link)}</div>)}</nav>
          <label>Tab style
            <select value={style} onChange={event => {
              setStyle(event.target.value);
              localStorage.setItem('hf-tab-style', event.target.value);
            }}>
              {styles.map(name => <option key={name}>{name}</option>)}
            </select>
          </label>
          <label>Display currency<select aria-label="Display currency" value={currency} onChange={event => setCurrency(event.target.value)}>
            <option value="USD">USD ($)</option><option value="ILS">ILS (&#8362;)</option>
          </select></label>
          <button ref={lastControl} onKeyDown={event => { if (event.key === 'Tab' && !event.shiftKey) { event.preventDefault(); trigger.current?.focus(); } }} onClick={toggle}>
            {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}{theme === 'dark' ? 'Light appearance' : 'Dark appearance'}
          </button>
          {isBrowserDemo && <a href="https://github.com/IdoCK/HomeFinance/releases/latest/download/HomeFinance.exe">Get the Windows app</a>}
        </div>
      <div className="ls-actions">
        <div className="persona-rail" role="group" aria-label="Household view" data-direction={direction}>
          {choices.map(([key, label], index) => <button key={key} data-persona-choice={key} title={label}
            aria-pressed={selectedPersona === key} onKeyDown={event => moveSelection(event, index)}
            onClick={event => choose(event.currentTarget, index)}><span>{label}</span></button>)}
        </div>
      </div>
    </div>
  </header>;
}
