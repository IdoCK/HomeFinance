import { supportsSectionMotion } from "@/lib/section-motion";
import { useCallback, useEffect, useRef, useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { House, CalendarDays, List, ShieldCheck, Layers, Menu, X, Moon, Sun, ChartLine, BarChart3, Target, Repeat, Landmark, CalendarRange, SlidersHorizontal, Settings, BookOpen, Upload } from 'lucide-react';
import { usePersona } from '@/lib/persona';
import { useCurrency } from '@/lib/currency';
import { useTheme } from '@/lib/theme';
import { LockKeyhole } from 'lucide-react';
import { browserDemoRoutes, isBrowserDemo } from '@/lib/browser-demo';
import { BrandLockup } from '@/components/brand-lockup';

const tabs = [['/', 'Home', House], ['/transactions', 'Ledger', List], ['/budgets', 'Budgets', SlidersHorizontal], ['/networth', 'Net worth', Landmark]];
const groups = [
  { name: 'Review', links: [['/analysis', 'Analysis', BarChart3]] },
  { name: 'Plan', links: [['/plan', 'Plan', CalendarDays], ['/recurring', 'Recurring', Repeat], ['/goals', 'Goals', Target], ['/events', 'Events', CalendarRange]] },
  { name: 'Accounts', links: [['/sources','Sources',Layers], ['/security', 'Financial security', ShieldCheck]] },
  { name: 'Tools', links: [['/settings', 'Settings', Settings], ['/guide', 'Guide', BookOpen], ['/studio', 'Chart Studio', ChartLine]] },
];
export function CalmSidebar({ onMobileOpenChange, reviews }) {
  const route = useLocation().pathname;
  const [open, setOpen] = useState(false);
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
  const { persona, selectedPersona = persona, setPersona, names } = usePersona();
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
    const content = <><Icon size={15} aria-hidden />{label}{to === '/transactions' && reviews > 0 && <span aria-hidden className="ls-badge warn">{reviews}</span>}</>;
    if (isBrowserDemo && !browserDemoRoutes.has(to)) return <span key={to} role="link" aria-disabled="true" title="Available in the Windows app">{content}</span>;
    return <NavLink viewTransition={supportsSectionMotion()} key={to} to={to} end={to === '/'} onClick={() => close()}>{content}</NavLink>;
  };
  return <header className="ls-bar" data-member={selectedPersona} onBlur={event => {
    if (open && event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) close(false);
  }}>
    <div className="ls-inner">
      <div className="ls-identity">
        <NavLink to="/" aria-label="HomeFinance home" onClick={() => close()}><BrandLockup /></NavLink>
        <span className="ls-badge good"><LockKeyhole size={13} />{isBrowserDemo ? 'Demo' : 'On device'}</span>
      </div>
      <nav className="ls-tabs" aria-label="Main navigation">
        {tabs.map(link)}
        {selectedPersona !== 'joint' && link(['/import', 'Import', Upload])}
        <button className="ls-menu" data-active={groups.some(g=>g.links.some(([to])=>to===route))} ref={trigger} aria-label={open ? 'Close navigation' : 'Open navigation'} aria-expanded={open}
          aria-controls="ls-tools" onClick={() => { setOpen(!open); onMobileOpenChange(!open && Boolean(window.matchMedia?.('(max-width: 640px)').matches)); }}
          onKeyDown={event => { if (open && event.key === 'Tab' && event.shiftKey) { event.preventDefault(); lastControl.current?.focus(); } }}>
          {open ? <X size={18}/> : <Menu size={18}/>}
        </button>
      </nav>
      {open && <>
        <div className="ls-dismiss" onClick={() => close()} />
        <div id="ls-tools" className="ls-tools">
          <nav aria-label="More tools">{groups.map(group => <div key={group.name}><h2>{group.name}</h2>{group.links.map(link)}</div>)}</nav>
          <label>Display currency<select aria-label="Display currency" value={currency} onChange={event => setCurrency(event.target.value)}>
            <option value="USD">USD · $</option><option value="ILS">ILS · ₪</option>
          </select></label>
          <button ref={lastControl} onKeyDown={event => { if (event.key === 'Tab' && !event.shiftKey) { event.preventDefault(); trigger.current?.focus(); } }} onClick={toggle}>
            {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}{theme === 'dark' ? 'Light appearance' : 'Dark appearance'}
          </button>
          {isBrowserDemo && <a href="https://github.com/IdoCK/HomeFinance/releases/latest/download/HomeFinance.exe">Get the Windows app</a>}
        </div>
      </>}
      <div className="ls-actions">
        <div className="persona-rail" role="group" aria-label="Household view" data-direction={direction}>
          {choices.map(([key, label], index) => <button key={key} data-persona-choice={key} title={label}
            aria-pressed={selectedPersona === key} onKeyDown={event => moveSelection(event, index)}
            onClick={event => choose(event.currentTarget, index)}>{label}</button>)}
        </div>
      </div>
    </div>
  </header>;
}
