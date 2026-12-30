import { ChartBaseline } from '@/components/charts/chart-baseline';
import { useState, type PointerEvent } from "react";
import {
  CartesianGrid, Line, LineChart, ReferenceDot, ReferenceLine,
  ResponsiveContainer, XAxis, YAxis,
} from "recharts";
import { formatMoney } from "@/components/money";
import type { AccountSnapshot, NetWorthPoint, NetWorthProjection } from "@/lib/api";
import type { Currency } from "@/lib/currency";
import { SrDataTable, zeroBaselineDomain } from "./chart-kit";
import "./worth-charts.css";

const metrics = { net: "Net worth", assets: "Assets", liabilities: "Debt" };
const periods = { "6M": 6, "1Y": 12, All: 0 };
const dateLabel = new Intl.DateTimeFormat("en-US", {
  month: "short", day: "numeric", year: "numeric", timeZone: "UTC",
});
const shortDate = new Intl.DateTimeFormat("en-US", {
  month: "short", year: "numeric", timeZone: "UTC",
});
const shortDay = new Intl.DateTimeFormat("en-US", {
  month: "short", day: "numeric", timeZone: "UTC",
});

function duration(months: number) {
  const y = Math.floor(months / 12);
  const m = months % 12;
  return [y && `${y} year${y === 1 ? "" : "s"}`, m && `${m} month${m === 1 ? "" : "s"}`]
    .filter(Boolean).join(" ");
}

type Row = { x: number; label: string; value: number | null; baseline?: number };
const axisWidth = 74;

const ink = "var(--fl-muted)";
const stroke = "var(--primary)";
const axis = { tick: { fill: ink, fontSize: 12 }, tickLine: false, axisLine: false, tickMargin: 8 };

// Round outwards in whole cents. A zero crossing always gets a labeled tick.
function moneyTicks(lo: number, hi: number) {
  if (lo === hi) return [-1, -0.5, 0, 0.5, 1];
  const raw = Math.max(1, (hi - lo) * 100 / 5);
  const scale = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].find(n => n * scale >= raw)! * scale;
  const first = Math.floor(Math.round(lo * 100) / step);
  const last = Math.ceil(Math.round(hi * 100) / step);
  return Array.from({ length: last - first + 1 }, (_, i) => (first + i) * step / 100);
}

