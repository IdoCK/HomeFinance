import { ViewState } from '@/lib/view-state';
import { Suspense, useLayoutEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation, useMatch, useNavigationType } from 'react-router-dom';
import { usePersona } from '@/lib/persona';
import { CalmSidebar } from '@/components/calm-sidebar';
import { Loading } from '@/components/loading';
import { isBrowserDemo } from '@/lib/browser-demo';

function PersonalImport({ children }) {
  const { persona, selectedPersona = persona } = usePersona();
  const personal = persona !== 'joint' && selectedPersona !== 'joint';
  const [started, setStarted] = useState(false);
  useLayoutEffect(() => {
    if (personal) setStarted(true);
  }, [personal]);

  // Defer the first mount, then keep files and preview edits across view changes.
  return <>
    {!personal && <section className="calm-page">
      <h1>Choose a person</h1>
      <p>Select a personal view above to import statements.</p>
    </section>}
    {(personal || started) && <div hidden={!personal} inert={!personal}>{children}</div>}
  </>;
}

export function AppLayout() {
  const importRoute = useMatch('/import');
  const { switching } = usePersona();
  const [reviews, setReviews] = useState(0);
  const location = useLocation();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [views] = useState(() => new Map());
  const main = useRef(null);
  const navigation = useNavigationType();
  useLayoutEffect(() => {
    const original = window.history.scrollRestoration;
    window.history.scrollRestoration = 'manual';
    return () => { window.history.scrollRestoration = original; };
  }, []);
  useLayoutEffect(() => {
    const key = 'scroll:' + location.key;
    const panel = main.current;
    const save = () => views.set(key, panel.scrollTop);
    const y = navigation === 'POP' ? views.get(key) ?? 0 : 0;
    const reset = () => { panel.scrollTop = y; };
    panel.addEventListener('scroll', save, {passive:true});
    reset();
    const observer = y && window.ResizeObserver ? new ResizeObserver(() => {
      reset();
      if (Math.abs(panel.scrollTop-y)<2) observer.disconnect();
    }) : null;
    if (observer) observer.observe(panel.firstElementChild);
    const timer = setTimeout(() => observer?.disconnect(), 1400);
    return () => {
      panel.removeEventListener('scroll', save);
      observer?.disconnect();
      clearTimeout(timer);
    };
  }, [location.key,navigation,views]);
  const outlet = <Outlet context={setReviews} />;
  return <ViewState.Provider value={views}><div className="calm-shell">
    <a className="calm-skip" href="#main-content" onClick={isBrowserDemo ? event => { event.preventDefault(); document.getElementById('main-content')?.focus(); } : undefined}>Skip to content</a>
    <CalmSidebar reviews={location.pathname === "/" ? reviews : 0} onMobileOpenChange={setMobileMenuOpen} />
    <main ref={main} id="main-content" tabIndex={-1} className="calm-main" inert={mobileMenuOpen || switching}>
      <div style={{ minWidth: 0, maxWidth: 1280, margin: '0 auto' }}>

        {!isBrowserDemo && ['/budgets','/plan','/recurring','/goals','/security'].includes(location.pathname) &&
          <nav aria-label="Planning" className="planning-nav">{[['/plan','Monthly plan'],['/budgets','Budgets'],['/recurring','Recurring'],['/goals','Goals'],['/security','Cash & reserves']].map(([path,name])=><NavLink key={path} to={path}>{name}</NavLink>)}</nav>}
        <Suspense fallback={<Loading rows={4} />}>
          <div className="fl-page" key={location.pathname}>
            {importRoute && !isBrowserDemo ? <PersonalImport>{outlet}</PersonalImport> : outlet}
          </div>
        </Suspense>
      </div>
    </main>
  </div></ViewState.Provider>;
}
