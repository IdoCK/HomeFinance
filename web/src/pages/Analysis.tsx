import { useViewState } from '@/lib/view-state';
import { PersonaName } from "@/components/period-motion";
import { changeSection } from "@/lib/section-motion";
import { PeriodFrame, usePeriodResult } from "@/components/period-motion";
import { useEffect, useState } from "react";
import {
  getFilterOptions, getCategoryTrend,
  type AnalysisFilters, type FilterOptions, type CategoryTrend,
} from "@/lib/api";
import { usePersona } from "@/lib/persona";
import { useCurrency } from "@/lib/currency";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Pill } from "@/components/ui/pill";
import { CardHeaderRow } from "@/components/ui/card";
import { FilterBar } from "@/components/filter-bar";
import { LineChart } from "@/components/charts/r-line-chart";
import { DrillDown } from "@/components/analysis/drill-down";
import { CompareTab } from "@/components/analysis/compare-tab";
import { PeopleTab } from "@/components/analysis/people-tab";
import { Loading } from "@/components/loading";
import { FinancialUnavailable } from "@/components/financial-unavailable";

const CARD: React.CSSProperties = { padding: 16 };
const MAX_LINES = 4;

function ExploreTab({ personId, filters }: { personId?: number; filters: AnalysisFilters }) {
  const { currency } = useCurrency();
  const lineLimit = Math.max(MAX_LINES, filters.categories?.length ?? 0);
  const [rollup, setRollup] = useViewState('analysis:rollup',false);
  const { data: trend, clock, receive } = usePeriodResult<CategoryTrend>(JSON.stringify([filters,rollup]), JSON.stringify([personId,currency]));
  const [errorKey, setErrorKey] = useState<string>();
  const [retry, setRetry] = useState(0);
  const request = JSON.stringify([personId, currency, rollup, filters, retry]);

  useEffect(() => {
    let alive = true;
    getCategoryTrend({ personId, rollup, filters, display: currency })
      .then((d) => { if (alive) { setErrorKey(undefined); receive(d); } })
      .catch(() => alive && setErrorKey(request));
    return () => { alive = false; };
  }, [personId, rollup, filters, currency, request, receive]);

  return (
    <PeriodFrame clock={clock}><div style={{ display: "grid", gap: 14 }}>
      <section className="frosted-card" style={CARD}>
        <CardHeaderRow
          action={
            <Pill active={rollup} onClick={() => setRollup((r) => !r)}>
              {rollup ? "Grouped" : "Roll up to groups"}
            </Pill>
          }
        >
          Spending by category over time
        </CardHeaderRow>
        {errorKey === request ? <FinancialUnavailable retry={() => setRetry(value => value + 1)} /> : trend == null ? (
          <Loading rows={2} />
        ) : (
          <LineChart
            labels={trend.months}
            series={trend.series.slice(0, lineLimit).map((s) => ({ name: s.name, values: s.values, total: s.total }))}
          />
        )}
        {trend && trend.series.length > lineLimit && (
          <div style={{ marginTop: 8, fontSize: 11.5, color: "var(--fl-muted)" }}>
            Showing the {lineLimit} biggest categories. Use the Categories filter to focus on others.
          </div>
        )}
      </section>

      <section className="frosted-card" style={CARD}>
        <CardHeaderRow>Drill down</CardHeaderRow>
        <DrillDown personId={personId} filters={filters} />
      </section>
    </div></PeriodFrame>
  );
}

export default function Analysis() {
  const { personId, label, persona } = usePersona();
  const [result, setResult] = useState<{ request: string; options: FilterOptions | null }>();
  const [attempt, retry] = useState(0);
  const request = JSON.stringify([personId, attempt]);
  const options = result?.request === request ? result.options : undefined;
  const [filters, setFilters] = useViewState<AnalysisFilters>('analysis:'+persona,{});
  const [tab, setTab] = useViewState('analysis:tab',"explore");

  useEffect(() => {
    let alive = true;
    getFilterOptions(personId)
      .then((o) => alive && setResult({request, options:o}))
      .catch(() => alive && setResult({request, options:null}));
    return () => { alive = false; };
  }, [personId, request]);

  return (
    <div style={{ display: "grid", gap: 14 }}>
      <header style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <h1 style={{ fontSize: 24, fontWeight: 800, letterSpacing: "-0.03em", margin: 0 }}>
          Analysis · <PersonaName>{label}</PersonaName>
        </h1>
      </header>

      {options === null ? <p role="alert">Could not load analysis filters. <button className="calm-link" onClick={() => retry(n => n + 1)}>Try again</button></p> : options == null ? (
        <Loading rows={4} />
      ) : (
        <>
          <details className="filter-panel frosted-card">
            <summary>Filters · {Object.values(filters).some(value=>Array.isArray(value)?value.length:!!value) ? 'Custom selection' : 'All dates and categories'}</summary>
            <FilterBar options={options} value={filters} onChange={setFilters} />
            <button className="calm-button secondary" onClick={()=>setFilters({})}>Clear all filters</button>
          </details>
          <Tabs value={tab === "people" && persona !== "joint" ? "explore" : tab} onValueChange={next => changeSection(() => setTab(next))}>
            <TabsList>
              <TabsTrigger value="explore">Explore</TabsTrigger>
              <TabsTrigger value="compare">Compare</TabsTrigger>
              {persona === "joint" && <TabsTrigger value="people">People</TabsTrigger>}
            </TabsList>
            <TabsContent value="explore" style={{ marginTop: 12 }}>
              <ExploreTab personId={personId} filters={filters} />
            </TabsContent>
            <TabsContent value="compare" style={{ marginTop: 12 }}>
              <CompareTab personId={personId} filters={filters} />
            </TabsContent>
            {persona === "joint" && <TabsContent value="people" style={{ marginTop: 12 }}>
              <PeopleTab filters={filters} />
            </TabsContent>}
          </Tabs>
        </>
      )}
    </div>
  );
}
