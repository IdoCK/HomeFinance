import { createContext, useCallback, useContext, useLayoutEffect, useRef, useState, type ReactNode } from "react";

export const EXIT_MS = 80;
export const ENTER_MS = 180;

export function allowsMotion() {
  return typeof window.matchMedia === "function" &&
    !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function createClock() {
  return {
    fraction: 1,
    switched: false,
    element: null as HTMLDivElement | null,
    counters: new Set<(fraction: number) => void>(),
    attach(node: HTMLDivElement | null) {
      this.element = node;
      node?.style.setProperty("--period-fill", String(this.fraction));
    },
    paint(fraction: number) {
      this.fraction = fraction;
      this.element?.style.setProperty("--period-fill", String(fraction));
      for (const draw of this.counters) draw(fraction);
    },
  };
}
type Clock = ReturnType<typeof createClock>;
export const PersonaClock = createContext<Clock | null>(null);
const MotionContext = createContext<Clock | null>(null);

// Retain the outgoing response until empty. Scope changes bypass retention so
// amounts never appear under another person's name or currency.
export function usePeriodData<T>(incoming: T, period: string, scope: string) {
  const [clock] = useState(createClock);
  const [shown, setShown] = useState({ period, scope, data: incoming });
  const latest = useRef(incoming);
  const available = incoming != null;
  useLayoutEffect(() => { latest.current = incoming; });
  useLayoutEffect(() => {
    if (!available || scope !== shown.scope || shown.data == null || !allowsMotion()) {
      clock.paint(1);
      if (shown.period !== period || shown.scope !== scope || shown.data !== latest.current)
        setShown({ period, scope, data: latest.current });
      return;
    }
    const exiting = period !== shown.period;
    if (exiting) clock.switched = true;
    const target = exiting ? 0 : 1;
    const from = clock.fraction;
    const duration = (exiting ? EXIT_MS : ENTER_MS) * Math.abs(target - from);
    let frame = 0;
    const start = performance.now();
    const draw = (now: number) => {
      const t = duration ? Math.min(1, Math.max(0, (now - start) / duration)) : 1;
      const eased = t * t * (3 - 2 * t);
      clock.paint(from + (target - from) * eased);
      if (t < 1) frame = requestAnimationFrame(draw);
      else if (exiting) setShown({ period, scope, data: latest.current });
    };
    if (from !== target || exiting) frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [available, scope, period, shown.scope, shown.period, shown.data, clock]);
  // Refreshes for this same period can be displayed immediately. Remember
  // the refreshed snapshot as the starting point for the next selection.
  useLayoutEffect(() => {
    if (scope === shown.scope && period === shown.period && incoming !== shown.data)
      setShown({ period, scope, data: incoming });
  }, [incoming, scope, period, shown]);
  const data = !available || shown.data == null || scope !== shown.scope || period === shown.period ? incoming : shown.data;
  return { data, clock };
}

export function PeriodFrame({ clock, children }: { clock: Clock; children: ReactNode }) {
  const attach = useCallback((node: HTMLDivElement | null) => clock.attach(node), [clock]);
  return <MotionContext.Provider value={clock}>
    <div className="period-frame" ref={attach}>
      {children}
    </div>
  </MotionContext.Provider>;
}

const integer = (value: number) => Math.round(value).toLocaleString();
export function Count({ value, format = integer }: { value: number; format?: (n: number) => string }) {
  const clock = useContext(MotionContext);
  const persona = useContext(PersonaClock);
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const draw = () => {
      const fraction = (clock?.fraction ?? 1) * (persona?.fraction ?? 1);
      if (ref.current) ref.current.textContent = format(fraction === 0 ? 0 : value * fraction);
    };
    draw();
    clock?.counters.add(draw);
    persona?.counters.add(draw);
    return () => { clock?.counters.delete(draw); persona?.counters.delete(draw); };
  }, [value, format, clock, persona]);
  return <span ref={ref}>{format(value)}</span>;
}

export function usePeriodChartActive() {
  return !useContext(MotionContext)?.switched;
}

// Bind each completed response to the controls that produced it. Keep the
// current period visible during a same-scope fetch, including on a slow disk.
export function usePeriodResult<T>(selection: string, scope: string) {
  const [result, setResult] = useState<{ data: T; selection: string; scope: string }>();
  const current = result?.scope === scope || holdingPersonaLayout() ? result : undefined;
  const motion = usePeriodData(current?.data, current?.selection ?? "", scope);
  return {
    ...motion,
    receive: useCallback((data: T) => setResult({ data, selection, scope }), [selection, scope]),
  };
}


export function PersonaName({ children }: { children: string }) {
  return <span className="persona-name"><span>{children}</span></span>;
}

export function holdingPersonaLayout() {
  return document.documentElement.dataset.personaSwitch === "swap";
}
