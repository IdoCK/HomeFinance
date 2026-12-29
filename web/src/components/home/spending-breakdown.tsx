import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ChevronRight } from 'lucide-react';
import { Count } from '@/components/period-motion';
import { DonutChart } from '@/components/charts/r-donut-chart';
import { monthLabel } from '@/components/charts/chart-kit';
import type { HomeMoney, MonthlyHomeData } from '@/lib/home-api';
import { CategoryHistory, SignedCategories } from './category-charts';
import { monthName } from './home-months';

type Props = {
  data: MonthlyHomeData;
  money: (value: HomeMoney) => string;
  color: (id: string) => string;
  scope: string;
  initialCategory?: string;
};

export function SpendingBreakdown({ data, money, color, scope, initialCategory }: Props) {
  const [detail, setDetail] = useState<{ id: string; open: boolean } | undefined>(initialCategory ? { id: initialCategory, open: true } : undefined);
  const heading = useRef<HTMLHeadingElement>(null);
  const category = data.categories.find(c => c.id === detail?.id);
  const open = Boolean(detail?.open && category);
  const donut = data.composition === 'composition' && data.categories.some(c => (c.spend ?? 0) > 0);
  const merchants = [...(category?.merchants ?? [])].sort((a, b) =>
    (b.spend ?? -Infinity) - (a.spend ?? -Infinity) || a.name.localeCompare(b.name));

  useEffect(() => {
    if (open) heading.current?.focus({ preventScroll: true });
  }, [open, category?.id]);

  const explore = (id: string) => setDetail({ id, open: true });
  const close = () => {
    if (!category) return;
    setDetail({ id: category.id, open: false });
    requestAnimationFrame(() => document.getElementById('mh-explore-' + category.id)?.focus({ preventScroll: true }));
  };

  return <div className="mh-breakdown" data-open={open} data-donut={donut}
    onKeyDown={event => { if (open && event.key === 'Escape') close(); }}>
    <div className={donut ? 'mh-ring' : 'mh-signed'} inert={open}>
      {donut ? <DonutChart showLegend={false} onSelect={explore} selected={open ? category?.name : undefined}
        slices={data.categories.map(c => ({ name: c.name, value: c.spend ?? 0, color: color(c.id) }))}
        height={256} ariaLabel={'Spending by category, ' + monthName(data.month)} valueFormat={money} />
        : data.composition === 'signed' ? <SignedCategories categories={data.categories} color={color} money={money} />
        : <p className="mh-note">A spending breakdown needs a positive total and available conversion rates.</p>}
    </div>
    <ul className="mh-category-list" inert={open}>
      {data.categories.map(c => <li key={c.id}>
        <button id={'mh-explore-' + c.id} aria-label={'Explore ' + c.name} aria-expanded={open && category?.id === c.id}
          onClick={() => explore(c.id)}>
          <span className="mh-category-name"><i style={{ background: color(c.id) }} aria-hidden />{c.name}</span>
          <strong>{c.spend == null ? money(null) : <Count value={c.spend} format={money} />}</strong>
          <ChevronRight size={16} aria-hidden />
        </button>
      </li>)}
    </ul>
    <section className="mh-focus" inert={!open} aria-hidden={!open} aria-labelledby="mh-detail-title">
      {category && <>
        <div className="mh-focus-head">
          <div>
            <h3 id="mh-detail-title" tabIndex={-1} ref={heading}>{category.name}</h3>
            <p className="mh-note"><strong>{money(category.spend)}</strong>
              {donut && category.spend != null && data.summary.spend != null && data.summary.spend > 0 &&
                ' · ' + (100 * category.spend / data.summary.spend).toFixed(1) + '% of spending'}
              {' · ' + scope}</p>
          </div>
          <button className="mh-button mh-secondary" onClick={close} aria-label="Back to categories">
            <ArrowLeft size={16} aria-hidden /><span>Back to categories</span>
          </button>
        </div>
        <div className="mh-focus-body">
          <div>
            <h4>Recent category values</h4>
            <CategoryHistory category={category} color={color(category.id)} money={money} />
            <details><summary>Monthly amounts</summary>
              <dl className="mh-values">{[...category.trend].reverse().map(point =>
                <div key={point.month}><dt>{monthLabel(point.month)}</dt><dd>{money(point.spend)}</dd></div>)}</dl>
            </details>
          </div>
          <div>
            <h4>Merchants · purchases minus refunds</h4>
            <dl className="mh-values">{merchants.map(merchant =>
              <div key={merchant.name}><dt>{merchant.name}</dt><dd>{money(merchant.spend)}</dd></div>)}</dl>
          </div>
        </div>
      </>}
    </section>
  </div>;
}
