import { useChartMotion, matchCategory, matchMonth } from '../charts/chart-motion';
import { Bar, BarChart, CartesianGrid, Cell, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { LedgerTooltip, monthLabel, zeroBaselineDomain } from '@/components/charts/chart-kit';
import type { HomeCategory } from '@/lib/home-api';

export function SignedCategories({ categories, color, money }: { categories: HomeCategory[]; color: (id: string) => string; money: (value: number) => string }) {
  const chartMotion = useChartMotion();
  const values = categories.flatMap(category => category.spend == null ? [] : [category.spend]);
  const domain = zeroBaselineDomain(values);
  return <ResponsiveContainer width="100%" height={Math.max(180, categories.length * 42)}>
    <BarChart className="period-horizontal" data={categories} layout="vertical" margin={{ left: 0, right: 12 }} accessibilityLayer aria-label="Signed category spending; negative values are net refunds">
      <CartesianGrid horizontal={false} stroke="var(--fl-line)" />
      <XAxis type="number" domain={domain[0] === domain[1] ? [0, 1] : domain} tickFormatter={value => new Intl.NumberFormat('en-US', { notation: 'compact' }).format(value)} tick={{ fill: 'var(--fl-muted)', fontSize: 12 }} tickLine={false} axisLine={false} />
      <YAxis type="category" dataKey="name" width={100} tick={{ fill: 'var(--fl-ink)', fontSize: 13 }} tickLine={false} axisLine={false} />
      <ReferenceLine x={0} stroke="var(--fl-muted)" />
      <Tooltip content={<LedgerTooltip valueFormat={money} />} />
      <Bar dataKey="spend" name="Net spending" {...chartMotion} animationMatchBy={matchCategory} maxBarSize={22}>{categories.map(category => <Cell className={(category.spend ?? 0) < 0 ? "reverse" : undefined} key={category.id} fill={color(category.id)} />)}</Bar>
    </BarChart>
  </ResponsiveContainer>;
}

export function CategoryHistory({ category, color, money }: { category: HomeCategory; color: string; money: (value: number) => string }) {
  const chartMotion = useChartMotion();
  const values = category.trend.flatMap(point => point.spend == null ? [] : [point.spend]);
  const domain = zeroBaselineDomain(values);
  if (!values.length) return null;
  return <ResponsiveContainer width="100%" height={176}>
    <LineChart data={category.trend} margin={{ left: 0, right: 12, top: 8, bottom: 8 }} accessibilityLayer aria-label={`${category.name} monthly net spending; missing months have gaps`}>
      <CartesianGrid vertical={false} stroke="var(--fl-line)" />
      <XAxis dataKey="month" tickFormatter={value => monthLabel(value).split(' ')[0]} tick={{ fill: 'var(--fl-muted)', fontSize: 12 }} tickLine={false} axisLine={false} />
      <YAxis domain={domain[0] === domain[1] ? [0, 1] : domain} width={50} tickFormatter={value => new Intl.NumberFormat('en-US', { notation: 'compact' }).format(value)} tick={{ fill: 'var(--fl-muted)', fontSize: 12 }} tickLine={false} axisLine={false} />
      <ReferenceLine y={0} stroke="var(--fl-muted)" />
      <Tooltip content={<LedgerTooltip valueFormat={money} />} />
      <Line dataKey="spend" name={category.name} stroke={color} strokeWidth={3} connectNulls={false} dot={{ r: 4 }} {...chartMotion} animationMatchBy={matchMonth} />
    </LineChart>
  </ResponsiveContainer>;
}
