import { Count, PeriodFrame, usePeriodResult } from "@/components/period-motion";
import { useEffect, useState } from "react";
import { getOverlap, type AnalysisFilters, type OverlapResult } from "@/lib/api";
import { Kpi } from "@/components/kpi";
import { formatMoney } from "@/components/money";
import { useCurrency } from "@/lib/currency";
import { DivergingBarChart } from "@/components/charts/diverging-bar-chart";
import { Loading } from "@/components/loading";
import { FinancialUnavailable } from "@/components/financial-unavailable";

/** People tab (Joint only): per-category spend for both people as a diverging
 *  tornado, plus per-person totals and the count of mutually-spent categories.
 *  Wraps the engine's user_overlap; gated to the Joint view by the parent. */
export function PeopleTab({ filters }: { filters: AnalysisFilters }) {
  const { currency } = useCurrency();
  const { data, clock, receive } = usePeriodResult<OverlapResult>(JSON.stringify(filters), JSON.stringify(currency));
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let alive = true;
    setError(false);
    getOverlap({ filters, display: currency })
      .then((d) => alive && receive(d))
      .catch(() => alive && setError(true));
    return () => { alive = false; };
  }, [filters, currency, retry, receive]);

  if (error) return <FinancialUnavailable retry={() => setRetry(value => value + 1)} />;

  if (data == null) {
    return (
      <section className="frosted-card" style={{ padding: 16 }}>
        <Loading rows={3} />
      </section>
    );
  }

  if (!data.available || !data.a || !data.b) {
    return (
      <section className="frosted-card" style={{ padding: 16, color: "var(--fl-muted)", fontSize: 13 }}>
        Need two people to compare.
      </section>
    );
  }

  return (
    <PeriodFrame clock={clock}><div style={{ display: "grid", gap: 14 }}>
      <section className="frosted-card" style={{ padding: 16, display: "flex", gap: 28, flexWrap: "wrap" }}>
        <Kpi label={`${data.a.name} spent`}><Count value={data.a.spend} format={formatMoney} /></Kpi>
        <Kpi label={`${data.b.name} spent`}><Count value={data.b.spend} format={formatMoney} /></Kpi>
        <Kpi label="Shared categories"><Count value={data.shared} /></Kpi>
      </section>

      <section className="frosted-card" style={{ padding: 16 }}>
        <DivergingBarChart rows={data.rows} labelA={data.a.name} labelB={data.b.name} format={formatMoney} />
      </section>
    </div></PeriodFrame>
  );
}