function WorthPlot({ rows, currency, name, forecast = false }: {
  rows: Row[]; currency: Currency; name: string; forecast?: boolean;
}) {
  // Leave room for a centered month and year at the final snapshot.
  const margin = { top: 12, right: forecast ? 16 : 34, bottom: 0, left: 0 };
  const [cursor, setCursor] = useState<number | null>(null);
  const last = rows.length - 1;
  const index = cursor == null ? last : Math.min(cursor, last);
  const point = rows[index];
  const money = (v: number) => formatMoney(v, currency);
  const amount = point.value == null ? "Unavailable" : money(point.value);
  const series = [{ name, values: rows.map(r => r.value) }];
  if (forecast) series.push({ name: "No return", values: rows.map(r => r.baseline ?? null) });
  const [lo, hi] = zeroBaselineDomain(series.flatMap(s => s.values));
  const yTicks = moneyTicks(lo, hi);
  const compact = new Intl.NumberFormat("en-US", {
    style: "currency", currency, notation: "compact", minimumFractionDigits: 0, maximumFractionDigits: 2,
  });
  const start = rows[0].x;
  const end = rows[last].x;
  const showDays = end - start < 100 * 86400000;
  const dateTick = showDays ? shortDay : shortDate;
  const tick = (x: number) => forecast
    ? (x === 0 ? "Now" : x % 12 === 0 ? `${x / 12}y` : `${x}mo`)
    : dateTick.format(x);

  const endTick = tick(end);
  const ticks = rows.filter((r, i) => {
    if (i === 0 || i === last) return true;
    if (forecast) return end <= 18 || r.x % 12 === 0;
    return tick(r.x) !== tick(rows[i - 1].x) && tick(r.x) !== endTick;
  }).map(r => r.x);

  // Map the pointer to elapsed time, not to the ordinal snapshot number.
  function inspect(event: PointerEvent<HTMLDivElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    const width = rect.width - axisWidth - margin.right;
    if (width <= 0) return;
    const x = start + (end - start) * (event.clientX - rect.left - axisWidth) / width;
    setCursor(rows.reduce((nearest, row, i) =>
      Math.abs(row.x - x) < Math.abs(rows[nearest].x - x) ? i : nearest, 0));
  }

  const missing = rows.some(r => r.value == null);
  const compare = forecast && rows.some(r => r.baseline !== r.value);
  return (
    <div className="worth-plot">
      {forecast ? (
        <div className="worth-compare">
          <div>
            <span className="worth-key">{compare ? "With assumed return" : "Projected balance"}</span>
            <div data-testid="projection-headline">
              <strong>{amount}</strong> {point.x ? `in ${point.label}` : "now"}
            </div>
          </div>
          {compare && <div>
            <span className="worth-key worth-key-base">No return</span>
            <div><strong>{money(point.baseline!)}</strong></div>
          </div>}
        </div>
      ) : (
        <div className="worth-reading">{point.label} <strong>{amount}</strong></div>
      )}
      <div className="worth-scrub" role="slider" tabIndex={0}
        aria-label={forecast ? "Projected net worth" : `${name} history`}
        aria-valuemin={0} aria-valuemax={last} aria-valuenow={index}
        aria-valuetext={forecast
          ? `${point.label}, with assumed return ${amount}, no return ${money(point.baseline!)}`
          : `${point.label}, ${amount}`}
        onPointerMove={inspect} onPointerDown={inspect}
        onPointerLeave={e => { if (e.pointerType === "mouse") setCursor(null); }}
        onBlur={() => setCursor(null)}
        onKeyDown={e => {
          const keys: Record<string, number> = {
            ArrowRight: index + 1, ArrowUp: index + 1, ArrowLeft: index - 1, ArrowDown: index - 1,
            Home: 0, End: last, Escape: last,
          };
          if (!Object.hasOwn(keys, e.key)) return;
          e.preventDefault();
          setCursor(Math.max(0, Math.min(last, keys[e.key])));
        }}>
        <div aria-hidden="true">
          <ResponsiveContainer width="100%" height={216}>
            <LineChart data={rows} margin={margin} accessibilityLayer={false}>
              <ChartBaseline />
              <CartesianGrid vertical={false} stroke="var(--fl-line)" />
              <XAxis {...axis} type="number" dataKey="x" domain={[start, end]}
                ticks={ticks}
                tickFormatter={tick} interval="preserveStartEnd" minTickGap={20} />
              <YAxis {...axis} width={axisWidth} domain={[yTicks[0], yTicks[yTicks.length - 1]]}
                ticks={yTicks} tickFormatter={compact.format} />
              <ReferenceLine y={0} stroke={ink} strokeOpacity={0.65} />
              {cursor != null && <ReferenceLine x={point.x} stroke={ink} strokeDasharray="2 4" />}
              <Line dataKey="value" type="linear" stroke={stroke} strokeWidth={2.5}
                dot={!forecast && (rows.length <= 36 || missing) ? { r: 3, fill: stroke } : false}
                connectNulls={false} isAnimationActive={false} />
              {compare && <Line dataKey="baseline" type="linear" stroke={ink}
                strokeWidth={2} strokeDasharray="6 5" dot={false} isAnimationActive={false} />}
              {compare && point.baseline !== point.value &&
                <ReferenceDot x={point.x} y={point.baseline} fill={ink} stroke="var(--fl-card)" r={4} />}
              {point.value != null &&
                <ReferenceDot x={point.x} y={point.value} fill={stroke} stroke="var(--fl-card)" strokeWidth={2} r={5} />}
            </LineChart>
          </ResponsiveContainer>
        </div>
      </div>
      {missing && <p className="worth-note">Gaps indicate unavailable balances.</p>}
      <SrDataTable caption={forecast ? "Projected balances" : `${name} snapshots`}
        labels={rows.map(r => r.label)} series={series} valueFormat={money} />
    </div>
  );
}

export function BalanceHistory({ snapshots, currency, name }: {
  snapshots: AccountSnapshot[]; currency: Currency; name: string;
}) {
  const rows = snapshots.map(({ date, balance }) => {
    const x = Date.parse(date);
    return { x, label: dateLabel.format(x), value: Number.isFinite(balance) ? balance : null };
  });
  const known = rows.filter(r => r.value != null);
  if (!known.length) return <p className="worth-note">{rows.length
    ? "No balances available in this account’s currency." : "No dated balances yet."}</p>;
  if (known.length === 1) return (
    <div className="worth-reading">
      {known[0].label} <strong>{formatMoney(known[0].value!, currency)}</strong>
      Only one dated balance available.
    </div>
  );
  return <WorthPlot rows={rows} currency={currency} name={`${name} balance`} />;
}

