import { usePersona } from "@/lib/persona";
import { Suspense, useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { CalmSidebar } from '@/components/calm-sidebar';
import { Loading } from '@/components/loading';
import { isBrowserDemo } from '@/lib/browser-demo';

export function AppLayout() {
  const { switching } = usePersona();
  const location = useLocation();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  return <div className="calm-shell">
    <a className="calm-skip" href="#main-content" onClick={isBrowserDemo ? event => { event.preventDefault(); document.getElementById('main-content')?.focus(); } : undefined}>Skip to content</a>
    <CalmSidebar onMobileOpenChange={setMobileMenuOpen} />
    <main id="main-content" tabIndex={-1} className="calm-main" inert={mobileMenuOpen || switching}>
      <div style={{ minWidth: 0, maxWidth: 1200, margin: '0 auto' }}>
        {isBrowserDemo && <p className="mh-notice" style={{ marginBottom: 20 }}>Explore Dom and Abby’s fictional finances. Greyed-out tabs are available in the <a href="https://github.com/IdoCK/HomeFinance/releases/latest/download/HomeFinance.exe">Windows app</a>.</p>}
        <Suspense fallback={<Loading rows={4} />}>
          <div className="fl-page" key={location.pathname}><Outlet /></div>
        </Suspense>
      </div>
    </main>
  </div>;
}
