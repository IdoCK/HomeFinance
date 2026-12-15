import { useChartMotion, matchMonth } from '../charts/chart-motion';
import { Bar, CartesianGrid, Cell, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { LedgerTooltip, monthLabel, zeroBaselineDomain } from '@/components/charts/chart-kit';
import type { HomePeriod } from '@/lib/home-api';

export function MonthlyComparison({ series, currency, money, selectedMonth, onSelect }: { series: HomePeriod[]; currency: string; money: (value: number) => string; selectedMonth: string; onSelect: (month: string) => void }) {
  const chartMotion = useChartMotion();
  const numbers = series.flatMap(p => [p.income, p.spend, p.plan]).filter((v): v is number => v != null);
  const domain = zeroBaselineDomain(numbers);
  if (!numbers.length) return <p className="mh-note">Recorded monthly values will appear here after you import activity.</p>;
  return <div className="mh-comparison-chart">
    <ResponsiveContainer width="100%" height={264}>
      <ComposedChart data={series} margin={{ top: 12, right: 12, bottom: 8, left: 8 }} accessibilityLayer aria-label={`Monthly income, spending and available plan, in ${currency}; selected ${monthLabel(selectedMonth)}`} onClick={state => { if (typeof state.activeLabel === 'string') onSelect(state.activeLabel); }}>
        <CartesianGrid vertical={false} stroke="var(--fl-line)" />
        <XAxis dataKey="month" tickFormatter={m => monthLabel(m).split(' ')[0]} tickLine={false} axisLine={false} tick={{ fill: 'var(--fl-muted)', fontSize: 12 }} />
        <YAxis domain={domain[0] === domain[1] ? [0, 1] : domain} width={72} tickFormatter={v => new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(v)} tickLine={false} axisLine={false} tick={{ fill: 'var(--fl-muted)', fontSize: 11 }} />
        <ReferenceLine y={0} stroke="var(--fl-muted)" />
        <Tooltip content={<LedgerTooltip valueFormat={money} />} />
        <Bar name="Recorded income" dataKey="income" fill="var(--pos)" radius={[3, 3, 0, 0]} {...chartMotion} animationMatchBy={matchMonth}>{series.map(point => <Cell className={(point.income ?? 0) < 0 ? "reverse" : undefined} key={point.month} stroke={point.month === selectedMonth ? 'var(--fl-ink)' : undefined} strokeWidth={point.month === selectedMonth ? 2 : 0} />)}</Bar>
        <Bar name="Actual spending" dataKey="spend" fill="var(--neg)" radius={[3, 3, 0, 0]} {...chartMotion} animationMatchBy={matchMonth}>{series.map(point => <Cell className={(point.spend ?? 0) < 0 ? "reverse" : undefined} key={point.month} stroke={point.month === selectedMonth ? 'var(--fl-ink)' : undefined} strokeWidth={point.month === selectedMonth ? 2 : 0} />)}</Bar>
        <Line name="Monthly plan" dataKey="plan" stroke="var(--mh-plan)" strokeWidth={3} strokeDasharray="5 4" connectNulls={false} dot={{ r: 5, stroke: "var(--fl-ink)", strokeWidth: 1.5, fill: "var(--mh-plan)" }} {...chartMotion} animationMatchBy={matchMonth} />
      </ComposedChart>
    </ResponsiveContainer>
    <div className="mh-legend" aria-label="Chart legend"><span><i style={{ background: 'var(--pos)' }} />Recorded income</span><span><i style={{ background: 'var(--neg)' }} />Actual spending</span>{series.some(point => point.plan != null) && <span><i className="mh-plan-key" />Monthly plan</span>}</div>
  </div>;
}