// Clamp to month end so e.g. Aug 31 minus six months includes Feb 28.
function cutoff(end: number, months: number) {
  if (!months) return -Infinity;
  const d = new Date(end);
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - months + 1, 0));
  return lastDay.setUTCDate(Math.min(d.getUTCDate(), lastDay.getUTCDate()));
}

export function WorthHistory({ trend, currency }: { trend: NetWorthPoint[]; currency: Currency }) {
  const [metric, setMetric] = useState<keyof typeof metrics>("net");
  const [period, setPeriod] = useState<keyof typeof periods>("All");
  // The API can return null for an unresolved conversion, even for a dated snapshot.
  const dates = new Map(trend.map(p => [Date.parse(p.date), p[metric]]));
  const times = [...dates.keys()].filter(Number.isFinite).sort((a, b) => a - b);
  if (!times.length) return <p className="worth-note">Record a balance to start your history.</p>;
  const from = cutoff(times[times.length - 1], periods[period]);
  const rows = times.filter(x => x >= from).map(x => ({
    x, label: dateLabel.format(x), value: Number.isFinite(dates.get(x)) ? dates.get(x)! : null,
  }));
  const known = rows.filter(r => r.value != null);
  return (
    <div className="worth-history">
      <div className="worth-tools">
        <div role="group" aria-label="History metric">
          {(Object.keys(metrics) as (keyof typeof metrics)[]).map(key =>
            <button key={key} type="button" aria-pressed={key === metric}
              onClick={() => setMetric(key)}>{metrics[key]}</button>)}
        </div>
        <div role="group" aria-label="History period">
          {(Object.keys(periods) as (keyof typeof periods)[]).map(key =>
            <button key={key} type="button" aria-pressed={key === period}
              title={key === "All" ? "All snapshots" : `Last ${periods[key]} months`}
              onClick={() => setPeriod(key)}>{key}</button>)}
        </div>
      </div>
      {known.length >= 2 ? (
        <WorthPlot key={period} rows={rows} currency={currency} name={metrics[metric]} />
      ) : known.length ? (
        <div className="worth-note">
          <div className="worth-reading">{known[0].label} <strong>{formatMoney(known[0].value!, currency)}</strong></div>
          Only one available snapshot in this period.
        </div>
      ) : <p className="worth-note">No balance available for this period.</p>}
    </div>
  );
}

export function WorthProjection({ projection, currency }: { projection: NetWorthProjection; currency: Currency }) {
  const { annual_return, current_net, monthly_savings, points, invested_balance, other_net } = projection;
  const future = points.filter(p => p.month > 0).sort((a, b) => a.month - b.month);
  if (!future.length || ![annual_return, current_net, monthly_savings].every(Number.isFinite) ||
    future.some(p => !Number.isInteger(p.month) || !Number.isFinite(p.linear) || !Number.isFinite(p.compounding))) return null;
  const rate = annual_return.toLocaleString("en-US", { style: "percent", maximumFractionDigits: 4 });
  const rows = [
    { x: 0, label: "Now", value: current_net, baseline: current_net },
    ...future.map(p => ({ x: p.month, label: duration(p.month), value: p.compounding, baseline: p.linear })),
  ];
  return (
    <section className="frosted-card worth-projection" aria-label="Net worth projection">
      <h2>Net worth projection</h2>
      <p className="worth-note">
        {formatMoney(current_net, currency)} starting balance &middot; {formatMoney(monthly_savings, currency)} average monthly savings
        {invested_balance == null || other_net == null ? <> &middot; {rate} assumed return per year</> : null}
      </p>
      {invested_balance != null && other_net != null && (
        <p className="worth-note">
          The {rate} assumed return per year applies only to {formatMoney(invested_balance, currency)} in investment accounts.{" "}
          Cash, property and other assets minus debts total {formatMoney(other_net, currency)}.{" "}
          New savings stay in cash until invested. Deficits reduce cash. Property values, debts and exchange rates stay fixed.
        </p>
      )}
      <WorthPlot rows={rows} currency={currency} name="With assumed return" forecast />
    </section>
  );
}
