import { supportsSectionMotion } from "@/lib/section-motion";
import { useCallback, useEffect, useRef, useState } from 'react';
import { NavLink } from 'react-router-dom';
import { House, CalendarDays, List, ShieldCheck, Layers, Menu, X, Moon, Sun, ChartLine, BarChart3, Target, Repeat, Landmark, CalendarRange, SlidersHorizontal, Sparkles, Settings, BookOpen, Upload } from 'lucide-react';
import { usePersona } from '@/lib/persona';
import { useCurrency } from '@/lib/currency';
import { useTheme } from '@/lib/theme';
import { cn } from '@/lib/utils';
import { browserDemoRoutes, isBrowserDemo } from '@/lib/browser-demo';
import { BrandLockup } from '@/components/brand-lockup';

const groups = [
  { name: 'Review', links: [['/', 'Home', House], ['/analysis', 'Analysis', BarChart3], ['/trends', 'Trends', ChartLine], ['/transactions', 'Transactions', List]] },
  { name: 'Plan', links: [['/plan', 'Plan', CalendarDays], ['/budgets', 'Category budgets', SlidersHorizontal], ['/recurring', 'Recurring', Repeat], ['/goals', 'Goals', Target], ['/events', 'Events', CalendarRange]] },
  { name: 'Wealth', links: [['/networth', 'Net worth', Landmark], ['/security', 'Financial Security', ShieldCheck]] },
  { name: 'Tools', links: [['/sources', 'Sources', Layers], ['/import', 'Import statements', Upload], ['/studio', 'Studio', ChartLine], ['/insights', 'AI insights', Sparkles], ['/settings', 'Settings', Settings], ['/guide', 'Guide', BookOpen]] },
];
export function CalmSidebar({ onMobileOpenChange }) {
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
  return <>
    <div className="calm-mobile-header" data-menu-persona={selectedPersona}>
      <NavLink viewTransition={supportsSectionMotion()} to="/" tabIndex={open ? -1 : undefined} onClick={() => close()} aria-label="HomeFinance home"><BrandLockup /></NavLink>
      <button ref={trigger} onKeyDown={(event) => { if (open && event.key === 'Tab' && event.shiftKey) { event.preventDefault(); lastControl.current?.focus(); } }} aria-label={open ? 'Close navigation' : 'Open navigation'} aria-expanded={open} aria-controls="calm-navigation" onClick={() => { const next = !open; setOpen(next); onMobileOpenChange(next && Boolean(window.matchMedia?.('(max-width: 640px)').matches)); }}>{open ? <X aria-hidden /> : <Menu aria-hidden />}</button>
    </div>
    <aside id="calm-navigation" data-menu-persona={selectedPersona} className={cn('calm-sidebar', open && 'is-open')}>
      <NavLink viewTransition={supportsSectionMotion()} className="calm-brand" to="/" onClick={() => close()} aria-label="HomeFinance home"><BrandLockup /></NavLink>
      <fieldset className="finance-person-selector">
        <legend className="sr-only">Household view</legend>
        <div className="persona-rail" data-direction={direction}>
          {choices.map(([key, label], index) => (
            <button key={key} type="button" data-persona-choice={key} title={label}
              aria-pressed={selectedPersona === key}
              onKeyDown={event => moveSelection(event, index)}
              onClick={event => choose(event.currentTarget, index)}>
              {label}
            </button>
          ))}
        </div>
      </fieldset>
      <div className="calm-sidebar-scroll">
        <nav aria-label="Main navigation" className="calm-main-nav">{groups.map((group) => <div className="finance-nav-group" key={group.name}>
          <h2>{group.name}</h2>
          {group.links.map(([to, label, Icon]) => {
            const content = <><Icon size={17} strokeWidth={1.7} aria-hidden /><span>{label}</span></>;
            if (isBrowserDemo && !browserDemoRoutes.has(to)) {
              return <span key={to} role="link" aria-disabled="true" className="calm-nav-link" title="Available in the Windows app">{content}</span>;
            }
            return <NavLink viewTransition={supportsSectionMotion()} key={to} to={to} end={to === '/'} onClick={() => close()} className={({ isActive }) => cn('calm-nav-link', isActive && 'active')}>{content}</NavLink>;
          })}
        </div>)}</nav>
        <div className="calm-sidebar-bottom">
          <label>Display currency<select aria-label="Display currency" value={currency} onChange={(e) => setCurrency(e.target.value)}><option value="USD">USD · $</option><option value="ILS">ILS · ₪</option></select></label>
          <button ref={lastControl} onKeyDown={(event) => { if (open && event.key === 'Tab' && !event.shiftKey) { event.preventDefault(); trigger.current?.focus(); } }} className="calm-theme-toggle" onClick={toggle}>{theme === 'dark' ? <Sun size={16} aria-hidden /> : <Moon size={16} aria-hidden />}{theme === 'dark' ? 'Light appearance' : 'Dark appearance'}</button>
        </div>
      </div>
    </aside>
  </>;
}
